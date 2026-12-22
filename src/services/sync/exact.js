// A platform that keeps every play session with its own start and end (RomM) leaves nothing to work
// out from a changed total: each session is written once, at its real times, and the total is their sum.
import { flushRollups } from '../rollup.js';
import { MIN, safeJson } from '../sync.js';

/**
 * Write the sessions of one title (`it.sessions`: [{ id, start, end, minutes, device }]) this copy
 * does not have yet. Ids only grow on the platform, so the highest one written marks what is known:
 * a session you edited or deleted here is not written again, and one uploaded late still is.
 */
export function placeExact(env, entry, it, { first = false, joined = false, metaJson = null } = {}) {
  const { db, account, now, syncId, source, initial, stats, insSnap, insSession, addHistory, setHist, touchEntry, keepEntry, checkedEntry, play, toInfer } = env;
  const hist = safeJson(entry.hist, {});
  const known = hist.exact_id ?? 0;
  const fresh = it.sessions.filter((s) => s.id > known).sort((a, b) => a.start - b.start || a.id - b.id);
  if (!first) {
    const fields = [String(it.title || entry.title), it.iconUrl || null, it.coverUrl || null, null, null];
    touchEntry.run(...fields, entry.id, ...fields);
    keepEntry.run(null, metaJson, entry.id, null, metaJson);
  }
  checkedEntry.run(now, entry.id);
  if (!fresh.length) return;

  // the same sitting under another of this account's copies of the game (a file added to the
  // server again gets a new id), or in a file joined to this copy
  const twin = db.prepare(`SELECT 1 FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE e.game_id = ? AND (e.account_id = ? OR e.id = ?) AND s.kind = 'play' AND s.started_at IS NOT NULL
      AND ((s.entry_id != ? AND ABS(s.started_at - ?) < 1000) OR (s.entry_id = ? AND s.started_at < ? AND s.ended_at > ?)) LIMIT 1`);
  const waiting = !first && hist.same_play && (!hist.same_play.answered || hist.same_play.answered === 'most') ? hist.same_play : null;
  let platform = waiting?.platform_min ?? 0;
  // a new copy with no file is counted up from nothing; one that joined a file already holds the
  // most either says, and its sessions are part of that
  let total = first && !joined ? 0 : entry.playtime_min;
  let room = joined || waiting ? entry.baseline_min : 0;
  let replaced = 0;
  let written = 0;
  for (const s of fresh) {
    platform += s.minutes;
    if (twin.get(entry.game_id, account.id, entry.id, entry.id, s.start, entry.id, s.end, s.start)) continue;
    // while "Same play?" waits, the total only grows once the platform's own is past the file's
    const covered = joined ? s.minutes : waiting ? Math.max(0, Math.min(s.minutes, total - (hist.library_adjustment || 0) - (platform - s.minutes))) : 0;
    const inside = Math.min(room, covered);
    room -= inside; replaced += inside;
    total += s.minutes - inside;
    const device = s.device || null;
    if (!initial && s.end > (account.created_at ?? 0)) {
      play(entry, it.title || entry.title, { minutes: s.minutes, windowStart: s.start, windowEnd: s.end, started: s.start, ended: s.end, confidence: 'exact', device });
    } else {
      insSession.run(entry.id, syncId, source, 'play', s.minutes, s.start, s.end, s.start, s.end, 'exact', device, null, now);
      stats.history_minutes += s.minutes - inside;
    }
    written++;
  }
  if (replaced) { addHistory.run(-replaced, entry.id); toInfer.add(entry.id); }
  setHist(entry.id, { exact_id: Math.max(...fresh.map((s) => s.id)), ...(waiting ? { same_play: { ...waiting, platform_min: platform } } : {}) });
  db.prepare('UPDATE entries SET playtime_min = ?, last_played_at = MAX(COALESCE(last_played_at, 0), ?), first_played_at = MIN(COALESCE(first_played_at, ?), ?) WHERE id = ?')
    .run(total, Math.max(...fresh.map((s) => s.end)), fresh[0].start, fresh[0].start, entry.id);
  if (!first) insSnap.run(entry.id, syncId, now, it.playtimeMin);
  if (written && !first) stats.games_changed++;
  flushRollups(db);
}

/** A platform's session as placeExact takes it, or null when its times make no sense. */
export function exactSession({ id, start, end, ms = null, device = null }, now = Date.now()) {
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(start) || !Number.isFinite(end) || start < Date.UTC(1995, 0, 1) || end <= start || end > now + 10 * MIN) return null;
  // (time played can be shorter than the sitting, when it was paused; never longer)
  const played = Number.isFinite(ms) && ms > 0 ? Math.min(ms, end - start) : end - start;
  const minutes = Math.round(played / MIN);
  return minutes > 0 ? { id, start, end: Math.min(end, now), minutes, device } : null;
}
