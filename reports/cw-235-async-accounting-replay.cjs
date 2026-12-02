'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire, Module } = require('node:module');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const same = (left, right) => left.toLowerCase() === right.toLowerCase();
const app = process.cwd();
const [root, build] = process.argv.slice(2);
assert(root && path.isAbsolute(root) && build && process.argv.length === 4, 'Pass the ChainWhisper root and CW-235 build directory.');
const validation = path.join(root, 'ChainWhisper Contracts V2/validation');
const requireApp = createRequire(path.join(app, 'package.json'));
const requireValidation = createRequire(path.join(validation, 'package.json'));
const { Interface, JsonRpcProvider, keccak256, toQuantity } = requireValidation('ethers');
const { ROLES, COTI_TESTNET_POLICY } = requireValidation('./candidates/concentrated-creation-fit-2026-09-20/testnet-four-product-preflight.cjs');
const credentialLoader = requireValidation.resolve('./candidates/c1-shared-integration-2026-10-05/native-fixture/credentials.cjs');
const readPinned = (file, digest) => {
  const contents = fs.readFileSync(file);
  assert.equal(sha(contents), digest, path.basename(file));
  return JSON.parse(contents);
};
const markerSha = '26e3b7418ff3b308206ead47042909ada3d21aa13bdd2735348e76ae92d87281';
const marker = readPinned(path.join(build, 'CW235_BUILD_IDENTITY.json'), markerSha);
const candidate = marker.dex;
const actor = ROLES.user;
assert.equal(marker.releaseAdmission, false);
assert.equal(COTI_TESTNET_POLICY.endpoint, 'https://testnet.coti.io/rpc');
const coreArtifact = readPinned(path.join(validation,
  'candidates/cw-233-dex-audit-build-2/snapshot/contracts/dex/ChainWhisperDexCore.sol/ChainWhisperDexCore.json'),
  '1ddaf57b4b119e233f310dc26b49a167a844107d3d380fbeeb4565f0efadd10b');
const abi = new Interface(coreArtifact.abi);
const reports = path.join(validation, 'reports/cw-209-cw233-market-fixture');
const proofs = [
  ['3', 'settle', 'advanceFixedWork', '7', 'terminal', 'cw-233-async-modeled-settlement.json',
    '947c284c9db6aba543ca3e3a93bcd2bd5c9baa647e42308a737add0fffd50935'],
  ['4', 'recover', 'recoverSwap', '8', 'recover', 'cw-233-async-recovery-audit.json',
    'f0eed71fa6b8f2b10ff2eaffa4ed32329aed8400c41e829103c5d076af376399'],
];

function loadAppVerifier() {
  const file = path.join(app, 'cw235-async-accounting-verifier.cjs');
  const contents = [
    "export { verifyCurrentDexCanonicalInclusion } from './src/lib/currentDexCanonicalInclusion';",
    "export { verifyCurrentDexOwnerTokenMovements } from './src/lib/currentDexOwnerTokenProof';",
    "export { decryptPrivateUint256Output, decryptPrivateBoolOutput } from './src/lib/privateUint256';",
    "export { STAGED_SHARED_HISTORY_DEX_CANDIDATE } from './src/lib/selectedCurrentDexCandidate';",
  ].join('\n');
  const source = requireApp('esbuild').buildSync({absWorkingDir: app, stdin: {contents, resolveDir: app},
    bundle: true, format: 'cjs', platform: 'node', packages: 'external', write: false,
    define: {'import.meta.env': JSON.stringify({VITE_LOW_RPC_TRIAL: candidate.graph, VITE_CW235_DESKTOP: 'cw-235'})}}).outputFiles[0].text;
  const module = new Module(file);
  module.filename = file;
  module.paths = Module._nodeModulePaths(app);
  module._compile(source, file);
  return {api: module.exports, appVerifierSha256: sha(source)};
}

const allowed = new Set(['eth_chainId', 'eth_getBlockByNumber', 'eth_getCode', 'eth_call',
  'eth_getTransactionByHash', 'eth_getTransactionReceipt']);
const end = Date.now() + 60_000;
let reads = 0;
async function rpc(method, params = []) {
  assert(allowed.has(method) && ++reads <= 100 && Date.now() < end, 'Testnet read limit');
  const reply = await fetch(COTI_TESTNET_POLICY.endpoint, {method: 'POST', headers: {'content-type': 'application/json'},
    body: JSON.stringify({jsonrpc: '2.0', id: reads, method, params}), redirect: 'error', signal: AbortSignal.timeout(9000)});
  assert.equal(reply.status, 200, 'Testnet HTTP stop');
  const body = await reply.json();
  assert(body.id === reads && !body.error && body.result != null, `${method} returned RPC error ${body.error?.code ?? ''}`);
  return body.result;
}

const sourceSha256 = sha(fs.readFileSync(__filename));
const guard = () => {
  assert.equal(sha(fs.readFileSync(__filename)), sourceSha256);
  assert.equal(sha(fs.readFileSync(credentialLoader)), '2ad70c5112b2f8e88a07ebd41e0ddaa43e90aeb39a947ae1c5ab68323446df38');
};

async function main() {
  const {api, appVerifierSha256} = loadAppVerifier();
  assert.deepEqual(api.STAGED_SHARED_HISTORY_DEX_CANDIDATE, candidate);
  const provider = new JsonRpcProvider(COTI_TESTNET_POLICY.endpoint, Number(candidate.chainId), {staticNetwork: true});
  try {
    assert.equal(BigInt(await rpc('eth_chainId')), BigInt(candidate.chainId));
    assert.equal((await rpc('eth_getBlockByNumber', ['0x0', false])).hash, candidate.genesisHash);
    const latest = await rpc('eth_getBlockByNumber', ['latest', false]);
    const head = await rpc('eth_getBlockByNumber', [toQuantity(BigInt(latest.number) - 2n), false]);
    const pin = {blockHash: head.hash, requireCanonical: true};
    const call = (fn, ...args) => rpc('eth_call', [{from: actor, to: candidate.core, data: abi.encodeFunctionData(fn, args)}, pin])
      .then(data => abi.decodeFunctionResult(fn, data));
    const [, core, codeHash] = candidate.runtimes.find(row => row[0] === 'ChainWhisperDexCore');
    assert.equal(core, candidate.core);
    assert.equal(keccak256(await rpc('eth_getCode', [core, pin])), codeHash);
    assert.equal((await call('releaseId'))[0], candidate.releaseId);
    const market = candidate.pairs.find(row => row.canonicalId === '2');
    const [outputToken, inputToken] = market.tokens;
    for (const token of market.tokens) {
      const [, expected] = candidate.tokens.find(([address]) => same(address, token));
      assert.equal(keccak256(await rpc('eth_getCode', [token, pin])), expected);
    }
    assert.equal((await call('marketForTokens', inputToken, outputToken))[0], market.marketId);

    guard();
    const roles = Object.fromEntries(Object.entries(ROLES).map(([role, address]) => [role, {address}]));
    const {userKeys} = require(credentialLoader).loadCredentials({provider, roles, assertAuthorized: guard});
    const privacy = {getUserOnboardInfo: () => ({aesKey: userKeys.user})};
    const decrypt = cipher => api.decryptPrivateUint256Output(privacy, cipher);

    async function verifyRow(row, operationId, fn, phase, amounts) {
      const tx = await rpc('eth_getTransactionByHash', [row.hash]);
      const raw = await rpc('eth_getTransactionReceipt', [row.hash]);
      assert(same(tx.from, actor) && same(tx.to, core) && BigInt(tx.value) === 0n && BigInt(tx.chainId) === BigInt(candidate.chainId));
      assert.equal(BigInt(tx.nonce) + 1n, BigInt(row.nonce));
      assert.equal(String(BigInt(raw.gasUsed)), row.gasUsed);
      assert.equal(BigInt(raw.gasUsed) * BigInt(raw.effectiveGasPrice), BigInt(row.feeWei));
      assert.equal(raw.blockHash, row.head.hash);
      assert.equal(Number(BigInt(raw.blockNumber)), row.head.number);
      const decoded = abi.parseTransaction({data: tx.input});
      assert(decoded?.name === fn && decoded.args[0] === operationId);
      if (phase === 'accept' || phase === 'fast-settle') assert.equal(decoded.args[1], row.context);
      const receipt = {hash: raw.transactionHash, status: Number(BigInt(raw.status)), from: raw.from, to: raw.to,
        blockNumber: row.head.number, blockHash: raw.blockHash, logs: raw.logs.map(log => ({address: log.address,
          topics: log.topics, data: log.data, index: Number(BigInt(log.logIndex)), transactionHash: log.transactionHash,
          blockNumber: Number(BigInt(log.blockNumber)), blockHash: log.blockHash, removed: log.removed}))};
      if (phase !== 'fast-settle') {
        const event = receipt.logs.filter(log => same(log.address, core) && log.topics[0] === abi.getEvent('CheapAsyncAdvanced').topicHash);
        assert.equal(event.length, 1);
        const args = abi.parseLog(event[0]).args;
        assert(args.quoteId === operationId && String(args.stage) === row.stage && args.context === row.context);
      }
      const transaction = {hash: tx.hash, chainId: BigInt(tx.chainId), from: tx.from, to: tx.to, value: BigInt(tx.value),
        data: tx.input, nonce: Number(BigInt(tx.nonce)), gasLimit: BigInt(tx.gas), blockNumber: Number(BigInt(tx.blockNumber)), blockHash: tx.blockHash};
      const binding = {graph: candidate.graph, packageSha256: candidate.packageSha256, chainId: BigInt(candidate.chainId),
        core, owner: actor, destination: actor, inputToken, outputToken, operationId, contextHash: row.context,
        transactionHash: row.hash, blockNumber: receipt.blockNumber, blockHash: receipt.blockHash};
      const result = await api.verifyCurrentDexOwnerTokenMovements({binding, receipt, amounts, phase, decrypt, assertCurrent: guard,
        verifyCanonical: (_, copied) => api.verifyCurrentDexCanonicalInclusion({rpc, assertCurrent: guard}, transaction,
          {...copied, from: receipt.from, to: receipt.to})});
      assert(result.ownerTokenMovementsVerified && !result.nativeAdmission && !result.readyToSign);
      return {phase, hash: row.hash, block: row.head, gasUsed: row.gasUsed};
    }

    function privateAmounts(raw) {
      const amounts = Object.fromEntries(['maximumInput','actualInput','refund','grossOutput','fee','netOutput']
        .map(field => [field, decrypt(raw[field].userCiphertext)]));
      return {...amounts, filled: api.decryptPrivateBoolOutput(privacy, raw.filled.userCiphertext)};
    }

    const fastLogSha = '5edac414ae297cc76b91b572c4732cb1a28f3c6585a1142f39425e427be6bd29';
    const fastLog = fs.readFileSync(path.join(reports, 'native-fast-cw233-bcn-embr-restart/stdout.log'));
    assert.equal(sha(fastLog), fastLogSha);
    const nativeFast = fastLog.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
    assert.deepEqual(nativeFast.map(row => row.name), ['quote','grant','accept']);
    assert(nativeFast.every(row => row.kind === 'verified' && row.success && row.privateAccountingVerified));
    const [fastQuote, , fastAccept] = nativeFast;
    assert.deepEqual(fastQuote.quote, fastAccept.quote);
    assert(fastAccept.filled);
    const fastId = BigInt(fastAccept.quote.id);
    const [fastContext, fastDeadline, fastReady] = await call('fastPoolQuotePublic', fastId);
    assert(fastContext === fastAccept.quote.context && String(fastDeadline) === fastAccept.quote.deadline && !fastReady);
    const fastAmounts = privateAmounts((await call('fastPoolPrincipalReceipt', fastId))[0]);
    assert(fastAmounts.filled && fastAmounts.maximumInput === 300n && fastAmounts.netOutput >= 295n);
    assert(decrypt((await call('fastPoolDestinationReceipt', fastId))[0].userCiphertext) === fastAmounts.netOutput);
    const fastSettlement = await verifyRow({...fastAccept, context: fastContext, nonce: fastAccept.nonceAfter, head: fastAccept.mined},
      fastId, 'acceptFastPool', 'fast-settle', fastAmounts);
    const fast = {operation: String(fastId), nativeEvidenceSha256: fastLogSha, ownerReceiptAmountsVerified: true, receipt: fastSettlement};

    const results = [];
    for (const [operation, terminal, fn, stage, phase, report, digest] of proofs) {
      const document = readPinned(path.join(reports, report), digest);
      assert(document.graph === candidate.graph && same(document.core, core) && document.release === candidate.releaseId &&
        same(document.actor, actor) && document.market === market.marketId && document.operationId === operation &&
        document.stage === stage && document.terminal && document.allowance === '0' && document.confirmedNoPending);
      assert.deepEqual(document.verified.map(row => row.action), ['quote','advance','advance','advance','advance','grant','accept',terminal]);
      assert(document.verified.every(row => row.success && row.accountingVerified));
      const operationId = BigInt(operation);
      const [accept, final] = document.verified.slice(-2);
      assert(accept.stage === '6' && final.stage === stage && final.exactRefundChecked);
      const live = await call('cheapAsyncPublic', operationId);
      assert(String(live[0]) === stage && live[1] === final.context && String(live[2]) === document.deadline);
      const amounts = privateAmounts((await call('principalReceipt', operationId))[0]);
      assert(amounts.maximumInput === 300n && amounts.filled === final.filled && amounts.filled === (phase === 'terminal'));
      if (phase === 'terminal') {
        assert(amounts.actualInput === 300n && amounts.netOutput >= 295n);
        assert(decrypt((await call('destinationReceipt', operationId))[0].userCiphertext) === amounts.netOutput);
      } else {
        assert(amounts.refund === 300n && document.fundedRefundVerified && document.syntheticInputBaseUnits === '300');
      }
      results.push({operation, stage, nativeEvidenceSha256: digest, ownerReceiptAmountsVerified: true,
        receipts: [await verifyRow(accept, operationId, 'acceptPrivateSwapV1', 'accept', amounts),
          await verifyRow(final, operationId, fn, phase, amounts)]});
    }
    assert.equal((await rpc('eth_getBlockByNumber', [head.number, false])).hash, head.hash);
    console.log(JSON.stringify({releaseSha256: marker.releaseSha256, markerSha, graph: candidate.graph, core,
      appVerifierSha256, sourceSha256, currentBlock: {number: String(BigInt(head.number)), hash: head.hash},
      syntheticRefundBaseUnits: '300', fast, results, reads, readOnly: true, browserWalletVerified: false, releaseAdmission: false}, null, 2));
  } finally { provider.destroy(); }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
