// Where a game stands in its series, for "What should I play?": the next one after a game you finished,
// or one whose predecessor is in the library, unplayed.
//
// Curated series only (franchises.js): the lines within one where it has them ("Shepard", "Black Ops"), as
// release order mixes stories there, else its main games as they came out. Either need not be one story
// (Final Fantasy's numbered games), so an unplayed predecessor is only said, with a way to it, and moves nothing.
import { memo, dayKey } from './stats.js';
import { franchiseIndex } from './franchises.js';
import { upcomingReleases, span, spoken } from './upcoming.js';

const PLAYED = new Set(['finished', 'playing', 'played', 'dropped']);
const LIKED = 8; // out of 10
const YEARLY = 12; // main games and no lines: a new one every year (FIFA), and the one before is no reason
const FINE = 6; // finished, but rated below this: no reason to go on

const gameIds = (it) => [it.game?.id, ...(it.others || []).map((o) => o.id)].filter((id) => id != null);

/**
 * { of: Map(game id -> { after: { id, title, rating } } | { before: { id, title } }),
 *   missing: [{ title, year, after }] (the next ones that are not in the library) }
 */
export function seriesSteps(db, now = Date.now()) {
  return memo(db, `suggest-order:${dayKey(now)}`, () => {
    // most writes add play to a game already begun, which moves no series along: worked out again only when
    // a game is begun, marked, rated, renamed, added or left out, or the day changes
    const from = JSON.stringify([dayKey(now), db.prepare(`SELECT g.id, g.title, g.status, g.rating, g.beaten_on, g.completed_on, g.hidden, e.n, e.begun, e.out
      FROM games g LEFT JOIN (SELECT game_id, COUNT(*) n, SUM(playtime_min > 0) begun, SUM(excluded) out FROM entries GROUP BY game_id) e ON e.game_id = g.id ORDER BY g.id`).all()]);
    if (kept.get(db)?.from !== from) kept.set(db, { from, steps: work(db, now) });
    return kept.get(db).steps;
  });
}
const kept = new WeakMap(); // by library

function work(db, now) {
  const ratings = new Map(db.prepare('SELECT id, rating FROM games WHERE rating IS NOT NULL').all().map((g) => [g.id, g.rating]));
  const of = new Map(); const missing = [];
  for (const r of franchiseIndex(db, { now }).values()) {
    if (!r.curated) continue;
    const items = new Map(r.items.map((it) => [it.key, it]));
    const mains = r.items.filter((it) => it.kind === 'main');
    const lines = r.guide?.lines?.length ? r.guide.lines.map((l) => l.keys.map((k) => items.get(k)).filter(Boolean)) : mains.length <= YEARLY ? [mains] : [];
    for (const its of lines) {
      for (let i = 1; i < its.length; i++) {
        const it = its[i]; const prev = its[i - 1];
        if (PLAYED.has(it.state)) continue;
        const id = prev.game?.id ?? prev.via?.game_id ?? null; // (played as its remake, or in a collection)
        const rating = id == null ? null : ratings.get(id) ?? null;
        const step = id == null ? null
          : (prev.state === 'finished' && (rating == null || rating >= FINE)) || (prev.state === 'played' && rating >= LIKED) ? { after: { id, title: prev.title, rating } }
            : prev.state === 'owned' ? { before: { id, title: prev.title } } : null;
        if (!step) continue;
        // (a game in two lines: that it comes next in one of them says the most)
        for (const g of gameIds(it)) if (step.after || !of.has(g)) of.set(g, step);
        if (step.after && it.state === 'missing') missing.push({ title: it.title, year: it.year, after: step.after });
      }
    }
  }
  return { of, missing };
}

/** "Next after Mass Effect 2, which you rated 4.5 of 5" */
export const afterText = ({ title, rating }) => `Next after ${title}, which you ${rating != null ? `rated ${rating / 2} of 5` : 'finished'}`;
export const isLiked = ({ rating }) => rating >= LIKED;

// ---------------------------------------------------------------- before the next one comes out
const SOON = 180; // days
const DAY = 86_400_000;
const NUMBER = /\s+(?:\d{1,2}|[ivx]{1,5})$/i;
/** What a series' games share of their names: "Hades II" and "Hades", "Hollow Knight: Silksong" and "Hollow Knight". */
export function stemOf(title) {
  const t = String(title || '').replace(/[™®©]/g, '').split(/\s*[:–—]\s*|\s+-\s+/)[0].replace(NUMBER, '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return t.length >= 3 ? t : null;
}
/**
 * The games to finish before the next in their series, one you wish for, comes out within half a year:
 * Map(game id -> { title, on, date (as said) }). For each only the last one before it that you have, and only
 * while you have not finished or dropped it. Series are told by name: IGDB's take in far more (all of Mario).
 */
export function beforeSequel(db, now = Date.now()) {
  return memo(db, `suggest-sequel:${dayKey(now)}`, () => {
    const out = new Map(); const today = dayKey(now); const last = dayKey(now + SOON * DAY);
    const soon = upcomingReleases(db, now).releases.filter((r) => !r.out && span(r.on).last >= today && span(r.on).first <= last && stemOf(r.title));
    if (!soon.length) return out;
    const by = new Map();
    for (const g of db.prepare(`SELECT g.id, g.title, g.status, m.release_date released FROM games g LEFT JOIN game_meta m ON m.game_id = g.id
      WHERE g.hidden = 0 AND g.status <> 'wishlist' AND EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND e.excluded = 0) ORDER BY m.release_date, g.id`).iterate()) {
      const stem = stemOf(g.title);
      if (stem) by.set(stem, [...(by.get(stem) || []), g]);
    }
    for (const r of soon) {
      // (with no release date the order is not known: only the one game of the name will do)
      const all = by.get(stemOf(r.title)) || [];
      const prev = all.every((g) => g.released != null) || all.length === 1 ? all.at(-1) : null;
      if (!prev || ['beaten', 'completed', 'dropped'].includes(prev.status) || out.has(prev.id)) continue;
      const date = r.precision === 'day' ? `on ${new Date(`${r.on}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}` : `in ${spoken(r.on)}`;
      out.set(prev.id, { title: r.title, on: r.on, date });
    }
    return out;
  });
}
