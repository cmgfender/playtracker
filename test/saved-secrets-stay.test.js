// A saved sign-in, a backup and a webhook's address each stay where they belong: a sign-in goes only to
// the server it was saved for, a backup without a password only to this machine, and an address with
// a secret in it is not repeated in an error.
import test from 'node:test';
import assert from 'node:assert/strict';
import { providers } from '../src/providers/index.js';
import { sendTest } from '../src/services/webhook.js';
import { startApp, call } from './suite/helpers/auth-security-harness.js';

const OLD = 'http://127.0.0.1:9/app';
const NEW = 'http://127.0.0.1:7/app';
const EXTRA = { homeassistant: { sensors: 'sensor.pc_now_playing' }, activitywatch: { programs: 'Hades.exe = Hades' } };
const withAddress = Object.values(providers).filter((p) => p.fields.some((f) => f.key === 'url') && p.fields.some((f) => f.type === 'password'));

/** Every box of a service filled in, at the first address. */
function details(p) {
  const config = {};
  for (const f of p.fields) {
    if (f.key === 'url') config.url = OLD;
    else if (f.type === 'password') config[f.key] = `saved-${f.key}-0123456789`;
    else if (f.required) config[f.key] = 'someone';
  }
  return { ...config, ...EXTRA[p.id] };
}

test('a saved sign-in is not sent to a new address', async (t) => {
  assert.ok(withAddress.length >= 8, 'the services with an address of their own');
  const h = await startApp({ password: '' });
  t.after(() => h.close());
  const patch = (id, config) => call(`${h.api}/accounts/${id}`, { method: 'PATCH', body: { config } });
  const saved = (id) => JSON.parse(h.db.prepare('SELECT config FROM accounts WHERE id = ?').get(id).config);
  for (const p of withAddress) {
    const made = await call(`${h.api}/accounts`, { body: { platform: p.id, name: p.label, config: details(p), sync: false } });
    assert.equal(made.status, 200, `${p.id}: ${made.text}`);
    const { id } = made.json;
    const before = saved(id);
    const secret = p.fields.find((f) => f.type === 'password');

    const moved = await patch(id, { url: NEW });
    assert.equal(moved.status, 400, p.id);
    assert.equal(moved.json.details.field, secret.key, p.id);
    assert.match(moved.json.error, /again for the new address/);
    // the hidden form of the saved one is not the saved one typed again
    const shown = (await call(`${h.api}/accounts`)).json.find((a) => a.id === id).config[secret.key];
    assert.equal((await patch(id, { url: NEW, [secret.key]: shown })).status, 400, p.id);
    assert.deepEqual(saved(id), before, `${p.id}: nothing changed`);

    assert.equal((await patch(id, { url: `${OLD}/` })).status, 200, `${p.id}: the same address, typed another way`);
    assert.equal(saved(id)[secret.key], before[secret.key], p.id);
    const again = await patch(id, { url: NEW, [secret.key]: before[secret.key] });
    assert.equal(again.status, 200, `${p.id}: ${again.text}`);
    assert.equal(saved(id).url.replace(/\/$/, ''), NEW, p.id);
  }
});

test('an optional key can be left behind when the address changes', async (t) => {
  const h = await startApp({ password: '' });
  t.after(() => h.close());
  const { id } = (await call(`${h.api}/accounts`, { body: { platform: 'zaparoo', config: details(providers.zaparoo), sync: false } })).json;
  assert.equal((await call(`${h.api}/accounts/${id}`, { method: 'PATCH', body: { config: { url: NEW, key: '' } } })).status, 200);
});

test('without a password, a backup does not leave through a proxy on the same machine', async (t) => {
  const h = await startApp({ password: '' });
  t.after(() => h.close());
  assert.equal((await call(`${h.api}/backup`)).status, 200, 'from this machine itself');
  for (const headers of [{ 'X-Forwarded-For': '203.0.113.9' }, { 'X-Real-IP': '203.0.113.9' }, { Forwarded: 'for=203.0.113.9' }, { 'X-Forwarded-Proto': 'https' }, { Via: '1.1 proxy' }]) {
    const r = await call(`${h.api}/backup`, { headers });
    assert.equal(r.status, 403, JSON.stringify(headers));
    assert.match(r.json.error, /Set a password/);
    assert.equal((await call(`${h.api}/backups`, { headers })).json.can_download, false);
  }
});

test('with a password, a signed-in visitor behind a proxy still downloads a backup', async (t) => {
  const h = await startApp({ password: 'a long password' });
  t.after(() => h.close());
  const cookie = (await call(`${h.api}/auth/login`, { body: { password: 'a long password' } })).setCookie.split(';')[0];
  assert.equal((await call(`${h.api}/backup`, { cookie, headers: { 'X-Forwarded-For': '203.0.113.9' } })).status, 200);
});

test('a webhook that fails never has its address in the message', async () => {
  for (const url of ['http://127.0.0.1:9/hooks/SECRET', 'http://user:SECRET@127.0.0.1:9/hook']) {
    await assert.rejects(sendTest(url), (e) => !e.message.includes('SECRET') && /webhook/.test(e.message), url);
  }
});

test('guessing the current password in Settings waits like guessing at sign-in', async (t) => {
  const h = await startApp({ password: 'a long password' });
  t.after(() => h.close());
  const cookie = (await call(`${h.api}/auth/login`, { body: { password: 'a long password' } })).setCookie.split(';')[0];
  const change = (current) => call(`${h.api}/auth/password`, { method: 'PUT', cookie, body: { current, password: 'another password' } });
  for (let i = 0; i < 5; i++) assert.equal((await change(`wrong ${i}`)).status, 401);
  assert.equal((await change('wrong again')).status, 429);
  assert.equal((await change('a long password')).status, 429, 'the right one waits too, or it would tell a guesser');
});
