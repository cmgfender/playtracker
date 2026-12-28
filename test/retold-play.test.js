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
