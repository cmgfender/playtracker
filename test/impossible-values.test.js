// Values no one can have played: placeholder dates ("none" written as the year 1, 1899 or 1970),
// numbers past what a number can hold, names that are words to JavaScript, damaged backups.
// Each once stopped a sync, a page or the whole server, or was kept as a fact.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';
import { openDb } from '../src/db.js';
import { cleanupTmp, tmpDir } from './suite/helpers/server-db-harness.js';

const EARLIEST = Date.UTC(1971, 0, 1);
const HUGE = 1e16;
const logged = [];
const log = { debug() {}, info() {}, warn() {}, error: (m) => logged.push(String(m)) };
let srv; let db; let base; let dir;

async function api(method, p, body, headers = {}) {
  const raw = typeof body === 'string';
  const r = await fetch(base + p, { method, headers: { ...(body !== undefined && !raw ? { 'content-type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
  const text = await r.text();
  let out; try { out = JSON.parse(text); } catch { out = text; }
  return { status: r.status, body: out };
}
const ok = async (...args) => { const r = await api(...args); assert.ok(r.status < 300, `${args[0]} ${args[1]} ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`); return r.body; };
const entryOf = (title) => db.prepare('SELECT * FROM entries WHERE title = ? ORDER BY id DESC').get(title);
const plays = (id) => db.prepare("SELECT * FROM sessions WHERE entry_id = ? AND kind = 'play' ORDER BY id").all(id);
const held = (id) => db.prepare('SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ?').get(id).m;

before(async () => {
  dir = tmpDir('pt-hostile-');
  srv = createApp({ dbFile: path.join(dir, 'v.db'), password: '', log, scheduler: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  db = srv.app.db;
});
after(() => { srv.close(); cleanupTmp(); });

for (const [i, none] of ['0001-01-01T00:00:00Z', '1601-01-01T00:00:00Z', '1899-12-30', '1970-01-01', -62135596800].entries()) {
  test(`a placeholder date (${none}) is no date: not last played, and no session over centuries`, async () => {
    await ok('POST', '/api/v1/import', { games: [
      { title: `Last ${i}`, platform: 'xbox', playtime_minutes: 300, last_played: none, first_played: none },
      { title: `Session ${i}`, platform: 'ps5', playtime_minutes: 300, sessions: [{ started_at: none, minutes: 30 }, { started_at: none, ended_at: '2024-05-05T10:00:00Z', minutes: 45 }] },
    ] });
    const last = entryOf(`Last ${i}`);
    assert.equal(last.playtime_min, 300);
    assert.equal(last.last_played_at, null);
    assert.equal(last.first_played_at, null);
    const s = entryOf(`Session ${i}`);
    assert.equal(s.playtime_min, 300, 'the hours count all the same');
    assert.equal(held(s.id), 300);
    assert.deepEqual(plays(s.id).filter((p) => (p.started_at ?? p.window_start) < EARLIEST), []);
    assert.ok(db.prepare('SELECT COUNT(*) n FROM play_days WHERE game_id = ?').get(s.game_id).n < 400);
  });
}

test('a play cannot be typed in at, or moved to, a placeholder date', async () => {
  const g = await ok('POST', '/api/v1/games', { title: 'Typed' });
  for (const started_at of ['0001-01-01T00:00:00Z', '1899-12-30T00:00:00Z', '1970-01-01T00:00:00Z']) {
    const r = await api('POST', '/api/v1/sessions', { game_id: g.id, started_at, ended_at: '2026-01-02T10:00:00Z', minutes: 60 });
    assert.equal(r.status, 400, started_at);
  }
  const made = await ok('POST', '/api/v1/sessions', { game_id: g.id, started_at: '2026-01-02T09:00:00Z', minutes: 60 });
  const id = made.id ?? made.session?.id ?? db.prepare('SELECT MAX(id) id FROM sessions').get().id;
  const moved = await api('PATCH', `/api/v1/sessions/${id}`, { started_at: '0001-01-01T00:00:00Z' });
  assert.equal(moved.status, 400);
  assert.equal(db.prepare('SELECT started_at FROM sessions WHERE id = ?').get(id).started_at, Date.UTC(2026, 0, 2, 9));
});

test('a total typed in with a last played date in the year 9999 keeps the total, not the date', async () => {
  await ok('POST', '/api/v1/import', { games: [{ title: 'Far', platform: 'gog', playtime_minutes: 100 }] });
  const e = entryOf('Far');
  await ok('POST', `/api/v1/entries/${e.id}/playtime`, { playtime_minutes: 160, last_played_at: '9999-12-31T00:00:00Z' });
  const now = entryOf('Far');
  assert.equal(now.playtime_min, 160);
  assert.ok((now.last_played_at ?? 0) <= Date.now() + 60_000);
});

test('imported session lengths: never more than the time between their own start and end, never endless', async () => {
  await ok('POST', '/api/v1/import', { games: [{ title: 'Lengths', platform: 'gog', sessions: [
    { started_at: '2024-03-01T10:00:00Z', ended_at: '2024-03-01T11:00:00Z', minutes: 5000 },
    { started_at: '2024-03-02T10:00:00Z', ended_at: '2024-03-02T11:00:00Z', minutes: 45 },
    { started_at: '2024-03-03T10:00:00Z', minutes: 1e15 },
    { started_at: '2024-03-04T10:00:00Z', minutes: 'Infinity' },
  ] }] });
  const e = entryOf('Lengths');
  for (const s of plays(e.id)) if (s.started_at && s.ended_at) assert.ok(s.minutes * 60_000 <= s.ended_at - s.started_at + 60_000, JSON.stringify(s));
  assert.equal(e.playtime_min, held(e.id));
  assert.ok(e.playtime_min <= 60 + 45, `${e.playtime_min} minutes`);
});

test('an impossible launch count or score loses only itself, not the import and not the pages', async () => {
  await ok('POST', '/api/v1/import', { games: [
    { title: 'Launches', platform: 'steam', playtime_minutes: 60, play_count: 1e300 },
    { title: 'Scores', platform: 'xbox', playtime_minutes: 60, achievements: [
      { id: 'a', name: 'A', unlocked: true, points: HUGE }, { id: 'b', name: 'B', unlocked: true, points: 25 }] },
  ] });
  assert.equal(entryOf('Launches').playtime_min, 60);
  assert.equal(entryOf('Launches').play_count, null);
  const g = entryOf('Scores').game_id;
  for (const p of [`/api/v1/games/${g}`, `/api/v1/games/${g}/achievements`, '/api/v1/achievements', '/api/v1/showcase', '/api/v1/librarian/checkup', '/api/v1/export'])
    assert.ok((await api('GET', p)).status < 500, p);
});

test('a pushed launch count past what a number holds does not refuse the push', async () => {
  const acc = await ok('POST', '/api/v1/accounts', { platform: 'custom', name: 'Pusher', credentials: {} });
  const r = await api('POST', `/api/v1/accounts/${acc.id}/report`, { games: [{ id: '1', title: 'Pushed', playtime_minutes: 30, play_count: 2 ** 53 }] });
  assert.ok(r.status < 300, JSON.stringify(r.body));
  assert.equal(entryOf('Pushed').playtime_min, 30);
});

test('a platform called "constructor" or "__proto__" is only a name', async () => {
  for (const platform of ['constructor', '__proto__', 'toString', 'valueOf'])
    await ok('POST', '/api/v1/import', { games: [{ title: `On ${platform}`, platform, playtime_minutes: 600, last_played: '2024-05-05' }] });
  for (const p of ['/api/v1/legends', '/api/v1/showcase', '/api/v1/trophies', '/api/v1/insights', '/api/v1/duplicates', '/api/v1/games'])
    assert.ok((await api('GET', p)).status < 500, p);
  for (const r of db.prepare("SELECT DISTINCT game_id FROM entries WHERE title LIKE 'On %'").all()) assert.equal((await api('GET', `/api/v1/games/${r.game_id}`)).status, 200);
  assert.equal((await api('POST', '/api/v1/accounts', { platform: 'constructor', name: 'x', credentials: {} })).status, 400);
});

test('a damaged backup is refused in words, and the library it would have replaced still opens', async () => {
  await ok('POST', '/api/v1/backups');
  const folder = srv.app.backups.dir;
  // (unpacked, as it was kept before backups were compressed: the damage is done inside it)
  const packed = fs.readdirSync(folder).filter((f) => f.endsWith('.db.gz')).sort().at(-1);
  const name = packed.replace(/\.gz$/, '');
  fs.writeFileSync(path.join(folder, name), zlib.gunzipSync(fs.readFileSync(path.join(folder, packed))));
  const good = fs.readFileSync(path.join(folder, name));
  const edit = (sql) => () => {
    const d = new DatabaseSync(path.join(folder, name));
    d.exec('PRAGMA foreign_keys = OFF'); d.exec(sql); d.close();
  };
  const damage = {
    'our notes on a copy are not JSON': edit("UPDATE entries SET hist = '{bad', meta = '[1' WHERE id = (SELECT MIN(id) FROM entries)"),
    'a number past what can be read': edit('UPDATE sessions SET minutes = 9007199254740993 WHERE id = (SELECT MIN(id) FROM sessions)'),
    'flipped bytes': () => { const b = Buffer.from(good); for (let i = 9000; i < b.length; i += 701) b[i] ^= 0xff; fs.writeFileSync(path.join(folder, name), b); },
  };
  const titles = db.prepare('SELECT COUNT(*) n FROM games').get().n;
  for (const [what, make] of Object.entries(damage)) {
    fs.writeFileSync(path.join(folder, name), good);
    make();
    const r = await api('POST', `/api/v1/backups/${name}/restore?dry_run=true`, {});
    assert.equal(r.status, 409, `${what}: ${JSON.stringify(r.body).slice(0, 200)}`);
    assert.match(r.body.error, /integrity check|not a|could not|cannot/i, what);
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM games').get().n, titles);
  assert.equal((await api('GET', '/api/v1/games')).status, 200);
  // and the good file is still a good file
  fs.writeFileSync(path.join(folder, name), good);
  assert.equal((await api('POST', `/api/v1/backups/${name}/restore?dry_run=true`, {})).status, 200);
});

test('an upload its sender gives up on is not logged as a server error', async () => {
  logged.length = 0;
  await new Promise((done) => {
    const req = http.request(`${base}/api/v1/import`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': 100_000 } });
    req.on('error', () => {});
    req.on('close', done);
    req.write('{"games":[');
    setTimeout(() => req.destroy(), 100);
  });
  for (let i = 0; i < 20 && !logged.length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(logged, []);
  assert.equal((await api('GET', '/api/v1/health')).status, 200);
});

test('what an earlier version stored is put right once: no total changes', () => {
  const file = path.join(dir, 'old.db');
  let d = openDb(file);
  d.exec(`
    INSERT INTO games(id, title, norm_title, created_at, updated_at) VALUES (1, 'Old', 'old', 1, 1);
    INSERT INTO entries(id, game_id, platform, ext_id, title, first_seen_at, playtime_min, last_played_at, first_played_at, ach_total, hist)
      VALUES (1, 1, 'gog', 'o1', 'Old', 1, 195, -62135596800000, -2209161600000, 10000000000000000, '{"last_played_at":-62135596800000}');
    INSERT INTO sessions(id, entry_id, source, kind, minutes, started_at, ended_at, window_start, window_end, created_at) VALUES
      (1, 1, 'import', 'play', 45, -62135596800000, 1714903200000, -62135596800000, 1714903200000, 1),
      (2, 1, 'import', 'play', 30, -62135596800000, -62135595000000, -62135596800000, -62135595000000, 1),
      (3, 1, 'import', 'play', 120, 1704103200000, 1704110400000, 1704103200000, 1704110400000, 1);
    INSERT INTO accounts(id, platform, name, created_at) VALUES (1, 'nintendo', 'Switch', 1);
    INSERT INTO entries(id, account_id, game_id, platform, ext_id, title, first_seen_at, playtime_min) VALUES (2, 1, 1, 'nintendo', 'n1', 'Old', 1, 151);
    INSERT INTO sessions(id, entry_id, source, kind, minutes, ended_at, window_start, window_end, created_at) VALUES
      (4, 2, 'sync', 'play', 100, 1704110400000, 1704067200000, 1704110400000, 1);
    INSERT INTO achievements(entry_id, ach_id, name, unlocked, points, first_seen_at, updated_at) VALUES (1, 'a', 'A', 1, 10000000000000000, 1, 1);
    DELETE FROM settings WHERE key = 'values_checked';`);
  d.close();
  d = openDb(file);
  const e = d.prepare('SELECT * FROM entries WHERE id = 1').get();
  assert.equal(e.playtime_min, 195);
  assert.equal(e.last_played_at, null);
  assert.equal(e.first_played_at, null);
  assert.equal(e.ach_total, null);
  assert.equal(JSON.parse(e.hist).last_played_at, undefined);
  assert.equal(e.baseline_min, 30, 'a play with no usable time is undated history');
  const synced = d.prepare('SELECT kind, minutes, ended_at FROM sessions WHERE entry_id = 2 ORDER BY id').all().map((r) => ({ ...r }));
  assert.deepEqual(synced, [{ kind: 'play', minutes: 100, ended_at: null }, { kind: 'baseline', minutes: 51, ended_at: null }], 'minutes counted without a session are undated; an end alone is no time');
  const rows = d.prepare('SELECT id, kind, minutes, started_at, ended_at FROM sessions WHERE entry_id = 1 ORDER BY id').all().map((r) => ({ ...r }));
  assert.equal(rows.reduce((a, r) => a + r.minutes, 0), 195);
  assert.deepEqual(rows[0], { id: 1, kind: 'play', minutes: 45, started_at: 1714903200000 - 45 * 60_000, ended_at: 1714903200000 });
  assert.equal(rows.find((r) => r.id === 3).started_at, 1704103200000);
  assert.equal(d.prepare('SELECT points FROM achievements').get().points, null);
  assert.ok(d.prepare("SELECT 1 FROM settings WHERE key = 'values_checked'").get());
  d.close();
});
