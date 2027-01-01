// The Apple TV's charts read from /showcase: the year race, platforms by year, the week-by-hour grid,
// the rarity spread and today's hours. Each must add up to the numbers the TV shows beside it.
import { dayKey } from '../src/services/stats.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';
import { seedDemo } from '../src/demo.js';
import { raritySpread, RARITY_STEPS } from '../src/services/showcase.js';
import { violations } from './helpers/tv-contract.js';

const quiet = { info() {}, warn() {}, error() {} };

async function showcase(seed) {
  const inst = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  try {
    seed?.(inst.app.db);
    await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
    const res = await fetch(`http://127.0.0.1:${inst.server.address().port}/api/v1/showcase`);
    assert.equal(res.status, 200);
    return await res.json();
  } finally { inst.close(); }
}

const sum = (a) => a.reduce((x, y) => x + y, 0);

// A day late in the year: on January 1 the demo has no play in the new year yet, so there is no race to check.
const lateInTheYear = (t) => t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16, 12).getTime() });

test('demo: the year race is the year\'s top games, month by month, adding up to their year', async (t) => {
  lateInTheYear(t);
  const s = await showcase((db) => seedDemo(db, {}));
  assert.deepEqual(violations(s), []);
  const stamp = new Date(s.generated_at);
  assert.equal(s.reporting_day, dayKey(s.generated_at));
  assert.equal(s.reporting_hour, stamp.getHours());
  assert.equal(s.reporting_offset, -stamp.getTimezoneOffset() || 0);
  assert.equal(s.reporting_zone, Intl.DateTimeFormat().resolvedOptions().timeZone);
  const race = s.year_race;
  assert.ok(race, 'there is a race');
  assert.equal(race.year, new Date().getFullYear());
  assert.equal(race.months[0], `${race.year}-01`);
  assert.equal(race.months.length, new Date().getMonth() + 1, 'January to this month');
  assert.ok(race.games.length >= 2 && race.games.length <= 6);
  const top = new Map(s.year_stats.top_games.map((g) => [g.game_id, g.minutes]));
  for (const g of race.games) {
    assert.equal(g.minutes.length, race.months.length);
    assert.ok(g.minutes.every((m) => m >= 0));
    if (top.has(g.game_id)) assert.ok(Math.abs(sum(g.minutes) - top.get(g.game_id)) <= 1, `${g.title}: months add up to its year`);
  }
  const totals = race.games.map((g) => sum(g.minutes));
  assert.deepEqual(totals, [...totals].sort((a, b) => b - a), 'most played first');
  assert.ok(s.art[race.games[0].game_id], 'art for the racers');
});

test('demo: platforms by year, the week grid, rarity and today\'s hours agree with their totals', async (t) => {
  lateInTheYear(t);
  const s = await showcase((db) => seedDemo(db, {}));
  const years = s.platform_years.map((y) => y.year);
  assert.deepEqual(years, [...years].sort((a, b) => a - b), 'oldest first');
  const thisYear = s.platform_years.find((y) => y.year === s.year);
  assert.ok(Math.abs(sum(thisYear.platforms.map((p) => p.minutes)) - s.year_stats.total_minutes) <= 2, 'this year adds up to the year');
  const g = s.clock.grid;
  assert.equal(g.length, 7);
  assert.ok(g.every((row) => row.length === 24));
  for (let h = 0; h < 24; h++) assert.ok(Math.abs(sum(g.map((row) => row[h])) - s.clock.hours[h]) <= 4, `hour ${h}`); // 7 values each rounded
  for (let w = 0; w < 7; w++) assert.ok(Math.abs(sum(g[w]) - s.clock.weekday[w]) <= 12, `weekday ${w}`); // 24 values each rounded
  // each platform by hour: together they make the clock's hours, most played first
  const pl = s.clock.platforms;
  assert.ok(pl.length >= 1 && pl.every((p) => p.hours.length === 24 && p.hours.every((m) => m >= 0)));
  for (let h = 0; h < 24; h++) assert.ok(Math.abs(sum(pl.map((p) => p.hours[h])) - s.clock.hours[h]) <= 2, `platform hours at ${h}`);
  const tot = pl.map((p) => sum(p.hours));
  assert.deepEqual(tot, [...tot].sort((a, b) => b - a), 'most played first');
  assert.equal(s.rarity.steps.length, RARITY_STEPS.length);
  assert.equal(sum(s.rarity.steps.map((x) => x.count)), s.rarity.total);
  assert.equal(s.today.hours.length, 24);
  // the hours hold timed play; play known only by a sync window has no hour, so they can fall short.
  // (the demo's daily syncs come at 4 AM: before then, today has no play yet, and no hours)
  assert.ok(sum(s.today.hours) <= s.today.total_minutes + 1, 'today\'s hours fit inside today');
  if (!s.today.total_minutes) assert.equal(sum(s.today.hours), 0, 'no play today, no hours');
});

test('demo: early on January 1 the new year has no race yet, and the older years stay', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 0, 1, 3, 30).getTime() });
  const s = await showcase((db) => seedDemo(db, {}));
  assert.deepEqual(violations(s), []);
  assert.equal(s.year, 2027);
  assert.equal(s.year_race, null);
  assert.ok(s.platform_years.length && s.platform_years.every((y) => y.year < 2027));
});

test('an empty library: no race, no years, no rarity, a flat today', async () => {
  const s = await showcase();
  assert.deepEqual(violations(s), []);
  assert.equal(s.year_race, null);
  assert.deepEqual(s.platform_years, []);
  assert.equal(s.rarity, null);
  assert.deepEqual(s.today.hours, Array(24).fill(0));
});

test('rarity steps: from is in, to is out, 100% is in the last', () => {
  const library = (rs) => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE entries(id INTEGER PRIMARY KEY, excluded INTEGER); INSERT INTO entries VALUES (1, 0), (2, 1); CREATE TABLE achievements(entry_id, unlocked, unlocked_at, rarity)');
    const add = db.prepare('INSERT INTO achievements VALUES (?, ?, NULL, ?)');
    for (const r of rs) add.run(1, 1, r);
    // none of these count: still locked, in a copy left out, of no known rarity
    if (rs.length) { add.run(1, 0, 3); add.run(2, 1, 3); add.run(1, 1, null); }
    return db;
  };
  const out = raritySpread(library([0, 0.99, 1, 4.99, 5, 10, 25, 49.9, 50, 100, -1]));
  assert.deepEqual(out.steps.map((x) => x.count), [2, 2, 1, 1, 2, 2]);
  assert.equal(out.total, 10, 'a negative rarity is not counted');
  assert.equal(raritySpread(library([])), null);
});

test('the year race names each month\'s own top game, even one outside the year\'s top six', async t => {
  // A year with only January cannot have a January winner outside the
  // annual top six. Fix the reporting day and create our own seventh game.
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16, 12).getTime() });
  let outsider;
  const s = await showcase((db) => {
    seedDemo(db, {});
    const year = new Date().getFullYear();
    const title = 'January guest';
    const id = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, ?, ?)').run(title, title.toLowerCase(), Date.now(), Date.now()).lastInsertRowid);
    const g = {id, title};
    const jan = db.prepare(`SELECT game_id, SUM(minutes) m FROM play_days WHERE excluded = 0 AND day BETWEEN ? AND ? GROUP BY game_id ORDER BY m DESC LIMIT 1`).get(`${year}-01-01`, `${year}-01-31`);
    const row = db.prepare('SELECT session_id, entry_id, platform FROM play_days LIMIT 1').get();
    db.prepare('INSERT INTO play_days (session_id, entry_id, game_id, platform, day, minutes) VALUES (?, ?, ?, ?, ?, ?)')
      .run(row.session_id, row.entry_id, g.id, row.platform, `${year}-01-20`, (jan?.m || 0) + 30);
    outsider = g;
  });
  const race = s.year_race;
  assert.deepEqual(violations(s), []);
  assert.ok(Array.isArray(race.leaders));
  const jan = race.leaders.find((l) => l.month === `${race.year}-01`);
  assert.equal(jan.game_id, outsider.id);
  assert.equal(jan.title, outsider.title);
  assert.ok(!race.games.some((g) => g.game_id === outsider.id), 'it is not one of the racers');
  // every leader is a real month of the race, in order, and no racer beats it in its month
  const at = new Map(race.months.map((k, i) => [k, i]));
  let last = -1;
  for (const l of race.leaders) {
    assert.ok(at.has(l.month)); assert.ok(at.get(l.month) > last); last = at.get(l.month);
    for (const g of race.games) assert.ok(g.minutes[at.get(l.month)] <= l.minutes + 0.1, `${g.title} in ${l.month}`);
  }
});
