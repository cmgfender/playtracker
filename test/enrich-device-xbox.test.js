// On the phone an Xbox run read up to 105 titles, a request of a second or more each, and saved them
// only at its end: an app opened for less than two minutes at a time never kept one. Small runs there,
// each saved, one after the other while the hour's requests last, and none while the app is away.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService, DEVICE_XBOX_ENRICH, HOUR } from '../src/services/sync.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const NOW = Date.UTC(2026, 11, 28, 15, 5);
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const reply = { achievements: [{ id: '1', name: 'First', progressState: 'Achieved', progression: { timeUnlocked: '2026-10-01T12:00:00Z' }, rewards: [{ type: 'Gamerscore', value: '10' }] }] };

/** A library of `n` imported Xbox titles, with Xbox answering; the clock and timers are the test's. */
async function library(n, { onDevice = true, dvr = () => json({ values: [] }), title = () => json(reply), limit = '150' } = {}, run) {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW });
  const db = openDb(':memory:');
  const svc = new SyncService({ db, settings: new Settings(db), log: quiet, onDevice });
  const acc = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state, last_sync_at) VALUES ('xbox', 'me', 0, ?, ?, ?)")
    .run(JSON.stringify({ api_key: 'k', hourly_limit: limit }), JSON.stringify({ xuid: '2533', ach_fix: 99 }), NOW).lastInsertRowid);
  for (let i = 1; i <= n; i++) {
    const g = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)').run(`Game ${i}`, `game ${i}`).lastInsertRowid);
    db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at) VALUES (?, ?, 'xbox', ?, ?, ?, ?, 0)")
      .run(acc, g, String(1000 + i), `Game ${i}`, 100 + i, 100 + i);
  }
  const asked = { dvr: 0, titles: 0 };
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/dvr/')) { asked.dvr++; return dvr(String(url)); }
    asked.titles++;
    return title(svc, asked.titles);
  };
  const saved = () => db.prepare('SELECT COUNT(*) n FROM entries WHERE enriched_at IS NOT NULL AND ach_v > 0').get().n;
  /** Let promises and the timers between requests run for `ms`. */
  const pass = async (ms) => {
    for (let t = 0; t < ms; t += 500) { mock.timers.tick(500); for (let i = 0; i < 25; i++) await new Promise((r) => setImmediate(r)); }
  };
  try { await run({ db, svc, acc, asked, saved, pass }); } finally {
    svc.stop();
    globalThis.fetch = real;
    mock.timers.reset();
  }
}

test('on the phone Xbox titles are saved ten at a time, and the next ten follow by themselves', async () => {
  await library(35, {}, async ({ svc, acc, asked, saved, pass }) => {
    svc.enrich(acc);
    await pass(16_000);
    assert.equal(saved(), DEVICE_XBOX_ENRICH, 'kept, though the app may be closed now');
    await pass(60_000);
    assert.equal(saved(), 35, 'the rest, while the app stays open');
    assert.equal(asked.titles, 35, 'none asked twice');
    assert.equal(asked.dvr, 2, 'screenshots and clips are asked for once, not in every run');
  });
});

test('capture times still date a title read in a later run', async () => {
  const at = '2026-09-03T10:00:00.000Z';
  const dvr = (url) => json({ values: url.includes('screenshots') ? [{ titleId: 1001, captureDate: at }] : [] });
  await library(25, { dvr }, async ({ db, svc, acc, pass }) => {
    svc.enrich(acc); // most hours first: Game 1 comes last
    await pass(70_000);
    assert.ok(JSON.parse(db.prepare("SELECT hist FROM entries WHERE ext_id = '1001'").get().hist).anchors.includes(Date.parse(at)));
  });
});

test('screenshots that cannot be read are not asked for again in every run', async () => {
  await library(25, { dvr: () => new Response('{}', { status: 500 }) }, async ({ svc, acc, asked, saved, pass }) => {
    svc.enrich(acc);
    await pass(80_000);
    assert.equal(saved(), 25);
    assert.equal(asked.dvr, 2);
  });
});

test('leaving the app ends a run and keeps what it read; coming back goes on', async () => {
  const title = (svc, n) => { if (n === 4) svc.setPresencePaused(true); return json(reply); };
  await library(8, { title }, async ({ svc, acc, asked, saved, pass }) => {
    svc.maintenance = () => svc.kickAchievements(); // (what start() sets)
    svc.enrich(acc);
    await pass(20_000);
    assert.equal(saved(), 4);
    await pass(60_000);
    assert.equal(asked.titles, 4, 'nothing is read while the app is away');
    svc.setPresencePaused(false);
    await pass(40_000);
    assert.equal(saved(), 8);
  });
});

for (const onDevice of [true, false]) {
  test(`${onDevice ? 'phone' : 'server'}: with the hour's requests spent, reading goes on in the next hour`, async () => {
    await library(30, { onDevice, limit: '20' }, async ({ svc, acc, asked, saved, pass }) => {
      svc.enrich(acc);
      await pass(60_000);
      const first = saved();
      assert.equal(first, 12, '20 an hour, 6 kept for syncs, 2 for screenshots and clips');
      await pass(HOUR - 10 * 60_000);
      assert.equal(asked.titles, first, 'the rest of the hour is left to syncs');
      await pass(2 * HOUR);
      assert.equal(saved(), 30);
    });
  });
}

test('on the phone achievements left over from an older version are read ten at a time too', async () => {
  await library(25, {}, async ({ db, svc, acc, saved, pass }) => {
    db.prepare('UPDATE entries SET enriched_at = ?').run(NOW);
    svc.enrich(acc);
    await pass(14_000);
    assert.equal(saved(), DEVICE_XBOX_ENRICH);
    await pass(45_000);
    assert.equal(saved(), 25);
  });
});
