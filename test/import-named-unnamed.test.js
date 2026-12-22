// Two files count the same play when only one of them says where it was: a spreadsheet beside
// Playnite, or a game two stores share. Hours that do not fit stay a copy of their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { importRows } from '../src/services/importer.js';

const row = (platform, minutes, more = {}) => ({ title: 'Example Quest', ...(platform ? { platform } : {}), playtime_minutes: minutes, ...more });
const run = (...files) => {
  const db = openDb(':memory:');
  for (const f of files) importRows(db, [f].flat(), {});
  return db.prepare('SELECT platform p, playtime_min m FROM entries ORDER BY platform').all().map((e) => `${e.p} ${e.m}`);
};

test('the same play in either order, and again', () => {
  assert.deepEqual(run(row('Steam', 900), row('', 905)), ['steam 905']);
  assert.deepEqual(run(row('', 905), row('Steam', 900)), ['steam 905'], 'the copy learns where it was played');
  assert.deepEqual(run(row('', 905), row('Steam', 900), row('', 905), row('Steam', 900)), ['steam 905']);
  assert.deepEqual(run(row('', 905), row('Steam', 900), row('PC', 910)), ['steam 910']);
});

test('hours that do not fit, a copy set apart and one you excluded are left alone', () => {
  assert.deepEqual(run(row('SNES', 100), row('', 900)), ['import 900', 'snes 100']);
  assert.deepEqual(run(row('', 900), row('SNES', 100)), ['import 900', 'snes 100']);
  assert.deepEqual(run(row('Steam', 900, { separate_play: true }), row('', 900)), ['import 900', 'steam 900']);
  assert.deepEqual(run(row('Steam', 900, { excluded: true }), row('', 900)), ['import 900', 'steam 900']);
  assert.deepEqual(run([row('Steam', 900), row('', 900)]), ['import 900', 'steam 900'], 'one file that lists both means both');
});

test('a row for the whole game adds nothing to copies that already hold its hours', () => {
  assert.deepEqual(run(row('Steam', 900), row('PS5', 300), row('', 1200)), ['ps5 300', 'steam 900']);
  assert.deepEqual(run(row('Steam', 900), row('PS5', 300), row('', 5000)), ['import 5000', 'ps5 300', 'steam 900']);
});
