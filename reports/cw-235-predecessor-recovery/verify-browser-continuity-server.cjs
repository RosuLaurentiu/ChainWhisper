'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const {createRequire} = require('node:module');
const path = require('node:path');

const [app, work, mode] = process.argv.slice(2);
assert(path.isAbsolute(app) && path.isAbsolute(work));
assert(mode === undefined || mode === '--current');
const hash = data => createHash('sha256').update(data).digest('hex');
const moduleNames = ['currentDexPendingAttempt.ts', 'currentDexPoolProofError.ts', 'linkTradeV2CreationStore.ts'];
const predecessor = 'f24640fa06935d6d3f53cf3285da0b3323e434c6';
const current = mode === '--current';
const release = path.join(app, current ? '.tmp/cw235-pool-pages-repro' : '.tmp/cw235-two-pool-release');
const candidate = path.join(release, current ? 'linux-dist' : 'desktop-a');
const rehearsal = path.join(release, current ? 'pages-site' : 'pages-rehearsal');
const evidence = current ? JSON.parse(fs.readFileSync(path.join(app, 'reports/cw-235-active-pool-pages-rehearsal.json'))) : null;
const successor = evidence?.sourceCommit ?? '2de6ce6cb69fa96c3c4217b7c56741cba77f6378';
const esbuild = createRequire(path.join(app, 'package.json'))('esbuild');
const marker = fs.readFileSync(path.join(candidate, 'CW235_BUILD_IDENTITY.json'));
assert.equal(hash(marker), '26e3b7418ff3b308206ead47042909ada3d21aa13bdd2735348e76ae92d87281');
const {dex, p2p, releaseSha256} = JSON.parse(marker);
const oldManifestBytes = fs.readFileSync(path.join(work, 'old-app/BUILD_MANIFEST.json'));
assert.equal(hash(oldManifestBytes), '62412e4b563a8435015e129a92885eaaacab2d13a0894a4332f26329de584956');
const old = JSON.parse(oldManifestBytes);
const nextManifestBytes = fs.readFileSync(current ? path.join(rehearsal, 'BUILD_MANIFEST.json') : path.join(release, 'pages-rehearsal.manifest.json'));
const next = JSON.parse(nextManifestBytes);
assert.equal(next.releaseSha256, releaseSha256);
if (current) {
  assert.equal(evidence.schema, 'CW235_ACTIVE_POOL_PAGES_REHEARSAL_V1');
  assert.equal(evidence.byteIdentical, true);
  assert.equal(hash(marker), evidence.markerSha256);
  assert.equal(hash(nextManifestBytes), evidence.pagesManifestSha256);
  assert.equal(next.buildSha256, evidence.buildSha256);
  assert.equal(releaseSha256, evidence.localPagesVerification.releaseSha256);
  assert.equal(dex.graph, evidence.localPagesVerification.graph);
  assert.equal(JSON.parse(fs.readFileSync(path.join(rehearsal, 'release.json'))).commit, successor);
}
const originalIndex = fs.readFileSync(path.join(work, 'old-app/index.html'));
assert.equal(hash(originalIndex), old.indexSha256);
const currentIndex = fs.readFileSync(path.join(candidate, 'index.html'));
assert.equal(hash(currentIndex), next.indexSha256);
const entry = bytes => /<script type="module" crossorigin src="([^\"]+)"/.exec(String(bytes))[1];
const currentBook = p2p.components.find(row => row.contract === 'ChainWhisperPrivateOTCEscrowV2');
assert(currentBook && /^0x[0-9a-f]{40}$/i.test(currentBook.address));
const direct = current ? p2p.components.find(row => row.protocol === 'direct-v2') : null;
if (current) assert(direct && /^0x[0-9a-f]{40}$/.test(direct.address) && /^0x[0-9a-f]{64}$/.test(direct.runtimeBytecodeHash));

function bundle(commit, directory) {
  fs.mkdirSync(directory, {recursive: true});
  const hashes = {};
  for (const filename of moduleNames) {
    const bytes = execFileSync('git', ['show', `${commit}:src/lib/${filename}`], {cwd: app});
    const target = path.join(directory, filename);
    if (fs.existsSync(target)) assert(fs.readFileSync(target).equals(bytes));
    else fs.writeFileSync(target, bytes, {flag: 'wx'});
    hashes[filename] = hash(bytes);
  }
  const {outputFiles} = esbuild.buildSync({bundle: true, format: 'esm', platform: 'browser', write: false,
    stdin: {resolveDir: directory, contents: 'export * from "./currentDexPendingAttempt.ts"; export * from "./linkTradeV2CreationStore.ts";'}});
  return {bytes: Buffer.from(outputFiles[0].contents), hashes};
}

const before = bundle(predecessor, path.join(work, 'old-sources'));
const after = bundle(successor, path.join(work, 'new-sources'));
const config = {
  old: {graph: old.graph, core: '0xbbe7fc39f326fdebc018476cde9b46bf71af90b1', book: '0x17c75096ffa51bd27541bcd2ff06e1d616c00b16', entry: entry(originalIndex)},
  next: {graph: dex.graph, core: dex.core, book: currentBook.address, entry: entry(currentIndex),
    entrySha256: next.files[entry(currentIndex).slice(1)]},
  releaseSha256, chainId: dex.chainId, oldCommit: predecessor, candidateCommit: successor,
  ...(current ? {buildSha256: next.buildSha256, pagesManifestSha256: hash(nextManifestBytes), direct} : {}),
  sourceHashes: {old: before.hashes, next: after.hashes},
};
const types = {'.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2'};
let active = 'old';
const server = http.createServer((request, response) => {
  const send = (status, data, type = 'application/json') => response.writeHead(status,
    {'Content-Type': type, 'Cache-Control': 'no-store'}).end(data);
  const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
  if (pathname === '/__switch' && request.method === 'POST') { active = 'next'; return send(200, '{}'); }
  if (pathname === '/__rollback' && request.method === 'POST') { active = 'old'; return send(200, '{}'); }
  if (pathname === '/__stop' && request.method === 'POST') { send(200, '{}'); return server.close(); }
  if (request.method !== 'GET') return send(405, '{}');
  if (pathname === '/__blank') return send(200, '<title>Isolated test</title>', 'text/html');
  if (pathname === '/__config') return send(200, JSON.stringify(config));
  if (pathname === '/__journal.mjs') return send(200, (active === 'old' ? before : after).bytes, types['.mjs']);
  if (current && pathname === '/__candidate-journal.mjs') return send(200, after.bytes, types['.mjs']);
  if (pathname === '/') return send(200, active === 'old' ? originalIndex : currentIndex, types['.html']);
  const name = decodeURIComponent(pathname).slice(1);
  const manifest = active === 'old' ? old : next;
  if (!name.split('/').every(item => item && item !== '.' && item !== '..' && !item.includes('\\'))) return send(404, '{}');
  // Open candidate tabs still request hash-named assets after restoring the old entry.
  const pinned = Object.hasOwn(manifest.files, name) ? manifest.files[name] :
    active === 'old' && name.startsWith('assets/') && Object.hasOwn(next.files, name) ? next.files[name] : null;
  if (!pinned) return send(404, '{}');
  const file = path.join(active === 'old' ? rehearsal : candidate, name);
  if (!fs.existsSync(file)) return send(404, '{}');
  const bytes = fs.readFileSync(file);
  if (hash(bytes) !== pinned) return send(404, '{}');
  send(200, bytes, types[path.extname(name)] ?? 'application/octet-stream');
});
server.listen(0, '127.0.0.1', () => console.log(`http://127.0.0.1:${server.address().port}`));
setTimeout(() => server.close(), 180000).unref();
