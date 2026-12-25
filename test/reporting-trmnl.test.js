// Sending your week to a TRMNL display, against a stand-in with the limits its documentation gives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { trmnl, display } from '../src/reporting/trmnl.js';
import { dayKey } from '../src/services/stats.js';

const URL_ = 'https://trmnl.com/api/custom_plugins/abcd-1234-ef';
function net() {
  const s = { state: {}, posts: 0, status: 200 };
  s.fetch = async (url, o) => {
    assert.equal(url, URL_); if (s.status !== 200) return Response.json({ message: 'Too big.' }, { status: s.status });
    if (o.method === 'POST') { s.posts++; assert.ok(o.body.length < 5000, `${o.body.length}`); s.state = JSON.parse(o.body).merge_variables; }
    return Response.json({ status: 200, merge_variables: s.state });
  };
  return s;
}
function start(s) {
  const l = library(); const r = new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [trmnl] }); r.configure('trmnl', { config: { url: URL_ }, on: true });
  const play = (game, ago, minutes) => {
    const { id: entry } = l.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(game); const d = new Date(); d.setDate(d.getDate() - ago); d.setHours(0, 0, 0, 0); const at = d.getTime();
    const id = Number(l.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, created_at) VALUES (?, 'manual', 'play', ?, ?, ?, 1)").run(entry, minutes, at, at + minutes * 60_000).lastInsertRowid);
    l.db.prepare('DELETE FROM play_days WHERE session_id = ?').run(id);
    l.db.prepare("INSERT INTO play_days(session_id, entry_id, game_id, platform, day, minutes, ends, estimated) VALUES (?, ?, ?, 'steam', ?, ?, 1, 0)").run(id, entry, game, dayKey(at), minutes);
  };
  return { ...l, r, play };
}

test('the state goes when it changed, small and without hidden names', async () => {
  const s = net(); const { add, play, r, db } = start(s);
  await r.send('trmnl'); assert.deepEqual([s.state.week_hours, s.state.recent, s.state.total_hours], [0, [], 0]);
  for (let i = 0; i < 8; i++) play(add(`${'Ünïcödé 🎮 '.repeat(20)}${i}`), i, 45); play(add('Secret', { hidden: 1 }), 0, 60);
  assert.equal(r.status('trmnl').pending, 1); await r.send('trmnl');
  assert.equal(s.state.recent.length, 5); assert.ok(s.state.recent.every((g) => [...g.title].length <= 60 && g.hours === 1.5)); assert.doesNotMatch(JSON.stringify(s.state), /Secret/);
  assert.deepEqual([s.state.days.length, s.state.week_hours >= 5.2, r.status('trmnl').pending], [7, true, 0]);
  const last = r.settings.get('reporting_last').trmnl.at; play(add('New'), 0, 30); const n = s.posts;
  await r.tick(last + 60_000); assert.equal(s.posts, n, 'not within ten minutes'); await r.tick(last + 11 * 60_000); assert.equal(s.posts, n + 1);
});

test('the layout in docs/TRMNL.md names only what is sent', () => {
  const doc = readFileSync(new URL('../docs/TRMNL.md', import.meta.url), 'utf8'); const l = library(); const state = display(l.db);
  const layout = /```liquid\n([\s\S]*?)```/.exec(doc)[1];
  for (const [, name] of layout.matchAll(/\{\{\s*(\w+)/g)) assert.ok(name === 'game' || name in state, name);
  for (const name of Object.keys(state)) assert.ok(doc.includes(`\`${name}\``), name);
});

test('a damaged answer is a failure, and it goes again', async () => {
  await damaged(async (spoil, what) => {
    const s = net(); const { r } = start(s); r.fetch = spoil(s.fetch); await r.send('trmnl').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    r.fetch = s.fetch; await r.send('trmnl'); assert.equal(r.status('trmnl').pending, 0, what);
  });
});

test('what is wrong is said plainly, never with the address', async () => {
  const s = net(); const { r } = start(s); assert.match((await r.test('trmnl')).message, /answered/); assert.equal(s.posts, 0);
  for (const [status, re] of [[403, /Developer edition/], [404, /does not know that webhook/], [422, /did not accept that: Too big$/], [429, /slow down/]]) { s.status = status; await assert.rejects(r.test('trmnl'), (e) => re.test(e.message) && !e.message.includes('abcd')); }
  await assert.rejects(r.test('trmnl', { url: 'https://trmnl.com/plugins' }), /has \/api\/custom_plugins\/ in it/);
});
