// Ticking a habit in Beaver Habits, against a stand-in that answers as its API does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { beaverhabits } from '../src/reporting/beaverhabits.js';
import { dayKey } from '../src/services/stats.js';

const at = (ago) => { const d = new Date(); d.setDate(d.getDate() - ago); d.setHours(0, 0, 0, 0); return d.getTime(); };
const day = (ago) => dayKey(at(ago));
function net(names = ['Read', 'Play a game']) {
  const s = { days: new Set(), posts: 0, habits: names.map((name, i) => ({ id: `h${i}`, name })) };
  s.fetch = async (url, o) => {
    const u = new URL(url); const path = u.pathname.replace('/api/v1', '');
    if (o.headers.Authorization !== 'Bearer TOK') return Response.json({ detail: 'Not authenticated' }, { status: 401 });
    if (path === '/habits') return s.habits ? Response.json(s.habits) : Response.json({ detail: 'No habits found' }, { status: 404 });
    if (path !== '/habits/h1/completions') return Response.json({ detail: 'Not Found' }, { status: 404 });
    if (o.method === 'GET') return Response.json([...s.days].filter((d) => d >= u.searchParams.get('date_start') && d <= u.searchParams.get('date_end')).sort());
    const b = JSON.parse(o.body); s.posts++; assert.equal(b.date_fmt, '%Y-%m-%d');
    s.days[b.done ? 'add' : 'delete'](b.date); return Response.json({ day: b.date, done: b.done });
  };
  return s;
}
const config = { url: 'http://habits.local:8080/gui', token: 'TOK', habit: 'play a GAME' };
function start(s) {
  const l = library(); const r = new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [beaverhabits] }); r.configure('beaverhabits', { config, on: true });
  const play = (game, ago, { estimated = 0, minutes = 60 } = {}) => {
    const { id: entry } = l.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(game);
    const id = Number(l.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, created_at) VALUES (?, 'manual', 'play', ?, ?, ?, 1)").run(entry, minutes, at(ago), at(ago) + minutes * 60_000).lastInsertRowid);
    l.db.prepare('DELETE FROM play_days WHERE session_id = ?').run(id);
    l.db.prepare("INSERT INTO play_days(session_id, entry_id, game_id, platform, day, minutes, ends, estimated) VALUES (?, ?, ?, 'steam', ?, ?, 1, ?)").run(id, entry, game, day(ago), minutes, estimated); return id;
  };
  const drop = (id) => { l.db.prepare('DELETE FROM play_days WHERE session_id = ?').run(id); l.db.prepare('DELETE FROM sessions WHERE id = ?').run(id); };
  return { ...l, r, play, drop };
}

test('each day played is ticked once; hidden, estimated and old play is not', async () => {
  const s = net(); const { add, play, r } = start(s); const a = add('A'); const b = add('B', { hidden: 1 });
  play(a, 0); play(a, 3); play(a, 3); play(a, 5, { estimated: 1 }); play(b, 6); play(a, 40);
  await r.send('beaverhabits'); assert.deepEqual([[...s.days].sort(), s.posts], [[day(3), day(0)], 2]);
  await r.send('beaverhabits', { all: true }); assert.equal(s.posts, 2);
});

test('removed play is unticked; your own ticks and unticks stay', async () => {
  const s = net(); const { add, play, drop, r } = start(s); const a = add('A'); s.days.add(day(2));
  const [one, two, three] = [play(a, 1), play(a, 2), play(a, 3)]; await r.send('beaverhabits'); assert.equal(s.posts, 2);
  s.days.delete(day(3)); drop(one); drop(two); await r.send('beaverhabits'); await r.send('beaverhabits', { all: true });
  assert.deepEqual([...s.days], [day(2)]); assert.equal(s.posts, 3);
  s.days.add(day(1)); await r.send('beaverhabits', { all: true }); assert.ok(s.days.has(day(1)), 'ticked by hand after it was unticked');
  play(a, 1); drop(three); await r.send('beaverhabits'); assert.deepEqual([[...s.days].sort(), r.status('beaverhabits').pending], [[day(2), day(1)], 0]);
});

test('whatever it answers, the days end up ticked', async () => {
  await damaged(async (spoil, what) => {
    const s = net(); const { add, play, r } = start(s); const a = add('A'); play(a, 1); play(a, 2);
    r.fetch = spoil(s.fetch); await r.send('beaverhabits').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    r.fetch = s.fetch; await r.send('beaverhabits'); assert.deepEqual([[...s.days].sort(), r.status('beaverhabits').pending], [[day(2), day(1)], 0], what);
  });
});

test('a day never sent may come without a "was", and is still yours when ticked already', async () => {
  const s = net(); s.days.add(day(2));
  const sent = await beaverhabits.send([{ key: day(2), sig: 'done', was: undefined }, { key: day(1), sig: 'undone', was: undefined }], { config: beaverhabits.check(config), fetch: s.fetch });
  assert.deepEqual([sent, s.posts], [[{ key: day(2), sig: 'yours' }, day(1)], 0]);
});

test('what is wrong is said plainly', async () => {
  const s = net(); const { r } = start(s); const says = async (re, c = config) => assert.rejects(r.test('beaverhabits', { ...c }), re);
  assert.match((await r.test('beaverhabits', config)).message, /“Play a game” is ticked/);
  await says(/no habit with that name\. It has: Read, Play a game/, { ...config, habit: 'Run' }); await says(/turned down/, { ...config, token: 'NO' });
  s.habits.push({ id: 'h2', name: 'Play a game' }); await says(/2 habits with that name/); s.habits = null; await says(/yet\. Add it there first/);
  r.fetch = async () => new Response('gone', { status: 404 }); await says(/not found at that address/);
});
