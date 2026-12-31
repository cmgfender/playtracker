// The file for Ryot: its Media history format, as Ryot's own import page describes it
// (docs.ryot.io, Importing › Media history).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { ryotHistory } from '../src/services/ryotexport.js';

const quiet = { info() {}, warn() {}, error() {} };
const NOW = Date.parse('2026-12-29T15:00:00Z');
let app; let base; let db;

before(async () => {
  app = createApp({ dbFile: ':memory:', scheduler: false, logger: quiet });
  await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
  db = app.app.db;
});
after(() => app.close());

let ext = 0;
/** A game with its copies: { platform, minutes, ext_id, excluded, played_on }. */
function game(title, { igdb = null, copies = [{}], ...fields } = {}) {
  const id = Number(db.prepare('INSERT INTO games (title, norm_title, created_at, updated_at) VALUES (?, ?, ?, ?)').run(title, title.toLowerCase(), NOW, NOW).lastInsertRowid);
  for (const [k, v] of Object.entries(fields)) db.prepare(`UPDATE games SET ${k} = ? WHERE id = ?`).run(v, id);
  for (const c of copies) {
    db.prepare('INSERT INTO entries (game_id, platform, ext_id, title, playtime_min, excluded, meta, first_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, c.platform || 'steam', c.ext_id || `x${++ext}`, title, c.minutes || 0, c.excluded ? 1 : 0, JSON.stringify(c.played_on ? { played_on: c.played_on } : {}), NOW);
  }
  if (igdb) db.prepare("INSERT INTO game_meta (game_id, igdb_id, matched_by, fetched_at) VALUES (?, ?, 'title', ?)").run(id, igdb, NOW);
  return id;
}
const read = () => ryotHistory(db, { recentFrom: '2026-12-16', now: NOW });
const of = (title) => read().items.find((i) => i.title === title);
const at = new Date(NOW).toISOString();

test('a finished game: its day, its hours, its console, how far it was finished, rating and notes', () => {
  game('Hades', { igdb: 113112, status: 'beaten', beaten_on: '2025-03-09', started_on: '2025-02-01', rating: 9, notes: ' Loved it ', copies: [{ platform: 'switch', played_on: 'Switch', minutes: 600 }, { platform: 'manual', played_on: 'Nintendo Switch', minutes: 65.4 }] });
  assert.deepEqual(of('Hades'), {
    title: 'Hades', entitySchemaSlug: 'video-game', providerSlug: 'video-game.igdb', externalId: '113112',
    events: [
      { eventSchemaSlug: 'complete', occurredAt: '2025-03-09T00:00:00.000Z', properties: { calendarDate: '2025-03-09', timeSpent: 665, startedOn: '2025-02-01T00:00:00.000Z', platform: 'Switch', completionExtent: 'mainStory' } },
      { eventSchemaSlug: 'review', occurredAt: '2025-03-09T00:00:00.000Z', properties: { text: 'Loved it', rating: 90 } },
    ],
  });
});

test('every status has its place in Ryot; a game that is only owned stays out', () => {
  let igdb = 500;
  for (const [status, slug] of [['playing', 'progress'], ['paused', 'on_hold'], ['dropped', 'dropped'], ['completed', 'complete'], ['backlog', 'backlog'], ['wishlist', 'backlog']]) {
    game(`Status ${status}`, { igdb: ++igdb, status });
    assert.equal(of(`Status ${status}`).events[0].eventSchemaSlug, slug, status);
  }
  assert.deepEqual(of('Status backlog').events[0].properties, {});
  assert.equal(of('Status completed').events[0].properties.completionExtent, 'completionist');
  game('Only owned', { igdb: 600 });
  assert.equal(of('Only owned'), undefined);
  game('Rated only', { igdb: 601, rating: 7 });
  assert.deepEqual(of('Rated only').events.map((e) => e.eventSchemaSlug), ['review']);
});

test('without a status, play from the last two weeks is in progress and older play is on hold', () => {
  const now = game('Played now', { igdb: 610, copies: [{ minutes: 30 }] });
  game('Played once', { igdb: 611, copies: [{ minutes: 30 }] });
  const entry = db.prepare('SELECT id FROM entries WHERE game_id = ?').get(now).id;
  const session = Number(db.prepare("INSERT INTO sessions (entry_id, source, minutes, created_at) VALUES (?, 'sync', 30, ?)").run(entry, NOW).lastInsertRowid);
  db.prepare("INSERT INTO play_days (session_id, day, entry_id, game_id, platform, minutes, estimated) VALUES (?, '2026-12-20', ?, ?, 'steam', 30, 0)").run(session, entry, now);
  assert.equal(of('Played now').events[0].eventSchemaSlug, 'progress');
  assert.equal(of('Played once').events[0].eventSchemaSlug, 'on_hold');
});

test('a date that is no full day, or that was never set, is given as unknown', () => {
  game('Year only', { igdb: 620, status: 'beaten', beaten_on: '2024', started_on: '2024-01' });
  game('No date', { igdb: 621, status: 'dropped' });
  game('Backwards', { igdb: 622, status: 'beaten', beaten_on: '2024-01-01', started_on: '2024-02-01' });
  assert.deepEqual(of('Year only').events[0], { eventSchemaSlug: 'complete', occurredAt: at, properties: { dateUnknown: true, completionExtent: 'mainStory' } });
  assert.deepEqual(of('No date').events[0], { eventSchemaSlug: 'dropped', occurredAt: at, properties: { dateUnknown: true } });
  assert.equal(of('Backwards').events[0].properties.startedOn, undefined, 'a start after the end is left out');
});

test('assumed hours and copies left out of the totals stay out; two machines, a store or no name give no platform', () => {
  game('Hours', { igdb: 630, status: 'paused', copies: [{ minutes: 60 }, { minutes: 500, ext_id: 'assumed:1' }, { minutes: 90, excluded: true }] });
  assert.deepEqual(of('Hours').events[0].properties, { timeSpent: 60 });
  game('Two machines', { igdb: 631, status: 'paused', copies: [{ minutes: 60, played_on: 'PlayStation 5' }, { minutes: 60, played_on: 'PC' }] });
  assert.equal(of('Two machines').events[0].properties.platform, undefined);
  game('A store', { igdb: 632, status: 'paused', copies: [{ minutes: 60, played_on: 'Steam' }] });
  assert.equal(of('A store').events[0].properties.platform, undefined);
  game('Remembered', { igdb: 633, status: 'paused', copies: [{ minutes: 60, platform: 'ps2', ext_id: 'playthrough:1' }] });
  assert.equal(of('Remembered').events[0].properties.platform, 'PlayStation 2');
});

test('no IGDB match: counted, not exported. One IGDB game twice: the one played most. Hidden games stay private', () => {
  const before_ = read().unmatched;
  game('Unmatched', { status: 'beaten' });
  assert.equal(read().unmatched, before_ + 1);
  assert.equal(of('Unmatched'), undefined);
  game('Twin small', { igdb: 640, status: 'beaten', copies: [{ minutes: 10 }] });
  game('Twin zbig', { igdb: 640, status: 'beaten', copies: [{ minutes: 90 }] });
  assert.deepEqual(read().items.filter((i) => i.externalId === '640').map((i) => i.title), ['Twin zbig']);
  game('Secret', { igdb: 641, status: 'beaten', hidden: 1 });
  assert.equal(of('Secret'), undefined);
});

test('a Completed game without a date takes the day its last achievement unlocked', () => {
  const id = game('All unlocked', { igdb: 650, status: 'completed' });
  const entry = db.prepare('SELECT id FROM entries WHERE game_id = ?').get(id).id;
  const noon = new Date(2025, 4, 6, 12).getTime();
  db.prepare("INSERT INTO achievements (entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, 'a', 'A', 1, ?, ?, ?)").run(entry, noon, NOW, NOW);
  db.prepare('UPDATE entries SET ach_total = 1 WHERE id = ?').run(entry);
  assert.equal(of('All unlocked').events[0].properties.calendarDate, '2025-05-06');
});

test('since a day: only what is new from then on, with only the time played since', async () => {
  const old = Date.parse('2024-01-10T12:00:00');
  const add = (title, fields) => { const id = game(title, fields); db.prepare('UPDATE games SET created_at = ?, updated_at = ? WHERE id = ?').run(fields.created_at ?? old, fields.updated_at ?? old, id); return id; };
  const play = (id, day, minutes) => {
    const entry = db.prepare('SELECT id FROM entries WHERE game_id = ?').get(id).id;
    const session = Number(db.prepare("INSERT INTO sessions (entry_id, source, minutes, started_at, ended_at, created_at) VALUES (?, 'sync', ?, ?, ?, ?)").run(entry, minutes, Date.parse(`${day}T12:00:00`), Date.parse(`${day}T12:00:00`) + minutes * 60_000, NOW).lastInsertRowid);
    db.prepare("INSERT INTO play_days (session_id, day, entry_id, game_id, platform, minutes, estimated) VALUES (?, ?, ?, ?, 'steam', ?, 0)").run(session, day, entry, id, minutes);
  };
  const rate = (id, day) => db.prepare('INSERT INTO rating_dates (game_id, rated_at) VALUES (?, ?)').run(id, Date.parse(`${day}T12:00:00`));
  const on = add('Since playing', { igdb: 701, status: 'playing', copies: [{ minutes: 600 }] });
  play(on, '2026-11-30', 500); play(on, '2026-12-01', 40); play(on, '2026-12-05', 60);
  play(add('Since quiet', { igdb: 702, status: 'playing', copies: [{ minutes: 90 }] }), '2026-11-30', 90);
  play(add('Since finished', { igdb: 703, status: 'beaten', beaten_on: '2026-12-03', rating: 8, copies: [{ minutes: 300 }] }), '2026-12-03', 30);
  add('Since finished before', { igdb: 704, status: 'beaten', beaten_on: '2026-11-30', copies: [{ minutes: 300 }] });
  add('Since some month', { igdb: 705, status: 'beaten', beaten_on: '2026' });
  add('Since no day', { igdb: 706, status: 'dropped' });
  add('Since backlog', { igdb: 707, status: 'backlog' });
  rate(add('Since rated', { igdb: 708, status: 'beaten', beaten_on: '2020-02-02', rating: 9, notes: 'Still good' }), '2026-12-02');
  rate(add('Since rated before', { igdb: 709, status: 'beaten', beaten_on: '2020-02-02', rating: 9 }), '2026-11-02');
  add('Since added', { igdb: 710, status: 'beaten', beaten_on: '2004', rating: 7, copies: [{ minutes: 800 }], created_at: Date.parse('2026-12-04T12:00:00') });
  // played on after the end: the hours alone, dated before it, so Ryot keeps it finished, once
  play(add('Since replayed', { igdb: 711, status: 'beaten', beaten_on: '2025-05-05', copies: [{ minutes: 400 }] }), '2026-12-02', 60);
  play(add('Since replayed, no day', { igdb: 712, status: 'dropped', copies: [{ minutes: 400 }] }), '2026-12-02', 70);
  // the same, with a note written since: a status set that soon after play would have dated itself
  play(add('Since replayed, edited', { igdb: 713, status: 'beaten', copies: [{ minutes: 400 }], updated_at: Date.parse('2026-12-03T12:00:00') }), '2026-12-02', 80);
  const items = ryotHistory(db, { recentFrom: '2026-12-16', since: '2026-12-01', now: NOW }).items.filter((i) => i.title.startsWith('Since'));
  const brief = Object.fromEntries(items.map((i) => [i.title, i.events.map((e) => [e.eventSchemaSlug, e.properties.timeSpent ?? e.properties.rating])]));
  assert.deepEqual(brief, {
    'Since added': [['complete', 800], ['review', 70]],
    'Since finished': [['complete', 30]],
    'Since playing': [['progress', 100]],
    'Since rated': [['review', 90]],
    'Since replayed': [['progress', 60]],
    'Since replayed, edited': [['progress', 80]],
    'Since replayed, no day': [['progress', 70]],
  });
  const event = (title) => items.find((i) => i.title === title).events[0];
  assert.equal(event('Since replayed').occurredAt, '2025-05-04T23:59:59.999Z', 'before the day it was beaten');
  assert.equal(event('Since replayed, no day').occurredAt, '2026-11-30T00:00:00.000Z', 'before the chosen day');
  // Ryot reads the time as a playthrough's total so far: each later file is a playthrough of its own, or it would add nothing
  for (const i of items) for (const e of i.events) assert.equal(e.properties.sourceRun, e.eventSchemaSlug === 'review' ? undefined : `vestigo-${at}`, i.title);
  assert.ok(read().items.every((i) => i.events.every((e) => !e.properties.sourceRun)), 'the whole library needs no name');
  assert.equal(read().items.filter((i) => i.title.startsWith('Since')).length, 13, 'without a day, everything');

  // over a month after the last play a status gets no date: then the change is the end
  play(add('Later finished, no day', { igdb: 714, status: 'beaten', copies: [{ minutes: 400 }], updated_at: Date.parse('2026-12-20T12:00:00') }), '2026-10-05', 90);
  const later = ryotHistory(db, { recentFrom: '2026-12-16', since: '2026-10-01', now: NOW }).items.find((i) => i.title === 'Later finished, no day');
  assert.deepEqual(later.events.map((e) => [e.eventSchemaSlug, e.properties.timeSpent, e.properties.dateUnknown]), [['complete', 90, true]]);

  const r = await fetch(`${base}/export/ryot?since=2026-12-01`);
  assert.match(r.headers.get('content-disposition'), /filename="vestigo-ryot-since-2026-12-01\.json"/);
  assert.equal((await r.json()).filter((i) => i.title.startsWith('Since')).length, 7);
  const tomorrow = new Date(Date.now() + 86_400_000); // (already today, east of the server)
  assert.equal((await fetch(`${base}/export/ryot?since=${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`)).status, 200);
  for (const bad of ['2026', '2026-12', '2026-02-31', 'yesterday', '2999-01-01']) assert.equal((await fetch(`${base}/export/ryot?since=${bad}`)).status, 400, bad);
});

test('the download is that list, as a JSON file', async () => {
  const r = await fetch(`${base}/export/ryot`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^application\/json/);
  assert.match(r.headers.get('content-disposition'), /attachment; filename="vestigo-ryot\.json"/);
  const items = await r.json();
  assert.ok(Array.isArray(items) && items.length > 10);
  for (const i of items) {
    assert.deepEqual(Object.keys(i), ['title', 'entitySchemaSlug', 'providerSlug', 'externalId', 'events']);
    assert.ok(i.events.length);
    for (const e of i.events) assert.equal(new Date(e.occurredAt).toISOString(), e.occurredAt);
  }
});
