import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { dayKey } from '../src/services/stats.js';
import { monthInReview } from '../src/services/month.js';
import { flushRollups } from '../src/services/rollup.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };

async function start(t) {
  const app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
  const call = async (path, body, method = body ? 'POST' : 'GET') => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const game = async (title) => { const g = await ok('/games', { title }); return g.id ?? g.game?.id; };
  const play = (game_id, day, minutes) => ok('/sessions', { game_id, started_at: new Date(`${day}T14:00:00`).getTime(), minutes });
  return { app, call, ok, game, play };
}

test('a month adds up its own play: total, days, streak, top game, new games and the nearest months with play', async (t) => {
  const s = await start(t);
  const a = await s.game('Alpha'); const b = await s.game('Beta');
  await s.play(a, '2025-02-27', 60);
  await s.play(a, '2025-04-30', 45); // the days around the month stay out
  await s.play(a, '2025-05-01', 30);
  await s.play(b, '2025-05-02', 90);
  await s.play(b, '2025-05-03', 120);
  await s.play(a, '2025-05-31', 20);
  await s.play(a, '2025-06-01', 500);
  const m = await s.ok('/stats/month/2025-05');
  assert.equal(m.total_minutes, 260);
  assert.equal(m.tracked_minutes, 260);
  assert.equal(m.sessions, 4);
  assert.equal(m.days_played, 4);
  assert.equal(m.longest_streak, 3, 'the streak stops at the edges of the month');
  assert.deepEqual(m.top_games.map((g) => [g.title, g.minutes]), [['Beta', 210], ['Alpha', 50]]);
  assert.deepEqual(m.new_game_list.map((g) => g.title), ['Beta'], 'Alpha was played before');
  assert.equal(m.days.length, 31);
  assert.equal(m.days.reduce((x, d) => x + d.minutes, 0), 260);
  assert.equal(m.busiest_day.day, '2025-05-03');
  assert.equal(m.prev_month, '2025-04');
  assert.equal(m.next_month, '2025-06');
  assert.equal(m.current, false);
  assert.deepEqual([m.previous.month, m.previous.total_minutes], ['2025-04', 45]);
  const feb = await s.ok('/stats/month/2025-02');
  assert.equal(feb.previous, null, 'nothing was tracked in January');
  assert.equal(feb.prev_month, null);
  assert.equal(feb.next_month, '2025-04', 'a month without play is stepped over');
  // the months of a year add up to the year
  let sum = 0;
  for (let i = 1; i <= 12; i++) sum += (await s.ok(`/stats/month/2025-${String(i).padStart(2, '0')}`)).total_minutes;
  assert.equal(sum, (await s.ok('/stats/year/2025')).total_minutes);
});

test('a finish counts in the month of its date; one dated only by its year is in no month', async (t) => {
  const s = await start(t);
  const a = await s.game('Alpha'); const b = await s.game('Beta'); const c = await s.game('Gamma');
  await s.ok(`/games/${a}/dates`, { beaten_on: '2025-05-20' }, 'PATCH');
  await s.ok(`/games/${b}/dates`, { completed_on: '2025-05' }, 'PATCH');
  await s.ok(`/games/${c}/dates`, { beaten_on: '2025' }, 'PATCH');
  const m = await s.ok('/stats/month/2025-05');
  assert.equal(m.finished, 2);
  assert.deepEqual(m.finished_list.map((x) => x.title).sort(), ['Alpha', 'Beta']);
  assert.equal(m.total_minutes, 0);
  assert.equal((await s.ok('/stats/month/2025-06')).finished, 0);
});

test('estimated hours stay out of the days, the streak and, when you leave estimates out, the nearest months', async (t) => {
  const s = await start(t);
  const a = await s.game('Alpha');
  await s.play(a, '2025-03-10', 30);
  await s.play(a, '2025-05-01', 60); await s.play(a, '2025-05-03', 60); await s.play(a, '2025-05-07', 1);
  const { db } = s.app.app;
  const guess = (day, minutes) => {
    const at = new Date(`${day}T14:00:00`).getTime();
    const { id: entry } = db.prepare('SELECT id FROM entries WHERE game_id = ?').get(a);
    db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, created_at) VALUES (?, 'inferred', 'estimate', ?, ?, ?, ?)").run(entry, minutes, at, at + minutes * 60_000, at);
  };
  guess('2025-04-15', 100); guess('2025-05-02', 200);
  flushRollups(db);
  const m = await s.ok('/stats/month/2025-05');
  assert.deepEqual([m.total_minutes, m.estimated_minutes, m.longest_streak], [321, 200, 1], 'a guessed day joins no streak');
  assert.equal(m.days.find((d) => d.day === '2025-05-02').minutes, 0);
  assert.equal(m.prev_month, '2025-04');
  const only = monthInReview(db, '2025-05', { estimates: 'exclude' });
  assert.deepEqual([only.total_minutes, only.prev_month], [121, '2025-03']);
});

test('a play known only to lie between two syncs is one day of a streak, in the month, the year and Insights alike', async (t) => {
  const s = await start(t);
  const a = await s.game('Alpha');
  await s.play(a, '2025-05-01', 60); await s.play(a, '2025-05-02', 60);
  const { db } = s.app.app;
  const { id: entry } = db.prepare('SELECT id FROM entries WHERE game_id = ?').get(a);
  // two hours, some time between May 9 and May 14: the chart shows a share on each of the six days
  const from = new Date('2025-05-09T10:00:00').getTime(); const to = new Date('2025-05-14T22:00:00').getTime();
  db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, created_at) VALUES (?, 'sync', 'play', 120, ?, ?, ?)").run(entry, from, to, to);
  flushRollups(db);
  const m = await s.ok('/stats/month/2025-05');
  assert.ok(m.days.filter((d) => d.minutes >= 1).length > 3, 'its minutes are spread over the days in the chart');
  assert.equal(m.longest_streak, 2);
  assert.equal((await s.ok('/stats/year/2025')).longest_streak, 2);
  assert.equal((await s.ok('/stats/records?range=year:2025')).longest_streak.days, 2);
});

test('latest is the last month that is over and has play; the running month compares with the same days of the last one', async (t) => {
  const s = await start(t);
  const now = new Date();
  const cur = dayKey(now).slice(0, 7);
  assert.equal((await s.ok('/stats/month/latest')).month, cur, 'nothing played yet: this month');
  const a = await s.game('Alpha');
  const last = dayKey(new Date(now.getFullYear(), now.getMonth(), 0)); // the last day of the month before
  await s.play(a, `${last.slice(0, 7)}-01`, 40);
  assert.equal((await s.ok('/stats/month/latest')).month, last.slice(0, 7));
  const m = await s.ok(`/stats/month/${cur}`);
  assert.equal(m.current, true);
  assert.equal(m.total_minutes, 0);
  assert.equal(m.next_month, null);
  assert.equal(m.prev_month, last.slice(0, 7));
});

test('a month that is no month, or has not started, is refused', async (t) => {
  const s = await start(t);
  for (const bad of ['2025-13', '2025-00', '2025', 'soon', `${new Date().getFullYear() + 1}-01`]) {
    assert.equal((await s.call(`/stats/month/${bad}`)).status, 400, bad);
  }
});
