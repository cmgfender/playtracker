// Your games, or your play, as a table a spreadsheet reads from a private link (Settings › API tokens):
// IMPORTDATA in Google Sheets, From Web in Excel. Notes stay out, hidden games too, and hours Vestigo only
// assumed are left out, as in what it reports to other apps. A play is given by its day alone.
import { dayKey } from './stats.js';
import { csvEsc } from './importer.js';

const MOST = 20_000; // plays, the newest ones
const PLATFORM = { __proto__: null, steam: 'Steam', xbox: 'Xbox', psn: 'PlayStation', nintendo: 'Nintendo', switch: 'Nintendo Switch', epic: 'Epic', gog: 'GOG', retroachievements: 'RetroAchievements', romm: 'RomM', gamevault: 'GameVault', lichess: 'Lichess', guildwars2: 'Guild Wars 2', questarr: 'Questarr', chesscom: 'Chess.com', activitywatch: 'ActivityWatch', gamescrobbler: 'GameScrobbler', tetrio: 'TETR.IO', drop: 'Drop', gaseous: 'Gaseous', onlinego: 'Online-Go', homeassistant: 'Home Assistant', rescuetime: 'RescueTime', zaparoo: 'Zaparoo', muos: 'muOS', lishogi: 'Lishogi', tachi: 'Tachi' };
const platform = (p) => PLATFORM[p] || p || '';
const STATUS = { __proto__: null, playing: 'Playing', backlog: 'Backlog', paused: 'Paused', beaten: 'Beaten', completed: 'Completed', dropped: 'Dropped', wishlist: 'Wishlist' };
const table = (head, rows) => `${[head, ...rows].map((r) => r.map(csvEsc).join(',')).join('\r\n')}\r\n`;

export function gamesSheet(db) {
  const games = db.prepare(`SELECT g.title, g.status, g.rating, g.started_on, g.beaten_on, g.completed_on, m.release_date,
      COALESCE(SUM(CASE WHEN e.excluded = 0 AND e.ext_id NOT LIKE 'assumed:%' THEN e.playtime_min END), 0) minutes,
      MAX(CASE WHEN e.excluded = 0 THEN e.last_played_at END) last_played,
      GROUP_CONCAT(DISTINCT CASE WHEN e.excluded = 0 THEN e.platform END) platforms,
      (SELECT GROUP_CONCAT(name, ', ') FROM (SELECT name FROM game_tags t WHERE t.game_id = g.id AND t.kind = 'genre' ORDER BY name)) genres
    FROM games g LEFT JOIN entries e ON e.game_id = g.id LEFT JOIN game_meta m ON m.game_id = g.id
    WHERE g.hidden = 0 GROUP BY g.id ORDER BY g.title COLLATE NOCASE, g.id`).all();
  return table(['Title', 'Status', 'Hours', 'Rating', 'Platforms', 'Genres', 'Released', 'Started', 'Finished', 'Last played'], games.map((g) => [
    g.title, STATUS[g.status] || '', +(g.minutes / 60).toFixed(1), g.rating || '', (g.platforms || '').split(',').filter(Boolean).map(platform).sort().join(', '), g.genres || '',
    g.release_date ? new Date(g.release_date).getUTCFullYear() : '', g.started_on || '',
    g.status === 'beaten' || g.status === 'completed' ? g.completed_on || g.beaten_on || '' : '', g.last_played ? dayKey(g.last_played) : '',
  ]));
}

export function playsSheet(db) {
  const rows = db.prepare(`SELECT s.minutes, s.sort_time, e.platform, g.title FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id
    WHERE s.kind = 'play' AND s.minutes > 0 AND e.excluded = 0 AND g.hidden = 0 AND s.sort_time > 0 ORDER BY s.sort_time DESC, s.id DESC LIMIT ?`).all(MOST);
  return table(['Day', 'Title', 'Platform', 'Minutes'], rows.map((s) => [dayKey(s.sort_time), s.title, platform(s.platform), s.minutes]));
}
