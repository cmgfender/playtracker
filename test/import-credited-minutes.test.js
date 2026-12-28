// A sitting live presence saw late holds more minutes than its times show (the platform's counter
// is the truth). Our own export says both, and a restore has to bring both back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { importRows, exportChunks } from '../src/services/importer.js';

const file = (sessions, playtime_minutes) => [{ title: 'Late Seen', platform: 'xbox', account: 'Xbox', vestigo_title_id: '77', playtime_minutes, sessions }];
const sitting = (minutes, day = '01') => ({ started_at: `2026-12-${day}T14:47:00.000Z`, ended_at: `2026-12-${day}T15:12:00.000Z`, window_end: `2026-12-${day}T15:15:00.000Z`, minutes, source: 'sync' });

function library(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const settings = new Settings(db).all();
  return {
    db,
    load: (rows, ownExport = true) => importRows(db, rows, { settings, ownExport }),
    plays: () => db.prepare("SELECT minutes FROM sessions WHERE kind = 'play' ORDER BY started_at").all().map((s) => s.minutes),
    estimated: () => db.prepare("SELECT COALESCE(SUM(minutes), 0) n FROM sessions WHERE source = 'inferred'").get().n,
    total: () => db.prepare('SELECT SUM(playtime_min) n FROM entries').get().n,
  };
}

test('a restore keeps the minutes a platform credited beyond the times seen', (t) => {
  const a = library(t);
  const res = a.load(file([sitting(34), sitting(25, '02')], 59));
  assert.deepEqual(a.plays(), [34, 25]);
  assert.equal(res.tracked_minutes, 59);
  assert.equal(a.estimated(), 0, 'nothing tracked comes back as an estimate');
  // again, and once more through an export of its own
  a.load(file([sitting(34), sitting(25, '02')], 59));
  assert.deepEqual(a.plays(), [34, 25]);
  const b = library(t);
  b.load(JSON.parse([...exportChunks(a.db)].join('')).games);
  assert.deepEqual(b.plays(), [34, 25]);
  assert.equal(b.total(), 59);
});

test('a library that was restored with the minutes cut takes the same file again without counting twice', (t) => {
  const a = library(t);
  a.load(file([sitting(34)], 34), false); // as every restore did before
  assert.deepEqual(a.plays(), [25]);
  a.load(file([sitting(34)], 34));
  assert.deepEqual(a.plays(), [25]);
  assert.equal(a.total(), 34);
});

test('minutes no sync could have credited are still cut, and so are another file’s', (t) => {
  const own = library(t);
  own.load(file([sitting(5000)], 5000));
  assert.deepEqual(own.plays(), [25]);
  const other = library(t);
  other.load(file([sitting(34)], 34), false);
  assert.deepEqual(other.plays(), [25]);
});
