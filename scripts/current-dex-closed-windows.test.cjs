'use strict';
// CW-171: record of validated closed C1 windows (current-dex-service-fees.cjs).
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {closedWindowKey, closedWindowRecord} = require('./current-dex-service-fees.cjs');

const temp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw171-')); t.after(() => fs.rmSync(dir, {recursive: true})); return path.join(dir, 'record.jsonl'); };
const args = [3, 'a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64), ['d'.repeat(64), 'e'.repeat(64)]];

test('a key changes with the window, bundle, source digest, binding and each proof file', () => {
  const base = closedWindowKey(...args);
  assert.match(base, /^[0-9a-f]{64}$/);
  assert.equal(closedWindowKey(...structuredClone(args)), base);
  for (const [i, value] of [[0, 4], [1, 'f'.repeat(64)], [2, 'f'.repeat(64)], [3, 'f'.repeat(64)], [4, ['d'.repeat(64), 'f'.repeat(64)]], [4, ['e'.repeat(64), 'd'.repeat(64)]]]) {
    const changed = [...args]; changed[i] = value;
    assert.notEqual(closedWindowKey(...changed), base);
  }
});

test('a missing record knows nothing and a read does not create the file', t => {
  const file = temp(t), record = closedWindowRecord(file);
  assert.equal(record.has(closedWindowKey(...args)), false);
  record.add([]);
  assert.equal(fs.existsSync(file), false);
});

test('added keys are known to a new reader, once each', t => {
  const file = temp(t), a = closedWindowKey(...args), b = closedWindowKey(4, ...args.slice(1));
  const record = closedWindowRecord(file);
  record.add([a, a]); record.add([a, b]);
  assert(record.has(a) && record.has(b));
  const next = closedWindowRecord(file);
  assert(next.has(a) && next.has(b) && !next.has(closedWindowKey(5, ...args.slice(1))));
  assert.deepEqual(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean), [a, b]);
});

test('a torn or damaged record matches nothing and later keys stay readable', t => {
  const file = temp(t), a = closedWindowKey(...args), b = closedWindowKey(4, ...args.slice(1));
  fs.writeFileSync(file, 'not a key\n{"x":1}\n' + a.slice(0, 40));
  const record = closedWindowRecord(file);
  assert.equal(record.has(a), false);
  assert(!record.has('') && !record.has('not a key') && !record.has(a.slice(0, 40)));
  record.add([b]);
  const next = closedWindowRecord(file);
  assert(next.has(b) && !next.has(a));
});

test('a record that cannot be read or written knows nothing and does not throw', t => {
  const file = temp(t), a = closedWindowKey(...args);
  fs.mkdirSync(file); // a folder in place of the record: the read and the append both fail
  const record = closedWindowRecord(file);
  assert.equal(record.has(a), false);
  record.add([a]);
  assert.equal(record.has(a), false);
  assert.deepEqual(fs.readdirSync(file), []);
});
