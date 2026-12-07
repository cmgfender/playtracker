// What the Apple TV showcase adds to /showcase beyond the dashboard's numbers: art big enough for a
// 4K screen, the all-platform trophy case, all-time records, the series played most, and comparisons
// that make a total mean something from across the room.
//
// Art per game, best first:
//   hero  a wide picture with no text on it: Steam's library hero (3840x1240), PlayStation's key art
//         (from the game list, stored at sync), else IGDB's first artwork or screenshot at 1080p
//   logo  Steam's transparent logo, or PlayStation's, when there is one
//   cover the cover at a size for a TV (Steam's 2x, IGDB's 1080p, Xbox and PlayStation scaled to 1200)
// Every URL may still fail to load (Steam has no hero for some apps): the TV falls back in order.

import { recordBasics, punchcard } from './insights.js';
import { trophyCase } from './trophies.js';
import { franchiseList } from './franchises.js';
import { memo, dayKey } from './stats.js';

const STEAM = 'https://cdn.cloudflare.steamstatic.com/steam/apps';
const IGDB = (size, id) => `https://images.igdb.com/igdb/image/upload/${size}/${id}.jpg`;
const STEAM_APP = /\/steam\/apps\/(\d+)\//;

const safeJson = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };
/** An image address a TV can load: Xbox and Microsoft Store art comes as http://, which tvOS refuses. */
export function secure(url) {
  if (!url) return url;
  return String(url)
    .replace(/^http:\/\/images-eds\.xboxlive\.com\//, 'https://images-eds-ssl.xboxlive.com/')
    .replace(/^http:\/\/(store-images\.s-microsoft\.com|images-eds-ssl\.xboxlive\.com|image\.xboxlive\.com|image\.api\.playstation\.com|cdn\.cloudflare\.steamstatic\.com)\//, 'https://$1/');
}
const sized = (url, w) => (/^https?:\/\/(store-images\.s-microsoft\.com|images-eds(-ssl)?\.xboxlive\.com|image\.api\.playstation\.com)\//.test(url)
  && !/[?&]w=\d/.test(url) ? `${url}${url.includes('?') ? '&' : '?'}w=${w}` : url);

/** A cover at a size for a TV: the same picture, asked for bigger where the host can. */
export function bigCover(raw) {
  if (!raw) return null;
  const url = secure(raw);
  if (STEAM_APP.test(url) && /library_600x900\.jpg$/.test(url)) return url.replace('library_600x900.jpg', 'library_600x900_2x.jpg');
  if (/images\.igdb\.com\/igdb\/image\/upload\/t_[a-z_0-9]+\//.test(url)) return url.replace(/\/t_[a-z_0-9]+\//, '/t_1080p/');
  return sized(url, 1200);
}

/** { [game_id]: { hero, logo, cover } } for these games (ids that are not games are left out). */
export function gameArt(db, ids) {
  const want = [...new Set(ids.filter((id) => Number.isInteger(id)))];
  if (!want.length) return {};
  const marks = want.map(() => '?').join(',');
  const games = db.prepare(`SELECT g.id, g.cover_url, m.cover_image, m.art_image FROM games g LEFT JOIN game_meta m ON m.game_id = g.id WHERE g.id IN (${marks})`).all(...want);
  const entries = db.prepare(`SELECT game_id, platform, ext_id, cover_url, meta FROM entries WHERE game_id IN (${marks}) AND excluded = 0 ORDER BY playtime_min DESC`).all(...want);
  const out = {};
  for (const g of games) {
    const mine = entries.filter((e) => e.game_id === g.id);
    const steam = mine.find((e) => e.platform === 'steam' && /^\d+$/.test(e.ext_id))?.ext_id
      || mine.map((e) => e.cover_url).concat(g.cover_url).map((u) => STEAM_APP.exec(u || '')?.[1]).find(Boolean);
    // key art a store sent with the game (PlayStation's concept images, Xbox's title images), kept at sync
    const store = mine.map((e) => safeJson(e.meta)).find((m) => m.hero || m.logo) || {};
    const hero = steam ? `${STEAM}/${steam}/library_hero.jpg`
      : store.hero ? sized(secure(store.hero), 1920)
        : g.art_image ? IGDB('t_1080p', g.art_image) : null;
    const logo = steam ? `${STEAM}/${steam}/logo.png` : store.logo ? sized(secure(store.logo), 800) : null;
    const cover = bigCover(g.cover_url) || (g.cover_image ? IGDB('t_1080p', g.cover_image) : null);
    // a hero from another source than the cover too (Steam may have none): the TV tries them in turn
    const alt = steam && g.art_image ? IGDB('t_1080p', g.art_image) : null;
    out[g.id] = { hero, logo, cover, ...(alt ? { hero_alt: alt } : {}) };
  }
  return out;
}

/**
 * The TV's extra parts: { trophy_case, records, series, comparisons }. Worked out once a day (or
 * after a write), like the trophy case and the records it reads.
 */
export function showcaseExtras(db, { weekStartsOn = 1, now = Date.now() } = {}) {
  return memo(db, `showcase-extras:${dayKey(now)}:${weekStartsOn}`, () => {
    const tc = trophyCase(db, { now });
    const rec = recordBasics(db, { range: 'all', estimates: 'exclude', weekStartsOn, now });
    const fr = franchiseList(db, { now, limit: 3 }).items.filter((f) => f.minutes > 0).map((f) => ({
      id: f.id, name: f.name, games: f.games, played: f.played, finished: f.finished, minutes: f.minutes,
      first_year: f.first_day ? Number(f.first_day.slice(0, 4)) : null, last_year: f.last_day ? Number(f.last_day.slice(0, 4)) : null, covers: f.covers.map(bigCover),
    }));
    // when in the day play happens, over the last year (tracked play with times)
    const pc = punchcard(db, { range: '365d', weekStartsOn, now });
    const clock = pc.hours.some((m) => m > 0) ? { hours: pc.hours, weekday: pc.weekday } : null;
    // the newest unlocks, every platform, with their icons
    const unlocks = db.prepare(`SELECT a.name, a.icon_url, a.rarity, a.unlocked_at, a.grade, a.points, e.platform, e.game_id, g.title FROM achievements a
      JOIN entries e ON e.id = a.entry_id JOIN games g ON g.id = e.game_id
      WHERE a.unlocked = 1 AND e.excluded = 0 AND a.unlocked_at IS NOT NULL AND a.unlocked_at <= ? ORDER BY a.unlocked_at DESC LIMIT 12`).all(now)
      .map((u) => ({ ...u, icon_url: secure(u.icon_url), rarity: u.rarity != null ? Math.round(u.rarity * 10) / 10 : null }));
    return { trophy_case: tc, records: rec, series: fr, comparisons: comparisons(tc.minutes), clock, unlocks };
  });
}

/**
 * What a lifetime of play adds up to, for a scene that turns hours into something you can picture.
 * Fixed yardsticks, the largest few that fit at least once: [{ id, text, value }].
 */
export function comparisons(minutes) {
  if (!(minutes > 0)) return [];
  const h = minutes / 60;
  const yard = [
    { id: 'days', per: 24, text: (n) => `${n} full days, around the clock` },
    { id: 'work_years', per: 2000, text: (n) => `${n} working year${n === 1 ? '' : 's'} of 40-hour weeks` },
    { id: 'flights', per: 19, text: (n) => `${n} flights from New York to Singapore` },
    { id: 'marathons', per: 4.5, text: (n) => `${n} marathons, at a steady pace` },
    { id: 'movies', per: 2, text: (n) => `${n} feature films, back to back` },
    { id: 'moon', per: 76, text: (n) => `${n} trips to the Moon, at Apollo 11's pace` },
  ];
  return yard.map((y) => ({ id: y.id, value: Math.floor(h / y.per) })).filter((y) => y.value >= 1)
    .map((y) => ({ ...y, text: yard.find((x) => x.id === y.id).text(y.value.toLocaleString('en-US')) }));
}
