// Release audit (Dec 11) S3/S4 fixes: each test is the audit's repro, failing before its fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spacer } from '../src/providers/http.js';

test('ENGINE-5: after the clock steps back an hour, the spacer does not sleep the hour', async () => {
  const real = Date.now;
  let shift = 0;
  Date.now = () => real() + shift;
  try {
    const gap = spacer(50);
    await gap(); await gap();
    shift = -3_600_000; // the clock steps back an hour
    const t0 = real();
    await gap();
    assert.ok(real() - t0 < 500, `waited ${real() - t0} ms`);
    // spacing still holds: from idle (the gap owed by the call above has passed: timing from it
    // counted however long the runner took to get here, and a slow CI runner measured under 80 ms),
    // three calls are two 50 ms gaps apart
    await new Promise((r) => setTimeout(r, 60));
    const t1 = real(); await gap(); await gap(); await gap();
    // (a timer may fire a little early under load)
    assert.ok(real() - t1 >= 80, `calls stay spaced: ${real() - t1} ms for two gaps`);
  } finally { Date.now = real; }
});

import { createApp } from '../src/server.js';
import { readZip } from '../src/services/zip.js';
import zlib from 'node:zlib';
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
async function start() {
  const inst = createApp({ dbFile: ':memory:', log: quiet, scheduler: false, password: '' });
  await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
  const api = `http://127.0.0.1:${inst.server.address().port}/api/v1`;
  return { inst, api, db: inst.app.db, stop: () => { inst.server.closeAllConnections?.(); inst.close(); } };
}
/** A one-file zip (deflate). */
function zipOf(name, data) {
  const comp = zlib.deflateRawSync(data);
  const n = Buffer.from(name);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
  const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(8, 10);
  cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(n.length, 28); cen.writeUInt32LE(0, 42);
  const body = Buffer.concat([local, n, comp]);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + n.length, 12); end.writeUInt32LE(body.length, 16);
  return Buffer.concat([body, cen, n, end]);
}

test('ENGINE-6: a small zip that inflates past 64 MB is refused', () => {
  const big = zipOf('games.csv', Buffer.alloc(80 * 1024 * 1024, 0x61));
  assert.ok(big.length < 1024 * 1024);
  assert.throws(() => readZip(big), (e) => e.status === 413);
});

test('ENGINE-6: more than 50,000 games in one import is refused with a 400', async () => {
  const s = await start();
  try {
    const rows = Array.from({ length: 50_001 }, (_, i) => ({ title: `G${i}`, playtime_minutes: 1 }));
    const r = await fetch(`${s.api}/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rows) });
    assert.equal(r.status, 400);
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM games').get().n, 0);
  } finally { s.stop(); }
});

test('ENGINE-7: a row with more than a hundred years is left out, with a warning', async () => {
  const s = await start();
  try {
    const r = await fetch(`${s.api}/import`, { method: 'POST', headers: { 'content-type': 'text/csv' }, body: 'title,playtime_hours\nHuge,999999\nFine,10\n' });
    const body = await r.json();
    assert.equal(r.status, 200);
    assert.equal(s.db.prepare('SELECT COALESCE(SUM(playtime_min), 0) m FROM entries').get().m, 600);
    assert.match(JSON.stringify(body), /hundred years/);
  } finally { s.stop(); }
});

test('ENGINE-8: a total typed through the API on a Steam copy is refused (409), so real play is never swallowed', async () => {
  const s = await start();
  try {
    const acc = Number(s.db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('steam', 'Steam', '{}', 0, 0)").run().lastInsertRowid);
    const g = Number(s.db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Hades', 'hades', 0, 0)").run().lastInsertRowid);
    const e = Number(s.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, ?, 'steam', '1145360', 'Hades', 600, 0)").run(acc, g).lastInsertRowid);
    const r = await fetch(`${s.api}/entries/${e}/playtime`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ playtime_minutes: 900 }) });
    assert.equal(r.status, 409);
    assert.equal(s.db.prepare('SELECT playtime_min m FROM entries WHERE id = ?').get(e).m, 600);
  } finally { s.stop(); }
});

test('ENGINE-9: achievements only a file had come back from Vestigo\'s own export', async () => {
  const a = await start();
  let exp;
  try {
    const ta = { source: 'trueachievements', version: 1, gamer: 'T', read_at: new Date().toISOString(), games: [{ title: 'Fable II', platform: 'Xbox 360', achievements_won: 2, gamerscore_won: 30, minutes: 1200, started: '2008-10-21', last_win: '2008-11-30',
      achievements: [{ ta_id: '1', name: 'A', points: 10, unlocked: true, unlocked_at: '2008-10-21T20:00' }, { ta_id: '2', name: 'B', points: 20, unlocked: true, unlocked_at: '2008-11-30T20:00' }, { ta_id: '3', name: 'C', points: 50, unlocked: false, unlocked_at: null }] }] };
    const r = await fetch(`${a.api}/import/trueachievements`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ta) });
    assert.equal(r.status, 200);
    assert.equal(a.db.prepare('SELECT COUNT(*) n FROM achievements').get().n, 3);
    exp = await (await fetch(`${a.api}/export`)).text();
  } finally { a.stop(); }
  const b = await start();
  try {
    await fetch(`${b.api}/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: exp });
    assert.deepEqual({ ...b.db.prepare('SELECT COUNT(*) n, SUM(unlocked) u FROM achievements').get() }, { n: 3, u: 2 });
    // a second import of the same file adds none again
    await fetch(`${b.api}/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: exp });
    assert.equal(b.db.prepare('SELECT COUNT(*) n FROM achievements').get().n, 3);
  } finally { b.stop(); }
});

test('ENGINE-12: a file with no title column, an open quote, or a newer TrueAchievements file is not taken quietly', async () => {
  const s = await start();
  try {
    const post = (p, body, type = 'text/csv') => fetch(`${s.api}${p}`, { method: 'POST', headers: { 'content-type': type }, body });
    const noTitle = await post('/import', 'hours,minutes\n4,30\n');
    assert.equal(noTitle.status, 400);
    const open = await post('/import', 'title,playtime_hours\n"Broken,4\nCeleste,5\nHades,6\n');
    assert.equal(open.status, 400);
    assert.match(JSON.stringify(await open.json()), /quote/);
    assert.equal(s.db.prepare("SELECT COUNT(*) n FROM games WHERE title LIKE '%Celeste%'").get().n, 0);
    const ta = await post('/import/trueachievements', JSON.stringify({ source: 'trueachievements', version: 99, games: [] }), 'application/json');
    assert.equal(ta.status, 400);
  } finally { s.stop(); }
});

test('SEC-2: files an older version left world-readable are made private; other files are left alone', async (t) => {
  const { tightenModes } = await import('../src/server.js');
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'backups'));
  // Explicitly recreate legacy modes even under a restrictive process umask.
  fs.chmodSync(path.join(dir, 'backups'), 0o755);
  for (const n of ['vestigo.db', 'vestigo.db-wal', 'vestigo.log', 'backups/vestigo-2026-12-11-101700.db', 'notes.txt']) {
    fs.writeFileSync(path.join(dir, n), 'x');
    fs.chmodSync(path.join(dir, n), 0o644);
  }
  tightenModes(dir, 0o600);
  const mode = (n) => fs.statSync(path.join(dir, n)).mode & 0o777;
  for (const n of ['vestigo.db', 'vestigo.db-wal', 'vestigo.log', 'backups/vestigo-2026-12-11-101700.db']) assert.equal(mode(n), 0o600, n);
  assert.equal(mode('backups'), 0o700);
  assert.equal(mode('notes.txt'), 0o644);
});

test('SEC-3: twenty pairings from one address no longer lock a real TV out', async () => {
  const s = await start();
  try {
    for (let i = 0; i < 25; i++) await fetch(`${s.api}/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const r = await fetch(`${s.api}/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Living room' }) });
    assert.equal(r.status, 200);
  } finally { s.stop(); }
});

test('SEC-4: changing the password revokes full-access API tokens, and keeps read-only ones', async () => {
  const s = await start();
  try {
    const h = { 'content-type': 'application/json' };
    const full = await (await fetch(`${s.api}/tokens`, { method: 'POST', headers: h, body: JSON.stringify({ name: 'script', scope: 'full' }) })).json();
    const read = await (await fetch(`${s.api}/tokens`, { method: 'POST', headers: h, body: JSON.stringify({ name: 'tv', scope: 'read' }) })).json();
    assert.ok(full.token && read.token, JSON.stringify(full));
    const first = await fetch(`${s.api}/auth/password`, { method: 'PUT', headers: h, body: JSON.stringify({ password: 'secret-1' }) });
    assert.equal((await first.json()).tokens_revoked, 0, 'the first password keeps the tokens made before it');
    const cookie = first.headers.get('set-cookie').split(';')[0];
    const set = await (await fetch(`${s.api}/auth/password`, { method: 'PUT', headers: { ...h, cookie }, body: JSON.stringify({ current: 'secret-1', password: 'secret-2' }) })).json();
    assert.equal(set.tokens_revoked, 1);
    assert.equal((await fetch(`${s.api}/settings`, { headers: { authorization: `Bearer ${full.token}` } })).status, 401);
    assert.equal((await fetch(`${s.api}/stats/lifetime`, { headers: { authorization: `Bearer ${read.token}` } })).status, 200);
  } finally { s.stop(); }
});

test('SEC-7: a cookie/open write without Origin but marked cross-site is refused', async () => {
  const s = await start();
  try {
    const r = await fetch(`${s.api}/settings`, { method: 'PUT', headers: { 'content-type': 'text/plain', 'sec-fetch-site': 'cross-site' }, body: JSON.stringify({ week_starts_on: 1 }) });
    assert.equal(r.status, 403);
    const ok = await fetch(`${s.api}/settings`, { method: 'PUT', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ week_starts_on: 1 }) });
    assert.equal(ok.status, 200);
  } finally { s.stop(); }
});

test('SEC-6: a webhook that redirects is not followed', async () => {
  const http = await import('node:http');
  const { sendSummary } = await import('../src/services/webhook.js');
  let followed = 0;
  const target = http.createServer((req, res) => { followed++; res.end('ok'); });
  await new Promise((r) => target.listen(0, '127.0.0.1', r));
  const hop = http.createServer((req, res) => { req.resume(); res.writeHead(307, { location: `http://127.0.0.1:${target.address().port}/inside` }); res.end(); });
  await new Promise((r) => hop.listen(0, '127.0.0.1', r));
  try {
    await assert.rejects(sendSummary(`http://127.0.0.1:${hop.address().port}/hook`, {}, 'A week'), /redirect/);
    assert.equal(followed, 0);
  } finally { target.close(); hop.close(); }
});
