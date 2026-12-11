// Bug scan 6 (Dec 11, main 9d8f4c2): turned-down suggestions survive clearing duplicate dismissals, one completed
// game per game on the Achievements page, Insights' finishes by date, Year in review's opening with no new games,
// and a seven-day "this week last year" across Feb 29.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork } from './suite/helpers/sessions-stats-harness.js';

let h;
before(async () => { guardNetwork(); clock.install(local(2025, 6, 10, 12)); h = await startApp(); });
after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

const ach = (entryId, n, unlocked, at) => {
  for (let i = 0; i < n; i++) h.db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)').run(entryId, `a${i}`, `A${i}`, i < unlocked ? 1 : 0, i < unlocked ? at + i : null);
  h.db.prepare('UPDATE entries SET ach_total = ?, ach_at = ?, ach_v = 99 WHERE id = ?').run(n, at, entryId);
};

test('S6-1: "Bring back every dismissed duplicate" must not bring back turned-down status suggestions', async () => {
  const acc = await h.post('/accounts', { platform: 'custom', name: 'P', config: {} });
  await h.post(`/accounts/${acc.id}/report`, { games: [{ id: 'z', title: 'Zelda Probe', playtime_minutes: 0 }] });
  const s = await h.get('/statuses/suggestions');
  const z = s.items.find((x) => x.title === 'Zelda Probe');
  assert.equal(z?.status, 'backlog');
  await h.post('/statuses/suggestions/apply', { skip: [{ game_id: z.game_id, status: 'backlog' }] });
  assert.ok(!(await h.get('/statuses/suggestions')).items.some((x) => x.game_id === z.game_id), 'turned down');
  await h.del('/duplicates/dismissed');
  assert.ok(!(await h.get('/statuses/suggestions')).items.some((x) => x.game_id === z.game_id), 'still turned down after clearing duplicate dismissals');
});

test('S6-2: Achievements page: one game 100% on two platforms is one completed game, not two', async () => {
  const a = await h.post('/accounts', { platform: 'custom', name: 'PS4', config: {} });
  const b = await h.post('/accounts', { platform: 'custom', name: 'PS5', config: {} });
  await h.post(`/accounts/${a.id}/report`, { games: [{ id: 'x', title: 'Ratchet Probe', playtime_minutes: 600 }] });
  await h.post(`/accounts/${b.id}/report`, { games: [{ id: 'y', title: 'Ratchet Probe', playtime_minutes: 300 }] });
  const ents = h.db.prepare("SELECT e.id, e.game_id FROM entries e JOIN games g ON g.id = e.game_id WHERE g.title = 'Ratchet Probe'").all();
  assert.equal(new Set(ents.map((e) => e.game_id)).size, 1, 'one game, two copies');
  for (const e of ents) ach(e.id, 5, 5, local(2025, 5, 1, 12));
  const o = await h.get('/achievements/overview');
  const mine = o.completed.filter((x) => x.title === 'Ratchet Probe');
  assert.ok(o.totals.completed <= o.totals.games, `completed (${o.totals.completed}) cannot exceed games (${o.totals.games})`);
  assert.equal(mine.length, 1, 'listed once');
  assert.deepEqual(mine[0].platforms, ['custom']);
});

import { addGame, logSession } from './suite/helpers/sessions-stats-harness.js';
test('S6-3: Insights "What you finish" for a year agrees with Year in review for that year', async () => {
  const mk = async (title, ttb, status, beatenOn) => {
    const id = await addGame(h, title);
    for (let k = 0; k < 3; k++) await logSession(h, id, local(2025, 2 + k, 3, 20), 90);
    h.db.prepare("INSERT INTO game_meta(game_id, matched_by, ttb_main, fetched_at) VALUES (?, 'manual', ?, 0)").run(id, ttb);
    if (status) h.db.prepare('UPDATE games SET status = ?, beaten_on = ? WHERE id = ?').run(status, beatenOn, id);
    return id;
  };
  // finished long ago (2021), replayed a little in 2025
  await mk('Short A', 600, 'beaten', '2021-05-01'); await mk('Short B', 600, 'beaten', '2021-06-01'); await mk('Short C', 600); await mk('Short D', 600);
  await mk('Long A', 4000, 'beaten', '2021-07-01'); await mk('Long B', 4000); await mk('Long C', 4000);
  const yir = await h.get('/stats/year/2025');
  const f = await h.get('/stats/findings?limit=30&range=year:2025');
  const fl = (f.items || f.findings).find((x) => x.id === 'finish_length');
  const text = fl ? fl.parts.flat(3).map((q) => (typeof q === 'string' ? q : q?.t ?? q?.b ?? '')).join('') : null;
  assert.ok(!fl || !/finished [1-9]/.test(text) || yir.finished > 0, `Year in review 2025 says ${yir.finished} finished; Insights for 2025 says "${text}"`);
  // finished in 2025: both say so
  h.db.prepare("UPDATE games SET beaten_on = '2025-04-03' WHERE title IN ('Short C', 'Long B')").run();
  h.db.prepare("UPDATE games SET status = 'beaten' WHERE title IN ('Short C', 'Long B')").run();
  const yir2 = await h.get('/stats/year/2025');
  const f2 = (await h.get('/stats/findings?limit=30&range=year:2025')).findings.find((x) => x.id === 'finish_length');
  assert.equal(yir2.finished, 2);
  assert.equal(f2.parts.flat(3).map((q) => (typeof q === 'string' ? q : q?.t ?? q?.b ?? '')).join(''), 'In 2025, you finished 1 of 4 games under 20 hours you played, and 1 of 3 over 60.');
});

test('S6-4: Year in review story never says "0 new games"', async () => {
  const id = await addGame(h, 'Old Friend');
  await logSession(h, id, local(2018, 5, 3, 20), 120);
  for (const mo of [2, 3, 4, 5]) await logSession(h, id, local(2019, mo, 3, 20), 120);
  h.db.prepare("UPDATE games SET status = 'beaten', beaten_on = '2019-05-03' WHERE id = ?").run(id);
  const yir = await h.get('/stats/year/2019');
  const text = yir.story?.parts.flat(3).map((q) => (typeof q === 'string' ? q : q?.t ?? q?.b ?? '')).join('');
  assert.equal(text, '2019 opened with Old Friend in February. 1 game finished.');
});

test('S6-5: "This week last year" is seven days, also across a leap day', async () => {
  const was = clock.now;
  try {
    clock.set(local(2029, 3, 1, 12));
    const id = await addGame(h, 'Leap Probe');
    for (let d = 0; d < 8; d++) await logSession(h, id, local(2028, 2, 23 + d, 20), 60); // Feb 23..Mar 1 2028, Feb 29 included
    const b = await h.get('/summary/brief');
    assert.ok(b.last_year.game_minutes <= 7 * 60, `a week holds 7 days: ${b.last_year.from}..${b.last_year.to} = ${b.last_year.game_minutes} min`);
  } finally { clock.set(was); }
});
