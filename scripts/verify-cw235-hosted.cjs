'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {parseArgs} = require('node:util');
const {readStaticFiles, fileDigests, build13ManifestSha256} = require('./prepare-pages-static-site.cjs');

const origin = 'https://chainwhisper.app';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function verifyHostedRelease({build, commit, pagesManifestSha256, fetch = globalThis.fetch}) {
  assert(/^[0-9a-f]{40}$/.test(commit) && /^[0-9a-f]{64}$/.test(pagesManifestSha256), 'CW235_HOSTED_INPUT');
  const compiled = readStaticFiles(build);
  const marker = compiled.get('CW235_BUILD_IDENTITY.json');
  assert(marker && !compiled.has('DEX_BUILD_IDENTITY.json') && compiled.has('index.html'), 'CW235_LOCAL_BUILD');
  const {releaseSha256, ...identity} = JSON.parse(marker);
  const graph = identity.dex?.graph;
  assert(identity.schema === 'CW235_DESKTOP_CANDIDATE_V1' && identity.network === 'cotiTestnet' &&
    identity.p2p && identity.chat && /^[0-9a-f]{64}$/.test(graph) &&
    digest(JSON.stringify(identity)) === releaseSha256, 'CW235_LOCAL_IDENTITY');
  const names = [...compiled.keys()].sort();
  const files = fileDigests(compiled, names);
  const buildSha256 = digest(JSON.stringify(files));
  const deadline = AbortSignal.timeout(120000);
  let stamp = Date.now();

  async function get(name, fresh = false) {
    const route = name === 'index.html' ? '/' : '/' + name.split('/').map(encodeURIComponent).join('/');
    const response = await fetch(origin + route + (fresh ? '?verify=' + stamp++ : ''), {
      cache: 'no-store', redirect: 'error', signal: deadline,
    });
    assert.equal(response.status, 200, 'CW235_HOSTED_STATUS ' + name);
    return Buffer.from(await response.arrayBuffer());
  }

  async function assertRelease() {
    const release = JSON.parse(await get('release.json', true));
    assert(release.commit === commit && release.network === 'coti-testnet', 'CW235_HOSTED_RELEASE');
  }

  await assertRelease();
  const manifestBytes = await get('BUILD_MANIFEST.json', true);
  assert.equal(digest(manifestBytes), pagesManifestSha256, 'CW235_HOSTED_MANIFEST');
  const manifest = JSON.parse(manifestBytes);
  assert(manifest.schema === 'CHECKED_BETA_APP_STATIC_TREE_V1' && manifest.graph === graph &&
    manifest.releaseSha256 === releaseSha256 && manifest.buildSha256 === buildSha256 &&
    manifest.build13ManifestSha256 === build13ManifestSha256 && manifest.indexSha256 === files['index.html'],
  'CW235_HOSTED_IDENTITY');
  for (const name of names) assert.equal(manifest.files?.[name], files[name], 'CW235_HOSTED_FILE_LIST ' + name);

  for (let start = 0; start < names.length; start += 4) {
    await Promise.all(names.slice(start, start + 4).map(async name => {
      assert.equal(digest(await get(name)), files[name], 'CW235_HOSTED_FILE ' + name);
    }));
  }
  await assertRelease();
  return {commit, graph, releaseSha256, buildSha256, pagesManifestSha256, filesVerified: names.length};
}

module.exports = {verifyHostedRelease};
if (require.main === module) {
  const {values} = parseArgs({options: {build: {type: 'string'}, commit: {type: 'string'},
    'pages-manifest-sha256': {type: 'string'}}});
  verifyHostedRelease({build: values.build, commit: values.commit, pagesManifestSha256: values['pages-manifest-sha256']})
    .then(result => console.log(JSON.stringify(result)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
