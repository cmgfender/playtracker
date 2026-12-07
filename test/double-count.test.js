// Double counting (services/duplicates.js): two copies of a game on one platform are not one play
// counted twice. Real cases from an Xbox library: Metro Exodus as an Xbox One title (15m) and as the
// Series X|S / PC title (8h 47m), Dead Cells 14m and 16h 38m. Each title id has its own MinutesPlayed,
// so the totals add up correctly and "Exclude" would have thrown away real play.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { lifetime } from '../src/services/stats.js';
import { findDuplicates } from '../src/services/duplicates.js';
import { importRows } from '../src/services/importer.js';

const D = 86400000;
function setup() { const db = openDb(':memory:'); return { db, settings: new Settings(db) }; }
function account(db, platform, name) {
  return Number(db.prepare('INSERT INTO accounts(platform, name, created_at) VALUES (?, ?, 0)').run(platform, name).lastInsertRowid);
}
function sync(db, settings, accountId, items, now = Date.now() - 5 * D) {
  const acc = parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId));
  const syncId = Number(db.prepare('INSERT INTO syncs(account_id, started_at) VALUES (?, ?)').run(accountId, now).lastInsertRowid);
  applyItems(db, acc, items, { settings: settings.all(), now, syncId, initial: !acc.last_sync_at });
  db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(now, accountId);
}
const gameOf = (db, title) => db.prepare('SELECT game_id FROM entries WHERE title = ?').get(title).game_id;
const flagFor = (d, db, title) => d.double_counted.find((x) => x.game.id === gameOf(db, title));
// put a second copy into a game, as the matcher (or a merge) would
function addCopy(db, title, { account = null, platform, ext, playtime }) {
  db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_synced_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0)')
    .run(account, gameOf(db, title), platform, ext, title, playtime);
}

test('two Xbox title ids of one game, each with its own playtime, are not a double count and both are counted', () => {
  const { db, settings } = setup();
  const xbox = account(db, 'xbox', 'Xbox');
  sync(db, settings, xbox, [
    { extId: '1727033216', title: 'Metro Exodus', playtimeMin: 15 },
    { extId: '2000000001', title: 'Dead Cells', playtimeMin: 14 },
    { extId: '1977040487', title: 'Devil May Cry 5', playtimeMin: 607 },
  ]);
  addCopy(db, 'Metro Exodus', { account: xbox, platform: 'xbox', ext: '1938417203', playtime: 527 });
  addCopy(db, 'Dead Cells', { account: xbox, platform: 'xbox', ext: '1645370298', playtime: 998 });
  addCopy(db, 'Devil May Cry 5', { account: xbox, platform: 'xbox', ext: '2117446062', playtime: 12 });
  const d = findDuplicates(db);
  assert.equal(d.counts.double_counted, 0, JSON.stringify(d.double_counted.map((x) => [x.game.title, x.reason])));
  assert.equal(lifetime(db).total_minutes, 15 + 527 + 14 + 998 + 607 + 12, 'every title id\'s own play counts once');
  // still listed as one game with two copies
  assert.ok(d.cross_platform.some((x) => x.game.id === gameOf(db, 'Metro Exodus') && x.entries.length === 2));
});

test('two title ids that report the same total (a shared stat, an account linked twice) are flagged as mirrored', () => {
  const { db, settings } = setup();
  const xbox = account(db, 'xbox', 'Xbox');
  sync(db, settings, xbox, [{ extId: '100', title: 'Forza Horizon 5', playtimeMin: 2400 }]);
  addCopy(db, 'Forza Horizon 5', { account: xbox, platform: 'xbox', ext: '200', playtime: 2410 });
  const f = flagFor(findDuplicates(db), db, 'Forza Horizon 5');
  assert.ok(f);
  assert.equal(f.kind, 'mirrored');
  assert.equal(f.reason, 'Almost the same playtime twice on Xbox');
  assert.equal(f.entries.find((e) => e.id === f.suggest_exclude).playtime_min, 2400, 'the smaller of two live copies');
});

test('a spreadsheet imported before the account is linked joins the live copy: counted once, nothing to fix', () => {
  const { db, settings } = setup();
  importRows(db, [{ title: 'Dead Cells', platform: 'xbox', playtime_hours: 12 }], { settings: settings.all() });
  const xbox = account(db, 'xbox', 'Xbox');
  sync(db, settings, xbox, [{ extId: '1645370298', title: 'Dead Cells', playtimeMin: 998 }]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM entries').get().n, 1);
  assert.equal(lifetime(db).total_minutes, 998);
  assert.equal(findDuplicates(db).counts.double_counted, 0);
});

test('an old import beside the live copy: flagged; excluding it counts the game once; undo counts it again', () => {
  const { db, settings } = setup();
  const xbox = account(db, 'xbox', 'Xbox');
  sync(db, settings, xbox, [{ extId: '1938417203', title: 'Metro Exodus', playtimeMin: 527 }]);
  addCopy(db, 'Metro Exodus', { platform: 'xbox', ext: 'import:sheet:metro', playtime: 480 });
  assert.equal(lifetime(db).total_minutes, 527 + 480, 'counted twice before the fix');
  const f = flagFor(findDuplicates(db), db, 'Metro Exodus');
  assert.equal(f.kind, 'import');
  const imp = f.entries.find((e) => e.imported);
  assert.equal(imp.playtime_min, 480);
  assert.equal(f.suggest_exclude, imp.id, 'never the live account\'s copy');
  db.prepare('UPDATE entries SET excluded = 1 WHERE id = ?').run(f.suggest_exclude);
  assert.equal(lifetime(db).total_minutes, 527);
  assert.equal(findDuplicates(db).counts.double_counted, 0);
  db.prepare('UPDATE entries SET excluded = 0 WHERE id = ?').run(f.suggest_exclude);
  assert.equal(lifetime(db).total_minutes, 527 + 480, 'undo puts the time back');
  assert.equal(findDuplicates(db).counts.double_counted, 1);
});

test('two people\'s accounts on one platform with their own play are not flagged; the same numbers twice are', () => {
  const { db, settings } = setup();
  const me = account(db, 'steam', 'Me');
  const kid = account(db, 'steam', 'Kid');
  sync(db, settings, me, [{ extId: '588650', title: 'Dead Cells', playtimeMin: 900 }, { extId: '413150', title: 'Stardew Valley', playtimeMin: 300 }]);
  sync(db, settings, kid, [{ extId: '588650', title: 'Dead Cells', playtimeMin: 120 }, { extId: '413150', title: 'Stardew Valley', playtimeMin: 300 }]);
  const d = findDuplicates(db);
  assert.ok(!flagFor(d, db, 'Dead Cells'), 'two people, two plays');
  assert.equal(flagFor(d, db, 'Stardew Valley')?.kind, 'mirrored');
});

test('Ignore hides a pair, counts it as ignored, and can be undone', () => {
  const { db, settings } = setup();
  const xbox = account(db, 'xbox', 'Xbox');
  sync(db, settings, xbox, [{ extId: '1', title: 'Halo Infinite', playtimeMin: 600 }]);
  addCopy(db, 'Halo Infinite', { platform: 'xbox', ext: 'import:halo', playtime: 600 });
  const f = findDuplicates(db).double_counted[0];
  db.prepare('INSERT INTO dismissed_duplicates(key, created_at) VALUES (?, 0)').run(f.key);
  let d = findDuplicates(db);
  assert.equal(d.counts.double_counted, 0);
  assert.equal(d.ignored.double_counted, 1);
  assert.equal(lifetime(db).total_minutes, 1200, 'Ignore changes no totals: both copies still count');
  db.prepare('DELETE FROM dismissed_duplicates WHERE key = ?').run(f.key);
  d = findDuplicates(db);
  assert.equal(d.counts.double_counted, 1);
  assert.equal(d.ignored.double_counted, 0);
});
