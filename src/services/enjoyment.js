// How much might you enjoy a game you have not played? A forecast on your own rating scale,
// learned from the ratings you gave, for "What should I play?" (services/suggest.js).
//
// Every rated game is one example. A small ridge regression starts from your average and learns how
// far your ratings follow the game's IGDB score, and where there is proof of it, the genres, themes,
// modes, perspectives, studios and series you rate higher or lower than the rest. The method is
// Specto's, learned again from games: nothing about films carries over but the way of checking.
//
// A forecast has to earn its place on this library, or there is none:
//   - it is made for rated games it has not seen (held out in fifths, editions of a game together)
//     and must land closer than always answering your usual rating
//   - it must do so again on the games you played last, learning from the ones before only. Ratings
//     carry no date, so the last time a game was played stands in for one
//   - the held-out games it puts first must be ones you did rate higher, or it may not order picks
//   - the simplest set of clues is used; a richer one only where it is clearly closer on both
//
// A forecast is never stored, exported or written to a game's rating. Hours, status, favorites and
// "Not now" are not ratings, and are not read as one.
import { memo } from './stats.js';
import { baseOf } from './duplicates.js';
import { reviewsFor } from './steamreviews.js';

// Where IGDB's players gave no score, Steam's reviews stand in, on IGDB's scale: Steam's run from 30 to 97
// where IGDB's run from 60 to 95. Measured on a real library, on ratings held back: a guess from the stand-in misses by
// 0.53 stars, from IGDB's own score by 0.43, from neither by 0.57. Beside IGDB's it adds nothing (0.43), so it
// is no clue of its own; and it is never learned from.
const steamAs = (r) => ({ score: 47.4 + 0.41 * r.score, votes: Math.min(300, r.total), steam: r.percent });
/** Fills in the score of games IGDB has none for. reviews: Map(id -> reviews). */
export const standIn = (games, reviews) => games.map((g) => (g.score > 0 && g.votes > 0) || !reviews.get(g.id) ? g : { ...g, ...steamAs(reviews.get(g.id)) });

export const MIN_RATINGS = 40;
const NEWEST = 800; // ratings learned from at most, the games played last
const FOLDS = 5;
const PENALTY = 12;
const OPEN = 1; // a lighter penalty for the IGDB score: one clue every rating speaks to
const BETTER = 0.95; // at most this share of the usual rating's error
const RICHER = 0.97; // what more clues must bring the error down to
const TOP_GAIN = 0.3; // points out of 10 the first fifth must be rated above the average

const TASTE = { genre: 1, theme: 1, mode: 1, perspective: 1 };
const MAKERS = { developer: 1, franchise: 1 };
// the simplest first
const CLUES = [
  { id: 'score', score: true, tags: {} },
  { id: 'score_makers', score: true, tags: MAKERS },
  { id: 'score_taste', score: true, tags: { ...TASTE, ...MAKERS } },
  { id: 'taste', score: false, tags: { ...TASTE, ...MAKERS } },
];
const TAG_KINDS = Object.keys({ ...TASTE, ...MAKERS });

// a remaster is held out with its original too: they are two games here, but rated alike
const REMASTER = /\s*[-–—:(]*\s*(?:the )?(?:hd )?remaster(?:ed)?\)?$/i;
const workOf = (r) => baseOf({ title: String(r.title || '').replace(REMASTER, '') });

const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const middle = (list) => { const s = [...list].sort((a, b) => a - b); const n = s.length >> 1; return s.length % 2 ? s[n] : (s[n - 1] + s[n]) / 2; };

/** The clues of a game as [key, weight]. A list counts the same however long it is. */
function encode(g, clues) {
  const out = [];
  // few votes say little: the score is pulled to an ordinary 75 until there are dozens
  if (clues.score && g.score > 0 && g.votes > 0) out.push(['score', ((g.score - 75) / 10) * Math.sqrt(g.votes / (g.votes + 20))]);
  for (const kind in clues.tags) {
    const names = g.tags?.[kind];
    if (names?.length) for (const name of names) out.push([`${kind}|${name}`, clues.tags[kind] / Math.sqrt(names.length)]);
  }
  return out;
}

/**
 * encode() for these clues, each game worked out once: learning looks at every rated game ten times over.
 * @param {{ score: boolean, tags: Record<string, number> }} clues
 */
function encoder(clues) {
  const known = new Map();
  return (g) => {
    let list = known.get(g);
    if (!list) known.set(g, list = encode(g, clues));
    return list;
  };
}

/** Ridge regression by coordinate descent, so clues that go together share what they explain. */
function fit(rows, clues, coded = encoder(clues)) {
  const base = mean(rows.map((r) => r.rating));
  const left = Float64Array.from(rows, (r) => r.rating - base);
  const known = new Map();
  rows.forEach((r, i) => {
    for (const [key, x] of coded(r)) {
      let f = known.get(key);
      if (!f) known.set(key, f = { at: [], xs: [], penalty: key === 'score' ? OPEN : PENALTY, norm: 0, beta: 0 });
      f.at.push(i); f.xs.push(x); f.norm += x * x;
    }
  });
  const learned = [...known.values()].filter((f) => f.at.length > 1); // seen once: nothing to learn from
  // (the innermost loops of all: written plainly, since the iPhone runs them without a compiler)
  const n = left.length;
  let shift = 0;
  for (let pass = 0; pass < 12; pass++) {
    let d = 0;
    for (let i = 0; i < n; i++) d += left[i];
    d /= n;
    shift += d;
    for (let i = 0; i < n; i++) left[i] -= d;
    for (const f of learned) {
      const at = f.at; const xs = f.xs; const count = at.length;
      let sum = -f.penalty * f.beta;
      for (let j = 0; j < count; j++) sum += xs[j] * left[at[j]];
      const step = sum / (f.norm + f.penalty);
      f.beta += step;
      for (let j = 0; j < count; j++) left[at[j]] -= xs[j] * step;
    }
  }
  return (g, code = null) => {
    let value = base + shift;
    const by = [];
    for (const [key, x] of code ? code(g) : encode(g, clues)) {
      const f = known.get(key);
      if (!f?.beta) continue;
      value += f.beta * x;
      by.push([key, f.beta * x]);
    }
    return { value: Math.max(0, Math.min(10, value)), by };
  };
}

/** Forecasts for games held out of what they were learned from, beside the usual rating's answer. */
function test(rounds, clues, coded) {
  const out = [];
  for (const [train, held] of rounds) {
    const predict = fit(train, clues, coded);
    const usual = middle(train.map((r) => r.rating));
    for (const g of held) { const p = predict(g, coded); if (p.by.length) out.push({ rating: g.rating, value: p.value, usual }); }
  }
  return out;
}
const error = (list, key = 'value') => mean(list.map((x) => Math.abs(x[key] - x.rating)));
/** How much higher than the average the first fifth was really rated. */
function topGain(list) {
  const first = [...list].sort((a, b) => b.value - a.value).slice(0, Math.max(5, Math.round(list.length / 5)));
  return mean(first.map((x) => x.rating)) - mean(list.map((x) => x.rating));
}
const share = (list, ok) => Math.round((list.filter((x) => ok(Math.abs(x.value - x.rating) / 2)).length / list.length) * 100);

/**
 * Learns from rated games: [{ id, title, rating (0-10), score, votes, tags: { genre: [...] }, at (last played) }].
 * null when there are too few or a forecast does no better than your usual rating. Exported for the tests.
 */
export function learn(rated) {
  if (rated.length < MIN_RATINGS) return null;
  const rows = [...rated].sort((a, b) => (a.at || 0) - (b.at || 0) || a.id - b.id).slice(-NEWEST);
  const work = new Map(rows.map((r) => [r, workOf(r)]));
  // editions of one game are held out together: one would give the other's rating away
  const groups = new Map();
  for (const r of rows) { const k = work.get(r); groups.set(k, [...(groups.get(k) || []), r]); }
  const folds = Array.from({ length: FOLDS }, () => []);
  [...groups.values()].forEach((g, i) => folds[i % FOLDS].push(...g));
  const mixed = folds.map((held) => { const out = new Set(held); return [rows.filter((r) => !out.has(r)), held]; });
  // the later half in five steps, each learned from everything before it
  const step = (k) => Math.round(rows.length * (0.5 + k / 10));
  const later = [0, 1, 2, 3, 4].map((k) => {
    const held = rows.slice(step(k), step(k + 1));
    const keys = new Set(held.map((r) => work.get(r)));
    return [rows.slice(0, step(k)).filter((r) => !keys.has(work.get(r))), held];
  }).filter(([train, held]) => train.length >= MIN_RATINGS / 2 && held.length);

  let best = null;
  for (const clues of CLUES) {
    const coded = encoder(clues);
    // clues most rated games lack cannot be judged; and, of those already found, a set that covers fewer games
    // would be judged on easier ones
    const fails = (x, least, than) => x.length < least || error(x) > BETTER * error(x, 'usual') || (than && error(x) > RICHER * error(than));
    const a = test(mixed, clues, coded);
    if (fails(a, Math.max(MIN_RATINGS, rows.length / 2, best ? best.a.length * 0.98 : 0), best?.a)) continue;
    // (the second check is asked only of what passed the first: each learns five times over)
    const b = test(later, clues, coded);
    if (fails(b, MIN_RATINGS / 4, best?.b)) continue;
    best = { clues, a, b };
  }
  if (!best) return null;
  const { clues, a, b } = best;
  return {
    clues: clues.id,
    needs_tags: Object.keys(clues.tags).length > 0,
    predict: fit(rows, clues),
    usual: mean(rows.map((r) => r.rating)),
    ratings: rows.length,
    ranks: topGain(a) >= TOP_GAIN && topGain(b) >= TOP_GAIN,
    check: {
      games: a.length,
      error: error(a) / 2, usual_error: error(a, 'usual') / 2, later_error: error(b) / 2, later_usual_error: error(b, 'usual') / 2,
      close: share(a, (e) => e <= 0.3), far: share(a, (e) => e >= 1), top_gain: topGain(a) / 2, later_top_gain: topGain(b) / 2,
    },
  };
}

function tagsFor(db, where, ...args) {
  const out = new Map();
  for (const t of db.prepare(`SELECT game_id, kind, name FROM game_tags WHERE kind IN (${TAG_KINDS.map((k) => `'${k}'`).join(',')}) AND ${where}`).iterate(...args)) {
    let g = out.get(t.game_id);
    if (!g) out.set(t.game_id, g = {});
    (g[t.kind] ??= []).push(t.name);
  }
  return out;
}

// what was last learned from, by library: a write that changes no rating does not learn again
const kept = new WeakMap();
function modelFor(db) {
  return memo(db, 'enjoyment', () => {
    const rows = db.prepare(`SELECT g.id, g.title, g.rating, m.rating score, m.rating_count votes,
        (SELECT MAX(MAX(COALESCE(e.last_played_at, 0), COALESCE(e.last_session_at, 0))) FROM entries e WHERE e.game_id = g.id AND e.excluded = 0) at
      FROM games g LEFT JOIN game_meta m ON m.game_id = g.id
      WHERE g.rating > 0 AND g.status <> 'wishlist'
      ORDER BY g.id`).all();
    if (rows.length < MIN_RATINGS) return null;
    const tags = tagsFor(db, "game_id IN (SELECT id FROM games WHERE rating > 0 AND status <> 'wishlist')");
    for (const r of rows) r.tags = tags.get(r.id);
    const from = JSON.stringify(rows);
    if (kept.get(db)?.from !== from) kept.set(db, { from, model: learn(rows) });
    return kept.get(db).model;
  });
}

/**
 * Forecasts for these games: { usual, ratings, ranks, check, of: Map(id -> { value (0-10), score, by }) },
 * or null when this library's ratings support none. A game with nothing to go by is left out.
 */
export function forecasts(db, ids) {
  const model = modelFor(db);
  if (!model || !ids.length) return null;
  const list = JSON.stringify(ids);
  const tags = model.needs_tags ? tagsFor(db, 'game_id IN (SELECT value FROM json_each(?))', list) : null;
  const meta = new Map(db.prepare('SELECT game_id id, rating score, rating_count votes FROM game_meta WHERE game_id IN (SELECT value FROM json_each(?))').all(list).map((m) => [m.id, m]));
  const games = ids.map((id) => ({ ...(meta.get(id) || { id }), tags: tags?.get(id) }));
  const bare = games.filter((g) => !(g.score > 0 && g.votes > 0)).map((g) => g.id);
  return answer(model, bare.length ? standIn(games, reviewsFor(db, bare)) : games);
}

/** The same for games that are not in the library: [{ id, score, votes, tags: { genre: [...] } }] as IGDB lists them. */
export function forecastsOutside(db, games) {
  const model = modelFor(db);
  return model && answer(model, games);
}

function answer(model, games) {
  const of = new Map();
  for (const g of games) {
    const p = model.predict(g);
    if (p.by.length) of.set(g.id, { value: p.value, score: g.score, by: p.by, ...(g.steam ? { steam: g.steam } : {}) });
  }
  return { usual: model.usual, ratings: model.ratings, ranks: model.ranks, clues: model.clues, check: model.check, of };
}

/** How many ratings a forecast could learn from here. */
export const ratedGames = (db) => db.prepare("SELECT COUNT(*) n FROM games WHERE rating > 0 AND status <> 'wishlist'").get().n;
