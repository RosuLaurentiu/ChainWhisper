'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto');
const {prepareStaticSite,httpSource,localAssets,saveRetainedCache}=require('./prepare-pages-static-site.cjs'),sha=b=>createHash('sha256').update(b).digest('hex'),graph='a'.repeat(64);
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'cw-pages-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const build=path.join(root,'build'),output=path.join(root,'site');fs.mkdirSync(path.join(build,'assets'),{recursive:true});fs.writeFileSync(path.join(build,'index.html'),'<script src="/assets/current-12345678.js"></script>');fs.writeFileSync(path.join(build,'assets/current-12345678.js'),'current');fs.writeFileSync(path.join(build,'DEX_BUILD_IDENTITY.json'),JSON.stringify({schema:'CURRENT_DEX_BUILD_V1',graph}));return {root,build,output,graph};}
const prior=(files,sourceGraph=graph)=>({id:'b'.repeat(40),manifest:{schema:'CHECKED_BETA_APP_STATIC_TREE_V1',graph:sourceGraph,files:Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,sha(bytes)]))},read:name=>Buffer.from(files[name])});
test('open tabs retain previous lazy assets without replacing current HTML or configuration',t=>{const f=fixture(t),result=prepareStaticSite({...f,previous:[prior({'assets/old-abcdefgh.js':'old lazy','index.html':'old index','deployments/current.json':'old config'})]});assert.equal(fs.readFileSync(path.join(f.output,'assets/old-abcdefgh.js'),'utf8'),'old lazy');assert.equal(fs.readFileSync(path.join(f.output,'index.html'),'utf8'),'<script src="/assets/current-12345678.js"></script>');assert(!fs.existsSync(path.join(f.output,'deployments/current.json')));assert.equal(result.retained.length,1);});
test('asset retention carries already-retained assets forward',t=>{const f=fixture(t);const first=prepareStaticSite({...f,previous:[prior({'assets/old-abcdefgh.js':'old lazy'})]});const output=path.join(f.root,'next');const second=prepareStaticSite({...f,output,previous:[{id:'c'.repeat(40),manifest:first.manifest,read:name=>fs.readFileSync(path.join(f.output,name))}]});assert.equal(fs.readFileSync(path.join(output,'assets/old-abcdefgh.js'),'utf8'),'old lazy');assert(second.manifest.files['assets/current-12345678.js']);});
test('same-name asset collisions stop before writing instead of mixing releases',t=>{const f=fixture(t);assert.throws(()=>prepareStaticSite({...f,previous:[prior({'assets/current-12345678.js':'different'})]}),/PAGES_ASSET_COLLISION/);assert(!fs.existsSync(f.output));});
test('invalid graph, hash or unsafe paths are rejected',t=>{for(const kind of ['graph','hash','path']){const f=fixture(t),source=prior({'assets/old-abcdefgh.js':'old'},kind==='graph'?'invalid':graph);if(kind==='hash')source.read=()=>Buffer.from('wrong');if(kind==='path')source.manifest.files['../outside.js']='f'.repeat(64);assert.throws(()=>prepareStaticSite({...f,previous:[source]}));assert(!fs.existsSync(f.output));}});
test('graph cutover retains only checked assets and keeps the new graph and HTML',t=>{const f=fixture(t),result=prepareStaticSite({...f,previous:[prior({'assets/old-abcdefgh.js':'old lazy','index.html':'old index','deployments/current.json':'old config'},'c'.repeat(64))]});assert.equal(result.manifest.graph,graph);assert.equal(fs.readFileSync(path.join(f.output,'index.html'),'utf8'),'<script src="/assets/current-12345678.js"></script>');assert.equal(fs.readFileSync(path.join(f.output,'assets/old-abcdefgh.js'),'utf8'),'old lazy');assert(!fs.existsSync(path.join(f.output,'deployments/current.json')));assert.equal(result.retained.length,1);});
test('missing current entry assets fail closed',t=>{const f=fixture(t);fs.unlinkSync(path.join(f.build,'assets/current-12345678.js'));assert.throws(()=>prepareStaticSite(f),/PAGES_ENTRY_ASSET/);assert(!fs.existsSync(f.output));});
test('an existing output is never replaced',t=>{const f=fixture(t);fs.mkdirSync(f.output);fs.writeFileSync(path.join(f.output,'pending.json'),'preserve');assert.throws(()=>prepareStaticSite(f),/PAGES_OUTPUT_EXISTS/);assert.equal(fs.readFileSync(path.join(f.output,'pending.json'),'utf8'),'preserve');});
test('missing or mismatched resolved build identity cannot be labelled as the requested graph',t=>{for(const kind of ['missing','graph','schema']){const f=fixture(t),file=path.join(f.build,'DEX_BUILD_IDENTITY.json');if(kind==='missing')fs.unlinkSync(file);else fs.writeFileSync(file,JSON.stringify({schema:kind==='schema'?'wrong':'CURRENT_DEX_BUILD_V1',graph:kind==='graph'?'c'.repeat(64):graph}));assert.throws(()=>prepareStaticSite(f),/PAGES_BUILD_IDENTITY/);assert(!fs.existsSync(f.output));}});
test('the Pages build rejects a graph outside the App selection', async t => {
  const { resolveConfig } = await import('vite');
  const previous = process.env.VITE_LOW_RPC_TRIAL;
  t.after(() => {
    if (previous === undefined) delete process.env.VITE_LOW_RPC_TRIAL;
    else process.env.VITE_LOW_RPC_TRIAL = previous;
  });
  process.env.VITE_LOW_RPC_TRIAL = 'f'.repeat(64);
  await assert.rejects(resolveConfig({
    root: path.resolve(__dirname, '..'),
    mode: 'coti-testnet-candidate'
  }, 'build'), /Unknown current DEX target/);
});
// A hosted site as the previous release: its manifest and files come over HTTPS. The fake fetch records each request.
function hosted(files,{served=files,status=()=>null}={}) {
 const manifest={schema:'CHECKED_BETA_APP_STATIC_TREE_V1',graph,files:Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,sha(bytes)]))},calls=[];
 const fetch=async(url,options)=>{const target=new URL(url),name=decodeURIComponent(target.pathname.slice(1));calls.push({name,search:target.search,options});
  const body=Buffer.from(name==='BUILD_MANIFEST.json'?JSON.stringify(manifest):served[name]??''),code=status(name,calls.filter(call=>call.name===name).length)??(name==='BUILD_MANIFEST.json'||name in served?200:404);
  return {status:code,arrayBuffer:async()=>body.buffer.slice(body.byteOffset,body.byteOffset+body.length)};};
 return {manifest,calls,options:{fetch,wait:async()=>{}}};
}
test('a hosted site supplies previous lazy assets with the same checks',async t=>{const f=fixture(t),site=hosted({'assets/old-abcdefgh.js':'old lazy','index.html':'old index','deployments/current.json':'old config'});
 const source=await httpSource('https://site.example/',site.options),result=prepareStaticSite({...f,previous:[source]});
 assert.equal(fs.readFileSync(path.join(f.output,'assets/old-abcdefgh.js'),'utf8'),'old lazy');assert.equal(result.retained.length,1);assert(!fs.existsSync(path.join(f.output,'deployments/current.json')));
 assert.equal(source.manifestSha256,sha(JSON.stringify(site.manifest)));
 assert.deepEqual(site.calls.map(call=>call.name),['BUILD_MANIFEST.json','assets/old-abcdefgh.js']);assert.match(site.calls[0].search,/^\?v=\d+$/);assert.equal(site.calls[1].search,'');
 assert(site.calls.every(call=>call.options.redirect==='error'));});
test('a hosted site without a manifest or with a missing file fails closed',async t=>{const f=fixture(t);
 await assert.rejects(httpSource('https://site.example',hosted({},{status:name=>name==='BUILD_MANIFEST.json'?404:null}).options),/PAGES_HTTP_STATUS/);
 await assert.rejects(httpSource('https://site.example',hosted({'assets/old-abcdefgh.js':'old lazy'},{served:{}}).options),/PAGES_HTTP_STATUS/);
 await assert.rejects(httpSource('https://site.example',hosted({'assets/old-abcdefgh.js':'old lazy'},{status:name=>name.startsWith('assets/')?301:null}).options),/PAGES_HTTP_STATUS/);assert(!fs.existsSync(f.output));});
test('changed bytes from a hosted site stop before writing',async t=>{const f=fixture(t),source=await httpSource('https://site.example',hosted({'assets/old-abcdefgh.js':'old lazy'},{served:{'assets/old-abcdefgh.js':'changed'}}).options);
 assert.throws(()=>prepareStaticSite({...f,previous:[source]}),/PAGES_PREVIOUS_HASH/);assert(!fs.existsSync(f.output));});
test('a hosted source accepts only a plain https origin and requests no unsafe name',async t=>{const f=fixture(t);
 for(const url of ['http://site.example','https://user:secret@site.example','https://site.example/?x=1','https://site.example/#part','not a url'])await assert.rejects(httpSource(url,hosted({}).options),/PAGES_HTTP_URL/);
 const site=hosted({'assets/old-abcdefgh.js':'old lazy'});site.manifest.files['../outside.js']='f'.repeat(64);site.manifest.files['assets/../../outside.js']='f'.repeat(64);
 const source=await httpSource('https://site.example',site.options);assert.deepEqual(site.calls.map(call=>call.name),['BUILD_MANIFEST.json','assets/old-abcdefgh.js']);
 assert.throws(()=>prepareStaticSite({...f,previous:[source]}),/PAGES_PREVIOUS_PATH/);assert(!fs.existsSync(f.output));});
test('a hosted source repeats a temporary failure three times at most',async t=>{const f=fixture(t),files={'assets/old-abcdefgh.js':'old lazy'};
 const recovered=hosted(files,{status:(name,count)=>name.startsWith('assets/')&&count<3?503:null}),source=await httpSource('https://site.example',recovered.options);
 assert.equal(recovered.calls.filter(call=>call.name.startsWith('assets/')).length,3);assert.equal(prepareStaticSite({...f,previous:[source]}).retained.length,1);
 const down=hosted(files,{status:name=>name.startsWith('assets/')?503:null});await assert.rejects(httpSource('https://site.example',down.options),/PAGES_HTTP_STATUS/);
 assert.equal(down.calls.filter(call=>call.name.startsWith('assets/')).length,3);
 const absent=hosted(files,{served:{}});await assert.rejects(httpSource('https://site.example',absent.options),/PAGES_HTTP_STATUS/);assert.equal(absent.calls.filter(call=>call.name.startsWith('assets/')).length,1);});
test('a hosted manifest that is not a file list is rejected',async()=>{const site=hosted({});site.manifest.files=null;await assert.rejects(httpSource('https://site.example',site.options),/PAGES_HTTP_MANIFEST/);});

// CW-138: a deploy must not read every old file from the live site.
test('a hosted source requests only files that the build and the cache do not hold',async t=>{const f=fixture(t),cache=path.join(path.dirname(f.output),'cache');
 const site=hosted({'assets/old-abcdefgh.js':'old lazy','assets/older-ijklmnop.js':'older lazy','assets/gone-qrstuvwx.js':'not cached'});
 fs.mkdirSync(path.join(cache,'assets'),{recursive:true});fs.writeFileSync(path.join(cache,'assets/old-abcdefgh.js'),'old lazy');fs.writeFileSync(path.join(cache,'assets/older-ijklmnop.js'),'changed bytes');
 const source=await httpSource('https://site.example',{...site.options,local:localAssets([f.build,cache])});
 assert.deepEqual(site.calls.map(call=>call.name).sort(),['BUILD_MANIFEST.json','assets/gone-qrstuvwx.js','assets/older-ijklmnop.js']);
 assert.equal(source.reused,1);assert.equal(source.requested,2);
 const result=prepareStaticSite({...f,previous:[source]});assert.equal(result.retained.length,3);
 assert.equal(fs.readFileSync(path.join(f.output,'assets/older-ijklmnop.js'),'utf8'),'older lazy');
 assert.equal(saveRetainedCache(f.output,cache),fs.readdirSync(path.join(f.output,'assets')).length);
 const again=hosted({'assets/old-abcdefgh.js':'old lazy','assets/older-ijklmnop.js':'older lazy','assets/gone-qrstuvwx.js':'not cached'});
 const second=await httpSource('https://site.example',{...again.options,local:localAssets([cache])});
 assert.deepEqual(again.calls.map(call=>call.name),['BUILD_MANIFEST.json']);assert.equal(second.requested,0);
});
test('the local asset reader refuses unsafe names, other folders and links',t=>{const f=fixture(t),read=localAssets([f.build]);
 assert.equal(read('../secret'),null);assert.equal(read('index.html'),null);assert.equal(read('assets/missing-00000000.js'),null);
 assert(Buffer.isBuffer(read('assets/current-12345678.js')));
});

test('CW-235 combines the exact candidate with Build 13 assets only in a local rehearsal', t => {
  const f = fixture(t);
  const oldGraph = '5045070b8faad2caab781e2981ad3300b7d916016b7a1d354fe59b12a1d1c239';
  const build13 = prior({ 'assets/build13-FK65hrqw.js': 'old', 'index.html': 'old index',
    'release.json': 'old release', 'DEX_BUILD_IDENTITY.json': 'old identity' }, oldGraph);
  const marker = {
    schema: 'CW235_DESKTOP_CANDIDATE_V1', network: 'cotiTestnet', releaseAdmission: false,
    dex: { graph }, p2p: { fake: 'p2p' }, chat: { fake: 'chat' },
  };
  const releaseSha256 = sha(JSON.stringify(marker));
  const filename = path.join(f.build, 'CW235_BUILD_IDENTITY.json');
  fs.writeFileSync(filename, JSON.stringify({ releaseSha256, ...marker }));
  assert.throws(() => prepareStaticSite(f), /PAGES_BUILD_IDENTITY_MISSING/);
  const rehearsal = { ...f, rehearsalReleaseSha256: releaseSha256, previous: [build13] };
  assert.throws(() => prepareStaticSite(rehearsal), /PAGES_CW235_IDENTITY/);
  fs.unlinkSync(path.join(f.build, 'DEX_BUILD_IDENTITY.json'));
  assert.throws(() => prepareStaticSite(f), /PAGES_BUILD_IDENTITY_MISSING/);
  assert.throws(() => prepareStaticSite({ ...rehearsal, previous: [] }), /PAGES_CW235_BUILD13_REQUIRED/);
  const hostedMetadata = path.join(f.build, 'release.json');
  fs.writeFileSync(hostedMetadata, '{}');
  assert.throws(() => prepareStaticSite(rehearsal), /PAGES_CW235_IDENTITY/);
  fs.unlinkSync(hostedMetadata);
  fs.writeFileSync(filename, JSON.stringify({ releaseSha256, ...marker, chat: { fake: 'wrong chat' } }));
  assert.throws(() => prepareStaticSite(rehearsal), /PAGES_CW235_IDENTITY/);
  assert(!fs.existsSync(f.output));
  fs.writeFileSync(filename, JSON.stringify({ releaseSha256, ...marker }));
  const result = prepareStaticSite(rehearsal);
  assert.equal(result.manifest.schema, 'CW235_LOCAL_PAGES_REHEARSAL_V1');
  assert.equal(result.manifest.releaseAdmission, false);
  assert.equal(result.manifest.releaseSha256, releaseSha256);
  assert.equal(result.manifest.files['CW235_BUILD_IDENTITY.json'], sha(fs.readFileSync(filename)));
  assert.equal(result.manifest.files['assets/build13-FK65hrqw.js'], sha('old'));
  assert.equal(result.retained.length, 1);
  assert(!fs.existsSync(path.join(f.output, 'release.json')));
  assert(!fs.existsSync(path.join(f.output, 'DEX_BUILD_IDENTITY.json')));
  assert.throws(() => prepareStaticSite({ ...fixture(t),
    previous: [{ manifest: result.manifest }] }), /PAGES_PREVIOUS_GRAPH/);
});

test('a predecessor cannot supply a missing current entry asset', t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.build, 'assets/current-12345678.js'));
  assert.throws(() => prepareStaticSite({ ...f, previous: [prior({ 'assets/current-12345678.js': 'old' })] }),
    /PAGES_ENTRY_ASSET/);
  assert(!fs.existsSync(f.output));
});

test('CW-235 publishes one pinned App tree and keeps the verified predecessor assets', t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.build, 'DEX_BUILD_IDENTITY.json'));
  const identity = {
    schema: 'CW235_DESKTOP_CANDIDATE_V1', network: 'cotiTestnet', releaseAdmission: false,
    dex: { graph }, p2p: { release: 'book' }, chat: { release: 'chat' },
  };
  const releaseSha256 = sha(JSON.stringify(identity));
  const filename = path.join(f.build, 'CW235_BUILD_IDENTITY.json');
  fs.writeFileSync(filename, JSON.stringify({ releaseSha256, ...identity }));
  const builtFiles = Object.fromEntries(['CW235_BUILD_IDENTITY.json', 'assets/current-12345678.js', 'index.html']
    .map(name => [name, sha(fs.readFileSync(path.join(f.build, name)))]));
  const cw235BuildSha256 = sha(JSON.stringify(builtFiles));
  const build13 = prior({ 'assets/build13-FK65hrqw.js': 'old', 'index.html': 'old index',
    'release.json': 'old release', 'DEX_BUILD_IDENTITY.json': 'old identity' },
  '5045070b8faad2caab781e2981ad3300b7d916016b7a1d354fe59b12a1d1c239');
  const release = { ...f, cw235BuildSha256, previous: [build13] };
  assert.throws(() => prepareStaticSite(release), /PAGES_CW235_PREDECESSOR/);
  build13.manifestSha256 = '62412e4b563a8435015e129a92885eaaacab2d13a0894a4332f26329de584956';

  assert.throws(() => prepareStaticSite({ ...release, cw235BuildSha256: 'f'.repeat(64) }), /PAGES_CW235_BUILD_HASH/);
  assert.throws(() => prepareStaticSite({ ...release, rehearsalReleaseSha256: releaseSha256 }), /PAGES_CW235_MODE/);
  const asset = path.join(f.build, 'assets/current-12345678.js');
  fs.writeFileSync(asset, 'untested JavaScript');
  assert.throws(() => prepareStaticSite(release), /PAGES_CW235_BUILD_HASH/);
  fs.writeFileSync(asset, 'current');
  fs.writeFileSync(filename, JSON.stringify({ releaseSha256, ...identity, p2p: undefined }));
  assert.throws(() => prepareStaticSite(release), /PAGES_CW235_IDENTITY/);
  assert(!fs.existsSync(f.output));
  fs.writeFileSync(filename, JSON.stringify({ releaseSha256, ...identity }));

  const { manifest } = prepareStaticSite(release);
  assert.equal(manifest.schema, 'CHECKED_BETA_APP_STATIC_TREE_V1');
  assert.equal(manifest.buildSha256, cw235BuildSha256);
  assert.equal(manifest.releaseSha256, releaseSha256);
  assert.equal(manifest.build13ManifestSha256, build13.manifestSha256);
  assert.deepEqual(manifest.files, { ...builtFiles, 'assets/build13-FK65hrqw.js': sha('old') });
  const rerun = { ...release, output: path.join(f.root, 'rerun'),
    previous: [{ manifest, read: name => fs.readFileSync(path.join(f.output, name)) }] };
  assert.throws(() => prepareStaticSite({ ...rerun, previous: [{ manifest: { ...manifest, buildSha256: 'f'.repeat(64) } }] }),
    /PAGES_CW235_PREDECESSOR/);
  assert.deepEqual(prepareStaticSite(rerun).manifest, manifest);

  const priorManifest = { ...manifest, buildSha256: 'f'.repeat(64) };
  const priorManifestHash = sha(JSON.stringify(priorManifest));
  const followup = { ...rerun, output: path.join(f.root, 'followup'),
    cw235PreviousManifestSha256: priorManifestHash,
    previous: [{ ...rerun.previous[0], manifest: priorManifest, manifestSha256: priorManifestHash }] };
  assert.throws(() => prepareStaticSite({ ...followup, cw235PreviousManifestSha256: 'e'.repeat(64) }), /PAGES_CW235_PREDECESSOR/);
  assert.throws(() => prepareStaticSite({ ...followup, previous: release.previous }), /PAGES_CW235_PREDECESSOR/);
  const wrongRelease = { ...priorManifest, releaseSha256: 'e'.repeat(64) };
  const wrongReleaseHash = sha(JSON.stringify(wrongRelease));
  assert.throws(() => prepareStaticSite({ ...followup, cw235PreviousManifestSha256: wrongReleaseHash,
    previous: [{ ...followup.previous[0], manifest: wrongRelease, manifestSha256: wrongReleaseHash }] }),
    /PAGES_CW235_PREDECESSOR/);
  assert.deepEqual(prepareStaticSite(followup).manifest, manifest);
});

test('hosted verification checks the approved commit, exact Pages manifest, and served App bytes', async t => {
  const {verifyHostedRelease} = require('./verify-cw235-hosted.cjs');
  const f = fixture(t);
  fs.unlinkSync(path.join(f.build, 'DEX_BUILD_IDENTITY.json'));
  const identity = {
    schema: 'CW235_DESKTOP_CANDIDATE_V1', network: 'cotiTestnet', releaseAdmission: false,
    dex: {graph}, p2p: {release: 'book'}, chat: {release: 'chat'},
  };
  const releaseSha256 = sha(JSON.stringify(identity));
  const compiled = JSON.stringify({releaseSha256, ...identity});
  fs.writeFileSync(path.join(f.build, 'CW235_BUILD_IDENTITY.json'), compiled);
  const served = {
    'CW235_BUILD_IDENTITY.json': compiled,
    'assets/current-12345678.js': 'current',
    'index.html': '<script src="/assets/current-12345678.js"></script>',
  };
  const files = Object.fromEntries(Object.entries(served).map(([name, bytes]) => [name, sha(bytes)]));
  const buildSha256 = sha(JSON.stringify(files));
  const manifest = JSON.stringify({
    schema: 'CHECKED_BETA_APP_STATIC_TREE_V1', graph, indexSha256: files['index.html'], buildSha256, releaseSha256,
    build13ManifestSha256: '62412e4b563a8435015e129a92885eaaacab2d13a0894a4332f26329de584956',
    files: {...files, 'assets/predecessor.js': sha('predecessor')},
  });
  const commit = 'a'.repeat(40);
  const pagesManifestSha256 = sha(manifest);
  const requests = [];
  let variant;
  const fetch = async (target, options) => {
    const url = new URL(target);
    assert.equal(url.origin, 'https://chainwhisper.app');
    assert.equal(options.redirect, 'error');
    const name = decodeURIComponent(url.pathname.slice(1)) || 'index.html';
    requests.push(name);
    let bytes = served[name];
    if (name === 'release.json') {
      const firstMarker = requests.length === 1;
      const unknownCommit = variant === 'wrong commit' || (variant === 'changed during verification' && !firstMarker);
      bytes = JSON.stringify({commit: unknownCommit ? 'b'.repeat(40) : commit, network: 'coti-testnet'});
    }
    if (name === 'BUILD_MANIFEST.json') bytes = variant === 'changed manifest' ? manifest + '\n' : manifest;
    if (name === 'assets/current-12345678.js' && variant === 'changed asset') bytes = 'changed';
    return {status: bytes === undefined ? 404 : 200, arrayBuffer: async () => Buffer.from(bytes)};
  };
  const args = {build: f.build, commit, pagesManifestSha256, fetch};
  for (const [mode, error] of [
    ['wrong commit', /CW235_HOSTED_RELEASE/], ['changed manifest', /CW235_HOSTED_MANIFEST/],
    ['changed asset', /CW235_HOSTED_FILE/], ['changed during verification', /CW235_HOSTED_RELEASE/],
  ]) {
    variant = mode;
    requests.length = 0;
    await assert.rejects(verifyHostedRelease(args), error);
    if (mode === 'wrong commit') assert.deepEqual(requests, ['release.json']);
  }
  variant = undefined;
  requests.length = 0;
  const result = await verifyHostedRelease(args);
  assert.deepEqual(result, {commit, graph, releaseSha256, buildSha256, pagesManifestSha256, filesVerified: 3});
  assert.deepEqual(requests.slice(0, 2), ['release.json', 'BUILD_MANIFEST.json']);
  assert.equal(requests.at(-1), 'release.json');
  assert(!requests.includes('assets/predecessor.js'));
});
