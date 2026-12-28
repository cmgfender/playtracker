// The Apple TV decodes /showcase strictly (see test/helpers/tv-contract.js): one field it cannot
// read fails the whole screen. Checked on an empty library, the demo library, and the random
// library lives in fuzz-ops.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { seedDemo } from '../src/demo.js';
import { violations } from './helpers/tv-contract.js';

const quiet = { info() {}, warn() {}, error() {} };

async function showcase(seed) {
  const inst = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  try {
    seed?.(inst.app.db);
    await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
    const res = await fetch(`http://127.0.0.1:${inst.server.address().port}/api/v1/showcase`);
    assert.equal(res.status, 200);
    return await res.json();
  } finally { inst.close(); }
}

test('violations: finds what Swift would refuse', () => {
  assert.deepEqual(violations({ a: 1 }, { a: 'int' }), []);
  assert.equal(violations({ a: 1.5 }, { a: 'int' }).length, 1, 'a fraction for an Int');
  assert.equal(violations({}, { a: 'str' }).length, 1, 'a required field missing');
  assert.equal(violations({ a: null }, { 'a?': 'str' }).length, 0, 'null for an optional');
  assert.equal(violations({ a: '3' }, { a: 'num' }).length, 1, 'a number sent as text');
  assert.equal(violations({ a: [{ b: null }] }, { a: [{ b: 'str' }] }).length, 1, 'inside a list');
});

test('an empty library: the TV can read its showcase', async () => {
  assert.deepEqual(violations(await showcase()), []);
});

test('the demo library: the TV can read its showcase, with every scene present', async () => {
  const s = await showcase((db) => seedDemo(db, {}));
  assert.deepEqual(violations(s), []);
  for (const k of ['trophy_case', 'records', 'clock', 'unlocks', 'facts', 'milestones', 'secret_trophies']) assert.ok(s[k] != null, `${k} is there`);
});
