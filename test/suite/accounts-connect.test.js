// Connecting an account (release audit WEB-2, WEB-7): the same sign-in is never linked twice (a
// double click or a slow network doubled every hour), and with check: true (the Connect sheet) a
// sign-in the platform refuses is not saved at all.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/accounts-connect.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../src/server.js';
import { FakeSteam, KEY, STEAMID, VANITY, installFetch, restoreFetch, useExternal } from './helpers/steam-sync-harness.js';
import { identities, linkedAlready } from '../../src/services/accountid.js';

const QUIET = { info() {}, warn() {}, error() {}, debug() {} };

describe('POST /accounts: one account per sign-in, and a refused sign-in is not saved', () => {
  let inst; let origin; let steam;
  const call = async (path, method = 'GET', body) => {
    const r = await fetch(`${origin}/api/v1${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const steamBody = (config, more = {}) => ({ platform: 'steam', config: { api_key: KEY, steam_id: STEAMID, ...config }, sync: false, ...more });
  before(async () => {
    installFetch();
    steam = new FakeSteam();
    steam.game(1145360, { name: 'Hades', playtime_forever: 600 });
    useExternal(steam);
    inst = createApp({ dbFile: ':memory:', log: QUIET, scheduler: false });
    await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
    origin = `http://127.0.0.1:${inst.server.address().port}`;
  });
  after(() => { inst?.close(); restoreFetch(); });

  test('two requests at once for the same Steam profile (a double click): one account, the other refused with 409', async () => {
    const [a, b] = await Promise.all([call('/accounts', 'POST', steamBody({}, { check: true })), call('/accounts', 'POST', steamBody({}, { check: true }))]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const refused = a.status === 409 ? a : b;
    assert.match(refused.body.error, /already connected, as “Steam”/);
    assert.equal((await call('/accounts')).body.length, 1, 'one account');
  });

  test('the same profile typed another way (its link, with a trailing slash) is the same account', async () => {
    const r = await call('/accounts', 'POST', steamBody({ steam_id: `https://steamcommunity.com/profiles/${STEAMID}/` }));
    assert.equal(r.status, 409);
    // a custom name that resolves to the same SteamID64: found once the check has signed in
    const v = await call('/accounts', 'POST', steamBody({ steam_id: VANITY }, { check: true }));
    assert.equal(v.status, 409, JSON.stringify(v.body));
    assert.equal((await call('/accounts')).body.length, 1);
  });

  test('a wrong key with check: true is not saved (422, the platform\'s words); without check it still is (the API as before)', async () => {
    const all = await call('/accounts');
    for (const a of all.body) await call(`/accounts/${a.id}`, 'DELETE');
    const bad = await call('/accounts', 'POST', steamBody({ api_key: 'BADKEY' }, { check: true }));
    assert.equal(bad.status, 422);
    assert.match(bad.body.error, /Steam/);
    assert.equal((await call('/accounts')).body.length, 0, 'nothing saved');
    const ok = await call('/accounts', 'POST', steamBody({}, { check: true }));
    assert.equal(ok.status, 200);
    assert.equal((await call('/accounts')).body.length, 1);
  });

  test('custom (push) accounts have no sign-in: several are fine', async () => {
    const a = await call('/accounts', 'POST', { platform: 'custom', name: 'Emulator', config: {} });
    const b = await call('/accounts', 'POST', { platform: 'custom', name: 'Emulator', config: {} });
    assert.equal(a.status, 200); assert.equal(b.status, 200);
  });
});

describe('identities', () => {
  test('per platform; different sign-ins differ', () => {
    assert.deepEqual(identities('steam', { steam_id: 'https://steamcommunity.com/id/Me/' }), ['typed:me']);
    assert.deepEqual(identities('steam', { steam_id: STEAMID }, { steamid64: STEAMID }), [`id:${STEAMID}`, `id:${STEAMID}`]);
    assert.deepEqual(identities('custom', {}), []);
    const accts = [{ id: 1, platform: 'psn', name: 'PSN', config: { npsso: 'abc' }, state: { account_id: '42' } }];
    assert.equal(linkedAlready(accts, 'psn', { npsso: 'other' }, { account_id: '42' })?.id, 1, 'same PSN account, new token');
    assert.equal(linkedAlready(accts, 'psn', { npsso: 'other' }), null);
    assert.equal(linkedAlready(accts, 'xbox', { api_key: 'abc' }), null, 'another platform');
  });
});
