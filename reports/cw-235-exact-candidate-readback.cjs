'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {createRequire} = require('node:module');
const path = require('node:path');

const [validation, compiledMarker] = process.argv.slice(2);
assert(path.isAbsolute(validation) && path.isAbsolute(compiledMarker) && process.argv.length === 4);
const {keccak256, toQuantity} = createRequire(path.join(validation, 'package.json'))('ethers');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = (file, expected) => {
  const bytes = readFileSync(file);
  assert.equal(sha(bytes), expected, path.basename(file));
  return JSON.parse(bytes);
};
const markerSha256 = '26e3b7418ff3b308206ead47042909ada3d21aa13bdd2735348e76ae92d87281';
const {releaseSha256, ...marker} = read(compiledMarker, markerSha256);
assert.equal(sha(JSON.stringify(marker)), releaseSha256);
assert.equal(marker.releaseAdmission, false);
const {dex, p2p, chat, dexRecorders} = marker;
const dexSource = path.join(validation, 'candidates/cw-233-dex-audit-build-2');
const dexManifest = read(path.join(dexSource, 'manifest.json'), '8459f3c98789860e4e3a6270540075b812507604007906c3a88c0589523a0d6d');
assert.equal(dexManifest.graphSha256, dex.graph);
assert.equal(sha(JSON.stringify(dexManifest.graph)), dex.graph);
const coreArtifactPath = 'contracts/dex/ChainWhisperDexCore.sol/ChainWhisperDexCore.json';
const coreEntry = dexManifest.graph.find(row => row.path === coreArtifactPath);
const coreArtifact = read(path.join(dexSource, 'snapshot', coreEntry.path), coreEntry.sha256);
assert.equal(sha(JSON.stringify(coreArtifact.abi)), dex.protocol.coreAbiSha256);

const componentsSource = path.join(validation, 'candidates/cw-225-components-build-1');
const componentManifest = read(path.join(componentsSource, 'manifest.json'), marker.componentsManifestSha256);
const deployment = read(path.join(validation, 'reports/cw-225-testnet-component-deployment.json'), marker.componentDeploymentSha256);
const components = [...p2p.components, ...Object.values(chat)];
assert.equal(deployment.manifestSha256, marker.componentsManifestSha256);
assert.equal(deployment.chainId, dex.chainId);
assert.equal(deployment.genesisHash, dex.genesisHash);
assert.equal(components.length, 12);
assert.equal(new Set(components.map(row => row.contract)).size, 12);
for (const row of components) {
  const artifact = componentManifest.artifacts.find(entry => entry.contractName === row.contract);
  const abi = read(path.join(componentsSource, artifact.artifact), artifact.sha256).abi;
  assert.equal(sha(JSON.stringify(abi)), row.abiSha256, row.contract);
}

const expected = new Map();
function add(group, address, runtimeHash) {
  address = address.toLowerCase();
  assert(/^0x[0-9a-f]{40}$/.test(address) && /^0x[0-9a-f]{64}$/.test(runtimeHash));
  if (expected.has(address)) {
    assert.equal(expected.get(address).runtimeHash, runtimeHash, address);
    expected.get(address).groups.add(group);
  } else expected.set(address, {runtimeHash, groups: new Set([group])});
}
const dexRuntimes = [...dex.runtimes, ...dex.companions, ...dex.pairs.flatMap(pair => pair.companions)];
assert.equal(new Set(dexRuntimes.map(row => row[1])).size, 63);
for (const [, address, runtime] of dexRuntimes) add('dex', address, runtime);
for (const [address, runtime] of dex.tokens) add('dex-tokens', address, runtime);
for (const row of p2p.registeredTokens) add('p2p-tokens', row.address, row.runtimeBytecodeHash);
for (const row of p2p.components) add('p2p', row.address, row.runtimeBytecodeHash);
for (const row of Object.values(chat)) add('chat', row.address, row.runtimeBytecodeHash);
assert.equal(dexRecorders.manifests.length, 6);
for (const row of dexRecorders.manifests) {
  assert.equal(row.sourceGraph, dex.graph);
  assert.equal(row.source.toLowerCase(), dex.core);
  assert.equal(dex.pairs.find(pair => pair.canonicalId === row.canonicalId).marketId, row.market);
  add('price-recorders', row.address, row.runtimeHash);
}

const endpoint = 'https://testnet.coti.io/rpc';
const deadline = AbortSignal.timeout(60000);
let reads = 0;
async function rpc(method, params = []) {
  const id = ++reads;
  assert(id <= 110 && ['eth_chainId', 'eth_getBlockByNumber', 'eth_getCode'].includes(method));
  const response = await fetch(endpoint, {method: 'POST', redirect: 'error', signal: deadline,
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify({jsonrpc: '2.0', id, method, params})});
  assert.equal(response.status, 200, method);
  const result = await response.json();
  assert(result.id === id && !result.error && result.result != null, method);
  return result.result;
}

async function main() {
  assert.equal(String(BigInt(await rpc('eth_chainId'))), dex.chainId);
  assert.equal((await rpc('eth_getBlockByNumber', ['0x0', false])).hash, dex.genesisHash);
  const latest = await rpc('eth_getBlockByNumber', ['latest', false]);
  const height = toQuantity(BigInt(latest.number) - 2n);
  const head = await rpc('eth_getBlockByNumber', [height, false]);
  assert(/^0x[0-9a-f]{64}$/.test(head.hash));
  const at = {blockHash: head.hash, requireCanonical: true};
  const entries = [...expected].sort(([a], [b]) => a.localeCompare(b));
  for (let start = 0; start < entries.length; start += 4) {
    await Promise.all(entries.slice(start, start + 4).map(async ([address, {runtimeHash}]) => {
      assert.equal(keccak256(await rpc('eth_getCode', [address, at])), runtimeHash, address);
    }));
  }
  assert.equal((await rpc('eth_getBlockByNumber', [height, false])).hash, head.hash);
  const code = entries.map(([address, {runtimeHash, groups}]) => ({address, runtimeHash, groups: [...groups].sort()}));
  const counts = {};
  for (const row of code) for (const group of row.groups) counts[group] = (counts[group] ?? 0) + 1;
  console.log(JSON.stringify({releaseSha256, markerSha256, chainId: dex.chainId, genesisHash: dex.genesisHash,
    dexGraph: dex.graph, dexCore: dex.core, dexCoreAbiSha256: dex.protocol.coreAbiSha256,
    componentsManifestSha256: marker.componentsManifestSha256, componentDeploymentSha256: marker.componentDeploymentSha256,
    canonicalBlock: {number: String(BigInt(height)), hash: head.hash},
    contractRuntimes: code.length, groups: counts, codeListSha256: sha(JSON.stringify(code)),
    componentAbisVerified: components.length, reads, readOnly: true, releaseAdmission: false}, null, 2));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
