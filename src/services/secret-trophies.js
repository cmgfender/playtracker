// Personal discoveries live alongside the milestone shelves. Each one has
// two clues. Its name and the games behind it only leave here once earned.
import { statementRows } from '../util.js';
import { addDays, dayKey, memo, parseDay } from './stats.js';

const deck = [
  ['leap', 'Bonus level', 'An extra square on the calendar.', 'Play on February 29.', d => d.endsWith('-02-29')],
  ['lucky', 'Lucky thirteen', 'Some people would stay home today.', 'Play on a Friday the 13th.', d => d.endsWith('-13') && new Date(parseDay(d)).getDay() === 5],
  ['halloween', 'Trick or cheat', 'A night for masks and extra lives.', 'Play on October 31.', d => d.endsWith('-10-31')],
  ['year', 'Save across years', 'One session. Two calendars.', 'Keep a timed session going across midnight on New Year’s Eve.', d => d.endsWith('-12-31')],
  ['midnight', 'One more turn', 'Tomorrow arrived before you put it down.', 'Play through midnight in one timed session.'],
  ['breakfast', 'Before breakfast', 'The early bird gets the controller.', 'Start a timed session at or after 5 am and before 7 am.'],
  ['split', 'Double shift', 'The same world before breakfast and after dinner.', 'Start the same game before 9 am and again at or after 8 pm on one day.'],
  ['mirror', 'Twice upon a time', 'Your clock has a favourite minute.', 'Start the same game at the same hour and minute on two different days.'],
  ['sampler', 'Arcade hopper', 'Five worlds, one ticket.', 'Start sessions in five different games on the same day.'],
  ['alphabet', 'From A to Z', 'At opposite ends of the shelf.', 'Play a game starting with A and one starting with Z on the same day.'],
  ['echo', 'Triple letter score', 'The same letter opens three doors.', 'Play three different games whose titles start with the same letter on one day.'],
  ['return', 'Back to the save', 'An old save survived a trip around the sun.', 'Play the same game on the same date in two different years.'],
  ['tradition', 'A tradition', 'Your calendar knows when you’ll be back.', 'Play the same game in the same month three years in a row.'],
  ['weekdays', 'Seven save slots', 'A slot for every day of the week.', 'Play one game on all seven days of the week. Any weeks count.'],
  ['weekend', 'Saturday regular', 'The weekend has a standing appointment.', 'Play the same game on three consecutive Saturdays.'],
  ['bookends', 'Start to finish', 'The opening scene and the credits share a page.', 'Have the same exact date for starting and beating a game.'],
  ['journey', 'The long way home', 'Some endings wait years for you.', 'Beat a game at least five years after its recorded start date.'],
  ['encore', 'The last one percent', 'You saw the ending. There was still more to do.', 'Reach 100% at least a year after beating the game.'],
  ['double', 'Double feature', 'Two sets of credits before the day is out.', 'Beat two different games on the same date.'],
  ['goodbyes', 'Three goodbyes', 'A busy week for endings.', 'Beat three different games within seven calendar days.'],
];

const fullDay = d => /^\d{4}-\d\d-\d\d$/.test(d) && dayKey(parseDay(d)) === d;
const anniversary = (day, years) => String(Number(day.slice(0, 4)) + years) + day.slice(4);
const ago = (day, n) => dayKey(addDays(parseDay(day), -n));
const clock = t => {
  const d = new Date(t);
  return d.getHours() * 60 + d.getMinutes();
};
const clockText = minute => `${Math.floor(minute / 60) % 12 || 12}:${String(minute % 60).padStart(2, '0')} ${minute < 720 ? 'am' : 'pm'}`;

export function secretTrophies(db, now = Date.now()) {
  const today = dayKey(now);
  // A dated session entered just ahead of the clock must become eligible
  // when it ends, even without another write.
  return memo(db, 'secret-trophies:' + today, () => collect(db, now, today),
    { valid: result => now >= result.at && (result.next == null || now < result.next) }).deck;
}

function collect(db, now, today) {
  const won = new Map(), near = new Map();
  const earn = (key, day, ids, note, since) => {
    if (!won.has(key) || won.get(key).day > day) won.set(key, { day, ids, note, since });
  };
  const close = (key, day) => {
    if (!near.has(key) || near.get(key) < day) near.set(key, day);
  };
  let next = null;
  const perGame = new Map();
  let group;
  // Sort by the start of the evidence, never by sync, insert or edit order.
  const sessions = db.prepare(`SELECT e.game_id id, g.title,
    CASE WHEN s.confidence = 'exact' AND s.ended_at > s.started_at
      AND abs(s.ended_at - s.started_at - s.minutes * 60000) < 60000 THEN s.started_at END precise,
    s.window_start, s.window_end, s.ended_at
    FROM sessions s JOIN entries e ON e.id=s.entry_id JOIN games g ON g.id=e.game_id
    WHERE s.kind='play' AND s.minutes > 0 AND s.source != 'inferred' AND COALESCE(s.basis, '') != 'gap'
      AND e.excluded=0 AND g.hidden=0
    ORDER BY COALESCE(precise, s.window_start), s.id`);
  for (const row of statementRows(sessions)) {
    const { id, title, precise } = row;
    const a = precise ?? row.window_start;
    const b = precise != null ? row.ended_at : row.window_end;
    if (a == null || b == null || b <= a) continue;
    if (b > now) { next = Math.min(next ?? b, b); continue; }
    const day = dayKey(a);
    const last = dayKey(b - 1);
    // A sync window proves a play day only if all its minutes fit on it.
    if (precise == null && day !== last) continue;
    if (group?.day !== day) {
      group = { day, games: new Set(), initials: new Map(), weekday: new Date(a).getDay() };
    }
    const { games, initials, weekday } = group;
    if (!games.has(id)) {
      games.add(id);
      if (games.size === 4) close('sampler', day);
      if (games.size === 5) earn('sampler', day, [...games], 'You visited five games in a single day.');
      const initial = title.trim().match(/^\p{L}/u)?.[0].toUpperCase();
      if (initial) {
        if (!initials.has(initial)) initials.set(initial, []);
        const same = initials.get(initial);
        same.push(id);
        if (same.length === 2) close('echo', day);
        if (same.length === 3) earn('echo', day, same.slice(), `Three games starting with ${initial} in a single day.`);
        if (initials.has('A') && initials.has('Z')) earn('alphabet', day, [initials.get('A')[0], initials.get('Z')[0]], 'You played both ends of the alphabet on one day.');
      }
      const date = day.slice(5);
      if (date === '02-29') earn('leap', day, [id], 'You played on the extra day of a leap year.');
      if (date === '10-31') earn('halloween', day, [id], 'You played on Halloween.');
      if (weekday === 5 && date.endsWith('-13')) earn('lucky', day, [id], 'You played on Friday the 13th.');
    }
    if (!perGame.has(id)) perGame.set(id, { dates: new Map(), months: new Set(), week: new Set(), times: new Map() });
    const history = perGame.get(id);
    if (history.day !== day) {
      history.day = day;
      const date = day.slice(5);
      if (history.dates.has(date)) earn('return', day, [id], 'You played on the same calendar date in different years.', history.dates.get(date));
      else history.dates.set(date, day);
      const lastYear = anniversary(day, -1).slice(0, 7);
      const twoYearsAgo = anniversary(day, -2).slice(0, 7);
      if (history.months.has(lastYear)) {
        if (history.months.has(twoYearsAgo)) earn('tradition', day, [id], 'You came back in the same month three years running.');
        else close('tradition', day);
      }
      history.months.add(day.slice(0, 7));
      if (!history.week.has(weekday)) {
        history.week.add(weekday);
        if (history.week.size === 6) close('weekdays', day);
        if (history.week.size === 7) earn('weekdays', day, [id], 'You’ve played this game on every day of the week.');
      }
      if (weekday === 6) {
        history.run = history.saturday === ago(day, 7) ? history.run + 1 : 1;
        history.saturday = day;
        if (history.run === 2) close('weekend', day);
        if (history.run === 3) earn('weekend', day, [id], 'Three Saturdays in a row, the same game.', ago(day, 14));
      }
    }
    if (precise == null) continue;
    const minute = clock(a);
    if (day !== last) {
      if (day.slice(0, 4) !== last.slice(0, 4)) earn('year', `${Number(day.slice(0, 4)) + 1}-01-01`, [id], 'The year changed while you were playing.', day);
      earn('midnight', dayKey(addDays(a, 1)), [id], 'You kept playing past midnight.', day);
    }
    if (minute >= 300 && minute < 420) earn('breakfast', day, [id], `Your session began at ${clockText(minute)}.`);
    if (minute < 540) history.morning = day;
    if (minute >= 1200 && history.morning === day) earn('split', day, [id], 'You started before 9 am and came back at or after 8 pm.');
    const first = history.times.get(minute);
    if (!first) history.times.set(minute, day);
    else if (first !== day) earn('mirror', day, [id], `Both sessions began at ${clockText(minute)}.`, first);
  }

  const finishes = db.prepare(`SELECT id,started_on,beaten_on,completed_on FROM games g
    WHERE hidden=0 AND length(beaten_on)=10 AND beaten_on<=?
      AND EXISTS (SELECT 1 FROM entries e WHERE e.game_id=g.id AND e.excluded=0)
    ORDER BY beaten_on, id`);
  const recent = [];
  for (const { id, started_on: start, beaten_on: day, completed_on: done } of statementRows(finishes, today)) {
    if (!fullDay(day)) continue;
    if (start === day) earn('bookends', day, [id], 'You started and beat this game on the same day.');
    if (fullDay(start) && anniversary(start, 5) <= day) earn('journey', day, [id], 'At least five years passed between starting and beating this game.', start);
    if (fullDay(done) && done <= today && anniversary(day, 1) <= done) earn('encore', done, [id], 'You reached 100% at least a year after beating this game.', day);
    if (recent.at(-1)?.day === day) earn('double', day, [recent.at(-1).id, id], 'You beat both games on the same day.');
    while (recent.length && recent[0].day < ago(day, 6)) recent.shift();
    recent.push({ day, id });
    if (recent.length === 2) close('goodbyes', day);
    if (recent.length === 3) {
      earn('goodbyes', day, recent.map(x => x.id), 'You beat three games in seven days.', recent[0].day);
      recent.shift();
    }
  }
  const found = [], hints = [];
  const details = db.prepare('SELECT id, title, cover_url FROM games WHERE id=? AND hidden=0');
  for (const [id, name, hint, clue, occasion] of deck) {
    const award = won.get(id);
    if (!award) {
      hints.push({ hint, clue, today: !!occasion?.(today), close: near.get(id) || null });
      continue;
    }
    const { day, ids, since, note } = award;
    found.push({ id, name, day, since: since || null, note, games: ids.map(i => details.get(i)) });
  }
  found.sort((a, b) => b.day.localeCompare(a.day));
  hints.sort((a, b) => Number(b.today) - Number(a.today) || (b.close || '').localeCompare(a.close || ''));
  return { at: now, next, deck: { found, hints } };
}
