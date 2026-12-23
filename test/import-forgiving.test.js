// Spreadsheets as people really save them: rows with empty cells past the last heading, trackers that
// write "--" for a game never timed, and durations that name their seconds. None of it may stop a file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { importRows, parseCsv } from '../src/services/importer.js';

const read = (csv) => {
  const db = openDb(':memory:');
  const report = importRows(db, parseCsv(csv));
  const minutes = Object.fromEntries(db.prepare('SELECT title, playtime_min FROM entries ORDER BY id').all().map((e) => [e.title, e.playtime_min]));
  db.close();
  return { report, minutes };
};

test('empty cells past the last heading do not stop the file', () => {
  for (const [sep, end] of [[',', ','], [',', ',,, '], ['\t', '\t\t'], [';', ';']]) {
    const { minutes } = read(['title', 'platform', 'hours'].join(sep) + '\n' + ['Hades', 'Steam', '12'].join(sep) + end + '\n' + ['Celeste', 'Steam', '3'].join(sep) + '\n');
    assert.deepEqual(minutes, { Hades: 720, Celeste: 180 }, JSON.stringify(sep + end));
  }
});

test('a value past the last heading is still refused: a comma inside a title moves every column', () => {
  assert.throws(() => parseCsv('title,hours\nWarhammer 40,000: Space Marine,12\n'), /line 2 · Found 3 fields under 2/);
  assert.throws(() => parseCsv('title,hours\nHades,12,,9\n'), /line 2 · Found 4 fields under 2/);
  assert.throws(() => parseCsv('title,hours\nHades,"12",x,\n'), /line 2 · Found 3 fields under 2/);
});

test('the marks trackers write for "no time" are no time, not a mistake in the file', () => {
  const { report, minutes } = read('title,playtime\nHades,--\nDoom,-\nCeleste,—\nJourney,N/A\nPortal,n/a\nFez,\n');
  assert.deepEqual(minutes, { Hades: 0, Doom: 0, Celeste: 0, Journey: 0, Portal: 0, Fez: 0 });
  assert.equal(report.invalid_playtimes, undefined);
});

test('durations with their seconds, or without the last "m", are read', () => {
  const { report, minutes } = read('title,playtime\nHades,40h 30m 12s\nDoom,2h30\nCeleste,1 hour 5 minutes 45 seconds\nJourney,3h 5\n');
  assert.deepEqual(minutes, { Hades: 2430, Doom: 150, Celeste: 66, Journey: 185 });
  assert.equal(report.invalid_playtimes, undefined);
});

test('what cannot be read is still named', () => {
  const { report } = read('title,playtime\nHades,2h 75m\nDoom,-5\nCeleste,lots\n');
  assert.deepEqual(report.invalid_playtime_titles, ['Hades', 'Doom', 'Celeste']);
});
