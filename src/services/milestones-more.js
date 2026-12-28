// Milestones about how you play, next to the round numbers in milestones.js: games finished, many
// games in a year or a day, one game over many years, coming back after years, weeks in a row, a big
// day, a year with play in every month, and games completed in one year; then the busiest weeks and
// months, the games you keep going back to, the ones you gave fifty hours, and the dates of the calendar.
//
// They say more than an hour count does, so they ask more of the evidence: play known only by an
// estimate spread over a window (play_days.basis 4) is left out, as it would put a game in years it was
// never opened in, and what is said of one day needs play known to that day.
import { statementRows } from '../util.js';
import { dayKey, playMemo } from './stats.js';

const DAY = 86_400_000;
const KNOWN = 3; // play_days.basis up to here rests on tracking, an import, an unlock or your own dates
const EXACT = 1; // ... and up to here is known to the day
const REGULAR = 10; // days of play that make a game one you go back to
const DEEP = 50 * 60; // minutes
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "2025-03" -> "March 2025" */
const monthName = (month) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/** The weeks since 1970 a day (YYYY-MM-DD) is in, Monday first. */
const weekOf = (day) => Math.floor((Date.parse(`${day}T00:00Z`) / DAY + 3) / 7);

/** Every game ever finished, with the day as precisely as you said it: [{ id, on: YYYY[-MM[-DD]] | null }]. The same games as everFinishedIds. */
export const finishedGames = (db) => db.prepare(`SELECT id, COALESCE(beaten_on, completed_on) \`on\` FROM games
  WHERE status IN ('beaten', 'completed') OR beaten_on IS NOT NULL OR completed_on IS NOT NULL ORDER BY id`).all();

// A missing sync can put a share on a day that also has timed play, even for the
// same game. Match the groups in dayRows so only the uncertain minutes come out.
const groupKey = (game, platform, basis) => `${game}:${basis}:${platform}`;
const sharedMinutes = (db) => playMemo(db, 'milestone-shared-minutes', () => {
  const days = new Map();
  const shares = db.prepare(`SELECT p.day, p.game_id, p.platform, p.basis, SUM(p.minutes) minutes
    FROM sessions s CROSS JOIN play_days p INDEXED BY play_days_session ON p.session_id = s.id
    WHERE s.basis IN ('gap', 'spread') AND p.excluded = 0 AND p.estimated = 0
    GROUP BY p.day, p.game_id, p.platform, p.basis`);
  for (const r of statementRows(shares)) {
    let day = days.get(r.day);
    if (!day) days.set(r.day, day = { minutes: 0, groups: new Map() });
    day.minutes += r.minutes;
    day.groups.set(groupKey(r.game_id, r.platform, r.basis), r.minutes);
  }
  return days;
});

/**
 * @param rows the days of play, oldest first, as columns (dayRows in milestones.js)
 * @param tracked [[day, minutes]] of tracked play, oldest first
 * @param done [[game id, when]] of the games with every achievement or the platinum, oldest first
 * @param lifeGame game id -> all its minutes, undated history too
 * @param tools { MARKS, titles, gameRef, at, when, hit, ahead, topMark } of the career being worked out
 */
export function moreMilestones(db, { rows, tracked, done, finished, lifeGame, today }, { MARKS, titles, gameRef, at, when, hit, ahead, topMark }) {
  const thisYear = today.slice(0, 4);

  // ---- one pass over the days of play: the games of each year and day, the years of each game
  const shared = sharedMinutes(db);
  const seenYear = new Int32Array(rows.games.length); // the last year each game was counted in
  const years = new Int32Array(rows.games.length);
  const last = new Int32Array(rows.games.length).fill(-1); // the row's day it was last played on
  const previous = new Int32Array(rows.games.length); // the last distinct day before the current one
  const seenDay = new Int32Array(rows.games.length).fill(-1);
  const inYear = new Map();
  const seenMonth = new Int32Array(rows.games.length).fill(-1);
  const daysOf = new Int32Array(rows.games.length); // the days each game was played on
  const minutesOf = new Float64Array(rows.games.length);
  let month = -1; let monthGames = 0; let mostInMonth = 0; let regulars = 0; let deep = 0; const deepIds = new Set();
  let on = -1; let year = 0; let games = 0; let dayGames = 0; let mostInDay = 0; let away = 0; let shares;
  for (let i = 0; i < rows.length; i++) {
    const g = rows.game[i];
    if (rows.day[i] !== on) {
      on = rows.day[i];
      const day = rows.days[on]; const y = Number(day.slice(0, 4));
      if (y !== year) { year = y; games = inYear.get(y) || 0; }
      dayGames = 0; shares = shared.get(day)?.groups;
      const mo = y * 12 + Number(day.slice(5, 7)) - 1;
      if (mo !== month) { month = mo; monthGames = 0; }
    }
    const had = minutesOf[g]; minutesOf[g] += rows.m[i];
    if (had < DEEP - 1e-6 && minutesOf[g] >= DEEP - 1e-6) {
      const id = rows.games[g]; deepIds.add(id);
      if (MARKS.deep.includes(++deep)) hit('deep', deep, when(i), deep === 1 ? titles.get(id) : null, deep === 1 ? gameRef(id) : {});
    }
    // All copies on a day share one previous day. A gap can interrupt an absence
    // without proving the date of the return, even when that copy sorts first.
    if (last[g] !== on) { previous[g] = last[g]; last[g] = on; }
    if (rows.basis[i] > KNOWN) continue;
    if (seenYear[g] !== year) {
      seenYear[g] = year;
      inYear.set(year, ++games);
      if (MARKS.year_games.includes(games)) hit('year_games', games, when(i), String(year));
      if (MARKS.game_years.includes(++years[g])) { const id = rows.games[g]; hit('game_years', years[g], when(i), titles.get(id), gameRef(id)); }
    }
    if (rows.basis[i] > EXACT) continue;
    // (nearly every time the game was played this year or last: too soon for any mark, so no dates to work out)
    if (shares && rows.m[i] <= (shares.get(groupKey(rows.games[g], rows.plats[rows.plat[i]], rows.basis[i])) || 0) + 1e-6) continue;
    if (seenDay[g] === on && year - Number(rows.days[before].slice(0, 4)) >= MARKS.comeback[0]) continue;
    const before = previous[g];
    if (before >= 0) {
      const then = rows.days[before];
      const elapsed = year - Number(then.slice(0, 4));
      // Compare calendar anniversaries. February 29 reaches its anniversary on March 1 in other years.
      if (elapsed >= MARKS.comeback[0] && elapsed > away) {
        const full = elapsed - Number(rows.days[on].slice(5) < then.slice(5));
        const gap = topMark('comeback', away, full);
        if (gap) { const id = rows.games[g]; hit('comeback', gap, when(i), titles.get(id), gameRef(id)); away = gap; }
      }
    }
    if (seenMonth[g] !== month) {
      seenMonth[g] = month;
      if (++monthGames > mostInMonth) { mostInMonth = monthGames; if (MARKS.month_games.includes(monthGames)) hit('month_games', monthGames, when(i), monthName(rows.days[on])); }
    }
    seenDay[g] = on;
    if (++daysOf[g] === REGULAR && MARKS.regulars.includes(++regulars)) hit('regulars', regulars, when(i));
    if (++dayGames > mostInDay) { mostInDay = dayGames; if (MARKS.day_games.includes(dayGames)) hit('day_games', dayGames, when(i)); }
  }
  // (a game with fifty hours only undated history knows of: it counts, on no known day)
  const dated50 = deep;
  for (const [id, m] of lifeGame) if (m >= DEEP - 1e-6 && titles.has(id)) deepIds.add(id);
  for (const v of MARKS.deep) if (v > dated50 && v <= deepIds.size) hit('deep', v, null);
  if (deepIds.size) ahead('deep', deepIds.size);
  if (regulars) ahead('regulars', regulars);
  // (a month or a week still going has something ahead only while it can beat the best so far)
  const beats = (kind, current, best) => current > 0 && MARKS[kind].find((v) => v > current) > best;
  if (month === Number(thisYear) * 12 + Number(today.slice(5, 7)) - 1 && beats('month_games', monthGames, mostInMonth)) ahead('month_games', monthGames, monthName(today));
  if (inYear.get(Number(thisYear))) ahead('year_games', inYear.get(Number(thisYear)), thisYear);

  // ---- tracked days: weeks in a row, the biggest day, years with play in every month
  let week = null; let run = 0; let longest = 0; let biggest = 0; let full = 0; let inMonth = ''; let months = 0;
  let weekMinutes = 0; let bestWeek = 0; let monthMinutes = 0; let bestMonth = 0; const dates = new Set();
  for (const [day, trackedMinutes] of tracked) {
    // Streaks still use the platform's daily shares. A date or an hour total needs firmer evidence.
    const minutes = Math.max(0, trackedMinutes - (shared.get(day)?.minutes || 0));
    const w = weekOf(day);
    if (w !== week) {
      run = week != null && w === week + 1 ? run + 1 : 1;
      week = w; weekMinutes = 0;
      if (run > longest) { longest = run; if (MARKS.weeks.includes(run)) hit('weeks', run, at(day, 'day', 'tracked')); }
    }
    if (minutes / 60 + 1e-6 >= MARKS.big_day[0]) {
      const h = topMark('big_day', biggest, minutes / 60 + 1e-6);
      if (h) { hit('big_day', h, at(day, 'day', 'tracked')); biggest = h; }
    }
    const m = day.slice(0, 7);
    if (m !== inMonth) {
      months = m.slice(0, 4) === inMonth.slice(0, 4) ? months + 1 : 1;
      inMonth = m; monthMinutes = 0;
      if (months === 12 && MARKS.full_years.includes(++full)) hit('full_years', full, at(day, 'day', 'tracked'), full === 1 ? m.slice(0, 4) : null);
    }
    if (minutes >= 1 - 1e-6 && !dates.has(day.slice(5))) { dates.add(day.slice(5)); if (MARKS.dates.includes(dates.size)) hit('dates', dates.size, at(day, 'day', 'tracked')); }
    weekMinutes += minutes; monthMinutes += minutes;
    const wh = topMark('week_hours', bestWeek, weekMinutes / 60 + 1e-6);
    if (wh) { hit('week_hours', wh, at(day, 'day', 'tracked')); bestWeek = wh; }
    const mh = topMark('month_hours', bestMonth, monthMinutes / 60 + 1e-6);
    if (mh) { hit('month_hours', mh, at(day, 'day', 'tracked'), monthName(m)); bestMonth = mh; }
  }
  if (dates.size) ahead('dates', dates.size);
  if (week === weekOf(today) && beats('week_hours', weekMinutes / 60, bestWeek)) ahead('week_hours', weekMinutes / 60);
  if (inMonth === today.slice(0, 7) && beats('month_hours', monthMinutes / 60, bestMonth)) ahead('month_hours', monthMinutes / 60, monthName(today));
  // (a run still going: play this week or the last)
  if (run >= 2 && run === longest && weekOf(today) - week <= 1) ahead('weeks', run);

  // ---- finished: every game you beat, and those with every achievement in one year
  const dated = finished.filter((f) => f.on && titles.has(f.id)).sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : a.id - b.id));
  const known = finished.filter((f) => titles.has(f.id)).length;
  for (const v of MARKS.beaten) {
    if (v > known) break;
    const f = dated[v - 1];
    const w = f && at(`${f.on}-01-01`.slice(0, 10), ['year', 'month', 'day'][(f.on.length - 4) / 3], 'marked');
    hit('beaten', v, w || null, v === 1 && f ? titles.get(f.id) : null, v === 1 && f ? gameRef(f.id) : {});
  }
  if (known) ahead('beaten', known);
  const beatenIn = new Map(); let mostBeaten = 0;
  for (const f of dated) {
    if (f.on > today) break;
    const w = at(`${f.on}-01-01`.slice(0, 10), ['year', 'month', 'day'][(f.on.length - 4) / 3], 'marked');
    const y = f.on.slice(0, 4); const n = (beatenIn.get(y) || 0) + 1; beatenIn.set(y, n);
    if (MARKS.year_beaten.includes(n)) hit('year_beaten', n, w, y);
    if (f.on.length < 7) continue;
    const mo = f.on.slice(0, 7); const k = (beatenIn.get(mo) || 0) + 1; beatenIn.set(mo, k);
    if (k > mostBeaten) { mostBeaten = k; if (MARKS.month_beaten.includes(k)) hit('month_beaten', k, w, monthName(mo)); }
  }
  if (beatenIn.get(thisYear)) ahead('year_beaten', beatenIn.get(thisYear), thisYear);
  if (beats('month_beaten', beatenIn.get(today.slice(0, 7)) || 0, mostBeaten)) ahead('month_beaten', beatenIn.get(today.slice(0, 7)), monthName(today));
  const perYear = new Map();
  for (const [, t] of done) {
    const day = dayKey(t); const y = day.slice(0, 4); const n = (perYear.get(y) || 0) + 1;
    perYear.set(y, n);
    if (MARKS.year_completions.includes(n)) hit('year_completions', n, at(day, 'day', 'unlock'), y);
  }
  if (perYear.get(thisYear)) ahead('year_completions', perYear.get(thisYear), thisYear);
}
