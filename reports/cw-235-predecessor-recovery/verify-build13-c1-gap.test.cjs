'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {verify} = require('./verify-build13-c1-gap.cjs');
const evidence = require('./build13-c1-continuation-replay.json');

const genesis = '0xdb0c31fec249b8bd6ec2d866ec8ec5d17bee2d7ff690bbe8190d813b92b29e8a';
const moment = Date.parse('2026-12-02T04:50:00Z');
const hex = number => '0x' + BigInt(number).toString(16);
const head = {number: hex(10917600), hash: '0x' + '1'.repeat(64), timestamp: hex(moment / 1000)};
const entries = evidence.confirmedGap.receipts;

function fixture(change = (method, params, value) => value) {
  const values = new Map([
    [['eth_chainId', []], hex(7082400)],
    [['eth_getBlockByNumber', ['0x0', false]], {hash: genesis}],
    [['eth_getBlockByNumber', ['latest', false]], head],
    [['eth_getBlockByNumber', [head.number, false]], head],
    [['eth_getTransactionCount', [evidence.operator, head.number]], hex(2353)],
    [['eth_getTransactionCount', [evidence.operator, 'pending']], hex(2353)],
    [['eth_getBalance', [evidence.operator, head.number]], hex(1717161616782710213n)],
  ].map(([key, value]) => [JSON.stringify(key), value]));
  for (const row of entries) {
    const {hash, to, nonce, blockHash, selector} = row;
    const blockNumber = hex(row.block);
    values.set(JSON.stringify(['eth_getTransactionByHash', [hash]]),
      {hash, from: evidence.operator, to, nonce: hex(nonce), blockHash, blockNumber, input: selector});
    values.set(JSON.stringify(['eth_getTransactionReceipt', [hash]]),
      {transactionHash: hash, from: evidence.operator, to, blockHash, blockNumber, status: '0x1'});
    values.set(JSON.stringify(['eth_getBlockByNumber', [blockNumber, false]]),
      {hash: blockHash, number: blockNumber, transactions: [hash]});
  }
  return (method, params) => {
    const key = JSON.stringify([method, params]);
    assert(values.has(key), 'unexpected RPC ' + key);
    return Promise.resolve(change(method, params, values.get(key)));
  };
}

test('rechecks the six pinned receipts and the existing engineering wallet', async () => {
  const report = await verify(fixture(), moment);
  assert.equal(report.window, 820);
  assert.equal(report.expectedBefore, 2347);
  assert.equal(report.confirmedNext, 2353);
  assert.equal(report.pendingNext, 2353);
  assert.deepEqual(report.receipts, entries.map(row => row.hash));
  assert.equal(report.head.hash, head.hash);
  assert.equal(report.authorizesStart, false);
});

test('rejects a receipt that is absent or not in the canonical block', async () => {
  await assert.rejects(verify(fixture((method, params, value) =>
    method === 'eth_getTransactionReceipt' && params[0] === entries[0].hash ? null : value), moment),
  /C1_GAP_RECEIPT/);
  await assert.rejects(verify(fixture((method, params, value) =>
    method === 'eth_getBlockByNumber' && params[0] === hex(entries[0].block) ? {...value, transactions: []} : value), moment),
  /C1_GAP_CANONICAL/);
});

test('rejects a different target or function for an otherwise matching transaction', async () => {
  for (const change of [{to: evidence.operator}, {input: '0x00000000'}]) {
    await assert.rejects(verify(fixture((method, params, value) =>
      method === 'eth_getTransactionByHash' && params[0] === entries[0].hash ? {...value, ...change} : value), moment),
    /C1_GAP_TRANSACTION/);
  }
});

test('rejects further confirmed and pending transactions', async () => {
  for (const tag of [head.number, 'pending']) {
    await assert.rejects(verify(fixture((method, params, value) =>
      method === 'eth_getTransactionCount' && params[1] === tag ? hex(2354) : value), moment),
    /C1_GAP_NONCE/);
  }
});

test('rejects insufficient fee reserve, a stale head and a head reorganization', async () => {
  await assert.rejects(verify(fixture((method, params, value) =>
    method === 'eth_getBalance' ? hex(BigInt(evidence.confirmedGap.actorReserveFloorWei) - 1n) : value), moment),
  /C1_GAP_RESERVE/);
  await assert.rejects(verify(fixture(), moment + 90001), /C1_GAP_HEAD/);
  await assert.rejects(verify(fixture((method, params, value) =>
    method === 'eth_getBlockByNumber' && params[0] === head.number ? {...value, hash: '0x' + '2'.repeat(64)} : value), moment),
  /C1_GAP_HEAD_REORG/);
});
