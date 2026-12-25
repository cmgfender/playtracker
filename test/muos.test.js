// A muOS handheld as a synced account: its tracker file, with sessions, totals alone, and the change between them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { httpJson } from '../src/providers/http.js';
import { muos, muosConsole } from '../src/providers/muos.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const NOW = Date.UTC(2026, 10, 20, 12);

/** The dashboard, with a tracker shaped as a device on Andromeda wrote it. */
function handheld() {
  const s = { games: [], off: false, status: 200, body: null };
  s.game = (key, name, system, more = {}) => { const g = { version: 1, key, path: `/mnt/mmc/ROMS/${key}`, name, system, launches: 1, total_time: 0, first_played: 0, last_played: 0, last_session: 0, sessions: [], ...more }; s.games.push(g); return g; };
  s.play = (g, start, minutes) => { g.sessions.push({ start: start / 1000, length: minutes * 60, core: 'x_libretro.so', runtime: 'retroarch', mode: 'handheld', ended: 'normal', exit: 0 }); g.total_time += minutes * 60; g.last_played = start / 1000; g.last_session = minutes * 60; };
  s.fetch = async (url) => {
    if (s.off) throw new TypeError('fetch failed');
    assert.equal(url, 'http://192.168.1.40/state/tracker.json');
    return new Response(s.body ?? JSON.stringify(s.games), { status: s.status });
  };
  return s;
}
async function on(s, fn) { const prev = globalThis.fetch; globalThis.fetch = s.fetch; try { return await fn(); } finally { globalThis.fetch = prev; } }
function service() {
  const db = openDb(':memory:'); const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('muos', 'RG40XX', ?, ?, '{}')").run(Date.now() - 2 * DAY, JSON.stringify({ url: '192.168.1.40/' })).lastInsertRowid);
  return { db, svc, id, entry: (t) => db.prepare('SELECT * FROM entries WHERE account_id = ? AND title = ?').get(id, t), plays: () => db.prepare("SELECT started_at s, minutes m, confidence c, device d FROM sessions WHERE kind = 'play' ORDER BY started_at").all().map((r) => ({ ...r })) };
}

test('sessions come in once, and older time beside them as history', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = handheld(); const { svc, id, entry, plays } = service();
  const g = s.game('fc/kirby.nes', "Kirby's Adventure (USA) (Rev 1)", 'Nintendo NES - Famicom', { total_time: 100 * 60 });
  s.play(g, NOW - 5 * DAY, 40); s.play(g, NOW - 3 * HOUR, 25); s.play(g, NOW - 2 * HOUR, 0.4);
  await on(s, async () => {
    await svc.sync(id);
    assert.equal(entry("Kirby's Adventure").playtime_min, 165); assert.equal(entry("Kirby's Adventure").baseline_min, 100);
    assert.deepEqual(plays(), [{ s: NOW - 5 * DAY, m: 40, c: 'exact', d: 'NES' }, { s: NOW - 3 * HOUR, m: 25, c: 'exact', d: 'NES' }]);
    s.play(g, NOW + HOUR, 30); t.mock.timers.tick(3 * HOUR); await svc.sync(id); await svc.sync(id);
    assert.equal(entry("Kirby's Adventure").playtime_min, 195); assert.equal(plays().length, 3);
    // a list muOS shortened is not play lost or found
    g.sessions = g.sessions.slice(-1); await svc.sync(id); assert.equal(entry("Kirby's Adventure").playtime_min, 195); assert.equal(plays().length, 3);
  });
});

test('a game with a total alone is compared between syncs, until it gets sessions', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = handheld(); const { svc, id, entry, plays } = service();
  const g = s.game('psp/patapon.iso', 'Patapon', '', { total_time: 90 * 60, last_played: (NOW - DAY) / 1000, last_session: 600 });
  await on(s, async () => {
    await svc.sync(id); assert.equal(entry('Patapon').playtime_min, 90); assert.equal(entry('Patapon').last_played_at, NOW - DAY + 10 * MIN); assert.equal(plays().length, 0);
    t.mock.timers.tick(5 * HOUR); g.total_time += 30 * 60; g.last_played = (Date.now() - HOUR) / 1000; g.last_session = 1800; await svc.sync(id);
    assert.equal(entry('Patapon').playtime_min, 120); assert.equal(plays().length, 1);
    // (updated since: the play it lists again is in the total already, the rest is new)
    const before = Date.now() - HOUR; s.play(g, before, 30); g.total_time -= 1800;
    t.mock.timers.tick(5 * HOUR); s.play(g, Date.now() - HOUR, 20); await svc.sync(id); await svc.sync(id);
    assert.equal(entry('Patapon').playtime_min, 140); assert.equal(plays().length, 2);
  });
});

test('off, too old, locked, or something else at that address', async () => {
  const s = handheld(); const g = s.game('gba/fusion.gba', 'Metroid Fusion', 'Nintendo Game Boy Advance'); s.play(g, Date.now() - DAY, 30); const { svc, id, entry } = service();
  const said = () => muos.fetchLibrary({ config: { url: 'http://192.168.1.40/state/tracker.json' }, state: {} }, { http: (u, o, h) => httpJson(u, o, { ...h, retries: 0 }), getEntry: () => null }).then((r) => r.items.length, (e) => e.message);
  await on(s, async () => {
    await svc.sync(id); s.off = true; await svc.sync(id); assert.notEqual(svc.account(id).last_status, 'error'); assert.equal(entry('Metroid Fusion').playtime_min, 30);
    s.off = false; assert.equal(await said(), 1);
    for (const [status, body, want] of [[404, 'no', /not as the Web Dashboard/], [302, '', /not as the Web Dashboard/], [200, '<html>', /not as the Web Dashboard/], [200, '{}', /not as the Web Dashboard/], [401, '', /password/]]) { s.status = status; s.body = body; assert.match(await said(), want); }
    s.status = 200; s.body = JSON.stringify([null, {}, { key: 'a', name: '(USA)', total_time: 'x' }, { key: 'b', name: 'B', total_time: -5, sessions: [{ start: 'x' }, null, { start: 5, length: 60 }] }]); assert.equal(await said(), 0);
  });
});

test('the console comes from the system, or from the folder', () => {
  for (const [system, path, want] of [['Nintendo NES - Famicom', '', 'NES'], ['Nintendo SNES - SFC', '', 'SNES'], ['Sega Mega Drive - Genesis', '', 'Genesis / Mega Drive'], ['Sony PlayStation', '', 'PlayStation'], ['Sony PlayStation Portable', '', 'PSP'], ['Nintendo Game Boy Color', '', 'Game Boy Color'], ['Arcade', '', 'Arcade'], ['', '/mnt/union/ROMS/FC/a.nes', 'NES'], ['', '/mnt/mmc/ROMS/PS/a.chd', 'PlayStation'], ['', '/mnt/mmc/ROMS/PSP/A Game.iso', 'PSP'], ['', '/mnt/mmc/ROMS/Odd/a.bin', 'Odd'], ['', '', null]]) assert.equal(muosConsole(system, path), want, system || path);
});
