// A note a day in Memos, against a stand-in that answers as version 0.31 did.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { memos, noteOf } from '../src/reporting/memos.js';
import { dayKey } from '../src/services/stats.js';

const CONFIG = { url: 'http://memos.local:5230', token: 'PAT', tag: '#gaming' };
const ago = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return dayKey(d.getTime()); };
function net(root = '/api/v1', gone = 404) {
  const s = { notes: new Map(), made: 0, changed: 0 };
  s.fetch = async (url, o) => {
    const u = new URL(url); const say = (d, status = 200) => Response.json(d, { status });
    if (!u.pathname.startsWith(`${root}/`) || (gone === 410 && u.pathname.startsWith('/api/v1/'))) return new Response('', { status: gone });
    if (o.headers.Authorization !== 'Bearer PAT') return new Response('', { status: 401 });
    const path = u.pathname.slice(root.length); const b = o.body && JSON.parse(o.body);
    if (path === '/auth/me') return say({ user: { name: 'users/me' } });
    if (path === '/memos') {
      const id = u.searchParams.get('memoId'); assert.match(id, /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,34}[a-zA-Z0-9])?$/); assert.equal(b.visibility, 'PRIVATE');
      if (s.notes.has(id)) return say({ code: 6, message: 'exists' }, 409);
      s.notes.set(id, { name: `memos/${id}`, content: b.content, createTime: b.createTime }); s.made++; return say(s.notes.get(id));
    }
    const note = s.notes.get(path.slice(7)); if (!note) return say({ code: 5, message: 'memo not found' }, 404);
    if (o.method === 'PATCH') { assert.equal(u.searchParams.get('updateMask'), 'content'); note.content = b.content; s.changed++; }
    return say(note);
  };
  s.on = (day) => [...s.notes].find(([id]) => id.endsWith(day))?.[1];
  return s;
}
function start(s) {
  const l = library(); const r = new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [memos] });
  const play = (id, day, minutes, { estimated = 0 } = {}) => {
    const entry = l.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(id).id; const at = Date.parse(`${day}T12:00:00`);
    const session = Number(l.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, created_at) VALUES (?, 'manual', 'play', ?, ?, ?, 1)").run(entry, minutes, at, at + minutes * 60_000).lastInsertRowid);
    l.db.prepare('DELETE FROM play_days WHERE session_id = ?').run(session);
    l.db.prepare("INSERT INTO play_days(session_id, entry_id, game_id, platform, day, minutes, ends, estimated) VALUES (?, ?, ?, 'steam', ?, ?, 1, ?)").run(session, entry, id, day, minutes, estimated);
  };
  return { ...l, r, play };
}

test('a private note for each day that is over, dated to it, and written once', async () => {
  const s = net(); const { db, add, r, play } = start(s); const a = add('Hades'); const b = add('*Mario* #1'); const c = add('Secret', { hidden: 1 }); const d = add('Guessed');
  play(a, ago(2), 95); play(b, ago(2), 30); play(c, ago(2), 50); play(d, ago(2), 600, { estimated: 1 }); play(a, ago(0), 10); play(a, ago(60), 10);
  db.prepare("UPDATE games SET status = 'beaten', beaten_on = ? WHERE id = ?").run(ago(2), a);
  r.configure('memos', { config: CONFIG, on: true }); await r.send('memos');
  assert.equal(s.notes.size, 1);
  assert.equal(s.on(ago(2)).content, 'Played for 2h 5m.\n\n- Hades: 1h 35m\n- \\*Mario\\* \\#1: 30m\n\nFinished Hades.\n\n#gaming');
  assert.equal(dayKey(Date.parse(s.on(ago(2)).createTime)), ago(2));
  await r.send('memos', { all: true }); assert.deepEqual([s.made, s.changed], [1, 0]);
});

test('later play changes only the lines Vestigo wrote, and a note you rewrote is yours', async () => {
  const s = net(); const { db, add, r, play } = start(s); const a = add('Hades'); const day = ago(3); const other = ago(4);
  play(a, day, 60); play(a, other, 60); r.configure('memos', { config: CONFIG, on: true }); await r.send('memos');
  s.on(day).content += '\n\nWhat a boss.'; s.on(other).content = 'Mine now';
  db.prepare('UPDATE play_days SET minutes = 90').run(); await r.send('memos');
  assert.equal(s.on(day).content, 'Played for 1h 30m.\n\n- Hades: 1h 30m\n\n#gaming\n\nWhat a boss.'); assert.equal(s.on(other).content, 'Mine now');
  s.notes.clear(); await r.send('memos'); assert.equal(s.notes.size, 0);
  db.prepare('DELETE FROM play_days WHERE day = ?').run(day); await r.send('memos'); assert.equal(s.on(day).content, 'Nothing played.\n\n#gaming'); assert.equal(r.status('memos').pending, 0);
});

test('a newer Memos that moved its API is found, and what is wrong is said plainly', async () => {
  const s = net('/api'); const { add, r, play } = start(s); play(add('A'), ago(1), 60); r.configure('memos', { config: CONFIG, on: true }); await r.send('memos'); assert.equal(s.notes.size, 1);
  await assert.rejects(r.test('memos', { ...CONFIG, token: 'no' }), /turned down the access token/);
  r.fetch = async () => new Response('', { status: 404 }); await assert.rejects(r.test('memos', CONFIG), /version 0\.26 or newer/);
  assert.throws(() => memos.check({ ...CONFIG, tag: 'two words' }), (e) => e.status === 400 && e.field === 'tag');
  assert.ok(noteOf({ games: Array.from({ length: 60 }, (_, i) => ({ title: `G${i}`, minutes: 1 })), finished: [] }).endsWith('- 10 more'));
});

test('a Memos that says its old address is gone (410) is asked at the new one', async () => {
  const s = net('/api', 410); const { add, r, play } = start(s); play(add('A'), ago(1), 60);
  await r.test('memos', CONFIG); r.configure('memos', { config: CONFIG, on: true }); await r.send('memos'); assert.equal(s.notes.size, 1);
});

test('a long day of titles with dashes is compared at once', async () => {
  const s = net(); const { db, add, r, play } = start(s); const day = ago(2);
  for (let i = 0; i < 24; i++) play(add(`Saga - Part ${i}`), day, 10);
  r.configure('memos', { config: CONFIG, on: true }); await r.send('memos'); s.on(day).content += '\n\nMine - too';
  db.prepare('DELETE FROM reports_sent').run(); db.prepare('UPDATE play_days SET minutes = 20').run(); // (as after an older copy: what was sent is not known)
  const t = performance.now(); await r.send('memos'); assert.ok(performance.now() - t < 2000); assert.ok(s.on(day).content.endsWith('Mine - too'));
});

test('whatever it answers, every day has one right note in the end', async () => {
  await damaged(async (spoil, what) => {
    const s = net(); const { db, add, r, play } = start(s); const a = add('A'); for (let i = 1; i < 5; i++) play(a, ago(i), 60);
    r.configure('memos', { config: CONFIG, on: true }); r.fetch = spoil(s.fetch); await r.send('memos').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    db.prepare('UPDATE play_days SET minutes = 120').run(); r.fetch = s.fetch; await r.send('memos').catch(() => r.send('memos'));
    assert.equal(s.notes.size, 4, what); for (const n of s.notes.values()) assert.match(n.content, /^Played for 2h/, what); assert.equal(r.status('memos').pending, 0, what);
  });
});
