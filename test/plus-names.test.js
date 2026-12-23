// N (2005), N+ (2008) and N++ (2015) are three games. Their names differ only by their plus signs, which
// titles were compared without, so the three were one game with the hours of all of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { Settings } from '../src/services/settings.js';
import { normalizeTitle } from '../src/services/titles.js';
import { findDuplicates } from '../src/services/duplicates.js';
import { tx, titleRules } from '../src/db.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const now = Date.parse('2026-12-20T18:00:00Z');
const DAY = 864e5;
function library() {
  const { server, app } = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  const { db } = app; const settings = new Settings(db);
  const account = (platform) => {
    const id = Number(db.prepare('INSERT INTO accounts(platform,name,enabled,created_at) VALUES (?,?,0,0)').run(platform, platform).lastInsertRowid);
    return parseAccount(db.prepare('SELECT * FROM accounts WHERE id=?').get(id));
  };
  const sync = (acc, items) => tx(db, () => applyItems(db, acc, items.map(([extId, title, playtimeMin]) => ({ extId, title, playtimeMin, lastPlayedAt: now - DAY })), { settings: settings.all(), now }));
  const games = () => db.prepare('SELECT g.title, COUNT(e.id) copies, SUM(e.playtime_min) minutes FROM games g JOIN entries e ON e.game_id = g.id GROUP BY g.id ORDER BY g.title').all().map((g) => ({ ...g }));
  return { server, db, steam: account('steam'), xbox: account('xbox'), sync, games };
}

test('a plus is part of a very short name, and only of one', () => {
  assert.equal(new Set(['N', 'N+', 'N++'].map(normalizeTitle)).size, 3);
  for (const [a, b] of [['N++', 'N++™ (PC)'], ['N++', 'N++ Ultimate Edition'], ['N+', 'N Plus'], ['Stardew Valley+', 'Stardew Valley'], ['Pac-Man Championship Edition DX+', 'PAC-MAN Championship Edition DX']]) {
    assert.equal(normalizeTitle(a), normalizeTitle(b), `${a} and ${b} are one game`);
  }
});

test('N, N+ and N++ on different accounts are three games', () => {
  const l = library();
  l.sync(l.steam, [['230270', 'N++', 600]]);
  l.sync(l.xbox, [['584', 'N+', 300], ['585', 'N', 60]]);
  assert.deepEqual(l.games(), [{ title: 'N', copies: 1, minutes: 60 }, { title: 'N+', copies: 1, minutes: 300 }, { title: 'N++', copies: 1, minutes: 600 }]);
  assert.equal(findDuplicates(l.db).counts.suggestions, 0, 'and merging them is not suggested');
});

test('a library that joined them is told so, and splitting them lasts', async () => {
  const l = library();
  l.sync(l.steam, [['230270', 'N++', 600]]);
  // as 1.1.0 stored it: both copies on one game, keyed without the signs
  l.sync(l.xbox, [['584', 'N+', 300]]);
  const [plus2, plus1] = ['N++', 'N+'].map((t) => l.db.prepare('SELECT id FROM games WHERE title = ?').get(t).id);
  l.db.prepare('UPDATE entries SET game_id = ? WHERE game_id = ?').run(plus2, plus1);
  l.db.prepare('DELETE FROM games WHERE id = ?').run(plus1);
  l.db.prepare("UPDATE games SET norm_title = 'n' WHERE id = ?").run(plus2);
  l.db.prepare("UPDATE settings SET value = '1' WHERE key = 'title_rules'").run();
  assert.deepEqual(l.games(), [{ title: 'N++', copies: 2, minutes: 900 }]);

  assert.equal(titleRules(l.db), true, 'keyed again on open');
  assert.equal(l.db.prepare('SELECT norm_title FROM games WHERE id = ?').get(plus2).norm_title, 'n plus plus');
  l.sync(l.xbox, [['584', 'N+', 300]]);
  assert.deepEqual(l.games(), [{ title: 'N++', copies: 2, minutes: 900 }], 'nothing moves without being asked');
  const d = findDuplicates(l.db);
  assert.equal(d.counts.different_games, 1);
  assert.deepEqual(d.different_games[0].copies.map((c) => c.title), ['N+'], 'the copy that is not N++ is the one offered');

  await new Promise((r) => { l.server.listen(0, '127.0.0.1', r); });
  const res = await fetch(`http://127.0.0.1:${l.server.address().port}/api/v1/entries/${d.different_games[0].copies[0].id}/split`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.ok(res.ok, `${res.status}`);
  l.server.close();
  l.sync(l.xbox, [['584', 'N+', 320]]);
  assert.deepEqual(l.games(), [{ title: 'N+', copies: 1, minutes: 320 }, { title: 'N++', copies: 1, minutes: 600 }]);
  assert.equal(findDuplicates(l.db).counts.different_games, 0);
});
