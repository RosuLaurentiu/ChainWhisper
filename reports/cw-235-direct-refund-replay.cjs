'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Module, createRequire } = require('node:module');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { BrowserProvider, Interface, keccak256, toQuantity } = require('@coti-io/coti-ethers');

const app = path.resolve(__dirname, '..');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const markerSha256 = '26e3b7418ff3b308206ead47042909ada3d21aa13bdd2735348e76ae92d87281';
const publicProofSha256 = '2299d62132b8e54af24532b693594d88d85b581a339a74b2093dd28b3ccf9231';
const privateProofSha256 = '97a563690f53287fcd2e54f04434e76eb7f08a6a071c151b45fd187da9f96403';
const endpoint = 'https://testnet.coti.io/rpc';

function loadApp(graph) {
  const name = path.join(app, 'cw235-direct-refund-replay.cjs');
  const source = [
    "export { CW235_DESKTOP_RELEASE } from './src/lib/cw235DesktopRelease';",
    "export { attestTradeHistoryV2Deployment, bindTradeHistoryV2ReadCapability } from './src/lib/tradeHistoryV2Chain';",
    "export { bindOwnerTradeV2MetaMaskCapability } from './src/lib/ownerTradeV2Capability';",
    "export { createDirectTradeV2Refund } from './src/lib/directTradeV2Refund';",
    "export { readDirectTradeV2PublicTradeTerms, readDirectTradeV2TradeTerms } from './src/lib/directTradeV2Actions';",
    "export { decryptPrivateUint256Output } from './src/lib/privateUint256';"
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

function loadEngineeringPrivacy(nativePath, owner, authorize) {
  const validation = path.resolve(path.dirname(nativePath), '..');
  const requireValidation = createRequire(path.join(validation, 'package.json'));
  const directory = './candidates/concentrated-creation-fit-2026-09-20/';
  const { ROLES, COTI_TESTNET_POLICY } = requireValidation(directory + 'testnet-four-product-preflight.cjs');
  assert.equal(COTI_TESTNET_POLICY.endpoint, endpoint);
  assert.equal(ROLES.user.toLowerCase(), owner, 'Private replay requires the original engineering maker.');
  const loader = requireValidation.resolve(directory + 'integrated-testnet-credentials.cjs');
  assert.equal(sha(readFileSync(loader)), 'a12c11a9838ce115a542c4f0623ce5e0fa30b14a94c4d661e5d01e2215712823');
  const roles = Object.fromEntries(Object.entries(ROLES).map(([role, address]) => [role, { address }]));
  const { userKeys } = requireValidation(loader).loadTestnetCredentials({
    provider: Object.freeze({}), roles, assertAuthorized: authorize
  });
  const aesKey = userKeys.user;
  assert(typeof aesKey === 'string' && aesKey.length === 32);
  return () => ({ aesKey });
}

const privateMode = process.argv[4] === '--engineering-private';
async function main(markerPath, nativePath) {
  assert(markerPath && nativePath && process.argv.length === (privateMode ? 5 : 4),
    'Pass the compiled CW-235 marker and archived Direct result, with --engineering-private for the private fixture.');
  const nativeSha256 = privateMode ? privateProofSha256 : publicProofSha256;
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
  assert.deepEqual([native.chainId, native.genesisHash, native.contract.toLowerCase(), native.runtimeHash],
    [String(chainId), release.p2p.genesisHash, component.address, component.runtimeBytecodeHash]);
  if (privateMode) {
    assert.equal(native.componentDeploymentSha256, release.componentDeploymentSha256);
    assert(native.exactMakerRefund && native.originalDepositLockedUntilClaim && native.bothLocksCleared);
  } else {
    assert.equal(native.componentManifestSha256, release.componentsManifestSha256);
  }
  const acceptance = native.receipts.find(row => row.name === (privateMode ? 'accept-counter' : 'accept public Direct counter'));
  const claim = native.receipts.find(row => row.name === (privateMode ? 'claim-superseded-refund' : 'claim superseded Direct refund'));
  const tradeId = native.rootId, owner = claim.actor.toLowerCase(), escrow = component.address;
  if (!privateMode) {
    const before = acceptance.after.trades[tradeId], after = claim.after.trades[tradeId];
    assert.deepEqual([before.status, before.locked, after.status, after.locked], ['6', true, '6', false]);
  }
  const amount = privateMode ? native.supersededRefund.baseUnits : native.refundBaseUnits;
  const token = (privateMode ? native.supersededRefund.token : claim.transfers[0].token).toLowerCase();
  assert(BigInt(amount) > 0n && /^0x[0-9a-f]{40}$/.test(token));
  if (privateMode) assert.equal(native.supersededRefund.recipient.toLowerCase(), owner);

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
  const abi = new Interface(['function claimSupersededTradeRefund(uint256)', privateMode
    ? 'event Transfer(address indexed from,address indexed to,(uint256 ciphertextHigh,uint256 ciphertextLow) senderValue,(uint256 ciphertextHigh,uint256 ciphertextLow) receiverValue)'
    : 'event Transfer(address indexed from,address indexed to,uint256 amount)']);
  const data = abi.encodeFunctionData('claimSupersededTradeRefund', [tradeId]);
  assert.equal(tx.data, data);
  const transferEvent = abi.getEvent('Transfer');
  const transfers = mined.logs.filter(log => log.address === token && log.topics[0] === transferEvent.topicHash);
  assert.equal(transfers.length, 1);
  const transfer = abi.decodeEventLog(transferEvent, transfers[0].data, transfers[0].topics);
  assert.deepEqual([transfer.from.toLowerCase(), transfer.to.toLowerCase()], [escrow, owner]);
  if (!privateMode) assert.equal(transfer.amount.toString(), amount);

  const browserProvider = new BrowserProvider({ request: async ({ method }) => {
    if (method === 'eth_accounts') return [owner];
    if (method === 'eth_chainId') return toQuantity(chainId);
    throw new Error('Replay wallet is read-only');
  } });
  try {
    let visibleReceipt = null, privacyReads = 0;
    const signer = await browserProvider.getSigner(owner);
    const capability = await api.bindOwnerTradeV2MetaMaskCapability({
      browserProvider, signer, ownerAddress: owner, chainId, assertCurrent() {},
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
    const programDigest = sha(readFileSync(__filename));
    const authorize = () => {
      assert(privateMode && sha(readFileSync(__filename)) === programDigest);
      assert.equal(sha(readFileSync(nativePath)), nativeSha256);
      assert.equal(sha(readFileSync(markerPath)), markerSha256);
    };
    const getPrivateCapability = async () => {
      authorize();
      privacyReads++;
      if (privacyReads === 1) {
        const getUserOnboardInfo = loadEngineeringPrivacy(nativePath, owner, authorize);
        Object.defineProperty(signer, 'getUserOnboardInfo', { value: getUserOnboardInfo });
      }
      return capability;
    };
    const reopen = () => api.createDirectTradeV2Refund({ ownerAddress: owner, readCapability, deployment, store,
      ...(privateMode ? { getPrivateCapability } : {}) });
    assert.equal(await reopen().pending(), tradeId);
    assert.equal(await reopen().reconcile(capability, tradeId), 'pending');
    assert.equal(row.revision, 1);
    visibleReceipt = { ...mined, logs: [] };
    await assert.rejects(reopen().reconcile(capability, tradeId), /exact refund event/);
    assert.equal(await reopen().pending(), tradeId);
    visibleReceipt = { ...mined, logs: mined.logs.filter(log => log.address !== token) };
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
    if (privateMode) {
      const confirmed = await api.readDirectTradeV2TradeTerms({ capability, readCapability, deployment, tradeId, decryptPrivateAmounts: true });
      assert.equal(confirmed.offerAmount, amount);
      assert.equal(api.decryptPrivateUint256Output(signer, transfer.receiverValue).toString(), amount);
    }
    assert.equal(privacyReads, privateMode ? 1 : 0);

    process.stdout.write(JSON.stringify({
      schema: 'CW235_APP_DIRECT_REFUND_REPLAY_V1', releaseSha256, markerSha256, bundleSha256, nativeSha256,
      chainId: String(chainId), genesisHash: native.genesisHash, escrow, runtimeBytecodeHash: component.runtimeBytecodeHash,
      attestationBlock: deployment.attestationBlock, tradeId, maker: owner,
      before: { receipt: acceptance.hash, blockHash: acceptance.blockHash, locked: true, fromArchivedNativeState: true },
      after: { receipt: claim.hash, blockHash: claim.blockHash, status: terms.status, locked: terms.offerLocked,
        token, payoutBaseUnits: amount, feeWei: record.feeWei },
      missingReceiptRemainsPending: true, missingEventKeepsLock: true, missingTransferKeepsLock: true,
      canonicalReceiptClearsPending: true, privateAmountsVerified: privateMode, privateCapabilityReads: privacyReads,
      rpcReads: requests, connectedWallet: false, journal: 'in-memory replay', transactionsSent: 0
    }, null, 2) + '\n');
  } finally {
    browserProvider.destroy();
  }
}

main(process.argv[2], process.argv[3]).catch(error => {
  const phase = error?.code === 'ERR_ASSERTION' ? 'A private replay assertion failed.' : 'The private replay did not complete.';
  console.error(privateMode ? phase : error.message);
  process.exitCode = 1;
});
