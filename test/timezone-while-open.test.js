// A phone lands in another time zone with Vestigo still open. Sessions and new play follow the new
// clock at once; the days old play is counted on used to wait for the next start.
process.env.TZ = 'America/New_York';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, guardNetwork, restoreNetwork, startApp } from './suite/helpers/sessions-stats-harness.js';
import { rebuildRollups } from '../src/services/rollup.js';

before(() => { guardNetwork(); clock.install(Date.UTC(2026, 9, 12, 16)); });
after(() => { process.env.TZ = 'America/New_York'; clock.uninstall(); restoreNetwork(); });

test('every page counts play on the days of the zone the phone is in, without a restart', async () => {
  process.env.TZ = 'America/New_York';
  const h = await startApp({});
  try {
    const g = await h.post('/games', { title: 'Zone game', platform: 'pc' });
    // 9 PM on October 9 in New York: 2 AM on the 10th in London, 2 PM on the 10th in Auckland
    await h.post('/sessions', { game_id: g.id, minutes: 60, started_at: Date.UTC(2026, 9, 10, 1) });
    const days = async () => (await h.get('/stats/heatmap?year=2026')).days;
    const rows = () => h.db.prepare('SELECT rowid id, session_id, day, minutes FROM play_days ORDER BY session_id, day').all().map((x) => ({ ...x }));
    const hours = () => h.db.prepare('SELECT day, hour FROM play_hours').all().map((x) => `${x.day} ${x.hour}`);
    assert.deepEqual(await days(), { '2026-10-09': 60 });

    process.env.TZ = 'Europe/London';
    assert.deepEqual(await days(), { '2026-10-10': 60 });
    assert.deepEqual(hours(), ['2026-10-10 2']);
    assert.equal(h.db.prepare("SELECT value FROM settings WHERE key = 'rollup_tz'").get().value.replaceAll('"', ''), 'Europe/London', 'the next start has nothing to do');
    // play logged there sits on the same day as the play it followed
    await h.post('/sessions', { game_id: g.id, minutes: 30, started_at: Date.UTC(2026, 9, 10, 2, 30) });
    assert.deepEqual(await days(), { '2026-10-10': 90 });

    process.env.TZ = 'Pacific/Auckland';
    assert.deepEqual(await days(), { '2026-10-10': 90 });
    assert.deepEqual(hours().sort(), ['2026-10-10 14', '2026-10-10 15']);

    process.env.TZ = 'America/New_York';
    assert.deepEqual(await days(), { '2026-10-09': 90 });
    const kept = rows();
    await days();
    assert.deepEqual(rows(), kept, 'nothing is done again while the zone stays');
    rebuildRollups(h.db);
    assert.deepEqual(rows().map(({ id, ...x }) => x), kept.map(({ id, ...x }) => x), 'the same days a restart would count');
  } finally { await h.close(); }
});
