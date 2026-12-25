// Bugs found by the third server bug scan (Dec 2026), each proved first and kept fixed here:
// Undo that kept the minutes it took back, Undo that removed rows which had taken an old id, Undo
// that left a game with no copy, an export whose playthrough could not come back, dates read from
// a year or a stray number, a platform total that dropped for good, and settings / pushed ids
// that could not mean anything.
process.env.TZ = process.env.TZ || 'America/New_York';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, totalsMismatch, rollupMismatch, DAY, HOUR, MIN } from './suite/helpers/sessions-stats-harness.js';
import { toTime } from '../src/util.js';

const q = (h, sql, ...a) => h.db.prepare(sql).all(...a);
const lastChange = (h) => q(h, 'SELECT MAX(id) m FROM changes')[0].m;
const adds = (h) => { assert.deepEqual(totalsMismatch(h.db), [], 'every copy adds up'); assert.deepEqual(rollupMismatch(h.db), { bad: [], orphans: 0, stale: 0, pending: 0 }); };
const noEmptyGame = (h) => assert.equal(q(h, 'SELECT COUNT(*) n FROM games g WHERE NOT EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id)')[0].n, 0, 'no game without a copy');

describe('Undo takes back only what its fix did', () => {
  let h;
  before(async () => { guardNetwork(); clock.install(local(2025, 1, 6, 12)); h = await startApp(); });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('undoing the first of two logged sessions takes its minutes out of the total', async () => {
    const g = (await h.post('/games', { title: 'Stardew Valley', merge: false })).id;
    await h.post('/sessions', { game_id: g, minutes: 171, started_at: clock.now - 30 * HOUR });
    const first = lastChange(h);
    await h.post('/sessions', { game_id: g, minutes: 192, started_at: clock.now - 6 * HOUR });
    await h.post(`/changes/${first}/undo`, {});
    assert.deepEqual(q(h, 'SELECT minutes FROM sessions WHERE entry_id IN (SELECT id FROM entries WHERE game_id = ?)', g).map((r) => r.minutes), [192]);
    assert.equal((await h.get(`/games/${g}`)).summary.total_minutes, 192, 'the game is the session left, not 363');
    adds(h);
  });

  test('a removed session whose id another session took comes back beside it, with its minutes', async () => {
    const g = (await h.post('/games', { title: 'DARK SOULS III', merge: false })).id;
    await h.post('/sessions', { game_id: g, minutes: 81, started_at: clock.now - 20 * HOUR });
    const sid = q(h, 'SELECT MAX(id) m FROM sessions')[0].m;
    await h.del(`/sessions/${sid}`);
    const deleted = lastChange(h);
    // a new session of another game takes the freed id
    clock.advance(MIN);
    const other = (await h.post('/games', { title: 'Celeste', merge: false })).id;
    await h.post('/sessions', { game_id: other, minutes: 45, started_at: clock.now - 3 * HOUR });
    assert.equal(q(h, 'SELECT MAX(id) m FROM sessions')[0].m, sid, '(the id was reused)');
    await h.post(`/changes/${deleted}/undo`, {});
    assert.deepEqual(q(h, 'SELECT entry_id, minutes FROM sessions WHERE id = ?', sid).map((r) => r.minutes), [45], 'Celeste keeps its session');
    const mine = () => q(h, 'SELECT minutes FROM sessions WHERE entry_id IN (SELECT id FROM entries WHERE game_id = ?)', g).map((r) => r.minutes);
    assert.deepEqual(mine(), [81], 'and the session deleted by mistake is back');
    assert.equal((await h.get(`/games/${g}`)).summary.total_minutes, 81);
    adds(h);
    // the undo can itself be undone, and undone again
    await h.post(`/changes/${lastChange(h)}/undo`, {});
    assert.deepEqual(mine(), []);
    adds(h);
    await h.post(`/changes/${lastChange(h)}/undo`, {});
    assert.deepEqual(mine(), [81]);
    assert.deepEqual(q(h, 'SELECT minutes FROM sessions WHERE id = ?', sid).map((r) => r.minutes), [45]);
    adds(h);
  });
});

describe('Undo of a tracked session split into days', () => {
  let h;
  before(async () => { guardNetwork(); clock.install(local(2025, 1, 6, 12)); h = await startApp(); });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('undone and done again after dated history took its id, the session is still tracked play', async () => {
    const acc = await h.post('/accounts', { platform: 'custom', name: 'a', config: {} });
    const report = (minutes) => h.post(`/accounts/${acc.id}/report`, { games: [{ id: 'a', title: 'Hades', playtime_minutes: minutes, last_played_at: clock.now - HOUR }] });
    await report(267);
    clock.advance(6 * DAY);
    await report(591);
    const item = (await h.get('/which-days?all=1')).items[0];
    await h.post('/which-days', { key: item.key, days: { [item.days.at(-2).day]: 324 } });
    const sid = q(h, "SELECT id FROM sessions WHERE source = 'sync'")[0].id;
    const copy = () => q(h, "SELECT playtime_min, baseline_min, last_session_at FROM entries WHERE ext_id = 'a'")[0];
    const after = copy();
    await h.post(`/changes/${lastChange(h)}/undo`, {});
    const undone = lastChange(h);
    // old play of another game is dated, and its rows take the freed id
    await h.post('/add-play', { title: 'Tetris', plays: [{ platform: 'NES', year: 1995, minutes: 300 }] });
    assert.equal(q(h, 'SELECT source FROM sessions WHERE id = ?', sid)[0]?.source, 'inferred', '(the id was reused)');
    await h.post(`/changes/${undone}/undo`, {});
    assert.deepEqual(q(h, "SELECT minutes FROM sessions WHERE source = 'sync'").map((r) => r.minutes), [324]);
    assert.deepEqual(copy(), after);
    assert.equal(q(h, "SELECT SUM(s.minutes) m FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.title = 'Tetris'")[0].m, 300);
    adds(h);
  });
});

describe('a status date still follows play that arrives late', () => {
  let h;
  before(async () => { guardNetwork(); clock.install(local(2025, 1, 20, 12)); h = await startApp(); });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });
  const beaten = (g) => q(h, 'SELECT beaten_on d FROM games WHERE id = ?', g)[0]?.d;

  test('after an Undo and the Undo of it, and after a deleted game comes back', async () => {
    for (const how of ['twice', 'deleted']) {
      const g = (await h.post('/games', { title: `Hades ${how}`, merge: false })).id;
      await h.post('/sessions', { game_id: g, minutes: 60, started_at: clock.now - 3 * DAY, status: 'beaten' });
      assert.equal(beaten(g), '2025-01-17');
      if (how === 'deleted') await h.del(`/games/${g}?force=true`);
      const { change } = await h.post(`/changes/${lastChange(h)}/undo`, {});
      if (how === 'twice') await h.post(`/changes/${change.id}/undo`, {});
      assert.equal(beaten(g), '2025-01-17');
      // yesterday's play, known only now: it had ended before the game was marked
      await h.post('/sessions', { game_id: g, minutes: 30, started_at: clock.now - DAY });
      assert.equal(beaten(g), '2025-01-19', how);
      adds(h);
    }
  });
});

describe('Undo never removes a row that took an old id', () => {
  let h;
  before(async () => { guardNetwork(); clock.install(local(2025, 1, 6, 12)); h = await startApp(); });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('undoing "Added" a game deleted since leaves the synced game that took its ids', async () => {
    const acc = await h.post('/accounts', { platform: 'custom', name: 'a', config: {} });
    await h.post(`/accounts/${acc.id}/report`, { games: [{ id: 'a', title: 'Hades', playtime_minutes: 600 }] });
    const added = (await h.post('/games', { title: 'Celeste', merge: false })).id;
    const addChange = lastChange(h);
    await h.del(`/games/${added}`);
    clock.advance(DAY);
    await h.post(`/accounts/${acc.id}/report`, { games: [{ id: 'a', title: 'Hades', playtime_minutes: 600 }, { id: 'b', title: 'Portal 2', playtime_minutes: 300 }] });
    clock.advance(DAY);
    await h.post(`/accounts/${acc.id}/report`, { games: [{ id: 'a', title: 'Hades', playtime_minutes: 600 }, { id: 'b', title: 'Portal 2', playtime_minutes: 420, last_played_at: clock.now - HOUR }] });
    assert.equal(q(h, "SELECT game_id FROM entries WHERE ext_id = 'b'")[0].game_id, added, '(Portal 2 took the deleted game\'s id)');
    const sessionsOf = () => q(h, "SELECT s.id, s.minutes FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.ext_id = 'b' AND s.kind = 'play' ORDER BY s.id");
    const had = sessionsOf();
    await h.post(`/changes/${addChange}/undo`, {});
    assert.equal((await h.get('/stats/lifetime')).total_minutes, 1020, 'Portal 2 and its 7 hours are still here');
    assert.deepEqual(sessionsOf(), had, 'and every session of it');
    adds(h); noEmptyGame(h);
  });

  test('undoing a logged session deleted since leaves the synced session that took its id', async () => {
    const acc = await h.post('/accounts', { platform: 'custom', name: 'b', config: {} });
    await h.post(`/accounts/${acc.id}/report`, { games: [{ id: 'x', title: 'Outer Wilds', playtime_minutes: 600 }] });
    const g = (await h.post('/games', { title: 'Tetris Effect', merge: false })).id;
    clock.advance(HOUR);
    await h.post('/sessions', { game_id: g, minutes: 90, started_at: clock.now - 3 * HOUR });
    const logged = lastChange(h);
    const sid = q(h, 'SELECT MAX(id) m FROM sessions')[0].m;
    await h.del(`/sessions/${sid}`);
    clock.advance(DAY);
    await h.post(`/accounts/${acc.id}/report`, { games: [{ id: 'x', title: 'Outer Wilds', playtime_minutes: 700, last_played_at: clock.now - HOUR }] });
    assert.equal(q(h, "SELECT s.id FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.ext_id = 'x' AND s.kind = 'play'")[0].id, sid, '(the id was reused)');
    await h.post(`/changes/${logged}/undo`, {});
    assert.equal(q(h, "SELECT COUNT(*) n FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.ext_id = 'x' AND s.kind = 'play'")[0].n, 1, 'Outer Wilds keeps its tracked session');
    adds(h);
  });
});

describe('Undo leaves no game without a copy', () => {
  let h;
  before(async () => { guardNetwork(); clock.install(local(2025, 1, 6, 12)); h = await startApp(); });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('a session logged on a game whose synced copy moved away: undone, the game goes', async () => {
    const acc = await h.post('/accounts', { platform: 'custom', name: 'a', config: {} });
    await h.post(`/accounts/${acc.id}/report`, { games: [{ id: 'g9', title: 'Hades', playtime_minutes: 99 }, { id: 'g4', title: 'Outer Wilds', playtime_minutes: 150 }] });
    const hades = q(h, "SELECT game_id FROM entries WHERE ext_id = 'g9'")[0].game_id;
    const wilds = q(h, "SELECT game_id FROM entries WHERE ext_id = 'g4'")[0].game_id;
    await h.post('/sessions', { game_id: hades, minutes: 107, started_at: clock.now - 5 * HOUR });
    const logged = lastChange(h);
    const synced = q(h, "SELECT id FROM entries WHERE ext_id = 'g9'")[0].id;
    await h.post(`/entries/${synced}/move`, { game_id: wilds });
    await h.post(`/changes/${logged}/undo`, {});
    noEmptyGame(h); adds(h);
    assert.equal((await h.get('/stats/lifetime')).total_minutes, 249);
  });
});

describe('an export always comes back whole', () => {
  let h;
  before(async () => { guardNetwork(); clock.install(local(2025, 6, 6, 12)); h = await startApp(); });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('a playthrough whose dates were set into the future comes back, undated, with its hours', async () => {
    const g = (await h.post('/games', { title: 'Halo: Reach', merge: false })).id;
    const pt = (await h.post(`/games/${g}/playthroughs`, { platform: 'PS2', year: 2021, minutes: 112, separate: true })).playthrough_id;
    const r = await h.call('PATCH', `/entries/${pt}/history`, { first_played_at: clock.now + 30 * DAY });
    assert.ok(r.status < 500);
    const life = (await h.get('/stats/lifetime')).total_minutes;
    const fresh = await startApp();
    try {
      const res = await fresh.post('/import', await h.get('/export'));
      assert.equal(res.skipped, 0);
      assert.equal((await fresh.get('/stats/lifetime')).total_minutes, life, 'the 112 minutes are not lost');
    } finally { await fresh.close(); }
  });
});

describe('dates read from a file', () => {
  before(() => clock.install(local(2025, 6, 6, 12)));
  after(() => clock.uninstall());

  test('a year or a month stands for its span; stray numbers and impossible days are no date', () => {
    const at = (t) => (t == null ? null : new Date(t).toString().slice(4, 21));
    assert.equal(at(toTime('2009')), 'Jul 01 2009 12:00');
    assert.equal(at(toTime(2009, { span: 'start' })), 'Jan 01 2009 12:00');
    assert.equal(at(toTime('2009', { span: 'end' })), 'Dec 31 2009 20:00');
    assert.equal(at(toTime('2009-03', { span: 'end' })), 'Mar 31 2009 20:00');
    assert.equal(toTime('2025', { span: 'end' }), clock.now, 'this year ends now at the latest');
    for (const v of ['1.5', ' 60 ', '12', '-5', '2025-02-30', '2025-13-01', 'abc', true, {}]) assert.equal(toTime(v), null, JSON.stringify(v));
    assert.equal(at(toTime('2024-02-29')), 'Feb 29 2024 12:00');
    assert.equal(toTime(1700000000), 1700000000000, 'seconds');
    assert.equal(toTime('1700000000000'), 1700000000000, 'ms');
    assert.equal(toTime(0), 0);
  });

  test('an imported row of years is dated within them, never in 1970', async () => {
    guardNetwork();
    const h = await startApp();
    try {
      await h.call('POST', '/import', 'title,platform,hours,first played,last played\nHalo 3,xbox,40,2008,2009\n', { 'content-type': 'text/csv' });
      const e = q(h, 'SELECT last_played_at, hist FROM entries')[0];
      assert.equal(new Date(e.last_played_at).getFullYear(), 2009);
      assert.equal(new Date(JSON.parse(e.hist).first_played_at).getFullYear(), 2008);
      const years = q(h, "SELECT DISTINCT substr(day, 1, 4) y FROM play_days ORDER BY y").map((r) => r.y);
      assert.ok(years.length && years.every((y) => y === '2008' || y === '2009'), `dated in 2008-2009: ${years}`);
    } finally { await h.close(); restoreNetwork(); }
  });
});

describe('a platform total that drops', () => {
  let h;
  before(async () => { guardNetwork(); clock.install(local(2025, 1, 6, 12)); h = await startApp(); });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });
  const played = (id) => q(h, "SELECT COALESCE(SUM(s.minutes), 0) m FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.ext_id = ? AND s.kind = 'play'", id)[0].m;

  test('for good: play after it is counted, the hours counted before stay', async () => {
    const acc = await h.post('/accounts', { platform: 'custom', name: 'a', config: {} });
    const rep = (m) => h.post(`/accounts/${acc.id}/report`, { games: [{ id: 'a', title: 'Hades', playtime_minutes: m, last_played_at: clock.now - HOUR }] });
    await rep(1000); clock.advance(DAY); await rep(700);
    for (let i = 1; i <= 5; i++) { clock.advance(DAY); await rep(700 + 60 * i); }
    assert.equal(played('a'), 300, 'five hours played after the platform lowered its count');
    assert.equal(q(h, "SELECT playtime_min m FROM entries WHERE ext_id = 'a'")[0].m, 1300);
    adds(h);
  });

  test('for a while (a glitch): when the number comes back nothing is counted twice', async () => {
    const acc = await h.post('/accounts', { platform: 'custom', name: 'b', config: {} });
    const rep = (m) => h.post(`/accounts/${acc.id}/report`, { games: [{ id: 'b', title: 'Celeste', playtime_minutes: m, last_played_at: clock.now - HOUR }] });
    await rep(1000);
    for (let i = 0; i < 6; i++) { clock.advance(10 * HOUR); await rep(0); }
    clock.advance(2 * DAY); await rep(1060);
    clock.advance(DAY); await rep(1120);
    assert.equal(q(h, "SELECT playtime_min m FROM entries WHERE ext_id = 'b'")[0].m, 1120);
    assert.equal(played('b'), 120);
    adds(h);
  });

  test('one low report is still a glitch: the total holds', async () => {
    const acc = await h.post('/accounts', { platform: 'custom', name: 'c', config: {} });
    const rep = (m) => h.post(`/accounts/${acc.id}/report`, { games: [{ id: 'c', title: 'Portal 2', playtime_minutes: m, last_played_at: clock.now - HOUR }] });
    await rep(500); clock.advance(DAY); await rep(0); clock.advance(DAY); await rep(560);
    assert.equal(q(h, "SELECT playtime_min m FROM entries WHERE ext_id = 'c'")[0].m, 560);
    assert.equal(played('c'), 60);
  });
});

describe('values that cannot mean anything are refused', () => {
  let h;
  before(async () => { guardNetwork(); clock.install(local(2025, 1, 6, 12)); h = await startApp(); });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('a minimum session of more than two hours', async () => {
    assert.equal((await h.call('PUT', '/settings', { min_session_minutes: 1e9 })).status, 400);
    assert.equal((await h.call('PUT', '/settings', { min_session_minutes: 120 })).status, 200);
    assert.equal((await h.call('PUT', '/settings', { max_overage_minutes: 1e9 })).status, 400);
  });

  test('a pushed game id that is an object, a list or blank', async () => {
    const acc = await h.post('/accounts', { platform: 'custom', name: 'push', config: {} });
    for (const id of [{}, [], true, '   ']) {
      const r = await h.call('POST', `/accounts/${acc.id}/report`, { games: [{ id, title: 'Hades', playtime_minutes: 10 }] });
      assert.equal(r.status, 400, JSON.stringify(id));
    }
    assert.equal(q(h, "SELECT COUNT(*) n FROM entries WHERE ext_id IN ('[object Object]', '', 'true')")[0].n, 0);
    assert.equal((await h.call('POST', `/accounts/${acc.id}/report`, { games: [{ id: 42, title: 'Hades', playtime_minutes: 10 }] })).status, 200);
  });
});

describe('Dated history deleted by hand stays deleted', () => {
  let h;
  before(async () => { guardNetwork(); clock.install(local(2025, 1, 6, 12)); h = await startApp(); });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  for (const bulk of [false, true]) test(`the minutes do not return when the game is dated again (${bulk ? 'several at once' : 'one session'})`, async () => {
    const g = (await h.post('/games', { title: bulk ? 'Halo 3' : 'Halo 2', merge: false })).id;
    await h.post(`/games/${g}/playthroughs`, { platform: 'Xbox', year: 2005, minutes: 1200 });
    const rows = () => q(h, "SELECT s.id, s.minutes FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.game_id = ? AND s.source = 'inferred' ORDER BY s.id", g);
    const [first, second] = rows();
    const gone = first.minutes + (bulk ? second.minutes : 0);
    if (bulk) await h.post('/sessions/bulk', { ids: [first.id, second.id], action: 'delete' });
    else await h.del(`/sessions/${first.id}`);
    const deleted = lastChange(h);
    const total = async () => (await h.get(`/games/${g}`)).summary.total_minutes;
    assert.equal(await total(), 1200 - gone);
    // an unrelated fix on the game, undone, dates its history again
    await h.patch(`/games/${g}/dates`, { beaten_on: '2006' });
    await h.post(`/changes/${lastChange(h)}/undo`, {});
    assert.equal(await total(), 1200 - gone);
    assert.equal(rows().reduce((n, r) => n + r.minutes, 0), 1200 - gone, 'the charts hold what the total says');
    adds(h);
    // and undoing the deletion brings all of it back
    await h.post(`/changes/${deleted}/undo`, {});
    assert.equal(await total(), 1200);
    assert.equal(rows().reduce((n, r) => n + r.minutes, 0), 1200);
    adds(h);
  });

  test('history of a synced game taken out of the charts stays out, and Undo puts it back', async () => {
    const acc = (await h.post('/accounts', { platform: 'custom', name: 'PC', config: {} })).id;
    const report = (minutes) => h.post(`/accounts/${acc}/report`, { games: [{ id: 'c', title: 'Celeste', playtime_minutes: minutes, first_played_at: local(2023, 3, 1), last_played_at: local(2024, 6, 1) }] });
    await report(3000);
    const rows = (kind) => q(h, "SELECT s.id, s.minutes, s.window_start a FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.title = 'Celeste' AND s.source = 'inferred' AND s.kind = ? ORDER BY s.minutes DESC, s.window_start", kind);
    const charted = () => Math.round(q(h, "SELECT SUM(p.minutes) m FROM play_days p JOIN entries e ON e.id = p.entry_id WHERE e.title = 'Celeste'")[0].m);
    const entry = q(h, "SELECT id, game_id FROM entries WHERE title = 'Celeste'")[0];
    const total = async () => (await h.get(`/games/${entry.game_id}`)).summary.total_minutes;
    assert.equal(charted(), 3000);
    const [one, two] = rows('estimate');
    await h.del(`/sessions/${one.id}`);
    const first = lastChange(h);
    await h.post('/sessions/bulk', { ids: [two.id], action: 'baseline' });
    const second = lastChange(h);
    const out = 3000 - one.minutes - two.minutes;
    assert.equal(charted(), out);
    // said at once, not only once it is dated again
    const { estimated, undated } = JSON.parse(q(h, `SELECT hist FROM entries WHERE id = ${entry.id}`)[0].hist).inference;
    assert.deepEqual([estimated, undated], [out, 3000 - out]);
    // dated again, by a new version or a learned style, and with its estimate confirmed
    await h.post('/history/reinfer', {});
    assert.equal(charted(), out);
    assert.deepEqual(rows('baseline').map((r) => r.a), [one.a, two.a]);
    await h.patch(`/entries/${entry.id}/history`, { confirm: true });
    await h.post('/history/reinfer', {});
    assert.equal(charted(), out);
    // each is undone by itself, the older one first
    await h.post(`/changes/${first}/undo`, {});
    assert.equal(charted(), 3000 - two.minutes);
    await h.post(`/changes/${second}/undo`, {});
    assert.equal(charted(), 3000);
    assert.equal(rows('baseline').length, 0);
    // new dates for the whole game start from nothing left out
    await h.del(`/sessions/${rows('estimate')[0].id}`);
    assert.ok(charted() < 3000);
    await h.patch(`/entries/${entry.id}/history`, { first_played_at: local(2022, 1, 1), last_played_at: local(2022, 12, 31) });
    assert.equal(charted(), 3000);
    assert.equal(await total(), 3000);
    adds(h);
  });

  test('a note and times given to a row of history last, and each is undone by itself', async () => {
    const acc = (await h.post('/accounts', { platform: 'custom', name: 'Laptop', config: {} })).id;
    await h.post(`/accounts/${acc}/report`, { games: [{ id: 'p', title: 'Portal 2', playtime_minutes: 3000, first_played_at: local(2023, 3, 1), last_played_at: local(2024, 6, 1) }] });
    const rows = () => q(h, "SELECT s.* FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.title = 'Portal 2' AND s.source = 'inferred' ORDER BY s.window_start");
    const [one, two] = rows();
    const now = (r) => { const x = rows().find((y) => y.window_start === r.window_start); return [x.note, x.started_at, x.ended_at]; };
    const start = local(2023, 2, 20, 20); const end = start + one.minutes * 60_000;
    await h.patch(`/sessions/${one.id}`, { note: 'With Sam' });
    const noted = lastChange(h);
    await h.patch(`/sessions/${one.id}`, { started_at: start, ended_at: end });
    const timed = lastChange(h);
    await h.patch(`/sessions/${two.id}`, { note: 'The co-op part' });
    await h.post('/history/reinfer', {});
    assert.deepEqual(now(one), ['With Sam', start, end]);
    assert.deepEqual(now(two), ['The co-op part', null, null]);
    assert.ok(q(h, "SELECT 1 FROM play_days p JOIN entries e ON e.id = p.entry_id WHERE e.title = 'Portal 2' AND p.day = '2023-02-20'").length, 'on the day it was given');
    await h.post(`/changes/${timed}/undo`, {});
    assert.deepEqual(now(one), ['With Sam', null, null]);
    await h.post(`/changes/${noted}/undo`, {});
    assert.deepEqual(now(one), [one.note, null, null]);
    assert.deepEqual(now(two), ['The co-op part', null, null]);
    assert.equal(rows().reduce((n, r) => n + r.minutes, 0), 3000);
    adds(h);
  });
});

describe('an export carries what you changed on history from before tracking', () => {
  let h; let fresh; let synced; let acc;
  const rowsOf = (x) => q(x, `SELECT e.title, s.kind, s.minutes, s.window_start a, s.window_end b, s.note, s.started_at, s.ended_at FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE s.source = 'inferred' ORDER BY e.title, s.window_start, s.id`).map((r) => ({ ...r }));
  const charted = (x) => q(x, 'SELECT SUM(minutes) m FROM play_days WHERE excluded = 0')[0].m;
  const games = () => [
    { id: 'c', title: 'Celeste', playtime_minutes: 3000, first_played_at: local(2023, 3, 1), last_played_at: local(2024, 6, 1) },
    { id: 'h', title: 'Hades', playtime_minutes: 2400, first_played_at: local(2022, 3, 1), last_played_at: local(2024, 2, 1) },
  ];
  const link = async (x) => { const id = (await x.post('/accounts', { platform: 'custom', name: 'PC', config: {} })).id; await x.post(`/accounts/${id}/report`, { games: games() }); return id; };
  before(async () => {
    guardNetwork(); clock.install(local(2025, 1, 6, 12)); h = await startApp();
    acc = await link(h);
    // a copy no account reads, and a playthrough typed by hand
    await h.post('/import', [{ title: 'Portal 2', platform: 'steam', playtime_minutes: 1800, first_played: '2021-02-01', last_played: '2022-08-01' }]);
    const g = (await h.post('/games', { title: 'Ico', merge: false })).id;
    await h.post(`/games/${g}/playthroughs`, { platform: 'ps2', minutes: 600, first_played_at: '2004-03-01', last_played_at: '2004-05-31' });
    const of = (title) => rowsWithId(title);
    const [one, two, three] = of('Celeste');
    await h.del(`/sessions/${one.id}`);
    await h.patch(`/sessions/${two.id}`, { note: 'With Sam, "co-op"\nand = more' });
    const start = local(2023, 2, 20, 9);
    await h.patch(`/sessions/${three.id}`, { started_at: start, ended_at: start + three.minutes * 60_000 });
    await h.post('/sessions/bulk', { ids: [of('Portal 2')[0].id], action: 'baseline' });
    await h.patch(`/sessions/${of('Ico')[0].id}`, { note: 'Borrowed' });
    // hours given to separate stretches
    const hades = q(h, "SELECT id FROM entries WHERE title = 'Hades'")[0].id;
    await h.patch(`/entries/${hades}/history`, { stretches: [{ first_played_at: '2022-04-01', last_played_at: '2022-05-31', minutes: 2000 }, { first_played_at: '2023-11-01', last_played_at: '2023-11-30' }] });
    await h.post('/history/reinfer', {});
  });
  const rowsWithId = (title) => q(h, "SELECT s.* FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.title = ? AND s.source = 'inferred' AND s.kind = 'estimate' ORDER BY s.window_start", title);
  after(async () => { await h?.close(); await fresh?.close(); await synced?.close(); clock.uninstall(); restoreNetwork(); });

  for (const format of ['json', 'csv']) {
    test(`${format}: into an empty library, and into one its account already filled`, async () => {
      const file = format === 'csv' ? await (await fetch(`${h.base}/api/v1/export?format=csv`)).text() : await h.get('/export');
      const send = (x) => x.ok('POST', '/import', file);
      const want = rowsOf(h);
      assert.ok(want.some((r) => r.kind === 'baseline' && r.a) && want.some((r) => r.started_at) && want.some((r) => /With Sam/.test(r.note)));
      fresh = await startApp();
      await send(fresh);
      assert.deepEqual(rowsOf(fresh), want);
      assert.equal(charted(fresh), charted(h));
      adds(fresh);
      const again = await send(fresh);
      assert.equal(again.entries_updated || 0, 0, 'the same file again changes nothing');
      assert.deepEqual(rowsOf(fresh), want);
      synced = await startApp();
      await link(synced);
      await send(synced);
      assert.deepEqual(rowsOf(synced), want);
      adds(synced);
      await fresh.close(); await synced.close(); fresh = synced = null;
    });
  }

  test('a session taken out of the charts is still out of them, and can be put back', async () => {
    const x = await startApp();
    const id = (await x.post('/accounts', { platform: 'custom', name: 'PC', config: {} })).id;
    const report = (minutes) => x.post(`/accounts/${id}/report`, { games: [{ id: 'd', title: 'Doom', playtime_minutes: minutes, last_played_at: clock.now }] });
    await report(1000);
    for (const n of [1120, 1300]) { clock.advance(12 * HOUR); await report(n); clock.advance(12 * HOUR); await report(n); }
    const play = q(x, "SELECT id, minutes FROM sessions WHERE kind = 'play' ORDER BY id");
    assert.deepEqual(play.map((s) => s.minutes), [120, 180]);
    await x.patch(`/sessions/${play[0].id}`, { kind: 'baseline', note: 'Left running' });
    const file = await x.get('/export');
    const game = file.games.find((g) => g.title === 'Doom');
    assert.equal(game.uncharted_sessions.length, 1);
    assert.equal(game.sessions.length, 1, '(older versions read only these as play)');
    fresh = await startApp();
    await fresh.post('/import', file);
    assert.equal(charted(fresh), 1180);
    const back = q(fresh, "SELECT * FROM sessions WHERE kind = 'baseline'");
    assert.deepEqual(back.map((s) => [s.minutes, s.note, s.source]), [[120, 'Left running', 'import']]);
    adds(fresh);
    const again = await fresh.post('/import', file);
    assert.equal(again.entries_updated || 0, 0);
    assert.equal(q(fresh, "SELECT COUNT(*) n FROM sessions WHERE kind = 'baseline'")[0].n, 1);
    await fresh.patch(`/sessions/${back[0].id}`, { kind: 'play' });
    assert.equal(charted(fresh), 1300);
    adds(fresh);
    // a file whose sessions make no sense: the hours stay history
    for (const bad of [[null, 5, {}, { started_at: '2090-01-01', minutes: 5 }, { started_at: '2024-01-01', minutes: 5000 }, { started_at: '2024-01-01', minutes: -1 }], 'x', { a: 1 }]) {
      const y = await startApp();
      await y.post('/import', [{ title: 'Doom', platform: 'steam', playtime_minutes: 100, last_played: '2024-02-01', uncharted_sessions: bad }]);
      assert.equal(charted(y), 100); adds(y);
      await y.close();
    }
    // the account already filled the new library: its play before then is one lump of history
    clock.advance(DAY);
    synced = await startApp();
    const b = (await synced.post('/accounts', { platform: 'custom', name: 'PC', config: {} })).id;
    await synced.post(`/accounts/${b}/report`, { games: [{ id: 'd', title: 'Doom', playtime_minutes: 1300, last_played_at: clock.now - DAY }] });
    for (let i = 0; i < 2; i++) { await synced.post('/import', file); assert.equal(charted(synced), 1180); adds(synced); }
    await x.close(); await fresh.close(); await synced.close(); fresh = synced = null;
  });

  test('rows that make no sense are left out, and dates chosen here stand', async () => {
    fresh = await startApp();
    const row = (history_rows, more = {}) => [{ title: 'Portal 2', platform: 'steam', playtime_minutes: 1800, first_played: '2021-02-01', last_played: '2022-08-01', history_rows, ...more }];
    const entry = () => q(fresh, 'SELECT * FROM entries')[0];
    await fresh.post('/import', row([null, 7, 'x', {}, { from: '2022-01-01', to: '2021-01-01', left_out: true }, { from: '2090-01-01', to: '2091-01-01', left_out: true }, { from: '2021-03-01', to: '2021-04-01', left_out: 'yes', note: { a: 1 }, started_at: '2021-03-02', ended_at: '2021-03-01' }],
      { history: { stretches: [['2021-03-01', '2021-04-01', -5], ['2021-03-15', '2021-05-01', 1805]] } }));
    const before = JSON.parse(entry().hist);
    assert.deepEqual([before.left_out, before.row_edits, before.manual], [undefined, undefined, undefined]);
    assert.equal(charted(fresh), 1800);
    for (const bad of ['[', '{}', '[1,', 'nonsense', 5, { from: 1 }]) await fresh.post('/import', row(bad, { history_stretches: bad }));
    assert.equal(charted(fresh), 1800);
    await fresh.patch(`/entries/${entry().id}/history`, { first_played_at: local(2022, 1, 1), last_played_at: local(2022, 6, 1) });
    await fresh.post('/import', row([{ from: '2021-02-01', to: '2022-08-01', left_out: true }]));
    assert.equal(charted(fresh), 1800);
    assert.equal(JSON.parse(entry().hist).left_out, undefined);
    adds(fresh);
  });
});
