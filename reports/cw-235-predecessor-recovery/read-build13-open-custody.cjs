'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Interface, keccak256, toQuantity } = require('ethers');

const [archive] = process.argv.slice(2);
assert(archive && process.argv.length === 3, 'Pass the frozen Build 13 release directory.');
const readPinned = (file, digest) => {
  const bytes = fs.readFileSync(path.join(archive, file));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, file);
  return JSON.parse(bytes);
};
const releaseHash = 'a677370269556eaf9d3749a16b7d156afb78c11c24d246710c3cab9f8615f8d5';
const deploymentHash = '6851a1394895f15b7d1564ad3f25455db89336cba1626c70c3d504a28b2a90bd';
const release = readPinned('release.json', releaseHash);
const deployment = readPinned('deployment.json', deploymentHash);
assert.equal(deployment.graph, release.graph);
const dexAbi = new Interface(readPinned('frozen/contracts/dex/ChainWhisperDexCore.sol/ChainWhisperDexCore.json', release.coreArtifactSha256).abi);
const nftAbi = new Interface(readPinned('frozen/contracts/dex/ChainWhisperDexPositionNFT.sol/ChainWhisperDexPositionNFT.json',
  'dd064099d9884476635a26957e6e3823eb52ce1bf5450e6d080653374b01f193').abi);
const endpoint = 'https://testnet.coti.io/rpc';
const allowed = new Set(['eth_chainId', 'eth_getBlockByNumber', 'eth_getCode', 'eth_call']);
let reads = 0;

async function rpc(method, params = []) {
  assert(allowed.has(method) && ++reads <= 310, 'Testnet read limit');
  const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: reads, method, params }), redirect: 'error', signal: AbortSignal.timeout(18000) });
  assert.equal(response.status, 200, 'Testnet HTTP stop');
  const body = await response.json();
  assert.equal(body.id, reads);
  if (body.error) {
    const error = new Error(`${method} returned RPC error ${body.error.code}`);
    error.data = body.error.data;
    throw error;
  }
  assert('result' in body, method);
  return body.result;
}

async function scan() {
  assert.equal(BigInt(await rpc('eth_chainId')), BigInt(deployment.chainId));
  assert.equal((await rpc('eth_getBlockByNumber', ['0x0', false])).hash, deployment.genesisHash);
  const latest = await rpc('eth_getBlockByNumber', ['latest', false]);
  const head = await rpc('eth_getBlockByNumber', [toQuantity(BigInt(latest.number) - 2n), false]);
  const pin = { blockHash: head.hash, requireCanonical: true };
  const [, core, coreHash] = deployment.runtimes.find(row => row[0] === 'ChainWhisperDexCore');
  const [, nft, nftHash] = deployment.companions.find(row => row[0] === 'ChainWhisperDexPositionNFT');
  assert.equal(core, deployment.core);
  for (const [address, digest] of [[core, coreHash], [nft, nftHash]]) {
    assert.equal(keccak256(await rpc('eth_getCode', [address, pin])), digest, 'Runtime changed');
  }
  const call = (abi, to, fn, args) => rpc('eth_call', [{ to, data: abi.encodeFunctionData(fn, args) }, pin])
    .then(bytes => abi.decodeFunctionResult(fn, bytes));
  const dex = (fn, ...args) => call(dexAbi, core, fn, args);
  const position = (fn, ...args) => call(nftAbi, nft, fn, args);
  assert.equal((await dex('releaseId'))[0], deployment.releaseId);
  assert.equal((await dex('positionNFT'))[0].toLowerCase(), nft);
  assert.equal((await dex('positionNFTRuntimeHash'))[0], nftHash);
  assert.equal((await position('core'))[0].toLowerCase(), core);
  const [lastPosition] = await dex('nextPositionId');
  const [lastOperation] = await dex('nextOperationId');
  assert(lastPosition > 0n && lastPosition <= 64n && lastOperation <= 12n, 'Inventory exceeded the read scope');

  const pools = { activeFullRange: 0, pausedFullRange: 0, pendingFullRange: 0,
    activeConcentrated: 0, pausedConcentrated: 0, pendingConcentrated: 0, closed: 0 };
  const poolStates = ['none', 'active', 'paused', 'pending', 'closed'];
  const poolOwners = new Set();
  let liveNfts = 0, burnedNfts = 0, unmintedIds = 0, liveNonPoolNfts = 0;
  for (let id = 1n; id <= lastPosition; id++) {
    const [minted] = await position('wasEverMinted', id);
    const [{ status }] = await dex('poolPublicState', id);
    const state = poolStates[Number(status)];
    assert(state, 'Unexpected Pool status');
    if (!minted) {
      assert.equal(state, 'none');
      unmintedIds++;
      continue;
    }
    let owner;
    try { [owner] = await position('ownerOf', id); }
    catch (error) {
      const revert = nftAbi.parseError(error.data ?? '0x');
      assert(revert?.name === 'Error' && revert.args[0] === 'ERC721: invalid token ID', 'Unclassified NFT read failure');
    }
    if (!owner) {
      assert(state === 'none' || state === 'closed', 'Live Pool lacks its owner NFT');
      burnedNfts++;
      if (state === 'closed') pools.closed++;
      continue;
    }
    assert.notEqual(state, 'closed', 'Closed Pool still has its NFT');
    liveNfts++;
    if (state === 'none') {
      liveNonPoolNfts++;
      continue;
    }
    const [mode] = await dex('poolPositionMode', id);
    assert(mode === 0n || mode === 1n, 'Unexpected Pool mode');
    pools[`${state}${mode === 0n ? 'FullRange' : 'Concentrated'}`]++;
    poolOwners.add(owner.toLowerCase());
  }
  assert.equal(BigInt(liveNfts + burnedNfts + unmintedIds), lastPosition);

  let fundedOpenSwaps = 0, unfundedOpenAsyncQuotes = 0, readyFastQuotes = 0;
  const coreStatuses = [0, 0, 0, 0, 0];
  const asyncStages = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let id = 1n; id <= lastOperation; id++) {
    const [{ funded, status }] = await dex('operationPublic', id);
    const [stage] = await dex('cheapAsyncPublic', id);
    const [, expires, fastReady] = await dex('fastPoolQuotePublic', id);
    assert(status <= 4n && stage <= 8n, 'Unexpected swap status');
    coreStatuses[Number(status)]++;
    asyncStages[Number(stage)]++;
    if (stage === 6n || funded && (status === 1n || status === 2n)) fundedOpenSwaps++;
    if (stage >= 1n && stage <= 5n) unfundedOpenAsyncQuotes++;
    if (fastReady && expires > BigInt(head.timestamp)) readyFastQuotes++;
  }
  assert.equal((await rpc('eth_getBlockByNumber', [head.number, false])).hash, head.hash, 'Head changed');
  console.log(JSON.stringify({ graph: release.graph, core, coreHash, nft, nftHash,
    chainId: deployment.chainId, releaseHash, deploymentHash, block: { number: String(BigInt(head.number)), hash: head.hash },
    positions: { allocatedIds: Number(lastPosition), liveNfts, burnedNfts, unmintedIds, liveNonPoolNfts,
      distinctPoolOwners: poolOwners.size, pools },
    swaps: { operationIds: Number(lastOperation), fundedOpenSwaps, unfundedOpenAsyncQuotes, readyFastQuotes,
      coreStatuses, asyncStages }, reads, readOnly: true }, null, 2));
}

scan().catch(error => { console.error(error.message); process.exitCode = 1; });
