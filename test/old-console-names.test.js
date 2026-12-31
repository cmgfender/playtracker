// A console you added yourself is called by its name everywhere the server writes one, never by its key ("Ps4").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, guardNetwork, restoreNetwork } from './suite/helpers/sessions-stats-harness.js';

test('the trophy case and Duplicates name the consoles of remembered games', async (t) => {
  guardNetwork();
  const h = await startApp();
  t.after(async () => { await h.close(); restoreNetwork(); });
  await h.post('/playthroughs/bulk', { rows: [
    { title: 'Pitfall!', platform: 'Atari 2600', year: 1983, minutes: 600 }, { title: 'Bloodborne', platform: 'PS4', year: 2015, minutes: 500 },
    { title: 'Halo: Combat Evolved', platform: 'Xbox', year: 2002, minutes: 400 }, { title: 'Doom', platform: 'PC', year: 1994, minutes: 300 },
  ] });
  assert.deepEqual((await h.get('/stats/trophy-case')).platforms.map((p) => p.name), ['Atari 2600', 'PlayStation 4', 'Xbox', 'PC']);
  // the same hours of one game on two old consoles: told apart by name
  const game = (await h.get('/games?q=Bloodborne')).items[0].id;
  h.db.prepare("INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, first_seen_at) SELECT game_id, 'ps5', 'import:x', title, playtime_min, first_seen_at FROM entries WHERE game_id = ?").run(game);
  h.db.prepare("UPDATE entries SET ext_id = 'import:y' WHERE game_id = ? AND platform = 'ps4'").run(game);
  const said = JSON.stringify(await h.get('/duplicates'));
  assert.match(said, / on PlayStation [45] and PlayStation [45]/);
  assert.doesNotMatch(said, /\bPs[45]\b/);
});
