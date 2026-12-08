// One platform, two spellings in one file ("Switch" and "Nintendo Switch", "PS5" and
// "PlayStation 5"): the same platform, so the same copy, exactly as when the file spells it the
// same way twice. Before, the spelling decided: the same spelling counted the most either row
// said, two spellings added the rows up (Celeste 1,725 + 22 = 1,747, found by the history-rules
// property test, seed 21). Two different platforms of one family (a Steam row and a PC row) are
// left as they were.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { importRows } from '../src/services/importer.js';
import { lifetime } from '../src/services/stats.js';

function load(rows) {
  const db = openDb(':memory:');
  importRows(db, rows, { settings: new Settings(db).all() });
  return { db, total: lifetime(db).total_minutes, copies: db.prepare('SELECT COUNT(*) n FROM entries').get().n };
}

for (const [a, b] of [['switch', 'switch'], ['Nintendo Switch', 'switch'], ['PS5', 'PlayStation 5'], ['Xbox Series X', 'Xbox Series X|S'], ['PC', 'Windows'], ['Xbox 360', 'X360']]) {
  test(`"${a}" and "${b}" in one file are one copy that counts the most either row says`, () => {
    const r = load([{ title: 'Celeste', platform: a, playtime_minutes: 1725 }, { title: 'Celeste', platform: b, playtime_minutes: 22 }]);
    assert.deepEqual([r.copies, r.total], [1, 1725]);
    const back = load([{ title: 'Celeste', platform: a, playtime_minutes: 22 }, { title: 'Celeste', platform: b, playtime_minutes: 1725 }]);
    assert.deepEqual([back.copies, back.total], [1, 1725], 'in either order');
  });
}

