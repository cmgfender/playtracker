import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { importGameTrack } from '../src/services/gametrack.js';
import { importRows, parseCsv } from '../src/services/importer.js';
import { importAchievements, storeAchievements } from '../src/services/achievements.js';

const first = 'NPWR11111_00:1';
const second = 'NPWR22222_00:1';
const fallback = 'NPWR11111_00:gt:first steps';
const earned = Date.UTC(2024, 1, 1);
const trophy = (id, unlocked = false) => ({ id, name: 'First Steps', unlocked, unlocked_at: unlocked ? earned : null });

function setup(t, platform = 'psn') {
  const db = openDb(':memory:');
  t.after(() => db.close());
  importRows(db, [{ title: 'Dual release', platform, playtime_minutes: 30 }], { settings: new Settings(db).all() });
  const entry = db.prepare('SELECT id FROM entries').get().id;
  return {
    load: (items, listed = false) => importAchievements(db, entry, items, { listed }),
    sync: (items, complete = true) => storeAchievements(db, entry, items, { complete }),
    rows: () => db.prepare('SELECT ach_id, unlocked, unlocked_at FROM achievements ORDER BY ach_id').all()
      .map(r => [r.ach_id, r.unlocked, r.unlocked_at]),
  };
}

for (const complete of [false, true]) {
  test((complete ? 'complete' : 'partial') + ' refresh of a second set cannot inherit the first set’s unlock', t => {
    const h = setup(t);
    h.load([trophy(first, true)]);
    h.sync([trophy(second)], complete);
    assert.deepEqual(h.rows(), [[first, 1, earned], [second, 0, null]]);
    h.sync([trophy(first)]);
    assert.deepEqual(h.rows(), [[first, 1, earned], [second, 0, null]]);
  });
}

test('separate imports of two same-name sets keep both IDs and their own times', t => {
  const h = setup(t);
  for (let i = 0; i < 2; i++) {
    h.load([trophy(first)]);
    h.load([trophy(second, true)]);
  }
  assert.deepEqual(h.rows(), [[first, 0, null], [second, 1, earned]]);
});

test('a listed game cannot credit an unknown set to its only known set', t => {
  const h = setup(t);
  h.sync([trophy(first)]);
  assert.equal(h.load([trophy(second, true)], true).unmatched, 1);
  assert.deepEqual(h.rows(), [[first, 0, null]]);
});

test('a GameTrack name without a trophy number resolves only within its own set', t => {
  const h = setup(t);
  h.sync([trophy(second), trophy(first)]);
  h.load([{ ...trophy(null, true), fallback_id: fallback }], true);
  assert.deepEqual(h.rows(), [[first, 1, earned], [second, 0, null]]);
});

test('the right set can still adopt an imported name after the other set refreshed', t => {
  const h = setup(t);
  h.load([{ ...trophy(null, true), fallback_id: fallback }]);
  h.sync([trophy(second)]);
  h.sync([trophy(first)]);
  assert.deepEqual(h.rows(), [[first, 1, earned], [second, 0, null]]);
});

test('an equal name does not replace a numbered trophy with a different number in the same set', t => {
  const h = setup(t);
  h.load([trophy(first, true)]);
  h.sync([trophy('NPWR11111_00:2')], false);
  assert.deepEqual(h.rows(), [[first, 1, earned], ['NPWR11111_00:2', 0, null]]);
});

test('an alternative ID cannot attribute an unlock to the wrong trophy set', t => {
  const h = setup(t);
  h.sync([trophy(first)]);
  h.load([{...trophy(second, true), alt_ids:[first]}]);
  assert.deepEqual(h.rows(), [[first, 0, null], [second, 1, earned]]);
});

test('a malformed optional ID list does not abort a valid transfer', t => {
  const h = setup(t);
  h.load([{...trophy(first, true), alt_ids:'old'}]);
  assert.deepEqual(h.rows(), [[first, 1, earned]]);
});

test('exact trophy number still wins after a translation or title change', t => {
  const h = setup(t);
  h.load([trophy(first, true)]);
  h.sync([{...trophy(first), name:'The first step'}]);
  assert.deepEqual(h.rows(), [[first, 1, earned]]);
});

test('a GameTrack Xbox fallback can still become a provider number', t => {
  const h = setup(t, 'xbox');
  h.load([{ ...trophy(null, true), fallback_id: 'gt:first steps' }]);
  h.sync([trophy('87')]);
  assert.deepEqual(h.rows(), [['87', 1, earned]]);
});

test('a complete set keeps a numbered unlock even if only a different same-name trophy remains', t => {
  const h = setup(t);
  h.load([trophy(first, true), trophy('NPWR11111_00:3')]);
  h.sync([trophy('NPWR11111_00:2')]);
  assert.deepEqual(h.rows(), [[first, 1, earned], ['NPWR11111_00:2', 0, null]]);
});

test('two GameTrack trophy tables for one title retain both sets on replay', t => {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const settings = new Settings(db).all();
  const data = {
    games: parseCsv('uuid,title,hours_played,owned_platform\nG,Dual release,10,PS5'),
    playstation_games: parseCsv('game_uuid,np_communication_id,title_id,name,play_duration,play_count\nG,NPWR11111_00,PPSA01234,Dual release,10,3\nG,NPWR22222_00,PPSA01234,Dual release,10,3'),
    game_trophies: parseCsv('playstation_game_npid,trophy_id,name,earned,earn_date,trophy_type\nNPWR11111_00,1,First Steps,true,2024-02-01T00:00:00Z,bronze\nNPWR22222_00,1,First Steps,false,,bronze'),
  };
  for (let i = 0; i < 2; i++) {
    importGameTrack(db, data, { settings });
    const rows = db.prepare('SELECT ach_id, unlocked, unlocked_at FROM achievements ORDER BY ach_id').all();
    assert.deepEqual(rows.map(r => [r.ach_id, r.unlocked, r.unlocked_at]), [[first, 1, earned], [second, 0, null]]);
    assert.equal(db.prepare('SELECT SUM(playtime_min) AS total FROM entries').get().total, 600);
  }
});
