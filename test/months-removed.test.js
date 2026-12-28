// A Steam copy keeps the months Steam gave (hist.months) after its account is disconnected, and is then
// a copy no account reads: a day of its history deleted by hand has to stay deleted.
process.env.TZ = process.env.TZ || 'America/New_York';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork } from './suite/helpers/sessions-stats-harness.js';

test('a day deleted from a copy dated by months stays deleted, and the other days stay as they were', async () => {
  guardNetwork(); clock.install(local(2026, 3, 4, 12));
  const h = await startApp();
  try {
    const g = (await h.post('/games', { title: 'Hades', merge: false })).id;
    await h.post(`/games/${g}/playthroughs`, { platform: 'PC', minutes: 1800, separate: true });
    const { id } = h.db.prepare("SELECT id FROM entries WHERE game_id = ? AND ext_id LIKE 'playthrough:%'").get(g);
    const hist = JSON.parse(h.db.prepare('SELECT hist FROM entries WHERE id = ?').get(id).hist || '{}');
    delete hist.manual; delete hist.mode;
    Object.assign(hist, { months: { '2024-05': 1200, '2024-07': 600 }, months_from: local(2022, 1, 1), months_to: local(2026, 1, 1) });
    h.db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify(hist), id);
    const rows = () => h.db.prepare("SELECT id, minutes, window_start a, window_end z FROM sessions WHERE source = 'inferred' AND entry_id = ? ORDER BY window_start").all(id);
    const plain = (list) => list.map(({ minutes, a, z }) => ({ minutes, a, z }));
    await h.post('/history/reinfer', {});
    const before = rows();
    assert.ok(before.length > 3, 'spread over the days of the months');
    const gone = before[1];
    await h.del(`/sessions/${gone.id}`);
    await h.post('/history/reinfer', {});
    assert.deepEqual(plain(rows()), plain(before.filter((r) => r.id !== gone.id)));
    await h.patch(`/entries/${id}`, { playtime_min: 1800 - gone.minutes + 300 });
    await h.post('/history/reinfer', {});
    assert.deepEqual(rows().filter((r) => r.a <= gone.z && r.z >= gone.a), [], 'hours added later go elsewhere');
  } finally { await h.close(); clock.uninstall(); restoreNetwork(); }
});
