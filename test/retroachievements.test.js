// RetroAchievements as a synced account, against a stand-in for its web API: the list of games is
// cheap, the time played costs a request per game, so only games played since are asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { importRows } from '../src/services/importer.js';
import { lifetime } from '../src/services/stats.js';
import { findDuplicates } from '../src/services/duplicates.js';
import { copyConsoles } from '../src/services/legends/consoles.js';
import { retroachievements as ra, raTitle, raConsole, raTime, parseRaAchievements } from '../src/providers/retroachievements.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const stamp = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');

/** The site: games by id, and every request it was sent. */
function site(games, { user = 'Player', key = 'good', joined = Date.UTC(2020, 0, 1) } = {}) {
  const s = { games, asked: [], fail: null, seen: null };
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  s.fetch = async (url) => {
    const u = new URL(url);
    assert.equal(u.origin + u.pathname.replace(/API_\w+\.php$/, ''), 'https://retroachievements.org/API/');
    const method = /API_(\w+)\.php/.exec(u.pathname)[1];
    s.asked.push(method + (u.searchParams.get('g') > 0 ? `:${u.searchParams.get('g')}` : ''));
    if (u.searchParams.get('y') !== key) return reply({ message: 'Unauthenticated.' }, 401);
    if (s.fail?.(method, u)) return reply({ message: 'busy' }, s.fail(method, u));
    const known = [user, 'ULID1'].includes(u.searchParams.get('u'));
    if (method === 'GetUserProfile') return known ? reply({ User: user, ULID: 'ULID1', UserPic: `/UserPic/${user}.png`, MemberSince: stamp(joined) }) : reply([], 404);
    if (method === 'GetUserSummary') return reply({ User: user, LastGameID: s.seen?.id ?? 0, RichPresenceMsgDate: s.seen ? stamp(s.seen.at) : null, Status: 'Offline' });
    if (method === 'GetUserRecentlyPlayedGames') {
      const o = Number(u.searchParams.get('o')); const c = Number(u.searchParams.get('c'));
      return reply([...s.games].sort((a, b) => b.last - a.last).slice(o, o + c).map((g) => ({
        GameID: g.id, Title: g.title, ConsoleID: 1, ConsoleName: g.console, ImageIcon: '/Images/1.png', ImageBoxArt: '/Images/2.png', LastPlayed: stamp(g.last) })));
    }
    if (method === 'GetGameInfoAndUserProgress') {
      const g = s.games.find((x) => x.id === Number(u.searchParams.get('g')));
      return reply({ ID: g.id, Title: g.title, ConsoleName: g.console, UserTotalPlaytime: g.sec, NumDistinctPlayers: 200, Achievements: Object.fromEntries((g.ach || []).map((a) => [a.ID, a])) });
    }
    return reply({}, 404);
  };
  return s;
}

async function withSite(s, fn) {
  const prev = globalThis.fetch;
  globalThis.fetch = s.fetch;
  try { return await fn(); } finally { globalThis.fetch = prev; }
}

function service(config = { username: 'Player', api_key: 'good' }) {
  const db = openDb(':memory:');
  const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('retroachievements', 'Retro', ?, ?, '{}')").run(Date.now(), JSON.stringify(config)).lastInsertRowid);
  svc.enrich = async () => null; // read apart, below
  return { db, svc, id, entry: (ext) => db.prepare('SELECT * FROM entries WHERE account_id = ? AND ext_id = ?').get(id, String(ext)) };
}

test('names are written as other platforms write them', () => {
  assert.equal(raTitle('Legend of Zelda, The: Ocarina of Time'), 'The Legend of Zelda: Ocarina of Time');
  assert.equal(raTitle('Addams Family, The'), 'The Addams Family');
  assert.equal(raTitle('Super Metroid [Subset - Bonus]'), 'Super Metroid');
  assert.equal(raTitle('~Hack~ Super Mario World: Something'), 'Super Mario World: Something (Hack)');
  assert.equal(raTitle('Warriors, Come Out'), 'Warriors, Come Out');
  assert.equal(raConsole('Xbox'), 'Xbox (original)');
  assert.equal(raTime('2026-05-01 18:20:00'), Date.UTC(2026, 4, 1, 18, 20));
  assert.equal(raTime(null), null);
});

test('a first import is history, in minutes; later only games played since are asked for', async () => {
  const now = Date.now();
  const s = site([
    { id: 1, title: 'Super Metroid', console: 'SNES/Super Famicom', last: now - 30 * DAY, sec: 36_059 },
    { id: 2, title: 'Tetris', console: 'Game Boy', last: now - 40 * DAY, sec: 3600 },
  ]);
  const { db, svc, id, entry } = service();
  await withSite(s, async () => {
    await svc.sync(id);
    assert.equal(entry(1).playtime_min, 600, '36,059 seconds are 600 whole minutes');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sessions WHERE kind = 'play'").get().n, 0, 'nothing is a session of today');
    assert.equal(lifetime(db).total_minutes, 660);
    assert.equal(svc.account(id).state.account_created_at, Date.UTC(2020, 0, 1));

    s.asked.length = 0;
    await svc.sync(id);
    assert.deepEqual(s.asked, ['GetUserRecentlyPlayedGames'], 'nothing played: one request');

    // an hour played since the last sync
    db.prepare('UPDATE entries SET last_synced_at = ? WHERE account_id = ?').run(now - 3 * HOUR, id);
    db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(now - 3 * HOUR, id);
    s.games[0].last = now - 10 * MIN; s.games[0].sec += 3600;
    s.asked.length = 0;
    await svc.sync(id);
    assert.deepEqual(s.asked, ['GetUserRecentlyPlayedGames', 'GetGameInfoAndUserProgress:1']);
    const play = db.prepare("SELECT * FROM sessions WHERE kind = 'play'").all();
    assert.equal(play.length, 1);
    assert.equal(play[0].minutes, 60);
    assert.equal(play[0].ended_at, Math.floor((now - 10 * MIN) / 1000) * 1000, 'it ended when the site last saw it played');
    assert.equal(lifetime(db).total_minutes, 720);

    // the site adds the last minutes a little later, without moving the last played time
    s.games[0].sec += 120;
    await svc.sync(id);
    assert.equal(entry(1).playtime_min, 662);
  });
});

test('games left for a later sync of the first import are history too, each counted once', async () => {
  const now = Date.now();
  const s = site(Array.from({ length: 5 }, (_, i) => ({ id: i + 1, title: `Game Number ${'ABCDE'[i]}`, console: 'Game Boy', last: now - (i + 3) * DAY, sec: 6000 })));
  const { db, svc, id } = service();
  await withSite(s, async () => {
    let limited = true;
    s.fail = (m, u) => (limited && m === 'GetGameInfoAndUserProgress' && Number(u.searchParams.get('g')) > 2 ? 429 : 0);
    await svc.sync(id);
    assert.equal(lifetime(db).total_minutes, 200);
    assert.deepEqual(svc.account(id).state.deferred_titles, ['3', '4', '5']);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM entries WHERE missing_since IS NOT NULL').get().n, 0);
    limited = false;
    svc.quota.clear();
    await svc.sync(id);
    assert.equal(lifetime(db).total_minutes, 500);
    assert.deepEqual(svc.account(id).state.deferred_titles, []);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sessions WHERE kind = 'play'").get().n, 0);
  });
});

test('a game started today whose time is not added up yet waits, then counts as play', async () => {
  const now = Date.now();
  const s = site([{ id: 1, title: 'Tetris', console: 'Game Boy', last: now - 40 * DAY, sec: 3600 }]);
  const { db, svc, id, entry } = service();
  await withSite(s, async () => {
    await svc.sync(id);
    db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(now - 5 * HOUR, id);
    s.games.push({ id: 2, title: 'Kirby', console: 'Game Boy', last: now - HOUR, sec: null });
    await svc.sync(id);
    assert.equal(entry(2), undefined);
    s.games[1].sec = 1800;
    await svc.sync(id);
    assert.equal(entry(2).playtime_min, 30);
    assert.equal(db.prepare("SELECT SUM(minutes) m FROM sessions WHERE kind = 'play'").get().m, 30, 'played today, not history');
  });
});

test('a wrong key and an unknown name are said at their field; a broken list changes nothing', async () => {
  const s = site([{ id: 1, title: 'Tetris', console: 'Game Boy', last: Date.now() - 40 * DAY, sec: 3600 }]);
  await withSite(s, async () => {
    await assert.rejects(service({ username: 'Player', api_key: 'bad' }).svc.sync(1), (e) => e.auth && e.field === 'api_key' && !e.message.includes('bad'));
    await assert.rejects(service({ username: 'Nobody', api_key: 'good' }).svc.sync(1), (e) => e.field === 'username' && /Nobody/.test(e.message));
    const { db, svc, id } = service();
    await svc.sync(id);
    const real = s.fetch;
    globalThis.fetch = async (u) => (/RecentlyPlayed/.test(u) ? new Response('{"oops":1}') : real(u));
    await assert.rejects(svc.sync(id), /incomplete/);
    assert.equal(lifetime(db).total_minutes, 60);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM entries WHERE missing_since IS NOT NULL').get().n, 0);
  });
  assert.deepEqual(ra.cleanConfig({ username: 'https://retroachievements.org/user/Some%20One?x=1', api_key: 'k' }), { username: 'Some One', api_key: 'k' });
});

for (const order of ['file first', 'account first']) {
  test(`an emulator's file and the account count the same play once (${order}), another console's copy apart`, async () => {
    const now = Date.now();
    const s = site([{ id: 1, title: 'Super Metroid', console: 'SNES/Super Famicom', last: now - 30 * DAY, sec: 36_000 }]);
    const { db, svc, id } = service();
    const settings = new Settings(db).all();
    const file = () => importRows(db, [
      { title: 'Super Metroid', platform: 'snes', playtime_minutes: 600 },
      { title: 'Super Metroid', platform: 'wiiu', playtime_minutes: 45 },
    ], { settings });
    await withSite(s, async () => {
      if (order === 'file first') { file(); await svc.sync(id); } else { await svc.sync(id); file(); }
    });
    assert.equal(lifetime(db).total_minutes, 645);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM entries').get().n, 2);
    assert.equal((findDuplicates(db).double_counted || []).length, 0);
  });
}

test('its console is where the game was played', () => {
  assert.deepEqual(copyConsoles('retroachievements', { device: 'SNES' }).keys, ['snes']);
  assert.equal(copyConsoles('retroachievements', { device: 'Arcade' }).place, 'arcade');
  assert.equal(copyConsoles('retroachievements', { device: 'Zorblax 9' }).place, 'retroachievements');
});

test('achievements: the earlier unlock, the share of players, no gamerscore', async () => {
  const at = Date.UTC(2024, 4, 1, 12);
  const list = parseRaAchievements({ NumDistinctPlayers: 200, Achievements: {
    9: { ID: 9, Title: 'Second', DisplayOrder: 2, NumAwarded: 50, Points: 10, BadgeName: '00123' },
    8: { ID: 8, Title: 'First', DisplayOrder: 1, NumAwarded: 150, Points: 5, BadgeName: '00124', DateEarned: stamp(at), DateEarnedHardcore: stamp(at + DAY) },
  } });
  assert.deepEqual(list.map((a) => a.name), ['First', 'Second']);
  assert.equal(list[0].unlocked_at, at);
  assert.equal(list[0].rarity, 75);
  assert.equal(list[0].points, null);
  assert.equal(list[1].icon_locked_url, 'https://media.retroachievements.org/Badge/00123_lock.png');
  assert.deepEqual(parseRaAchievements({ Achievements: [] }), []);

  const s = site([{ id: 1, title: 'Tetris', console: 'Game Boy', last: at, sec: 3600, ach: [{ ID: 8, Title: 'First', DisplayOrder: 1, NumAwarded: 150, BadgeName: '1', DateEarned: stamp(at) }] }]);
  const { db, svc, id, entry } = service();
  await withSite(s, async () => {
    await svc.sync(id);
    await SyncService.prototype.enrich.call(svc, id);
    assert.equal(db.prepare('SELECT unlocked_at t FROM achievements WHERE entry_id = ?').get(entry(1).id).t, at);
    assert.ok(entry(1).enriched_at);
  });
});

test('playing now: while the emulator still reports', async () => {
  const s = site([]);
  const { svc, id } = service();
  await withSite(s, async () => {
    await svc.sync(id);
    const ctx = svc.ctxFor(svc.account(id));
    s.seen = { id: 7, at: Date.now() - MIN };
    assert.deepEqual((await ra.presence(svc.account(id), ctx)).playing, [{ extId: '7', title: null }]);
    s.seen.at -= 10 * MIN;
    assert.deepEqual((await ra.presence(svc.account(id), ctx)).playing, []);
  });
});

test('an answer without its time is asked for again, never saved as 0', async () => {
  const now = Date.now();
  const s = site([{ id: 1, title: 'Tetris', console: 'Game Boy', last: now - 40 * DAY, sec: null }, { id: 2, title: 'Kirby', console: 'Game Boy', last: now - 40 * DAY, sec: 6000 }]);
  const { db, svc, id, entry } = service();
  await withSite(s, async () => {
    for (let i = 0; i < 3; i++) await svc.sync(id);
    assert.equal(entry(1).playtime_min, 0, 'listed after three tries, so it is not lost');
    s.games[0].sec = 3600; s.asked = [];
    await svc.sync(id);
    assert.ok(!s.asked.includes('GetGameInfoAndUserProgress:1'), 'not at every sync');
    const m = JSON.parse(entry(1).meta); m.ra.at -= 2 * DAY;
    db.prepare('UPDATE entries SET meta = ? WHERE id = ?').run(JSON.stringify(m), entry(1).id);
    await svc.sync(id);
    assert.equal(entry(1).playtime_min, 60);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sessions WHERE kind = 'play'").get().n, 0, 'history, not new play');
    // a known total stays through a blank one, and what was played meanwhile still arrives
    s.games[1].last = now - HOUR; s.games[1].sec = '';
    await svc.sync(id);
    assert.equal(entry(2).playtime_min, 100);
    s.games[1].sec = 7200;
    await svc.sync(id);
    assert.equal(entry(2).playtime_min, 120);
  });
});

test('achievements that came with the time played are not asked for again', async () => {
  const now = Date.now();
  const s = site([{ id: 1, title: 'Super Metroid', console: 'SNES/Super Famicom', last: now - 30 * DAY, sec: 36_000, ach: [{ ID: 5, Title: 'First', NumAwarded: 50, DateEarned: stamp(now - 31 * DAY) }] }]);
  const { svc, id, entry, db } = service();
  await withSite(s, async () => {
    await svc.sync(id);
    s.asked.length = 0;
    const ctx = svc.ctxFor(svc.account(id), { counters: { calls: 0, errors: 0, rate_limited: 0, ms: 0, hosts: {} } });
    const { updates } = await ra.enrich(svc.account(id), [entry(1)], ctx);
    assert.deepEqual(s.asked, []);
    assert.equal(updates[0].achievements[0].name, 'First');
    assert.deepEqual(updates[0].anchors, [Math.floor((now - 31 * DAY) / 1000) * 1000]);
    await ra.achievements(svc.account(id), [entry(1)], ctx);
    assert.deepEqual(s.asked, ['GetGameInfoAndUserProgress:1'], 'asked for again, it is read again');
  });
  db.close();
});
