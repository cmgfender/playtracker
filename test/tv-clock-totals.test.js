import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb } from '../src/db.js';
import { flushRollups } from '../src/services/rollup.js';
import { computeStats, heatmap } from '../src/services/stats.js';
import { punchcard } from '../src/services/insights.js';
import { showcaseExtras } from '../src/services/showcase.js';

const sum = (xs) => xs.reduce((n, x) => n + x, 0);
const noon = (day) => new Date(2026, 0, day, 12).getTime();
const now = noon(28);

function library(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  db.exec(`INSERT INTO games(id,title,norm_title,status,created_at,updated_at) VALUES(1,'Orbit','orbit','unset',1,1);
    INSERT INTO entries(id,game_id,platform,ext_id,title,playtime_min,first_seen_at)
    VALUES(1,1,'steam','one','Orbit',0,1);`);
  const insert = db.prepare(`INSERT INTO sessions(entry_id,source,kind,minutes,window_start,window_end,started_at,ended_at,created_at)
    VALUES(1,?,?,?,?,?,?,?,?)`);
  function add(kind, amount, from, to, timed = false) {
    insert.run(kind === 'play' ? 'manual' : 'inferred', kind, amount, from, to, timed ? from : null, timed ? to : null, to);
    db.prepare('UPDATE entries SET playtime_min=playtime_min+? WHERE id=1').run(amount);
  }
  return { db, add };
}

test('the TV clock distinguishes timed play, window-only play and estimates in the same reporting period', (t) => {
  const { db, add } = library(t);
  add('play', 60, noon(1), noon(1) + 3600000, true);
  add('play', 21, noon(2), noon(2) + 7200000);
  add('estimate', 2, new Date(2026, 0, 3).getTime(), new Date(2026, 0, 7).getTime());
  flushRollups(db);
  const year = computeStats(db, { range: 'year:2026', now });
  const calendar = heatmap(db, { year: 2026 });
  assert.equal(year.tracked_minutes, 81);
  assert.equal(year.estimated_minutes, 2);
  assert.equal(year.total_minutes, 83);
  // Split two minutes across four days without manufacturing two extra minutes.
  assert.equal(sum(Object.values(calendar.estimated_days)), year.estimated_minutes);
  assert.equal(sum(Object.values(calendar.days)), year.total_minutes);
  assert.deepEqual(Object.values(calendar.estimated_days).filter(Boolean).sort(), [1, 1]);
  const raw = punchcard(db, { range: '365d', now });
  const { clock } = showcaseExtras(db, { now });
  assert.equal(clock.total_minutes, 60);
  assert.equal(clock.untimed_minutes, 21);
  assert.equal(clock.tracked_minutes, 81);
  assert.equal(clock.total_minutes, raw.total_minutes);
  assert.equal(clock.untimed_minutes, raw.untimed_minutes);
  assert.equal(sum(clock.hours), 60);
  assert.equal(sum(clock.weekday), 60);
  assert.equal(sum(clock.platforms[0].hours), 60);
});

test('a rounded weekday grid is not the clock denominator', (t) => {
  const { db, add } = library(t);
  add('play', 60, noon(1) + 3600000, noon(1) + 7200000, true);
  add('play', 1, noon(2) - 30000, noon(2) + 30000, true);
  add('play', 1, noon(3) - 6000, noon(3) + 54000, true);
  flushRollups(db);
  const { clock } = showcaseExtras(db, { now });
  assert.equal(sum(clock.grid.flat()), 63);
  assert.equal(sum(clock.hours), 62);
  assert.equal(clock.total_minutes, 62);
  assert.equal(clock.untimed_minutes, 0);
});

test('window-only play never manufactures a peak hour', (t) => {
  const { db, add } = library(t);
  add('play', 90, noon(2), noon(2) + 7200000);
  flushRollups(db);
  assert.equal(showcaseExtras(db, { now }).clock, null);
});
