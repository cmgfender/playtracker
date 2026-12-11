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


// The owner's rule, 2026-12-08: a Steam row and a PC row of one game in one file count once ("Count once,
// ask Same play?"), as an import and a synced account do: the most either row says, and "Same
// play?" can make them two (found by the history-rules property test, seed 21: Portal 2 PC 2450 +
// steam 1073). A row on a copy you set not to count stays apart.
test('two platforms of one family in one file count once, the most either says, and ask "Same play?"', () => {
  for (const [a, b] of [['PC', 'steam'], ['steam', 'PC'], ['PS4', 'PlayStation 5'], ['Xbox One', 'xbox']]) {
    const r = load([{ title: 'Portal 2', platform: a, playtime_minutes: 2450 }, { title: 'Portal 2', platform: b, playtime_minutes: 1073 }]);
    assert.deepEqual([r.copies, r.total], [1, 2450], `${a} + ${b}`);
    const sp = JSON.parse(r.db.prepare('SELECT hist FROM entries').get().hist).same_play;
    assert.deepEqual([sp?.imported_min, sp?.platform_min], [1073, 2450], `${a} + ${b}: Same play? asked`);
  }
});

test('"Same play?" answered "separate" makes them two copies, and the same file again changes nothing', async () => {
  const { createApp } = await import('../src/server.js');
  const inst = createApp({ dbFile: ':memory:', password: '', log: { info() {}, warn() {}, error() {} }, scheduler: false });
  await new Promise((res) => inst.server.listen(0, '127.0.0.1', res));
  const base = `http://127.0.0.1:${inst.server.address().port}/api/v1`;
  const call = async (m, p, body) => (await fetch(base + p, { method: m, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  try {
    const file = { games: [{ title: 'Portal 2', platform: 'PC', playtime_minutes: 2450 }, { title: 'Portal 2', platform: 'steam', playtime_minutes: 1073 }] };
    await call('POST', '/import', file);
    const id = inst.app.db.prepare('SELECT id FROM entries').get().id;
    await call('POST', '/same-play', { entry_id: id, answer: 'separate' });
    assert.equal((await call('GET', '/stats/lifetime')).total_minutes, 3523);
    await call('POST', '/import', file);
    assert.equal((await call('GET', '/stats/lifetime')).total_minutes, 3523, 'the same file again: still two copies, counted once each');
    assert.equal(inst.app.db.prepare('SELECT COUNT(*) n FROM entries').get().n, 2);
  } finally { inst.close(); }
});

test('a row on a copy you set not to count stays apart (its hours still count)', () => {
  const r = load([{ title: 'Celeste', platform: 'steam', playtime_minutes: 0, excluded: true }, { title: 'Celeste', platform: 'pc', playtime_minutes: 900 }]);
  assert.deepEqual([r.copies, r.total], [2, 900]);
});

// Found by fuzz-ops seed 4 (an export imported again): a counted PC copy, then the Steam copy you
// set not to count, in that order. The excluded row joined the PC copy and its hours counted.
test('a row you set not to count, after a counted row of its family, stays apart and is not counted', () => {
  for (const rows of [
    [{ title: 'Portal 2', platform: 'pc', playtime_minutes: 3720 }, { title: 'Portal 2', platform: 'steam', playtime_minutes: 5220, excluded: true }],
    [{ title: 'Portal 2', platform: 'steam', playtime_minutes: 5220, excluded: true }, { title: 'Portal 2', platform: 'pc', playtime_minutes: 3720 }],
  ]) {
    const r = load(rows);
    assert.deepEqual([r.copies, r.total], [2, 3720], JSON.stringify(rows.map((x) => x.platform)));
  }
});

test("Vestigo's own export: a Steam row and a PC row are two copies the library counted apart, and a restore keeps both", async () => {
  const { exportChunks } = await import('../src/services/importer.js');
  const db = openDb(':memory:');
  const settings = new Settings(db).all();
  importRows(db, [{ title: 'Outer Wilds', platform: 'steam', playtime_minutes: 7491 }], { settings });
  // a second copy on PC the library counts apart (a merged game's, or "Same play?" answered separate)
  importRows(db, [{ title: 'Portal 2', platform: 'pc', playtime_minutes: 13500 }], { settings });
  const [keep, gone] = db.prepare('SELECT id, game_id FROM entries ORDER BY id').all();
  db.prepare('UPDATE entries SET game_id = ? WHERE id = ?').run(keep.game_id, gone.id);
  db.prepare('DELETE FROM games WHERE id NOT IN (SELECT game_id FROM entries)').run();
  const before = lifetime(db).total_minutes;
  assert.equal(before, 7491 + 13500);
  let json = '';
  for (const chunk of exportChunks(db, 'json')) json += chunk;
  const file = JSON.parse(json);
  assert.deepEqual(file.games.map((g) => g.platform).sort(), ['pc', 'steam']);
  const fresh = openDb(':memory:');
  importRows(fresh, file.games, { settings: new Settings(fresh).all(), ownExport: true });
  assert.equal(lifetime(fresh).total_minutes, before, 'the restore counts what the library counted');
  assert.equal(fresh.prepare('SELECT COUNT(*) n FROM entries').get().n, 2);
  // the same rows in any other file are one play, counted once (the rule above)
  const other = load(file.games.map(({ title, platform, playtime_minutes }) => ({ title, platform, playtime_minutes })));
  assert.deepEqual([other.copies, other.total], [1, 13500]);
});
