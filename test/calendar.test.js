import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createApp } from '../src/server.js';

const lines = []; const keep = (...a) => lines.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
const log = { info: keep, warn: keep, error: keep, debug: keep };
const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
const HOUR = 3_600_000; const DAY = 24 * HOUR;

async function start(t, password = '') {
  const app = createApp({ dbFile: ':memory:', password, log, scheduler: false });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  let cookie = '';
  const call = async (path, body, method = body ? 'POST' : 'GET', headers = {}) => fetch(origin + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  if (password) cookie = (await call('/api/v1/auth/login', { password })).headers.get('set-cookie').split(';')[0];
  const ok = async (...a) => { const r = await call(...a); assert.ok(r.ok, `${a[0]} ${r.status}`); return r.json(); };
  const game = async (title) => { const g = await ok('/api/v1/games', { title }); return g.id ?? g.game?.id; };
  const link = () => ok('/api/v1/tokens', { scope: 'calendar' });
  const feed = async (path) => (await fetch(origin + path)).text();
  return { app, db: app.app.db, origin, call, ok, game, link, feed };
}
/** The events of a feed, unfolded: [{ SUMMARY, DTSTART, … }] (parameters stay in the key). */
const events = (ics) => ics.replace(/\r\n /g, '').split('BEGIN:VEVENT').slice(1).map((e) => Object.fromEntries(e.split('END:VEVENT')[0].trim().split('\r\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)])));

test('the link opens the calendar without a sign-in, and nothing else', async (t) => {
  const s = await start(t, 'secret-pass');
  const id = await s.game('Alpha');
  const from = Date.now() - 5 * DAY;
  await s.ok('/api/v1/sessions', { game_id: id, started_at: from, minutes: 95, note: 'private words' });
  const l = await s.link();
  const r = await fetch(s.origin + l.path);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/calendar/);
  const body = await r.text();
  assert.equal(events(body).length, 1);
  assert.ok(!body.includes('private words'), 'notes stay out');
  assert.equal((await fetch(s.origin + l.path, { method: 'HEAD' })).status, 200);
  assert.equal((await fetch(s.origin + l.path, { method: 'POST' })).status, 405);
  // the secret is no API token
  for (const h of [{ authorization: `Bearer ${l.token}` }, { 'x-api-key': l.token }, { authorization: `Bearer calendar:${l.token}` }, { 'x-api-key': `calendar:${sha(l.token)}` }]) {
    assert.equal((await fetch(`${s.origin}/api/v1/summary`, { headers: h })).status, 401);
  }
  // and an API token is no calendar link
  const api = await s.ok('/api/v1/tokens', { name: 'x', scope: 'read' });
  for (const wrong of [`/calendar/${api.token}.ics`, `/calendar/${'a'.repeat(32)}.ics`, '/calendar/', '/calendar/x.ics', l.path.replace('.ics', '')]) assert.equal((await fetch(s.origin + wrong)).status, 404, wrong);
  // listed by what it is, without its secret; revoked, it is gone
  const row = (await s.ok('/api/v1/tokens')).find((x) => x.id === l.id);
  assert.equal(row.scope, 'calendar');
  assert.ok(row.last_used_at);
  assert.ok(!JSON.stringify(row).includes(l.token));
  assert.ok(!lines.some((x) => x.includes(l.token)), 'never logged');
  await s.call(`/api/v1/tokens/${l.id}`, null, 'DELETE');
  assert.equal((await fetch(s.origin + l.path)).status, 404);
});

test('a signed-out visitor cannot make a link; a new password keeps the one you have', async (t) => {
  const s = await start(t, 'secret-pass');
  assert.equal((await fetch(`${s.origin}/api/v1/tokens`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"scope":"calendar"}' })).status, 401);
  const o = await start(t);
  const l = await o.link();
  await o.ok('/api/v1/auth/password', { password: 'another-pass' }, 'PUT');
  assert.equal((await fetch(o.origin + l.path)).status, 200);
});

test('a time is given only when it is known', async (t) => {
  const s = await start(t);
  const id = await s.game('Alpha');
  const noon = new Date(); noon.setHours(12, 0, 0, 0); const base = noon.getTime() - 20 * DAY;
  await s.ok('/api/v1/sessions', { game_id: id, started_at: base, minutes: 90 });
  const entry = s.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(id).id;
  const add = (o) => s.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, basis, created_at) VALUES (?, 'sync', ?, ?, ?, ?, ?, ?)")
    .run(entry, o.kind || 'play', o.minutes, o.from ?? null, o.to ?? null, o.basis ?? null, base);
  add({ minutes: 60, from: base + DAY, to: base + DAY + 1.5 * HOUR }); // synced soon after
  add({ minutes: 30, from: base + 2 * DAY - 6 * HOUR, to: base + 2 * DAY + 6 * HOUR }); // some time in a day
  add({ minutes: 125, from: base + 3 * DAY, to: base + 6 * DAY }); // some time in several days
  add({ minutes: 45, from: base + 7 * DAY, to: base + 8 * DAY, basis: 'steam-day' }); // the day you confirmed
  add({ minutes: 10, kind: 'baseline', from: base, to: base + HOUR }); // no play session
  const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; };
  const utc = (ms) => `${new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
  const ev = events(await s.feed((await s.link()).path)).reverse();
  assert.equal(ev.length, 5);
  assert.deepEqual([ev[0].DTSTART, ev[0].DTEND, ev[0].SUMMARY], [utc(base), utc(base + 1.5 * HOUR), 'Alpha']);
  assert.deepEqual([ev[1].DTSTART, ev[1].DTEND], [utc(base + DAY + 0.5 * HOUR), utc(base + DAY + 1.5 * HOUR)]);
  assert.match(ev[1].DESCRIPTION, /About this time/);
  const all = (e) => [e['DTSTART;VALUE=DATE'], e['DTEND;VALUE=DATE']];
  assert.deepEqual(all(ev[2]), [ymd(base + 2 * DAY), ymd(base + 3 * DAY)]);
  assert.equal(ev[2].SUMMARY, 'Alpha (30m)');
  assert.deepEqual(all(ev[3]), [ymd(base + 3 * DAY), ymd(base + 7 * DAY)], 'the end day of an all-day event is the day after');
  assert.deepEqual(all(ev[4]), [ymd(base + 7 * DAY), ymd(base + 8 * DAY)]);
  assert.ok(ev.every((e) => e.TRANSP === 'TRANSPARENT'));
  assert.equal(new Set(ev.map((e) => e.UID)).size, 5);
});

test('a time is given only when it is known: the edges', async (t) => {
  const s = await start(t);
  const id = await s.game('Alpha');
  const noon = new Date(); noon.setHours(12, 0, 0, 0); const base = noon.getTime() - 40 * DAY;
  await s.ok('/api/v1/sessions', { game_id: id, started_at: base, minutes: 60 });
  const entry = s.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(id).id;
  const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; };
  const utc = (ms) => `${new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
  const { path } = await s.link();
  const one = async (o) => {
    s.db.prepare('DELETE FROM sessions').run();
    s.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, window_start, window_end, created_at) VALUES (?, 'sync', 'play', ?, ?, ?, ?, ?, ?)").run(entry, o.minutes ?? 30, o.at ?? null, o.end ?? null, o.from ?? null, o.to ?? null, base);
    const [e] = events(await s.feed(path));
    return e && [e.DTSTART ?? e['DTSTART;VALUE=DATE'], e.DTEND ?? e['DTEND;VALUE=DATE'], e.SUMMARY];
  };
  const day = (ms, n = 1) => [ymd(ms), ymd(ms + n * DAY)];
  assert.deepEqual((await one({ minutes: 130, from: base, to: base + 3 * HOUR })).slice(0, 2), [utc(base + 50 * 60_000), utc(base + 3 * HOUR)], '50 minutes to spare: still about then');
  assert.deepEqual((await one({ minutes: 100, from: base, to: base + 3 * HOUR })).slice(0, 2), day(base), '80 minutes to spare: only the day');
  assert.deepEqual((await one({ from: base, to: base + 30 * HOUR })).slice(0, 2), day(base + 15 * HOUR), 'the day most of a day and a quarter lies in');
  for (const o of [{ end: base }, { at: base }, { at: base, end: base }, { to: base }, { from: base }, { from: base, to: base }]) assert.deepEqual((await one(o)).slice(0, 2), day(base), JSON.stringify(o));
  for (const [minutes, text] of [[60, '1h'], [59, '59m'], [61, '1h 1m'], [120, '2h']]) assert.equal((await one({ minutes, end: base }))[2], `Alpha (${text})`);
});

test('titles are escaped, long lines folded by bytes, hidden copies, hidden games and old play left out', async (t) => {
  const s = await start(t);
  const title = `Ys; Memories, of \\ Celceta ${'ポケットモンスター🎮'.repeat(8)}`;
  const id = await s.game(title);
  await s.ok('/api/v1/sessions', { game_id: id, started_at: Date.now() - 3 * DAY, minutes: 60 });
  await s.ok('/api/v1/sessions', { game_id: id, started_at: Date.now() - 900 * DAY, minutes: 60 });
  const hidden = await s.game('Hidden');
  await s.ok('/api/v1/sessions', { game_id: hidden, started_at: Date.now() - 3 * DAY, minutes: 60 });
  s.db.prepare('UPDATE entries SET excluded = 1 WHERE game_id = ?').run(hidden);
  const secret = await s.game('A game you hid');
  await s.ok('/api/v1/sessions', { game_id: secret, started_at: Date.now() - 4 * DAY, minutes: 60 });
  s.db.prepare('UPDATE games SET hidden = 1 WHERE id = ?').run(secret);
  const { path } = await s.link();
  const ics = await s.feed(path);
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75 && !l.includes('\n') && !l.includes('\uFFFD')));
  const ev = events(ics);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].SUMMARY.replace(/\\([\\;,])/g, '$1'), title);
  assert.equal(await s.feed(path), ics, 'the same until something changes');
});

test('an event says where it was played: every service and console, and who told of it when that is no place', async (t) => {
  const s = await start(t);
  const id = await s.game('Alpha');
  await s.ok('/api/v1/sessions', { game_id: id, started_at: Date.now() - 3 * DAY, minutes: 60 });
  const { path } = await s.link();
  for (const [platform, text] of [['steam', 'Played 1h on Steam'], ['retroachievements', 'Played 1h on RetroAchievements'], ['chesscom', 'Played 1h on Chess.com'], ['n64', 'Played 1h on Nintendo 64'],
    ['mobile', 'Played 1h on a phone or tablet'], ['activitywatch', 'Played 1h\\, from ActivityWatch'], ['manual', 'Played 1h'], ['other', 'Played 1h'], ['constructor', 'Played 1h']]) {
    s.db.prepare('UPDATE entries SET platform = ? WHERE game_id = ?').run(platform, id);
    assert.equal(events(await s.feed(path))[0].DESCRIPTION, text, platform);
  }
});

test('phone calendar can leave out hidden games before paging and counting', async (t) => {
  const s = await start(t);
  const a = await s.game('Public');
  const b = await s.game('Private');
  const c = await s.game('Excluded');
  for (const [game_id, ago, minutes] of [[a, 6, 11], [a, 5, 12], [b, 4, 13], [c, 3, 14]]) {
    await s.ok('/api/v1/sessions', { game_id, minutes, started_at: Date.now() - ago * HOUR });
  }
  s.db.prepare('UPDATE entries SET excluded = 1 WHERE game_id = ?').run(c);
  const hide = (hidden) => s.ok('/api/v1/games/' + b, { hidden }, 'PATCH');
  const list = (more = '') => s.ok('/api/v1/sessions?visible_only=true&limit=1' + more);
  await hide(true);
  const original = await s.ok('/api/v1/sessions?limit=1');
  assert.equal(original.items[0].game_id, b, 'normal history still includes hidden games');
  assert.equal(original.visible_only, undefined);
  const first = await list();
  assert.deepEqual([first.total, first.total_minutes, first.items[0].minutes], [2, 23, 12]);
  assert.equal(first.visible_only, true, 'the phone must distinguish an older server that ignored the request');
  const next = await list('&before=' + first.next);
  assert.deepEqual([next.total, next.items[0].minutes], [2, 11]);
  assert.equal((await list('&offset=1')).items[0].minutes, 11);
  assert.equal((await list('&game_id=' + b)).total, 0);
  assert.equal((await list('&q=Private&versions=1')).items.length, 0);
  await hide(false);
  assert.equal((await list()).total_minutes, 36);
  await hide(true);
  await s.ok('/api/v1/games/' + a, { hidden: true }, 'PATCH');
  const empty = await list();
  assert.deepEqual([empty.visible_only, empty.items, empty.total, empty.total_minutes], [true, [], 0, 0]);
});
