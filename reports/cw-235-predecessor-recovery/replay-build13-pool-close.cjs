'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { AbiCoder, Interface, ZeroHash, id, keccak256, toQuantity, zeroPadValue } = require('ethers');

const [archive] = process.argv.slice(2);
assert(archive && process.argv.length === 3, 'Pass the frozen Build 13 release directory.');
const pinned = (name, hash) => {
  const bytes = fs.readFileSync(path.join(archive, name));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), hash, name);
  return JSON.parse(bytes);
};
const release = pinned('release.json', 'a677370269556eaf9d3749a16b7d156afb78c11c24d246710c3cab9f8615f8d5');
const deployment = pinned('deployment.json', '6851a1394895f15b7d1564ad3f25455db89336cba1626c70c3d504a28b2a90bd');
assert.equal(deployment.graph, release.graph);
const filename = 'frozen/contracts/dex/ChainWhisperDexCore.sol/ChainWhisperDexCore.json';
const abi = new Interface(pinned(filename, release.coreArtifactSha256).abi);
const [, core, coreHash] = deployment.runtimes.find(row => row[0] === 'ChainWhisperDexCore');
const [, nft, nftHash] = deployment.companions.find(row => row[0] === 'ChainWhisperDexPositionNFT');
const close = '0x80f0c7552f34c4c4d7803120edd0cd215be50ecfb2738c4a4b045dd3a201fd28';
const closeBlock = '0xee4a0754f5d7cfe37f8f3dd6a8cfbf1b47aa44ebce7e4cff58d455d3e3049c41';
const allowed = new Set(['eth_chainId', 'eth_getBlockByNumber', 'eth_getCode', 'eth_getTransactionByHash',
  'eth_getTransactionReceipt', 'eth_call']);
let reads = 0;

async function rpc(method, params = []) {
  assert(allowed.has(method) && ++reads <= 16, 'Testnet read limit');
  const response = await fetch('https://testnet.coti.io/rpc', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: reads, method, params }), redirect: 'error', signal: AbortSignal.timeout(18000) });
  assert.equal(response.status, 200, 'Testnet HTTP stop');
  const body = await response.json();
  assert.equal(body.id, reads);
  assert('result' in body, `${method} returned RPC error ${body.error?.code}`);
  return body.result;
}

async function verify() {
  assert.equal(core, deployment.core);
  assert.equal(BigInt(await rpc('eth_chainId')), BigInt(deployment.chainId));
  assert.equal((await rpc('eth_getBlockByNumber', ['0x0', false])).hash, deployment.genesisHash);
  const receipt = await rpc('eth_getTransactionReceipt', [close]);
  const tx = await rpc('eth_getTransactionByHash', [close]);
  assert.equal(receipt.transactionHash, close);
  assert.equal(tx.hash, close);
  assert.equal(receipt.blockHash, closeBlock);
  assert.equal(tx.blockHash, closeBlock);
  assert.equal(receipt.status, '0x1');
  assert.equal(receipt.to.toLowerCase(), core);
  assert.equal(tx.to.toLowerCase(), core);
  assert(receipt.from.toLowerCase() === tx.from.toLowerCase(), 'Receipt sender changed');
  assert.equal(BigInt(tx.value), 0n);
  assert.equal((await rpc('eth_getBlockByNumber', [receipt.blockNumber, false])).hash, closeBlock);
  let action;
  try {
    action = abi.parseTransaction({ data: tx.input });
    assert(action.name === 'managePoolPosition' && action.args.action === 7n);
    const minimumTypes = ['tuple(tuple(uint256,uint256),bytes)[2]'];
    const minima = AbiCoder.defaultAbiCoder().decode(minimumTypes, action.args.data);
    assert(AbiCoder.defaultAbiCoder().encode(minimumTypes, minima) === action.args.data);
    assert(minima[0].length === 2 && minima[0].every(row => row[1].length > 2));
  } catch {
    throw new Error('Pool close calldata does not match the two encrypted minimums');
  }

  const ownerTopic = zeroPadValue(tx.from, 32).toLowerCase();
  const coreTopic = zeroPadValue(core, 32).toLowerCase();
  const burn = receipt.logs.filter(log => log.address.toLowerCase() === nft &&
    log.topics[0] === id('Transfer(address,address,uint256)') && log.topics[2] === ZeroHash);
  assert.equal(burn.length, 1);
  assert(burn[0].topics[1] === ownerTopic && BigInt(burn[0].topics[3]) === action.args.id, 'NFT burn changed');
  const privateTransfer = id('Transfer(address,address,(uint256,uint256),(uint256,uint256))');
  const admitted = new Set(deployment.tokens.map(([token]) => token));
  const payouts = receipt.logs.filter(log => admitted.has(log.address.toLowerCase()) && log.topics[0] === privateTransfer &&
    log.topics[1] === coreTopic && log.topics[2] === ownerTopic);
  assert(payouts.length >= 1 && payouts.length <= 2 && new Set(payouts.map(log => log.address)).size === payouts.length,
    'Unexpected private token payouts');

  const latest = await rpc('eth_getBlockByNumber', ['latest', false]);
  const head = await rpc('eth_getBlockByNumber', [toQuantity(BigInt(latest.number) - 2n), false]);
  const pin = { blockHash: head.hash, requireCanonical: true };
  assert.equal(keccak256(await rpc('eth_getCode', [core, pin])), coreHash);
  assert.equal(keccak256(await rpc('eth_getCode', [nft, pin])), nftHash);
  const status = await rpc('eth_call', [{ to: core, data: abi.encodeFunctionData('poolPublicState', [action.args.id]) }, pin]);
  assert.equal(abi.decodeFunctionResult('poolPublicState', status)[0].status, 4n);
  assert.equal((await rpc('eth_getBlockByNumber', [head.number, false])).hash, head.hash);
  console.log(JSON.stringify({ graph: release.graph, core, nft, oldReceipt: close,
    receiptBlock: { number: String(BigInt(receipt.blockNumber)), hash: closeBlock }, gasUsed: String(BigInt(receipt.gasUsed)),
    ownerNftBurn: true, encryptedMinimums: 2, privateTokenPayoutEvents: payouts.length, privateAmountsVerified: false,
    closedAtBlock: { number: String(BigInt(head.number)), hash: head.hash }, reads, readOnly: true }, null, 2));
}

verify().catch(error => { console.error(error.message); process.exitCode = 1; });
