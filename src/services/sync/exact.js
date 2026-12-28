// A platform that keeps every play session with its own start and end (RomM) leaves nothing to work
// out from a changed total: each session is written once, at its real times, and the total is their sum.
import { createHash } from 'node:crypto';
import { flushRollups } from '../rollup.js';
import { MIN, safeJson } from '../sync.js';
import { RETELLS } from '../platforms.js';
import { othersHere } from '../accountmerge.js';

export const SITTING_GAP = 5 * 60_000;

/**
 * Write the sessions of one title (`it.sessions`: [{ id, start, end, minutes, device }]) this copy
 * does not have yet. Ids only grow on the platform, so the highest one written marks what is known:
 * a session you edited or deleted here is not written again, and one uploaded late still is.
 *
 * A platform with no such ids gives `key` instead (text that names the session): the ones written are
 * kept as short marks in hist.exact_seen.
 *
 * `it.beforeMin` is play the platform counts but has no session for, and comes in as history. A
 * session that turns up later but ended before the total was last read (`it.countedAt`) was part of
 * it, so its minutes move from that history to the session.
 */
export function placeExact(env, entry, it, { first = false, joined = false, metaJson = null } = {}) {
  const { db, account, now, syncId, source, initial, stats, insSnap, insSession, addHistory, setHist, touchEntry, keepEntry, checkedEntry, play, toInfer, history } = env;
  const hist = safeJson(entry.hist, {});
  const known = hist.exact_id ?? 0;
  const seen = new Set(hist.exact_seen ? hist.exact_seen.match(/.{7}/g) : []);
  const sensor = account.platform === 'homeassistant' && !first && !joined && seen.size;
  const candidates = sensor ? respectSensorEdits(db, entry, it.sessions) : it.sessions;
  const gains = sensor && !hist.same_play && !hist.manual && !hist.library_adjustment ?
    delayedSensor(env, entry, candidates, seen) : null;
  const fresh = candidates.filter((s) => gains?.has(s) || (s.key != null ? !seen.has(markOf(s.key)) : s.id > known)).sort((a, b) => a.start - b.start || a.id - b.id);
  if (!first) {
    const fields = [String(it.title || entry.title), it.iconUrl || null, it.coverUrl || null, null, null];
    touchEntry.run(...fields, entry.id, ...fields);
    keepEntry.run(null, metaJson, entry.id, null, metaJson);
  }
  checkedEntry.run(now, entry.id);
  const placed = hist.exact_before ?? 0;
  const untimed = it.beforeMin ?? placed;
  if (!fresh.length && untimed <= placed) return;

  // the same sitting under another of this account's copies of the game (a file added to the
  // server again gets a new id), or in a file joined to this copy
  const twin = db.prepare(`SELECT 1 FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE e.game_id = ? AND (e.account_id = ? OR e.id = ?) AND s.kind = 'play' AND s.started_at IS NOT NULL
      AND ((s.entry_id != ? AND ABS(s.started_at - ?) < 1000) OR (s.entry_id = ? AND s.started_at < ? AND s.ended_at > ?)) LIMIT 1`);
  // A tracker can repeat another copy's sitting. Other devices may mirror the exact start.
  // Separate Home Assistant accounts with disjoint sensor lists belong to different players,
  // even when the two sensors report the very same clock time.
  const others = RETELLS.has(account.platform) ? othersHere(db, account) : [];
  const told = RETELLS.has(account.platform) ? db.prepare(`SELECT 1 FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE e.game_id = ? AND s.kind = 'play' AND s.started_at < ? AND s.ended_at > ?
      AND (e.account_id IS NULL OR e.account_id NOT IN (${others.map(Number).join(', ')}) OR (e.platform != 'homeassistant' AND ABS(s.started_at - ?) < 1000)) LIMIT 1`) : null;
  // A custom automation may send one "playing" event, then its total much later.
  // Part of that credit can be placed just before the event, the rest in its
  // sync window. Require a matching start, a linked observation, and enough
  // credit from that one report. The sensor may lag at both ends, so require
  // overlap and the full duration measured from the actual event.
  const reported = account.platform === 'homeassistant' ? db.prepare(`SELECT 1
    FROM entries e JOIN presence p ON p.account_id = e.account_id AND p.ext_id = e.ext_id
    JOIN sessions s ON s.id = p.session_id AND s.entry_id = e.id
    WHERE e.game_id = ? AND e.platform = 'custom' AND e.excluded = 0 AND s.kind = 'play'
      AND p.started_at > ? AND p.started_at <= ?
      AND s.window_start <= ? AND s.window_end > ? AND s.window_end >= p.started_at + ?
      AND s.minutes + COALESCE((SELECT SUM(m.minutes) FROM sessions m
        WHERE m.entry_id = s.entry_id AND m.sync_id = s.sync_id AND m.kind = 'play'
          AND m.started_at IS NULL AND m.confidence = 'window'), 0) >= ? LIMIT 1`) : null;
  const waiting = !first && hist.same_play && (!hist.same_play.answered || hist.same_play.answered === 'most') ? hist.same_play : null;
  let platform = waiting?.platform_min ?? 0;
  // a new copy with no file is counted up from nothing; one that joined a file already holds the
  // most either says, and its sessions are part of that
  let total = first && !joined ? 0 : entry.playtime_min;
  let room = joined || waiting ? entry.baseline_min : 0;
  let replaced = 0;
  let written = 0;
  if (untimed > placed) {
    // (in a copy that joined a file it is part of the total already)
    const more = untimed - placed;
    platform += more;
    const inside = joined ? more : waiting ? Math.max(0, Math.min(more, total - (hist.library_adjustment || 0) - (platform - more))) : 0;
    history(entry, more - inside, it);
    total += more - inside;
  }
  let left = first ? 0 : Math.min(placed, entry.baseline_min ?? 0); // history a session can still turn up for
  let moved = 0;
  for (const s of fresh) {
    const gain = gains?.get(s);
    if (gain != null) {
      total += gain;
      if (!initial && s.end > (account.created_at ?? 0)) stats.minutes_added += gain;
      else stats.history_minutes += gain;
      written++;
      continue;
    }
    platform += s.minutes;
    if (twin.get(entry.game_id, account.id, entry.id, entry.id, s.start, entry.id, s.end, s.start) || told?.get(entry.game_id, s.end, s.start, s.start)) continue;
    if (reported) {
      const span = s.sensorSpan ?? s.end - s.start;
      const credit = s.sensorSpan == null ? s.minutes : Math.max(1, Math.round(span / MIN));
      if (reported.get(entry.game_id, s.start - SITTING_GAP, s.start, s.start, s.start, span, credit)) continue;
    }
    // while "Same play?" waits, the total only grows once the platform's own is past the file's
    const covered = joined ? s.minutes : waiting ? Math.max(0, Math.min(s.minutes, total - (hist.library_adjustment || 0) - (platform - s.minutes))) : 0;
    let inside = Math.min(room, covered);
    room -= inside;
    if (s.end <= (it.countedAt ?? 0)) { const own = Math.min(left, s.minutes - inside); left -= own; moved += own; inside += own; }
    replaced += inside;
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
  for (const s of fresh) if (s.key != null) seen.add(markOf(s.key));
  setHist(entry.id, { ...(!fresh.length ? {} : fresh[0].key != null ? { exact_seen: [...seen].join('') } : { exact_id: Math.max(...fresh.map((s) => s.id)) }),
    ...(it.beforeMin != null || moved ? { exact_before: Math.max(untimed, placed) - moved } : {}), ...(waiting ? { same_play: { ...waiting, platform_min: platform } } : {}) });
  if (!fresh.length) db.prepare('UPDATE entries SET playtime_min = ? WHERE id = ?').run(total, entry.id);
  else db.prepare('UPDATE entries SET playtime_min = ?, last_played_at = MAX(COALESCE(last_played_at, 0), ?), first_played_at = MIN(COALESCE(first_played_at, ?), ?) WHERE id = ?')
    .run(total, Math.max(...fresh.map((s) => s.end)), fresh[0].start, fresh[0].start, entry.id);
  if (!first) insSnap.run(entry.id, syncId, now, account.platform === 'homeassistant' ? total : it.playtimeMin);
  if ((written || untimed > placed) && !first) stats.games_changed++;
  flushRollups(db);
}

// Two sensors rarely agree to the millisecond. A moved sitting no longer
// overlaps on its displayed clock, and one taken out of charts is now
// baseline. Both retain the source window of the reading the user corrected.
function respectSensorEdits(db, entry, sessions) {
  if (!sessions.some(s => s.start < entry.last_played_at)) return sessions;
  const edited = db.prepare(`SELECT window_start a, window_end z FROM sessions
    WHERE entry_id = ? AND source = 'sync' AND confidence = 'exact'
      AND window_start < window_end
      AND (kind = 'baseline' OR started_at IS NOT window_start OR ended_at IS NOT window_end)`).all(entry.id);
  if (!edited.length) return sessions;
  return sessions.filter(s => !edited.some(old => s.start < old.z && s.end > old.a));
}

// A second Home Assistant sensor may answer a sync later. In a single response
// sittings() would already have united the readings. Only extend one original,
// continuous sensor row. A missing, moved or split sitting is not safe to rebuild.
function delayedSensor(env, entry, sessions, seen) {
  const db = env.db;
  if (!sessions.some(s => s.start < entry.last_played_at)) return null;
  // Another player's account cannot corroborate or block this one's recovery.
  const others = othersHere(db, env.account);
  const overlaps = db.prepare(`SELECT s.id, s.entry_id, s.source, s.confidence, s.basis,
      s.started_at a, s.ended_at z, s.window_start, s.window_end, s.minutes
    FROM entries e JOIN sessions s ON s.entry_id = e.id
    WHERE e.game_id = ? AND s.kind = 'play' AND s.started_at < ? AND s.ended_at > ?
      AND (e.account_id IS NULL OR e.account_id NOT IN (${others.map(Number).join(', ')})) LIMIT 2`);
  const extend = db.prepare(`UPDATE sessions SET started_at = ?, window_start = ?,
    ended_at = ?, window_end = ?, minutes = ? WHERE id = ?`);
  const gains = new Map();
  for (const s of sessions) {
    if (s.start >= entry.last_played_at || s.key !== String(s.start) || s.minutes !== Math.round((s.end - s.start) / MIN)) continue;
    const [old, another] = overlaps.all(entry.game_id, s.end, s.start);
    if (!old || another || old.entry_id !== entry.id || old.source !== 'sync' || old.confidence !== 'exact' || old.basis != null) continue;
    if (old.a !== old.window_start || old.z !== old.window_end || old.minutes !== Math.round((old.z - old.a) / MIN)) continue;
    if (!seen.has(markOf(String(old.a))) || (s.start !== old.a && seen.has(markOf(s.key)))) continue;
    const start = Math.min(old.a, s.start);
    const end = Math.max(old.z, s.end);
    const minutes = Math.round((end - start) / MIN);
    // Preserve even a sub-minute extension so a later edge at the other
    // end rounds the full span once, independent of arrival order.
    if ((start === old.a && end === old.z) || minutes < old.minutes || minutes > LONGEST) continue;
    extend.run(start, start, end, end, minutes, old.id);
    env.touched.add(old.id);
    gains.set(s, minutes - old.minutes);
  }
  return gains;
}

/** A session's key as seven characters: enough to tell one game's sessions apart. */
const markOf = (key) => parseInt(createHash('sha256').update(String(key)).digest('hex').slice(0, 9), 16).toString(36).padStart(7, '0');

const LONGEST = 7 * 24 * 60; // minutes

/** A platform's session as placeExact takes it (named by `id` or `key`), or null when its times make no sense. */
export function exactSession({ id, key = null, start, end, ms = null, device = null }, now = Date.now()) {
  if ((key == null && (!Number.isSafeInteger(id) || id <= 0)) || !Number.isFinite(start) || !Number.isFinite(end) || start < Date.UTC(1995, 0, 1) || end <= start || end > now + 10 * MIN) return null;
  // (time played can be shorter than the sitting, when it was paused; never longer)
  const played = Number.isFinite(ms) && ms > 0 ? Math.min(ms, end - start) : end - start;
  const minutes = Math.round(played / MIN);
  // (days on end is a mistyped date or a program left open, not play: the most Add play takes too)
  if (minutes > LONGEST) return null;
  return minutes > 0 ? { ...(key == null ? { id } : { key: String(key) }), start, end: Math.min(end, now), minutes, device } : null;
}

/**
 * Spells of play ({ start, end }) one after another as sittings: { start, end, ms }, `ms` the time in
 * the spells alone. A gap of up to `pause` does not end a sitting.
 */
export function sittings(spells, pause = SITTING_GAP, { keepSpells = false } = {}) {
  const out = [];
  for (const g of [...spells].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && g.start - last.end <= pause) {
      last.ms += Math.max(0, g.end - Math.max(g.start, last.end));
      last.end = Math.max(last.end, g.end);
    } else out.push({ start: g.start, end: g.end, ms: g.end - g.start });
    if (keepSpells) (out.at(-1).spells ??= []).push(g);
  }
  return out;
}
