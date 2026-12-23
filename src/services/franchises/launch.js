// What your record proves about a series: the games you were there for on launch day, and the rarest
// achievements you earned in it. Launch day is told only with proof: an achievement earned, or
// play tracked, within a day of the release. A first day alone is not enough: history dated by an
// estimate, or by "when it came out", can start on the release date without anyone having played it.

import { itemOf } from '../achievements.js';
import { achievementTotals } from '../ach-totals.js';
import { copyDays } from '../play-months.js';
import { dayKey, keptMemo } from '../stats.js';
import { releasedAt } from '../release-evidence.js';

const DAY = 86_400_000;
const noon = (k) => new Date(`${k}T12:00`).getTime();
const REAL = 31_536_000_000; // (a date before 1971 is no date)

/** What is known of some games' release and first proof of play: Map game id -> row, for launchOf. */
export function launchProof(db, gameIds) {
  const ids = JSON.stringify([...new Set(gameIds)]);
  const proof = new Map(db.prepare(`SELECT g.id, m.release_date igdb, NULL store, NULL "unlock", NULL tracked
    FROM json_each(?) j JOIN games g ON g.id = j.value LEFT JOIN game_meta m ON m.game_id = g.id AND m.igdb_id IS NOT NULL`).all(ids).map((r) => [r.id, r]));
  const sooner = (r, k, v) => { if (v != null && (r[k] == null || v < r[k])) r[k] = v; };
  // (first unlocks and first days are counted once for the whole library, and kept: not looked up a game at a time)
  const unlocks = new Map(achievementTotals(db).map((t) => [t.entry_id, t.first])); const days = copyDays(db);
  const early = db.prepare(`SELECT MIN(unlocked_at) t FROM achievements WHERE entry_id = ? AND unlocked = 1 AND unlocked_at > ${REAL}`);
  for (const e of db.prepare(`SELECT e.id, e.game_id, e.excluded, json_extract(e.hist, '$.release_at') store FROM json_each(?) j CROSS JOIN entries e ON e.game_id = j.value`).all(ids)) {
    const r = proof.get(e.game_id);
    if (!r) continue;
    if (e.store > REAL) sooner(r, 'store', e.store);
    if (e.excluded) continue;
    const first = unlocks.get(e.id);
    sooner(r, 'unlock', first == null || first > REAL ? first : early.get(e.id).t);
    sooner(r, 'tracked', days.get(e.id)?.tf);
  }
  return proof;
}

/**
 * A game ({ id, uid, year: the release's }) as `proof` has it: { released: its day, launch: true with proof }.
 * null for a game whose known date is another release's (its Steam port, years later), or that is told in parts.
 */
export function launchOf(proof, g) {
  const r = g.year && g.uid === String(g.id) ? proof.get(g.id) : null;
  if (!r) return null;
  // (IGDB's release is a calendar day at midnight UTC; the store's is a moment)
  const days = [r.store ? dayKey(releasedAt(r.store)) : null, r.igdb > REAL ? new Date(r.igdb).toISOString().slice(0, 10) : null].filter((k) => k && Number(k.slice(0, 4)) === g.year);
  if (!days.length) return null;
  const released = days.sort()[0];
  // (a day early: it opened the evening before where you are)
  const near = (k) => k && Math.abs(Math.round((noon(k) - noon(released)) / DAY)) <= 1;
  return { released, launch: !!(near(r.unlock ? dayKey(r.unlock) : null) || near(r.tracked)) };
}

/** launchOf for each of a series' games: Map uid -> { released, launch }. */
export function launchDays(db, games) {
  const proof = launchProof(db, games.map((g) => g.id));
  return new Map(games.map((g) => [g.uid, launchOf(proof, g)]).filter((x) => x[1]));
}

/**
 * The games you were there for on launch day: { games (each once), by: { series id: games } }.
 * `series()`: [[id, its games as launchOf takes them]], asked only when the answer is not kept.
 */
export const launchTally = (db, now, series) => keptMemo(db, `franchises:launch:${dayKey(now)}`, () => {
  const lists = series();
  const proof = launchProof(db, lists.flatMap(([, l]) => l.map((g) => g.id)));
  const by = {}; const all = new Set();
  for (const [id, l] of lists) for (const g of l) if (launchOf(proof, g)?.launch) { by[id] = (by[id] || 0) + 1; all.add(g.id); }
  return { games: all.size, by };
});

/**
 * The rarest achievements earned in some games (a series'), rarest first, at most two from one game
 * and only ones under `under` percent of players have; and how many were earned in all.
 * { items: [achievement + { game_id, title }], unlocked }
 */
export function rarestOf(db, gameIds, { limit = 5, under = 25 } = {}) {
  const ids = JSON.stringify([...new Set(gameIds)]);
  const from = `FROM json_each(?) j CROSS JOIN entries e ON e.game_id = j.value CROSS JOIN achievements a ON a.entry_id = e.id WHERE e.excluded = 0 AND a.unlocked = 1`;
  const { n: unlocked } = db.prepare(`SELECT COUNT(*) n ${from}`).get(ids);
  if (!unlocked) return { items: [], unlocked: 0 };
  const items = db.prepare(`SELECT x.*, g.title FROM (SELECT a.*, e.game_id,
      ROW_NUMBER() OVER (PARTITION BY e.game_id ORDER BY a.rarity, a.unlocked_at DESC, a.id) nth ${from} AND a.rarity IS NOT NULL AND a.rarity < ?) x
    JOIN games g ON g.id = x.game_id WHERE x.nth <= 2 ORDER BY x.rarity, x.unlocked_at DESC, x.id LIMIT ?`).all(ids, under, limit)
    .map((r) => ({ ...itemOf(r), game_id: r.game_id, title: r.title }));
  return { items, unlocked };
}
