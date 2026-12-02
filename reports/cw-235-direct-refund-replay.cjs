'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Module } = require('node:module');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { BrowserProvider, Interface, keccak256, toQuantity } = require('@coti-io/coti-ethers');

const app = path.resolve(__dirname, '..');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const markerSha256 = '26e3b7418ff3b308206ead47042909ada3d21aa13bdd2735348e76ae92d87281';
const nativeSha256 = '2299d62132b8e54af24532b693594d88d85b581a339a74b2093dd28b3ccf9231';
const endpoint = 'https://testnet.coti.io/rpc';

function loadApp(graph) {
  const name = path.join(app, 'cw235-direct-refund-replay.cjs');
  const source = [
    "export { CW235_DESKTOP_RELEASE } from './src/lib/cw235DesktopRelease';",
    "export { attestTradeHistoryV2Deployment, bindTradeHistoryV2ReadCapability } from './src/lib/tradeHistoryV2Chain';",
    "export { bindOwnerTradeV2MetaMaskCapability } from './src/lib/ownerTradeV2Capability';",
    "export { createDirectTradeV2Refund } from './src/lib/directTradeV2Refund';",
    "export { readDirectTradeV2PublicTradeTerms } from './src/lib/directTradeV2Actions';"
  ].join('\n');
  const { outputFiles } = require('esbuild').buildSync({
    absWorkingDir: app, stdin: { contents: source, resolveDir: app, sourcefile: path.basename(name) },
    bundle: true, format: 'cjs', platform: 'node', packages: 'external', write: false,
    define: { 'import.meta.env': JSON.stringify({ VITE_CW235_DESKTOP: 'cw-235', VITE_LOW_RPC_TRIAL: graph }) }
  });
  const result = new Module(name, module);
  result.filename = name;
  result.paths = Module._nodeModulePaths(app);
  result._compile(outputFiles[0].text, name);
  return { api: result.exports, bundleSha256: sha(outputFiles[0].text) };
}

async function main(markerPath, nativePath) {
  assert(markerPath && nativePath, 'Pass the compiled CW-235 marker and the archived public Direct native result.');
  const markerBytes = readFileSync(markerPath), nativeBytes = readFileSync(nativePath);
  assert.equal(sha(markerBytes), markerSha256, 'Compiled CW-235 marker');
  assert.equal(sha(nativeBytes), nativeSha256, 'Superseded Direct refund native evidence');
  const { releaseSha256, ...release } = JSON.parse(markerBytes);
  assert.equal(sha(JSON.stringify(release)), releaseSha256);
  const { api, bundleSha256 } = loadApp(release.dex.graph);
  assert.deepEqual(api.CW235_DESKTOP_RELEASE, release);
  const native = JSON.parse(nativeBytes);
  const component = release.p2p.components.find(row => row.protocol === 'direct-v2');
  const chainId = BigInt(release.p2p.chainId);
  assert.deepEqual([native.chainId, native.genesisHash, native.componentManifestSha256, native.contract, native.runtimeHash],
    [String(chainId), release.p2p.genesisHash, release.componentsManifestSha256, component.address, component.runtimeBytecodeHash]);
  const acceptance = native.receipts.find(row => row.name === 'accept public Direct counter');
  const claim = native.receipts.find(row => row.name === 'claim superseded Direct refund');
  const tradeId = native.rootId, owner = claim.actor, escrow = component.address;
  const before = acceptance.after.trades[tradeId], after = claim.after.trades[tradeId];
  assert.deepEqual([before.status, before.locked, after.status, after.locked], ['6', true, '6', false]);

  const allowed = new Set(['eth_chainId', 'eth_blockNumber', 'eth_getBlockByNumber', 'eth_getCode', 'eth_call',
    'eth_getTransactionByHash', 'eth_getTransactionReceipt']);
  let requests = 0, last = 0;
  async function rpc(method, params = []) {
    const id = ++requests;
    assert(allowed.has(method) && id <= 100, 'Read-only request scope');
    await delay(Math.max(0, 170 - (Date.now() - last)));
    last = Date.now();
    const response = await fetch(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(9000),
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
    const body = await response.json();
    assert(response.ok && body.id === id && !body.error && body.result != null,
      method + ' HTTP ' + response.status + ' RPC ' + (body.error?.code ?? ''));
    return body.result;
  }
  const block = async number => {
    const tag = number === 'latest' ? number : toQuantity(number);
    const found = await rpc('eth_getBlockByNumber', [tag, false]);
    return { ...found, number: Number(found.number) };
  };
  assert.equal((await block(0)).hash, native.genesisHash);
  assert.equal((await block(BigInt(component.deploymentBlock))).hash, component.deploymentBlockHash);
  const acceptedIn = await block(BigInt(acceptance.blockNumber));
  assert.equal(acceptedIn.hash, acceptance.blockHash);
  assert(acceptedIn.transactions.includes(acceptance.hash));
  const readCapability = await api.bindTradeHistoryV2ReadCapability({
    provider: { request: ({ method, params }) => rpc(method, params) }, expectedChainId: chainId, assertCurrent() {}
  });
  const deployment = await api.attestTradeHistoryV2Deployment({
    capability: readCapability, finalityLagBlocks: 5n,
    manifest: { protocol: 'direct-v2', chainId: String(chainId), contractAddress: escrow,
      deploymentBlock: component.deploymentBlock, runtimeBytecodeHash: component.runtimeBytecodeHash }
  });
  assert.equal(deployment.directSupersededRefund, true);

  const raw = await rpc('eth_getTransactionByHash', [claim.hash]);
  const receipt = await rpc('eth_getTransactionReceipt', [claim.hash]);
  assert.equal(receipt.transactionHash, claim.hash);
  assert.deepEqual([String(BigInt(receipt.blockNumber)), receipt.blockHash, String(BigInt(receipt.gasUsed))],
    [claim.blockNumber, claim.blockHash, claim.gasUsed]);
  const tx = { ...raw, data: raw.input, nonce: Number(raw.nonce), gasLimit: BigInt(raw.gas), gasPrice: BigInt(raw.gasPrice),
    value: BigInt(raw.value), maxFeePerGas: raw.maxFeePerGas == null ? null : BigInt(raw.maxFeePerGas) };
  const mined = { ...receipt, status: Number(receipt.status), blockNumber: Number(receipt.blockNumber),
    gasUsed: BigInt(receipt.gasUsed), gasPrice: BigInt(receipt.effectiveGasPrice),
    logs: receipt.logs.map(log => ({ ...log, blockNumber: Number(log.blockNumber), index: Number(log.logIndex) })) };
  const abi = new Interface(['function claimSupersededTradeRefund(uint256)',
    'event Transfer(address indexed from,address indexed to,uint256 amount)']);
  const data = abi.encodeFunctionData('claimSupersededTradeRefund', [tradeId]);
  assert.equal(tx.data, data);
  const payout = claim.transfers[0];
  const transfer = abi.encodeEventLog(abi.getEvent('Transfer'), [escrow, owner, native.refundBaseUnits]);
  assert.deepEqual([payout.from, payout.to, payout.amount], [escrow, owner, native.refundBaseUnits]);
  assert.equal(mined.logs.filter(log => log.address === payout.token && log.data === transfer.data &&
    log.topics.join(',') === transfer.topics.join(',')).length, 1);

  const browserProvider = new BrowserProvider({ request: async ({ method }) => {
    if (method === 'eth_accounts') return [owner];
    if (method === 'eth_chainId') return toQuantity(chainId);
    throw new Error('Replay wallet is read-only');
  } });
  try {
    let visibleReceipt = null;
    const capability = await api.bindOwnerTradeV2MetaMaskCapability({
      browserProvider, signer: await browserProvider.getSigner(owner), ownerAddress: owner, chainId, assertCurrent() {},
      readProvider: {
        getNetwork: async () => ({ chainId: BigInt(await rpc('eth_chainId')) }), getBlock: block,
        getTransaction: async hash => hash === claim.hash ? tx : null,
        getTransactionReceipt: async hash => hash === claim.hash ? visibleReceipt : null,
        getTransactionCount: async () => tx.nonce
      }
    });
    const ownerKey = [chainId, escrow, component.runtimeBytecodeHash, owner].join(':');
    let row = { id: 'public-direct-replay', revision: 1, activeOwner: ownerKey, ownerKey, createdAt: 0,
      sealed: JSON.stringify({ tradeId, record: { state: 'submitted', step: 'claim-superseded-refund', chainId: String(chainId),
        owner, to: escrow, nonce: tx.nonce, gasLimit: String(tx.gasLimit), gasPrice: String(mined.gasPrice),
        dataHash: keccak256(data), transactionHash: claim.hash } }) };
    const store = {
      active: async key => row.activeOwner === key ? row : null,
      replace: async (next, revision) => { assert.equal(row.revision, revision); row = next; }
    };
    const reopen = () => api.createDirectTradeV2Refund({ ownerAddress: owner, readCapability, deployment, store });
    assert.equal(await reopen().pending(), tradeId);
    assert.equal(await reopen().reconcile(capability, tradeId), 'pending');
    assert.equal(row.revision, 1);
    visibleReceipt = { ...mined, logs: [] };
    await assert.rejects(reopen().reconcile(capability, tradeId), /exact refund event/);
    assert.equal(await reopen().pending(), tradeId);
    visibleReceipt = { ...mined, logs: mined.logs.filter(log => log.address !== payout.token) };
    await assert.rejects(reopen().reconcile(capability, tradeId), /refund transfer/);
    assert.equal(await reopen().pending(), tradeId);
    visibleReceipt = mined;
    assert.equal(await reopen().reconcile(capability, tradeId), 'confirmed');
    assert.equal(await reopen().pending(), null);
    const record = JSON.parse(row.sealed).record;
    assert.deepEqual([record.transactionHash, record.blockHash, record.feeWei, record.state],
      [claim.hash, claim.blockHash, claim.feeWei, 'confirmed']);
    const terms = await api.readDirectTradeV2PublicTradeTerms({ ownerAddress: owner, capability: readCapability, deployment, tradeId });
    assert.deepEqual([terms.maker, terms.tradeId, terms.status, terms.offerLocked], [owner, tradeId, 'superseded', false]);

    process.stdout.write(JSON.stringify({
      schema: 'CW235_APP_DIRECT_REFUND_REPLAY_V1', releaseSha256, markerSha256, bundleSha256, nativeSha256,
      chainId: String(chainId), genesisHash: native.genesisHash, escrow, runtimeBytecodeHash: component.runtimeBytecodeHash,
      attestationBlock: deployment.attestationBlock, tradeId, maker: owner,
      before: { receipt: acceptance.hash, blockHash: acceptance.blockHash, locked: before.locked, fromArchivedNativeState: true },
      after: { receipt: claim.hash, blockHash: claim.blockHash, status: terms.status, locked: terms.offerLocked,
        token: payout.token, payoutBaseUnits: native.refundBaseUnits, feeWei: record.feeWei },
      missingReceiptRemainsPending: true, missingEventKeepsLock: true, missingTransferKeepsLock: true,
      canonicalReceiptClearsPending: true,
      publicReads: requests, connectedWallet: false, journal: 'in-memory replay', transactionsSent: 0
    }, null, 2) + '\n');
  } finally {
    browserProvider.destroy();
  }
}

main(process.argv[2], process.argv[3]).catch(error => { console.error(error.message); process.exitCode = 1; });
