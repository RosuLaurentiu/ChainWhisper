'use strict';

// Run with Node.js. This check uses public RPC reads and does not grant start authority.

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');

const endpoint = 'https://testnet.coti.io/rpc';
const genesis = '0xdb0c31fec249b8bd6ec2d866ec8ec5d17bee2d7ff690bbe8190d813b92b29e8a';
const evidenceSha256 = '7fe6e7155b41b6c77622c74d990d13dc785be440b638ff035c4c59e2bbe65840';
const quantity = value => '0x' + BigInt(value).toString(16);
const addressMatches = (a, b) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();

async function verify(rpc, now = Date.now()) {
  const replay = readFileSync(join(__dirname, 'build13-c1-continuation-replay.json'), 'utf8').replace(/\r\n/g, '\n');
  assert(createHash('sha256').update(replay).digest('hex') === evidenceSha256, 'C1_GAP_EVIDENCE');
  const {chainId, operator, confirmedGap, installedPlanner} = JSON.parse(replay);
  const {expectedBefore, confirmedNext, receipts, actorReserveFloorWei} = confirmedGap;
  const [chain, origin, head] = await Promise.all([
    rpc('eth_chainId', []),
    rpc('eth_getBlockByNumber', ['0x0', false]),
    rpc('eth_getBlockByNumber', ['latest', false]),
  ]);
  assert(BigInt(chain) === BigInt(chainId) && origin?.hash === genesis, 'C1_GAP_CHAIN');
  assert(head?.number && /^0x[0-9a-f]{64}$/.test(head.hash) &&
    Math.abs(now - Number(BigInt(head.timestamp)) * 1000) <= 90000 &&
    BigInt(head.number) >= BigInt(confirmedGap.block), 'C1_GAP_HEAD');

  for (const [index, saved] of receipts.entries()) {
    const blockTag = quantity(saved.block);
    const [tx, receipt, block] = await Promise.all([
      rpc('eth_getTransactionByHash', [saved.hash]),
      rpc('eth_getTransactionReceipt', [saved.hash]),
      rpc('eth_getBlockByNumber', [blockTag, false]),
    ]);
    assert(tx?.hash === saved.hash && addressMatches(tx.from, operator) &&
      addressMatches(tx.to, saved.to) && tx.blockNumber === blockTag &&
      tx.blockHash === saved.blockHash && tx.input?.slice(0, 10) === saved.selector &&
      BigInt(tx.nonce) === BigInt(expectedBefore + index), 'C1_GAP_TRANSACTION');
    assert(receipt?.transactionHash === saved.hash && addressMatches(receipt.from, operator) &&
      addressMatches(receipt.to, saved.to) && receipt.blockNumber === blockTag &&
      receipt.blockHash === saved.blockHash && receipt.status === '0x1', 'C1_GAP_RECEIPT');
    assert(block?.number === blockTag && block.hash === saved.blockHash &&
      block.transactions?.includes(saved.hash), 'C1_GAP_CANONICAL');
  }

  const [confirmed, pending, reserve, canonical] = await Promise.all([
    rpc('eth_getTransactionCount', [operator, head.number]),
    rpc('eth_getTransactionCount', [operator, 'pending']),
    rpc('eth_getBalance', [operator, head.number]),
    rpc('eth_getBlockByNumber', [head.number, false]),
  ]);
  assert(canonical?.hash === head.hash, 'C1_GAP_HEAD_REORG');
  assert(BigInt(confirmed) === BigInt(confirmedNext) && BigInt(pending) === BigInt(confirmedNext),
    'C1_GAP_NONCE');
  assert(BigInt(reserve) >= BigInt(actorReserveFloorWei), 'C1_GAP_RESERVE');

  return {
    at: new Date(now).toISOString(), chainId, operator, evidenceSha256,
    graph: installedPlanner.graph, window: installedPlanner.window,
    parentJournalSha256: installedPlanner.parent.journalSha256,
    head: {number: Number(BigInt(head.number)), hash: head.hash},
    expectedBefore, confirmedNext, pendingNext: Number(BigInt(pending)),
    balanceWei: String(BigInt(reserve)), actorReserveFloorWei,
    receipts: receipts.map(row => row.hash), authorizesStart: false,
  };
}

const readMethods = new Set(['eth_chainId', 'eth_getBlockByNumber', 'eth_getTransactionByHash',
  'eth_getTransactionReceipt', 'eth_getTransactionCount', 'eth_getBalance']);
let calls = 0;
async function read(method, params) {
  assert(readMethods.has(method) && calls < 25, 'C1_GAP_RPC_BOUND');
  const id = ++calls;
  const response = await fetch(endpoint, {
    method: 'POST', headers: {'content-type': 'application/json'}, redirect: 'error',
    body: JSON.stringify({jsonrpc: '2.0', id, method, params}),
    signal: AbortSignal.timeout(10000),
  });
  assert(response.status === 200, 'C1_GAP_RPC_HTTP');
  const result = await response.json();
  assert(result?.jsonrpc === '2.0' && result.id === id && !Object.hasOwn(result, 'error') &&
    Object.hasOwn(result, 'result'), 'C1_GAP_RPC_RESULT');
  return result.result;
}

module.exports = {verify};
if (require.main === module) {
  verify(read).then(report => console.log(JSON.stringify({...report, calls}, null, 2))).catch(error => {
    const guard = /^C1_GAP_[A-Z_]+$/.test(error.message) ? error.message : 'C1_GAP_READ_FAILED';
    console.error(guard);
    process.exitCode = 1;
  });
}
