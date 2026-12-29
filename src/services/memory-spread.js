import { launchPlayEnd, localDay } from './release-evidence.js';
import { reinferPending } from './inference.js';
import { flushRollups } from './rollup.js';

/** The setting that says it was done. */
export const MEMORIES_SPREAD = 'memories_spread';

/**
 * Once per library: remembered plays saved under the rules before 1.3.0 take the dates the same
 * answer gets now. Many hours of a launch year were all put between launch day and December 31,
 * and now run on (launchPlayEnd). A launch year with no known launch day got no dates at all, and
 * is now spread over that year. Only a play still exactly as those rules left it is touched: one
 * whose dates were set since, split into stretches or confirmed keeps them, and so does a game
 * finished in that year (its play does not run on past its finish). No total changes.
 * Returns how many plays were re-dated (spreadOldMemories then puts their hours on the new days).
 */
export function respreadMemories(db, now = Date.now()) {
  try {
    if (db.prepare('SELECT 1 FROM settings WHERE key = ?').get(MEMORIES_SPREAD)) return 0;
    let n = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      const rows = db.prepare(`SELECT e.id, e.baseline_min, e.first_seen_at, e.meta, e.hist, g.beaten_on, g.completed_on, g.dropped_on
        FROM entries e LEFT JOIN games g ON g.id = e.game_id
        WHERE e.account_id IS NULL AND e.excluded = 0 AND e.baseline_min > 0 AND e.ext_id LIKE 'playthrough:%'
          AND json_valid(e.meta) AND json_extract(e.meta, '$.memory.year') IS NOT NULL`).all();
      const set = db.prepare('UPDATE entries SET first_played_at = ?, last_played_at = ?, hist = ?, inferred_v = 0 WHERE id = ?');
      for (const e of rows) {
        const m = JSON.parse(e.meta).memory;
        const h = JSON.parse(e.hist || '{}');
        const a = h.manual;
        if (!Number.isInteger(m.year) || m.year !== m.release_year || m.until || m.part) continue;
        const cap = Math.min(h.tracking_start || e.first_seen_at || now, now);
        const yearEnd = localDay(`${m.year + 1}-01-01`) - 1;
        let start; let end;
        if (typeof m.release_on === 'string' && m.release_on.length === 10) {
          start = localDay(m.release_on);
          if (!a?.year_only || !a.coarse || a.stretches || a.chunks || a.confirmed || a.ack || a.start !== start || a.end !== yearEnd || h.mode === 'undated') continue;
          if ([e.beaten_on, e.completed_on, e.dropped_on].some((d) => d && Number(String(d).slice(0, 4)) <= m.year)) continue;
          end = Math.min(cap, launchPlayEnd(start, e.baseline_min, yearEnd));
          if (end <= a.end) continue;
        } else {
          if (a || h.mode !== 'undated') continue;
          start = localDay(`${m.year}-01-01`);
          end = Math.min(cap, yearEnd);
          if (start >= end || e.baseline_min > Math.floor((end - start + 1) / 60000)) continue;
        }
        h.manual = { start, end, coarse: true, year_only: true };
        h.mode = 'auto';
        set.run(start, end, JSON.stringify(h), e.id);
        n++;
      }
      db.prepare("INSERT INTO settings(key, value) VALUES (?, '1') ON CONFLICT(key) DO NOTHING").run(MEMORIES_SPREAD);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return n;
  } catch {
    return 0; // (a read-only copy, the Apple TV's: the device that writes it does this)
  }
}

/** respreadMemories, and the hours of the plays it moved put on their new days at once. */
export function spreadOldMemories(db, settings = null) {
  const n = respreadMemories(db);
  if (n) {
    reinferPending(db, { settings });
    flushRollups(db);
  }
  return n;
}
