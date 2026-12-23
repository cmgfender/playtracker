// Sessions reported to RomM: which go, to which ROM, and that they never come back as new play.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { Reporting } from '../src/services/reporting.js';
import { romm } from '../src/reporting/romm.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const MIN = 60_000; const DAY = 1440 * MIN;
const T0 = Math.floor((Date.now() - 5 * DAY) / 1000) * 1000 + 567; // RomM keeps whole seconds

/** A stand-in for RomM, as its source reads. */
function server(roms) {
  const s = { roms, sessions: [], posts: [], fail: null, searches: 0 };
  s.fetch = async (url, o = {}) => {
    const u = new URL(url); const path = u.pathname.replace('/games/api', '');
    assert.equal(u.host, 'romm.test:8080'); assert.equal(o.headers.Authorization, 'Bearer rmm_x');
    if (s.fail) return new Response('{}', { status: s.fail });
    if (path === '/users/me') return Response.json({ id: 7, username: 'me', created_at: '2024-01-01T00:00:00' });
    if (path === '/roms') { s.searches++; const q = (u.searchParams.get('search_term') || '').toLowerCase(); return Response.json({ items: s.roms.filter((r) => r.name.toLowerCase().includes(q)) }); }
    if (path === '/roms/by-metadata-provider') { const r = s.roms.find((x) => String(x.igdb_id) === u.searchParams.get('igdb_id')); return r ? Response.json(r) : Response.json({}, { status: 404 }); }
    if (/^\/roms\/\d+\/simple$/.test(path)) return Response.json(s.roms.find((r) => r.id === Number(path.split('/')[2])));
    if (path === '/play-sessions' && o.method === 'POST') {
      const { sessions } = JSON.parse(o.body);
      if (!sessions.length) return Response.json({ detail: 'empty' }, { status: 400 });
      assert.ok(sessions.length <= 100); s.posts.push(sessions);
      return Response.json({ results: sessions.map((x, index) => {
        const start = `${x.start_time.slice(0, 19)}Z`;
        if (s.sessions.some((y) => y.rom_id === x.rom_id && y.start_time === start)) return { index, status: 'duplicate' };
        s.sessions.push({ ...x, id: s.sessions.length + 1, start_time: start, end_time: `${x.end_time.slice(0, 19)}Z` });
        return { index, status: 'created', id: s.sessions.length };
      }) }, { status: 201 });
    }
    if (path === '/play-sessions') return Response.json(u.searchParams.get('offset') === '0' ? s.sessions : []);
    return Response.json({}, { status: 404 });
  };
  return s;
}
function library(s) {
  const db = openDb(':memory:'); const settings = new Settings(db);
  const account = (platform, config = {}) => Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES (?, ?, 1, ?, '{}')").run(platform, platform, JSON.stringify(config)).lastInsertRowid);
  const mine = account('manual'); let n = 0;
  const play = (title, { platform = 'manual', igdb = null, meta = {}, device = null, start = T0 + n * 3 * 60 * MIN, minutes = 30, exact = true, hidden = 0 } = {}) => {
    n++;
    const g = Number(db.prepare('INSERT INTO games(title, norm_title, hidden, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(title, title.toLowerCase(), hidden).lastInsertRowid);
    const e = Number(db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, meta, first_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1)').run(mine, g, platform, `x${n}`, title, minutes, JSON.stringify(meta)).lastInsertRowid);
    db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, device, created_at) VALUES (?, 'manual', 'play', ?, ?, ?, ?, ?, ?, 1)").run(e, minutes, start, start + minutes * MIN, exact ? start : null, exact ? start + minutes * MIN : null, device);
    if (igdb) db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, fetched_at) VALUES (?, ?, 'title', 1)").run(g, igdb);
    return { g, e, start };
  };
  const r = new Reporting({ db, settings, targets: [romm], fetch: s.fetch });
  const on = (more = {}) => r.configure('romm', { config: { url: 'romm.test:8080/games/', token: 'rmm_x' }, on: true, ...more });
  return { db, settings, account, play, r, on };
}
const rom = (id, name, platform_slug, igdb_id = null) => ({ id, name, fs_name_no_tags: name, platform_slug, platform_display_name: platform_slug, igdb_id });

test('each session goes to the ROM of its game and console, once', async () => {
  const s = server([rom(1, 'Example Quest', 'gb', 11), rom(2, 'Example Quest', 'snes', 11), rom(3, 'Example Quest', 'snes', 11), rom(4, 'Example Racer', 'n64'), rom(5, 'Two Homes', 'nes'), rom(6, 'Two Homes', 'gba'), rom(7, 'Quest of Examples: The Long Name', 'psx', 77), rom(8, 'Same Name', 'nes', 80)]);
  const { play, r, on } = library(s);
  play('Example Quest', { platform: 'snes', igdb: 11 });
  play('Example Racer');                                   // no console named: RomM has it for one
  play('Two Homes');                                       // for two: nobody knows which
  play('Another Name', { platform: 'ps1', igdb: 77 });     // found by its IGDB id
  play('Same Name', { platform: 'nes', igdb: 81 });        // another game of the same name
  play('Example Racer', { platform: 'steam' });            // the PC game, not the N64 one
  play('Example Quest', { platform: 'snes', igdb: 11, exact: false });
  play('Example Quest', { platform: 'snes', igdb: 11, hidden: 1 });
  play('Example Quest', { platform: 'retroachievements', igdb: 11, meta: { device: 'Game Boy' } });
  assert.equal((await r.test('romm', { url: 'romm.test:8080/games', token: 'rmm_x' })).where, 'romm.test:8080/games');
  assert.equal(s.posts.length, 0, 'a test adds nothing');
  assert.equal(on().pending, 7);
  const last = await r.send('romm');
  assert.deepEqual([last.sent, last.passed], [4, 3]);
  assert.deepEqual(s.sessions.map((x) => x.rom_id), [2, 4, 7, 1]);
  assert.equal(s.sessions[0].duration_ms, 30 * MIN);
  assert.equal(r.status('romm').pending, 0);
  await r.send('romm', { all: true });
  assert.equal(s.posts.length, 1);
});

test('what was sent is not read back as new play, also after disconnecting', async () => {
  const s = server([rom(1, 'Example Quest', 'snes', 11)]);
  const { db, settings, account, play, r, on } = library(s);
  play('Example Quest', { platform: 'snes', igdb: 11, minutes: 40 });
  on(); await r.send('romm'); r.remove('romm');
  const own = Math.floor((Date.now() - DAY) / 1000) * 1000;
  s.sessions.push({ id: 9, rom_id: 1, start_time: new Date(own).toISOString(), end_time: new Date(own + 20 * MIN).toISOString(), duration_ms: 20 * MIN });
  const id = account('romm', { url: 'romm.test:8080/games', token: 'rmm_x' });
  const prev = globalThis.fetch; globalThis.fetch = s.fetch;
  try { await new SyncService({ db, settings, log: quiet }).sync(id); } finally { globalThis.fetch = prev; }
  assert.equal(db.prepare('SELECT playtime_min m FROM entries WHERE account_id = ?').get(id).m, 20, 'only what RomM saw itself');
  assert.equal(on().pending, 0, 'connected again: neither its own session nor the one sent goes');
});

test('a sync from RomM between a lost answer and the next try counts nothing twice', async () => {
  const s = server([rom(1, 'Example Quest', 'snes', 11)]);
  const { db, settings, account, play, r, on } = library(s);
  play('Example Quest', { platform: 'snes', igdb: 11, minutes: 40 }); on();
  const answer = s.fetch;
  r.fetch = async (url, o = {}) => { const a = await answer(url, o); if (o.method === 'POST' && JSON.parse(o.body).sessions.length) throw new TypeError('socket hang up'); return a; };
  await assert.rejects(r.send('romm'));
  assert.equal(s.sessions.length, 1, 'it did arrive');
  const id = account('romm', { url: 'romm.test:8080/games', token: 'rmm_x' });
  const prev = globalThis.fetch; globalThis.fetch = s.fetch;
  try { await new SyncService({ db, settings, log: quiet }).sync(id); } finally { globalThis.fetch = prev; }
  assert.equal(db.prepare('SELECT SUM(playtime_min) m FROM entries').get().m, 40);
  assert.equal(r.status('romm').pending, 1, 'still tried again');
});

test('a lost answer, a refusal and a start from now', async () => {
  const s = server([rom(1, 'Example Quest', 'snes', 11)]);
  const { play, r, on } = library(s);
  play('Example Quest', { platform: 'snes', igdb: 11 });
  on(); s.fail = 403;
  await assert.rejects(r.send('romm'), /doesn’t allow/);
  s.fail = null; assert.equal(r.status('romm').pending, 1);
  // it arrived before, but the answer was lost: RomM calls it a duplicate, and it is settled
  s.sessions.push({ id: 1, rom_id: 1, start_time: `${new Date(T0).toISOString().slice(0, 19)}Z` });
  assert.equal((await r.send('romm')).sent, 1); assert.equal(s.sessions.length, 1);
  const two = library(s); two.play('Example Quest', { platform: 'snes', igdb: 11, start: T0 + DAY });
  assert.equal(two.on({ start: 'now' }).pending, 0);
  two.play('Example Quest', { platform: 'snes', igdb: 11, start: T0 + 2 * DAY });
  await two.r.tick(); assert.equal(s.sessions.length, 2);
});

test('RomM is offered on a server, not in the iPhone app', () => {
  const db = openDb(':memory:'); const settings = new Settings(db);
  const offered = (runtime) => new Reporting({ db, settings, runtime }).list().map((t) => t.id);
  assert.ok(offered('server').includes('romm'));
  assert.ok(!offered('ios').includes('romm'));
  assert.ok(offered('ios').includes('ryot'));
});
