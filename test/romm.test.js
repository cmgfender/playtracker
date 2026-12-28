// RomM as a synced account, against a stand-in for a server: it keeps each play session, so every one
// is written once at its real times and the total is their sum.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { importRows } from '../src/services/importer.js';
import { lifetime } from '../src/services/stats.js';
import { copyConsoles } from '../src/services/legends/consoles.js';
import { romm, rommTime, rommConsole } from '../src/providers/romm.js';
import { exactSession } from '../src/services/sync/exact.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const iso = (t) => new Date(t).toISOString();

function server({ token = 'rmm_good', born = Date.UTC(2024, 0, 1) } = {}) {
  const s = { asked: [], sessions: [], activity: [], roms: new Map(), born, fail: null, base: 'http://romm.test:8080/romm' };
  const reply = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  let id = 0;
  s.play = (rom, start, minutes, extra = {}) => { const x = { id: ++id, user_id: 7, device_id: null, rom_id: rom, start_time: iso(start), end_time: iso(start + minutes * MIN), duration_ms: minutes * MIN, ...extra }; s.sessions.push(x); return x; };
  s.reset = () => { s.sessions = []; id = 0; };
  s.fetch = async (url, opts) => {
    assert.ok(String(url).startsWith(`${s.base}/api/`), `asked ${url}`);
    assert.equal(opts.redirect, 'manual');
    const u = new URL(url); const path = u.pathname.slice('/romm/api'.length);
    s.asked.push(path);
    const f = s.fail?.(path); if (f?.page) return new Response(f.page, { status: f.status, headers: { 'content-type': 'text/html' } });
    if (f) return reply({ detail: 'no' }, f, f === 301 ? { location: 'https://elsewhere.test/' } : {});
    if (opts.headers.Authorization !== `Bearer ${token}`) return reply({ detail: 'Not authenticated' }, 401);
    if (path === '/users/me') return reply({ id: 7, username: 'player', created_at: s.born ? iso(s.born) : 'soon' });
    if (path === '/play-sessions') {
      const o = Number(u.searchParams.get('offset')); const l = Number(u.searchParams.get('limit'));
      return reply([...s.sessions].sort((a, b) => Date.parse(b.start_time) - Date.parse(a.start_time)).slice(o, o + l));
    }
    if (path === '/activity') return reply(s.activity);
    const m = /^\/roms\/(\d+)\/simple$/.exec(path);
    const r = m && s.roms.get(Number(m[1]));
    return r ? reply({ id: Number(m[1]), url_cover: '//images.example/c.jpg', ...r }) : reply({ detail: 'not found' }, 404);
  };
  s.roms.set(12, { name: 'Super Metroid', platform_slug: 'snes', platform_display_name: 'Super Nintendo Entertainment System' });
  s.roms.set(13, { name: null, fs_name_no_tags: 'Homebrew Thing', platform_slug: 'gba', platform_display_name: 'Game Boy Advance' });
  return s;
}

async function withServer(s, fn) {
  const prev = globalThis.fetch;
  globalThis.fetch = s.fetch;
  try { return await fn(); } finally { globalThis.fetch = prev; }
}

function service({ linked = Date.now() - 2 * DAY } = {}) {
  const db = openDb(':memory:');
  const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('romm', 'RomM', ?, ?, '{}')")
    .run(linked, JSON.stringify({ url: 'romm.test:8080/romm/', token: 'rmm_good' })).lastInsertRowid);
  return { db, svc, id,
    entry: (ext) => db.prepare('SELECT * FROM entries WHERE account_id = ? AND ext_id = ?').get(id, String(ext)),
    plays: () => db.prepare("SELECT * FROM sessions WHERE kind = 'play' ORDER BY started_at").all() };
}
/** A copy's total is always its sessions plus its undated history. */
const adds = (db) => { for (const e of db.prepare('SELECT * FROM entries').all()) assert.equal(e.playtime_min, e.baseline_min + db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ? AND kind = 'play'").get(e.id).m, e.title); };

test('times, consoles and sessions are read as they are', () => {
  assert.equal(rommTime('2026-05-01T18:20:00+02:00'), Date.UTC(2026, 4, 1, 16, 20));
  assert.equal(rommTime('2026-05-01T18:20:00'), Date.UTC(2026, 4, 1, 18, 20), 'no zone is UTC');
  assert.equal(rommTime('soon'), null);
  assert.equal(rommConsole('snes', 'x'), 'SNES');
  assert.equal(rommConsole('ngc', 'x'), 'GameCube');
  assert.equal(rommConsole('psx', 'x'), 'PlayStation');
  assert.equal(rommConsole('xbox', 'x'), 'Xbox (original)');
  assert.equal(rommConsole('neogeoaes', 'Neo Geo AES'), 'Neo Geo');
  const now = Date.UTC(2026, 5, 1);
  assert.equal(exactSession({ id: 1, start: now - 90 * MIN, end: now, ms: 60 * MIN }, now).minutes, 60, 'paused time is not play');
  assert.equal(exactSession({ id: 1, start: now - 10 * MIN, end: now, ms: 900 * MIN }, now).minutes, 10, 'never longer than it lasted');
  assert.equal(exactSession({ id: 1, start: now, end: now - MIN }, now), null);
  assert.equal(exactSession({ id: 1, start: now + DAY, end: now + DAY + HOUR }, now), null);
});

test('every session is written once, at its real times', async () => {
  const s = server(); const now = Date.now();
  s.play(12, now - 400 * DAY, 90); s.play(12, now - 30 * DAY, 45); s.play(13, now - 20 * DAY, 30);
  s.play(12, now - 10 * DAY, 0); // opened and closed
  const { db, svc, id, entry, plays } = service();
  await withServer(s, async () => {
    await svc.sync(id);
    assert.equal(entry(12).playtime_min, 135);
    assert.equal(entry(12).baseline_min, 0);
    assert.equal(entry(13).title, 'Homebrew Thing');
    assert.equal(entry(12).cover_url, 'https://images.example/c.jpg');
    assert.deepEqual(plays().map((p) => [p.started_at, p.minutes, p.confidence, p.device]), [[now - 400 * DAY, 90, 'exact', 'SNES'], [now - 30 * DAY, 45, 'exact', 'SNES'], [now - 20 * DAY, 30, 'exact', 'Game Boy Advance']]);
    assert.equal(entry(12).last_played_at, now - 30 * DAY + 45 * MIN);

    s.asked.length = 0;
    await svc.sync(id);
    assert.deepEqual(s.asked, ['/users/me', '/play-sessions'], 'nothing played: two requests');
    assert.equal(plays().length, 3);

    // a new one, and one an offline device uploads late
    s.play(12, now - 2 * HOUR, 60); s.play(12, now - 100 * DAY, 20);
    await svc.sync(id);
    assert.equal(entry(12).playtime_min, 215);
    assert.equal(plays().length, 5);
    assert.equal(lifetime(db).total_minutes, 245);
    adds(db);
    // what you delete here stays deleted
    db.prepare('DELETE FROM sessions WHERE id = ?').run(plays()[0].id);
    await svc.sync(id);
    assert.equal(plays().length, 4);
  });
});

test('a file for the same console joins the copy instead of doubling it', async () => {
  for (const [file, want] of [[600, 600], [60, 135], [135, 135]]) {
    const s = server(); const now = Date.now();
    s.play(12, now - 50 * DAY, 90); s.play(12, now - 30 * DAY, 45);
    const { db, svc, id, entry } = service();
    importRows(db, [{ title: 'Super Metroid', platform: 'SNES', playtime_minutes: file }, { title: 'Super Metroid', platform: 'Wii', playtime_minutes: 50 }], {});
    await withServer(s, async () => {
      await svc.sync(id);
      assert.equal(entry(12).playtime_min, want, `file ${file}`);
      assert.equal(db.prepare('SELECT COUNT(*) n FROM entries').get().n, 2, 'the Wii copy is another one');
      adds(db);
      s.play(12, now - HOUR, 30);
      await svc.sync(id);
      // (while the two counts disagree the most either says stands, as on every platform)
      assert.equal(entry(12).playtime_min, Math.max(want === 600 ? 600 : 0, 165), `file ${file}, played since`);
      adds(db);
    });
  }
});

test('a server set up again, or a file added again, never repeats or mixes up games', async () => {
  const s = server(); const now = Date.now();
  const a = s.play(12, now - 50 * DAY, 90);
  const { db, svc, id, entry, plays } = service();
  await withServer(s, async () => {
    await svc.sync(id);
    // the file was removed and added again: RomM forgets the game of the old session, a device sends it again
    a.rom_id = null; s.roms.set(20, s.roms.get(12)); s.play(20, now - 50 * DAY, 90); s.play(20, now - DAY, 15);
    await svc.sync(id);
    assert.equal(lifetime(db).total_minutes, 105);
    assert.equal(entry(12).game_id, entry(20).game_id);
    // a new server: ids start over, and rom 12 is another game
    s.reset(); s.born = Date.UTC(2026, 0, 1); s.roms.set(12, { name: 'Tetris', platform_slug: 'gb', platform_display_name: 'Game Boy' });
    s.play(12, now - 5 * HOUR, 25);
    await svc.sync(id);
    assert.equal(entry(12).title, 'Super Metroid');
    assert.equal(entry('1-12').title, 'Tetris');
    assert.equal(entry('1-12').playtime_min, 25);
    assert.equal(plays().length, 3);
    adds(db);
  });
});

test('a game that cannot be read waits, with its sessions, for the next sync', async () => {
  const s = server(); const now = Date.now();
  s.play(12, now - 5 * DAY, 90); s.play(13, now - 4 * DAY, 30); s.play(99, now - 4 * DAY, 30);
  const { svc, id, entry } = service();
  await withServer(s, async () => {
    s.fail = (p) => (p === '/roms/12/simple' ? 400 : 0);
    await svc.sync(id);
    assert.equal(entry(12), undefined);
    assert.equal(entry(13).playtime_min, 30);
    assert.deepEqual(svc.account(id).state.deferred_titles, ['12'], 'a game hidden from you is not waited for');
    s.fail = null;
    await svc.sync(id);
    assert.equal(entry(12).playtime_min, 90);
    assert.deepEqual(svc.account(id).state.deferred_titles, []);
  });
});

test('live play is yours alone, and its session is counted once', async () => {
  const s = server(); const now = Date.now();
  s.play(12, now - 5 * DAY, 90);
  const { db, svc, id, entry, plays } = service();
  await withServer(s, async () => {
    await svc.sync(id);
    const ctx = svc.ctxFor(svc.account(id), {});
    s.activity = [{ user_id: 8, rom_id: 13, rom_name: 'Other', platform_slug: 'gba' }, { user_id: 7, rom_id: 12, rom_name: 'Super Metroid', platform_slug: 'snes' }];
    assert.deepEqual((await romm.presence(svc.account(id), ctx)).playing, [{ extId: '12', title: 'Super Metroid', device: 'SNES' }]);
    db.prepare('INSERT INTO presence(account_id, ext_id, title, started_at, last_seen_at, ended_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, '12', 'Super Metroid', now - 62 * MIN, now - 2 * MIN, now - 2 * MIN);
    s.play(12, now - 63 * MIN, 62);
    await svc.sync(id);
    assert.equal(plays().length, 2);
    assert.equal(entry(12).playtime_min, 152);
    assert.equal(db.prepare('SELECT session_id FROM presence').get().session_id, plays()[1].id);
  });
});

test('what is wrong is said plainly', async () => {
  assert.equal(romm.checkConfig({ url: 'romm.local:8080' }), null);
  assert.equal(romm.checkConfig({ url: 'http://' }).field, 'url');
  assert.equal(romm.checkConfig({ url: 'http://me:pw@romm.local' }).field, 'url');
  const s = server();
  const read = (token = 'rmm_good') => romm.fetchLibrary({ config: { url: s.base, token }, state: {} }, { http: async (u, o, h) => (await import('../src/providers/http.js')).httpJson(u, o, { ...h, retries: 0 }), getEntry: () => null });
  await withServer(s, async () => {
    await assert.rejects(read('rmm_bad'), (e) => e.auth && e.field === 'token' && /turned down/.test(e.message));
    s.fail = (p) => (p === '/play-sessions' ? 403 : 0);
    await assert.rejects(read(), (e) => e.auth && /devices\.read/.test(e.message));
    // a page from something in front of RomM (a proxy's or network's block) says nothing of the token
    s.fail = (p) => (p === '/play-sessions' ? { status: 403, page: '<html><title>Access denied | Cloudflare</title></html>' } : 0);
    await assert.rejects(read(), (e) => !e.auth && e.blocked && !/token/i.test(e.message));
    s.fail = (p) => (p === '/play-sessions' ? 404 : 0);
    await assert.rejects(read(), /Update RomM/);
    s.fail = () => 301;
    await assert.rejects(read(), (e) => e.field === 'url' && /another address/.test(e.message));
  });
});

test('a copy counts as play on the console it names', () => {
  assert.deepEqual(copyConsoles('romm', { device: 'SNES' }).keys, ['snes']);
});

test('an answer without a readable date never copies every game again', async () => {
  const s = server(); const now = Date.now(); const w = service();
  s.play(12, now - 30 * HOUR, 60);
  await withServer(s, async () => {
    await w.svc.sync(w.id);
    const born = s.born; const before = lifetime(w.db).total_minutes;
    for (const b of [null, born, null, born]) { s.born = b; await w.svc.sync(w.id); }
    assert.equal(lifetime(w.db).total_minutes, before);
    assert.equal(w.db.prepare('SELECT COUNT(*) n FROM entries').get().n, 1);
    // set up again while its date could not be read, then readable: a new server after all
    s.born = null; await w.svc.sync(w.id);
    s.born = Date.UTC(2026, 0, 1); await w.svc.sync(w.id);
    assert.equal(w.db.prepare('SELECT COUNT(*) n FROM entries').get().n, 2);
  });
});

test('a session another copy here already has (sent to RomM from Vestigo) is not counted again', async () => {
  const s = server(); const now = Date.now(); const { db, svc, id, entry } = service();
  const manual = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('manual', 'Mine', 1, '{}', '{}')").run().lastInsertRowid);
  const game = Number(db.prepare("INSERT INTO games(title, norm_title, status, created_at, updated_at) VALUES ('Super Metroid', 'super metroid', 'playing', 1, 1)").run().lastInsertRowid);
  const start = now - 5 * HOUR + 123;
  const mine = Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, ?, 'manual', 'm', 'Super Metroid', 60, 1)").run(manual, game).lastInsertRowid);
  db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, created_at) VALUES (?, 'manual', 'play', 60, ?, ?, ?, ?, 1)").run(mine, start, start + HOUR, start, start + HOUR);
  s.play(12, start - 123, 60); s.play(12, now - 2 * HOUR, 30); // (RomM keeps whole seconds)
  await withServer(s, async () => {
    for (let i = 0; i < 2; i++) { await svc.sync(id); assert.equal(entry(12).playtime_min, 30); assert.equal(lifetime(db).total_minutes, 90); }
    adds(db);
  });
});

test('a web address that is not RomM is told apart from a RomM that is down', async () => {
  const s = server(); const { svc, id } = service();
  s.fail = (p) => (p === '/users/me' ? 404 : 0);
  await withServer(s, async () => {
    await assert.rejects(() => svc.sync(id), (err) => /answered, but not as RomM does\. Check the address\./.test(err.message));
  });
});
