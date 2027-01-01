// Your games, or your play, as a table a spreadsheet reads from a private link (Settings › API tokens):
// IMPORTDATA in Google Sheets, From Web in Excel. Notes stay out, hidden games too, and hours Vestigo only
// assumed are left out, as in what it reports to other apps. A play is given by its day alone.
import { dayKey } from './stats.js';
import { csvEsc } from './importer.js';
import { PLAYED_ON, playedOn } from './playedon.js';

const MOST = 20_000; // plays, the newest ones
const PLATFORM = { __proto__: null, steam: 'Steam', xbox: 'Xbox', psn: 'PlayStation', nintendo: 'Nintendo', switch: 'Nintendo Switch', epic: 'Epic', gog: 'GOG', retroachievements: 'RetroAchievements', romm: 'RomM', gamevault: 'GameVault', lichess: 'Lichess', guildwars2: 'Guild Wars 2', questarr: 'Questarr', chesscom: 'Chess.com', activitywatch: 'ActivityWatch', pcgames: 'PC games', gamescrobbler: 'GameScrobbler', tetrio: 'TETR.IO', drop: 'Drop', gaseous: 'Gaseous', onlinego: 'Online-Go', homeassistant: 'Home Assistant', rescuetime: 'RescueTime', zaparoo: 'Zaparoo', muos: 'muOS', lishogi: 'Lishogi', tachi: 'Tachi', itch: 'itch.io' };
const BY_HAND = 'Added by hand';
// (a console typed by hand is kept by its key: x360 is Xbox 360, and one Vestigo does not know goes by what you typed)
const platform = (p, typed) => PLATFORM[p] || PLAYED_ON[p] || (typed ? playedOn(typed).label : p === 'manual' ? BY_HAND : p || '');
// a last day that is only the end of the year or months you gave
export const VAGUE = "(json_valid(e.hist) AND json_extract(e.hist, '$.manual.coarse') = 1 AND json_extract(e.hist, '$.manual.end') = e.last_played_at)";
const TYPED = "CASE WHEN e.account_id IS NULL AND json_valid(e.meta) THEN json_extract(e.meta, '$.played_on') END";
/** The last day played, only as close as you said it: 2004 for a play known by its year, 2004-06 for one known by its months. */
const lastPlayed = (g) => {
  if (!g.last_played) return '';
  if (g.last_played === g.last_day) return dayKey(g.last_played);
  // (stored as that last day's evening: half a day back, so a server moved east is not in the next year)
  return dayKey(g.last_played - 12 * 3_600_000).slice(0, g.last_played === g.last_year ? 4 : 7);
};
/** Where a game was played, by name; that a copy was added by hand says something only when it is all there is. */
const places = (list) => {
  const names = new Set(JSON.parse(list).filter(Boolean).map((x) => platform(...JSON.parse(x))));
  if (names.size > 1) names.delete(BY_HAND);
  return [...names].sort().join(', ');
};
const STATUS = { __proto__: null, playing: 'Playing', backlog: 'Backlog', paused: 'Paused', beaten: 'Beaten', completed: 'Completed', dropped: 'Dropped', wishlist: 'Wishlist' };
const table = (head, rows) => `${[head, ...rows].map((r) => r.map(csvEsc).join(',')).join('\r\n')}\r\n`;

export function gamesSheet(db) {
  const games = db.prepare(`SELECT g.title, g.status, g.rating, g.started_on, g.beaten_on, g.completed_on, m.release_date,
      COALESCE(SUM(CASE WHEN e.excluded = 0 AND e.ext_id NOT LIKE 'assumed:%' THEN e.playtime_min END), 0) minutes,
      MAX(CASE WHEN e.excluded = 0 THEN e.last_played_at END) last_played,
      MAX(CASE WHEN e.excluded = 0 AND ${VAGUE} IS NOT 1 THEN e.last_played_at END) last_day,
      MAX(CASE WHEN e.excluded = 0 AND ${VAGUE} AND json_extract(e.hist, '$.manual.year_only') = 1 THEN e.last_played_at END) last_year,
      json_group_array(DISTINCT CASE WHEN e.excluded = 0 THEN json_array(e.platform, ${TYPED}) || '' END) platforms,
      (SELECT GROUP_CONCAT(name, ', ') FROM (SELECT name FROM game_tags t WHERE t.game_id = g.id AND t.kind = 'genre' ORDER BY name)) genres
    FROM games g LEFT JOIN entries e ON e.game_id = g.id LEFT JOIN game_meta m ON m.game_id = g.id
    WHERE g.hidden = 0 GROUP BY g.id ORDER BY g.title COLLATE NOCASE, g.id`).all();
  return table(['Title', 'Status', 'Hours', 'Rating', 'Platforms', 'Genres', 'Released', 'Started', 'Finished', 'Last played'], games.map((g) => [
    g.title, STATUS[g.status] || '', +(g.minutes / 60).toFixed(1), g.rating || '', places(g.platforms), g.genres || '',
    g.release_date ? new Date(g.release_date).getUTCFullYear() : '', g.started_on || '',
    g.status === 'beaten' || g.status === 'completed' ? g.completed_on || g.beaten_on || '' : '', lastPlayed(g),
  ]));
}

export function playsSheet(db) {
  const rows = db.prepare(`SELECT s.minutes, s.sort_time, e.platform, ${TYPED} typed, g.title FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id
    WHERE s.kind = 'play' AND s.minutes > 0 AND e.excluded = 0 AND g.hidden = 0 AND s.sort_time > 0 ORDER BY s.sort_time DESC, s.id DESC LIMIT ?`).all(MOST);
  return table(['Day', 'Title', 'Platform', 'Minutes'], rows.map((s) => [dayKey(s.sort_time), s.title, platform(s.platform, s.typed), s.minutes]));
}
