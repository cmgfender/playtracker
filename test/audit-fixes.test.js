// Release audit (Dec 11) fixes: each test is the audit's repro, failing before its fix.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
async function start() {
  const inst = createApp({ dbFile: ':memory:', log: quiet, scheduler: false, password: '' });
  await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
  const api = `http://127.0.0.1:${inst.server.address().port}/api/v1`;
  const call = async (method, p, body) => {
    const res = await fetch(api + p, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json };
  };
  const stop = () => { inst.server.closeAllConnections?.(); inst.close(); };
  return { inst, api, call, stop };
}

describe('SEC-1: the Yamtrack password stays with its address', () => {
  test('changing the address or username drops the saved password', async () => {
    const s = await start();
    try {
      await s.call('PUT', '/settings', { yamtrack_url: 'http://yamtrack.invalid:8000', yamtrack_username: 'owner', yamtrack_password: 'SECRET' });
      assert.equal((await s.call('GET', '/settings')).body.yamtrack_password_set, true);
      await s.call('PUT', '/settings', { yamtrack_url: 'http://other.invalid:8000' });
      assert.equal((await s.call('GET', '/settings')).body.yamtrack_password_set, false);
      await s.call('PUT', '/settings', { yamtrack_url: 'http://other.invalid:8000', yamtrack_password: 'NEW' });
      await s.call('PUT', '/settings', { yamtrack_username: 'someone' });
      assert.equal((await s.call('GET', '/settings')).body.yamtrack_password_set, false);
    } finally { s.stop(); }
  });
  test('saving the same address with a new password keeps it; other settings leave it alone', async () => {
    const s = await start();
    try {
      await s.call('PUT', '/settings', { yamtrack_url: 'http://y.invalid', yamtrack_username: 'u', yamtrack_password: 'P' });
      await s.call('PUT', '/settings', { yamtrack_url: 'http://y.invalid', yamtrack_username: 'u' });
      await s.call('PUT', '/settings', { week_starts_on: 1 });
      assert.equal((await s.call('GET', '/settings')).body.yamtrack_password_set, true);
    } finally { s.stop(); }
  });
});
