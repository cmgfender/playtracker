// The brief: Home's opening line, in words a person would use. "23 hours in the last 7 days,
// about your usual. Baldur's Gate 3 took most of it." It answers "how am I doing?" on any day of
// the week: the last seven days, today included, are set against the player's own normal week
// (the eight weeks before, or as many as have been tracked), so a Monday never opens on "0m".
//
// Tracked play only: estimated history has no days of its own. The text comes in parts, like a
// finding: strings, { b } for a figure set in bold and { g, t } for a game, linked. Hidden games count
// in the hours and are never named: widgets show these words too.

import { memo, filter, dayKey, parseDay, startOfDay, firstPlayDay } from './stats.js';
import { fmtMinutes } from '../util.js';
import { roundedDays } from './chart-minutes.js';

const DAY = 86_400_000;
const BASE_WEEKS = 8;     // the normal week: the average of up to this many weeks before the last 7 days
const MIN_BASE_DAYS = 14; // fewer tracked days before the last 7: no "usual" to compare with yet

/** "23 hours" from two hours on, else "1h 20m". */
export function hoursText(min) {
  const m = Math.round(min);
  if (m < 120) return fmtMinutes(m);
  const h = Math.round(m / 60);
  return `${h} hours`;
}

/** The last 7 days against the usual week: 'far_below' | 'below' | 'usual' | 'above' | 'far_above'. */
export function compareWord(minutes, usual) {
  if (!usual) return null;
  const r = minutes / usual;
  return r < 0.6 ? 'far_below' : r < 0.85 ? 'below' : r <= 1.15 ? 'usual' : r <= 1.5 ? 'above' : 'far_above';
}
const COMPARE_TEXT = {
  far_below: (u) => `well under your usual ${hoursText(u)}`,
  below: () => 'a bit under your usual',
  usual: () => 'about your usual',
  above: () => 'a bit over your usual',
  far_above: (u) => `well over your usual ${hoursText(u)}`,
};

/**
 * { day, minutes (last 7 days), days: [{ day, minutes }] oldest first, usual_week_minutes | null,
 *   usual_day_minutes | null, compare | null, games: [{ game_id, title, minutes }] most played first,
 *   today: { minutes, game_id?, title? }, last_played: { game_id, title, day } | null, parts, text } |
 * null when nothing has ever been tracked.
 */
export function brief(db, { now = Date.now() } = {}) {
  const today = dayKey(now);
  return memo(db, `brief:${today}`, () => {
    const first = firstPlayDay(db, { estimates: 'exclude' });
    if (!first) return null;
    const start7 = dayKey(startOfDay(now) - 6 * DAY + DAY / 2);
    const f7 = filter('p', { fromDay: start7, toDay: today, estimates: 'exclude' });
    const byDay = new Map(db.prepare(`SELECT p.day, SUM(p.minutes) m ${f7.sql} GROUP BY p.day`).all(...f7.args).map((r) => [r.day, r.m]));
    const days = roundedDays(Array.from({ length: 7 }, (_, i) => {
      const day = dayKey(parseDay(start7) + i * DAY);
      return [day, byDay.get(day) || 0];
    }));
    const minutes = days.reduce((t, d) => t + d.minutes, 0);
    const nGames = db.prepare(`SELECT COUNT(DISTINCT p.game_id) n ${f7.sql}`).get(...f7.args).n;
    const games = db.prepare(`SELECT p.game_id, g.title, SUM(p.minutes) m ${f7.sql.replace('WHERE', 'JOIN games g ON g.id = p.game_id WHERE')} AND g.hidden = 0 GROUP BY p.game_id ORDER BY m DESC LIMIT 5`)
      .all(...f7.args).map((r) => ({ game_id: r.game_id, title: r.title, minutes: Math.round(r.m) }));

    // the usual week: whole weeks between the first tracked day and the last 7 days, up to eight
    const baseEnd = parseDay(start7) - DAY;
    const baseDays = Math.min(BASE_WEEKS * 7, Math.floor((baseEnd - parseDay(first)) / DAY) + 1);
    let usualWeek = null;
    if (baseDays >= MIN_BASE_DAYS) {
      const weeks = Math.floor(baseDays / 7);
      const fb = filter('p', { fromDay: dayKey(baseEnd - (weeks * 7 - 1) * DAY), toDay: dayKey(baseEnd), estimates: 'exclude' });
      usualWeek = Math.round((db.prepare(`SELECT SUM(p.minutes) m ${fb.sql}`).get(...fb.args).m || 0) / weeks);
    }
    const compare = minutes ? compareWord(minutes, usualWeek) : null;

    const ft = filter('p', { fromDay: today, toDay: today, estimates: 'exclude' });
    const t = db.prepare(`SELECT p.game_id, g.title, g.hidden, SUM(p.minutes) m ${ft.sql.replace('WHERE', 'JOIN games g ON g.id = p.game_id WHERE')} GROUP BY p.game_id ORDER BY m DESC`).all(...ft.args);
    const now1 = t.find((r) => !r.hidden);
    const todayOut = { minutes: days.at(-1).minutes, ...(now1 ? { game_id: now1.game_id, title: now1.title } : {}) };

    const fl = filter('p', { estimates: 'exclude' });
    const lp = db.prepare(`SELECT p.game_id, g.title, p.day ${fl.sql.replace('WHERE', 'JOIN games g ON g.id = p.game_id WHERE')} AND g.hidden = 0 ORDER BY p.day DESC LIMIT 1`).get(...fl.args);
    if (lp) Object.assign(lp, lastOf(db, lp.day) || {});
    const lastPlayed = lp ? { game_id: lp.game_id, title: lp.title, day: lp.day } : null;

    const parts = sentence({ minutes, usualWeek, compare, games, nGames, lastPlayed, today, todayMinutes: todayOut.minutes });
    const lastYear = weekLastYear(db, start7, today);
    return {
      day: today, minutes, days,
      usual_week_minutes: usualWeek, usual_day_minutes: usualWeek == null ? null : Math.round(usualWeek / 7), compare,
      games_played: nGames, games, today: todayOut, last_played: lastPlayed,
      parts, text: textOf(parts),
      // the same words with no "about your usual", for who turned comparisons off
      plain_parts: compare ? sentence({ minutes, usualWeek, compare: null, games, nGames, lastPlayed, today }) : parts,
      last_year: lastYear,
    };
  });
}

/** Of the games played that day, the one played last: the game Sessions, /widget and the widgets put first. */
const lastOf = (db, day) => db.prepare(`SELECT g.id game_id, g.title FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id
  WHERE s.kind = 'play' AND e.excluded = 0 AND g.hidden = 0 AND s.sort_time >= ? AND s.sort_time < ? ORDER BY s.sort_time DESC, s.id DESC LIMIT 1`)
  .get(startOfDay(parseDay(day)), startOfDay(parseDay(day) + DAY));

/** "45 days ago", "14 months ago", "about 5 years ago" */
function agoText(days) {
  if (days < 60) return `${days} days ago`;
  // (60 days are 1.97 months, 730 days 1.998 years: as the pages count, that is one)
  const [n, unit, about] = days < 730 ? [Math.floor(days / 30.44), 'month', ''] : [Math.floor(days / 365.25), 'year', 'about '];
  return `${about}${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

/**
 * This week last year: the same seven days a year back, when one game held an hour or more of them.
 * Estimated history counts (it is the only record of many past years), and is said with "about".
 * { from, to, minutes, game_id, title, game_minutes, estimated, parts } | null
 */
function weekLastYear(db, from, to) {
  // the same seven days a year back: the end day a year back, and the six before it (a week that holds
  // Feb 29 a year back, or this year, is still seven days)
  const back1 = (k) => `${Number(k.slice(0, 4)) - 1}${k.slice(4)}`.replace(/-02-29$/, '-02-28');
  const span = Math.round((parseDay(to) - parseDay(from)) / 86_400_000);
  const minus = (k, n) => { const [y, m, d] = k.split('-').map(Number); return dayKey(new Date(y, m - 1, d - n, 12).getTime()); };
  const back = (k) => (k === from ? minus(back1(to), span) : back1(k));
  const f = filter('p', { fromDay: back(from), toDay: back(to) });
  const top = db.prepare(`SELECT p.game_id, g.title, SUM(p.minutes) m, SUM(p.minutes * p.estimated) e ${f.sql.replace('WHERE', 'JOIN games g ON g.id = p.game_id WHERE')} AND g.hidden = 0 GROUP BY p.game_id ORDER BY m DESC, p.game_id LIMIT 1`).get(...f.args);
  if (!top || top.m < 60) return null;
  const all = db.prepare(`SELECT SUM(p.minutes) m ${f.sql}`).get(...f.args).m || 0;
  const estimated = top.e * 2 >= top.m;
  const h = Math.round(top.m / 60);
  const parts = ['This week last year you were ', all > 0 && top.m / all >= 0.5 ? 'deep in ' : 'playing ', { g: top.game_id, t: top.title }, ' (', { b: `${estimated ? 'about ' : ''}${h} hour${h === 1 ? '' : 's'}` }, ').'];
  return { from: back(from), to: back(to), minutes: Math.round(all), game_id: top.game_id, title: top.title, game_minutes: Math.round(top.m), estimated, parts };
}

/** Parts as plain text. */
export const textOf = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.b ?? p.t)).join('');

/** The brief's words, in parts. */
function sentence({ minutes, usualWeek, compare, games, nGames, lastPlayed, today }) {
  if (!minutes) {
    if (!lastPlayed) return ['Nothing played in the last 7 days.']; // (only hidden games were, before)
    const ago = Math.round((parseDay(today) - parseDay(lastPlayed.day)) / DAY);
    return ['Nothing played in the last 7 days. The last time was ', { g: lastPlayed.game_id, t: lastPlayed.title }, `, ${agoText(ago)}.`];
  }
  const out = [{ b: hoursText(minutes) }, ' in the last 7 days'];
  out.push(compare ? `, ${COMPARE_TEXT[compare](usualWeek)}. ` : '. ');
  const [a, b] = games;
  if (!a) return [out[0], compare ? `${out[1]}, ${COMPARE_TEXT[compare](usualWeek)}.` : `${out[1]}.`]; // (hidden games only)
  if (nGames === 1) out.push('All of it ', { g: a.game_id, t: a.title }, '.');
  else if (a.minutes / minutes >= 0.5) out.push({ g: a.game_id, t: a.title }, ' took most of it.');
  else if (b && (a.minutes + b.minutes) / minutes >= 0.6) out.push('Mostly ', { g: a.game_id, t: a.title }, ' and ', { g: b.game_id, t: b.title }, '.');
  else out.push(`${nGames} games, `, { g: a.game_id, t: a.title }, ' the most.');
  return out;
}
