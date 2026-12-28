// Vestigo's own export read back (a new server, the phone's library): the hours before tracking keep the
// years their achievements were unlocked in, and two titles of one account are no double count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { importRows } from '../src/services/importer.js';
import { findDuplicates } from '../src/services/duplicates.js';

const unlock = (id, unlocked_at) => ({ id, name: `Unlock ${id}`, unlocked: true, unlocked_at });
const row = (more = {}) => ({ title: 'Harbor Lights', platform: 'xbox', account: 'Xbox', vestigo_title_id: '501', playtime_minutes: 1800, last_played: '2017-03-10T12:00:00.000Z',
  tracked_from: '2026-10-22T12:00:00.000Z', played_before: '2017-03-10T12:00:00.000Z', ...more });

function library(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const settings = new Settings(db).all();
  return { db, load: (rows, ownExport = true) => importRows(db, rows, { settings, ownExport }),
    years: () => Object.fromEntries(db.prepare("SELECT substr(day, 1, 4) y, ROUND(SUM(minutes)) m FROM play_days GROUP BY y").all().map((r) => [r.y, r.m])),
    total: () => db.prepare('SELECT SUM(playtime_min) n FROM entries').get().n };
}
const unlocks = ['2012-03-07', '2012-03-09', '2012-03-14', '2012-03-20', '2012-04-02', '2016-11-19', '2016-11-20', '2016-11-26'].map((d, i) => unlock(String(i), `${d}T20:00:00.000Z`));

test('hours before tracking come back in the years the achievements were unlocked', (t) => {
  const h = library(t);
  h.load([row({ achievements: [...unlocks, unlock('late', '2026-12-01T20:00:00.000Z'), { id: 'locked', name: 'Locked', unlocked: false }] })]);
  const y = h.years();
  assert.ok(y['2012'] > 300, JSON.stringify(y));
  assert.ok(y['2016'] > 0);
  assert.equal(y['2026'], undefined, 'an unlock after tracking began dates no older play');
  assert.equal(h.total(), 1800);
  // the same file again changes nothing
  const again = h.load([row({ achievements: unlocks })]);
  assert.equal(again.unchanged, 1);
  assert.deepEqual(h.years(), y);
});

test('a library restored without those dates takes them from the same file', (t) => {
  const h = library(t);
  h.load([row()]);
  assert.equal(h.years()['2012'], undefined);
  h.load([row({ achievements: unlocks })]);
  assert.ok(h.years()['2012'] > 300);
  assert.equal(h.total(), 1800);
});

test('dates a person set are not moved by unlock times', (t) => {
  const h = library(t);
  h.load([row({ history: { start: '2015-01-01', end: '2015-02-01' }, achievements: unlocks })]);
  assert.deepEqual(Object.keys(h.years()), ['2015']);
});

test('two titles of one account are not one play counted twice, two files are', (t) => {
  const h = library(t);
  h.load([row(), row({ copy: 2, vestigo_title_id: '502', playtime_minutes: 700 })]);
  assert.equal(h.db.prepare('SELECT COUNT(DISTINCT game_id) n FROM entries').get().n, 1);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM entries').get().n, 2);
  assert.equal(findDuplicates(h.db).counts.double_counted, 0);
  const near = library(t);
  near.load([row(), row({ copy: 2, vestigo_title_id: '502', playtime_minutes: 1799 })]);
  assert.equal(findDuplicates(near.db).counts.double_counted, 1, 'the same hours twice is still asked about');
  const files = library(t);
  files.load([row()]);
  files.load([{ title: 'Harbor Lights', platform: 'xbox', account: 'Spreadsheet', playtime_minutes: 700 }], false);
  assert.equal(findDuplicates(files.db).counts.double_counted, files.db.prepare('SELECT COUNT(*) n FROM entries').get().n === 2 ? 1 : 0);
});

for (const count of [499, 500, 1000]) test('restore with ' + count + ' later achievements', t => {
  const h = library(t);
  const later = Array.from({ length: count }, (_, i) => unlock('later' + i, new Date(Date.UTC(2026, 10, 1) + i * 60000).toISOString()));
  const data = row({ achievements: [...unlocks, ...later] });
  h.load([data]);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM achievements').get().n, count + unlocks.length);
  assert.equal(h.total(), 1800);
  assert.ok(h.years()['2012'] > 300, JSON.stringify(h.years()));
  assert.ok(h.years()['2016'] > 0);
  assert.equal(h.years()['2026'], undefined);
  const years = h.years();
  assert.equal(h.load([data]).unchanged, 1);
  assert.deepEqual(h.years(), years);
});
