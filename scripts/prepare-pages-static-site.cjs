'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto'),{execFileSync}=require('node:child_process'),{parseArgs}=require('node:util');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const safe=name=>typeof name==='string'&&!name.includes('\\')&&!path.posix.isAbsolute(name)&&name.split('/').every(p=>p&&p!=='.'&&p!=='..');
const build13Graph='5045070b8faad2caab781e2981ad3300b7d916016b7a1d354fe59b12a1d1c239';
const build13ManifestSha256='62412e4b563a8435015e129a92885eaaacab2d13a0894a4332f26329de584956';

const fileDigests=(files,names=[...files.keys()].sort((a,b)=>a.localeCompare(b)))=>
 Object.fromEntries(names.map(name=>[name,sha(files.get(name))]));

function readStaticFiles(directory) {
 const files=new Map();
 function walk(current,prefix='') {
  for(const entry of fs.readdirSync(current,{withFileTypes:true})) {
   const name=prefix+entry.name,file=path.join(current,entry.name);assert(safe(name)&&!entry.isSymbolicLink(),'PAGES_BUILD_PATH');
   if(entry.isDirectory())walk(file,name+'/');else{assert(entry.isFile(),'PAGES_BUILD_FILE');files.set(name,fs.readFileSync(file));}
  }
 }
 walk(directory);
 return files;
}

function prepareStaticSite({build,output,graph,previous=[],rehearsalReleaseSha256,cw235BuildSha256,cw235PreviousManifestSha256}) {
 assert(/^[0-9a-f]{64}$/.test(graph),'PAGES_GRAPH');assert(!fs.existsSync(output),'PAGES_OUTPUT_EXISTS');
 const rehearsal=rehearsalReleaseSha256!==undefined,combinedRelease=cw235BuildSha256!==undefined;
 assert(!(rehearsal&&combinedRelease),'PAGES_CW235_MODE');
 if(cw235PreviousManifestSha256!==undefined)
  assert(combinedRelease&&/^[0-9a-f]{64}$/.test(cw235PreviousManifestSha256),'PAGES_CW235_PREDECESSOR_HASH');
 const files=readStaticFiles(build),retained=[];
 const index=files.get('index.html');assert(index,'PAGES_INDEX');
 const candidate=files.get('CW235_BUILD_IDENTITY.json'),dex=files.get('DEX_BUILD_IDENTITY.json');
 const buildSha256=rehearsal||combinedRelease?sha(JSON.stringify(fileDigests(files,[...files.keys()].sort()))):undefined;
 let combinedReleaseSha256;
 if(!rehearsal&&!combinedRelease) {
  assert(dex&&!candidate,'PAGES_BUILD_IDENTITY_MISSING');
  const identity=JSON.parse(dex);assert(identity.schema==='CURRENT_DEX_BUILD_V1'&&identity.graph===graph,'PAGES_BUILD_IDENTITY_MISMATCH');
 }else{
  assert(candidate&&!dex&&!files.has('release.json')&&!files.has('BUILD_MANIFEST.json'),'PAGES_CW235_IDENTITY');
  const {releaseSha256,...identity}=JSON.parse(candidate);
  assert(identity.schema==='CW235_DESKTOP_CANDIDATE_V1'&&identity.network==='cotiTestnet'&&identity.releaseAdmission===false&&
   identity.dex?.graph===graph&&identity.p2p&&identity.chat&&sha(JSON.stringify(identity))===releaseSha256,'PAGES_CW235_IDENTITY');
  combinedReleaseSha256=releaseSha256;
  if (rehearsal) {
   assert(releaseSha256===rehearsalReleaseSha256,'PAGES_CW235_IDENTITY');
   assert(previous.length===1&&previous[0].manifest.graph===build13Graph,'PAGES_CW235_BUILD13_REQUIRED');
  } else {
   assert(buildSha256===cw235BuildSha256,'PAGES_CW235_BUILD_HASH');
   const [source]=previous;
   const prior=source?.manifest;
   const fromBuild13=prior?.graph===build13Graph&&source.manifestSha256===build13ManifestSha256;
   const sameRelease=prior?.graph===graph&&prior.releaseSha256===releaseSha256&&prior.build13ManifestSha256===build13ManifestSha256;
   const repeatedRelease=sameRelease&&prior.buildSha256===cw235BuildSha256;
   const pinnedPrevious=cw235PreviousManifestSha256!==undefined&&sameRelease&&source.manifestSha256===cw235PreviousManifestSha256;
   assert(previous.length===1&&(repeatedRelease||pinnedPrevious||(cw235PreviousManifestSha256===undefined&&fromBuild13)),'PAGES_CW235_PREDECESSOR');
  }
 }
 for(const match of index.toString().matchAll(/(?:src|href)="\/?(assets\/[^"?#]+)"/g))assert(files.has(match[1]),'PAGES_ENTRY_ASSET');
 for(const source of previous) {
  assert(source.manifest.schema==='CHECKED_BETA_APP_STATIC_TREE_V1'&&/^[0-9a-f]{64}$/.test(source.manifest.graph),'PAGES_PREVIOUS_GRAPH');
  for(const [name,digest]of Object.entries(source.manifest.files)) {
   assert(safe(name)&&/^[0-9a-f]{64}$/.test(digest),'PAGES_PREVIOUS_PATH');
   if(!name.startsWith('assets/'))continue;
   const bytes=source.read(name);assert(sha(bytes)===digest,'PAGES_PREVIOUS_HASH');
   if(files.has(name))assert(sha(files.get(name))===digest,'PAGES_ASSET_COLLISION');
   else{files.set(name,bytes);retained.push({name,source:source.id,sha256:digest});}
  }
 }
 // Retain immutable files for open tabs, never old HTML, contract configuration or pending records.
 for(const [name,bytes]of files){const file=path.join(output,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes,{flag:'wx'});}
 const manifest={
  schema:rehearsal?'CW235_LOCAL_PAGES_REHEARSAL_V1':'CHECKED_BETA_APP_STATIC_TREE_V1',
  graph,indexSha256:sha(index),
  ...(combinedReleaseSha256===undefined?{}:{releaseSha256:combinedReleaseSha256,build13ManifestSha256}),
  ...(rehearsal?{releaseAdmission:false}:{}),
  ...(combinedRelease?{buildSha256:cw235BuildSha256}:{}),
  files:fileDigests(files),
 };
 return {manifest,retained,buildSha256};
}
function retainedBuild13(directory) {
 const root=fs.realpathSync.native(directory);
 const read=name=>{
  assert(safe(name),'PAGES_BUILD13_PATH');
  const file=path.join(root,name),stat=fs.lstatSync(file);
  assert(stat.isFile()&&fs.realpathSync.native(file)===file,'PAGES_BUILD13_FILE');
  return fs.readFileSync(file);
 };
 const bytes=read('BUILD_MANIFEST.json');
 assert(sha(bytes)===build13ManifestSha256,'PAGES_BUILD13_MANIFEST');
 return {id:build13ManifestSha256,manifest:JSON.parse(bytes),read};
}

function gitSource(ref,cwd) {
 const git=args=>execFileSync('git',args,{cwd,maxBuffer:32*1024*1024});
 const id=git(['rev-parse','--verify',ref+'^{commit}']).toString().trim();assert(/^[0-9a-f]{40}$/.test(id),'PAGES_PREVIOUS_COMMIT');
 const read=name=>{assert(safe(name),'PAGES_GIT_PATH');const file=name==='BUILD_MANIFEST.json'?name:'site/'+name;assert(git(['ls-tree',id,'--',file]).toString().startsWith('100644 blob '),'PAGES_GIT_FILE');return git(['show',id+':'+file]);};
 return {id,manifest:JSON.parse(read('BUILD_MANIFEST.json')),read};
}
// The hosted site as the previous release: BUILD_MANIFEST.json names its files; prepareStaticSite checks each hash.
// CW-138: `local` returns bytes that this machine already has for a name (the new build or the retained-file cache).
// A local copy is used only when its hash equals the hosted manifest; every other file is requested from the site.
async function httpSource(base,{fetch:request=globalThis.fetch,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),limit=32*1024*1024,parallel=8,local=()=>null}={}) {
 let origin=null;try{origin=new URL(base);}catch{origin=null;}
 assert(origin&&origin.protocol==='https:'&&!origin.username&&!origin.password&&!origin.search&&!origin.hash,'PAGES_HTTP_URL');
 const root=origin.href.replace(/\/+$/,'');
 async function load(url) {
  for(let attempt=1;;attempt++) {
   let response=null;try{response=await request(url,{redirect:'error',signal:AbortSignal.timeout(60000)});}catch(error){if(attempt===3)throw new Error('PAGES_HTTP_REQUEST',{cause:error});}
   if(response&&response.status===200){const bytes=Buffer.from(await response.arrayBuffer());assert(bytes.length<=limit,'PAGES_HTTP_SIZE');return bytes;}
   // Repeat only a temporary answer. A missing or moved file stops at once.
   assert(attempt<3&&(!response||response.status===429||response.status>=500),'PAGES_HTTP_STATUS');await wait(1000*attempt);
  }
 }
 // The manifest changes with each release, so it must not come from a cache. Hash-named files do not change.
 const manifestBytes=await load(root+'/BUILD_MANIFEST.json?v='+Date.now());
 let manifest;try{manifest=JSON.parse(manifestBytes);}catch{throw new Error('PAGES_HTTP_MANIFEST');}
 assert(manifest&&manifest.files&&typeof manifest.files==='object'&&!Array.isArray(manifest.files),'PAGES_HTTP_MANIFEST');
 const names=Object.keys(manifest.files).filter(name=>safe(name)&&name.startsWith('assets/')),bytes=new Map();let next=0;
 let reused=0;
 await Promise.all(Array.from({length:Math.min(parallel,names.length)},async()=>{while(next<names.length){const name=names[next++];
  let have=null;try{have=local(name);}catch{have=null;}
  if(Buffer.isBuffer(have)&&have.length<=limit&&sha(have)===manifest.files[name]){bytes.set(name,have);reused++;}
  else bytes.set(name,await load(root+'/'+name.split('/').map(encodeURIComponent).join('/')));}}));
 return {id:root,manifestSha256:sha(manifestBytes),manifest,reused,requested:names.length-reused,read:name=>{assert(bytes.has(name),'PAGES_HTTP_FILE');return bytes.get(name);}};
}
// Reads one safe asset name from the new build or from the retained-file cache. Never follows a link.
function localAssets(directories) {
 return name=>{
  if(!safe(name)||!name.startsWith('assets/'))return null;
  for(const directory of directories){const file=path.join(directory,name);let stat=null;try{stat=fs.lstatSync(file);}catch{stat=null;}if(stat&&stat.isFile())return fs.readFileSync(file);}
  return null;
 };
}
// Saves the assets of the prepared site for the next deploy. The next run checks each hash again.
function saveRetainedCache(output,cache) {
 const from=path.join(output,'assets');if(!fs.existsSync(from))return 0;
 fs.rmSync(cache,{recursive:true,force:true});fs.mkdirSync(path.join(cache,'assets'),{recursive:true});let count=0;
 for(const entry of fs.readdirSync(from,{withFileTypes:true}))if(entry.isFile()){fs.copyFileSync(path.join(from,entry.name),path.join(cache,'assets',entry.name));count++;}
 return count;
}
module.exports={prepareStaticSite,gitSource,httpSource,localAssets,saveRetainedCache,readStaticFiles,fileDigests,build13ManifestSha256};
if(require.main===module)(async()=>{
 const {values}=parseArgs({options:{build:{type:'string'},output:{type:'string'},graph:{type:'string'},'previous-ref':{type:'string',multiple:true,default:[]},'previous-url':{type:'string',multiple:true,default:[]},'retained-cache':{type:'string'},
  'cw235-rehearsal':{type:'string'},'cw235-build-sha256':{type:'string'},'cw235-previous-manifest-sha256':{type:'string'},'build13-directory':{type:'string'}}});
 assert(values.build&&values.output&&values.graph,'PAGES_USAGE');
 const rehearsalReleaseSha256=values['cw235-rehearsal'];
 const build13Directory=values['build13-directory'];
 const cw235BuildSha256=values['cw235-build-sha256'];
 if(cw235BuildSha256!==undefined)assert(/^[0-9a-f]{64}$/.test(cw235BuildSha256)&&!build13Directory&&
  values['previous-url'].length===1&&values['previous-ref'].length===0,'PAGES_CW235_RELEASE_USAGE');
 assert(Boolean(rehearsalReleaseSha256)===Boolean(build13Directory),'PAGES_CW235_REHEARSAL_USAGE');
 if(rehearsalReleaseSha256)assert(!values['previous-ref'].length&&!values['previous-url'].length&&!values['retained-cache'],'PAGES_CW235_REHEARSAL_LOCAL_ONLY');
 const previous=values['previous-ref'].map(ref=>gitSource(ref,process.cwd()));const local=localAssets([values.build,...(values['retained-cache']?[values['retained-cache']]:[])]);let reused=0,requested=0;
 for(const url of values['previous-url']){const source=await httpSource(url,{local});reused+=source.reused;requested+=source.requested;previous.push(source);}
 if(build13Directory)previous.push(retainedBuild13(build13Directory));
 const result=prepareStaticSite({build:values.build,output:values.output,graph:values.graph,previous,rehearsalReleaseSha256,cw235BuildSha256,
  cw235PreviousManifestSha256:values['cw235-previous-manifest-sha256']});
 fs.writeFileSync(path.resolve(values.output)+'.manifest.json',JSON.stringify(result.manifest,null,2)+'\n',{flag:'wx'});
 const cached=values['retained-cache']?saveRetainedCache(values.output,values['retained-cache']):0;
 console.log(JSON.stringify({status:rehearsalReleaseSha256?'CW235_LOCAL_PAGES_REHEARSED':'PAGES_STATIC_SITE_PREPARED',files:Object.keys(result.manifest.files).length,retainedAssets:result.retained.length,reusedLocalAssets:reused,requestedHostedAssets:requested,cachedAssets:cached,indexSha256:result.manifest.indexSha256,buildSha256:result.buildSha256}));
})().catch(error=>{console.error(error);process.exit(1);});
