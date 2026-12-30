// A game list in Slaanesh, against a stand-in that keeps the rules its server does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { slaanesh } from '../src/reporting/slaanesh.js';
import { appJson } from '../src/services/launchers.js';
import { importRows } from '../src/services/importer.js';

const LISTS = { Playing: ['playing'], 'On Hold': ['playing'], Completed: ['played'], Mastered: ['played'], Discarded: ['played'], 'Re-playing': ['playing', 'played'], Backlog: ['backlog'], Wishlist: ['wishlist'] };
function net(lists = LISTS) {
  const s = { games: new Map(), plays: new Map(), next: 1, writes: 0, platforms: ['PC (Microsoft Windows)', 'PlayStation 5'] };
  const is = (g, list) => lists[g.game_status]?.includes(list);
  const sound = () => { for (const g of s.games.values()) { const mine = [...s.plays.values()].filter((p) => p.igdb_id === g.igdb_id); if (mine.length > 0 !== !!is(g, 'played')) throw new Error(`CONSTRAINT VIOLATION: ${g.name}`); if (mine.some((p) => !g.platforms.includes(p.platform))) throw new Error('platform'); } };
  s.add = (igdb_id, game_status, plays = [], more = {}) => { s.games.set(igdb_id, { igdb_id, name: `Game ${igdb_id}`, platforms: s.platforms, game_status, comment: null, owned_vaults: null, ...more }); for (const p of plays) { const uuid = s.next++; s.plays.set(uuid, { uuid, igdb_id, playthrough_status: null, time_played_minutes: null, rating: null, version: null, comment: null, platform: s.platforms[0], ...p }); } };
  s.of = (id) => { const g = s.games.get(id); return g && [g.game_status, ...[...s.plays.values()].filter((p) => p.igdb_id === id).map((p) => [p.date, p.platform, p.playthrough_status, p.time_played_minutes, p.rating, p.comment])]; };
  s.fetch = async (url, o) => {
    const u = new URL(url); const b = o.body && JSON.parse(o.body); const say = (d, status = 200) => Response.json(d, { status }); const [, , kind, id] = u.pathname.split('/');
    if (o.method === 'GET' && kind === 'statuses') return say({ game: Object.entries(lists).map(([x, categories]) => ({ id: x, label: x, categories, is_positive: x === 'Discarded' ? 0 : null })), playthrough: [{ id: 'finished' }, { id: 'aborted' }, { id: '__null__' }] });
    if (o.method === 'GET' && kind === 'games') return say([...s.games.values()].map((g) => ({ ...g, categories: lists[g.game_status] || [], playthrough_info: [...s.plays.values()].filter((p) => p.igdb_id === g.igdb_id) })));
    s.writes++; const kept = structuredClone([s.games, s.plays]);
    try {
      if (kind === 'games' && o.method === 'POST') {
        if (s.games.has(b.igdb_id)) return say({ error: 'Game already in database' }, 400);
        if (lists[b.status].includes('played')) return say({ error: 'Cannot move to Played category without logging a rite simultaneously.' }, 400);
        if (b.igdb_id === 404) return say({ error: 'Game not found on IGDB' }, 404);
        s.add(b.igdb_id, b.status);
      } else if (kind === 'games') { assert.ok('comment' in b && 'owned_vaults' in b, 'what is not sent back is wiped there'); Object.assign(s.games.get(Number(id)), { game_status: b.status, comment: b.comment, owned_vaults: b.owned_vaults }); }
      else if (o.method === 'DELETE') { const p = s.plays.get(Number(id)); s.plays.delete(p.uuid); if (u.searchParams.get('target_status')) s.games.get(p.igdb_id).game_status = u.searchParams.get('target_status'); }
      else { const old = s.plays.get(Number(id)); const uuid = old?.uuid || s.next++; const { status_id, game_status, ...p } = b; s.plays.set(uuid, { ...old, uuid, ...p, playthrough_status: status_id }); s.games.get(s.plays.get(uuid).igdb_id).game_status = game_status || 'Completed'; }
      sound(); return say({ message: 'ok' }, 201);
    } catch (err) { [s.games, s.plays] = kept; return say({ error: err.message }, 500); }
  };
  return s;
}
function start(s) { const l = library(); const r = new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [slaanesh] }); r.configure('slaanesh', { config: { url: 'http://list.local:8421' }, on: true }); return { ...l, r, set: (id, o) => { for (const [k, v] of Object.entries(o)) l.db.prepare(`UPDATE games SET ${k} = ? WHERE id = ?`).run(v, id); } }; }

test('each status with what Slaanesh allows, moved along, and nothing sent twice', async () => {
  const s = net(); const { add, r, set } = start(s);
  const a = add('Hades', { igdb: 1, status: 'beaten', beaten_on: '2025-04-01', minutes: 600, rating: 9 }); const b = add('Tunic', { igdb: 2, minutes: 60, platform: 'psn' }); add('Later', { igdb: 3, status: 'wishlist', minutes: 0 });
  add('Doom', { igdb: 4, status: 'dropped', platform: 'psn' }); add('No match', {}); add('No status', { igdb: 6, status: 'unset' }); add('Gone', { igdb: 404 });
  await r.send('slaanesh');
  assert.deepEqual(s.of(1), ['Completed', ['2025-04-01', 'PC (Microsoft Windows)', 'finished', 600, 90, 'From Vestigo']]);
  assert.deepEqual([s.of(2), s.of(3), s.of(4), s.games.size], [['Playing'], ['Wishlist'], ['Discarded', ['2025-05-20', 'PlayStation 5', 'aborted', 90, null, 'From Vestigo']], 4]);
  assert.deepEqual([r.status('slaanesh').pending, r.status('slaanesh').unmatched], [0, 1]);
  s.writes = 0; await r.send('slaanesh', { all: true }); assert.equal(s.writes, 1, 'only the game IGDB does not have is asked for again');
  set(a, { status: 'playing' }); set(b, { status: 'completed', completed_on: '2025-06-01', rating: 7 }); await r.send('slaanesh');
  assert.deepEqual([s.of(1), s.of(2)], [['Playing'], ['Mastered', ['2025-06-01', 'PlayStation 5', 'finished', 60, 70, 'From Vestigo']]]);
  set(a, { status: 'dropped' }); set(b, { rating: 8 }); await r.send('slaanesh');
  assert.deepEqual([s.of(1)[0], s.of(1).length, s.of(2)[1][4]], ['Discarded', 2, 80]);
});

test('a playthrough goes under the console or the shop the copy is from', async () => {
  const s = net(); s.platforms = ['PlayStation 5', 'Nintendo Switch', 'PC (Microsoft Windows)']; const { add, r } = start(s);
  add('Hades', { igdb: 1, status: 'beaten', beaten_on: '2025-04-01', platform: 'epic' }); add('Tunic', { igdb: 2, status: 'beaten', beaten_on: '2025-04-01', platform: 'switch' });
  await r.send('slaanesh');
  assert.deepEqual([s.of(1)[1][1], s.of(2)[1][1]], ['PC (Microsoft Windows)', 'Nintendo Switch']);
});

test('what you did there stays: a status, your playthroughs, your comment', async () => {
  const s = net(); const { add, r, set } = start(s); const mine = { date: '2020-01-01', time_played_minutes: 40 };
  s.add(1, 'Mastered', [mine], { comment: 'loved it', owned_vaults: 'GOG' }); s.add(2, 'Wishlist');
  const a = add('Hades', { igdb: 1, status: 'dropped' }); const b = add('Tunic', { igdb: 2, status: 'beaten' }); const c = add('Celeste', { igdb: 3 });
  await r.send('slaanesh');
  assert.deepEqual([s.of(1)[0], s.of(1).length, s.of(2), s.of(3)], ['Mastered', 2, ['Wishlist'], ['Playing']]);
  // a status Vestigo set, with a playthrough you added since: it follows, and the playthrough stays
  s.games.get(3).comment = 'my words'; set(c, { status: 'paused' }); await r.send('slaanesh'); assert.deepEqual([s.of(3), s.games.get(3).comment], [['On Hold'], 'my words']);
  s.games.get(3).game_status = 'Backlog'; s.games.get(3).game_status = 'Wishlist'; set(c, { status: 'beaten' }); set(a, { rating: 5 }); set(b, { rating: 5 }); await r.send('slaanesh');
  assert.deepEqual([s.of(3), s.of(2), s.of(1).length, s.games.get(1).owned_vaults], [['Wishlist'], ['Wishlist'], 2, 'GOG']);
});

test('a game matched again goes as the game it is now, and one that gets a deleted game’s number too', async () => {
  const s = net(); s.add(3, 'Backlog'); const { add, r, db } = start(s); const a = add('A', { igdb: 1 }); const b = add('B', { igdb: 2, status: 'backlog' }); await r.send('slaanesh');
  db.prepare('UPDATE game_meta SET igdb_id = 5 WHERE game_id = ?').run(a); db.prepare('UPDATE game_meta SET igdb_id = 3 WHERE game_id = ?').run(b); await r.send('slaanesh');
  assert.deepEqual([s.of(5), s.of(1), s.of(3), r.status('slaanesh').pending], [['Playing'], ['Playing'], ['Backlog'], 0]);
  db.prepare("UPDATE games SET status = 'playing' WHERE id = ?").run(b); s.games.get(3).game_status = 'Wishlist'; await r.send('slaanesh'); assert.deepEqual(s.of(3), ['Wishlist'], 'set there by hand');
});

test('statuses renamed or removed there: another on the same list, or none', async () => {
  const s = net({ Now: ['playing'], Done: ['played'], Pile: ['backlog'] }); const { add, r } = start(s);
  add('A', { igdb: 1 }); add('B', { igdb: 2, status: 'completed' }); add('C', { igdb: 3, status: 'wishlist' }); add('D', { igdb: 4, status: 'backlog' });
  await r.send('slaanesh'); assert.deepEqual([s.of(1)[0], s.of(2)[0], s.of(3), s.of(4)[0]], ['Now', 'Done', undefined, 'Pile']);
});

test('whatever it answers, every game is there once with its hours once', async () => {
  await damaged(async (spoil, what) => {
    const s = net(); const { add, r, set } = start(s); const a = add('A', { igdb: 1, status: 'beaten', minutes: 120 }); add('B', { igdb: 2 }); add('C', { igdb: 3, status: 'dropped', minutes: 30 });
    r.fetch = spoil(s.fetch); await r.send('slaanesh').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    set(a, { status: 'completed', completed_on: '2025-07-01' }); r.fetch = s.fetch; await r.send('slaanesh').catch(() => r.send('slaanesh'));
    assert.deepEqual([s.of(1).slice(0, 1), s.of(1).length, s.of(1)[1]?.[3], s.of(2), s.of(3)[0], s.of(3)[1]?.[3], r.status('slaanesh').pending], [['Mastered'], 2, 120, ['Playing'], 'Discarded', 30, 0], what);
  });
});

test('what is wrong is said plainly', async () => {
  const s = net(); const { r } = start(s); const config = { url: 'http://list.local:8421/api/' };
  assert.match((await r.test('slaanesh', config)).message, /It has 0 games/);
  r.fetch = async () => new Response('no', { status: 404 }); await assert.rejects(r.test('slaanesh', config), /not found at that address/);
  r.fetch = async () => Response.json({ error: 'IGDB credentials missing' }, { status: 500 }); await assert.rejects(r.test('slaanesh', config), /did not accept that: IGDB credentials missing/);
});

test('its list comes in, without what Vestigo wrote there', () => {
  const out = appJson([{ igdb_id: 1, name: 'Hades', game_status: 'Mastered', categories: ['played'], comment: 'great', platforms: [], playthrough_info: [{ date: '2021-05-01', platform: 'Nintendo Switch', time_played_minutes: 600, rating: 90, comment: 'first' }, { date: '2022-05-01', platform: 'Nintendo Switch', time_played_minutes: 60, rating: 80 }, { date: '2024-01-01', platform: 'PC (Microsoft Windows)', time_played_minutes: 5000, comment: 'From Vestigo' }] },
    { igdb_id: 2, name: 'Soon', game_status: 'x', categories: ['wishlist'], playthrough_info: [] }, null]);
  assert.deepEqual([out.source_app, out.left_out], ['Slaanesh', 1]); const [h, soon] = out.rows;
  assert.deepEqual([h.title, h.platform, h.playtime_minutes, h.status, h.rating, h.completed_on, h.last_played, h.notes], ['Hades', 'switch', 660, 'completed', 9, '2022-05-01', '2022-05-01', 'great\n\nfirst']); assert.equal(soon.status, 'wishlist');
});

test('what Vestigo sent there adds nothing when the list comes in', async () => {
  const s = net(); const { db, add, r } = start(s); add('Game 1', { status: 'beaten', minutes: 600, igdb: 1 }); add('Game 2', { status: 'playing', minutes: 90, igdb: 2 }); add('Game 2', { status: 'backlog', minutes: 30, igdb: 3, platform: 'psn' }); await r.send('slaanesh');
  const has = () => db.prepare('SELECT COUNT(*) n, SUM(playtime_min) m FROM entries').get(); const before = has();
  const { rows } = appJson((await (await s.fetch('http://list.local:8421/api/games', { method: 'GET' })).json()).map((g) => ({ ...g, name: g.igdb_id === 3 ? 'Game 2' : g.name }))); assert.equal(rows.length, 3);
  importRows(db, rows, { settings: {} }); assert.deepEqual(has(), before);
});

test('a finished game with no date at all is dated today where you are, not where the clock is in Greenwich', async () => {
  const own = process.env.TZ;
  // (whatever the time is now, one of these is on another day than Greenwich)
  process.env.TZ = new Date().getUTCHours() < 12 ? 'Etc/GMT+12' : 'Pacific/Kiritimati';
  try {
    const s = net(); const { add, r, db } = start(s); const a = add('Hades', { igdb: 1, status: 'beaten' });
    db.prepare('UPDATE entries SET last_played_at = NULL, last_session_at = NULL WHERE game_id = ?').run(a);
    await r.send('slaanesh');
    const now = new Date(); const here = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    assert.equal(s.of(1)[1][0], here); assert.notEqual(here, now.toISOString().slice(0, 10));
  } finally { if (own === undefined) delete process.env.TZ; else process.env.TZ = own; }
});
