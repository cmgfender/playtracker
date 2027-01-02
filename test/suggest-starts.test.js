import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb } from '../src/db.js';
import { suggest, workOf } from '../src/services/suggest.js';
import { startPattern, startHabits, preferStarts } from '../src/services/suggest-starts.js';

const DAY = 86_400_000;
const NOW = new Date(2026, 10, 7, 10).getTime();
const SEEN = NOW - 500 * DAY;
const times = Array.from({ length: 12 }, (_, i) => NOW - (120 - 6 * i) * DAY);
const history = (matches = () => true) => [
  ...times.map((at, i) => ({ seen: SEEN, at, tags: new Set([matches(i) ? 'Puzzle' : 'Adventure']) })),
  ...Array.from({ length: 48 }, () => ({ seen: SEEN, at: null, tags: new Set(['Adventure']) })),
];

test('only repeated choices beyond the available supply count, with separate evidence by time', () => {
  const items = history();
  assert.equal(startPattern(items, NOW).get('Puzzle').hits, 12);
  assert.equal(startPattern(items, NOW).get('Puzzle').when, 'in the morning');
  assert.equal(startPattern(items, NOW + 8 * 3_600_000), null, 'a morning-only habit does not drive evening picks');
  const spread = items.map((w, i) => w.at && i % 2 ? { ...w, at: w.at + 8 * 3_600_000 } : w);
  assert.equal(startPattern(spread, NOW + 8 * 3_600_000).get('Puzzle').when, '', 'both periods support an all-day pattern');
  assert.equal(startPattern(history((i) => i < 9), NOW), null, 'the last three choices disagree with the older habit');
  assert.equal(startPattern(items, NOW + 365 * DAY), null, 'stale habit');
  assert.equal(startPattern(items.slice(1), NOW), null);
  for (const matches of [(i) => i < 6, (i) => i >= 6, (i) => i % 3 === 0]) assert.equal(startPattern(history(matches), NOW), null);
  assert.equal(startPattern(items.map((w) => ({ ...w, tags: new Set(['Puzzle']) })), NOW), null, 'nothing else to choose');
  assert.equal(startPattern(items.map((w) => w.at ? w : { ...w, seen: NOW - DAY }), NOW), null, 'later purchases are not past alternatives');
  assert.equal(startPattern([...items, ...items], NOW), null, 'shared dates');
  assert.equal(startPattern(items, times.at(-1)), null, 'no future starts');
  assert.equal(startPattern(items.map((w, i) => w.at ? { ...w, at: NOW - (i + 1) * DAY } : w), NOW), null, 'brief burst');
});

function library(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const rows = [];
  const add = (title, tag, at = null) => {
    const id = rows.length + 1;
    const minutes = at ? 30 : 0;
    rows.push({ id, title, work: workOf(title), minutes });
    db.prepare('INSERT INTO games(id,title,norm_title,created_at,updated_at) VALUES(?,?,?,?,?)').run(id, title, title.toLowerCase(), SEEN, SEEN);
    db.prepare("INSERT INTO entries(id,game_id,platform,ext_id,title,first_seen_at,playtime_min) VALUES(?,?,'steam',?,?,?,?)").run(id, id, String(id), title, SEEN, minutes);
    db.prepare("INSERT INTO game_tags(game_id,kind,name) VALUES(?,'genre',?)").run(id, tag);
    if (at) db.prepare("INSERT INTO sessions(entry_id,kind,source,confidence,minutes,started_at,ended_at,created_at) VALUES(?,'play','sync','exact',30,?,?,?)")
      .run(id, at, at + 1_800_000, at + 1_800_000);
    return id;
  };
  for (const [i, at] of times.entries()) add(`Started ${i}`, 'Puzzle', at);
  for (let i = 0; i < 30; i++) add(`Other ${i}`, 'Adventure');
  const target = add('Quiet Garden', 'Puzzle');
  return { db, rows, target, add };
}

test('no inferred, imported, stale, ambiguous or earlier play can supply a missing start', (t) => {
  const { db, rows, add } = library(t);
  const learn = () => startHabits(db, rows, NOW)?.pattern.get('Puzzle')?.hits ?? 0;
  assert.equal(learn(), 12);
  for (const change of [
    "UPDATE sessions SET confidence = 'pinned' WHERE entry_id = 1",
    "UPDATE sessions SET confidence = 'window', started_at = NULL WHERE entry_id = 1",
    "UPDATE sessions SET source = 'import' WHERE entry_id = 1",
    "UPDATE sessions SET kind = 'estimate' WHERE entry_id = 1",
    'UPDATE sessions SET minutes = 1 WHERE entry_id = 1',
    'UPDATE sessions SET created_at = ended_at + 86400001 WHERE entry_id = 1',
    "INSERT INTO sessions(entry_id,kind,source,minutes,created_at) VALUES (1,'baseline','sync',20,1)",
    "INSERT INTO achievements(entry_id,ach_id,unlocked,unlocked_at,first_seen_at,updated_at) VALUES(1,'first',1,1,1,1)",
    'UPDATE entries SET baseline_min = 5 WHERE id = 1',
    'UPDATE entries SET first_played_at = first_seen_at WHERE id = 1',
    'UPDATE entries SET excluded = 1 WHERE id = 1',
    'UPDATE games SET hidden = 1 WHERE id = 1',
    "UPDATE games SET started_on = '2020-01-01' WHERE id = 1",
    "INSERT INTO sessions(entry_id,kind,source,minutes,created_at) VALUES (1,'play','import',20,1)",
  ]) {
    db.exec('SAVEPOINT scenario');
    db.exec(change);
    assert.equal(learn(), 0, change);
    db.exec('ROLLBACK TO scenario; RELEASE scenario');
    assert.equal(learn(), 12, 'the original observations are restored');
  }
  const at = NOW - DAY * 6;
  db.prepare("INSERT INTO sessions(entry_id,kind,source,confidence,minutes,started_at,ended_at,created_at) VALUES(1,'play','manual','exact',30,?,?,?)")
    .run(at, at + 1_800_000, at + 1_800_000);
  assert.equal(learn(), 12, 'replaying the same game adds no extra evidence');
  add('Started 0 Remastered', 'Puzzle');
  assert.equal(learn(), 0, 'a second edition does not establish two first starts');
});

test('one adjacent swap at most and only with comparable fit, intent and enjoyment', (t) => {
  const { db, rows, target } = library(t);
  const make = (id) => ({ g: { id, status: 'unset', work: rows[id - 1].work }, score: 0.75, match: true, x: { why: {}, s: { fresh: 1, fit: 0.7 } } });
  const habits = startHabits(db, rows, NOW);
  const trial = (edit, ok = false) => {
    const candidates = [make(14), make(15), make(target)];
    const feedback = new Map();
    edit(candidates[1], candidates[2], feedback);
    const before = candidates.map((c) => [c.g.id, c.score, c.forecast?.value]);
    preferStarts(db, candidates, habits, feedback);
    assert.deepEqual(candidates.map((c) => [c.g.id, c.score, c.forecast?.value]), ok ? [before[0], before[2], before[1]] : before, String(edit));
    assert.equal(candidates.some((c) => c.x.why.choice), ok);
  };
  trial(() => {}, true);
  trial((a, b) => { a.forecast = { value: 8 }; b.forecast = { value: 8.25 }; }, true);
  trial((a, b) => { a.forecast = { value: 9 }; b.forecast = { value: 8.99 }; });
  trial((a) => { a.forecast = { value: 9 }; });
  trial((a, b) => { b.forecast = { value: 7.9 }; });
  trial((a, b) => { b.x.s.fit = 0.69; });
  trial((a, b) => { b.score -= 0.016; });
  trial((a, b, feedback) => feedback.set(a.g.id, { action: 'wanted' }));
  for (const key of ['favorite', 'is_played', 'ach_unlocked', 'lp', 'rating', 'minutes']) trial((a, b) => { b.g[key] = 1; });
  for (const key of ['before', 'reviews', 'passed', 'busy', 'alike', 'tonight']) trial((a, b) => { b.x.why[key] = { negative: true }; });
  for (const key of ['taste', 'next', 'sequel']) trial((a) => { a.x.why[key] = {}; });
  trial((a) => { a.g.status = 'backlog'; });
  trial((a, b) => { b.match = false; });
  trial((a, b) => { b.x.edition = {}; });
});

test('the real picker explains a choice without creating ratings or changing other modes', (t) => {
  const { db, target } = library(t);
  const get = (seed, opts) => suggest(db, { mode: 'new', count: 10, seed, now: NOW, ...opts }).picks;
  const choice = (p) => p.reasons.find((r) => r.id === 'choice');
  let changed = 0;
  for (let seed = 1; seed <= 36; seed++) {
    const list = get(seed);
    const promoted = list.find(choice);
    if (!promoted) continue;
    changed++;
    assert.equal(promoted.game_id, target);
    assert.match(choice(promoted).text, /Puzzle.*12 of 12.*morning/);
    assert.equal(promoted.forecast, null);
    assert.deepEqual(get(seed, { count: 3 }), list.slice(0, 3));
    for (const mode of ['auto', 'surprise', 'tried', 'finish', 'keep', 'rediscover', 'quick']) assert.ok(!get(seed, { mode }).some(choice));
    assert.ok(!get(seed, { q: 'puzzle' }).some(choice));
  }
  assert.ok(changed > 0, 'at least one supported near-tie');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM game_forecasts').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM games WHERE rating IS NOT NULL').get().n, 0);
});

// Train a simple, reliable rating model with only explicit ratings. Keep the
// later outcomes out of the library until both shortlists have been frozen.
function ratedLibrary(t) {
  const lib = library(t);
  const { db, add } = lib;
  const score = (id, value) => db.prepare("INSERT INTO game_meta(game_id,igdb_id,matched_by,name,rating,rating_count,fetched_at) VALUES(?,?,'title','Test',?,500,?)").run(id, id, value, SEEN);
  for (let i = 0; i < 100; i++) {
    const id = add(`Rated ${i}`, i % 2 ? 'Adventure' : 'Puzzle');
    const rating = 3 + i % 7;
    db.prepare("UPDATE games SET rating = ?, status = 'completed' WHERE id = ?").run(rating, id);
    score(id, 50 + (i % 7) * 7);
  }
  return { ...lib, score };
}

test('an enjoyment guess after a first play cannot become a pre-play forecast', (t) => {
  const { db, add, score } = ratedLibrary(t);
  const tried = add('Tried', 'Puzzle', NOW - 150 * DAY);
  score(tried, 91);
  const result = suggest(db, { mode: 'tried', seed: 42, now: NOW, count: 10 });
  assert.ok(result.picks.find((p) => p.game_id === tried)?.forecast > 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM game_forecasts WHERE game_id = ?').get(tried).n, 0);
  const again = add('Tried Remastered', 'Puzzle');
  score(again, 91);
  const copy = suggest(db, { mode: 'new', seed: 42, q: 'Tried Remastered', now: NOW, count: 10 });
  assert.equal(copy.picks[0].game_id, again);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM game_forecasts WHERE game_id = ?').get(again).n, 0);
});

test('paired first ten and first three on the same games with and without reliable dates', (t) => {
  const { db, target, score } = ratedLibrary(t);
  for (let id = 13; id <= target; id++) score(id, 92);
  const freeze = () => Array.from({ length: 512 }, (_, i) => {
    const out = suggest(db, { mode: 'new', seed: i + 1, now: NOW, count: 10 });
    assert.equal(out.forecast.orders, true);
    return out.picks.map((p) => ({ id: p.game_id, value: p.forecast, score: p.score }));
  });
  const after = freeze();
  db.exec("UPDATE sessions SET source = 'import'");
  const before = freeze();
  // Only the known time of first use changed. No label for any future choice or rating went into the picker.
  const coverage = (lists, n) => lists.filter((list) => list.slice(0, n).some((p) => p.id === target)).length;
  for (const n of [1, 3, 10]) {
    const a = coverage(before, n); const b = coverage(after, n);
    t.diagnostic(`Synthetic repeated choice at ${n} across 512 seeds: ${a} before, ${b} after`);
    const opportunities = before.filter((list) => list[n]?.id === target).length;
    if (n < 10) assert.equal(b - a, opportunities, 'an eligible tie moves one place, and only one');
    assert.ok(b > a);
  }
  for (const [i, list] of after.entries()) {
    assert.equal(new Set(list.map((p) => p.id)).size, 10);
    for (const [pos, pick] of list.entries()) {
      const old = before[i].findIndex((p) => p.id === pick.id);
      if (old >= 0) {
        assert.ok(Math.abs(old - pos) <= 1);
        assert.deepEqual(pick, before[i][old], 'a different order never rewrites an estimate');
      } else assert.equal(pos, 9, 'only the boundary pick may enter the top ten');
      assert.ok(pick.value >= before[i][pos].value, 'no loss of forecast quality in the equal-score fixture');
    }
  }
});
