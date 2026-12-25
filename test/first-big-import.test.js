// A game or two tried by hand, then a big first sync or import. SQLite's statistics still described a library of
// one game, so the first page after it read every game once for each game (7 s for 1,500 games, 30 s for 3,000),
// and the server answered nothing else meanwhile.
process.env.TZ = 'America/New_York';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { local, startApp, guardNetwork, restoreNetwork, DAY } from './suite/helpers/sessions-stats-harness.js';
import { providers } from '../src/providers/index.js';
import { plannerStats } from '../src/db.js';

const BIG = 1500;
const known = (db) => Object.fromEntries(db.prepare('SELECT tbl, MAX(CAST(stat AS INTEGER)) n FROM sqlite_stat1 GROUP BY tbl').all().map((r) => [r.tbl, r.n]));
const csv = `title,hours,platform\n${Array.from({ length: BIG }, (_, i) => `Imported ${i},${i % 90},PC`).join('\n')}`;

async function small(t, dbFile = ':memory:') {
  guardNetwork();
  const h = await startApp({ dbFile });
  t.after(async () => { await h.close(); restoreNetwork(); });
  const g = await h.post('/games', { title: 'The first one', merge: false });
  await h.post('/sessions', { game_id: g.id, started_at: local(2025, 2, 1, 20), minutes: 45 });
  await h.get('/games?limit=50');
  plannerStats(h.db); // what services/prepare.js does once the server is quiet
  assert.equal(known(h.db).games, 1);
  return h;
}
/** The library's first page, and how long it took: 20 ms with the right statistics, 7 s with the old ones. */
async function quick(h) {
  const t0 = performance.now();
  const page = await h.get('/games?limit=50');
  const ms = performance.now() - t0;
  assert.equal(page.total, BIG + 1);
  assert.ok(ms < 2500, `the library's first page took ${Math.round(ms)} ms`);
}

test('an import into a library of one game: the library opens at once', async (t) => {
  const h = await small(t);
  // a preview does the same work and takes it all back, the statistics too
  await h.call('POST', '/import?dry_run=1', csv, { 'content-type': 'text/csv' });
  assert.equal(known(h.db).games, 1);
  assert.equal((await h.call('POST', '/import', csv, { 'content-type': 'text/csv' })).status, 200);
  assert.ok(known(h.db).games > BIG / 2 && known(h.db).entries > BIG / 2, JSON.stringify(known(h.db)));
  await quick(h);
});

test('a first sync into a library of one game: the library opens at once', async (t) => {
  const h = await small(t);
  const { steam } = providers;
  const saved = { fetchLibrary: steam.fetchLibrary, enrich: steam.enrich, resolveCovers: steam.resolveCovers, achievements: steam.achievements };
  t.after(() => Object.assign(steam, saved));
  Object.assign(steam, { enrich: undefined, resolveCovers: undefined, achievements: undefined });
  steam.fetchLibrary = async (account) => ({
    items: Array.from({ length: BIG }, (_, i) => ({ extId: String(100 + i), title: `Owned ${i}`, playtimeMin: i % 3 ? i % 900 : 0, lastPlayedAt: i % 3 ? Date.now() - (i % 700) * DAY : null })),
    state: { ...account.state, steamid64: '1' },
  });
  const acc = await h.post('/accounts', { platform: 'steam', name: 'me', config: { api_key: 'k', steam_id: '76561197960287930' }, sync: false });
  await h.post(`/accounts/${acc.id}/sync?wait=true`);
  assert.ok(known(h.db).games > BIG / 2 && known(h.db).sessions > BIG / 2, JSON.stringify(known(h.db)));
  await quick(h);
});

test('a library saved before its statistics were taken again: right from the moment it is opened', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-stats-'));
  const dbFile = path.join(dir, 'vestigo.db');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const h = await small(t, dbFile);
  const old = h.db.prepare('SELECT * FROM sqlite_stat1').all();
  await h.call('POST', '/import', csv, { 'content-type': 'text/csv' });
  // as 1.1.0 left it when it was stopped right after the import
  h.db.exec('DELETE FROM sqlite_stat1');
  for (const r of old) h.db.prepare('INSERT INTO sqlite_stat1(tbl, idx, stat) VALUES (?, ?, ?)').run(r.tbl, r.idx, r.stat);
  await h.close();
  const again = await startApp({ dbFile });
  t.after(() => again.close());
  assert.ok(known(again.db).games > BIG / 2, JSON.stringify(known(again.db)));
  await quick(again);
});

test('a small change does not take the statistics again', async (t) => {
  const h = await small(t);
  await h.call('POST', '/import', csv, { 'content-type': 'text/csv' });
  const was = h.db.prepare('SELECT * FROM sqlite_stat1').all();
  for (const title of ['One more', 'And another']) await h.post('/games', { title, merge: false });
  assert.deepEqual(h.db.prepare('SELECT * FROM sqlite_stat1').all(), was);
});
