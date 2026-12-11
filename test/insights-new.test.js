// New findings on Insights: what changed against the period before, comfort games, when you usually
// start, a binge or a slow burn, and what you finish by length (only with IGDB's times to beat).
// Each is said only when the range can carry it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { flushRollups } from '../src/services/rollup.js';
import { findings } from '../src/services/findings.js';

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
    assert.equal(text(find(w.d, '365d', 'finish_length')), 'You finished 3 of 4 games under 20 hours you played, and 1 of 3 over 60.');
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
