// GameTrack (iOS/macOS) export import. The ZIP holds one CSV per table: games, playthroughs,
// steam/xbox/playstation games with their achievements and trophies, lists, ...
//
// GameTrack's hours mostly mirror Steam / Xbox / PlayStation, so its data is used as evidence,
// never counted twice:
//  - achievement / trophy unlock times date the history of games already synced here
//  - hours of games no account here tracks (Switch without a linked Nintendo account, PlayStation
//    without a linked account, other PC stores, Steam games the linked Steam account does not have)
//    are imported as history, dated from GameTrack's dates
//  - a game is matched to what an account here syncs by the platform's own id first (Steam app id,
//    Xbox title id, PlayStation title, Nintendo title id), then by title: GameTrack names a game as
//    IGDB does ("Metroid Prime 4: Beyond"), the platform as it sells it ("... - Nintendo Switch 2
//    Edition"), and owned_platform can be wrong, so the ids decide
//  - the diary's play sessions are dated evidence too, for the platform they came from; a synced game
//    with nothing else to say when it was played is dated from the day you started it in GameTrack
//  - every game comes in, played or not, once per platform it is on: hours GameTrack has for two
//    platforms are two copies, and a game owned and never played is a copy without time
//  - two games that share a title (a remake and its original) are told apart by their release years
//  - status, rating, dates, notes and cover fill in only where Vestigo has none. A rating, a date or a
//    note that only a playthrough or the diary still holds counts too
//  - the achievements / trophies themselves join the platforms' lists (see gameTrackAchievements)
import { fillDates, dayOf, STATUS_DATE } from './statusdates.js';
import { importedStatus, lastPlayOf } from './status.js';
import { tx } from '../db.js';
import { normalizeTitle } from './titles.js';
import { parseCsv, importRows } from './importer.js';
import { mergeEvidence, reinferMany, relearnStyle } from './inference.js';
import { flushRollups } from './rollup.js';
import { importAchievements, nameKey, ACH_VERSION } from './achievements.js';
import { fileOwner } from './fileowner.js';
import { familyOf, markSamePlay, beyondRounding, NO_PLATFORM } from './platforms.js';
import { playedOn, PLAYED_ON } from './playedon.js';
import { HttpError } from '../util.js';

const STATUS = [
  [/now playing|^playing/i, 'playing'],
  [/play next|play later|backlog|up next/i, 'backlog'],
  [/^finished|beaten/i, 'beaten'],
  [/^completed|100%/i, 'completed'],
  [/abandon|dropped/i, 'dropped'],
  [/paused|on hold|shelved/i, 'paused'],
  [/wanted|wish/i, 'wishlist'],
];
// games.csv's game_state, where the export has it (GameTrack 7): the status the app shows. The
// "status" text beside it is an older version's, blank or out of date for many games.
const STATE = { 1: 'paused', 2: 'playing', 4: 'beaten', 5: 'dropped', 6: 'wishlist' };
const STATE_OWNED = '3'; // in the collection: no status, unless it is up next
const STATE_DROPPED = '5';
const ALL_ACHIEVED = '3'; // completion_state: 1 the story, 2 the extras too, 3 everything
// owned_platform -> platform family used for imported entries
const PLATFORM = [
  [/switch|nintendo/i, 'switch'],
  [/ps[345]|playstation|vita|psp/i, 'psn'],
  [/xbox|xone|x360|series x|xsx|xss/i, 'xbox'],
  [/^pc$|windows|steam deck|mac|linux/i, 'pc'],
];
const SYNCED_FAMILY = { pc: ['steam', 'xbox'], xbox: ['xbox'], psn: ['psn'], steam: ['steam'], switch: ['nintendo'], import: ['steam', 'xbox', 'psn', 'nintendo'] };
const ACCOUNT = 'GameTrack';
const MIN = 60_000;
const HOUR = 60 * MIN;
const NOTES_MAX = 10_000; // what a game's notes hold
const ROUNDING = 2; // minutes GameTrack's own figures for the same play differ by

/** The platform an owned game's copy is on: a family an account can track, an older console, or null (GameTrack doesn't say). */
function ownedPlatform(text) {
  const said = String(text || '').trim();
  const key = playedOn(said).platform;
  // ("Nintendo" and "PlayStation" alone are the services, not the NES and the first PlayStation)
  const console_ = key !== 'other' && PLAYED_ON[key] && !/^(nintendo|playstation)$/i.test(said);
  if (console_ && !['pc', 'xbox', 'nintendo', 'psn'].includes(familyOf(key)) && !['mac', 'psp'].includes(key)) return key;
  return PLATFORM.find(([re]) => re.test(said))?.[1] || null;
}

/** The status GameTrack shows for a game, and whether it is the current one (not an older version's text). */
function statusOf(g) {
  const text = STATUS.find(([re]) => re.test(g.status || ''))?.[1] || null;
  const state = String(g.game_state ?? '').trim();
  if (state === STATE_OWNED) return { status: Number(g.completion_state) > 0 ? finished(g) : text === 'backlog' ? text : null, current: true };
  if (!STATE[state]) return { status: text, current: false };
  return { status: STATE[state] === 'beaten' ? finished(g) : STATE[state], current: true };
}
const finished = (g) => (String(g.completion_state ?? '').trim() === ALL_ACHIEVED ? 'completed' : 'beaten');

/** The release year, when the export knows it (it writes 1970 and 4001 for "not known"). */
function releaseYear(g) {
  const y = Number(String(g.release_date || '').slice(0, 4));
  return y > 1970 && y <= 2100 ? y : null;
}

/** A time on the whole hour is GameTrack's way to name only a day (midnight, or what was midnight where the phone was): that day's first moment here, else null. */
function dayAlone(at) {
  if (at % HOUR !== 0) return null;
  const day = new Date(at + (new Date(at).getUTCHours() > 12 ? 12 * HOUR : 0));
  return new Date(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()).getTime();
}
/** The day of a start or finish. Midnight UTC is a day with no time (it would be the evening before in the Americas); any other hour is a time. */
export const dayIn = (at) => dayOf(at % (24 * HOUR) === 0 ? dayAlone(at) : at);

/**
 * The diary's sessions of one platform as sessions of a copy. Most name only a day (midnight, or a
 * whole hour that was midnight where the phone was): those are kept as play some time that day.
 */
function diarySessions(diary, now) {
  const byStart = new Map();
  for (const d of diary) {
    const at = t(d.date);
    const minutes = Math.round(Number(d.hours_played) * 60);
    if (!at || !(minutes > 0)) continue;
    let s = { started_at: at, ended_at: at + minutes * MIN };
    const day = dayAlone(at);
    if (day != null) s = { day_only: true, started_at: day, ended_at: Math.min(now, new Date(day).setDate(new Date(day).getDate() + 1) - 1000) };
    if (s.started_at >= now) continue;
    const had = byStart.get(s.started_at);
    if (had) { had.minutes += minutes; if (!had.day_only) had.ended_at += minutes * MIN; } else byStart.set(s.started_at, { ...s, minutes });
  }
  return [...byStart.values()].sort((a, b) => b.started_at - a.started_at);
}

/** A time as GameTrack writes it, in ms, or null when it is none. */
export const t = (v) => {
  if (!v) return null;
  const ms = Date.parse(String(v).replace(/(\.\d{3})\d+/, '$1')); // Xbox writes 7 fraction digits
  return Number.isFinite(ms) && ms > Date.UTC(1990, 0, 1) && ms < Date.now() + 86_400_000 ? ms : null;
};

// ---------------------------------------------------------------- achievements / trophies
// GameTrack's achievement tables, read defensively (columns it may or may not have; unknown ones
// are ignored). Ids are the platforms' own where the table has them (Steam apiname, Xbox
// achievement id, PlayStation '<npCommunicationId>:<trophyId>'), so a platform read updates the
// same rows; rows without one are kept under an id of their own that a platform read of the
// title takes over by name.
const cell = (row, ...keys) => {
  for (const k of keys) { const v = row?.[k]; if (v != null && String(v).trim() !== '') return String(v).trim(); }
  return null;
};
const yes = (v) => /^(1|true|yes|y|achieved|earned|unlocked)$/i.test(String(v ?? '').trim());
const link = (v) => (/^https?:\/\//i.test(v || '') ? v : null);
/** An unlock time: ISO text (Xbox writes 7 fraction digits) or epoch seconds / ms. */
const when = (v) => {
  if (v == null || v === '') return null;
  if (/^\d{9,}(\.\d+)?$/.test(String(v))) {
    const n = Number(v);
    const ms = n < 1e11 ? n * 1000 : n;
    return ms > Date.UTC(1990, 0, 1) && ms < Date.now() + 86_400_000 ? Math.round(ms) : null;
  }
  return t(v);
};

// Totals are snapshots per title, not per trophy set or CSV row. One title
// counts once both when identifying the player and when adding their hours.
// Without a title ID, a PSN set ID is still evidence. Keep unknown rows apart.
const positive = (v) => Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0;
function highestByTitle(rows, key, field) {
  const seen = new Map();
  for (const r of rows || []) {
    const id = String(r[key] || r.np_communication_id || '').trim().toUpperCase() || r;
    const old = seen.get(id);
    if (!old || positive(r[field]) > positive(old[field])) seen.set(id, r);
  }
  return [...seen.values()];
}

function totalByTitle(rows, key, field, scale = 1) {
  const total = highestByTitle(rows, key, field).reduce((sum, r) => sum + positive(r[field]), 0);
  return Math.round(total * scale);
}

/**
 * The synced copies the file can be about. It holds one player's play: with several accounts of a
 * platform here, only the one its games and hours fit is looked at (all of them when there is no telling).
 */
function ownCopies(db, tables, psRows) {
  const all = db.prepare('SELECT e.id, e.account_id, e.platform, e.ext_id, e.title, e.game_id, e.playtime_min FROM entries e WHERE e.account_id IS NOT NULL').all();
  const titleOf = new Map((tables.games || []).map((g) => [g.uuid, normalizeTitle(String(g.title || ''))]));
  const listed = {
    steam: highestByTitle(tables.steam_games, 'appid', 'playtime_forever').map((x) => ({ uuid: x.game_uuid, ids: [x.appid], minutes: Number(x.playtime_forever) })),
    xbox: (tables.xbox_games || []).map((x) => ({ uuid: x.game_uuid, ids: [x.title_id, x.modern_title_id], minutes: 0 })),
    psn: highestByTitle(psRows, 'title_id', 'play_duration').map((x) => ({ uuid: x.game_uuid, ids: [x.title_id], minutes: Number(x.play_duration) * 60 })),
    nintendo: highestByTitle(tables.nintendo_games, 'title_id', 'total_played_minutes').map((x) => ({ uuid: x.game_uuid, ids: [x.title_id], minutes: Number(x.total_played_minutes) })),
  };
  const others = new Set();
  for (const [platform, games] of Object.entries(listed)) {
    const copies = all.filter((e) => e.platform === platform);
    const owner = fileOwner(copies.map((e) => ({ account_id: e.account_id, id: e.ext_id, norm: normalizeTitle(e.title), minutes: e.playtime_min })),
      games.map((g) => ({ ids: g.ids.filter(Boolean), norm: titleOf.get(g.uuid), minutes: g.minutes || 0 })));
    if (owner != null) for (const e of copies) if (e.account_id !== owner) others.add(e.id);
  }
  return all.filter((e) => !others.has(e.id));
}
/** Unlocked: by the table's flag when it has one (a locked row's time is no unlock), else by an unlock time. */
function unlockOf(row, flags, times) {
  const flag = cell(row, ...flags);
  const at = when(cell(row, ...times));
  const unlocked = flag != null ? yes(flag) : at != null;
  return { unlocked, unlocked_at: unlocked ? at : null };
}
const ACH_ROWS = {
  steam: {
    table: 'steam_achievements', key: ['steam_game_appid', 'appid', 'steam_appid'],
    item(r) {
      const api = cell(r, 'apiname', 'api_name', 'achievement_api_name', 'achievement_apiname');
      const raw = cell(r, 'name'); // GameTrack's "name" may be the apiname or the display name: tried as both
      const name = cell(r, 'display_name', 'displayname', 'title') ?? raw;
      return {
        id: api, alt_ids: raw && raw !== api ? [raw] : [], fallback_id: raw ?? (name && `gt:${nameKey(name)}`), name,
        description: cell(r, 'description', 'desc'), icon_url: link(cell(r, 'icon_url', 'icon')), icon_locked_url: link(cell(r, 'icon_gray_url', 'icongray', 'icon_gray', 'icon_locked_url')),
        rarity: cell(r, 'percent', 'global_percent', 'rarity', 'unlock_percentage'), hidden: cell(r, 'hidden'),
        ...unlockOf(r, ['achieved', 'unlocked'], ['unlock_time', 'unlocktime', 'unlocked_at', 'unlock_date']),
      };
    },
  },
  xbox: {
    table: 'xbox_achievements', key: ['xbox_game_title_id', 'title_id'],
    item(r) {
      const name = cell(r, 'name', 'title');
      return {
        id: cell(r, 'achievement_id', 'xbox_achievement_id', 'achievementid', 'id'), fallback_id: name && `gt:${nameKey(name)}`, name,
        description: cell(r, 'description', 'locked_description'), icon_url: link(cell(r, 'icon_url', 'image_url', 'icon')),
        points: cell(r, 'gamerscore', 'score', 'points'), rarity: cell(r, 'rarity', 'rarity_percentage', 'current_percentage', 'percentage'),
        hidden: cell(r, 'is_secret', 'secret', 'hidden'),
        ...unlockOf(r, ['progress_state', 'unlocked', 'achieved'], ['time_unlocked', 'unlocked_at', 'unlock_time']),
      };
    },
  },
  psn: {
    table: 'game_trophies', key: ['playstation_game_npid', 'np_communication_id', 'npid'],
    item(r, np) {
      const name = cell(r, 'name', 'trophy_name');
      const tid = cell(r, 'trophy_id', 'trophyid');
      return {
        id: tid != null && /^\d+$/.test(tid) ? `${np}:${Number(tid)}` : null, fallback_id: name && `${np}:gt:${nameKey(name)}`, name,
        description: cell(r, 'detail', 'trophy_detail', 'description'), icon_url: link(cell(r, 'icon_url', 'trophy_icon_url', 'icon')),
        grade: cell(r, 'trophy_type', 'type', 'grade'), rarity: cell(r, 'earned_rate', 'trophy_earned_rate', 'rarity'),
        hidden: cell(r, 'trophy_hidden', 'hidden'), group: cell(r, 'trophy_group_id', 'group_id'),
        ...unlockOf(r, ['earned'], ['earn_date', 'earned_date_time', 'earned_at']),
      };
    },
  },
};

/** Group achievements and their evidence by platform and app, title or trophy set ID. */
function achievementRows(tables) {
  const out = new Map(), dates = new Map();
  for (const [platform, spec] of Object.entries(ACH_ROWS)) {
    const m = new Map(), times = new Map();
    for (const r of tables[spec.table] || []) {
      const k = cell(r, ...spec.key);
      if (!k) continue;
      const it = spec.item(r, k);
      // One interpretation of the earned flag and timestamp. A row without a
      // name or ID can still date play, but a locked row never can.
      if (it.unlocked_at != null) {
        if (!times.has(k)) times.set(k, []);
        times.get(k).push(it.unlocked_at);
      }
      if (!it.id && !it.fallback_id) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(it);
    }
    out.set(platform, m);
    dates.set(platform, times);
  }
  return { rows: out, dates };
}

/**
 * Merge GameTrack's achievements into the entries they belong to (work: [{ entryId, items }]),
 * filling gaps only (importAchievements): the platform's own data wins, unlocks are never taken
 * back, a title the platform has listed in full gains no rows it does not know, and the same
 * export again changes nothing. Sessions, totals and history are not touched.
 */
function mergeAchievements(db, work, res, now) {
  const listed = db.prepare(`SELECT e.ach_v >= ? AND COUNT(a.id) > 0 AND COUNT(a.id) >= COALESCE(e.ach_total, 0) listed
    FROM entries e LEFT JOIN achievements a ON a.entry_id = e.id AND a.source IS NULL WHERE e.id = ? GROUP BY e.id`);
  const entries = new Set();
  for (const w of work) {
    if (!w.entryId) { res.achievements_unmatched += w.items.length; continue; }
    const r = importAchievements(db, w.entryId, w.items, { now, listed: !!listed.get(ACH_VERSION, w.entryId)?.listed });
    res.achievements_imported += r.added;
    res.achievements_matched += r.matched;
    res.achievements_updated += r.updated;
    res.achievements_unmatched += r.unmatched;
    if (r.added || r.matched) entries.add(w.entryId);
  }
  res.achievement_entries = entries.size;
}

const tableName = (k) => ({ playStationGames: 'playstation_games', diaryEntries: 'diary' }[k] || k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`));

/**
 * One table of a GameTrack export on its own, by its first line. Read as a spreadsheet it would do
 * harm: games.csv has no unlock times or play dates, and an achievement table has a "name" column.
 */
export function isGameTrackTable(text) {
  const head = String(text).slice(0, 4000).replace(/^\uFEFF/, '').split(/[\r\n]/, 1)[0].toLowerCase().split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
  const has = (...keys) => keys.every((k) => head.includes(k));
  return has('uuid', 'igdb_id', 'owned_platform') || ['game_uuid', 'steam_game_appid', 'xbox_game_title_id', 'playstation_game_npid'].some((k) => has(k));
}

/** Find GameTrack's CSV tables in an unzipped export (any folder depth). */
export function gameTrackTables(files) {
  const tables = {};
  let counts = {};
  for (const [path, buf] of files) {
    const name = path.replace(/\\/g, '/'); // (a ZIP made on Windows can write folders its own way)
    const m = /(?:^|\/)([a-z_]+)\.csv$/i.exec(name);
    if (m) tables[m[1].toLowerCase()] = parseCsv(buf.toString('utf8'), { commaOnly: true, rejoin: true });
    else if (/(?:^|\/)manifest\.json$/i.test(name)) {
      try { counts = JSON.parse(buf.toString('utf8')).counts || {}; } catch { /* the tables are what is read */ }
    }
  }
  if (tables.games) {
    // GameTrack says how many rows it wrote: a table read short is told, never passed over
    const unread = Object.entries(counts).map(([k, n]) => [tableName(k), Number(n)])
      .filter(([k, n]) => tables[k] && Number.isSafeInteger(n) && n !== tables[k].length).map(([table, wrote]) => ({ table, wrote, read: tables[table].length }));
    Object.defineProperty(tables, 'unread', { value: unread });
  }
  if (!tables.games) throw new HttpError(400, 'No games.csv found - is this a GameTrack export?');
  return tables;
}

/** What a game on your GameTrack profile is remembered by (gametrackprofile.js). */
export const profileKey = (igdb, title) => (Number(igdb) > 0 ? String(Number(igdb)) : `t:${normalizeTitle(title)}`);

/** How a status GameTrack has reaches a game: where Vestigo has none, or because you finished it since. */
export function statusWriters(db) {
  const setStatus = db.prepare("UPDATE games SET status = ?, updated_at = ? WHERE id = ? AND status IN ('unset', 'wishlist') AND status <> ?");
  // A game you were playing here and have finished in GameTrack since moves on with it. Only when the
  // finish came while the game was in this library, with no finish date here (one means the status is
  // about a later go) and no play here after that day: else what you set in Vestigo stands
  const moveStatus = db.prepare("UPDATE games SET status = ?, updated_at = ? WHERE id = ? AND status IN ('playing', 'paused', 'backlog')");
  const finishedSince = (cur, on) => {
    if (!on || cur.beaten_on || cur.completed_on || cur.dropped_on || on < dayOf(cur.created_at)) return false;
    const last = lastPlayOf(db, cur.id, { counted: true });
    return !last || dayOf(last - 24 * HOUR) <= on;
  };
  return { setStatus, moveStatus, finishedSince };
}

export function importGameTrack(db, tables, { settings = null, now = Date.now() } = {}) {
  const res = {
    gametrack_games: tables.games.length, anchored_entries: 0, anchors: 0, statuses: 0, dates: 0, ratings: 0, covers: 0, notes: 0,
    wishlist_added: 0, imported_titles: 0, skipped_synced: 0, hidden: 0,
    // games owned and never played (or with no hours known), added without time
    unplayed_added: 0,
    // the games whose hours are added as history, for the preview to name (the part that adds time)
    hours_added: [], already_imported: 0,
    // games an account here counts fewer hours of than GameTrack: raised to GameTrack's, "Same play?" asks
    hours_raised: [],
    // rows of one title taken as one game, and titles that are two games
    joined_titles: [], separate_titles: [],
    // start and finish dates GameTrack stamped on many games at once: no dates of play
    dates_left_out: 0,
    // tables with fewer or more rows than GameTrack says it wrote, and what Vestigo has no place for
    unread: tables.unread || [],
    not_carried: { lists: 0, list_games: 0, challenges: tables.challenges?.length || 0, events: tables.tracked_events?.length || 0 },
    // games given the IGDB entry GameTrack has for them (see takeMatch)
    matches: 0,
    // achievements / trophies: new rows, rows the entry had already (by id or name), of those the
    // ones GameTrack added to (an unlock, a time, a missing detail), rows not stored (no entry
    // for the title, or one the platform has listed without them), entries they landed on
    achievements_imported: 0, achievements_matched: 0, achievements_updated: 0, achievements_unmatched: 0, achievement_entries: 0,
  };
  const by = (rows, key) => {
    const m = new Map();
    for (const r of rows || []) { const k = r[key]; if (!k) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
    return m;
  };
  const steamOf = by(tables.steam_games, 'game_uuid');
  const xboxOf = by(tables.xbox_games, 'game_uuid');
  // An older snapshot can omit the title ID. Fill it only when this game
  // and trophy set name exactly one title. Never guess between editions.
  const setTitles = new Map();
  const setKey = (p) => JSON.stringify([p.game_uuid, p.np_communication_id]);
  for (const p of tables.playstation_games || []) {
    if (!p.game_uuid || !p.np_communication_id || !p.title_id) continue;
    const key = setKey(p), id = String(p.title_id).toUpperCase();
    setTitles.set(key, !setTitles.has(key) || setTitles.get(key) === id ? id : null);
  }
  const psRows = (tables.playstation_games || []).map((p) => {
    const id = !p.title_id && setTitles.get(setKey(p));
    return id ? { ...p, title_id: id } : p;
  });
  const psOf = by(psRows, 'game_uuid');
  const ninOf = by(tables.nintendo_games, 'game_uuid');
  // the diary's play sessions: a day each game was played, and on which platform (GameTrack's source)
  const diaryOf = by((tables.diary || []).filter((d) => /^session$/i.test(d.kind || '') && Number(d.hours_played) > 0), 'game_uuid');
  const playsOf = by(tables.playthroughs, 'game_uuid');
  const { rows: achRows, dates } = achievementRows(tables);
  const unlockDates = (platform, id) => dates.get(platform).get(String(id)) || [];
  const hidden = new Set((tables.hidden_games || []).map((h) => normalizeTitle(h.name)));
  const wishLists = new Set((tables.lists || []).filter((l) => /wish/i.test(`${l.list_type} ${l.list_name}`)).map((l) => l.uuid));
  const wished = new Set((tables.game_lists || []).filter((g) => wishLists.has(g.list_uuid)).map((g) => g.game_uuid));
  res.not_carried.lists = (tables.lists || []).length - wishLists.size;
  res.not_carried.list_games = (tables.game_lists || []).filter((g) => !wishLists.has(g.list_uuid)).length;

  // dates GameTrack stamped on many games at once (its own first import) say nothing about play
  const stampCount = new Map();
  for (const g of tables.games) for (const k of ['start_date', 'finish_date', 'added_date']) {
    const v = g[k] && String(g[k]).slice(0, 16);
    if (v) stampCount.set(v, (stampCount.get(v) || 0) + 1);
  }
  const real = (v) => (v && (stampCount.get(String(v).slice(0, 16)) || 0) <= 5 ? t(v) : null);
  for (const g of tables.games) for (const k of ['start_date', 'finish_date']) if (t(g[k]) && !real(g[k])) res.dates_left_out++;
  // GameTrack's own start and finish dates: when you started it, and (by its status) beat, completed
  // or dropped it. Its stamped dates are no dates (real)
  // The diary keeps the dates a game itself no longer shows (started, finished, abandoned): they
  // fill in for a blank or stamped one, and say what a finish date was when the status doesn't
  const eventsOf = by((tables.diary || []).filter((d) => /^(started|finished|abandoned)$/i.test(d.kind || '')), 'game_uuid');
  const together = new Map();
  for (const list of eventsOf.values()) {
    for (const v of new Set(list.map((d) => String(d.date).slice(0, 16)))) together.set(v, (together.get(v) || 0) + 1);
  }
  const eventsIn = (g, kind) => (eventsOf.get(g.uuid) || []).filter((d) => d.kind.toLowerCase() === kind && together.get(String(d.date).slice(0, 16)) <= 5)
    .map((d) => real(d.date)).filter(Boolean).sort((a, b) => a - b);
  /** Every start of a game GameTrack knows, oldest first: a second go replaces the first one's date on the game itself. */
  const startsIn = (g) => [real(g.start_date), ...(playsOf.get(g.uuid) || []).map((p) => real(p.date_started)), ...eventsIn(g, 'started')].filter(Boolean).sort((a, b) => a - b);
  const datesOf = (game, g, status) => {
    // (marked "playing" again, a game played for years was not started that day)
    const started = eventsIn(g, 'started').find((at) => !game.played || at <= game.played + 24 * HOUR);
    let start = real(g.start_date) ?? started;
    // what a finish date was: by the status, else by how its playthrough ended, else by the diary
    const ended = (playsOf.get(g.uuid) || []).some((p) => String(p.state ?? '').trim() === STATE_DROPPED && real(p.date_finished));
    const col = STATUS_DATE[status] ?? (status ? null : ended || eventsIn(g, 'abandoned').length ? 'dropped_on' : eventsIn(g, 'finished').length ? 'beaten_on' : null);
    const finish = real(g.finish_date) ?? eventsIn(g, col === 'dropped_on' ? 'abandoned' : 'finished').at(-1);
    // (started after it was finished is a later go: the start before that finish, when GameTrack still has it)
    if (col && start && finish && dayIn(start) > dayIn(finish)) start = startsIn(g).filter((at) => dayIn(at) <= dayIn(finish)).at(-1);
    return { started_on: start ? dayIn(start) : null, ...(col && finish ? { [col]: dayIn(finish) } : {}) };
  };
  /**
   * The days GameTrack says a synced copy was played, for one with no unlock, session or first day of
   * its own to date its hours by: when you started it, and finished it. A date after the platform's
   * last play is when you said so, not play, and so is a start given together with the finish.
   */
  const evidenceOf = db.prepare("SELECT last_played_at, json_extract(hist, '$.first_played_at') first, COALESCE(json_array_length(hist, '$.anchors'), 0) anchors FROM entries WHERE id = ?");
  const playedDays = (game, entryId) => {
    const e = evidenceOf.get(entryId);
    if (e.first || e.anchors) return [];
    const last = e.last_played_at;
    const known = (at) => at && (!last || at <= last + 24 * HOUR);
    const finish = [...game.rows.map((g) => real(g.finish_date)), ...game.plays.map((p) => real(p.date_finished))].filter(known);
    const start = game.rows.flatMap(startsIn).filter((at) => known(at) && !finish.some((f) => dayIn(f) === dayIn(at))).sort((a, b) => a - b)[0];
    // (a finish alone says nothing about when play began: the platform's own last day is the better end)
    if (!start && last) return [];
    return [start, finish.filter((f) => !start || f > start).sort((a, b) => a - b).at(-1)].filter(Boolean).map((at) => (last ? Math.min(at, last) : at));
  };
  // ratings and notes the diary keeps, newest first
  const saidOf = by((tables.diary || []).filter((d) => Number(d.rating) > 0 || String(d.note || '').trim()).sort((a, b) => (t(b.date) || 0) - (t(a.date) || 0)), 'game_uuid');
  const ratingOf = (g) => [g.user_rating, ...(playsOf.get(g.uuid) || []).map((p) => p.rating), ...(saidOf.get(g.uuid) || []).map((d) => d.rating)].map(Number).find((x) => x > 0) || null;
  const notesOf = (g) => {
    const words = [];
    for (const x of [g.review, g.notes, ...(saidOf.get(g.uuid) || []).map((d) => d.note)].map((w) => String(w || '').trim())) if (x && !words.some((w) => w.includes(x))) words.push(x);
    return words.join('\n\n').slice(0, NOTES_MAX);
  };

  // what Vestigo already tracks
  const synced = ownCopies(db, tables, psRows);
  const ours = new Map(synced.map((e) => [e.id, e]));
  const mine = (e) => e.account_id == null || ours.has(e.id);
  const byExt = new Map(synced.map((e) => [`${e.platform}:${String(e.ext_id).toUpperCase()}`, e]));
  const ext = (platform, id) => (id ? byExt.get(`${platform}:${String(id).toUpperCase()}`) : undefined);
  const syncedByTitle = new Map();
  for (const e of synced) {
    const k = normalizeTitle(e.title);
    if (!syncedByTitle.has(k)) syncedByTitle.set(k, []);
    syncedByTitle.get(k).push(e);
  }
  const gameByTitle = new Map(db.prepare('SELECT id, norm_title FROM games').all().map((g) => [g.norm_title, g.id]));
  const getGame = db.prepare(`SELECT g.id, g.status, g.rating, g.cover_url, g.created_at, g.beaten_on, g.completed_on, g.dropped_on, (SELECT COALESCE(SUM(playtime_min), 0) FROM entries WHERE game_id = g.id AND excluded = 0) minutes,
      EXISTS (SELECT 1 FROM entries WHERE game_id = g.id AND account_id IS NOT NULL) held
    FROM games g WHERE g.id = ?`);
  const { setStatus, moveStatus, finishedSince } = statusWriters(db);
  // (your profile can only say finished: a game it made Beaten is Completed when the file says you did everything)
  const taken = JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'gametrack_state'").get()?.value || 'null')?.seen || {};
  const completeIt = db.prepare("UPDATE games SET status = 'completed', updated_at = ? WHERE id = ? AND status = 'beaten'");
  const setRating = db.prepare('UPDATE games SET rating = ?, updated_at = ? WHERE id = ? AND rating IS NULL');
  const setNotes = db.prepare("UPDATE games SET notes = ?, updated_at = ? WHERE id = ? AND COALESCE(notes, '') = ''");
  const setCover = db.prepare('UPDATE games SET cover_url = ? WHERE id = ? AND cover_url IS NULL');
  // GameTrack keeps each game's IGDB id. For a game this import brings it is the one you picked there
  // (a wish-listed "Fable" is the 2027 one, not the 2004 game its title alone finds); for a game an
  // account tracks it only fills in where IGDB found nothing by the title (GameTrack matched those
  // by title too). The details are fetched on the next IGDB pass; a match you set by hand stays.
  const metaOf = db.prepare(`SELECT m.igdb_id, m.matched_by, m.locked, EXISTS (SELECT 1 FROM entries WHERE game_id = ? AND account_id IS NOT NULL) held
    FROM (SELECT 1) LEFT JOIN game_meta m ON m.game_id = ?`);
  const setMeta = db.prepare(`INSERT INTO game_meta(game_id, igdb_id, matched_by, locked, fetched_at, tries) VALUES (?, ?, 'import', 0, 0, 0)
    ON CONFLICT(game_id) DO UPDATE SET igdb_id = excluded.igdb_id, matched_by = 'import', fetched_at = 0, tries = 0, name = NULL, slug = NULL, url = NULL, summary = NULL,
      release_date = NULL, rating = NULL, rating_count = NULL, ttb_main = NULL, ttb_extra = NULL, ttb_complete = NULL, cover_image = NULL`);
  const dropTags = db.prepare('DELETE FROM game_tags WHERE game_id = ?');
  const takeMatch = (gameId, igdbId) => {
    const want = Number(igdbId);
    if (!Number.isInteger(want) || want <= 0) return;
    const m = metaOf.get(gameId, gameId);
    if (m.locked || m.igdb_id === want) return;
    const open = m.held ? m.matched_by === 'none' && m.igdb_id == null : m.matched_by == null || m.igdb_id == null || m.matched_by === 'title';
    if (!open) return;
    setMeta.run(gameId, want);
    dropTags.run(gameId);
    res.matches++;
  };
  // the copies earlier imports of a GameTrack file made of a game, by the name its copies are filed under
  // (the copies' index starts with the platform, so a name alone would read every copy for each game: the names
  // are read once, and again after the import has added its own)
  const copyById = db.prepare('SELECT id, game_id, platform, playtime_min, baseline_min, excluded FROM entries WHERE id = ?');
  const importedIds = new Map();
  const readImported = () => {
    importedIds.clear();
    for (const e of db.prepare("SELECT id, ext_id FROM entries WHERE account_id IS NULL AND ext_id GLOB 'import:*' ORDER BY id").iterate()) {
      if (!importedIds.has(e.ext_id)) importedIds.set(e.ext_id, []);
      importedIds.get(e.ext_id).push(e.id);
    }
  };
  readImported();
  const copiesNamed = (account, norm) => (importedIds.get(`import:${account.toLowerCase()}:${norm}`) ?? []).map((id) => copyById.get(id));
  const copiesOf = (game) => copiesNamed(game.account, game.norm);
  const copyOn = (copies, platform) => copies.find((e) => e.platform === platform) ?? copies.find((e) => familyOf(e.platform) === familyOf(platform));
  const setPlatform = db.prepare('UPDATE entries SET platform = ? WHERE id = ?');
  const entriesOf = db.prepare('SELECT id, platform, account_id, playtime_min, excluded FROM entries WHERE game_id = ?');
  const startsOf = db.prepare("SELECT COALESCE(started_at, window_start, window_end) t FROM sessions WHERE entry_id = ? AND kind = 'play'");
  // the PlayStation entry whose stored trophies carry a trophy set's id (a synced one first)
  const npEntry = new Map();
  if (achRows.get('psn').size) {
    for (const r of db.prepare(`SELECT DISTINCT e.id, e.account_id IS NULL local, substr(a.ach_id, 1, instr(a.ach_id, ':') - 1) np FROM achievements a JOIN entries e ON e.id = a.entry_id
      WHERE e.platform = 'psn' AND instr(a.ach_id, ':') > 1 ORDER BY local, e.id`).all()) if ((r.local || ours.has(r.id)) && !npEntry.has(r.np)) npEntry.set(r.np, r.id);
  }

  // ---- the games: one per title, except that two releases of a title years apart are two games
  const titles = new Map();
  for (const g of tables.games) {
    const title = String(g.title || '').trim();
    if (!title) continue;
    const norm = normalizeTitle(title);
    if (hidden.has(norm)) { res.hidden++; continue; }
    if (!titles.has(norm)) titles.set(norm, []);
    const same = titles.get(norm);
    const year = releaseYear(g);
    // (with title merging off, every row stays a game of its own)
    let game = settings?.auto_merge_titles !== false && same.find((x) => year == null || x.year == null || Math.abs(x.year - year) <= 1);
    if (!game) same.push(game = { title, norm, year, rows: [], account: ACCOUNT, second: false });
    game.year ??= year;
    game.rows.push(g);
  }
  const games = [];
  for (const same of titles.values()) {
    for (const game of same) {
      const rowsOf = (m) => game.rows.flatMap((g) => m.get(g.uuid) || []);
      const once = (rows, key) => [...new Map(rows.map((r) => [r[key] || r, r])).values()];
      const steamRows = rowsOf(steamOf), ps = rowsOf(psOf);
      Object.assign(game, {
        steamRows, steam: once(steamRows, 'appid'), xbox: rowsOf(xboxOf), ps, psSets: once(ps, 'np_communication_id'),
        nin: rowsOf(ninOf), plays: rowsOf(playsOf), diary: rowsOf(diaryOf),
      });
      game.hours = Math.max(...game.rows.map((g) => Number(g.hours_played) || 0));
      // the row played most speaks first where two disagree (a status, a rating)
      game.rows.sort((a, b) => (Number(b.hours_played) || 0) - (Number(a.hours_played) || 0));
      if (game.rows.length > 1) res.joined_titles.push([...new Set(game.rows.map((g) => String(g.title).trim()))].join(' + '));
      games.push(game);
    }
    if (same.length > 1) {
      // the first is filed under the title alone, as every import has done; the others also by their
      // IGDB id, and keep that name in the next export, whichever was played most by then
      res.separate_titles.push(same[0].title);
      const number = (game) => Number(game.rows[0].igdb_id) || game.year || same.indexOf(game) + 1;
      // (two that share the number too, kept apart because titles are not merged: numbered again)
      const named = (game) => {
        const alike = same.filter((x) => number(x) === number(game)).indexOf(game);
        return `${ACCOUNT} ${number(game)}${alike ? ` ${alike + 1}` : ''}`;
      };
      const free = same.filter((x) => !copiesNamed(named(x), x.norm).length);
      const first = (free.length ? free : same).reduce((a, x) => (x.hours > a.hours ? x : a));
      for (const x of same) if (x !== first) { x.second = true; x.account = named(x); }
      games.push(...games.splice(-same.length).sort((a, b) => a.second - b.second));
    }
  }
  // (a synced copy a game of the file names by its id is that game's, not its namesake's)
  const claimed = new Map();
  for (const game of games) {
    game.xboxIds = [...new Set(game.xbox.flatMap((x) => [x.title_id, x.modern_title_id]).filter(Boolean))];
    for (const e of [...game.steam.map((s) => ext('steam', s.appid)), ...game.xboxIds.map((id) => ext('xbox', id)), ...game.ps.map((p) => ext('psn', p.title_id)), ...game.nin.map((n) => ext('nintendo', n.title_id))]) {
      if (e && !claimed.has(e.id)) claimed.set(e.id, game);
    }
  }
  const namesakes = (game) => (syncedByTitle.get(game.norm) || []).filter((e) => (claimed.get(e.id) ?? game) === game);

  /** The copies of a game GameTrack knows, one per platform, each with its own minutes. */
  const copiesIn = (game) => {
    const { steamRows: steam, xbox, ps, nin, plays, diary } = game;
    const copies = new Map();
    const add = (platform, minutes, more = {}) => {
      const had = [...copies.values()].find((c) => familyOf(c.platform) === familyOf(platform));
      if (had) { had.minutes = Math.max(had.minutes, minutes); had.ids = [...new Set([...(had.ids || []), ...(more.ids || [])])]; }
      else copies.set(platform, { platform, minutes, ...more });
    };
    const times = (rows, key) => rows.map((r) => t(r[key])).filter(Boolean);
    const least = (list) => (list.length ? Math.min(...list) : null);
    const most = (list) => (list.length ? Math.max(...list) : null);
    // the platform's own ids of the titles a copy is made of: an account linked later finds its copy by them
    const idsIn = (list, ...keys) => [...new Set(list.flatMap((r) => keys.map((k) => String(r[k] || '').toUpperCase())).filter(Boolean))].sort();
    // what each platform told GameTrack: minutes, first and last played
    if (nin.length) add('switch', totalByTitle(nin, 'title_id', 'total_played_minutes'), { listed: true, ids: idsIn(nin, 'title_id'), first: least(times(nin, 'first_played_at')), last: most(times(nin, 'last_played')) });
    if (ps.length) {
      add('psn', totalByTitle(ps, 'title_id', 'play_duration', 60), { listed: true, ids: idsIn(ps, 'title_id'), first: least(times(ps, 'first_played')), last: most(times(ps, 'last_played')),
        playCount: totalByTitle(ps, 'title_id', 'play_count') || undefined });
    }
    if (steam.length) add('steam', totalByTitle(steam, 'appid', 'playtime_forever'), { listed: true, ids: idsIn(steam, 'appid'), first: null, last: most(times(steam, 'last_played')) });
    if (xbox.length) add('xbox', 0, { listed: true, ids: idsIn(xbox, 'title_id', 'modern_title_id'), first: null, last: most(times(xbox, 'last_time_played')) });
    // the game's own hours repeat one of those, or are hours only GameTrack has: Xbox's (it lists no
    // minutes of its own), else what you typed for the platform you own it on
    const typed = new Map();
    for (const g of game.rows) {
      const known = [...(ninOf.get(g.uuid) || []).map((n) => Number(n.total_played_minutes)), ...(psOf.get(g.uuid) || []).map((p) => Number(p.play_duration) * 60),
        ...(steamOf.get(g.uuid) || []).map((s) => Number(s.playtime_forever)), ...[...copies.values()].map((c) => c.minutes)];
      known.push([...copies.values()].reduce((a, c) => a + c.minutes, 0));
      const own = playsOf.get(g.uuid) || [];
      const minutes = Math.round(Math.max(Number(g.hours_played) || 0, own.reduce((a, p) => a + (Number(p.play_hours) || 0), 0)) * 60);
      if (!(minutes > 0) || known.some((k) => k > 0 && Math.abs(k - minutes) <= ROUNDING)) continue;
      const platform = (xboxOf.get(g.uuid) || []).length ? 'xbox' : ownedPlatform(g.owned_platform) ?? own.map((p) => ownedPlatform(p.platform)).find(Boolean)
        ?? [...copies.keys()][0] ?? 'import';
      if (!typed.has(platform)) typed.set(platform, []);
      // (two rows of one game with the same hours are one play)
      if (!typed.get(platform).some((m) => Math.abs(m - minutes) <= ROUNDING)) typed.get(platform).push(minutes);
    }
    for (const [platform, list] of typed) add(platform, list.reduce((a, m) => a + m, 0));
    if (!copies.size) add(game.rows.map((g) => ownedPlatform(g.owned_platform)).find(Boolean) ?? 'import', 0);
    const list = [...copies.values()];

    const starts = [...game.rows.map((g) => real(g.start_date)), ...plays.map((p) => real(p.date_started))].filter(Boolean);
    const ends = [...game.rows.map((g) => real(g.finish_date)), ...plays.map((p) => real(p.date_finished)), ...times(xbox, 'last_time_played')].filter(Boolean);
    for (const c of list) {
      const source = SYNCED_FAMILY[c.platform]?.length === 1 ? SYNCED_FAMILY[c.platform][0] : c.platform;
      const mine = diary.filter((d) => { const s = String(d.source || '').toLowerCase(); return list.length === 1 || s === source || (source === 'psn' && s === 'playstation'); });
      c.sessions = diarySessions(mine, now);
      if (!c.minutes) c.minutes = c.sessions.reduce((a, s) => a + s.minutes, 0);
      // the game's dates are this copy's when it is the only one played
      if (list.length === 1 || (c.minutes > 0 && list.every((x) => x === c || !x.minutes))) {
        c.first ??= least(starts);
        c.last ??= most(ends);
      }
      c.last ??= c.sessions[0]?.ended_at ?? null;
      if (c.first && c.last && c.last < c.first) c.first = null;
    }
    return list;
  };

  const achWork = []; // [{ entryId | null, platform, game, items }]: the entry, else the copy imported below
  const anchoredIds = new Set();
  const rows = [];
  const pendingIds = []; // the platform ids of imported copies, kept with them once they exist
  const pendingAnchors = []; // for imported entries, applied after they exist

  /** GameTrack has more hours of a game than the accounts and copies here count: raised, and asked about, as any import does. */
  const raise = (game, copy, held, gameIds) => {
    const families = new Set([...(SYNCED_FAMILY[copy.platform] || []), copy.platform].map(familyOf));
    const counted = [...gameIds].flatMap((id) => entriesOf.all(id)).filter((e) => !e.excluded && mine(e) && (families.has(familyOf(e.platform)) || e.platform === 'manual' || NO_PLATFORM.has(e.platform)))
      .reduce((a, e) => a + e.playtime_min, 0);
    // (an account that reports no time at all has no figure of its own: any time GameTrack has is new)
    if (counted && !beyondRounding(copy.minutes, counted)) return;
    const e = held.map((x) => db.prepare('SELECT id, excluded, playtime_min, hist FROM entries WHERE id = ?').get(x.id)).reduce((a, x) => (x.playtime_min > a.playtime_min ? x : a));
    const h = JSON.parse(e.hist || '{}');
    // (a total you corrected, and a "Same play?" open or answered, stand)
    if (e.excluded || h.same_play || h.library_adjustment) return;
    const more = copy.minutes - counted;
    if (e.playtime_min) {
      if (!markSamePlay(db, e.id, { importedMin: e.playtime_min + more, platformMin: e.playtime_min, from: copy.platform, at: now })) return;
    } else {
      // nothing to ask: the account's next reads count from GameTrack's total, as after "keep the most"
      h.same_play = { imported_min: more, platform_min: 0, from: copy.platform, at: now, answered: 'most', answered_at: now };
      db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify(h), e.id);
    }
    db.prepare('UPDATE entries SET playtime_min = playtime_min + ?, baseline_min = baseline_min + ? WHERE id = ?').run(more, more, e.id);
    anchoredIds.add(e.id);
    res.hours_raised.push({ title: game.title, platform: copy.platform, minutes: more });
  };

  const out = tx(db, () => {
    for (const game of games) {
      const { title, norm, steam, xbox, ps, nin, xboxIds, diary } = game;
      const diaryTimes = (source) => diary.filter((d) => !source || (d.source || '').toLowerCase() === source).map((d) => t(d.date)).filter(Boolean);

      // A newly imported copy combines the platform's titles. A linked copy
      // has an ID of its own and must not inherit dates from another edition.
      const steamTimes = steam.flatMap((s) => unlockDates('steam', s.appid));
      const xboxTimes = xboxIds.flatMap((id) => unlockDates('xbox', id));
      const psTimes = game.psSets.flatMap((p) => unlockDates('psn', p.np_communication_id));
      const timesOf = { steam: steamTimes, xbox: xboxTimes, psn: psTimes };
      const titled = (platform) => namesakes(game).find((x) => x.platform === platform);
      const byEntry = new Map();
      const match = (entry, times) => {
        if (!entry) return;
        if (!byEntry.has(entry.id)) byEntry.set(entry.id, [entry, new Set()]);
        const found = byEntry.get(entry.id)[1];
        for (const at of times) found.add(at);
      };
      for (const s of steam) {
        const e = ext('steam', s.appid);
        match(e, unlockDates('steam', s.appid));
        const items = achRows.get('steam').get(s.appid);
        if (items) achWork.push({ entryId: e?.id ?? null, platform: 'steam', game, items });
      }
      for (const x of xbox) {
        const ids = [...new Set([x.title_id, x.modern_title_id].filter(Boolean))];
        const fallback = ids.map((id) => ext('xbox', id)).find(Boolean);
        for (const id of ids) {
          const e = ext('xbox', id) || fallback;
          match(e, unlockDates('xbox', id));
          const items = achRows.get('xbox').get(id);
          if (items) achWork.push({ entryId: e?.id ?? null, platform: 'xbox', game, items });
        }
      }
      for (const p of ps) match(ext('psn', p.title_id) || titled('psn'), []);
      for (const p of game.psSets) {
        const np = p.np_communication_id;
        const id = npEntry.get(np) ?? (ext('psn', p.title_id) || titled('psn'))?.id;
        match(ours.get(id), unlockDates('psn', np));
        const items = achRows.get('psn').get(np);
        if (items) achWork.push({ entryId: id ?? null, platform: 'psn', game, items });
      }
      for (const n of nin) match(ext('nintendo', n.title_id) || titled('nintendo'), []);
      // A diary row names only its platform. With multiple copies on that
      // platform, it cannot say which title to date.
      const matched = [...byEntry.values()].map(([e, times]) => [e, [...times]]);
      const perPlatform = new Map();
      for (const [e] of matched) perPlatform.set(e.platform, (perPlatform.get(e.platform) || 0) + 1);
      for (const pair of matched) {
        if (perPlatform.get(pair[0].platform) > 1) continue;
        pair[1] = [...pair[1], ...diaryTimes(matched.length === 1 ? null : pair[0].platform)];
      }
      const timed = matched.filter(([e]) => e.playtime_min > 0);
      for (const [e, unlocks] of matched) {
        // (your dates are of the copy you played: with time on two, there is no telling which)
        const times = unlocks.length || timed.length !== 1 || timed[0][0] !== e ? unlocks : playedDays(game, e.id);
        if (!times.length) continue;
        mergeEvidence(db, e.id, { anchors: times });
        anchoredIds.add(e.id);
        res.anchors += times.length;
      }

      // where this game is in the library already
      game.gameIds = new Set(matched.map(([e]) => e.game_id));
      const before = copiesOf(game);
      for (const e of before) game.gameIds.add(e.game_id);
      if (!game.gameIds.size && !game.second && gameByTitle.has(norm)) game.gameIds.add(gameByTitle.get(norm));

      const says = game.rows.map(statusOf);
      const stated = says.find((s) => s.status) ?? says[0];
      // (a wish list can still hold a game a platform lists as yours: that is no wish)
      const listed = steam.length || xbox.length || ps.length || nin.length;
      game.status = stated.status || (!listed && game.rows.some((g) => wished.has(g.uuid)) ? 'wishlist' : null);
      game.current = stated.current;
      game.cover = game.rows.map((g) => g.poster_url).find((u) => /^https?:\/\//.test(u || '')) || null;

      const copies = copiesIn(game);
      const total = copies.reduce((a, c) => a + c.minutes, 0);
      // the first play known for certain
      const playTimes = [...steamTimes, ...xboxTimes, ...psTimes, ...copies.flatMap((c) => c.sessions.map((s) => s.started_at)),
        ...[...nin, ...ps].map((x) => t(x.first_played_at ?? x.first_played)), ...xbox.map((x) => t(x.last_time_played))].filter(Boolean);
      game.played = playTimes.length ? playTimes.reduce((a, x) => Math.min(a, x)) : null;
      const wish = !total && game.status === 'wishlist';
      // an earlier import filed hours under the platform you own the game on, also when another
      // platform had them: that copy is moved to the platform it is, never added a second time
      for (const old of before) {
        const same = copies.find((c) => familyOf(c.platform) === familyOf(old.platform));
        if (same && same.minutes >= old.playtime_min - ROUNDING) continue;
        const lacking = copies.filter((c) => !copyOn(before, c.platform));
        const moved = lacking.find((c) => Math.abs(c.minutes - old.playtime_min) <= ROUNDING) ?? lacking.find((c) => c.minutes > old.playtime_min);
        if (moved) {
          setPlatform.run(moved.platform, old.id);
          old.platform = moved.platform;
        } else if (!same && lacking.length === 1) lacking[0].platform = old.platform;
      }

      const here = [...game.gameIds].flatMap((id) => entriesOf.all(id)).filter(mine);
      let counted = false; let added = false; let known = false;
      for (const c of copies) {
        const families = SYNCED_FAMILY[c.platform] || [];
        const old = copyOn(before, c.platform);
        const held = [...matched.map(([e]) => e), ...namesakes(game)].filter((e) => families.includes(e.platform));
        if (held.length) {
          // a synced account here already counts this copy's time (by its id, else by its title);
          // a Steam game the linked account does not have is another account's or since removed
          if (c.minutes > 0) { counted = true; raise(game, c, held, game.gameIds); }
          continue;
        }
        // a copy without time: one a platform lists, unless that family is here; else only for a game not here at all
        if (!c.minutes && !old && (c.listed ? here.some((e) => familyOf(e.platform) === familyOf(c.platform)) : here.length)) continue;
        // sessions here already stay as they are; the rest fill the hours the total has room for
        const starts = new Set(old ? startsOf.all(old.id).map((s) => s.t) : []);
        let room = Math.max(c.minutes, old?.playtime_min || 0) - (old ? old.playtime_min - old.baseline_min : 0);
        const sessions = [];
        for (const s of c.sessions) {
          const minutes = Math.min(s.minutes, room);
          if (minutes <= 0 || starts.has(s.started_at)) continue;
          sessions.push({ ...s, minutes });
          room -= minutes;
        }
        rows.push({
          title, platform: c.platform, account: game.account, playtime_minutes: c.minutes, last_played: c.last || undefined, first_played: c.first || undefined,
          play_count: c.playCount, sessions, cover_url: game.cover || undefined,
          ...(game.second ? { vestigo_group: games.indexOf(game) + 1, merge_locked: true } : {}),
        });
        if (c.ids?.length) pendingIds.push({ platform: c.platform, game, ids: c.ids });
        const times = [...(timesOf[c.platform] || []), ...(copies.length === 1 ? Object.entries(timesOf).filter(([p]) => p !== c.platform).flatMap(([, v]) => v) : []),
          ...c.sessions.map((s) => s.started_at)];
        if (times.length && c.minutes) pendingAnchors.push({ platform: c.platform, game, times });
        if (c.minutes > (old?.playtime_min || 0)) {
          // (an earlier import of this file brought the rest in already: nothing is added again)
          res.hours_added.push({ title, platform: c.platform, minutes: c.minutes - (old?.playtime_min || 0) });
          added = true;
        } else if (c.minutes) known = true;
      }
      if (counted) res.skipped_synced++;
      if (added) res.imported_titles++;
      else if (known) res.already_imported++;
      if (!here.length && !total && copies.length) res[wish ? 'wishlist_added' : 'unplayed_added']++;
    }

    flushRollups(db);
    reinferMany(db, anchoredIds, { settings });
    res.anchored_entries = anchoredIds.size;
    res.import = rows.length ? importRows(db, rows, { settings, now }) : null;
    readImported();
    const keepIds = db.prepare("UPDATE entries SET hist = json_set(COALESCE(hist, '{}'), '$.titles', json(?)) WHERE id = ?");
    for (const p of pendingIds) {
      const e = copyOn(copiesOf(p.game), p.platform);
      if (e) keepIds.run(JSON.stringify(p.ids), e.id);
    }
    // unlock times of the imported titles, then re-date them
    const imported = new Set();
    for (const p of pendingAnchors) {
      const e = copyOn(copiesOf(p.game), p.platform);
      if (e) { mergeEvidence(db, e.id, { anchors: p.times }); imported.add(e.id); res.anchors += p.times.length; }
    }
    if (imported.size) reinferMany(db, imported, { settings });
    // achievements, now that the imported titles have entries
    for (const w of achWork) if (!w.entryId) w.entryId = copyOn(copiesOf(w.game), w.platform)?.id ?? null;
    mergeAchievements(db, achWork, res, now);

    // game details, only where Vestigo has none
    for (const game of games) {
      for (const e of copiesOf(game)) game.gameIds.add(e.game_id);
      const lastPlayed = Math.max(0, ...game.rows.map((g) => real(g.finish_date) || 0), ...game.xbox.map((x) => t(x.last_time_played) || 0));
      for (const id of game.gameIds) {
        const cur = getGame.get(id);
        if (!cur) continue;
        // (GameTrack can keep "Wanted" on games bought and played since: a game with time here, or one an
        // account of yours already holds - owned on Steam, played on Xbox - is no wish)
        // ("Now playing" in an older export's text can be years old: taken only with play in the last 60 days)
        const st = game.current ? game.status : importedStatus(db, id, game.status, { now, lastPlayed: lastPlayed || null });
        if (st && !(st === 'wishlist' && (cur.minutes > 0 || cur.held)) && setStatus.run(st, now, id, st).changes) res.statuses++;
        else if (game.current && STATUS_DATE[st] && game.rows.some((g) => finishedSince(cur, datesOf(game, g, st)[STATUS_DATE[st]])) && moveStatus.run(st, now, id).changes) res.statuses++;
        else if (game.current && st === 'completed' && game.rows.some((g) => taken[profileKey(g.igdb_id, g.title)]?.s) && completeIt.run(now, id).changes) res.statuses++;
        for (const g of game.rows) {
          const rating = ratingOf(g);
          if (rating && setRating.run(Math.min(10, rating), now, id).changes) res.ratings++;
          res.dates += fillDates(db, id, datesOf(game, g, game.status), { now });
          const words = notesOf(g);
          if (words && setNotes.run(words, now, id).changes) res.notes++;
        }
        if (game.cover && setCover.run(game.cover, id).changes) res.covers++;
        takeMatch(id, (game.rows.find((g) => releaseYear(g) && Number(g.igdb_id) > 0) ?? game.rows[0]).igdb_id);
      }
    }
    flushRollups(db);
    return res;
  });
  // achievement-rich games can teach the player's style; re-dates history if it moved
  relearnStyle(db, { settings });
  return out;
}
