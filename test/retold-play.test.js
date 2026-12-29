// A new game's first evening reaches Home Assistant's sensor before the account it was played on is
// read (live presence off, or an account that has none). Both counted it: 45 minutes were 90.
process.env.TZ = 'America/New_York';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, guardNetwork, restoreNetwork, local, startApp, MIN, HOUR, DAY } from './suite/helpers/sessions-stats-harness.js';
import { providers } from '../src/providers/index.js';

const T = local(2026, 11, 3, 20, 0);
const was = { ha: providers.homeassistant.fetchLibrary, steam: providers.steam.fetchLibrary, enrich: providers.steam.enrich };
before(() => { guardNetwork(); clock.install(T); providers.steam.enrich = undefined; });
after(() => { providers.homeassistant.fetchLibrary = was.ha; providers.steam.fetchLibrary = was.steam; providers.steam.enrich = was.enrich; clock.uninstall(); restoreNetwork(); });

/** Steam without live presence, and a sensor that tells of the same evening. */
async function home() {
  clock.set(T - DAY);
  const h = await startApp({});
  const add = (platform) => Number(h.db.prepare("INSERT INTO accounts(platform, name, config, state, created_at, enabled) VALUES (?, ?, '{\"presence\":\"off\"}', '{}', ?, 1)").run(platform, platform, T - 2 * DAY).lastInsertRowid);
  const ids = { steam: add('steam'), ha: add('homeassistant') };
  let library = [{ extId: '1', title: 'Braid', playtimeMin: 100, lastPlayedAt: T - 9 * DAY }]; let told = [];
  providers.steam.fetchLibrary = async () => ({ items: library });
  providers.homeassistant.fetchLibrary = async () => ({ items: told });
  const sync = (who, at) => { clock.set(at); return h.inst.app.sync.sync(ids[who]); };
  const steam = (minutes, last) => { library = [library[0], { extId: '2', title: 'Hades', playtimeMin: minutes, lastPlayedAt: last }]; };
  const sensor = (...plays) => { told = [{ extId: 'hades', title: 'Hades', playtimeMin: plays.reduce((n, [a, z]) => n + (z - a) / MIN, 0), sessions: plays.map(([start, end]) => ({ key: String(start), start, end, minutes: Math.round((end - start) / MIN) })) }]; };
  const plays = () => h.db.prepare("SELECT e.platform p, s.started_at a, s.minutes m, s.id FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.kind = 'play' ORDER BY s.started_at, e.platform").all().map((x) => ({ ...x }));
  const total = () => h.db.prepare("SELECT SUM(e.playtime_min) m FROM entries e JOIN games g ON g.id = e.game_id WHERE g.title = 'Hades' AND e.excluded = 0").get().m;
  await sync('steam', T - DAY); await sync('ha', T - DAY + MIN);
  return { h, sync, steam, sensor, plays, total };
}

test('a first evening the sensor told of first is counted once, and Undo brings it back for good', async () => {
  const t = await home();
  try {
    t.sensor([T, T + 45 * MIN]); await t.sync('ha', T + 50 * MIN);
    assert.deepEqual(t.plays().map((x) => [x.p, x.m]), [['homeassistant', 45]]);
    t.steam(44, T); await t.sync('steam', T + 80 * MIN);
    assert.deepEqual(t.plays().map((x) => [x.p, x.a, x.m]), [['steam', T, 44]], 'Steam\'s own session stands');
    assert.equal(t.total(), 44);
    await t.sync('ha', T + 90 * MIN);
    assert.equal(t.total(), 44, 'the sensor does not tell it again');
    const [change] = (await t.h.get('/changes')).items ?? (await t.h.get('/changes'));
    assert.equal(change.kind, 'duplicate_play');
    await t.h.post(`/changes/${change.id}/undo`);
    assert.equal(t.total(), 89);
    t.steam(74, T + 3 * HOUR); await t.sync('steam', T + 4 * HOUR);
    assert.deepEqual(t.plays().map((x) => [x.p, x.m]), [['homeassistant', 45], ['steam', 44], ['steam', 30]], 'what you brought back stays');
  } finally { await t.h.close(); }
});

test('another evening, or one you wrote a note on, stays', async () => {
  const t = await home();
  try {
    const at = [T - 5 * HOUR, T - 3 * HOUR, T];
    t.sensor(...at.map((x) => [x, x + 45 * MIN])); await t.sync('ha', T + 50 * MIN);
    const [, , last] = t.plays();
    await t.h.patch(`/sessions/${last.id}`, { note: 'With Sam' });
    t.steam(45, T); await t.sync('steam', T + 80 * MIN);
    assert.deepEqual(t.plays().map((x) => [x.p, x.a]), [['homeassistant', at[0]], ['homeassistant', at[1]], ['homeassistant', T], ['steam', T]]);
  } finally { await t.h.close(); }
});

/** Home Assistant told of ten evenings; then Steam is linked, its library already holding the game. */
async function linkedLater({ minutes, last = 9, told = 10, first = 60, edit = null }) {
  clock.set(T - DAY);
  const h = await startApp({});
  const add = (platform) => Number(h.db.prepare("INSERT INTO accounts(platform, name, config, state, created_at, enabled) VALUES (?, ?, '{\"presence\":\"off\"}', '{}', ?, 1)").run(platform, platform, clock.now).lastInsertRowid);
  const at = Array.from({ length: told }, (_, i) => T + i * 6 * DAY);
  const ha = add('homeassistant');
  let library = [{ extId: '2', title: 'Hades', playtimeMin: minutes, lastPlayedAt: at[last] + HOUR }];
  providers.steam.fetchLibrary = async () => ({ items: library });
  providers.homeassistant.fetchLibrary = async (account, ctx) => ({ items: ctx.elsewhere('Hades') ? [] : [{ extId: 'hades', title: 'Hades', playtimeMin: 60 * (told - 1) + first, sessions: at.filter((x) => x < clock.now).map((x) => ({ key: String(x), start: x, end: x + (x === at[0] ? first : 60) * MIN, minutes: x === at[0] ? first : 60 })) }] });
  clock.set(at.at(-1) + 2 * HOUR); await h.inst.app.sync.sync(ha);
  if (edit) await edit(h);
  clock.set(at.at(-1) + 10 * DAY); const steam = add('steam');
  const sync = async (more = 0, played = null) => { if (more) library = [{ ...library[0], playtimeMin: library[0].playtimeMin + more, lastPlayedAt: played }]; await h.inst.app.sync.sync(steam); await h.inst.app.sync.sync(ha); };
  await sync();
  const copies = () => h.db.prepare(`SELECT e.platform p, e.playtime_min m, e.baseline_min b, (SELECT COUNT(*) FROM sessions s WHERE s.entry_id = e.id AND s.kind = 'play') n,
    (SELECT COALESCE(SUM(minutes), 0) FROM sessions s WHERE s.entry_id = e.id) all_min FROM entries e JOIN games g ON g.id = e.game_id WHERE g.title = 'Hades' ORDER BY e.platform`).all().map((x) => ({ ...x }));
  return { h, at, sync, copies };
}

test('an account linked after a tracker told of the game for months: its total holds those evenings', async () => {
  const t = await linkedLater({ minutes: 3000 });
  try {
    assert.deepEqual(t.copies(), [{ p: 'steam', m: 3000, b: 2400, n: 10, all_min: 3000 }], '50 hours, ten evenings of them at their real times');
    const plays = t.h.db.prepare("SELECT started_at a FROM sessions WHERE kind = 'play' ORDER BY started_at").all().map((x) => x.a);
    assert.deepEqual(plays, t.at);
    const rest = t.h.db.prepare("SELECT MAX(window_end) z FROM sessions WHERE source = 'inferred' AND kind = 'estimate'").get().z;
    assert.ok(rest <= t.at[0], 'the hours nobody watched are from before those evenings');
    await t.sync();
    assert.equal(t.copies()[0].m, 3000, 'nothing more on the next sync');
    const { items: [change] } = await t.h.get('/changes');
    assert.equal(change.kind, 'duplicate_play');
    await t.h.post(`/changes/${change.id}/undo`);
    assert.deepEqual(t.copies().map((x) => [x.p, x.m, x.n]), [['homeassistant', 600, 10], ['steam', 3000, 0]]);
    clock.set(clock.now + DAY); await t.sync(60, clock.now - 2 * HOUR);
    assert.deepEqual(t.copies().map((x) => [x.p, x.m]), [['homeassistant', 600], ['steam', 3060]], 'what you brought back stays');
  } finally { await t.h.close(); }
});

test('a tracker a few minutes over the account takes nothing extra, and new play goes on from the total', async () => {
  const t = await linkedLater({ minutes: 585 });
  try {
    assert.deepEqual(t.copies(), [{ p: 'steam', m: 585, b: 0, n: 10, all_min: 585 }]);
    clock.set(clock.now + DAY); await t.sync(60, clock.now - 2 * HOUR);
    assert.deepEqual(t.copies().map((x) => [x.p, x.m, x.n]), [['steam', 645, 11]]);
  } finally { await t.h.close(); }
});

test('play that can not be the account\'s own is left where it was', async () => {
  for (const [why, spec] of [['more than the account has', { minutes: 300 }], ['evenings after the account was last played', { minutes: 3000, last: 5 }]]) {
    const t = await linkedLater(spec);
    try { assert.deepEqual(t.copies().map((x) => [x.p, x.m, x.n]), [['homeassistant', 600, 10], ['steam', spec.minutes, 0]], why); } finally { await t.h.close(); }
  }
});

test('a note goes with its evening', async () => {
  const t = await linkedLater({ minutes: 3000, edit: async (h) => {
    const s = h.db.prepare("SELECT id FROM sessions WHERE kind = 'play' ORDER BY started_at LIMIT 1 OFFSET 3").get();
    await h.patch(`/sessions/${s.id}`, { note: 'With Sam' });
  } });
  try {
    assert.deepEqual(t.copies().map((x) => [x.p, x.m, x.n]), [['steam', 3000, 10]]);
    assert.equal(t.h.db.prepare("SELECT started_at a FROM sessions WHERE note = 'With Sam'").get().a, t.at[3]);
  } finally { await t.h.close(); }
});

for (const tie of [false, true]) test('one platform report and two players on separate sensors' + (tie ? ' with equally close clocks' : ''), async () => {
  const t = await home();
  try {
    const { db } = t.h;
    db.prepare("UPDATE accounts SET config = ? WHERE platform = 'homeassistant'").run(JSON.stringify({ sensors: 'sensor.first' }));
    const second = Number(db.prepare("INSERT INTO accounts(platform, name, config, created_at, enabled) VALUES ('homeassistant', 'Second', ?, ?, 1)").run(JSON.stringify({ sensors: 'sensor.second' }), T - DAY).lastInsertRowid);
    const start = tie ? T - MIN : T;
    t.sensor([start, start + 45 * MIN]); await t.sync('ha', T + 50 * MIN);
    t.sensor([T + MIN, T + 46 * MIN]); await t.h.inst.app.sync.sync(second);
    assert.equal(t.plays().length, 2);
    t.steam(45, T); await t.sync('steam', T + 80 * MIN);
    assert.equal(t.total(), tie ? 135 : 90, 'an ambiguous report must leave both sensor sessions alone');
    assert.ok(t.plays().some(x => x.p === 'homeassistant' && x.a === T + MIN));
  } finally { await t.h.close(); }
});

test('a partial counter reading cannot erase the longer sensor session', async () => {
  const t = await home();
  try {
    t.sensor([T, T + 45 * MIN]); await t.sync('ha', T + 50 * MIN);
    t.steam(23, T); await t.sync('steam', T + 80 * MIN);
    assert.deepEqual(t.plays().map(x => [x.p, x.m]), [['homeassistant', 45], ['steam', 23]]);
  } finally { await t.h.close(); }
});

for (const minutes of [539, 540, 542]) test('keep a short first play and its note when Steam reports ' + minutes + ' of 545 minutes', async () => {
  const t = await linkedLater({ minutes, first: 5, edit: async h => {
    const first = h.db.prepare("SELECT id FROM sessions WHERE kind = 'play' ORDER BY started_at LIMIT 1").get();
    await h.patch(`/sessions/${first.id}`, { note: 'With Grace' });
  } });
  try {
    const noted = () => t.h.db.prepare("SELECT started_at, minutes FROM sessions WHERE note = 'With Grace'").get();
    assert.deepEqual(t.copies(), [{ p: 'steam', m: minutes, b: 0, n: 10, all_min: minutes }]);
    assert.deepEqual({ ...noted() }, { started_at: t.at[0], minutes: 5 });
    const { items: [change] } = await t.h.get('/changes');
    await t.h.post(`/changes/${change.id}/undo`);
    assert.deepEqual(t.copies().map(x => [x.p, x.m]), [['homeassistant', 545], ['steam', minutes]]);
    assert.deepEqual({ ...noted() }, { started_at: t.at[0], minutes: 5 });
  } finally { await t.h.close(); }
});

test('leave both copies when the only sitting has an edited time and cannot fit', async () => {
  const t = await linkedLater({ minutes: 58, told: 1, last: 0, edit: async h => {
    const s = h.db.prepare("SELECT id FROM sessions WHERE kind = 'play'").get();
    await h.patch(`/sessions/${s.id}`, { started_at: T - HOUR, ended_at: T });
  } });
  try {
    assert.deepEqual(t.copies().map(x => [x.p, x.m]), [['homeassistant', 60], ['steam', 58]]);
    assert.equal(t.h.db.prepare("SELECT started_at FROM sessions WHERE kind = 'play'").get().started_at, T - HOUR);
  } finally { await t.h.close(); }
});

for (const balance of [45, 120, 3000]) test('one Steam sign-in after two sensor accounts played the same game, ' + balance + ' minutes', async () => {
  clock.set(T - DAY);
  const h = await startApp({});
  try {
    const add = (platform, name) => Number(h.db.prepare("INSERT INTO accounts(platform, name, config, state, created_at, enabled) VALUES (?, ?, ?, '{}', ?, 1)")
      .run(platform, name, JSON.stringify({ presence: 'off', sensors: 'sensor.' + name }), clock.now).lastInsertRowid);
    const a = add('homeassistant', 'ann');
    const b = add('homeassistant', 'bob');
    providers.homeassistant.fetchLibrary = async account => {
      const start = T + (account.id === a ? 0 : MIN);
      return { items: [{ extId: 'hades', title: 'Hades', playtimeMin: 45, sessions: [{ key: 'hades-' + start, start, end: start + 45 * MIN, minutes: 45 }] }] };
    };
    providers.steam.fetchLibrary = async () => ({ items: [{ extId: '2', title: 'Hades', playtimeMin: balance, lastPlayedAt: T + HOUR }] });
    clock.set(T + 2 * HOUR);
    for (const who of [a, b]) await h.inst.app.sync.sync(who);
    const players = () => h.db.prepare("SELECT e.account_id a, s.minutes m FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.kind = 'play' ORDER BY a").all().map(x => [x.a, x.m]);
    assert.deepEqual(players(), [[a, 45], [b, 45]]);
    clock.set(T + DAY);
    const steam = add('steam', 'Steam');
    await h.inst.app.sync.sync(steam);
    clock.set(T + 2 * DAY);
    await h.inst.app.sync.sync(steam);
    assert.deepEqual(players(), [[a, 45], [b, 45]], 'a total alone cannot tell which person played on Steam');
  } finally { await h.close(); }
});

const HADES = (t) => t.plays().map((x) => [x.p, x.m]);
/** The sensor tells of 45 minutes, then Steam reports the sitting as its counter grows. */
async function inParts(t, ...reads) {
  t.sensor([T, T + 45 * MIN]); await t.sync('ha', T + 46 * MIN);
  let at = T + 48 * MIN;
  for (const minutes of reads) { t.steam(minutes, T); await t.sync('steam', at); at += 15 * MIN; }
  await t.sync('ha', at);
}

for (const reads of [[23, 45], [15, 45], [30, 44], [40, 45], [10, 25, 45], [33, 42, 43]]) test('a sitting Steam reports in parts (' + reads.join(', ') + ') is counted once', async () => {
  const t = await home();
  try {
    await inParts(t, ...reads);
    assert.ok(HADES(t).every(([p]) => p === 'steam'), JSON.stringify(HADES(t)));
    assert.ok(Math.abs(t.total() - reads.at(-1)) <= 2, String(t.total()));
    assert.equal(t.h.db.prepare("SELECT COUNT(*) n FROM entries WHERE json_extract(hist, '$.told_parts') IS NOT NULL").get().n, 0, 'nothing is left waiting');
  } finally { await t.h.close(); }
});

test('parts that do not add up leave the sensor\'s session, also with a later evening', async () => {
  const t = await home();
  try {
    await inParts(t, 15, 30);
    assert.ok(HADES(t).some(([p, m]) => p === 'homeassistant' && m === 45));
    t.steam(90, T + DAY); await t.sync('steam', T + DAY + 80 * MIN);
    assert.ok(HADES(t).some(([p, m]) => p === 'homeassistant' && m === 45), 'another evening is no part of it');
  } finally { await t.h.close(); }
});

test('Undo after the parts added up keeps the sensor\'s session for good', async () => {
  const t = await home();
  try {
    await inParts(t, 23, 45);
    const [change] = (await t.h.get('/changes')).items ?? (await t.h.get('/changes'));
    assert.equal(change.kind, 'duplicate_play');
    await t.h.post(`/changes/${change.id}/undo`);
    for (const [i, minutes] of [60, 95, 140].entries()) { t.steam(minutes, T); await t.sync('steam', T + (150 + i * 50) * MIN); }
    assert.ok(HADES(t).some(([p, m]) => p === 'homeassistant' && m === 45), JSON.stringify(HADES(t)));
  } finally { await t.h.close(); }
});

test('a note written while the rest is awaited keeps the sensor\'s session', async () => {
  const t = await home();
  try {
    await inParts(t, 23);
    await t.h.patch(`/sessions/${t.plays().find((x) => x.p === 'homeassistant').id}`, { note: 'With Sam' });
    t.steam(45, T); await t.sync('steam', T + 110 * MIN);
    assert.ok(HADES(t).some(([p]) => p === 'homeassistant'));
  } finally { await t.h.close(); }
});
