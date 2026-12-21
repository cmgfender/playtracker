// Expert review (Dec 11) hardening: nested transactions, background failures, provider body cap,
// login lockouts behind a proxy, the data folder's ownership walk.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, tx } from '../src/db.js';
import { background } from '../src/util.js';
import { httpJson, MAX_RESPONSE_BYTES } from '../src/providers/http.js';
import { createApp } from '../src/server.js';

const QUIET = { info() {}, warn() {}, error() {}, debug() {} };

function scratch() {
  const db = openDb(':memory:');
  db.exec('CREATE TABLE t (v INTEGER)');
  const rows = () => db.prepare('SELECT v FROM t ORDER BY v').all().map((r) => r.v);
  return { db, rows };
}

test('a failed inner tx() leaves none of its writes when its caller carries on', () => {
  const { db, rows } = scratch();
  tx(db, () => {
    db.prepare('INSERT INTO t VALUES (1)').run();
    try {
      tx(db, () => {
        db.prepare('INSERT INTO t VALUES (2)').run();
        throw new Error('inner step failed');
      });
    } catch { /* the caller handles it and goes on */ }
    db.prepare('INSERT INTO t VALUES (3)').run();
  });
  assert.deepEqual(rows(), [1, 3]);
});

test('a nested tx() that succeeds commits with the outer one, and both roll back together', () => {
  const { db, rows } = scratch();
  tx(db, () => { db.prepare('INSERT INTO t VALUES (1)').run(); tx(db, () => db.prepare('INSERT INTO t VALUES (2)').run()); });
  assert.deepEqual(rows(), [1, 2]);
  assert.throws(() => tx(db, () => { tx(db, () => db.prepare('INSERT INTO t VALUES (9)').run()); throw new Error('outer'); }), /outer/);
  assert.deepEqual(rows(), [1, 2]);
  assert.equal(db.isTransaction, false);
});

test('tx() refuses an async function instead of committing before its awaits', async () => {
  const { db, rows } = scratch();
  assert.throws(() => tx(db, async () => { db.prepare('INSERT INTO t VALUES (1)').run(); }), /synchronous/);
  assert.deepEqual(rows(), []);
  assert.equal(db.isTransaction, false);
  tx(db, () => assert.throws(() => tx(db, async () => {}), /synchronous/));
  assert.equal(db.isTransaction, false);
});

test('background() logs a failure once, and not one the sync already logged', async () => {
  const seen = [];
  const log = { warn: (m) => seen.push(m) };
  await background(Promise.reject(new Error('boom')), log, 'Thing').catch(() => {});
  await background(Promise.reject(Object.assign(new Error('logged'), { logged: true })), log, 'Sync').catch(() => {});
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(seen, ['Thing failed: boom']);
});

async function serve(handler) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => { server.closeAllConnections(); server.close(); } };
}

test('a provider response past the cap is refused, not read whole', async () => {
  assert.ok(MAX_RESPONSE_BYTES >= 16 * 1024 * 1024, 'room for any real platform answer');
  // a declared size past the cap
  const big = await serve((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': String(MAX_RESPONSE_BYTES + 1) }); res.write('['); });
  try { await assert.rejects(httpJson(big.url, {}, { retries: 0 }), /more than \d+ MB/); } finally { big.close(); }
  // no size given, and it never stops
  let sent = 0;
  const endless = await serve((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const chunk = Buffer.alloc(1024 * 1024, 32);
    const pump = () => { while (sent < MAX_RESPONSE_BYTES * 2 && res.write(chunk)) sent += chunk.length; if (sent < MAX_RESPONSE_BYTES * 2) res.once('drain', pump); else res.end(); };
    pump();
  });
  try { await assert.rejects(httpJson(endless.url, {}, { retries: 0 }), /more than \d+ MB/); } finally { endless.close(); }
  // an ordinary answer still reads
  const ok = await serve((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ games: ['é', 'ü'] })); });
  try { assert.deepEqual(await httpJson(ok.url, {}, { retries: 0 }), { games: ['é', 'ü'] }); } finally { ok.close(); }
});

async function loginAttempts(env, forwardedFor) {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  const inst = createApp({ dbFile: ':memory:', log: QUIET, scheduler: false, password: 'right-password' });
  await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${inst.server.address().port}/api/v1/auth/login`;
  const post = (pw, xff) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(xff ? { 'X-Forwarded-For': xff } : {}) }, body: JSON.stringify({ password: pw }) }).then((r) => r.status);
  try {
    for (let i = 0; i < 6; i++) await post('wrong', forwardedFor[0]);
    return await post('right-password', forwardedFor[1]);
  } finally {
    inst.server.closeAllConnections?.();
    inst.close();
    process.env = saved;
  }
}

test('behind a proxy (VESTIGO_TRUST_PROXY), one visitor\'s wrong passwords do not lock out another', async () => {
  // the proxy appends the address it saw last; anything before it is the client's claim
  assert.equal(await loginAttempts({ VESTIGO_TRUST_PROXY: 'true' }, ['1.2.3.4, 203.0.113.9', '198.51.100.7']), 200);
  assert.equal(await loginAttempts({ VESTIGO_TRUST_PROXY: 'true' }, ['203.0.113.9', '9.9.9.9, 203.0.113.9']), 429);
  // without it, the header is ignored: a faked one cannot dodge the count
  assert.equal(await loginAttempts({ VESTIGO_TRUST_PROXY: '' }, ['203.0.113.9', '198.51.100.7']), 429);
});

test('the data folder walk re-owns links, never what they point at, and survives a loop', { skip: process.getuid?.() !== 0 && 'needs root' }, async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-own-'));
  fs.chmodSync(base, 0o755);
  const data = path.join(base, 'data');
  const outside = path.join(base, 'outside');
  fs.mkdirSync(data); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret'), 'x');
  fs.writeFileSync(path.join(data, 'vestigo.db'), '');
  fs.symlinkSync(outside, path.join(data, 'link-out'));
  fs.symlinkSync(data, path.join(data, 'loop'));
  // run in a child: it drops privileges for good
  const { spawnSync } = await import('node:child_process');
  const script = `import('${path.resolve('src/server.js')}').then((m) => { m.prepareDataDir(${JSON.stringify(data)}, { info() {}, warn(m) { console.log('WARN', m); }, error(m) { console.log('ERR', m); } }); console.log(JSON.stringify({ uid: process.getuid(), groups: process.getgroups() })); });`;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', script], { env: { ...process.env, PUID: '4321', PGID: '4321' }, encoding: 'utf8', timeout: 20_000 });
  const out = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.equal(out.uid, 4321);
  assert.deepEqual(out.groups.filter((g) => g !== 4321), [], 'no supplementary group of root kept');
  assert.equal(fs.statSync(path.join(data, 'vestigo.db')).uid, 4321);
  assert.equal(fs.lstatSync(path.join(data, 'link-out')).uid, 4321);
  assert.equal(fs.statSync(path.join(outside, 'secret')).uid, 0, 'the link\'s target is not re-owned');
  assert.equal(fs.statSync(outside).uid, 0);
  fs.rmSync(base, { recursive: true, force: true });
});

test('without a password, backups are kept but only downloadable from this machine', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-bk-'));
  const inst = createApp({ dbFile: path.join(dir, 'vestigo.db'), log: QUIET, scheduler: false, password: '' });
  await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${inst.server.address().port}/api/v1`;
  try {
    const made = await (await fetch(`${base}/backups`, { method: 'POST' })).json();
    assert.ok(made.name);
    // from this machine: as before
    assert.equal((await (await fetch(`${base}/backups`)).json()).can_download, true);
    assert.equal((await fetch(`${base}/backups/${made.name}`)).status, 200);
    // from elsewhere on the network (the handler as another address would reach it)
    const away = async (p) => {
      const { Readable } = await import('node:stream');
      const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/v1${p}`, headers: { host: '192.168.1.20:7720' }, socket: { remoteAddress: '192.168.1.50' } });
      let status = 0; let body = '';
      const res = { headersSent: false, setHeader() {}, getHeader() {}, writeHead(s) { status = s; this.headersSent = true; }, write(b) { body += b; }, end(b) { if (b) body += b; }, on() {}, once() {}, emit() {} };
      await inst.handler(req, res);
      return { status, body };
    };
    const st = await away('/backups');
    assert.equal(st.status, 200);
    assert.equal(JSON.parse(st.body.toString()).can_download, false);
    const dl = await away(`/backups/${made.name}`);
    assert.equal(dl.status, 403);
    assert.match(dl.body.toString(), /Set a password/);
    const now = await away('/backup');
    assert.equal(now.status, 403, 'the SQLite backup download too');
    assert.equal((await fetch(`${base}/backup`)).status, 200, 'still from this machine');
  } finally {
    inst.server.closeAllConnections?.();
    inst.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a write by another connection (sqlite3, a restored copy) drops cached answers too', async t => {
  const { memo, dataVersion } = await import('../src/services/stats.js');
  const { DatabaseSync } = await import('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-dv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'v.db');
  const db = openDb(file);
  db.exec('CREATE TABLE IF NOT EXISTS t (v INTEGER)');
  let calls = 0;
  const count = () => memo(db, 'count-t', () => { calls++; return db.prepare('SELECT COUNT(*) n FROM t').get().n; });
  assert.equal(count(), 0);
  assert.equal(count(), 0);
  assert.equal(calls, 1);
  const before = dataVersion(db);
  const other = new DatabaseSync(file);
  other.exec('INSERT INTO t VALUES (1)');
  other.close();
  assert.notEqual(dataVersion(db), before);
  assert.equal(count(), 1, 'the other program\'s row is seen');
  db.close();
});

test('cached answers are frozen under the test runner, so a caller cannot change them for everyone', async () => {
  const { memo } = await import('../src/services/stats.js');
  const db = openDb(':memory:');
  const v = memo(db, 'frozen', () => ({ items: [{ a: 1 }] }));
  assert.throws(() => { v.items[0].a = 2; }, TypeError);
  assert.throws(() => { v.items.push(1); }, TypeError);
  assert.equal(memo(db, 'frozen', () => null).items[0].a, 1);
  db.close();
});
