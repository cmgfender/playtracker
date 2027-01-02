// Play sessions as a calendar (iCalendar, RFC 5545), for the private link of Settings › API tokens.
// A session with a time is an event at that time; one known only by its day, or by the stretch
// between two syncs, is an all-day event: a clock time would be made up. Notes stay out, since a
// calendar app may keep its copy on someone else's server.
import { dayKey } from './stats.js';
import { BRAND } from '../brand.js';
import { PLAYED_ON } from './playedon.js';
import { span, upcomingReleases } from './upcoming.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const YEARS = 2;
const MOST = 10_000; // the newest ones, for a library with more sessions than that in two years
const PLATFORM = { __proto__: null, steam: 'Steam', xbox: 'Xbox', psn: 'PlayStation', nintendo: 'Nintendo Switch', switch: 'Nintendo Switch', epic: 'Epic', gog: 'GOG',
  retroachievements: 'RetroAchievements', romm: 'RomM', gamevault: 'GameVault', lichess: 'Lichess', guildwars2: 'Guild Wars 2', chesscom: 'Chess.com', tetrio: 'TETR.IO', onlinego: 'Online-Go', lishogi: 'Lishogi', tachi: 'Tachi', itch: 'itch.io', drop: 'Drop', gaseous: 'Gaseous',
  pcgames: 'a PC', mobile: 'a phone or tablet', arcade: 'an arcade machine' };
// what noticed the play, not where it was
const TOLD_BY = { __proto__: null, questarr: 'Questarr', activitywatch: 'ActivityWatch', gamescrobbler: 'GameScrobbler', homeassistant: 'Home Assistant', rescuetime: 'RescueTime', zaparoo: 'Zaparoo', muos: 'muOS' };
/** " on Steam", " on Nintendo 64", ", from ActivityWatch"; nothing for play added by hand. */
function place(platform) {
  if (TOLD_BY[platform]) return `, from ${TOLD_BY[platform]}`;
  const name = PLATFORM[platform] || (platform !== 'other' && PLAYED_ON[platform]);
  return name ? ` on ${name}` : '';
}

const escape = (s) => String(s ?? '').replace(/[\\;,]/g, '\\$&').replace(/\r\n|\r|\n/g, '\\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ''); // eslint-disable-line no-control-regex
const utc = (t) => new Date(t).toISOString().replace(/[-:]|\.\d{3}/g, '');
const date = (t) => dayKey(t).replaceAll('-', '');
const dayAfter = (t) => { const d = new Date(t); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + 1); return d.getTime(); };
const length = (m) => [m >= 60 && `${Math.floor(m / 60)}h`, (m % 60 || m < 60) && `${m % 60}m`].filter(Boolean).join(' ');

/** A content line in pieces of at most 75 bytes, never splitting a character. */
function fold(line) {
  let out = ''; let n = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (n + b > 75) { out += '\r\n '; n = 1; }
    out += ch; n += b;
  }
  return out;
}

/** When a session goes in the calendar: { start, end } as DTSTART / DTEND lines, and what to say about it; null when nothing says when. */
function when(s) {
  const at = (a, b) => [`DTSTART:${utc(a)}`, `DTEND:${utc(b)}`];
  const days = (a, b) => [`DTSTART;VALUE=DATE:${date(a)}`, `DTEND;VALUE=DATE:${date(dayAfter(b))}`];
  if (s.started_at && s.ended_at > s.started_at) return { lines: at(s.started_at, s.ended_at) };
  const { window_start: a, window_end: b } = s;
  if (!a || !b || b <= a) { const t = s.ended_at || s.started_at || b || a; return t ? { lines: days(t, t), note: 'Time of day not known' } : null; }
  if (s.basis === 'steam-day') return { lines: days(a, a), note: 'Time of day not known' };
  // synced soon after: the stretch hardly has room for another time
  if (b - a - s.minutes * MIN <= HOUR) return { lines: at(b - Math.min(b - a, s.minutes * MIN), b), note: 'About this time' };
  // up to a day and a half between syncs: the day most of it lies in. Longer: the days it may have been
  if (b - a < 36 * HOUR) return { lines: days((a + b) / 2, (a + b) / 2), note: 'Time of day not known' };
  return { lines: days(a, b), note: 'Played some time in these days' };
}

const opening = (name, what) => ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${BRAND.name}//${what}//EN`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
  `X-WR-CALNAME:${name}`, `NAME:${name}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H'];
const closed = (out) => `${[...out, 'END:VCALENDAR'].map(fold).join('\r\n')}\r\n`;

export function calendarFeed(db, now = Date.now()) {
  const since = new Date(now); since.setFullYear(since.getFullYear() - YEARS);
  const rows = db.prepare(`SELECT s.id, s.minutes, s.started_at, s.ended_at, s.window_start, s.window_end, s.basis, s.created_at, e.platform, g.title
    FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id
    WHERE s.kind = 'play' AND s.minutes > 0 AND e.excluded = 0 AND g.hidden = 0 AND s.sort_time >= ? ORDER BY s.sort_time DESC, s.id DESC LIMIT ?`).all(since.getTime(), MOST);
  const out = opening(BRAND.name, 'Play sessions');
  for (const s of rows) {
    const w = when(s);
    if (!w) continue;
    const about = [`Played ${length(s.minutes)}${place(s.platform)}`, w.note].filter(Boolean).join('\n');
    out.push('BEGIN:VEVENT', `UID:session-${s.id}@vestigo`, `DTSTAMP:${utc(s.created_at)}`, ...w.lines,
      `SUMMARY:${escape(w.lines[0].includes('VALUE=DATE') ? `${s.title} (${length(s.minutes)})` : s.title)}`,
      `DESCRIPTION:${escape(about)}`, 'TRANSP:TRANSPARENT', 'END:VEVENT'); // (transparent: play never shows you as busy)
  }
  return closed(out);
}

/**
 * The games on your wishlists that are still to come (upcoming.js), a day each. One known only by its
 * month or quarter is on that stretch's first day and says so. An event keeps its id when the date
 * moves, so calendar apps move it too.
 */
export function releasesFeed(db, now = Date.now()) {
  const out = opening(`${BRAND.name} releases`, 'Upcoming releases');
  const on = { steam: 'your Steam wishlist', vestigo: `your wishlist in ${BRAND.name}` };
  for (const r of upcomingReleases(db, now).releases) {
    const start = new Date(`${span(r.on).first}T12:00`).getTime();
    out.push('BEGIN:VEVENT', `UID:release-${r.steam_appid ? `steam-${r.steam_appid}` : `game-${r.igdb_id ?? `v${r.game_id}`}`}@vestigo`, `DTSTAMP:${utc(now)}`,
      `DTSTART;VALUE=DATE:${date(start)}`, `DTEND;VALUE=DATE:${date(dayAfter(start))}`,
      `SUMMARY:${escape(r.date_text ? `${r.title} (some time in ${r.date_text})` : `${r.title} ${r.out ? 'came out' : 'comes out'}`)}`,
      `DESCRIPTION:${escape(`On ${r.wishlists.map((w) => on[w]).join(' and ')}.${r.date_text ? ' The day is not known yet.' : ''}${r.out ? '' : ' Release dates can move.'}`)}`,
      ...(/^https:\/\/[^\s]+$/.test(r.url || '') ? [`URL:${r.url}`] : []), 'TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  return closed(out);
}
