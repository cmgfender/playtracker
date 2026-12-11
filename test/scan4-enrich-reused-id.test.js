// Bug scan 4 (Dec 2026): proved first, kept fixed here.
process.env.TZ = 'America/New_York';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, DAY } from './suite/helpers/sessions-stats-harness.js';
import { providers } from '../src/providers/index.js';

test('enrichment that ran while a game was deleted writes its achievements onto the game that took the freed id', async () => {
  guardNetwork(); clock.install(local(2025, 3, 1, 12));
  const h = await startApp();
  const steam = providers.steam;
  const saved = { fetchLibrary: steam.fetchLibrary, enrich: steam.enrich, resolveCovers: steam.resolveCovers, achievements: steam.achievements };
  let release;
  const gate = new Promise((r) => { release = r; });
  try {
    steam.resolveCovers = undefined; steam.achievements = undefined;
    steam.fetchLibrary = async (account) => ({ items: [
      { extId: '10', title: 'Portal 2', playtimeMin: 900, lastPlayedAt: clock.now - 40 * DAY },
      { extId: '20', title: 'Hades', playtimeMin: 1200, lastPlayedAt: clock.now - 20 * DAY },
    ], state: { ...account.state, steamid64: '1' } });
    // the Steam replies take minutes (spaced calls): the user acts meanwhile
    steam.enrich = async (account, entries) => {
      await gate;
      return { updates: entries.map((e) => ({ entryId: e.id, anchors: [clock.now - 30 * DAY], done: true,
        achievements: [{ id: `${e.ext_id}-A`, name: `${e.title} achievement`, unlocked: true, unlocked_at: clock.now - 30 * DAY, sort: 0 }] })) };
    };
    const acc = await h.post('/accounts', { platform: 'steam', name: 'me', config: { api_key: 'k', steam_id: '76561197960287930' }, sync: false });
    await h.post(`/accounts/${acc.id}/sync?wait=true`);
    const hades = h.db.prepare("SELECT id, game_id FROM entries WHERE ext_id = '20'").get();
    // delete Hades (newest row) and add a game of your own: it takes the id Hades had
    await h.del(`/games/${hades.game_id}?force=true`);
    const mine = (await h.post('/games', { title: 'Celeste', merge: false })).id;
    const celeste = h.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(mine);
    release();
    await new Promise((r) => setTimeout(r, 300));
    await Promise.allSettled([...h.inst.app.sync.enriching.values()]);
    const ach = h.db.prepare('SELECT a.name FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.game_id = ?').all(mine);
    assert.deepEqual(ach, [], 'Celeste (typed by hand) has no Steam achievements of Hades');
  } finally { Object.assign(steam, saved); await h.close(); clock.uninstall(); restoreNetwork(); }
});
