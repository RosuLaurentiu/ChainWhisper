'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Module, createRequire } = require('node:module');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const app = path.resolve(__dirname, '..');
const releasedApp = '242912bd23d59323e8698105a5426f9fb85429ecab3d0ae15e0b677b923ec31d';
const markerSha = '19d36fa53ba7c424ee54c6ee91d3ee2ec4d2788b1801ffa2f6b1a9d2fddbc604';
const nativeSha = 'f0ddf414e3730b08ce04e0570b4352e9eb4e382f1dc327e74bdd14403e424382';
const credentialsSha = '2ad70c5112b2f8e88a07ebd41e0ddaa43e90aeb39a947ae1c5ab68323446df38';

function pinned(file, digest) {
  const bytes = fs.readFileSync(file);
  assert.equal(sha(bytes), digest, path.basename(file));
  return JSON.parse(bytes);
}

function appVerifier() {
  const entry = path.join(app, 'cw224-app-limit-replay.cjs');
  const source = [
    "export { decodeCurrentLimitRecovery, encodeCurrentLimitRecovery, readCurrentLimitRecovery, verifyCurrentLimitRecoveryLogs } from './src/lib/currentDexLimitRecovery';",
    "export { verifyCurrentDexCanonicalInclusion } from './src/lib/currentDexCanonicalInclusion';",
    "export { decryptPrivateUint256Output } from './src/lib/privateUint256';",
  ].join('\n');
  const { outputFiles } = require(path.join(app, 'node_modules/esbuild')).buildSync({
    absWorkingDir: app, stdin: { contents: source, resolveDir: app, sourcefile: path.basename(entry) },
    bundle: true, format: 'cjs', platform: 'node', packages: 'external', write: false, define: { 'import.meta.env': '{}' },
  });
  const result = new Module(entry, module);
  result.filename = entry;
  result.paths = Module._nodeModulePaths(app);
  result._compile(outputFiles[0].text, entry);
  return { api: result.exports, sha256: sha(outputFiles[0].text) };
}

async function main(rootArg, mode, markerArg) {
  assert(rootArg && path.isAbsolute(rootArg) && (!markerArg || path.isAbsolute(markerArg)));
  assert(mode === '--state-and-receipts' || mode === '--archived-receipts');
  const archived = mode === '--archived-receipts';
  const validation = path.join(rootArg, 'ChainWhisper Contracts V2/validation');
  const req = createRequire(path.join(validation, 'package.json'));
  const { Interface, JsonRpcProvider, keccak256, toQuantity } = req('ethers');
  const { COTI_TESTNET_POLICY, ROLES } = req('./candidates/concentrated-creation-fit-2026-09-20/testnet-four-product-preflight.cjs');
  const credentialPath = req.resolve('./candidates/c1-shared-integration-2026-10-05/native-fixture/credentials.cjs');
  const observation = req('./candidates/shared-core-markets-2026-10-07/funding-v2/token-observation.cjs');
  const sourceSha256 = sha(fs.readFileSync(__filename));
  const guard = () => {
    assert.equal(sha(fs.readFileSync(__filename)), sourceSha256);
    assert.equal(sha(fs.readFileSync(credentialPath)), credentialsSha);
  };
  guard();
  const marker = markerArg || path.join(app, '.tmp/cw235-private-counter-release/desktop-a/CW235_BUILD_IDENTITY.json');
  const selected = pinned(marker, markerSha);
  const proof = pinned(path.join(validation, 'reports/cw-222-cw233-occupied-limit/cw-233-match-two-native-result.json'), nativeSha);
  const candidate = selected.dex;
  assert.equal(selected.releaseSha256, releasedApp);
  assert.deepEqual([proof.scope.chainId, proof.scope.genesis, proof.scope.graph, proof.scope.core],
    [candidate.chainId, candidate.genesisHash, candidate.graph, candidate.core]);
  assert.equal(COTI_TESTNET_POLICY.endpoint, 'https://testnet.coti.io/rpc');
  assert.equal(COTI_TESTNET_POLICY.genesisHash, candidate.genesisHash);
  assert(proof.privateAccountingCloseout.positionExits && proof.privateAccountingCloseout.exactAccounting && proof.noPending);
  const [token0, token1] = proof.scope.tokens;
  const [hbr, bcn] = [token0, token1];
  assert.notEqual(hbr, bcn);
  assert([hbr, bcn].every(token => candidate.tokens.some(([known, hash]) => known === token && hash === observation.pins.runtime)));
  const [, nft, nftHash] = candidate.companions.find(([name]) => name === 'ChainWhisperDexPositionNFT');
  const { api, sha256: appVerifierSha256 } = appVerifier();
  const tokenAbi = new Interface([
    'function balanceOf(address) view returns ((uint256 ciphertextHigh,uint256 ciphertextLow))',
    'function allowance(address,address) view returns (((uint256 ciphertextHigh,uint256 ciphertextLow) ciphertext,(uint256 ciphertextHigh,uint256 ciphertextLow) ownerCiphertext,(uint256 ciphertextHigh,uint256 ciphertextLow) spenderCiphertext))',
  ]);
  const coreAbi = new Interface(['function positionNFT() view returns (address)']);
  const tag = block => ({ blockHash: block.hash, requireCanonical: true });
  const callsAllowed = new Set(['eth_chainId', 'eth_getBlockByNumber', 'eth_getCode', 'eth_call', 'eth_getStorageAt',
    'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_getTransactionCount']);
  let requests = 0, lastStart = 0;
  const stop = Date.now() + 95000;
  async function rpc(method, params) {
    const id = ++requests;
    assert(callsAllowed.has(method) && id <= 230 && Date.now() < stop, 'Bounded read-only Testnet replay');
    if (lastStart) await delay(Math.max(0, 155 - (Date.now() - lastStart)));
    lastStart = Date.now();
    const res = await fetch(COTI_TESTNET_POLICY.endpoint, {method: 'POST', redirect: 'error',
      headers: {'content-type': 'application/json'}, signal: AbortSignal.timeout(9000),
      body: JSON.stringify({jsonrpc:'2.0', id, method, params})});
    const body = await res.json();
    if (!res.ok || body.id !== id || body.error || body.result == null) {
      const selector = method === 'eth_call' ? params[0].data.slice(0, 10) : '';
      const error = String(body.error?.message ?? 'No result').split('\n')[0].slice(0, 150);
      throw new Error('Testnet read #' + id + ' ' + method + ' ' + selector + ' HTTP ' + res.status + ' RPC ' + (body.error?.code ?? '') + ': ' + error);
    }
    return body.result;
  }
  async function block(number) {
    const result = await rpc('eth_getBlockByNumber', [number, false]);
    return { number: BigInt(result.number), hash: result.hash };
  }
  const call = async (contract, abi, name, args, at, owner) => abi.decodeFunctionResult(name,
    await rpc('eth_call', [{ from: owner, to: contract, data: abi.encodeFunctionData(name, args) }, tag(at)]))[0];
  const roles = Object.fromEntries(Object.entries(ROLES).map(([role, address]) => [role,{address}]));
  const provider = new JsonRpcProvider(COTI_TESTNET_POLICY.endpoint, Number(candidate.chainId), {staticNetwork:true});
  try {
    const { userKeys } = require(credentialPath).loadCredentials({ provider, roles, assertAuthorized: guard });
    const output = {};
    const currentHead = await block('latest');
    for (const role of ['user', 'owner']) {
      const owner = proof.scope.actors[role].toLowerCase();
      assert.equal(owner, ROLES[role].toLowerCase());
      const key = userKeys[role], positionId = BigInt(proof.positions[role]);
      const decrypt = value => api.decryptPrivateUint256Output({ address: owner, getUserOnboardInfo: () => ({aesKey:key}) }, value);
      const relevant = proof.receipts.filter(r => r.role === role && ['close','claim0','claim1'].includes(r.action.split('-').at(-1)));
      assert.deepEqual(relevant.map(r=>r.action),[role+'-close',role+'-claim0',role+'-claim1']);
      const wallet = async at => {
        const observed = [];
        for (const token of [hbr,bcn]) {
          const value = await call(token, tokenAbi, 'balanceOf', [owner], at, owner);
          const allowed = await call(token, tokenAbi, 'allowance', [owner,candidate.core], at, owner);
          observed.push({balance:BigInt(await observation.balance({token, account:owner, user:value, key, tag:tag(at), rpc})),
            allowance:BigInt(observation.allowance(allowed,key))});
        }
        return observed;
      };
      const recovered = [];
      const before = archived ? currentHead : await block(toQuantity(BigInt(relevant[0].block.number) - 1n));
      assert.equal((await call(candidate.core, coreAbi, 'positionNFT', [], before, owner)).toLowerCase(), nft);
      for (const [address, hash] of [[nft,nftHash],...candidate.tokens])
        assert.equal(keccak256(await rpc('eth_getCode',[address,tag(before)])),hash);
      let previous;
      if (!archived) {
        const initialFlags = await api.readCurrentLimitRecovery({ candidate, owner, guard, rpc, at:before });
        assert.deepEqual(initialFlags.pendingTokens,[]);
        previous = await wallet(before);
      }
      const expected = role === 'user' ? [null, 150n, 300n] : [null, 150n, 0n];
      for (const [index,row] of relevant.entries()) {
        const tx = await rpc('eth_getTransactionByHash',[row.hash]);
        const receipt = await rpc('eth_getTransactionReceipt',[row.hash]);
        const at = {number:BigInt(row.block.number),hash:row.block.hash};
        assert.equal(tx.hash,row.hash);
        assert.equal(receipt.transactionHash,row.hash);
        assert.equal(tx.from.toLowerCase(),owner);
        assert.equal(tx.to.toLowerCase(),candidate.core);
        assert.equal(BigInt(tx.chainId), BigInt(candidate.chainId));
        assert.equal(BigInt(tx.value),0n);
        assert.equal(receipt.status,'0x1');
        assert.equal(tx.blockHash,at.hash);
        assert.equal(receipt.blockHash,at.hash);
        assert.equal(BigInt(receipt.blockNumber),at.number);
        assert.equal(String(BigInt(receipt.gasUsed)),row.gasUsed);
        assert.equal(String(BigInt(receipt.effectiveGasPrice)*BigInt(receipt.gasUsed)),row.feeWei);
        const action = index === 0 ? {kind:'queue',positionId,closing:true} : {kind:'claim',token:[hbr,bcn][index-1]};
        assert.equal(tx.input, api.encodeCurrentLimitRecovery(candidate, action));
        assert.deepEqual(api.decodeCurrentLimitRecovery(candidate, tx.input), action);
        const logs = receipt.logs.map(log=>({address:log.address, data:log.data,topics:log.topics,
          index:Number(BigInt(log.logIndex)),transactionHash:log.transactionHash,blockNumber:Number(BigInt(log.blockNumber)),
          blockHash:log.blockHash,removed:log.removed}));
        await api.verifyCurrentDexCanonicalInclusion({rpc,assertCurrent:guard},
          {hash:tx.hash,chainId:BigInt(tx.chainId),from:tx.from,to:tx.to,value:BigInt(tx.value),data:tx.input,
            nonce:Number(BigInt(tx.nonce)),gasLimit:BigInt(tx.gas),blockNumber:Number(BigInt(tx.blockNumber)),blockHash:tx.blockHash},
          {hash:receipt.transactionHash,status:1,from:receipt.from,to:receipt.to,blockNumber:Number(BigInt(receipt.blockNumber)),blockHash:receipt.blockHash,logs});
        const payout = api.verifyCurrentLimitRecoveryLogs({ candidate, owner, nft, action, logs, decrypt });
        assert.equal(payout,expected[index]);
        let pendingTokens = null;
        if (!archived) {
          const flags = await api.readCurrentLimitRecovery({ candidate, owner, guard, rpc, at });
          assert.deepEqual([...flags.pendingTokens].sort(),[[hbr,bcn],[bcn],[]][index].sort());
          pendingTokens = flags.pendingTokens;
          const current = await wallet(at);
          for (const [tokenIndex, observed] of current.entries()) {
            assert.equal(observed.balance,previous[tokenIndex].balance + (index === tokenIndex + 1 ? payout : 0n), 'Independent private balance delta');
            assert.equal(observed.allowance,previous[tokenIndex].allowance, 'Limit recovery allowance changed');
          }
          previous = current;
        }
        recovered.push({action:row.action,hash:row.hash,block:row.block,payout:payout === null ? null : String(payout),
          pendingTokens,gasUsed:row.gasUsed,feeWei:row.feeWei,appCanonicalInclusionVerified:true,privateBalanceDeltasVerified:!archived});
      }
      output[role] = { owner, positionId:String(positionId), receipts:recovered };
    }
    const latest = await block('latest');
    for (const item of Object.values(output)) {
      const result = await api.readCurrentLimitRecovery({candidate, owner:item.owner, guard, rpc, at:latest});
      assert.deepEqual(result.pendingTokens,[]);
    }
    console.log(JSON.stringify({ kind:'CW224_CW233_APP_LIMIT_RECOVERY_NATIVE_REPLAY_V1',appReleaseSha256:releasedApp,
      graph:candidate.graph,chainId:candidate.chainId,genesisHash:candidate.genesisHash,core:candidate.core,nft,nftRuntimeHash:nftHash,
      nativeRunSha256:nativeSha,sourceSha256,appVerifierSha256,verifiedReceipts:6,
      latest:{number:String(latest.number),hash:latest.hash},positions:output,
      closeReceiptVerified:true,independentClaimReceiptsVerified:true,proceedsOnlyQueueVerified:false,noPendingLimitRecoveries:true,
      historicalStateRechecked:!archived,archivedNativeExactAccountingEvidence:proof.privateAccountingCloseout.exactAccounting,requests,
      connectedDesktop:false,transactionSigned:false,transactionSent:false,releaseAdmission:false }));
  } finally { provider.destroy(); }
}
main(...process.argv.slice(2)).catch(error=>{console.error(String(error.message).split('\n')[0]);process.exitCode=1;});
