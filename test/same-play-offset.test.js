// Bug scan 4 (Dec 2026): proved first, kept fixed here.
process.env.TZ = 'America/New_York';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, setPlatform, steamWorld, HOUR, DAY } from './suite/helpers/history-harness.js';

test('"Same play?" answered with the account\'s hours after a few syncs: no phantom session afterwards', async () => {
  guardNetwork(); clock.install(local(2025, 3, 1, 12));
  const world = { games: [{ appid: 620, name: 'Portal 2', minutes: 700, lastPlayed: local(2025, 1, 10, 20) }] };
  setPlatform(steamWorld(world));
  const h = await startApp();
  try {
    // a spreadsheet said 1000 minutes on Steam; the Steam account says 700
    await h.call('POST', '/import', 'title,platform,playtime_minutes\nPortal 2,Steam,1000\n', { 'content-type': 'text/csv' });
    const acc = await h.post('/accounts', { platform: 'steam', name: 'me', config: { api_key: 'k', steam_id: '76561198000000001' }, sync: false });
    await h.post(`/accounts/${acc.id}/sync?wait=true`); await h.idle();
    const e = h.db.prepare("SELECT * FROM entries WHERE account_id = ? AND ext_id = '620'").get(acc.id);
    // the question waits a few days; Steam keeps syncing (still 700, nothing played)
    for (let i = 0; i < 6; i++) { clock.advance(8 * HOUR); await h.post(`/accounts/${acc.id}/sync?wait=true`); await h.idle(); }
    // you answer: Steam's own hours are right
    await h.post('/same-play', { entry_id: e.id, answer: 'account' });
    const mid = h.db.prepare('SELECT playtime_min FROM entries WHERE id = ?').get(e.id).playtime_min;
    clock.advance(HOUR);
    await h.post(`/accounts/${acc.id}/sync?wait=true`); await h.idle();
    const after = h.db.prepare('SELECT playtime_min FROM entries WHERE id = ?').get(e.id).playtime_min;
    const play = h.db.prepare("SELECT minutes, started_at, window_start FROM sessions WHERE entry_id = ? AND kind = 'play'").all(e.id);
    assert.equal(after, 700, 'nothing was played: the total stays at Steam\'s 700');
    assert.deepEqual(play, [], 'no play session');
  } finally { await h.close(); clock.uninstall(); restoreNetwork(); }
});
