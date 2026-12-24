// New findings on Insights: what changed against the period before, comfort games, when you usually
// start, a binge or a slow burn, and what you finish by length (only with IGDB's times to beat).
// Each is said only when the range can carry it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { flushRollups } from '../src/services/rollup.js';
import { findings } from '../src/services/findings.js';
import { weekdayMinutes } from '../src/services/insights.js';

const DAY = 86_400_000;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const at = (daysAgo, hour) => { const d = new Date(Date.now() - daysAgo * DAY); d.setHours(hour, 0, 0, 0); return d.getTime(); };
const text = (f) => f.parts.map((p) => (typeof p === 'string' ? p : p.t ?? p.b ?? p.d)).join('');

function world() {
  const a = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  const d = a.app.db;
  d.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('steam', 'Steam', '{}', 1, 0)").run();
  let n = 0;
  const game = (title, { status = 'unset', ttb = null } = {}) => {
    const g = Number(d.prepare('INSERT INTO games(title, norm_title, status, created_at, updated_at) VALUES (?, ?, ?, 0, 0)').run(title, title.toLowerCase(), status).lastInsertRowid);
    const e = Number(d.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, excluded, first_seen_at) VALUES (1, ?, 'steam', ?, ?, 0, 0, 0)").run(g, String(++n), title).lastInsertRowid);
    if (ttb) d.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, ttb_main, fetched_at) VALUES (?, ?, 'title', ?, ?, 0)").run(g, n, title, ttb);
    return e;
  };
  const ins = d.prepare(`INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, confidence, created_at) VALUES (?, 'sync', 'play', ?, ?, ?, 'exact', ?)`);
  const play = (e, start, min) => { ins.run(e, min, start, start + min * 60_000, start + min * 60_000); d.prepare('UPDATE entries SET playtime_min = playtime_min + ? WHERE id = ?').run(min, e); };
  return { a, d, game, play, done: () => flushRollups(d) };
}
const find = (d, range, id) => findings(d, { range, limit: 50 }).findings.find((f) => f.id === id);

test('what changed: sittings got shorter than in the same span before; not said for small changes', () => {
  const w = world();
  try {
    const e = w.game('Hades');
    for (let i = 0; i < 12; i++) w.play(e, at(35 + i * 2, 20), 120); // the 30 days before: two hours a sitting
    for (let i = 0; i < 12; i++) w.play(e, at(2 + i * 2, 20), 60); // the last 30 days: one hour
    w.done();
    const f = find(w.d, '30d', 'changed');
    assert.equal(f?.title, 'Shorter sittings');
    assert.match(text(f), /^Your sessions got shorter: 1 hour on average in the last 30 days, against 2 hours in the 30 days before\.$/);
    assert.equal(find(w.d, 'all', 'changed'), undefined, 'all time has no period before it');
  } finally { w.a.close(); }
});

test('a finished month runs from its first midnight to its last: its first morning is in it, the morning after is not', () => {
  const w = world();
  const on = (m, d, h) => new Date(2025, m - 1, d, h).getTime();
  try {
    const e = w.game('Celeste');
    for (let i = 0; i < 11; i++) w.play(e, on(5, 5 + i * 2, 20), 120); // May: two hours a sitting
    for (let i = 0; i < 9; i++) w.play(e, on(6, 5 + i * 2, 20), 60); // June: one hour
    w.play(e, on(6, 1, 9), 60); // the tenth of June, on its first morning
    const ach = w.d.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, rarity, first_seen_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, 0, 0)');
    ach.run(e, 'a', 'First morning', on(6, 1, 9), 4);
    ach.run(e, 'b', 'Month after', on(7, 1, 9), 1);
    w.done();
    assert.match(text(find(w.d, 'month:2025-06', 'rare')), /^One of your unlocks .*The rarest: First morning in Celeste \(4\.0%\)\.$/);
    assert.equal(find(w.d, 'month:2025-05', 'rare'), undefined, 'and not in the month before');
    assert.match(text(find(w.d, 'month:2025-06', 'changed')), /^Your sessions got shorter: 1 hour on average .*, against 2 hours in the 30 days before\.$/);
  } finally { w.a.close(); }
});

test('the weekdays of a finished month: the night of its last day is in it, the night after is not', () => {
  const w = world();
  const on = (m, d, h) => new Date(2025, m - 1, d, h).getTime();
  try {
    const e = w.game('Celeste');
    w.play(e, on(6, 10, 20), 60); // a Tuesday
    w.play(e, on(7, 1, 1), 40); // Monday June 30, past midnight
    w.play(e, on(7, 2, 1), 30); // Tuesday July 1, past midnight
    w.done();
    assert.deepEqual(weekdayMinutes(w.d, { fromDay: '2025-06-01', toDay: '2025-06-30' }).minutes, [0, 40, 60, 0, 0, 0, 0]);
  } finally { w.a.close(); }
});

test('a comfort game: months and months of it, none holding most; a game binged once is not one', () => {
  const w = world();
  try {
    const stardew = w.game('Stardew Valley');
    const elden = w.game('Elden Ring');
    for (let m = 0; m < 10; m++) w.play(stardew, at(5 + m * 31, 21), 90);
    for (let m = 0; m < 9; m++) w.play(elden, at(6 + m * 31, 21), m === 0 ? 3000 : 40); // one huge month
    w.done();
    const f = find(w.d, 'all', 'comfort');
    assert.ok(f, 'found');
    assert.match(text(f), /^Stardew Valley has been in your rotation for 10 different months, 15 hours of tracked play in all\.$/);
  } finally { w.a.close(); }
});

test('when you start: weeknights and weekends apart when they differ; a start after midnight is the night before', () => {
  const w = world();
  try {
    const e = w.game('Balatro');
    for (let i = 1; i <= 60; i++) {
      const d = new Date(at(i, 12)); const wd = d.getDay();
      if (wd === 5 || wd === 6) w.play(e, at(i, 23) + 3_600_000, 45); // Friday and Saturday: just after midnight
      else if (wd >= 1 && wd <= 4) w.play(e, at(i, 19), 45);
    }
    w.done();
    const f = find(w.d, '365d', 'starts');
    assert.equal(text(f), 'You usually start around 7 p.m. on weeknights and around midnight on Friday and Saturday.');
  } finally { w.a.close(); }
});

test('a binge: most of a new game\'s hours in its first week', () => {
  const w = world();
  try {
    const e = w.game('Vampire Survivors');
    for (let i = 0; i < 6; i++) w.play(e, at(60 - i, 20), 90);
    for (let i = 0; i < 4; i++) w.play(e, at(40 - i * 7, 20), 30);
    w.done();
    const f = find(w.d, '365d', 'binge');
    assert.equal(text(f), 'Vampire Survivors: 82% of its hours came in its first week.');
  } finally { w.a.close(); }
});

test('what you finish by length: only with IGDB\'s times to beat for enough games', () => {
  const w = world();
  try {
    const short = [0, 1, 2, 3].map((i) => w.game(`Short ${i}`, { status: i < 3 ? 'completed' : 'unset', ttb: 8 * 60 }));
    const long = [0, 1, 2].map((i) => w.game(`Long ${i}`, { status: i < 1 ? 'beaten' : 'unset', ttb: 80 * 60 }));
    for (const e of [...short, ...long]) w.play(e, at(10, 20), 120);
    w.done();
    // all time: every finished game, dated or not
    assert.equal(text(find(w.d, 'all', 'finish_length')), 'You finished 3 of 4 games under 20 hours you played, and 1 of 3 over 60.');
    // a range: only games finished in it, by the dates Year in review counts (none dated yet: not said)
    assert.equal(find(w.d, '365d', 'finish_length'), undefined, 'finished, but not on a day in the range');
    const day = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    w.d.prepare("UPDATE games SET completed_on = ? WHERE status = 'completed'").run(day(at(10, 20)));
    w.d.prepare("UPDATE games SET beaten_on = ? WHERE status = 'beaten'").run(day(at(10, 20)));
    // (finished long ago and played again now: not finished in this range)
    w.d.prepare("UPDATE games SET completed_on = '2001-05-01' WHERE title = 'Short 0'").run();
    assert.equal(text(find(w.d, '365d', 'finish_length')), 'In the last 365 days, you finished 2 of 4 games under 20 hours you played, and 1 of 3 over 60.');
    w.d.prepare('DELETE FROM game_meta').run();
    assert.equal(find(w.d, '365d', 'finish_length'), undefined, 'no times to beat: not said');
  } finally { w.a.close(); }
});

test('milestones coming up say around when, at the last 30 days\' pace; never for one far off or without recent play', async () => {
  const { milestones } = await import('../src/services/milestones.js');
  const w = world();
  try {
    const e = w.game('Baldur\'s Gate 3');
    const old = w.game('Old Game');
    w.play(old, at(200, 20), 40 * 60); // 40 hours, long ago
    for (let i = 0; i < 30; i++) w.play(e, at(i, 20), 120); // 60 hours in 30 days: 2 hours a day
    w.done();
    const m = milestones(w.d, { all: true });
    const game = m.coming.find((c) => c.kind === 'game_hours' && c.game_id === 1);
    assert.equal(game.target, 100);
    // 40 hours left at 2 hours a day: 20 days
    const day = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    assert.equal(game.eta, day(20));
    const oldG = m.coming.find((c) => c.kind === 'game_hours' && c.game_id === 2);
    assert.ok(!oldG || !oldG.eta, 'no recent play: no date');
  } finally { w.a.close(); }
});

test('Year in review opens with a story: the first month, a month one game ruled, the last months, new and finished', async () => {
  const { yearInReview } = await import('../src/services/stats.js');
  const w = world();
  try {
    const y = new Date().getFullYear() - 1;
    const day = (m, d) => new Date(y, m, d, 20).getTime();
    const witcher = w.game('The Witcher 3');
    const forza = w.game('Forza Horizon 5', { status: 'completed' });
    const bg3 = w.game('Baldur\'s Gate 3');
    w.play(witcher, day(0, 10), 600); w.play(witcher, day(1, 10), 300);
    w.play(forza, day(2, 10), 900); w.play(witcher, day(2, 12), 100);
    w.play(witcher, day(5, 10), 200);
    for (const m of [8, 9, 10]) w.play(bg3, day(m, 10), 800);
    w.done();
    w.d.prepare("UPDATE games SET completed_on = ? WHERE title = 'Forza Horizon 5'").run(`${y}-03-20`);
    const r = yearInReview(w.d, y);
    const t = r.story.parts.map((p) => (typeof p === 'string' ? p : p.t ?? p.b)).join('');
    assert.equal(t, `${y} opened with The Witcher 3. Forza Horizon 5 ruled March, and Baldur's Gate 3 took the autumn. 3 new games, 1 finished.`);
    assert.ok(r.story.parts.some((p) => p.g === 3 && p.t === 'Baldur\'s Gate 3'), 'games are linked');
    // a year with too little in it tells no story
    assert.equal(yearInReview(w.d, y - 1).story, null);
  } finally { w.a.close(); }
});

test('this week last year, on Today: the game that held it, "about" when the record is estimated', async () => {
  const { brief } = await import('../src/services/brief.js');
  const w = world();
  try {
    const e = w.game('Stardew Valley');
    const now = w.game('Hades');
    w.play(now, at(1, 20), 60);
    const ago = new Date(); ago.setFullYear(ago.getFullYear() - 1); ago.setDate(ago.getDate() - 2); ago.setHours(20, 0, 0, 0);
    w.play(e, ago.getTime(), 300);
    w.done();
    const b = brief(w.d);
    assert.equal(b.last_year.parts.map((p) => (typeof p === 'string' ? p : p.t ?? p.b)).join(''), 'This week last year you were deep in Stardew Valley (5 hours).');
    assert.equal(b.last_year.estimated, false);
  } finally { w.a.close(); }
});
