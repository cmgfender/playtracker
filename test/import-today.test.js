// A file's session with only a date is known by its noon. Read before noon, "today" lay ahead: the session was
// left out and its day lost. It is placed in the day so far now, and the same file read again, at any hour and
// on any later day, must find it there and never count it twice.
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { clock, guardNetwork, restoreNetwork, startApp, addGame, assertInvariants } from './suite/helpers/sessions-stats-harness.js';

const ZONES = ['America/New_York', 'UTC', 'Pacific/Auckland', 'Asia/Kolkata', 'America/St_Johns'];
const home = process.env.TZ;
const apps = [];
before(() => guardNetwork());
afterEach(() => { for (const h of apps.splice(0)) h.close(); });
after(() => { clock.uninstall(); restoreNetwork(); if (home === undefined) delete process.env.TZ; else process.env.TZ = home; });

const at = (day, time) => clock.set(new Date(`${day}T${time}:00`).getTime());
async function library(day, time, zone = 'America/New_York') {
  process.env.TZ = zone;
  clock.install(Date.now());
  at(day, time);
  const h = await startApp();
  apps.push(h);
  return h;
}
const TODAY = '2027-01-01';
const file = (sessions, more = {}) => ({ games: [{ title: 'Hades', platform: 'switch', sessions, ...more }] });
const today = (minutes, day = TODAY) => ({ date: day, minutes });
const load = (h, body) => h.post('/import', body);
const id = async (h) => (await h.get('/games?q=hades')).items[0].id;
/** Everything a second import could count twice. */
async function counted(h) {
  const g = await id(h);
  const played = (await h.get(`/sessions?game_id=${g}`)).items.filter((s) => s.kind !== 'baseline');
  return {
    total: (await h.get(`/games/${g}`)).minutes,
    all: (await h.get('/stats/lifetime')).total_minutes,
    days: (await h.get(`/stats/heatmap?year=${TODAY.slice(0, 4)}&game_id=${g}`)).days,
    sessions: played.map((s) => s.minutes).sort((a, b) => a - b),
  };
}
/** The file again: later that morning, after noon, in the evening, and on later days. */
const LATER = [[TODAY, '09:00'], [TODAY, '11:59'], [TODAY, '12:00'], [TODAY, '13:31'], [TODAY, '23:58'], ['2027-01-02', '00:01'], ['2027-01-02', '09:00'], ['2027-03-20', '10:00']];
async function again(h, body, want, times = LATER) {
  for (const [day, time] of times) {
    at(day, time);
    const r = await load(h, body);
    assert.deepEqual([r.sessions, r.kept_sessions, r.skipped_sessions], [0, undefined, undefined], `${day} ${time}`);
    assert.deepEqual(await counted(h), want, `${day} ${time}`);
    assertInvariants(h, `${day} ${time}`);
  }
}

for (const zone of ZONES) for (const total of [undefined, 900]) {
  test(`${zone}, ${total ? 'with' : 'without'} a total: today read at 9 AM keeps its day, and is counted once ever after`, async () => {
    const h = await library(TODAY, '09:00', zone);
    const body = file([today(90)], total ? { playtime_minutes: total } : {});
    const r = await load(h, body);
    assert.deepEqual([r.sessions, r.skipped_sessions], [1, undefined]);
    const want = await counted(h);
    assert.deepEqual([want.total, want.all, want.sessions, want.days[TODAY]], [total || 90, total || 90, [90], 90]);
    const [s] = (await h.get(`/sessions?game_id=${await id(h)}`)).items.filter((x) => x.minutes === 90);
    assert.deepEqual([s.started_at, s.ended_at, s.day_confirmed], [null, null, true], 'no time is claimed');
    assert.ok(s.window_end <= clock.now, 'over by now');
    if (total) {
      at('2027-01-02', '09:00');
      await load(h, body);
      assert.deepEqual(await counted(h), want);
    } else await again(h, body, want);
  });
}

test('with a total, every later reading leaves the hours alone', async () => {
  const h = await library(TODAY, '09:00');
  const body = file([today(90), today(200, '2025-08-02')], { playtime_minutes: 900 });
  await load(h, body);
  await again(h, body, await counted(h));
});

test('two sessions of one day, and a newer file with one more', async () => {
  const h = await library(TODAY, '09:00');
  await load(h, file([today(90), today(30)]));
  const both = await counted(h);
  assert.deepEqual([both.total, both.sessions, both.days], [120, [30, 90], { [TODAY]: 120 }]);
  await again(h, file([today(90), today(30)]), both, LATER.slice(0, 5));
  at('2027-01-02', '09:00');
  const r = await load(h, file([today(90), today(30), today(45, '2027-01-02')]));
  assert.equal(r.sessions, 1);
  const want = { total: 165, all: 165, days: { [TODAY]: 120, '2027-01-02': 45 }, sessions: [30, 45, 90] };
  assert.deepEqual(await counted(h), want);
  await again(h, file([today(90), today(30), today(45, '2027-01-02')]), want, LATER.slice(6));
});

test('the same game twice in one file is one session', async () => {
  const h = await library(TODAY, '09:00');
  const { games: [g] } = file([today(90)]);
  await load(h, { games: [g, g] });
  assert.deepEqual((await counted(h)).sessions, [90]);
});

test('a day that has no room for it yet is left out and said, then added once', async () => {
  const h = await library(TODAY, '00:40');
  const body = file([today(60)]);
  assert.deepEqual([(await load(h, body)).skipped_sessions, (await load(h, body)).sessions], [1, 0]);
  at(TODAY, '08:00');
  assert.equal((await load(h, body)).sessions, 1);
  await again(h, body, await counted(h));
  assert.equal((await counted(h)).total, 60);
});

test('tomorrow is still the future', async () => {
  const h = await library(TODAY, '23:58');
  assert.equal((await load(h, file([today(3, '2027-01-02')]))).skipped_sessions, 1);
});

test('fourteen hours yesterday, read just after midnight, stay yesterday’s', async () => {
  const h = await library('2027-01-02', '01:00');
  const body = file([today(840)]);
  await load(h, body);
  const want = await counted(h);
  assert.deepEqual([want.days, want.total], [{ [TODAY]: 840 }, 840]);
  await again(h, body, want, LATER.slice(6));
});

test('changed or deleted by you, it stays so', async () => {
  for (const change of ['minutes', 'time', 'delete']) {
    const h = await library(TODAY, '09:00');
    const body = file([today(90)]);
    await load(h, body);
    const [s] = (await h.get(`/sessions?game_id=${await id(h)}`)).items;
    if (change === 'minutes') await h.patch(`/sessions/${s.id}`, { minutes: 40 });
    else if (change === 'time') await h.patch(`/sessions/${s.id}`, { started_at: clock.now - 80 * 60_000, ended_at: clock.now - 20 * 60_000, minutes: 60 });
    else await h.del(`/sessions/${s.id}`);
    const want = await counted(h);
    assert.deepEqual(want.sessions, { minutes: [40], time: [60], delete: [] }[change]);
    for (const [day, time] of LATER) {
      at(day, time);
      assert.equal((await load(h, body)).sessions, 0, `${change} ${day} ${time}`);
      assert.deepEqual(await counted(h), want, `${change} ${day} ${time}`);
    }
  }
});

test('deleted and put back, it is one session', async () => {
  const h = await library(TODAY, '09:00');
  const body = file([today(90)]);
  await load(h, body);
  const want = await counted(h);
  const [s] = (await h.get(`/sessions?game_id=${await id(h)}`)).items;
  const { change } = await h.del(`/sessions/${s.id}`);
  assert.equal((await counted(h)).total, 0);
  await h.post(`/changes/${change.id}/undo`);
  assert.deepEqual(await counted(h), want);
  await again(h, body, want);
});

test('a copy an account already counts gets nothing from it, at any hour', async () => {
  const h = await library(TODAY, '08:00');
  await load(h, file([], { playtime_minutes: 600 }));
  // (the same copy as an account's: tracked since this morning)
  const { lastInsertRowid } = h.db.prepare("INSERT INTO accounts(platform, name, created_at) VALUES ('switch', 'Mine', ?)").run(clock.now);
  h.db.prepare("UPDATE entries SET account_id = ?, ext_id = 'hades', first_seen_at = ?").run(lastInsertRowid, clock.now);
  const want = await counted(h);
  for (const [day, time] of LATER) {
    at(day, time);
    const r = await load(h, file([today(90)], { playtime_minutes: 600 }));
    assert.deepEqual([r.merged_synced, r.sessions, r.sessions_restored], [1, 0, 0], `${day} ${time}`);
    assert.deepEqual(await counted(h), want, `${day} ${time}`);
  }
});

test('its export comes back whole, and then knows the first file too', async () => {
  const h = await library(TODAY, '09:00');
  const body = file([today(90)]);
  await load(h, body);
  const want = await counted(h);
  const saved = await h.get('/export');
  await again(h, saved, want);
  const b = await library(TODAY, '09:30');
  await load(b, saved);
  assert.deepEqual(await counted(b), want);
  for (const [day, time] of LATER.slice(1)) {
    at(day, time);
    for (const f of [body, saved]) assert.equal((await load(b, f)).sessions, 0, `${day} ${time}`);
    assert.deepEqual(await counted(b), want, `${day} ${time}`);
  }
});

test('one you logged yourself that day is the same session, whenever either is read', async () => {
  for (const kind of ['day', 'time']) for (const first of kind === 'day' ? ['09:00', '23:00'] : ['09:00']) {
    const h = await library(TODAY, '09:00');
    const g = await addGame(h, 'Hades');
    await h.post('/sessions', kind === 'day' ? { game_id: g, minutes: 90, date: TODAY } : { game_id: g, minutes: 90, ended_at: clock.now - 60_000 });
    const body = { games: [{ title: 'Hades', sessions: [today(90)] }] };
    at(TODAY, first);
    await load(h, body);
    const want = await counted(h);
    assert.deepEqual([want.total, want.sessions], [90, [90]], `${kind} ${first}`);
    await again(h, body, want, LATER.slice(4));
  }
});
