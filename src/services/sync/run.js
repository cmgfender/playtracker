// One read of an account (applyItems in ../sync.js), in phases: startRun sets up what reading each title
// uses (prepared statements, imported copies, how sessions are written), recordDelta (./delta.js)
// turns a title's new minutes into sessions, and finishRun does what needs every title read first.
import { providers } from '../../providers/index.js';
import { normalizeTitle, importedAccount } from '../titles.js';
import { familyOf, markSamePlay, NO_PLATFORM, beyondRounding } from '../platforms.js';
import { flushRollups } from '../rollup.js';
import { reinferMany, mergeEvidence } from '../inference.js';
import { modelFor } from '../model.js';
import { MIN, DAY, TYPICAL_SESSION, safeJson, startOfDay, addDays, closeLapsedSpans } from '../sync.js';

/** Set up a read: everything the per-title steps share. */
export function startRun(db, account, items, { settings, now, syncId, initial, source, complete }) {
  closeLapsedSpans(db, account, now);
  const model = modelFor(providers[account.platform], account);
  const minSession = Math.max(0, Number(settings.min_session_minutes) || 0);
  const overage = Math.max(0, Number(settings.max_overage_minutes) || 0);
  const useRecent = settings.use_recent_on_import !== false;
  const autoMerge = settings.auto_merge_titles !== false;
  const prevSync = account.last_sync_at;
  const stats = {
    games_seen: 0, games_changed: 0, games_new: 0, sessions_created: 0, minutes_added: 0, baseline_minutes: 0,
    history_minutes: 0, estimated_minutes: 0, exact_sessions: 0, late_minutes: 0, removed: 0, new_sessions: [],
    calibration: { start: 0, end: 0 },
  };

  const getEntry = db.prepare('SELECT * FROM entries WHERE account_id = ? AND ext_id = ?');
  const groupGame = db.prepare('SELECT game_id FROM entries WHERE group_key = ? ORDER BY id LIMIT 1');
  const insEntry = db.prepare(`INSERT INTO entries(account_id, game_id, platform, ext_id, title, icon_url, cover_url, playtime_min, last_played_at, first_played_at, play_count, first_seen_at, last_synced_at, meta, group_key)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const updEntry = db.prepare(`UPDATE entries SET title = ?, icon_url = COALESCE(?, icon_url), cover_url = COALESCE(?, cover_url),
    playtime_min = ?, last_played_at = COALESCE(?, last_played_at), first_played_at = COALESCE(first_played_at, ?), play_count = COALESCE(?, play_count),
    last_synced_at = ?, meta = ?, missing_since = NULL WHERE id = ?`);
  // Rows only change when something in them does: a sync that finds nothing new must not count as
  // a change, or every cached answer (stats.js memo) is dropped after each one.
  // Older node:sqlite builds (including Node 23.9) treat ?1 as a named
  // binding. Use anonymous parameters for both assignments and comparisons.
  const touchEntry = db.prepare(`UPDATE entries SET title = ?, icon_url = COALESCE(?, icon_url), cover_url = COALESCE(?, cover_url),
    last_played_at = COALESCE(?, last_played_at), first_played_at = COALESCE(first_played_at, ?), missing_since = NULL
    WHERE id = ? AND (title IS NOT ? OR icon_url IS NOT COALESCE(?, icon_url) OR cover_url IS NOT COALESCE(?, cover_url)
      OR last_played_at IS NOT COALESCE(?, last_played_at) OR (first_played_at IS NULL AND ? IS NOT NULL) OR missing_since IS NOT NULL)`);
  const keepEntry = db.prepare('UPDATE entries SET play_count = COALESCE(?, play_count), meta = ? WHERE id = ? AND (play_count IS NOT COALESCE(?, play_count) OR meta IS NOT ?)');
  // when the total was last read: where the next session's window starts (no cached answer reads it)
  const checkedEntry = db.prepare('UPDATE entries SET last_synced_at = ? WHERE id = ?');
  const insSnap = db.prepare('INSERT INTO snapshots(entry_id, sync_id, taken_at, playtime_min) VALUES (?, ?, ?, ?)');
  // Imported copies of this platform's games (a restored export, a spreadsheet, GameTrack) that
  // a newly synced entry takes over, so linking an account joins your data instead of doubling it.
  // A copy your export filed under an account (import:<account>:<title>) belongs to that account:
  // only it takes the copy - or this one, when every named copy names one other account (renamed
  // since). Of several other accounts, none: which one this is cannot be told.
  let importedCopies = null;
  let renamed = false;
  const me = String(account.name || '').trim().toLowerCase();
  // (a copy TrueAchievements made says which console generation it was played on: an Xbox 360
  // copy is never taken by the One / Series build of the title, nor the other way round)
  const genOf = (devices) => (!Array.isArray(devices) || !devices.length ? null : devices.includes('Xbox360') ? (devices.some((d) => d !== 'Xbox360') ? null : '360') : 'modern');
  const importedCopy = (title, playtime = 0, devices = null) => {
    if (!importedCopies) {
      importedCopies = new Map();
      const names = new Set();
      // the account's platform family: a PS4 or PS5 row is the PSN account's, a Switch row the
      // Nintendo account's, an Xbox 360 row the Xbox account's
      const fam = familyOf(account.platform);
      for (const e of db.prepare("SELECT * FROM entries WHERE account_id IS NULL AND ext_id LIKE 'import:%'").all()) {
        // (a row that named no platform is a copy of any: taken only when its hours fit, as an
        // import made after the sync would join it - the order they arrive in changes nothing)
        const generic = NO_PLATFORM.has(String(e.platform || '').toLowerCase());
        if (!generic && familyOf(e.platform) !== fam) continue;
        const named = importedAccount(e.ext_id, e.title);
        // GameTrack and TrueAchievements name no account of yours: they are where the copy came from
        const ta = /^trueachievements(?: 360)?$/.test(named);
        const acc = named === 'gametrack' || ta ? '' : named;
        if (acc) names.add(acc);
        const k = normalizeTitle(e.title);
        if (!importedCopies.has(k)) importedCopies.set(k, []);
        importedCopies.get(k).push({ e, acc, generic, gen: ta ? (named === 'trueachievements 360' ? '360' : 'modern') : null });
      }
      renamed = names.size === 1 && !names.has(me);
    }
    const copies = importedCopies.get(normalizeTitle(title)) || [];
    const gen = genOf(devices);
    const rank = (c) => (c.gen && gen && c.gen !== gen ? Infinity : c.generic ? (!c.acc && c.e.playtime_min <= playtime * 1.05 + 60 ? 3 : Infinity)
      : c.acc && c.acc === me ? 0 : !c.acc ? 1 : renamed ? 2 : Infinity);
    let best = -1;
    for (let i = 0; i < copies.length; i++) if (rank(copies[i]) < (best < 0 ? Infinity : rank(copies[best]))) best = i;
    return best < 0 ? null : copies.splice(best, 1)[0].e;
  };
  /** Move an imported copy's real sessions, evidence and your decisions onto the synced entry. */
  const adopt = (entry, old, playtime, { unknown = false } = {}) => {
    const playMin = db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ? AND kind = 'play'").get(old.id).m;
    const firstPlay = db.prepare("SELECT MIN(COALESCE(started_at, window_start)) t FROM sessions WHERE entry_id = ? AND kind = 'play'").get(old.id).t;
    db.prepare("UPDATE sessions SET entry_id = ? WHERE entry_id = ? AND kind = 'play'").run(entry.id, old.id);
    db.prepare('DELETE FROM sessions WHERE entry_id = ?').run(old.id);
    const h = safeJson(old.hist, {});
    mergeEvidence(db, entry.id, {
      anchors: h.anchors?.length ? h.anchors : undefined, first_played_at: h.first_played_at ?? undefined, date_added: h.date_added ?? undefined,
      release_at: h.release_at ?? undefined, manual: h.manual ?? undefined, mode: h.mode ?? undefined,
    });
    if (old.excluded) db.prepare('UPDATE entries SET excluded = 1 WHERE id = ?').run(entry.id);
    // keep the game you organised (status, rating, notes) when the titles grouped differently
    if (old.game_id !== entry.game_id) {
      const created = entry.game_id;
      db.prepare('UPDATE entries SET game_id = ? WHERE id = ?').run(old.game_id, entry.id);
      entry.game_id = old.game_id;
      db.prepare('DELETE FROM games WHERE id = ? AND NOT EXISTS (SELECT 1 FROM entries WHERE game_id = ?) AND created_at = ?').run(created, created, now);
    }
    // achievements the copy brought (GameTrack): the synced entry's, joined with the platform's by its next read
    db.prepare('UPDATE OR IGNORE achievements SET entry_id = ? WHERE entry_id = ?').run(entry.id, old.id);
    db.prepare('DELETE FROM entries WHERE id = ?').run(old.id);
    // the same play, counted once: the most the platform or the copy says (until you answer
    // "Same play?"); your recorded play is part of it, the rest is history
    const total = Math.max(playtime, playMin, beyondRounding(old.playtime_min || 0, playtime) ? old.playtime_min : 0);
    // (a title known only from its achievements, past the cap, reports no time: 0 is "unknown",
    // not a different count, so there is no "Same play?" to ask)
    if (old.playtime_min > 0 && !(unknown && !playtime)) markSamePlay(db, entry.id, { importedMin: old.playtime_min, platformMin: playtime, from: old.platform, at: now });
    if (total !== playtime) db.prepare('UPDATE entries SET playtime_min = ? WHERE id = ?').run(total, entry.id);
    stats.adopted = (stats.adopted || 0) + 1;
    return { playMin, rest: total - playMin, firstPlay };
  };
  const fillCover = db.prepare('UPDATE games SET cover_url = ? WHERE id = ? AND cover_url IS NULL');
  const addHistory = db.prepare('UPDATE entries SET baseline_min = baseline_min + ? WHERE id = ?');
  const insSession = db.prepare(`INSERT INTO sessions(entry_id, sync_id, source, kind, minutes, window_start, window_end, started_at, ended_at, confidence, device, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const extendSession = db.prepare('UPDATE sessions SET minutes = minutes + ?, ended_at = MAX(COALESCE(ended_at, 0), ?), window_end = MAX(COALESCE(window_end, 0), ?) WHERE id = ?');
  const sessionMinutes = db.prepare('SELECT minutes FROM sessions WHERE id = ?');
  const sessionRow = db.prepare("SELECT * FROM sessions WHERE id = ? AND kind = 'play'");
  const spansFor = db.prepare('SELECT * FROM presence WHERE account_id = ? AND ext_id = ? AND started_at < ? AND COALESCE(ended_at, last_seen_at) > ? ORDER BY started_at');
  const linkSpan = db.prepare('UPDATE presence SET session_id = ? WHERE id = ?');
  // finished presence spans of a title no session has used yet, since the account was linked
  const unclaimedSpans = db.prepare('SELECT * FROM presence WHERE account_id = ? AND ext_id = ? AND ended_at IS NOT NULL AND session_id IS NULL AND started_at >= ? ORDER BY started_at');
  // finished presence spans of a title that ended in (from, to), newest first
  const endedSpans = db.prepare('SELECT * FROM presence WHERE account_id = ? AND ext_id = ? AND ended_at IS NOT NULL AND ended_at > ? AND ended_at < ? ORDER BY ended_at DESC');
  // when an entry's total first reached a value
  const reachedAt = db.prepare('SELECT MIN(taken_at) t FROM snapshots WHERE entry_id = ? AND playtime_min >= ?');
  // a recorded session claims any live-presence span it covers, so a span is never used twice
  const claimSpans = db.prepare(`UPDATE presence SET session_id = ? WHERE account_id = ? AND ext_id = ? AND session_id IS NULL
    AND started_at < ? AND COALESCE(ended_at, last_seen_at) > ?`);
  // the part of a Steam echo (see ECHO_GAP) Steam's presence saw the game played in: where minutes
  // the platform credits for it go (Xbox counts some games played from Steam too), never linked to
  // the echo, so it stays hidden; a session already starting there is extended
  const steamSaw = db.prepare(`SELECT MIN(p.started_at) s, MAX(COALESCE(p.ended_at, p.last_seen_at)) e FROM presence p
    JOIN accounts a ON a.id = p.account_id AND a.platform = 'steam' JOIN entries e ON e.account_id = p.account_id AND e.ext_id = p.ext_id
    JOIN games g ON g.id = e.game_id WHERE (e.game_id = ? OR g.norm_title = ?) AND p.started_at < ? AND COALESCE(p.ended_at, p.last_seen_at) > ?`);
  const sessionAt = db.prepare("SELECT id FROM sessions WHERE entry_id = ? AND kind = 'play' AND started_at = ? ORDER BY id DESC LIMIT 1");
  const steamPart = (entry, sp) => {
    const end = sp.ended_at ?? sp.last_seen_at;
    const st = steamSaw.get(entry.game_id ?? -1, normalizeTitle(entry.title || sp.title || '') || null, end, sp.started_at);
    const from = Math.max(sp.started_at, st?.s ?? Infinity);
    const to = Math.min(end, st?.e ?? -Infinity);
    return to > from ? { id: null, session_id: sessionAt.get(entry.id, from)?.id ?? null, started_at: from, ended_at: to, last_seen_at: to, device: sp.device } : null;
  };
  const lastPlay = db.prepare("SELECT * FROM sessions WHERE entry_id = ? AND kind = 'play' ORDER BY sort_time DESC, id DESC LIMIT 1");
  const pinnedAt = db.prepare("SELECT * FROM sessions WHERE entry_id = ? AND kind = 'play' AND started_at = ? AND confidence = 'pinned'");
  // a lump over days without a sync, to be asked about (a session presence corroborated is exact: not a guess)
  const markGap = db.prepare("UPDATE sessions SET basis = 'gap' WHERE id IN (SELECT value FROM json_each(?)) AND confidence IS NOT 'exact'");
  const unpin = db.prepare("UPDATE sessions SET started_at = NULL, ended_at = NULL, window_start = ?, window_end = ?, confidence = 'window', note = ? WHERE id = ?");
  const continueSession = db.prepare('UPDATE sessions SET minutes = ?, started_at = ?, ended_at = ?, window_start = MIN(window_start, ?), window_end = MAX(window_end, ?), confidence = ? WHERE id = ?');
  // what the engine keeps about a copy's platform readings, in its hist (null removes a key)
  const setHist = (id, kv) => {
    const sets = Object.entries(kv).map(([k]) => `'$.${k}', json(?)`);
    db.prepare(`UPDATE entries SET hist = json_set(COALESCE(hist, '{}'), ${sets.join(', ')}) WHERE id = ?`).run(...Object.values(kv).map((v) => JSON.stringify(v)), id);
    db.prepare(`UPDATE entries SET hist = json_remove(hist, ${Object.entries(kv).filter(([, v]) => v == null).map(([k]) => `'$.${k}'`).join(', ') || "'$.__none'"}) WHERE id = ?`).run(id);
  };
  const toInfer = new Set();
  const gapJobs = []; // lumps of days without a sync, spread once every title is read (step G)
  const gapLoad = new Map(); // local day -> minutes lumps of this sync were spread onto (all games)
  const gapSpans = []; // [from, to] of lumps spread over days (their history neighbours are dated again)
  const seen = [];
  // only tracked play is certain enough to subtract (estimates are approximate -> never over-flag)
  const recentCounted = db.prepare(`SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ? AND kind = 'play'
    AND COALESCE(started_at, window_start) >= ? AND sort_time <= ?`);
  // How long this player's sessions usually are (learned from exactly-observed sessions)
  const observed = db.prepare(`SELECT s.minutes FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE e.account_id = ? AND s.kind = 'play' AND s.confidence = 'exact' ORDER BY s.id DESC LIMIT 300`).all(account.id).map((r) => r.minutes).sort((a, b) => a - b);
  const typical = observed.length >= 5
    ? { median: observed[Math.floor(observed.length / 2)], long: observed[Math.floor(observed.length * 0.9)] }
    : TYPICAL_SESSION;

  const play = (entry, title, { minutes, windowStart, windowEnd, started = null, ended = null, confidence, device = null, note = null }) => {
    minutes = Math.round(minutes);
    if (minutes <= 0) return null;
    // window barely longer than the session: we know exactly when it happened (one too short
    // to hold it is widened back instead - the session began before it)
    if (!ended && windowEnd - windowStart <= (minutes + 10) * MIN) {
      if (windowEnd - windowStart >= (minutes - 1) * MIN) { started = windowStart; ended = windowEnd; confidence = 'pinned'; }
      else windowStart = windowEnd - (minutes + 10) * MIN;
    }
    // (whatever said so, no session ends before it starts)
    if (started != null && ended != null && ended < started) ended = started;
    const r = insSession.run(entry.id, syncId, source, 'play', minutes, Math.min(windowStart, started ?? windowStart), Math.max(windowEnd, ended ?? windowEnd), started, ended, confidence, device, note, now);
    const id = Number(r.lastInsertRowid);
    if (started && ended && claimSpans.run(id, account.id, entry.ext_id ?? String(current.ext), ended - 5 * MIN, started + 5 * MIN).changes && confidence === 'pinned') {
      // live presence corroborates the pinned times
      db.prepare("UPDATE sessions SET confidence = 'exact' WHERE id = ?").run(id);
      confidence = 'exact';
    }
    stats.sessions_created++;
    stats.minutes_added += minutes;
    if (confidence === 'exact') stats.exact_sessions++;
    stats.new_sessions.push({ id, entry_id: entry.id, game_id: entry.game_id, title, minutes, platform: account.platform, confidence });
    return id;
  };

  // What live presence saw of a title that a delta over [ws, we] can pay for: `spans` in the window
  // (see model.spanReported), and `pending` - sessions presence saw before this window that the
  // platform had not credited yet when its total last moved: a total that catches up late (an
  // Xbox PC game uploads its minutes on its next launch) is theirs first - never stuffed into
  // today's session beyond what it can hold.
  const spanLen = (sp) => Math.max(1, ((sp.ended_at ?? sp.last_seen_at) - sp.started_at) / MIN);
  const spanUsed = (sp) => (sp.session_id ? (sessionMinutes.get(sp.session_id)?.minutes || 0) : 0);
  const watched = (entry, extId, ws, we) => {
    const observedSpans = spansFor.all(account.id, extId, we + 15 * MIN, ws - model.max_session_min * MIN)
      .map((sp) => (sp.session_id === 0 ? steamPart(entry, sp) : sp)).filter(Boolean);
    const spans = observedSpans.filter((sp) => model.spanReported(sp, ws, we) && (!sp.session_id || model.countsInProgress())
        // a finished span its session already fully credited is used up
        && !(sp.session_id && sp.ended_at != null && spanLen(sp) - spanUsed(sp) <= 0));
    // Zero is also a known total. A first session may have ended before
    // several unchanged readings. Never look back before this title was seen.
    const firstCredit = entry.playtime_min === 0;
    const reached = firstCredit ? entry.first_seen_at : reachedAt.get(entry.id, entry.playtime_min ?? null)?.t;
    const pending = reached && reached < ws
      ? endedSpans.all(account.id, extId, Math.max(reached, now - 7 * DAY), we)
        .filter((sp) => (!firstCredit || (sp.started_at >= reached && sp.session_id == null)) &&
          sp.session_id !== 0 && !spans.some((x) => x.id === sp.id) && spanLen(sp) - spanUsed(sp) >= 1)
      : [];
    const open = observedSpans.find(sp => sp.ended_at == null && sp.session_id == null);
    return { spans, pending, open };
  };

  // A session credited more minutes than presence saw it run (the platform's counter is the
  // truth for how long; presence polls join a sitting late) begins that much earlier - but never
  // before this account's previous session ended. Otherwise a sitting reads "9:47 - 10:12 AM, 34m".
  const prevEndBefore = db.prepare(`SELECT MAX(s.ended_at) t FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE e.account_id = ? AND s.id != ? AND s.kind = 'play' AND s.ended_at IS NOT NULL AND s.ended_at <= ?`);
  const moveStart = db.prepare('UPDATE sessions SET started_at = ?, window_start = MIN(window_start, ?) WHERE id = ?');
  const fitStart = (id) => {
    const s = id ? sessionRow.get(id) : null;
    if (!s?.started_at || !s.ended_at) return;
    const need = s.ended_at - s.minutes * MIN;
    if (need >= s.started_at - MIN) return;
    const floor = prevEndBefore.get(account.id, s.id, s.started_at)?.t;
    const start = Math.min(s.started_at, Math.max(need, floor ?? -Infinity));
    if (start < s.started_at) moveStart.run(start, start, s.id);
  };

  // Seen first by a sync after this account's first one, with no history from before: everything it
  // has was played while tracked
  const firstSyncAt = db.prepare('SELECT MIN(started_at) t FROM syncs WHERE account_id = ? AND id != ?').get(account.id, syncId ?? -1).t;
  const trackedFromStart = (entry) => firstSyncAt != null && entry.first_seen_at > firstSyncAt + 60 * MIN && !(entry.baseline_min > 0);
  const current = { ext: null }; // the title being read (presence spans of a row with no ext_id are its)

  const history = (entry, minutes, it, extra = {}) => {
    if (minutes <= 0) return;
    addHistory.run(minutes, entry.id);
    mergeEvidence(db, entry.id, {
      tracking_start: now,
      last_played_at: it.lastPlayedAt ?? undefined,
      first_played_at: model.first_played ? (it.firstPlayedAt ?? undefined) : undefined,
      play_count: model.play_count ? (it.playCount ?? undefined) : undefined,
      date_added: it.dateAdded ?? undefined,
      recent_min: useRecent && it.recentMin ? Math.min(it.recentMin, minutes) : undefined,
      recent_days: it.recentWindowDays ?? model.recent?.days ?? undefined,
      ...extra,
    });
    stats.history_minutes += minutes;
    toInfer.add(entry.id);
  };

  return { db, account, items, settings, now, syncId, initial, source, complete, model, minSession, overage, useRecent, autoMerge, prevSync, stats, getEntry, groupGame, insEntry, updEntry, touchEntry, keepEntry, checkedEntry, insSnap, importedCopies, renamed, me, genOf, importedCopy, adopt, fillCover, addHistory, insSession, extendSession, sessionMinutes, sessionRow, spansFor, linkSpan, unclaimedSpans, endedSpans, reachedAt, claimSpans, steamSaw, sessionAt, steamPart, lastPlay, pinnedAt, markGap, unpin, continueSession, setHist, toInfer, gapJobs, gapLoad, gapSpans, seen, recentCounted, observed, typical, play, spanLen, spanUsed, watched, prevEndBefore, moveStart, fitStart, firstSyncAt, trackedFromStart, history, current };
}

/** After every title is read: spread lumps over days, cap one-at-a-time sittings, mark titles gone, date history again. */
export function finishRun(env) {
  const { gapJobs, model, stats, db, insSession, syncId, source, now, complete, items, seen, account, toInfer, settings, gapSpans } = env;
  for (const j of gapJobs.sort((x, y) => x.end - y.end)) j.run();

  // one game at a time per account: a later launch (of any game) caps the previous pinned
  // session; minutes that don't fit move to an earlier sitting of that game
  if (model.single_title && model.lastPlayed === 'start' && stats.new_sessions.length > 1) {
    const ids = stats.new_sessions.map((x) => x.id);
    const rows = db.prepare(`SELECT * FROM sessions WHERE id IN (SELECT value FROM json_each(?)) AND started_at IS NOT NULL AND confidence IN ('pinned', 'exact') ORDER BY started_at`).all(JSON.stringify(ids));
    for (let i = 0; i + 1 < rows.length; i++) {
      const cur = rows[i]; const nxt = rows[i + 1];
      if (cur.confidence !== 'pinned' || cur.ended_at <= nxt.started_at) continue;
      const fits = Math.max(0, Math.floor((nxt.started_at - cur.started_at) / MIN) - 1);
      const overflow = cur.minutes - fits;
      if (overflow <= 0) continue;
      const end = cur.started_at - 5 * MIN;
      if (fits > 0) db.prepare('UPDATE sessions SET minutes = ?, ended_at = ? WHERE id = ?').run(fits, cur.started_at + fits * MIN, cur.id);
      else db.prepare('DELETE FROM sessions WHERE id = ?').run(cur.id);
      insSession.run(cur.entry_id, syncId, source, 'play', overflow, Math.max(cur.window_start, end - (overflow + 120) * MIN), Math.max(cur.window_start + MIN, end), null, null, 'window', cur.device, 'Earlier sitting (another game was launched)', now);
      cur.ended_at = cur.started_at + fits * MIN;
    }
  }

  // A last-played end is evidence of activity, not proof that the whole
  // counter increase happened in one sitting. Another game's end inside
  // that interval rules out the inferred start on single-title platforms.
  if (model.single_title && model.lastPlayed === 'end' && stats.new_sessions.length > 1) {
    const byId = new Map(stats.new_sessions.map(s => [s.id, s]));
    const rows = db.prepare(`SELECT id, entry_id, started_at, ended_at, window_start, confidence, note
      FROM sessions WHERE id IN (SELECT value FROM json_each(?))
      AND started_at IS NOT NULL AND ended_at IS NOT NULL AND confidence IN ('pinned', 'exact')
      ORDER BY ended_at, id`).all(JSON.stringify([...byId.keys()]));
    let latest = null;
    let other = null;
    for (const row of rows) {
      const preceding = latest?.entry_id === row.entry_id ? other : latest;
      if (row.confidence === 'pinned' && preceding?.ended_at > row.started_at) {
        env.unpin.run(row.window_start, row.ended_at, row.note ?? 'Time may include more than one session', row.id);
        byId.get(row.id).confidence = 'window';
      }
      if (latest?.entry_id !== row.entry_id) other = latest;
      latest = row;
    }
  }

  // titles that vanished from a complete library report (refunds, hidden titles)
  if (complete && model.complete_library && items.length && seen.length) {
    const r = db.prepare('UPDATE entries SET missing_since = ? WHERE account_id = ? AND missing_since IS NULL AND id NOT IN (SELECT value FROM json_each(?))')
      .run(now, account.id, JSON.stringify(seen));
    stats.removed = Number(r.changes);
  }

  if (toInfer.size) {
    flushRollups(db); // day-load accounting reads the rollups
    for (const r of reinferMany(db, toInfer, { account, settings })) {
      if (r) { stats.estimated_minutes += r.chunks.reduce((a, c) => a + c.minutes, 0); stats.baseline_minutes += r.undated; }
    }
  }
  if (gapSpans.length) {
    // play spread over a gap's days takes room an estimate of other history may have used: those
    // entries are dated again against it (as a later re-dating would), so the library stays one
    // consistent picture
    flushRollups(db);
    const keys = new Set();
    for (const [a, b] of gapSpans) for (let d = startOfDay(a); d <= b; d = addDays(d, 1)) { const x = new Date(d); keys.add(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`); }
    const others = db.prepare('SELECT DISTINCT entry_id id FROM play_days WHERE estimated = 1 AND day IN (SELECT value FROM json_each(?))').all(JSON.stringify([...keys]))
      .map((r) => r.id).filter((id) => !toInfer.has(id));
    if (others.length) reinferMany(db, others, { settings });
  }
  flushRollups(db);
}
