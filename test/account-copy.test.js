// A library copied from one device to another, where both are signed in to the same account: its hours
// count once. Another person's account with the same games stays a second set of hours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { exportChunks, importRows } from '../src/services/importer.js';
import { providers } from '../src/providers/index.js';

/** What each platform's sync keeps to know whose account it is. */
const WHO = { steam: 'steamid64', xbox: 'xuid', psn: 'account_id', retroachievements: 'ulid', romm: 'romm_user', gamevault: 'gamevault_user', lichess: 'user_id', chesscom: 'user_id', tetrio: 'user_id', guildwars2: 'gw2_id', questarr: 'questarr_user', gamescrobbler: 'gamescrobbler_user', drop: 'drop_user', gaseous: 'gaseous_user', onlinego: 'user_id', tachi: 'user_id', lishogi: 'user_id', itch: 'itch_user', gog: 'galaxy_user', epic: 'galaxy_user' };
/** One person per account, and none to tell apart: Nintendo and ActivityWatch keep no name of their own, a custom account is typed in. */
const NONE = new Set(['nintendo', 'activitywatch', 'rescuetime', 'muos', 'zaparoo', 'homeassistant', 'bungie', 'custom', 'pcgames']);

function library(platform, name, who, minutes) {
  const db = openDb(':memory:'); const settings = new Settings(db).all();
  db.prepare('INSERT INTO accounts(platform, name, config, state, created_at) VALUES (?, ?, ?, ?, 1)').run(platform, name, '{}', JSON.stringify({ [WHO[platform]]: who }));
  applyItems(db, parseAccount(db.prepare('SELECT * FROM accounts').get()), [{ extId: 'one', title: 'One Game', playtimeMin: minutes, lastPlayedAt: Date.UTC(2026, 5, 1) }], { settings, now: Date.now(), initial: true });
  return { db, settings, total: () => db.prepare('SELECT SUM(playtime_min) m FROM entries WHERE excluded = 0').get().m };
}

test('every platform with its own sign-in is covered here', () => {
  assert.deepEqual(Object.keys(providers).filter((p) => !WHO[p] && !NONE.has(p)), []);
});

for (const platform of Object.keys(WHO)) {
  test(`${platform}: the same account on two devices counts once, another person's twice`, () => {
    for (const [who, minutes, want] of [['me', 600, 600], ['me', 640, 640], ['me', 500, 600], ['someone', 600, 1200]]) {
      const from = library(platform, 'Server', 'me', 600); const to = library(platform, 'Phone', who, minutes);
      const { games } = JSON.parse([...exportChunks(from.db, 'json')].join(''));
      importRows(to.db, games, { settings: to.settings, ownExport: true });
      assert.equal(to.total(), want, `${who} ${minutes}`);
      importRows(to.db, games, { settings: to.settings, ownExport: true });
      assert.equal(to.total(), want, `${who} ${minutes}, copied again`);
    }
  });
}
