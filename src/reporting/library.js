// Your games as the places that keep a page or a row per game want them: one plain object each.
import { randomUUID } from 'node:crypto';
import { widgetCover } from '../services/glance.js';

const PLATFORMS = { steam: 'Steam', xbox: 'Xbox', psn: 'PlayStation', nintendo: 'Nintendo', retroachievements: 'RetroAchievements', romm: 'RomM', gamevault: 'GameVault', lichess: 'Lichess', guildwars2: 'Guild Wars 2', questarr: 'Questarr', chesscom: 'Chess.com', activitywatch: 'ActivityWatch', gamescrobbler: 'GameScrobbler', tetrio: 'TETR.IO', drop: 'Drop' };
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
      MIN(CASE WHEN e.platform = 'steam' AND e.excluded = 0 AND e.ext_id GLOB '[1-9]*' THEN e.ext_id END) steam_id,
      GROUP_CONCAT(DISTINCT CASE WHEN e.excluded = 0 THEN e.platform END) platforms
    FROM games g LEFT JOIN entries e ON e.game_id = g.id LEFT JOIN game_meta m ON m.game_id = g.id
    WHERE g.hidden = 0 GROUP BY g.id ORDER BY g.title COLLATE NOCASE, g.id`).all();
  const tags = new Map();
  for (const t of db.prepare("SELECT game_id, kind, name FROM game_tags WHERE kind IN ('genre', 'developer') ORDER BY name").all()) {
    if (!tags.has(t.game_id)) tags.set(t.game_id, { genre: [], developer: [] });
    tags.get(t.game_id)[t.kind].push(t.name);
  }
  return games.filter((g) => (g.status === 'wishlist' ? wishlist : g.status !== 'unset' || g.minutes > 0)).map((g) => ({
    id: g.id, title: g.title, status: g.status === 'unset' ? null : g.status, rating: g.rating || null,
    hours: +(g.minutes / 60).toFixed(1), started: fullDay(g.started_on),
    finished: g.status === 'beaten' || g.status === 'completed' ? fullDay(g.completed_on) || fullDay(g.beaten_on) : null,
    last_played: g.last_played ? localDay(g.last_played) : null,
    platforms: (g.platforms || '').split(',').map((p) => PLATFORMS[p]).filter(Boolean).sort(),
    genres: tags.get(g.id)?.genre || [], developers: tags.get(g.id)?.developer || [],
    released: g.release_date ? new Date(g.release_date).getUTCFullYear() : null,
    cover: widgetCover(g.cover_url, g.cover_image), igdb_id: g.igdb_id || null, igdb_url: g.igdb_url || null, steam_id: g.steam_id || null,
  }));
}

/**
 * Names for games that hold outside this library: which library, the game's number, and when it was
 * added. The number alone is used again after a game is deleted, and a second library (the iPhone's own
 * beside a server's) has a game 1 of its own. The library's part is made once and moves with a backup.
 * @param {{ db: import('node:sqlite').DatabaseSync, settings: import('../services/settings.js').Settings }} app
 */
export function gameNames({ db, settings }) {
  let lib = settings.get('reporting_library');
  if (!/^[0-9a-f]{6}$/.test(lib || '')) { lib = randomUUID().slice(0, 6); settings.set({ reporting_library: lib }); }
  const names = new Map(db.prepare('SELECT id, created_at FROM games').all().map((g) => [g.id, `${lib}-${g.id}-${Math.trunc(g.created_at).toString(36)}`]));
  const live = new Set(names.values());
  return {
    of: (id) => names.get(id),
    /** 'here': a game in this library; 'gone': one that was; 'elsewhere': another library's. */
    where: (name) => (live.has(name) ? 'here' : String(name).startsWith(`${lib}-`) ? 'gone' : 'elsewhere'),
  };
}
