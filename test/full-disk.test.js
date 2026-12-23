// The disk fills up: what a save says, that nothing is half saved, and that it works again once there is room.
// (SQLite's own limit on the size of a database gives the same error as a full disk.)
process.env.TZ = 'America/New_York';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { local, startApp, guardNetwork, restoreNetwork, DAY } from './suite/helpers/sessions-stats-harness.js';
import { providers } from '../src/providers/index.js';

const SAYS = 'There is no free space on the disk that holds your library, so this was not saved. Free some space, then try again.';

test('a full disk: saves say so and change nothing, pages still open, and saving works again with room', async (t) => {
  guardNetwork();
  const h = await startApp();
  const { steam } = providers;
  const saved = { fetchLibrary: steam.fetchLibrary, enrich: steam.enrich, resolveCovers: steam.resolveCovers, achievements: steam.achievements };
  t.after(async () => { Object.assign(steam, saved); await h.close(); restoreNetwork(); });
  Object.assign(steam, { enrich: undefined, resolveCovers: undefined, achievements: undefined });
  const items = (n) => Array.from({ length: n }, (_, i) => ({ extId: String(100 + i), title: `Owned ${i}`, playtimeMin: 60 + i, lastPlayedAt: Date.now() - DAY }));
  let owned = items(2);
  steam.fetchLibrary = async (account) => ({ items: owned, state: { ...account.state, steamid64: '1' } });
  const game = await h.post('/games', { title: 'Winter', merge: false });
  const acc = await h.post('/accounts', { platform: 'steam', name: 'me', config: { api_key: 'k', steam_id: '76561197960287930' }, sync: false });
  await h.post(`/accounts/${acc.id}/sync?wait=true`);

  const counts = () => h.db.prepare('SELECT (SELECT COUNT(*) FROM games) games, (SELECT COUNT(*) FROM entries) entries, (SELECT COUNT(*) FROM sessions) sessions, (SELECT SUM(playtime_min) FROM entries) minutes').get();
  const pages = h.db.prepare('PRAGMA page_count').get().page_count;
  h.db.exec(`PRAGMA max_page_count = ${pages}`);
  // whatever is still free inside the file goes first
  for (let i = 0; i < 2000; i++) { const r = await h.call('POST', '/games', { title: `Filler ${i} ${'x'.repeat(200)}`, merge: false }); if (r.status !== 200 && r.status !== 201) break; }

  const before = counts();
  const csv = `title,hours,platform\n${Array.from({ length: 400 }, (_, i) => `Imported ${i} ${'y'.repeat(200)},${i},PC`).join('\n')}`;
  for (const [method, path, body, type] of [
    ['POST', '/games', { title: `Lake ${'z'.repeat(280)}`, merge: false }],
    ['POST', '/import', csv, { 'content-type': 'text/csv' }],
  ]) {
    const r = await h.call(method, path, body, type);
    assert.equal(r.status, 507, `${method} ${path}: ${JSON.stringify(r.body).slice(0, 200)}`);
    assert.equal(r.body.error, SAYS);
    assert.deepEqual(counts(), before);
  }
  owned = items(600);
  const failed = await h.call('POST', `/accounts/${acc.id}/sync?wait=true`);
  assert.ok(failed.status >= 500, String(failed.status));
  assert.match(failed.body.error, /no free space/);
  assert.deepEqual(counts(), before);
  assert.equal((await h.get('/games?limit=5')).total, before.games);
  assert.equal((await h.call('GET', '/stats?range=all')).status, 200);

  h.db.exec('PRAGMA max_page_count = 1000000');
  await h.post('/sessions', { game_id: game.id, started_at: local(2025, 2, 1, 20), minutes: 45 });
  await h.post(`/accounts/${acc.id}/sync?wait=true`);
  assert.equal(counts().entries, before.entries + 598);
  assert.equal(h.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
});
