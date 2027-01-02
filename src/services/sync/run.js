// One read of an account (applyItems in ../sync.js), in phases: startRun sets up what reading each title
// uses (prepared statements, imported copies, how sessions are written), recordDelta (./delta.js)
// turns a title's new minutes into sessions, and finishRun does what needs every title read first.
import { providers } from '../../providers/index.js';
import { normalizeTitle, importedAccount } from '../titles.js';
import { copyFamily, MANY_CONSOLES, familyOf, markSamePlay, NO_PLATFORM, beyondRounding } from '../platforms.js';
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
  const checkedEntries = db.prepare('UPDATE entries SET last_synced_at = ? WHERE id IN (SELECT value FROM json_each(?))');
  const insSnap = db.prepare('INSERT INTO snapshots(entry_id, sync_id, taken_at, playtime_min) VALUES (?, ?, ?, ?)');
  // Imported copies of this platform's games (a restored export, a spreadsheet, GameTrack) that
  // a newly synced entry takes over, so linking an account joins your data instead of doubling it.
  // A copy your export filed under an account (import:<account>:<title>) belongs to that account:
  // only it takes the copy - or this one, when every named copy names one other account (renamed
  // since). Of several other accounts, none: which one this is cannot be told.
  let importedCopies = null;
  let renamed = false;
  // GameTrack also says which of the platform's titles a copy is made of (hist.titles). It is the
  // copy of those, whatever each side calls the game, and a title one copy names takes no other. Of
  // several, the one played most takes it
  const reading = new Map(items.map((it) => [String(it.extId).toUpperCase(), it]));
  const titlesIn = (e) => { const ids = safeJson(e.hist, {})?.titles; return Array.isArray(ids) ? ids.map(String) : []; };
  const takers = new Map(); // title id -> the copy that names it, or null when another of its titles takes it
  const me = String(account.name || '').trim().toLowerCase();
  // (a copy TrueAchievements made says which console generation it was played on: an Xbox 360
  // copy is never taken by the One / Series build of the title, nor the other way round)
  const genOf = (devices) => (!Array.isArray(devices) || !devices.length ? null : devices.includes('Xbox360') ? (devices.some((d) => d !== 'Xbox360') ? null : '360') : 'modern');
  const importedCopy = (title, playtime = 0, meta = null, extId = null) => {
    const devices = meta?.devices;
    if (!importedCopies) {
      importedCopies = new Map();
      const names = new Set();
      // the account's platform family: a PS4 or PS5 row is the PSN account's, a Switch row the
      // Nintendo account's, an Xbox 360 row the Xbox account's
      // (an account for many consoles, such as RetroAchievements: its copies are matched by console below)
      const fam = MANY_CONSOLES.has(account.platform) ? null : familyOf(account.platform);
      for (const e of db.prepare("SELECT * FROM entries WHERE account_id IS NULL AND ext_id LIKE 'import:%'").all()) {
        // (a row that named no platform is a copy of any: taken only when its hours fit, as an
        // import made after the sync would join it - the order they arrive in changes nothing)
        const generic = NO_PLATFORM.has(String(e.platform || '').toLowerCase());
        if (!generic && fam && familyOf(e.platform) !== fam) continue;
        if (safeJson(e.hist, {})?.separate_play === true) continue;
        // (Vestigo's own export also says which of the platform's titles the copy is)
        const source = safeJson(e.hist, {})?.source;
        const named = source ? source.account : importedAccount(e.ext_id, e.title);
        // GameTrack and TrueAchievements name no account of yours: they are where the copy came from
        const ta = /^trueachievements(?: 360)?$/.test(named);
        const acc = /^gametrack(?: \d+)*$/.test(named) || ta ? '' : named; // (a number: the second game of a title)
        if (acc) names.add(acc);
        const k = normalizeTitle(e.title);
        if (!importedCopies.has(k)) importedCopies.set(k, []);
        const read = titlesIn(e).filter((id) => reading.has(id));
        const main = read.reduce((a, id) => ((reading.get(id).playtimeMin || 0) > (reading.get(a)?.playtimeMin || 0) ? id : a), read[0]);
        const copy = { e, acc, generic, id: source?.id, titles: titlesIn(e), gen: ta ? (named === 'trueachievements 360' ? '360' : 'modern') : null };
        importedCopies.get(k).push(copy);
        for (const id of copy.titles) if (!takers.get(id)) takers.set(id, id === main ? copy : null);
      }
      renamed = names.size === 1 && !names.has(me);
    }
    const key = String(extId).toUpperCase();
    const named = takers.get(key);
    const copies = importedCopies.get(normalizeTitle(named ? named.e.title : title)) || [];
    if (named) {
      takers.set(key, null);
      return copies.splice(copies.indexOf(named), 1)[0].e;
    }
    const own = MANY_CONSOLES.has(account.platform) ? copyFamily(account.platform, meta) : null;
    const gen = genOf(devices);
    // (on Xbox each build has an id and minutes of its own: another build's copy is never this one's)
    const rank = (c) => (own && !c.generic && familyOf(c.e.platform) !== own ? Infinity : c.titles.length && (takers.has(key) || c.titles.some((id) => reading.has(id))) ? Infinity : c.id && c.id !== extId && account.platform === 'xbox' ? Infinity : c.gen && gen && c.gen !== gen ? Infinity : c.generic ? (!c.acc && c.e.playtime_min <= playtime * 1.05 + 60 ? 3 : Infinity)
      : c.acc && c.acc === me ? 0 : !c.acc ? 1 : renamed ? 2 : Infinity);
    const order = (c) => rank(c) - (c.id && c.id === extId ? 0.5 : 0);
    let best = -1;
    for (let i = 0; i < copies.length; i++) if (order(copies[i]) < (best < 0 ? Infinity : order(copies[best]))) best = i;
    return best < 0 ? null : copies.splice(best, 1)[0].e;
  };
  /** Move an imported copy's real sessions, evidence and your decisions onto the synced entry. */
  const adopt = (entry, old, playtime, { unknown = false, extId = null } = {}) => {
    const playMin = db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ? AND kind = 'play'").get(old.id).m;
    const firstPlay = db.prepare("SELECT MIN(COALESCE(started_at, window_start)) t FROM sessions WHERE entry_id = ? AND kind = 'play'").get(old.id).t;
    db.prepare("UPDATE sessions SET entry_id = ? WHERE entry_id = ? AND kind = 'play'").run(entry.id, old.id);
    db.prepare('DELETE FROM sessions WHERE entry_id = ?').run(old.id);
    const h = safeJson(old.hist, {});
    mergeEvidence(db, entry.id, {
      anchors: h.anchors?.length ? h.anchors : undefined, first_played_at: h.first_played_at ?? undefined, date_added: h.date_added ?? undefined,
      release_at: h.release_at ?? undefined, early_at: h.early_at ?? undefined, manual: h.manual ?? undefined, mode: h.mode ?? undefined,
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
    db.prepare('UPDATE OR IGNORE achievement_progress SET entry_id = ? WHERE entry_id = ?').run(entry.id, old.id);
    db.prepare('DELETE FROM entries WHERE id = ?').run(old.id);
    // the same play, counted once: the most the platform or the copy says (until you answer
    // "Same play?"); your recorded play is part of it, the rest is history
    // Carry an edit when linking a file to its account. Compare the
    // original sources first so the edit cannot create a false conflict.
    const adjustment = h.library_adjustment || 0;
    // (a copy made of several titles holds the time of all: the others this read brings count theirs)
    const others = titlesIn(old).filter((id) => id !== String(extId).toUpperCase()).reduce((a, id) => a + (reading.get(id)?.playtimeMin || 0), 0);
    const fileMinutes = Math.max(0, old.playtime_min - adjustment - others);
    // (an account that reports no time at all has no figure of its own: any time the copy has stands)
    const silent = !playtime && fileMinutes > 0;
    const higher = silent || beyondRounding(fileMinutes, playtime) ? fileMinutes : playtime;
    const total = Math.max(playMin, higher + adjustment);
    if (adjustment) setHist(entry.id, { library_adjustment: adjustment });
    // A later copy of the same file must respect edits and deletions
    // even after the local entry has become part of a linked account.
    if (h.session_revisions) setHist(entry.id, { session_revisions: h.session_revisions });
    // (and what you said of single rows of its dated history)
    for (const k of ['left_out', 'row_edits']) if (h[k]) setHist(entry.id, { [k]: h[k] });
    // (a title known only from its achievements, past the cap, reports no time: 0 is "unknown",
    // not a different count, so there is no "Same play?" to ask)
    if (fileMinutes > 0 && !(unknown && !playtime)) {
      // too little to ask about, or a copy that names this very title: kept as "keep the most"
      // would, so later reads count on from it
      const sure = silent && titlesIn(old).length > 0;
      const asked = !sure && markSamePlay(db, entry.id, { importedMin: fileMinutes, platformMin: playtime, from: old.platform, at: now, fileAdjustment: adjustment });
      if (silent && !asked) setHist(entry.id, { same_play: { imported_min: fileMinutes, platform_min: 0, from: old.platform, at: now, answered: 'most', answered_at: now } });
    }
    if (total !== playtime) db.prepare('UPDATE entries SET playtime_min = ? WHERE id = ?').run(total, entry.id);
    stats.adopted = (stats.adopted || 0) + 1;
    return { playMin, rest: total - playMin, firstPlay };
  };
  const fillCover = db.prepare('UPDATE games SET cover_url = ? WHERE id = ? AND cover_url IS NULL');
  const addHistory = db.prepare('UPDATE entries SET baseline_min = baseline_min + ? WHERE id = ?');
  const insSession = db.prepare(`INSERT INTO sessions(entry_id, sync_id, source, kind, minutes, window_start, window_end, started_at, ended_at, confidence, device, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  // (sessions this read changed after they were written: checked again once every title is read)
  const touched = new Set();
  const noting = (stmt) => ({ run: (...a) => { touched.add(a[a.length - 1]); return stmt.run(...a); } });
  // (one with no clock, only the days it was played in, gets none here: an end alone is half a time)
  const extendSession = noting(db.prepare('UPDATE sessions SET minutes = minutes + ?, ended_at = CASE WHEN started_at IS NULL THEN NULL ELSE MAX(COALESCE(ended_at, 0), ?) END, window_end = MAX(COALESCE(window_end, 0), ?) WHERE id = ?'));
  const sessionMinutes = db.prepare('SELECT minutes FROM sessions WHERE id = ?');
  const sessionRow = db.prepare("SELECT * FROM sessions WHERE id = ? AND kind = 'play'");
  const spansFor = db.prepare('SELECT * FROM presence WHERE account_id = ? AND ext_id = ? AND started_at < ? AND COALESCE(ended_at, last_seen_at) > ? ORDER BY started_at');
  const linkSpan = db.prepare('UPDATE presence SET session_id = ? WHERE id = ?');
  // The first total can arrive before the end. The caller decides whether
  // this platform counts a game that is still running.
  const unclaimedSpans = db.prepare('SELECT * FROM presence WHERE account_id = ? AND ext_id = ? AND session_id IS NULL AND started_at >= ? ORDER BY started_at');
  // finished presence spans of a title that ended in (from, to), newest first
  const endedSpans = db.prepare('SELECT * FROM presence WHERE account_id = ? AND ext_id = ? AND ended_at IS NOT NULL AND ended_at > ? AND ended_at < ? ORDER BY ended_at DESC');
  // when an entry's total first reached a value
  const reachedAt = db.prepare('SELECT MIN(taken_at) t FROM snapshots WHERE entry_id = ? AND playtime_min >= ?');
  const lastCredit = db.prepare('SELECT MAX(taken_at) t FROM snapshots WHERE entry_id = ?');
  // a recorded session claims any live-presence span it covers, so a span is never used twice
  // (not a game still running on a platform that counts play when it ends: none of these minutes are
  // its, and claimed here its own session would later have no watched hours)
  const claimSpans = db.prepare(`UPDATE presence SET session_id = ? WHERE account_id = ? AND ext_id = ? AND session_id IS NULL
    AND started_at < ? AND COALESCE(ended_at, last_seen_at) > ?${model.countsInProgress() ? '' : ' AND ended_at IS NOT NULL'}`);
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
  const unpin = noting(db.prepare("UPDATE sessions SET started_at = NULL, ended_at = NULL, window_start = ?, window_end = ?, confidence = 'window', note = ? WHERE id = ?"));
  const continueSession = noting(db.prepare('UPDATE sessions SET minutes = ?, started_at = ?, ended_at = ?, window_start = MIN(window_start, ?), window_end = MAX(window_end, ?), confidence = ? WHERE id = ?'));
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
  // (a sitting whose start was worked out can hold play from anywhere since the sync before it: two evenings read
  // together. What of it could lie before the counter's days is not surely in the counter)
  const recentCounted = db.prepare(`SELECT CAST(COALESCE(SUM(MAX(0, minutes - MAX(0, ? - COALESCE(CASE WHEN confidence = 'exact' THEN started_at ELSE window_start END, started_at)) / 60000)), 0) AS INTEGER) m
    FROM sessions WHERE entry_id = ? AND kind = 'play' AND COALESCE(started_at, window_start) >= ? AND sort_time <= ?`);
  // How long this player's sessions usually are (learned from exactly-observed sessions)
  // (from the newest back, stopping at 300: through the index on kind, every session is looked up first)
  const observed = db.prepare(`SELECT s.minutes FROM sessions s NOT INDEXED CROSS JOIN entries e ON e.id = s.entry_id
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
    // Snapshots record the source, not the library correction. After a reset
    // older, higher readings belong to a different run of the counter.
    const hist = safeJson(entry.hist, {});
    const counter = entry.playtime_min - (hist.library_adjustment || 0);
    const firstCredit = counter === 0;
    const reached = firstCredit ? entry.first_seen_at : hist.platform_offset
      ? lastCredit.get(entry.id)?.t : reachedAt.get(entry.id, counter)?.t;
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
  // (or another game presence watched before it: that one's session may only be written later in this read)
  const prevSeenBefore = db.prepare(`SELECT MAX(COALESCE(p.ended_at, p.last_seen_at)) t FROM presence p WHERE p.account_id = ? AND p.session_id IS NOT 0
    AND p.ext_id != (SELECT ext_id FROM entries WHERE id = ?) AND COALESCE(p.ended_at, p.last_seen_at) <= ?`);
  // When another of this account's games began after `from`: only one runs at a time, so a session
  // still running then is over by it (its last minutes can be credited while the next game runs, and
  // a last played time a few minutes off lies in that one).
  const nextOther = db.prepare(`SELECT MIN(t) t FROM (
    SELECT MIN(s.started_at) t FROM sessions s JOIN entries e ON e.id = s.entry_id
      WHERE e.account_id = ? AND s.entry_id != ? AND s.kind = 'play' AND s.confidence = 'exact' AND s.started_at >= ? AND s.ended_at IS NOT NULL
    UNION ALL SELECT MIN(p.started_at) FROM presence p WHERE p.account_id = ? AND p.session_id IS NOT 0
      AND p.ext_id != (SELECT ext_id FROM entries WHERE id = ?) AND p.started_at >= ?)`);
  const endBefore = (s, end) => {
    if (!model.single_title || end <= s.ended_at) return end;
    return Math.min(end, nextOther.get(account.id, s.entry_id, s.ended_at, account.id, s.entry_id, s.ended_at)?.t ?? end);
  };
  const prevEnd = (s) => Math.max(prevEndBefore.get(account.id, s.id, s.started_at)?.t ?? -Infinity, prevSeenBefore.get(account.id, s.entry_id, s.started_at)?.t ?? -Infinity);
  const moveStart = noting(db.prepare('UPDATE sessions SET started_at = ?, window_start = MIN(window_start, ?) WHERE id = ?'));
  /** When a timed session began if it ran `minutes` up to `end`: null when another of this account's
   * sessions was still running then (those minutes are another sitting's, not its earlier part). */
  const beganAt = (s, end, minutes) => {
    const start = Math.min(s.started_at, end - minutes * MIN);
    return start < s.started_at && start < prevEnd(s) - 5 * MIN ? null : start;
  };
  const fitStart = (id) => {
    const s = id ? sessionRow.get(id) : null;
    if (!s?.started_at || !s.ended_at) return;
    const need = s.ended_at - s.minutes * MIN;
    if (need >= s.started_at - MIN) return;
    const start = Math.min(s.started_at, Math.max(need, prevEnd(s)));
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

  return { touched, db, account, items, settings, now, syncId, initial, source, complete, model, minSession, overage, useRecent, autoMerge, prevSync, stats, getEntry, groupGame, insEntry, updEntry, touchEntry, keepEntry, checkedEntry, checkedEntries, insSnap, importedCopies, renamed, me, genOf, importedCopy, adopt, fillCover, addHistory, insSession, extendSession, sessionMinutes, sessionRow, spansFor, linkSpan, unclaimedSpans, endedSpans, reachedAt, claimSpans, steamSaw, sessionAt, steamPart, lastPlay, pinnedAt, markGap, unpin, continueSession, setHist, toInfer, gapJobs, gapLoad, gapSpans, seen, recentCounted, observed, typical, play, spanLen, spanUsed, watched, prevEndBefore, moveStart, fitStart, beganAt, endBefore, firstSyncAt, trackedFromStart, history, current };
}

/**
 * What no reading of a report may leave behind, however it was placed (the rules above guess where
 * play went; these hold whatever they guessed):
 *  - a session the engine placed never holds more minutes than the time it is placed in (one
 *    presence watched keeps the times it saw): a timed one begins that
 *    much earlier (not before this account's previous session), else it loses its clock; an
 *    untimed one's window opens earlier (it began before the window, as step 5 says)
 *  - one game at a time per account: a session the engine timed by inference never overlaps
 *    another timed session. What presence watched stands; between two inferred ones the newer
 *    report stands (it has the later stamp) and the older keeps its day, not its clock.
 * (A 36-hour total reported after a day's gap was one "session" of 25 hours holding 36: 26 hours
 * on one day. A launch guessed at 3:26 ran over the next game's launch at 3:52.)
 */
const SKEW_MIN = 3; // whole-minute counters and a platform clock a little ahead: not a misfit
function soundSessions(env, extra = []) {
  const { db, stats, model, account } = env;
  const ids = [...new Set([...stats.new_sessions.map((x) => x.id), ...extra, ...env.touched])];
  if (!ids.length) return;
  const row = db.prepare("SELECT * FROM sessions WHERE id = ? AND kind = 'play'");
  const NOTE = 'Time may include more than one session';
  const loosened = [];
  const loosen = (s) => {
    const we = Math.max(s.window_end ?? s.ended_at, s.ended_at);
    const ws = Math.min(s.window_start ?? s.started_at, s.started_at, we - s.minutes * MIN);
    env.unpin.run(ws, we, s.note ?? NOTE, s.id);
    if (!ids.includes(s.id)) loosened.push(s.id);
    const n = stats.new_sessions.find((x) => x.id === s.id);
    if (n) n.confidence = 'window';
  };
  const inferred = (s) => s.confidence === 'pinned' && ['sync', 'api'].includes(s.source) && (s.basis == null || s.basis === 'gap');
  if (model.single_title) {
    // (sort_time is ended_at where there is one: found by it, only what ended since is read, not every
    // session the account ever had, once for each new one)
    const clash = db.prepare(`SELECT s.* FROM sessions s INDEXED BY sessions_kind_time CROSS JOIN entries e ON e.id = s.entry_id
      WHERE e.account_id = ? AND s.id != ? AND s.kind = 'play' AND s.started_at IS NOT NULL AND s.ended_at IS NOT NULL
        AND s.started_at < ? AND s.ended_at > ? AND s.sort_time > ? ORDER BY s.id`);
    for (const id of ids) {
      let s = row.get(id);
      if (!s?.started_at || !s.ended_at) continue;
      for (const o of clash.all(account.id, id, s.ended_at - MIN, s.started_at + MIN, s.started_at + MIN)) {
        // (the later of two sessions of this very read gives way to nothing: the passes above
        // already settled them; an older inferred one yields to this read's stamp)
        const isNew = ids.includes(o.id);
        if (inferred(o) && (!inferred(s) || !isNew || o.id < s.id)) loosen(o);
        else if (inferred(s)) { loosen(s); break; }
      }
    }
  }
  for (const id of ids) {
    let s = row.get(id);
    if (!s) continue;
    if (s.started_at != null && s.ended_at != null) {
      // (what presence watched keeps the times it saw: minutes credited late are the platform's count)
      if (s.confidence === 'exact' || !['sync', 'api'].includes(s.source)) continue;
      if (s.minutes <= (s.ended_at - s.started_at) / MIN + SKEW_MIN) continue;
      env.fitStart(id);
      s = row.get(id);
      if (s.minutes <= (s.ended_at - s.started_at) / MIN + SKEW_MIN) continue;
      loosen(s);
    } else if (s.window_start != null && s.window_end != null && s.minutes > (s.window_end - s.window_start) / MIN + 1) {
      db.prepare('UPDATE sessions SET window_start = ? WHERE id = ?').run(s.window_end - s.minutes * MIN, id);
    }
  }
  roomInDays(env, [...ids, ...loosened], loosen);
}

/**
 * A day holds no more of one account's tracked play than the day is long (one game at a time).
 * Untimed sessions are counted across their windows, each on its own: three games played back to
 * back around the clock, read once a day, put 25 hours on one date; a lump spread to "the day
 * before" sat beside a 10-hour sitting on it. What does not fit a day was played before the
 * window (a sitting already running at the last read): the window of this read's largest untimed
 * session on that day opens earlier by that much.
 */
function roomInDays(env, ids, loosen) {
  const { db, model, account } = env;
  if (!model.single_title || !ids.length) return;
  const all = new Set(ids); // every session whose days this may have changed
  let list = JSON.stringify([...all]);
  // (by the days themselves: left to choose, SQLite walks every session of the library for each read.
  // excluded and estimated are 0 or 1, named so the index reaches the day)
  const overfull = db.prepare(`SELECT p.day, SUM(p.minutes) m FROM play_days p INDEXED BY play_days_range CROSS JOIN sessions s ON s.id = p.session_id CROSS JOIN entries e ON e.id = s.entry_id
    WHERE p.excluded IN (0, 1) AND p.estimated IN (0, 1) AND e.account_id = ? AND s.kind = 'play' AND p.day IN (SELECT day FROM play_days WHERE session_id IN (SELECT value FROM json_each(?)))
    GROUP BY p.day HAVING SUM(p.minutes) > 1380 ORDER BY p.day DESC`);
  // (this read's first, then earlier guesses of the engine's own; never a session you logged, edited or answered)
  const shares = db.prepare(`SELECT s.id, s.minutes, s.window_start, s.window_end, SUM(p.minutes) share FROM play_days p INDEXED BY play_days_range CROSS JOIN sessions s ON s.id = p.session_id CROSS JOIN entries e ON e.id = s.entry_id
    WHERE p.excluded IN (0, 1) AND p.estimated IN (0, 1) AND p.day = ? AND e.account_id = ? AND s.kind = 'play' AND s.source IN ('sync', 'api') AND s.confidence = 'window' AND (s.basis IS NULL OR s.basis = 'gap')
      AND s.started_at IS NULL AND s.window_start IS NOT NULL AND s.window_end > s.window_start
    GROUP BY s.id ORDER BY s.id IN (SELECT value FROM json_each(?)) DESC, share DESC`);
  const widen = db.prepare('UPDATE sessions SET window_start = ? WHERE id = ?');
  const pinned = db.prepare(`SELECT s.* FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE e.account_id = ? AND s.kind = 'play' AND s.source IN ('sync', 'api') AND s.confidence = 'pinned' AND (s.basis IS NULL OR s.basis = 'gap')
      AND s.started_at < ? AND s.ended_at > ? AND s.id IN (SELECT value FROM json_each(?)) ORDER BY s.minutes DESC LIMIT 1`);
  for (let pass = 0; pass < 8; pass++) {
    flushRollups(db);
    list = JSON.stringify([...all]);
    let moved = false;
    for (const d of overfull.all(account.id, list)) {
      const [y, mo, dd] = d.day.split('-').map(Number);
      const len = (new Date(y, mo - 1, dd + 1).getTime() - new Date(y, mo - 1, dd).getTime()) / MIN;
      let over = d.m - len;
      if (!(over > 0.5)) continue;
      for (const x of shares.all(d.day, account.id, list)) {
        if (over <= 0.5) break;
        const take = Math.min(over + 1, x.share * 0.95);
        if (!(take > 0)) continue;
        // its part of the day once the window opens before the day does
        const d0 = new Date(y, mo - 1, dd).getTime();
        const part = Math.min(x.window_end, d0 + len * MIN) - d0;
        const start = Math.round(x.window_end - (x.minutes * part) / (x.share - take));
        if (!(start < x.window_start)) continue;
        // (never further back than two weeks)
        const to = Math.max(Math.min(start, d0 - MIN), x.window_end - 14 * DAY);
        if (!(to < x.window_start)) continue;
        widen.run(to, x.id); all.add(x.id);
        over -= to === Math.min(start, d0 - MIN) ? take : x.share - (x.minutes * part) / (x.window_end - to);
        moved = true;
      }
      // still too full: a sitting the engine pinned on this day is a guess too. It becomes
      // "sometime between the two reads", which the next pass can open earlier.
      if (over > 0.5 && pass < 4) {
        const d0 = new Date(y, mo - 1, dd).getTime();
        for (const s of pinned.all(account.id, d0 + len * MIN, d0, list)) { loosen(s); moved = true; }
      }
    }
    if (!moved) break;
  }
  // What still does not fit was not played in these days at all: the platform counted it late
  // (offline play, a back-fill). Those minutes stay in the total, undated, rather than on a day
  // that has no room for them.
  flushRollups(db);
  list = JSON.stringify([...all]);
  const trim = db.prepare('UPDATE sessions SET minutes = ? WHERE id = ?');
  for (const d of overfull.all(account.id, list)) {
    const [y, mo, dd] = d.day.split('-').map(Number);
    const len = (new Date(y, mo - 1, dd + 1).getTime() - new Date(y, mo - 1, dd).getTime()) / MIN;
    let over = d.m - len;
    for (const x of shares.all(d.day, account.id, list)) {
      if (!(over > 0.5)) break;
      const cut = Math.min(x.minutes, Math.ceil((x.minutes * Math.min(over, x.share)) / x.share));
      if (!(cut > 0)) continue;
      const s = db.prepare('SELECT * FROM sessions WHERE id = ?').get(x.id);
      if (cut >= s.minutes) db.prepare('DELETE FROM sessions WHERE id = ?').run(s.id);
      else trim.run(s.minutes - cut, s.id);
      env.insSession.run(s.entry_id, env.syncId, env.source, 'baseline', cut, null, env.now, null, null, null, null, 'Reported late by the platform (offline play / back-fill) - undated', env.now);
      env.stats.baseline_minutes += cut; env.stats.late_minutes = (env.stats.late_minutes ?? 0) + cut;
      const n = env.stats.new_sessions.find((v) => v.id === s.id);
      if (n) n.minutes = s.minutes - cut;
      over -= Math.min(over, x.share);
      flushRollups(db);
    }
  }
}

/** After every title is read: spread lumps over days, cap one-at-a-time sittings, mark titles gone, date history again. */
export function finishRun(env) {
  const { gapJobs, model, stats, db, insSession, syncId, source, now, complete, items, seen, account, toInfer, settings, gapSpans } = env;
  for (const j of gapJobs.sort((x, y) => x.end - y.end)) j.run();
  const extra = []; // sessions written here, past play()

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
      { const we = Math.max(cur.window_start + MIN, end); insSession.run(cur.entry_id, syncId, source, 'play', overflow, Math.min(Math.max(cur.window_start, end - (overflow + 120) * MIN), we - overflow * MIN), we, null, null, 'window', cur.device, 'Earlier sitting (another game was launched)', now); }
      extra.push(Number(db.prepare('SELECT last_insert_rowid() id').get().id));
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

  soundSessions(env, extra);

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
