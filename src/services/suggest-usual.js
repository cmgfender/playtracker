// How long you usually play at this time of day, so "What should I play?" can start from the time you
// likely have: from the sittings of the last months that began within two hours of now, on the same kind
// of day (a weekend begins on Friday evening). Too few of them, and nothing is said.
import { memo } from './stats.js';

const DAY = 86_400_000;
const LOOK = 180; // days
const AROUND = 2; // hours either side
const ENOUGH = 8; // sittings
const PAUSE = 30 * 60_000; // a break this short, or another game right after, is the same sitting
const CHOICES = [15, 30, 60, 120];
const LONG_FROM = 180; // minutes: from here on "a long session" says it better than two hours

const weekend = (d) => d.getDay() === 6 || (d.getDay() === 5 && d.getHours() >= 17) || (d.getDay() === 0 && d.getHours() < 20);
const partOf = (h) => (h < 5 ? 'nights' : h < 12 ? 'mornings' : h < 17 ? 'afternoons' : h < 22 ? 'evenings' : 'nights');

/** The sittings with real times: [[start, minutes]], oldest first. */
const sittings = (db, now) => memo(db, `suggest-sittings:${Math.floor(now / DAY)}`, () => {
  const out = [];
  let end = -Infinity;
  for (const s of db.prepare(`SELECT s.started_at a, s.ended_at b, s.minutes m FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE s.kind = 'play' AND s.sort_time >= ? AND s.started_at IS NOT NULL AND s.ended_at > s.started_at AND s.minutes > 0 AND e.excluded = 0 ORDER BY s.started_at`).iterate(now - LOOK * DAY)) {
    if (out.length && s.a - end <= PAUSE) out.at(-1)[1] += s.m; else out.push([s.a, s.m]);
    end = Math.max(end, s.b);
  }
  return out;
});

/** { minutes (15 | 30 | 60 | 120 | 'long'), typical (minutes), sittings, when: "weekday evenings" } or null. */
export function usualNow(db, now = Date.now()) {
  const at = new Date(now); const hour = at.getHours() + at.getMinutes() / 60; const rest = weekend(at);
  const like = [];
  for (const [start, minutes] of sittings(db, now)) {
    const d = new Date(start);
    const apart = Math.abs(d.getHours() + d.getMinutes() / 60 - hour);
    if (start <= now && weekend(d) === rest && Math.min(apart, 24 - apart) <= AROUND) like.push(minutes);
  }
  if (like.length < ENOUGH) return null;
  like.sort((a, b) => a - b);
  const n = like.length >> 1;
  const typical = Math.round(like.length % 2 ? like[n] : (like[n - 1] + like[n]) / 2);
  // the nearest choice, by how many times longer or shorter it is
  const near = CHOICES.reduce((a, b) => (Math.abs(Math.log(b / typical)) < Math.abs(Math.log(a / typical)) ? b : a));
  return { minutes: typical >= LONG_FROM ? 'long' : near, typical, sittings: like.length, when: `${rest ? 'weekend' : 'weekday'} ${partOf(at.getHours())}` };
}
