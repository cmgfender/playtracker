// Play sessions as a calendar (iCalendar, RFC 5545), for the private link of Settings › API tokens.
// A session with a time is an event at that time; one known only by its day, or by the stretch
// between two syncs, is an all-day event: a clock time would be made up. Notes stay out, since a
// calendar app may keep its copy on someone else's server.
import { dayKey } from './stats.js';
import { BRAND } from '../brand.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const YEARS = 2;
const MOST = 10_000; // the newest ones, for a library with more sessions than that in two years
const PLATFORM = { __proto__: null, steam: 'Steam', xbox: 'Xbox', psn: 'PlayStation', nintendo: 'Nintendo Switch', switch: 'Nintendo Switch', epic: 'Epic', gog: 'GOG' };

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

export function calendarFeed(db, now = Date.now()) {
  const since = new Date(now); since.setFullYear(since.getFullYear() - YEARS);
  const rows = db.prepare(`SELECT s.id, s.minutes, s.started_at, s.ended_at, s.window_start, s.window_end, s.basis, s.created_at, e.platform, g.title
    FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id
    WHERE s.kind = 'play' AND s.minutes > 0 AND e.excluded = 0 AND g.hidden = 0 AND s.sort_time >= ? ORDER BY s.sort_time DESC, s.id DESC LIMIT ?`).all(since.getTime(), MOST);
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${BRAND.name}//Play sessions//EN`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${BRAND.name}`, `NAME:${BRAND.name}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H'];
  for (const s of rows) {
    const w = when(s);
    if (!w) continue;
    const about = [`Played ${length(s.minutes)}${PLATFORM[s.platform] ? ` on ${PLATFORM[s.platform]}` : ''}`, w.note].filter(Boolean).join('\n');
    out.push('BEGIN:VEVENT', `UID:session-${s.id}@vestigo`, `DTSTAMP:${utc(s.created_at)}`, ...w.lines,
      `SUMMARY:${escape(w.lines[0].includes('VALUE=DATE') ? `${s.title} (${length(s.minutes)})` : s.title)}`,
      `DESCRIPTION:${escape(about)}`, 'TRANSP:TRANSPARENT', 'END:VEVENT'); // (transparent: play never shows you as busy)
  }
  out.push('END:VCALENDAR');
  return `${out.map(fold).join('\r\n')}\r\n`;
}
