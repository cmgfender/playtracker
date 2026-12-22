// The games of a series you were there for on launch day. Only with proof: an achievement earned, or
// play tracked, within a day of the release. A first day alone is not enough: history dated by an
// estimate, or by "when it came out", can start on the release date without anyone having played it.

import { dayKey } from '../stats.js';

const DAY = 86_400_000;
const noon = (k) => new Date(`${k}T12:00`).getTime();
const REAL = 31_536_000_000; // (a date before 1971 is no date)

/**
 * For games ({ id, uid, year: the release's }): Map uid -> { released: its day, launch: true with proof }.
 * A game whose known date is another release's (its Steam port, years later), or that is told in
 * parts, is left out.
 */
export function launchDays(db, games) {
  const out = new Map();
  const whole = games.filter((g) => g.year && g.uid === String(g.id));
  if (!whole.length) return out;
  const ids = JSON.stringify([...new Set(whole.map((g) => g.id))]);
  const rows = new Map(db.prepare(`SELECT g.id, m.release_date igdb,
      (SELECT MIN(json_extract(e.hist, '$.release_at')) FROM entries e WHERE e.game_id = g.id AND json_extract(e.hist, '$.release_at') > ${REAL}) store,
      (SELECT MIN(a.unlocked_at) FROM entries e JOIN achievements a ON a.entry_id = e.id WHERE e.game_id = g.id AND e.excluded = 0 AND a.unlocked = 1 AND a.unlocked_at > ${REAL}) unlock,
      (SELECT MIN(d.day) FROM play_days d WHERE d.game_id = g.id AND d.excluded = 0 AND d.estimated = 0) tracked
    FROM json_each(?) j JOIN games g ON g.id = j.value LEFT JOIN game_meta m ON m.game_id = g.id AND m.igdb_id IS NOT NULL`).all(ids).map((r) => [r.id, r]));
  for (const g of whole) {
    const r = rows.get(g.id);
    // (IGDB's release is a calendar day at midnight UTC; the store's is a moment)
    const days = [r?.store ? dayKey(r.store) : null, r?.igdb > REAL ? new Date(r.igdb).toISOString().slice(0, 10) : null].filter((k) => k && Number(k.slice(0, 4)) === g.year);
    if (!days.length) continue;
    const released = days.sort()[0];
    // (a day early: it opened the evening before where you are)
    const near = (k) => k && Math.abs(Math.round((noon(k) - noon(released)) / DAY)) <= 1;
    out.set(g.uid, { released, launch: !!(near(r.unlock ? dayKey(r.unlock) : null) || near(r.tracked)) });
  }
  return out;
}
