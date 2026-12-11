// Security audit fixes (Dec 11 2026, SEC-1..7): each test is the audit's repro, turned around.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startApp, call, cookiePair } from './suite/helpers/auth-security-harness.js';
import { createApp } from '../src/server.js';
import { validateSettings } from '../src/services/settings.js';
import { sendSummary } from '../src/services/webhook.js';

const QUIET = { info() {}, warn() {}, error() {}, debug() {} };
const J = { 'Content-Type': 'application/json' };

/** A tiny HTTP server: handler(req, body, res). */
async function server(handler) {
  const s = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => handler(req, b, res)); });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${s.address().port}`, close: () => { s.closeAllConnections?.(); s.close(); } };
}

/** A request from a given local address (127.0.0.x: a different client on the network). */
function from(localAddress, url, { method = 'GET', body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, localAddress, headers: body ? J : {} }, (res) => {
      let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, json: t ? JSON.parse(t) : null }));
    });
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

describe('SEC-1: the saved Yamtrack password goes only where it was saved for', () => {
  test('a new address without the password forgets it, so Test signs in nowhere with it', async () => {
    let captured = null;
    const trap = await server((req, b, res) => {
      if (req.method === 'POST') { captured = new URLSearchParams(b).get('password'); res.writeHead(302, { location: '/' }); return res.end(); }
      res.writeHead(200, { 'content-type': 'text/html' }); res.end('<form><input name="csrfmiddlewaretoken" value="t"></form>');
    });
    const s = await startApp({ password: '' });
    try {
      await call(`${s.api}/settings`, { method: 'PUT', body: { yamtrack_url: 'http://yamtrack.invalid:8000', yamtrack_username: 'owner', yamtrack_password: 'OWNER-SECRET-123' } });
      const moved = await call(`${s.api}/settings`, { method: 'PUT', body: { yamtrack_url: trap.url } });
      assert.equal(moved.json.yamtrack_password_set, false, 'the password is forgotten with the old address');
      const t = await call(`${s.api}/yamtrack/test`, { method: 'POST' });
      assert.equal(t.status, 400);
      assert.equal(captured, null, 'the new address never received the saved password');
      // a new username alone: the same
      await call(`${s.api}/settings`, { method: 'PUT', body: { yamtrack_url: 'http://yamtrack.invalid:8000', yamtrack_username: 'owner', yamtrack_password: 'pw' } });
      assert.equal((await call(`${s.api}/settings`, { method: 'PUT', body: { yamtrack_username: 'someone' } })).json.yamtrack_password_set, false);
      // the address, username and password sent together keep the new password; an unchanged address keeps it too
      await call(`${s.api}/settings`, { method: 'PUT', body: { yamtrack_url: trap.url, yamtrack_username: 'owner', yamtrack_password: 'NEW-ONE' } });
      const same = await call(`${s.api}/settings`, { method: 'PUT', body: { yamtrack_url: trap.url, yamtrack_username: 'owner', yamtrack_auto: false } });
      assert.equal(same.json.yamtrack_password_set, true);
      await call(`${s.api}/yamtrack/test`, { method: 'POST' }); // (the trap sets no session: the sign-in fails after the form)
      assert.equal(captured, 'NEW-ONE', 'the password typed for this address is the one used');
    } finally { trap.close(); s.close(); }
  });
});

describe('SEC-2: the database, its WAL, backups and the log file are this user\'s only', () => {
  const dirs = [];
  after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
  const mode = (f) => fs.statSync(f).mode & 0o777;

  test('new files are 0600 and the backups folder 0700, even with umask 022', async () => {
    const old = process.umask(0o022);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-modes-'));
    dirs.push(dir);
    const prevLog = process.env.VESTIGO_LOG_FILE;
    process.env.VESTIGO_LOG_FILE = path.join(dir, 'vestigo.log');
    try {
      const { createLogger } = await import('../src/logger.js');
      const log = createLogger({ quiet: true });
      const inst = createApp({ dbFile: path.join(dir, 'vestigo.db'), scheduler: false, password: '', log });
      inst.app.db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('steam', 'x', '{\"api_key\":\"K\"}', 1, 0)").run();
      log.warn('a line');
      const b = await inst.app.backups.runAsync({ reason: 'manual' });
      for (const f of ['vestigo.db', 'vestigo.db-wal', 'vestigo.log', `backups/${b.name}`]) assert.equal(mode(path.join(dir, f)), 0o600, f);
      assert.equal(mode(path.join(dir, 'backups')), 0o700);
      inst.close();
    } finally {
      process.umask(old);
      if (prevLog === undefined) delete process.env.VESTIGO_LOG_FILE; else process.env.VESTIGO_LOG_FILE = prevLog;
    }
  });

  test('files an earlier version left 0644 are made private on start; links are left alone', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-modes-'));
    dirs.push(dir);
    const db = path.join(dir, 'vestigo.db');
    createApp({ dbFile: db, scheduler: false, password: '', log: QUIET }).close();
    fs.mkdirSync(path.join(dir, 'backups'));
    const old = path.join(dir, 'backups', 'vestigo-2026-01-01-000000.db');
    fs.copyFileSync(db, old);
    const outside = path.join(dir, 'outside.txt');
    fs.writeFileSync(outside, 'x');
    fs.symlinkSync(outside, path.join(dir, 'backups', 'link.db'));
    for (const f of [db, old, outside]) fs.chmodSync(f, 0o644);
    fs.chmodSync(path.join(dir, 'backups'), 0o755);
    createApp({ dbFile: db, scheduler: false, password: '', log: QUIET }).close();
    assert.equal(mode(db), 0o600);
    assert.equal(mode(old), 0o600);
    assert.equal(mode(path.join(dir, 'backups')), 0o700);
    assert.equal(mode(outside), 0o644, 'what a link points at is not changed');
  });
});

describe('SEC-3: asking for pairing codes never locks out a real TV', () => {
  test('a flood from one address keeps only its newest codes; another device still pairs', async () => {
    const s = await startApp({ password: 'correct horse' });
    try {
      const tv = await from('127.0.0.2', `${s.api}/pair`, { method: 'POST', body: { name: 'Living room' } });
      assert.equal(tv.status, 200);
      const flood = [];
      for (let i = 0; i < 80; i++) flood.push(await from('127.0.0.1', `${s.api}/pair`, { method: 'POST', body: {} }));
      assert.ok(flood.every((r) => r.status === 200), 'never refused');
      // only the newest 3 of the flood are still waiting
      const waiting = [];
      for (const r of flood) waiting.push((await from('127.0.0.1', `${s.api}/pair/${r.json.id}`)).status);
      assert.equal(waiting.filter((x) => x === 200).length, 3);
      assert.deepEqual(waiting.slice(-3), [200, 200, 200]);
      // the TV's code is still there, and pairs
      assert.equal((await from('127.0.0.2', `${s.api}/pair/${tv.json.id}`)).json.status, 'pending');
      const login = await call(`${s.api}/auth/login`, { body: { password: 'correct horse' } });
      const ok = await call(`${s.api}/pair/approve`, { body: { code: tv.json.code }, cookie: cookiePair(login.setCookie) });
      assert.equal(ok.status, 200, ok.text);
      assert.equal((await from('127.0.0.2', `${s.api}/pair/${tv.json.id}`)).json.status, 'paired');
    } finally { s.close(); }
  });
});

describe('SEC-4: a new password ends full-access API tokens, and keeps read-only ones', () => {
  test('a full token made before the change stops working; a paired TV\'s read token keeps working', async () => {
    const s = await startApp({ password: '' });
    try {
      const full = (await call(`${s.api}/tokens`, { body: { name: 'intruder' } })).json.token;
      const read = (await call(`${s.api}/tokens`, { body: { name: 'Apple TV', scope: 'read' } })).json.token;
      const set = await call(`${s.api}/auth/password`, { method: 'PUT', body: { password: 'first-pass' } });
      assert.equal(set.json.tokens_revoked, 1);
      assert.equal((await call(`${s.api}/settings`, { token: full })).status, 401, 'a token made while anyone could is gone');
      assert.equal((await call(`${s.api}/games`, { token: read })).status, 200, 'the TV keeps reading');
      // a token made with the first password, then the password changes
      const cookie = cookiePair(set.setCookie);
      const made = (await call(`${s.api}/tokens`, { body: { name: 'script' }, cookie })).json.token;
      assert.equal((await call(`${s.api}/settings`, { token: made })).status, 200);
      const ch = await call(`${s.api}/auth/password`, { method: 'PUT', body: { current: 'first-pass', password: 'second-pass' }, cookie });
      assert.equal(ch.status, 200, ch.text);
      assert.equal(ch.json.tokens_revoked, 1);
      assert.equal((await call(`${s.api}/settings`, { token: made })).status, 401);
      assert.equal((await call(`${s.api}/games`, { token: read })).status, 200);
      assert.deepEqual(s.db.prepare('SELECT name, scope FROM api_tokens').all().map((t) => ({ ...t })), [{ name: 'Apple TV', scope: 'read' }]);
    } finally { s.close(); }
  });
});

describe('SEC-6: webhook and Yamtrack addresses tell little about the network', () => {
  test('a webhook is never followed to another address', async () => {
    let hit = false;
    const inner = await server((req, b, res) => { hit = true; res.end('ok'); });
    const hook = await server((req, b, res) => { res.writeHead(307, { location: `${inner.url}/secret` }); res.end(); });
    try {
      await assert.rejects(sendSummary(`${hook.url}/hook`, {}, 'hi'), /307/);
      assert.equal(hit, false);
    } finally { inner.close(); hook.close(); }
  });

  test('link-local addresses (a cloud machine\'s metadata service) are refused; home network ones are fine', () => {
    for (const u of ['http://169.254.169.254/latest', 'http://[fe80::1]/', 'http://metadata.google.internal/']) {
      assert.ok(validateSettings({ webhook_url: u }).errors.length, u);
      assert.ok(validateSettings({ yamtrack_url: u }).errors.length, u);
    }
    assert.deepEqual(validateSettings({ yamtrack_url: 'http://192.168.1.10:8000', webhook_url: 'http://10.0.0.2/hook' }).errors, []);
  });

  test('Yamtrack\'s test never repeats what another server answered', async () => {
    const other = await server((req, b, res) => { res.writeHead(418, { 'content-type': 'text/plain' }); res.end('internal admin page'); });
    const s = await startApp({ password: '' });
    try {
      await call(`${s.api}/settings`, { method: 'PUT', body: { yamtrack_url: other.url, yamtrack_username: 'u', yamtrack_password: 'p' } });
      const r = await call(`${s.api}/yamtrack/test`, { method: 'POST' });
      assert.equal(r.status, 400);
      assert.doesNotMatch(r.json.error, /418|internal admin/);
      assert.match(r.json.error, /did not answer like Yamtrack/);
      const port = new URL(other.url).port;
      other.close();
      await call(`${s.api}/settings`, { method: 'PUT', body: { yamtrack_url: `http://127.0.0.1:${port}`, yamtrack_password: 'p' } });
      const gone = await call(`${s.api}/yamtrack/test`, { method: 'POST' });
      assert.doesNotMatch(gone.json.error, /ECONN|E[A-Z]{4,}/, 'no system error code');
    } finally { s.close(); }
  });
});

describe('SEC-7: browser writes must say where they came from', () => {
  test('signed in: a write with neither Origin nor Sec-Fetch-Site is refused; same-origin passes; cross-site never', async () => {
    const s = await startApp({ password: 'correct horse' });
    try {
      const cookie = cookiePair((await call(`${s.api}/auth/login`, { body: { password: 'correct horse' } })).setCookie);
      const put = (headers) => call(`${s.api}/settings`, { method: 'PUT', body: { theme: 'light' }, cookie, headers });
      // (the harness adds Sec-Fetch-Site for a cookie unless one is given: send the bare request by hand)
      const bare = await fetch(`${s.api}/settings`, { method: 'PUT', headers: { ...J, Cookie: cookie }, body: JSON.stringify({ theme: 'light' }) });
      assert.equal(bare.status, 403);
      assert.equal((await put({ 'Sec-Fetch-Site': 'same-origin' })).status, 200);
      assert.equal((await put({ 'Sec-Fetch-Site': 'cross-site' })).status, 403);
      assert.equal((await put({ 'Sec-Fetch-Site': 'same-site' })).status, 403, 'another app on this host');
      assert.equal((await put({ Origin: s.origin })).status, 200);
      // an API token needs neither
      const token = (await call(`${s.api}/tokens`, { body: { name: 'ha' }, cookie })).json.token;
      const tok = await fetch(`${s.api}/settings`, { method: 'PUT', headers: { ...J, Authorization: `Bearer ${token}` }, body: JSON.stringify({ theme: 'dark' }) });
      assert.equal(tok.status, 200);
    } finally { s.close(); }
  });

  test('no password: a browser that says cross-site is refused even without an Origin; scripts still work', async () => {
    const s = await startApp({ password: '' });
    try {
      const w = (headers) => fetch(`${s.api}/settings`, { method: 'PUT', headers: { ...J, ...headers }, body: JSON.stringify({ theme: 'light' }) });
      assert.equal((await w({ 'Sec-Fetch-Site': 'cross-site' })).status, 403);
      assert.equal((await w({})).status, 200, 'curl and scripts on an open server, as before');
    } finally { s.close(); }
  });
});
