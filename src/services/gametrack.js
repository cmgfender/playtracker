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
//  - the diary's play sessions are dated evidence too, for the platform they came from
//  - status, rating and cover fill in only where Vestigo has none; wish-listed games are added
//  - the achievements / trophies themselves join the platforms' lists (see gameTrackAchievements)
import { fillDates, dayOf, STATUS_DATE } from './statusdates.js';
import { importedStatus } from './status.js';
import { tx } from '../db.js';
import { normalizeTitle } from './titles.js';
import { findOrCreateGame } from './library.js';
import { parseCsv, importRows } from './importer.js';
import { mergeEvidence, reinferMany, relearnStyle } from './inference.js';
import { flushRollups } from './rollup.js';
import { importAchievements, nameKey, ACH_VERSION } from './achievements.js';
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
// owned_platform -> platform family used for imported entries
const PLATFORM = [
  [/switch|nintendo/i, 'switch'],
  [/ps[345]|playstation|vita|psp/i, 'psn'],
  [/xbox|xone|x360|series x|xsx|xss/i, 'xbox'],
  [/^pc$|windows|steam deck|mac|linux/i, 'pc'],
];
const SYNCED_FAMILY = { pc: ['steam', 'xbox'], xbox: ['xbox'], psn: ['psn'], steam: ['steam'], switch: ['nintendo'] };

const t = (v) => {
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

/** GameTrack's achievement rows per platform: Map(platform -> Map(appid | title id | npCommunicationId -> items)). */
function achievementRows(tables) {
  const out = new Map();
  for (const [platform, spec] of Object.entries(ACH_ROWS)) {
    const m = new Map();
    for (const r of tables[spec.table] || []) {
      const k = cell(r, ...spec.key);
      if (!k) continue;
      const it = spec.item(r, k);
      if (!it.id && !it.fallback_id) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(it);
    }
    out.set(platform, m);
  }
  return out;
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

// the tables an import reads; any other file in the export is never unpacked
export const GAMETRACK_TABLES = new Set(['games', 'diary', 'game_lists', 'game_trophies', 'hidden_games', 'lists', 'nintendo_games', 'playstation_games',
  'playthroughs', 'steam_achievements', 'steam_games', 'xbox_achievements', 'xbox_games']);
const tableOf = (name) => { const m = /(?:^|\/)([a-z_]+)\.csv$/i.exec(name); return m && GAMETRACK_TABLES.has(m[1].toLowerCase()) ? m[1].toLowerCase() : null; };
/** The files of an export to unpack (readZip's `only`). */
export const gameTrackFile = (name) => tableOf(name) != null;

/** Find GameTrack's CSV tables in an unzipped export (any folder depth). */
export function gameTrackTables(files) {
  const tables = {};
  for (const [name, buf] of files) {
    const t = tableOf(name);
    // (at most 50,000 games, and 250,000 rows of any other table: achievements of a big library fit)
    if (t) tables[t] = parseCsv(buf.toString('utf8'), { commaOnly: true, ...(t === 'games' ? { what: 'games' } : { maxRows: 250_000, what: `rows in ${t}.csv` }) });
  }
  if (!tables.games) throw new HttpError(400, 'No games.csv found - is this a GameTrack export?');
  return tables;
}

export function importGameTrack(db, tables, { settings = null, now = Date.now() } = {}) {
  const res = {
    gametrack_games: tables.games.length, anchored_entries: 0, anchors: 0, statuses: 0, dates: 0, ratings: 0, covers: 0,
    wishlist_added: 0, imported_titles: 0, skipped_synced: 0, skipped_no_playtime: 0, hidden: 0,
    // the games whose hours are added as history, for the preview to name (the part that adds time)
    hours_added: [], already_imported: 0,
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
  const psOf = by(tables.playstation_games, 'game_uuid');
  const ninOf = by(tables.nintendo_games, 'game_uuid');
  // the diary's play sessions: a day each game was played, and on which platform (GameTrack's source)
  const diaryOf = by((tables.diary || []).filter((d) => /^session$/i.test(d.kind || '') && Number(d.hours_played) > 0), 'game_uuid');
  const playsOf = by(tables.playthroughs, 'game_uuid');
  const steamAch = by((tables.steam_achievements || []).filter((a) => a.unlock_time), 'steam_game_appid');
  const xboxAch = by((tables.xbox_achievements || []).filter((a) => a.time_unlocked && /achieved/i.test(a.progress_state || 'Achieved')), 'xbox_game_title_id');
  const trophies = by((tables.game_trophies || []).filter((a) => a.earn_date && a.earned !== 'false'), 'playstation_game_npid');
  const achRows = achievementRows(tables);
  const hidden = new Set((tables.hidden_games || []).map((h) => normalizeTitle(h.name)));
  const wishLists = new Set((tables.lists || []).filter((l) => /wish/i.test(`${l.list_type} ${l.list_name}`)).map((l) => l.uuid));
  const wished = new Set((tables.game_lists || []).filter((g) => wishLists.has(g.list_uuid)).map((g) => g.game_uuid));

  // dates GameTrack stamped on many games at once (its own first import) say nothing about play
  const stampCount = new Map();
  for (const g of tables.games) for (const k of ['start_date', 'finish_date', 'added_date']) {
    const v = g[k] && String(g[k]).slice(0, 16);
    if (v) stampCount.set(v, (stampCount.get(v) || 0) + 1);
  }
  const real = (v) => (v && (stampCount.get(String(v).slice(0, 16)) || 0) <= 5 ? t(v) : null);
  // GameTrack's own start and finish dates: when you started it, and (by its status) beat, completed
  // or dropped it. Its stamped dates are no dates (real)
  const datesOf = (g, status) => {
    const start = real(g.start_date); const finish = real(g.finish_date);
    const col = STATUS_DATE[status];
    return { started_on: start ? dayOf(start) : null, ...(col && finish ? { [col]: dayOf(finish) } : {}) };
  };

  // what Vestigo already tracks
  const synced = db.prepare('SELECT e.id, e.platform, e.ext_id, e.title, e.game_id FROM entries e WHERE e.account_id IS NOT NULL').all();
  const byExt = new Map(synced.map((e) => [`${e.platform}:${String(e.ext_id).toUpperCase()}`, e]));
  const ext = (platform, id) => (id ? byExt.get(`${platform}:${String(id).toUpperCase()}`) : undefined);
  const syncedByTitle = new Map();
  for (const e of synced) {
    const k = normalizeTitle(e.title);
    if (!syncedByTitle.has(k)) syncedByTitle.set(k, []);
    syncedByTitle.get(k).push(e);
  }
  const gameByTitle = new Map(db.prepare('SELECT id, norm_title FROM games').all().map((g) => [g.norm_title, g.id]));
  const getGame = db.prepare(`SELECT g.id, g.status, g.rating, g.cover_url, (SELECT COALESCE(SUM(playtime_min), 0) FROM entries WHERE game_id = g.id AND excluded = 0) minutes,
      EXISTS (SELECT 1 FROM entries WHERE game_id = g.id AND account_id IS NOT NULL) held
    FROM games g WHERE g.id = ?`);
  const setStatus = db.prepare("UPDATE games SET status = ?, updated_at = ? WHERE id = ? AND status = 'unset'");
  const setRating = db.prepare('UPDATE games SET rating = ?, updated_at = ? WHERE id = ? AND rating IS NULL');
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
  // a wish-listed game gets a 0-minute entry, so the library lists it and keeps it like any game
  const addWish = db.prepare(`INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_synced_at)
    SELECT NULL, ?, ?, ?, ?, 0, ?, ? WHERE NOT EXISTS (SELECT 1 FROM entries WHERE game_id = ?)`);
  const localEntry = db.prepare('SELECT game_id FROM entries WHERE account_id IS NULL AND platform = ? AND ext_id = ?');
  const importedBefore = db.prepare('SELECT playtime_min FROM entries WHERE account_id IS NULL AND platform = ? AND ext_id = ?');
  // the PlayStation entry whose stored trophies carry a trophy set's id (a synced one first)
  const npEntry = new Map();
  if (achRows.get('psn').size) {
    for (const r of db.prepare(`SELECT DISTINCT e.id, e.account_id IS NULL local, substr(a.ach_id, 1, instr(a.ach_id, ':') - 1) np FROM achievements a JOIN entries e ON e.id = a.entry_id
      WHERE e.platform = 'psn' AND instr(a.ach_id, ':') > 1 ORDER BY local, e.id`).all()) if (!npEntry.has(r.np)) npEntry.set(r.np, r.id);
  }
  const achWork = []; // [{ entryId | null, platform, norm, items }]: the entry, else the title imported below

  const anchoredIds = new Set();
  const rows = [];
  const pendingAnchors = []; // for imported entries, applied after they exist

  const out = tx(db, () => {
    for (const g of tables.games) {
      const title = String(g.title || '').trim();
      if (!title) continue;
      const norm = normalizeTitle(title);
      if (hidden.has(norm)) { res.hidden++; continue; }
      const steam = steamOf.get(g.uuid) || [];
      const xbox = xboxOf.get(g.uuid) || [];
      const ps = psOf.get(g.uuid) || [];
      const nin = (ninOf.get(g.uuid) || []).filter((n) => n.title_id || Number(n.total_played_minutes) > 0);
      const plays = playsOf.get(g.uuid) || [];
      const diary = diaryOf.get(g.uuid) || [];
      const diaryTimes = (source) => diary.filter((d) => !source || (d.source || '').toLowerCase() === source).map((d) => t(d.date)).filter(Boolean);

      // unlock times per platform
      const steamTimes = steam.flatMap((s) => (steamAch.get(s.appid) || []).map((a) => t(a.unlock_time))).filter(Boolean);
      const xboxIds = [...new Set(xbox.flatMap((x) => [x.title_id, x.modern_title_id]).filter(Boolean))];
      const xboxTimes = xboxIds.flatMap((id) => (xboxAch.get(id) || []).map((a) => t(a.time_unlocked))).filter(Boolean);
      const psTimes = ps.flatMap((p) => (trophies.get(p.np_communication_id) || []).map((a) => t(a.earn_date))).filter(Boolean);

      // the synced entries this game corresponds to
      const matched = [];
      for (const s of steam) { const e = ext('steam', s.appid); if (e) matched.push([e, steamTimes]); }
      for (const id of xboxIds) { const e = ext('xbox', id); if (e && !matched.some(([m]) => m.id === e.id)) matched.push([e, xboxTimes]); }
      for (const p of ps) {
        const e = ext('psn', p.title_id) || (syncedByTitle.get(norm) || []).find((x) => x.platform === 'psn');
        if (e && !matched.some(([m]) => m.id === e.id)) matched.push([e, psTimes]);
      }
      for (const n of nin) {
        const e = ext('nintendo', n.title_id) || (syncedByTitle.get(norm) || []).find((x) => x.platform === 'nintendo');
        if (e && !matched.some(([m]) => m.id === e.id)) matched.push([e, []]);
      }
      // the diary's sessions date the entry of the platform they came from (all of them, with one)
      for (const pair of matched) pair[1] = [...pair[1], ...diaryTimes(matched.length === 1 ? null : pair[0].platform)];
      // achievements: Steam by appid, Xbox by title id, PlayStation by trophy set (else as above);
      // else the entry the import makes for a title no account here tracks
      for (const s of steam) {
        const items = achRows.get('steam').get(s.appid);
        if (items) achWork.push({ entryId: ext('steam', s.appid)?.id ?? null, platform: 'steam', norm, items });
      }
      for (const x of xbox) {
        const ids = [...new Set([x.title_id, x.modern_title_id].filter(Boolean))];
        const items = ids.flatMap((id) => achRows.get('xbox').get(id) || []);
        if (items.length) achWork.push({ entryId: ids.map((id) => ext('xbox', id)).find(Boolean)?.id ?? null, platform: 'xbox', norm, items });
      }
      for (const p of ps) {
        const items = achRows.get('psn').get(p.np_communication_id);
        if (!items) continue;
        const e = npEntry.get(p.np_communication_id) ?? (ext('psn', p.title_id) || (syncedByTitle.get(norm) || []).find((x) => x.platform === 'psn'))?.id;
        achWork.push({ entryId: e ?? null, platform: 'psn', norm, items });
      }
      for (const [e, times] of matched) {
        if (!times.length) continue;
        mergeEvidence(db, e.id, { anchors: times });
        anchoredIds.add(e.id);
        res.anchors += times.length;
      }

      // game details, only where Vestigo has none
      const gameIds = new Set(matched.map(([e]) => e.game_id));
      if (!gameIds.size && gameByTitle.has(norm)) gameIds.add(gameByTitle.get(norm));
      const status = STATUS.find(([re]) => re.test(g.status || ''))?.[1] || (wished.has(g.uuid) ? 'wishlist' : null);
      const rating = Number(g.user_rating) > 0 ? Math.min(10, Number(g.user_rating)) : null;
      const cover = /^https?:\/\//.test(g.poster_url || '') ? g.poster_url : null;

      // hours that no account here tracks
      const family = nin.length ? 'switch' : PLATFORM.find(([re]) => re.test(g.owned_platform || ''))?.[1] || (ps.length ? 'psn' : xbox.length ? 'xbox' : steam.length ? 'steam' : 'pc');
      let minutes = 0; let platform = family; let playCount; let lastPlayed = null; let firstPlayed = null;
      const psRow = ps.find((p) => Number(p.play_duration) > 0);
      const ninMinutes = nin.reduce((a, n) => a + (Number(n.total_played_minutes) || 0), 0);
      if (ninMinutes > 0) {
        // Nintendo's own play history, as GameTrack read it: minutes, first and last played
        minutes = Math.round(ninMinutes); platform = 'switch';
        const firsts = nin.map((n) => t(n.first_played_at)).filter(Boolean); const lasts = nin.map((n) => t(n.last_played)).filter(Boolean);
        if (firsts.length) firstPlayed = Math.min(...firsts);
        if (lasts.length) lastPlayed = Math.max(...lasts);
      } else if (psRow) {
        minutes = Math.round(Number(psRow.play_duration) * 60); platform = 'psn';
        playCount = Number(psRow.play_count) || undefined;
        lastPlayed = t(psRow.last_played); firstPlayed = t(psRow.first_played);
      } else if (steam.length && Number(steam[0].playtime_forever) > 0) {
        minutes = steam.reduce((a, s) => a + (Number(s.playtime_forever) || 0), 0); platform = 'steam';
      } else if (Number(g.hours_played) > 0) minutes = Math.round(Number(g.hours_played) * 60);
      const starts = [real(g.start_date), ...plays.map((p) => real(p.date_started))].filter(Boolean);
      const ends = [real(g.finish_date), ...plays.map((p) => real(p.date_finished)), ...xbox.map((x) => t(x.last_time_played))].filter(Boolean);
      firstPlayed = firstPlayed ?? (starts.length ? Math.min(...starts) : null);
      lastPlayed = lastPlayed ?? (ends.length ? Math.max(...ends) : null);
      if (firstPlayed && lastPlayed && lastPlayed < firstPlayed) firstPlayed = null;
      const families = [...(SYNCED_FAMILY[family] || []), ...(SYNCED_FAMILY[platform] || [])];
      const syncedSame = (syncedByTitle.get(norm) || []).some((e) => families.includes(e.platform));

      if (minutes > 0 && (matched.length || syncedSame)) {
        // a synced account here already counts this game's time (by its id, else by its title);
        // a Steam game the linked account does not have is another account's or since removed
        res.skipped_synced++;
      } else if (minutes > 0) {
        rows.push({ title, platform, account: 'GameTrack', playtime_minutes: minutes, last_played: lastPlayed || undefined, first_played: firstPlayed || undefined, play_count: playCount });
        // (an earlier import of this file brought it in already: nothing is added again)
        const had = importedBefore.get(platform, `import:gametrack:${norm}`)?.playtime_min ?? null;
        if (had != null && had >= minutes) res.already_imported++;
        else res.hours_added.push({ title, platform, minutes: minutes - (had || 0) });
        const times = [...steamTimes, ...xboxTimes, ...psTimes, ...diaryTimes(null)];
        if (times.length) pendingAnchors.push({ platform, title, times });
        if (!(had != null && had >= minutes)) res.imported_titles++;
      } else if (!gameIds.size && (status === 'wishlist' || wished.has(g.uuid))) {
        const id = findOrCreateGame(db, { title, coverUrl: cover }, { autoMerge: settings?.auto_merge_titles !== false, now });
        let ext = `import:gametrack:${norm}`;
        // the same title wish-listed twice and kept apart (title merging off): each its own entry
        if ((localEntry.get(platform, ext)?.game_id ?? id) !== id) ext += ` #${id}`;
        addWish.run(id, platform, ext, title, now, now, id);
        gameIds.add(id);
        res.wishlist_added++;
      } else if (!gameIds.size) res.skipped_no_playtime++;

      for (const id of gameIds) {
        const cur = getGame.get(id);
        if (!cur) continue;
        // (GameTrack keeps "Wanted" on games bought and played since: a game with time here, or one an
        // account of yours already holds - owned on Steam, played on Xbox - is no wish)
        // (a "Now playing" from years ago is not playing now: taken only with play in the last 60 days)
        const st = importedStatus(db, id, status, { now, lastPlayed });
        if (st && cur.status === 'unset' && !(st === 'wishlist' && (cur.minutes > 0 || cur.held)) && setStatus.run(st, now, id).changes) res.statuses++;
        if (rating && cur.rating == null && setRating.run(rating, now, id).changes) res.ratings++;
        if (cover && !cur.cover_url && setCover.run(cover, id).changes) res.covers++;
        res.dates += fillDates(db, id, datesOf(g, status), { now });
        takeMatch(id, g.igdb_id);
      }
    }

    flushRollups(db);
    reinferMany(db, anchoredIds, { settings });
    res.anchored_entries = anchoredIds.size;
    res.import = rows.length ? importRows(db, rows, { settings, now }) : null;
    // unlock times of the imported titles, then re-date them
    const imported = new Set();
    for (const p of pendingAnchors) {
      const e = db.prepare('SELECT id FROM entries WHERE account_id IS NULL AND platform = ? AND ext_id = ?').get(p.platform, `import:gametrack:${normalizeTitle(p.title)}`);
      if (e) { mergeEvidence(db, e.id, { anchors: p.times }); imported.add(e.id); res.anchors += p.times.length; }
    }
    if (imported.size) reinferMany(db, imported, { settings });
    // achievements, now that the imported titles have entries
    const importedEntry = db.prepare('SELECT id FROM entries WHERE account_id IS NULL AND platform = ? AND ext_id = ?');
    for (const w of achWork) if (!w.entryId) w.entryId = importedEntry.get(w.platform, `import:gametrack:${w.norm}`)?.id ?? null;
    mergeAchievements(db, achWork, res, now);
    // set details on games created by the import
    const importedTitles = new Set(rows.map((r) => normalizeTitle(r.title)));
    for (const g of tables.games) {
      const norm = normalizeTitle(String(g.title || ''));
      if (!importedTitles.has(norm)) continue;
      const id = db.prepare('SELECT game_id FROM entries WHERE account_id IS NULL AND ext_id = ?').get(`import:gametrack:${norm}`)?.game_id;
      if (!id) continue;
      const status = importedStatus(db, id, STATUS.find(([re]) => re.test(g.status || ''))?.[1], { now });
      if (status && status !== 'wishlist' && setStatus.run(status, now, id).changes) res.statuses++; // (imported with time: no wish)
      if (Number(g.user_rating) > 0 && setRating.run(Math.min(10, Number(g.user_rating)), now, id).changes) res.ratings++;
      if (/^https?:\/\//.test(g.poster_url || '') && setCover.run(g.poster_url, id).changes) res.covers++;
      res.dates += fillDates(db, id, datesOf(g, STATUS.find(([re]) => re.test(g.status || ''))?.[1]), { now });
      takeMatch(id, g.igdb_id);
    }
    flushRollups(db);
    return res;
  });
  // achievement-rich games can teach the player's style; re-dates history if it moved
  relearnStyle(db, { settings });
  return out;
}
