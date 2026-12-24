// Days and sessions a platform can date after the fact (Nintendo's parental controls keep the minutes
// of each game per day). They say when play from before tracking happened, never that there was more
// of it: each one takes its minutes out of the history the platform's total already counts.
import { createHash } from 'node:crypto';
import { flushRollups } from '../rollup.js';
import { mergeEvidence, reinferMany } from '../inference.js';
import { localDay } from '../release-evidence.js';
import { MIN, safeJson } from '../sync.js';

const DAY_MIN = 24 * 60;
const markOf = (key) => parseInt(createHash('sha256').update(String(key)).digest('hex').slice(0, 9), 16).toString(36).padStart(7, '0');
const nextDay = (t) => { const d = new Date(t); d.setDate(d.getDate() + 1); return d.getTime(); };

/**
 * Move history to the days (`days`: [{ day: 'YYYY-MM-DD', minutes }]) and sessions (`sessions`:
 * [{ key, start, end, minutes }]) in `list`, one per title: { extId, days?, sessions?, from?, note? }.
 *
 * Each is written once (marks in hist.dated_seen), so one you edit or delete here stays that way.
 * Dates you set yourself are left alone, and so is play since tracking began, which the syncs date.
 *
 * `from` is the first day the platform has any record of: what is left of a title's history was
 * played before it, unless its own first or last played date says otherwise.
 */
export function placeDated(db, account, list, { settings = null, now = Date.now(), syncId = null } = {}) {
  const getEntry = db.prepare('SELECT * FROM entries WHERE account_id = ? AND ext_id = ?');
  const insert = db.prepare(`INSERT INTO sessions(entry_id, sync_id, source, kind, minutes, window_start, window_end, started_at, ended_at, confidence, note, created_at)
    VALUES (?, ?, 'sync', 'play', ?, ?, ?, ?, ?, ?, ?, ?)`);
  // play already in that time: imported sessions of the same days, or a session placed before
  const known = db.prepare(`SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ? AND kind = 'play'
    AND COALESCE(started_at, window_start) < ? AND COALESCE(ended_at, window_end) > ?`);
  const take = db.prepare('UPDATE entries SET baseline_min = baseline_min - ? WHERE id = ?');
  const redate = new Set();
  let minutes = 0; let count = 0;
  for (const it of list || []) {
    const entry = getEntry.get(account.id, String(it.extId));
    if (!entry) continue;
    const hist = safeJson(entry.hist, {});
    if (hist.manual || hist.mode === 'undated') continue;
    const until = hist.tracking_start || entry.first_seen_at;
    const seen = new Set(hist.dated_seen ? hist.dated_seen.match(/.{7}/g) : []);
    const marks = seen.size;
    const spells = [
      ...(it.days || []).map((d) => { const start = localDay(d.day); return start == null ? null : { key: d.day, day: true, start, end: nextDay(start), minutes: Math.round(d.minutes) }; }),
      ...(it.sessions || []).map((s) => ({ ...s, day: false })),
    ].filter((s) => s && s.minutes > 0 && s.minutes <= (s.day ? DAY_MIN : Infinity) && s.end > s.start && s.end <= until && !seen.has(markOf(s.key)))
      .sort((a, b) => b.start - a.start); // the latest first: a total too small for all of them is short of the oldest
    let room = entry.baseline_min;
    for (const s of spells) {
      const there = known.get(entry.id, s.end, s.start).m;
      const add = s.day ? Math.min(room, s.minutes - there) : there || s.minutes > room ? 0 : s.minutes;
      if (room <= 0) break;
      seen.add(markOf(s.key));
      if (add <= 0) continue;
      insert.run(entry.id, syncId, add, s.start, s.end, s.day ? null : s.start, s.day ? null : s.end, s.day ? 'window' : 'exact', it.note || null, now);
      room -= add; minutes += add; count++;
    }
    const patch = seen.size > marks ? { dated_seen: [...seen].join('') } : {};
    const taken = entry.baseline_min - room;
    const from = it.from ? localDay(it.from) : null;
    if (from != null && hist.dated_from == null && seen.size && olderThan(from, hist, it.days || [])) patch.dated_from = from;
    if (!Object.keys(patch).length) continue;
    if (taken) take.run(taken, entry.id);
    mergeEvidence(db, entry.id, patch);
    redate.add(entry.id);
  }
  if (redate.size) {
    flushRollups(db); // the days' shared budget reads them
    reinferMany(db, redate, { account, settings });
    flushRollups(db);
  }
  return { minutes, count };
}

/** Whether what is left of a title's history can all be from before `from`: it was first played before then, and its last played day is one of those listed. */
function olderThan(from, hist, days) {
  if (hist.first_played_at && hist.first_played_at >= from) return false;
  const last = hist.last_played_at;
  if (!last || last < from) return true;
  // (a play past midnight, or a day the console names in another time zone, is a day off)
  return days.some((d) => { const t = localDay(d.day); return t != null && last >= t - DAY_MIN * MIN && last < t + 2 * DAY_MIN * MIN; });
}
