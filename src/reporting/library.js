// Your games as the places that keep a page or a row per game want them: one plain object each.
import { randomUUID } from 'node:crypto';
import { widgetCover } from '../services/glance.js';
import { VAGUE } from '../services/sheet.js';
import { PLAYED_ON, consoleKey } from '../services/playedon.js';

const PLATFORMS = { __proto__: null, steam: 'Steam', xbox: 'Xbox', psn: 'PlayStation', nintendo: 'Nintendo', retroachievements: 'RetroAchievements', romm: 'RomM', gamevault: 'GameVault', lichess: 'Lichess', guildwars2: 'Guild Wars 2', questarr: 'Questarr', chesscom: 'Chess.com', activitywatch: 'ActivityWatch', pcgames: 'PC games', gamescrobbler: 'GameScrobbler', tetrio: 'TETR.IO', drop: 'Drop', gaseous: 'Gaseous', onlinego: 'Online-Go', homeassistant: 'Home Assistant', rescuetime: 'RescueTime', zaparoo: 'Zaparoo', muos: 'muOS', lishogi: 'Lishogi', tachi: 'Tachi', itch: 'itch.io' };
/** Shops for the PC a game can come from through a file or a launcher, with no account here. */
export const PC_STORES = { __proto__: null, epic: 'Epic Games', gog: 'GOG', ea: 'EA', ubisoft: 'Ubisoft', battlenet: 'Battle.net', amazon: 'Amazon Games', rockstar: 'Rockstar', humble: 'Humble', bethesda: 'Bethesda', riot: 'Riot', paradox: 'Paradox', discord: 'Discord', oculus: 'Oculus' };
/** What a copy is called: the console you named, else its account, its shop or the console it was filed under; null when nothing says. */
function platformOf(e) {
  const typed = e.account_id == null && typeof e.played_on === 'string' ? e.played_on.trim() : '';
  const key = typed ? consoleKey(typed) : e.platform;
  if (typed && !key) return typed.slice(0, 60);
  if (key === 'other') return null;
  return (typed ? PLAYED_ON[key] : PLATFORMS[key] ?? PC_STORES[key] ?? PLAYED_ON[key]) ?? null;
}
const fullDay = (d) => (/^\d{4}-\d\d-\d\d$/.test(d || '') ? d : null); // (a year or a month alone is no day)
const localDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/**
 * Every game you played or gave a status, by title. Hours Vestigo only assumed are left out.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ wishlist?: boolean }} [opts]
 */
export function libraryGames(db, { wishlist = true } = {}) {
  const games = db.prepare(`SELECT g.id, g.title, g.status, g.rating, g.started_on, g.beaten_on, g.completed_on, g.cover_url, m.igdb_id, m.url igdb_url, m.release_date, m.cover_image,
      COALESCE(SUM(CASE WHEN e.excluded = 0 AND e.ext_id NOT LIKE 'assumed:%' THEN e.playtime_min END), 0) minutes,
      MAX(CASE WHEN e.excluded = 0 THEN e.last_played_at END) last_played,
      MAX(CASE WHEN e.excluded = 0 AND ${VAGUE} IS NOT 1 THEN e.last_played_at END) last_day,
      MIN(CASE WHEN e.platform = 'steam' AND e.excluded = 0 AND e.ext_id GLOB '[1-9]*' THEN e.ext_id END) steam_id
    FROM games g LEFT JOIN entries e ON e.game_id = g.id LEFT JOIN game_meta m ON m.game_id = g.id
    WHERE g.hidden = 0 GROUP BY g.id ORDER BY g.title COLLATE NOCASE, g.id`).all();
  const tags = new Map();
  for (const t of db.prepare("SELECT game_id, kind, name FROM game_tags WHERE kind IN ('genre', 'developer') ORDER BY name").all()) {
    if (!tags.has(t.game_id)) tags.set(t.game_id, { genre: [], developer: [] });
    tags.get(t.game_id)[t.kind].push(t.name);
  }
  const platforms = new Map();
  for (const e of db.prepare(`SELECT DISTINCT game_id, platform, account_id, CASE WHEN json_valid(meta) THEN json_extract(meta, '$.played_on') END played_on FROM entries WHERE excluded = 0`).all()) {
    const name = platformOf(e);
    if (name) platforms.set(e.game_id, (platforms.get(e.game_id) || new Set()).add(name));
  }
  return games.filter((g) => (g.status === 'wishlist' ? wishlist : g.status !== 'unset' || g.minutes > 0)).map((g) => ({
    id: g.id, title: g.title, status: g.status === 'unset' ? null : g.status, rating: g.rating || null,
    minutes: g.minutes, hours: +(g.minutes / 60).toFixed(1), started: fullDay(g.started_on),
    finished: g.status === 'beaten' || g.status === 'completed' ? fullDay(g.completed_on) || fullDay(g.beaten_on) : null,
    last_by: g.last_played ? localDay(g.last_played) : null, // (the latest it can have been)
    last_played: g.last_played && g.last_played === g.last_day ? localDay(g.last_played) : null, // ("in 2004" is no day)
    platforms: [...(platforms.get(g.id) || [])].sort(),
    genres: tags.get(g.id)?.genre || [], developers: tags.get(g.id)?.developer || [],
    released: g.release_date ? new Date(g.release_date).getUTCFullYear() : null,
    cover: widgetCover(g.cover_url, g.cover_image), igdb_id: g.igdb_id || null, igdb_url: g.igdb_url || null, steam_id: g.steam_id || null,
  }));
}

/** This library's own name, made the first time it is asked for. */
export function libraryId(settings) {
  let lib = settings.get('reporting_library');
  if (!/^[0-9a-f]{6}$/.test(lib || '')) { lib = randomUUID().slice(0, 6); settings.set({ reporting_library: lib }); }
  return lib;
}

/**
 * Names for games that hold outside this library: which library, the game's number, and when it was
 * added. The number alone is used again after a game is deleted, and a second library (the iPhone's own
 * beside a server's) has a game 1 of its own. The library's part is made once and moves with a backup.
 * @param {{ db: import('node:sqlite').DatabaseSync, settings: import('../services/settings.js').Settings }} app
 */
export function gameNames({ db, settings }) {
  const lib = libraryId(settings);
  const names = new Map(db.prepare('SELECT id, created_at FROM games').all().map((g) => [g.id, `${lib}-${g.id}-${Math.trunc(g.created_at).toString(36)}`]));
  const live = new Set(names.values());
  return {
    library: lib,
    of: (id) => names.get(id),
    /** 'here': a game in this library; 'gone': one that was; 'elsewhere': another library's. */
    where: (name) => (live.has(name) ? 'here' : String(name).startsWith(`${lib}-`) ? 'gone' : 'elsewhere'),
  };
}

/**
 * Which row of a table elsewhere each game has: found by its name (gameNames), or the row a deleted copy
 * of the same title left behind. A title another library of yours keeps there is left to it (done).
 * @param {{ key: string, game: any, names: ReturnType<typeof gameNames> }[]} rows
 * @param {{ id: any, name: any, called: any }[]} found the rows there; one with no name is your own
 * @param {(g: any) => string} titleOf the title as it is written there
 */
export function pairUp(rows, found, titleOf) {
  const mine = new Map(); const gone = new Map(); const theirs = new Set();
  for (const p of found) {
    if (p.id == null || !p.name) continue;
    const where = rows[0].names.where(p.name);
    if (where === 'here') mine.set(p.name, p.id); else if (where === 'gone') gone.set(p.called, p.id); else theirs.add(p.called);
  }
  const done = []; const update = []; const create = [];
  for (const r of rows) {
    const called = titleOf(r.game);
    let row = mine.get(r.game.name);
    if (row == null && gone.has(called)) { row = gone.get(called); gone.delete(called); }
    if (row == null && theirs.has(called)) { done.push(r.key); continue; }
    (row != null ? update : create).push({ row, r });
  }
  return { done, update, create };
}
