// A spreadsheet a person keeps: days in their country's order, scores out of 100 or as stars, statuses in
// their own words (src/services/spreadsheet.js), through POST /import as Settings sends it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/import-export-harness.js';
import { parseCsv } from '../src/services/importer.js';
import { personalSheet } from '../src/services/spreadsheet.js';

process.env.TZ = 'America/New_York';
let h;
before(async () => { h = await startApp(); });
after(() => h.close());
const sheet = (csv) => personalSheet(parseCsv(csv));

test('day-first dates, statuses in other words and scores out of 100 come in', async () => {
  const csv = 'title,platform,hours,last played,rating,status,started,completed\n'
    + 'Alba,PC,10,31/12/2023,85,Finished,01/12/2023,31/12/2023\nBreach,PC,5,05/12/2023,70,abandoned,,\nCove,PC,3,06/12/2023,40,On hold,,';
  const p = await h.ok(h.importCsv(csv, { dry_run: 'true' }));
  assert.deepEqual(p.warnings, ['Ratings over 10 were read as out of 100, so 85 becomes 8.5.']);
  await h.ok(h.importCsv(csv));
  const rows = h.db.prepare("SELECT g.title, g.status, g.rating, g.started_on, g.completed_on, date(e.last_played_at / 1000, 'unixepoch') day FROM games g JOIN entries e ON e.game_id = g.id ORDER BY g.title").all().map((r) => Object.values(r));
  assert.deepEqual(rows, [
    ['Alba', 'beaten', 8.5, '2023-12-01', '2023-12-31', '2023-12-31'],
    ['Breach', 'dropped', 7, null, null, '2023-12-05'],
    ['Cove', 'paused', 4, null, null, '2023-12-06'],
  ]);
});

test('dates: one day over 12 settles the file, and an unsettled one is said', () => {
  const days = (...v) => { const s = sheet(`title,last played\n${v.map((x, i) => `G${i},"${x}"`).join('\n')}`); return [s.rows.map((r) => r.last_played), s.warnings.length]; };
  assert.deepEqual(days('05/12/2023', '31/12/2023'), [['2023-12-05', '2023-12-31'], 0]);
  assert.deepEqual(days('05/12/2023', '12/31/2023'), [['2023-05-12', '2023-12-31'], 0]);
  assert.deepEqual(days('05.12.2023', '5.1.24'), [['2023-12-05', '2024-01-05'], 0]);
  assert.deepEqual(days('05/12/2023'), [['2023-05-12'], 1]);
  assert.deepEqual(days('05/05/2023', '2023/3/4', '2023-12-05', '2009', 'Dec 5, 2023'), [['2023-05-05', '2023-03-04', '2023-12-05', '2009', 'Dec 5, 2023'], 0]);
  assert.deepEqual(days('31/12/2023 14:05'), [['12/31/2023 14:05'], 0]);
});

test('scores: fractions, percents, stars, and a column out of 10 left as it is', () => {
  const scores = (...v) => sheet(`title,rating\n${v.map((x, i) => `G${i},"${x}"`).join('\n')}`).rows.map((r) => r.rating);
  assert.deepEqual(scores('8/10', '4.5/5', '85%', '★★★★½', '★★★☆☆', '11/10', ''), [8, 9, 8.5, 9, 6, '11/10', '']);
  assert.deepEqual(scores('9', '8,5', '10'), ['9', '8,5', '10']);
  assert.deepEqual(scores('90', '65', '72', '8'), [9, 6.5, 7.2, 0.8], 'a column out of 100');
  assert.deepEqual(scores('90', '65', '8'), [9, 6.5, '8'], 'too few to call the 8 one');
  assert.deepEqual(scores('7', '15'), ['7', '15'], 'one slip changes nothing');
  assert.deepEqual(scores('7', '9', '85'), ['7', '9', 8.5]);
});

test('a status Vestigo doesn’t know is named in the preview', () => {
  const s = sheet('title,status\nAlba,In-Progress\nBreach,Lent to a friend\nCove,Beaten');
  assert.deepEqual(s.rows.map((r) => r.status), ['playing', 'Lent to a friend', 'beaten']);
  assert.match(s.warnings[0], /^No status set for “Lent to a friend”\. Use backlog/);
});

test('Excel’s "sep=;" line is read as the delimiter, not as the columns', () => {
  assert.deepEqual(parseCsv('sep=;\r\ntitle;hours\r\nAlba;12,5'), [{ title: 'Alba', hours: '12,5' }]);
});

test('Vestigo’s own CSV comes back exactly', async () => {
  const csv = (await h.get('/export?format=csv')).text;
  const p = await h.ok(h.importCsv(csv, { dry_run: 'true' }));
  assert.equal(p.warnings, undefined);
  assert.equal(p.entries_created, 0);
});
