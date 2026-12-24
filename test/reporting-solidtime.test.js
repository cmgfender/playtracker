// Play sessions as time entries in solidtime, against a stand-in that answers as its API does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { solidtime } from '../src/reporting/solidtime.js';

solidtime.gap = 0;
const HOUR = 3_600_000;
const base = Math.floor(Date.now() / 1000) * 1000 - 5 * 24 * HOUR;
function net() {
  const s = { entries: [], posts: 0, strict: false, orgs: [{ id: 'm1', organization: { id: 'o1', name: 'Mine' } }] };
  s.fetch = async (url, o) => {
    const u = new URL(url); const say = (d, status = 200) => Response.json(d, { status });
    if (o.headers.Authorization !== 'Bearer TOK') return say({ message: 'Unauthenticated.' }, 401);
    if (u.pathname === '/api/v1/users/me/memberships') return say({ data: s.orgs });
    if (u.pathname !== '/api/v1/organizations/o1/time-entries') return say({ message: 'Not Found' }, 404);
    const format = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
    if (o.method === 'GET') {
      const q = u.searchParams; assert.equal(q.get('member_id'), 'm1'); assert.match(q.get('start'), format); assert.ok(q.get('start') < q.get('end')); assert.ok(Number(q.get('limit')) <= 500);
      const all = s.entries.filter((e) => e.start > q.get('start') && e.start < q.get('end')).sort((a, b) => (a.start < b.start ? 1 : -1));
      return say({ data: all.slice(Number(q.get('offset')), Number(q.get('offset')) + Number(q.get('limit'))), meta: { total: all.length } });
    }
    const b = JSON.parse(o.body); s.posts++; for (const k of ['start', 'end']) assert.match(b[k], format); assert.ok(b.end >= b.start); assert.equal(b.billable, false); assert.equal(b.member_id, 'm1');
    if (s.strict && s.entries.some((e) => e.start < b.end && e.end > b.start)) return say({ error: true, key: 'overlapping_time_entry', message: 'Overlapping time entries are not allowed.' }, 400);
    s.entries.push({ id: `e${s.entries.length}`, ...b }); return say({ data: s.entries.at(-1) }, 201);
  };
  s.list = () => s.entries.map((e) => [e.description, (Date.parse(e.start) - base) / HOUR, (Date.parse(e.end) - Date.parse(e.start)) / 60_000]);
  return s;
}
const config = { url: 'http://time.local/api/v1', token: 'TOK' };
function start(s) {
  const l = library(); const r = new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [solidtime] }); r.configure('solidtime', { config, on: true });
  const play = (game, from, minutes = 60, { span = minutes, source = 'manual' } = {}) => {
    const { id } = l.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(game);
    l.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, window_start, window_end, created_at) VALUES (?, ?, 'play', ?, ?, ?, ?, ?, 1)").run(id, source, minutes, from, from + span * 60_000, from, from + span * 60_000);
  };
  return { ...l, r, play };
}

test('each session once, with its start and the time really played', async () => {
  const s = net(); const { add, play, r } = start(s); const a = add('Hades  II'); const b = add('Secret', { hidden: 1 });
  play(a, base); play(a, base + 3 * HOUR, 30, { span: 45 }); play(b, base); play(a, base + 9 * HOUR, 60, { source: 'inferred' }); play(a, Date.now() - HOUR, 30); play(a, base - 40 * 24 * HOUR);
  await r.send('solidtime'); await r.send('solidtime', { all: true });
  assert.deepEqual([s.list(), s.posts], [[['Hades II', 0, 60], ['Hades II', 3, 30]], 2]);
  // set up again: what is there is known by its start and text, whatever its seconds
  r.remove('solidtime'); r.configure('solidtime', { config, on: true }); play(a, base + 20 * HOUR + 123); await r.send('solidtime'); assert.equal(s.posts, 3);
  r.remove('solidtime'); r.configure('solidtime', { config, on: true }); await r.send('solidtime'); assert.equal(s.posts, 3);
});

test('a session that crosses another entry is left out where that is forbidden, and the rest go', async () => {
  const s = net(); s.strict = true; const { add, play, r } = start(s); const a = add('A'); const b = add('B'); play(a, base); play(b, base + HOUR / 2); play(b, base + 5 * HOUR);
  const last = await r.send('solidtime'); assert.deepEqual([s.entries.length, last.sent, last.passed, r.status('solidtime').pending], [2, 2, 1, 0]);
});

test('more entries than one page are looked through', async () => {
  const s = net(); const { add, play, r } = start(s); const a = add('A'); play(a, base); play(a, base + 100 * HOUR);
  await r.send('solidtime'); for (let i = 0; i < 1100; i++) s.entries.push({ id: `x${i}`, start: new Date(base + 60_000 * (i + 5)).toISOString().replace('.000', ''), end: '', description: 'Work' });
  r.remove('solidtime'); r.configure('solidtime', { config, on: true }); await r.send('solidtime'); assert.equal(s.posts, 2);
});

test('whatever it answers, each session is there once', async () => {
  await damaged(async (spoil, what) => {
    const s = net(); const { add, play, r } = start(s); const a = add('A'); play(a, base); play(a, base + 2 * HOUR);
    r.fetch = spoil(s.fetch); await r.send('solidtime').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    r.fetch = s.fetch; await r.send('solidtime'); assert.deepEqual([s.list().sort(), r.status('solidtime').pending], [[['A', 0, 60], ['A', 2, 60]], 0], what);
  });
});

test('what is wrong is said plainly', async () => {
  const s = net(); const { r } = start(s); const says = (re, c = config) => assert.rejects(r.test('solidtime', c), re);
  assert.match((await r.test('solidtime', config)).message, /“Mine”/); await says(/turned down/, { ...config, token: 'NO' }); await says(/no solidtime organization with that name\. You are in: Mine/, { ...config, organization: 'Work', token: 'TOK' });
  s.orgs.push({ id: 'm2', organization: { id: 'o2', name: 'Work' } }); await says(/more than one .* Mine, Work/); assert.match((await r.test('solidtime', { ...config, organization: 'work', token: 'TOK' })).message, /“Work”/);
});
