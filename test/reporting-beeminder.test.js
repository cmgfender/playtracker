// Reporting hours to Beeminder, against a stand-in that keeps to its documented API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { beeminder, goalOf } from '../src/reporting/beeminder.js';
import { dayKey } from '../src/services/stats.js';

const MIN = 60_000;
function goal() {
  const s = { points: new Map(), posts: 0, goal: { slug: 'gaming', gunits: 'hours', autodata: null } };
  s.fetch = async (url, o) => {
    const u = new URL(url); assert.equal(u.origin, 'https://www.beeminder.com');
    const form = new URLSearchParams(o.body); const path = u.pathname.replace('/api/v1/users/me/goals/', '');
    if ((form.get('auth_token') || u.searchParams.get('auth_token')) !== 'TOK') return Response.json({ errors: 'x' }, { status: 401 });
    if (path === 'gaming.json') return Response.json(s.goal);
    if (path !== 'gaming/datapoints.json') return Response.json({}, { status: 404 });
    assert.equal(o.headers['Content-Type'], 'application/x-www-form-urlencoded'); s.posts++;
    const id = form.get('requestid'); const p = { day: form.get('daystamp'), value: Number(form.get('value')) };
    if (s.points.get(id)?.value === p.value) return Response.json({ errors: 'Duplicate datapoint' }, { status: 422 });
    s.points.set(id, p); return Response.json({ id: 'x', ...p });
  };
  s.values = () => [...s.points.values()].map((p) => [p.day, p.value]).sort();
  return s;
}
const connect = (r) => r.configure('beeminder', { config: { goal: 'https://www.beeminder.com/me/gaming', token: 'TOK' }, on: true });
const at = (ago) => { const d = new Date(); d.setDate(d.getDate() - ago); d.setHours(0, 0, 0, 0); return d.getTime(); };
const stamp = (ago) => dayKey(at(ago)).replaceAll('-', '');
function start(s) {
  const l = library();
  const play = (game, ago, minutes, estimated = 0) => {
    const { id: entry } = l.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(game);
    const id = Number(l.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, created_at) VALUES (?, 'manual', 'play', ?, ?, ?, 1)").run(entry, minutes, at(ago), at(ago) + minutes * MIN).lastInsertRowid);
    l.db.prepare('DELETE FROM play_days WHERE session_id = ?').run(id);
    l.db.prepare("INSERT INTO play_days(session_id, entry_id, game_id, platform, day, minutes, ends, estimated) VALUES (?, ?, ?, 'steam', ?, ?, 1, ?)").run(id, entry, game, dayKey(at(ago)), minutes, estimated);
    return id;
  };
  return { ...l, play, r: new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [beeminder] }) };
}

test('one datapoint a day that follows changes; old, estimated and hidden play stays out', async () => {
  const s = goal(); const { db, add, play, r } = start(s); const a = add('Hades'); const b = add('Celeste'); const h = add('Secret', { hidden: 1 });
  play(a, 2, 60); play(b, 2, 45); const gone = play(a, 1, 30); play(a, 0, 20); play(a, 40, 500); play(a, 3, 90, 1); play(h, 1, 600);
  const st = connect(r); assert.deepEqual([st.pending, st.unit, st.where], [3, 'day', 'me/gaming']);
  await r.send('beeminder'); assert.deepEqual(s.values(), [[stamp(2), 1.75], [stamp(1), 0.5], [stamp(0), 0.33]].sort());
  play(b, 0, 40); db.prepare('DELETE FROM sessions WHERE id = ?').run(gone); s.posts = 0;
  assert.equal((await r.send('beeminder')).sent, 2); assert.equal(s.posts, 2);
  assert.deepEqual(s.values(), [[stamp(2), 1.75], [stamp(1), 0], [stamp(0), 1]].sort());
  assert.equal(r.status('beeminder').pending, 0);
  assert.match((await r.test('beeminder')).message, /can be sent/);
  s.goal.gunits = 'pages'; assert.match((await r.test('beeminder')).message, /counts pages/);
  s.goal.autodata = 'fitbit'; await assert.rejects(r.test('beeminder'), /another app/);
});

test('whatever Beeminder answers, no day is counted twice', async () => {
  await damaged(async (spoil, what) => {
    const s = goal(); const { add, play, r } = start(s); const a = add('Hades'); play(a, 1, 60); play(a, 0, 30); connect(r);
    r.fetch = spoil(s.fetch); await r.send('beeminder').catch((err) => assert.doesNotMatch(err.message, /Something went wrong|TOK/, what));
    r.fetch = s.fetch; await r.send('beeminder');
    assert.deepEqual(s.values(), [[stamp(1), 1], [stamp(0), 0.5]].sort(), what); assert.equal(r.status('beeminder').pending, 0, what);
  });
});

test('a goal is read from its address', () => {
  assert.equal(goalOf('beeminder.com/me/gaming/'), 'me/gaming'); assert.equal(goalOf('me/gaming'), 'me/gaming');
  for (const bad of ['', 'gaming', 'https://www.beeminder.com/me', 'me/ga ming', 'a/b/c', 'https://evil.test/me/gaming']) assert.equal(goalOf(bad), null, bad);
});

test('an answer lost, then the play changed back or removed: Beeminder ends with the right hours', async () => {
  const s = goal(); const { db, add, play, r } = start(s); const a = add('Hades'); play(a, 1, 60); connect(r); await r.send('beeminder');
  const lose = async (...x) => { const res = await s.fetch(...x); if (/datapoints/.test(x[0])) throw new TypeError('fetch failed'); return res; };
  const more = play(a, 1, 30); const day = play(a, 0, 45); r.fetch = lose;
  await assert.rejects(r.send('beeminder')); await assert.rejects(r.send('beeminder')); assert.deepEqual(s.values(), [[stamp(1), 1.5]]);
  db.prepare('DELETE FROM sessions WHERE id IN (?, ?)').run(more, day); r.fetch = s.fetch; await r.send('beeminder');
  assert.deepEqual(s.values().filter(([d]) => d === stamp(1)), [[stamp(1), 1]]); assert.equal(s.values().find(([d]) => d === stamp(0))?.[1] ?? 0, 0);
});
