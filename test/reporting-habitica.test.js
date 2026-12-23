// A plus on a Habitica habit, against a stand-in that answers as Habitica does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { habitica as made } from '../src/reporting/habitica.js';
import { targets } from '../src/reporting/index.js';

const ID = '12345678-90ab-416b-cdef-1234567890ab';
const CONFIG = { user: ID, token: ID, habit: ' play  a GAME ' };
const day = (back) => { const d = new Date(); d.setDate(d.getDate() - back); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function net() {
  const s = { score: 0, calls: 0, waits: 0, habits: [{ id: 'h1', text: 'Play a game', up: true }, { id: 'h2', text: 'Read', up: false }] };
  s.target = { ...made, creator: 'MAKER', wait: async () => { s.waits++; } };
  s.fetch = async (url, o) => {
    s.calls++; assert.equal(o.headers['x-client'], 'MAKER-Vestigo'); const say = (d, status = 200) => Response.json(status < 300 ? { success: true, data: d } : { success: false, message: d }, { status });
    if (o.headers['x-api-key'] !== ID) return say('no', 401);
    if (url.endsWith('/tasks/user?type=habits')) return say(s.habits);
    assert.equal(o.method, 'POST'); assert.match(url, /\/api\/v3\/tasks\/h1\/score\/up$/); s.score++; return say({ delta: 1 });
  };
  return s;
}
function start(s, when = 'play', ago = 5) {
  const l = library(); const r = new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [s.target] }); const g = l.add('Hades');
  const play = (back, { estimated = 0, id = g } = {}) => {
    const at = Date.parse(`${day(back)}T12:00:00`); const entry = l.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(id).id;
    const session = Number(l.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, created_at) VALUES (?, 'manual', 'play', 30, ?, ?, 1)").run(entry, at, at + 1800_000).lastInsertRowid);
    l.db.prepare('DELETE FROM play_days WHERE session_id = ?').run(session);
    l.db.prepare("INSERT INTO play_days(session_id, entry_id, game_id, platform, day, minutes, ends, estimated) VALUES (?, ?, ?, 'steam', ?, 30, 1, ?)").run(session, entry, id, day(back), estimated);
  };
  play(4); r.configure('habitica', { config: { ...CONFIG, when }, on: true });
  // (as if it was turned on some days ago)
  const move = () => { l.db.prepare("UPDATE reports_sent SET sig = ? WHERE target = 'habitica' AND key = 'since'").run(String(Date.now() - ago * 86400_000)); l.db.prepare("DELETE FROM reports_sent WHERE target = 'habitica' AND key = ?").run(day(0)); };
  return { ...l, r, g, play, move };
}

test('it is only offered once its maker has given Habitica an ID', () => assert.equal(targets.some((t) => t.id === 'habitica'), !!made.creator));

test('a plus for each day you play, once, and none for what came before', async () => {
  const s = net(); const { r, play, move } = start(s); play(0); await r.send('habitica'); assert.deepEqual([s.score, s.calls], [0, 0]); // (the day it is turned on doesn't count)
  move(); play(2); play(2); play(1, { estimated: 1 }); await r.send('habitica'); assert.deepEqual([s.score, s.calls, s.waits], [2, 3, 2]); // (30 seconds before each)
  play(0); await r.send('habitica', { all: true }); assert.equal(s.score, 2);
});

test('or for each game you finish', async () => {
  const s = net(); const { db, r, g, add, play } = start(s, 'finish'); play(0); await r.send('habitica'); assert.equal(s.score, 0);
  db.prepare("UPDATE games SET status = 'beaten', beaten_on = ? WHERE id = ?").run(day(0), g); add('Old', { status: 'beaten', beaten_on: '2020-01-01' }); await r.send('habitica'); await r.send('habitica'); assert.equal(s.score, 1);
});

test('what is wrong is said plainly', async () => {
  const s = net(); const { r } = start(s); assert.match((await r.test('habitica', CONFIG)).message, /each day you play/);
  const no = (c, re, field) => assert.rejects(r.test('habitica', { ...CONFIG, ...c }), (e) => re.test(e.message) && e.field === field);
  await no({ user: 'me' }, /not a Habitica User ID/, 'user'); await no({ token: ID.replace('1', '2') }, /turned down the sign-in/, 'token');
  await no({ habit: 'Run' }, /no habit called “Run”/, 'habit'); await no({ habit: 'read' }, /has no plus/, 'habit'); s.habits.push({ ...s.habits[0], id: 'h3' }); await no({}, /2 habits called/, 'habit');
});

test('whatever it answers, a day never counts twice', async () => {
  await damaged(async (spoil, what) => {
    const s = net(); const { r, play, move } = start(s); move(); play(1); play(2); r.fetch = spoil(s.fetch);
    await r.send('habitica').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    r.fetch = s.fetch; await r.send('habitica'); await r.send('habitica'); assert.equal(s.score, 2, what); assert.equal(r.status('habitica').pending, 0, what);
  });
});
