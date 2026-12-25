// Play you log for a day and no time of it ("2 hours on Dec 20"). It was saved as played from noon on:
// Sessions showed those hours as if you had given them, and they counted as play at noon in the times you
// usually play. Now the day is kept and no time is claimed.
process.env.TZ = 'America/New_York';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { calendarFeed } from '../src/services/calendar.js';
import { captureCatalog } from '../src/services/capture-match.js';
import { MIN, HOUR, clock, guardNetwork, restoreNetwork, local, dayOf, startApp, addGame, assertInvariants } from './suite/helpers/sessions-stats-harness.js';

const NOW = local(2026, 3, 18, 15, 0); // a Wednesday
let h;
before(async () => { guardNetwork(); clock.install(NOW); h = await startApp(); });
after(() => { h.close(); clock.uninstall(); restoreNetwork(); });

const onDay = (g, date, minutes, more = {}) => h.post('/sessions', { game_id: g, minutes, date, ...more });
const clockHours = async (g) => (await h.get(`/stats/punchcard?range=all&game_id=${g}`)).total_minutes;

test('the day counts, no time is claimed', async () => {
  const g = await addGame(h, 'Hades');
  const s = await onDay(g, '2026-03-10', 120);
  assert.deepEqual([s.started_at, s.ended_at, s.precise, s.day_confirmed, s.confidence], [null, null, false, true, 'window']);
  assert.equal(dayOf(s.window_start), '2026-03-10');
  assert.equal((await h.get(`/games/${g}`)).minutes, 120);
  assert.deepEqual((await h.get(`/stats/heatmap?year=2026&game_id=${g}`)).days, { '2026-03-10': 120 });
  assert.equal(await clockHours(g), 0, 'not in the hours of the day you play');
  await h.post('/sessions', { game_id: g, minutes: 60, started_at: local(2026, 3, 11, 20, 0) });
  assert.equal(await clockHours(g), 60, 'play with a time is');
  assertInvariants(h);
});

test('it stays on its day and in order, however long, and never runs into the future', async () => {
  const g = await addGame(h, 'Celeste');
  const long = await onDay(g, '2026-02-20', 900);
  const today = await onDay(g, '2026-03-18', 14 * 60);
  assert.ok(today.window_end <= NOW, 'today: over by now');
  assert.deepEqual((await h.get(`/stats/heatmap?year=2026&game_id=${g}`)).days, { '2026-02-20': 900, '2026-03-18': 840 });
  assert.deepEqual((await h.get(`/sessions?game_id=${g}`)).items.map((x) => x.id), [today.id, long.id]);
  assert.equal(dayOf((await h.get(`/games/${g}`)).entries[0].last_played_at), '2026-03-18');
});

test('twelve hours or more on a day are that day’s, wherever the day is named', async () => {
  const g = await addGame(h, 'Factorio');
  await onDay(g, '2026-03-01', 30);
  for (const [day, minutes] of [['2026-03-04', 720], ['2026-03-05', 900], ['2026-03-06', 1440]]) {
    const s = await onDay(g, day, minutes);
    const game = await h.get(`/games/${g}`);
    assert.equal(dayOf(game.entries[0].last_played_at), day, 'last played');
    assert.equal(game.story.chapters.find((c) => c.id === 'played').parts.find((p) => p.d).d, day, 'the longest');
    assert.equal((await h.get(`/stats/heatmap?year=2026&game_id=${g}`)).days[day], minutes);
    assert.equal(s.window_end - s.window_start, minutes * MIN - 1);
  }
  await h.post('/import', { games: [{ title: 'Satisfactory', platform: 'switch', playtime_minutes: 930, sessions: [{ date: '2026-03-04', minutes: 900 }, { date: '2026-03-01', minutes: 30 }] }] });
  const file = (await h.get('/games?q=satisfactory')).items[0].id;
  assert.equal((await h.get(`/games/${file}`)).story.chapters.find((c) => c.id === 'played').parts.find((p) => p.d).d, '2026-03-04');
  assertInvariants(h);
});

test('a time added later makes it exact; one of the two is enough', async () => {
  const g = await addGame(h, 'Tunic');
  const [a, b] = [await onDay(g, '2026-03-10', 120), await onDay(g, '2026-03-11', 45)];
  const eight = local(2026, 3, 10, 20, 0);
  const s = await h.call('PATCH', `/sessions/${a.id}`, { started_at: eight }).then((r) => r.body);
  assert.deepEqual([s.started_at, s.ended_at, s.precise, s.day_confirmed, s.confidence], [eight, eight + 2 * HOUR, true, undefined, 'exact']);
  assert.equal(await clockHours(g), 120);
  const nine = local(2026, 3, 11, 21, 0);
  const t = await h.call('PATCH', `/sessions/${b.id}`, { ended_at: nine }).then((r) => r.body);
  assert.deepEqual([t.started_at, t.ended_at], [nine - 45 * MIN, nine]);
  assertInvariants(h);
});

test('a note or other minutes leave it on its day without a time', async () => {
  const g = await addGame(h, 'Inside');
  const { id } = await onDay(g, '2026-03-10', 60);
  await h.call('PATCH', `/sessions/${id}`, { note: 'with Sam' });
  const s = await h.call('PATCH', `/sessions/${id}`, { minutes: 1200 }).then((r) => r.body);
  assert.deepEqual([s.minutes, s.note, s.started_at, s.day_confirmed], [1200, 'with Sam', null, true]);
  assert.deepEqual((await h.get(`/stats/heatmap?year=2026&game_id=${g}`)).days, { '2026-03-10': 1200 });
  const day = await onDay(g, '2026-03-18', 60);
  assert.equal((await h.call('PATCH', `/sessions/${day.id}`, { minutes: 20 * 60 })).status, 400, 'more than today has had so far');
  assertInvariants(h);
});

test('logged twice, the preview says the day and no time', async () => {
  const g = await addGame(h, 'Gris');
  await onDay(g, '2026-03-10', 60);
  const again = await h.post('/sessions?dry_run=1', { game_id: g, minutes: 90, date: '2026-03-10' });
  assert.deepEqual(again.already.map((x) => [x.minutes, dayOf(x.started_at), x.day_confirmed]), [[60, '2026-03-10', true]]);
  assert.equal((await h.post('/sessions?dry_run=1', { game_id: g, minutes: 90, date: '2026-03-11' })).already, undefined);
});

test('the calendar link has it all day, and a capture taken at noon is no proof of it', async () => {
  const g = await addGame(h, 'Okami');
  await onDay(g, '2026-03-10', 60);
  const event = calendarFeed(h.db, NOW).split('BEGIN:VEVENT').find((e) => e.includes('Okami'));
  assert.match(event, /DTSTART;VALUE=DATE:20260310\r\n/);
  assert.match(event, /Time of day not known/);
  const span = captureCatalog(h.db, { spans: true }).spans.find((x) => x.id === g);
  assert.equal(span.reason, 2, 'a day, not a session');
});

test('a session in a file of yours that has only a date is the same', async () => {
  const file = { games: [{ title: 'Zelda: TotK', platform: 'switch', playtime_minutes: 9000,
    sessions: [{ date: '2026-03-01', minutes: 120 }, { started_at: '2026-03-02T20:00:00', minutes: 60 }] }] };
  await h.post('/import', file);
  const g = (await h.get('/games?q=zelda')).items[0].id;
  const read = async () => (await h.get(`/sessions?game_id=${g}&source=import`)).items.map((x) => [dayOf(x.window_start), x.minutes, x.precise, x.day_confirmed]);
  assert.deepEqual(await read(), [['2026-03-02', 60, true, undefined], ['2026-03-01', 120, false, true]]);
  assert.equal(await clockHours(g), 60);
  await h.post('/import', file);
  assert.equal((await read()).length, 2, 'and is known again');
  const { id } = (await h.get(`/sessions?game_id=${g}&source=import`)).items[1];
  const s = await h.call('PATCH', `/sessions/${id}`, { started_at: local(2026, 3, 1, 19, 0) }).then((r) => r.body);
  assert.deepEqual([s.precise, s.ended_at], [true, local(2026, 3, 1, 21, 0)]);
  assertInvariants(h);
});

test('deleted or undone, the last play is the one before', async () => {
  const g = await addGame(h, 'Limbo');
  const last = async () => dayOf((await h.get(`/games/${g}`)).entries[0].last_played_at);
  await onDay(g, '2026-03-02', 60);
  const s = await onDay(g, '2026-03-10', 60);
  assert.equal(await last(), '2026-03-10');
  await h.call('DELETE', `/sessions/${s.id}`);
  assert.equal(await last(), '2026-03-02');
  const t = await onDay(g, '2026-03-12', 30);
  await h.post(`/changes/${t.change.id}/undo`, {});
  assert.equal(await last(), '2026-03-02');
  assertInvariants(h);
});

test('taken out of the charts and moved with an export, it still claims no time', async () => {
  const g = await addGame(h, 'Outer Wilds');
  const s = await onDay(g, '2026-03-10', 60);
  await h.call('PATCH', `/sessions/${s.id}`, { kind: 'baseline' });
  const file = await h.get('/export?format=json');
  const there = await startApp();
  try {
    await there.post('/import', file);
    const id = (await there.get('/games?q=outer')).items[0].id;
    const [x] = (await there.get(`/sessions?kind=all&game_id=${id}`)).items;
    assert.deepEqual([x.kind, x.minutes, x.started_at, x.day_confirmed, dayOf(x.window_start)], ['baseline', 60, null, true, '2026-03-10']);
  } finally { there.close(); }
});
