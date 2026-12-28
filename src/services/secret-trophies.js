// Personal discoveries live alongside the milestone shelves. Each one has
// two clues. Its name and the games behind it only leave here once earned.
import { scanRows, statementRows } from '../util.js';
import { Columns } from './columns.js';
import { addDays, dayKey, libraryMemo, nextDay, parseDay, sittingParts, startOfDay } from './stats.js';
import { calendar, collections } from './secret-cards.js';
import { titlePatterns } from './secret-titles.js';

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
  let result, after = '';
  do {
    result = libraryMemo(db, 'secret-trophies:' + today + after, () => collect(db, now, today));
    after = ':' + result.next;
  } while (result.next != null && now >= result.next);
  // (a clock set back: an answer worked out later may know of a session that has not ended yet)
  return (now < result.at ? collect(db, now, today) : result).deck;
}

const monthNumber = day => Number(day.slice(0,4)) * 12 + Number(day.slice(5,7)) - 1;
const lastOfMonth = day => ago(day, -1).endsWith('-01');
// Interleave themes in the first hand while still giving seasonal clues
// and near misses priority when we sort the remaining cards.
const deck = Object.entries(collections).flatMap(([theme, cards]) =>
  cards.map(([id,name,hint,clue,occasion], index) => ({id,name,hint,clue,occasion,theme,index})))
  .sort((a,b) => a.index-b.index);

function collect(db, now, today) {
  const won = new Map(), near = new Map();
  const earn = (key, day, ids, note, since) => {
    if (!won.has(key) || won.get(key).day > day) won.set(key, { day, ids, note, since });
  };
  const close = (key, day) => {
    if (!near.has(key) || near.get(key) < day) near.set(key, day);
  };
  const next = playStories(db, now, earn, close);
  finishStories(db, today, earn, close);
  const found = [], hints = [];
  const details = db.prepare('SELECT id, title, cover_url FROM games WHERE id=? AND hidden=0');
  const games = new Map();
  function game(id) {
    if (!games.has(id)) games.set(id, details.get(id));
    return games.get(id);
  }
  for (const {id, name, hint, clue, occasion, theme} of deck) {
    const award = won.get(id);
    if (!award) {
      hints.push({ theme, hint, clue, today: !!occasion?.(today), close: near.get(id) || null });
      continue;
    }
    const { day, ids, since, note } = award;
    found.push({ id, theme, name, day, since: since || null, note, games: ids.map(game) });
  }
  found.sort((a, b) => b.day.localeCompare(a.day));
  hints.sort((a, b) => Number(b.today) - Number(a.today) || (b.close || '').localeCompare(a.close || ''));
  return { at: now, next, deck: { found, hints } };
}

const SITTING = { entry: 'int', id: 'int', a: 'num', b: 'num', minutes: 'num', exact: 'int' };
/**
 * Every sitting a story can be told of, by when its evidence starts (never by sync, insert or edit order): from `a`
 * to `b`, `exact` when those are its own times and not a sync's. In one or two lists, those of before the last few
 * months kept while they stand: a big library has tens of thousands, and reading them was most of the work.
 */
const sittings = (db) => sittingParts(db, 'story-sittings', (from, to) => new Columns(SITTING, scanRows(db, `SELECT * FROM (
    SELECT s.entry_id entry, s.id, s.minutes, ${EXACT} exact, CASE WHEN ${EXACT} THEN s.started_at ELSE s.window_start END a, CASE WHEN ${EXACT} THEN s.ended_at ELSE s.window_end END b
    FROM sessions s ${from == null ? 'NOT INDEXED' : ''} JOIN entries e ON e.id=s.entry_id
    WHERE s.kind='play' AND s.minutes > 0 AND s.source != 'inferred' AND COALESCE(s.basis, '') != 'gap' AND e.excluded=0
      ${from == null ? '' : `AND s.sort_time >= ${from}`} ${to == null ? '' : `AND s.sort_time < ${to}`})
  WHERE b > a ORDER BY a, id`)));
const EXACT = `(s.confidence IS 'exact' AND s.started_at IS NOT NULL AND s.ended_at IS NOT NULL AND s.ended_at > s.started_at
  AND abs(s.ended_at - s.started_at - s.minutes * 60000) < 60000)`;

/** Those lists gone through as one, in order: calls `each(list, n)`. */
function inOrder(lists, each) {
  const [x, y] = lists;
  if (!y) { for (let n = 0; n < x.length; n++) each(0, n); return; }
  const [xa, xi, ya, yi] = [x.field('a'), x.field('id'), y.field('a'), y.field('id')];
  let i = 0;
  for (let n = 0; n < y.length; n++) {
    const a = ya(n);
    while (i < x.length && (xa(i) < a || (xa(i) === a && xi(i) < yi(n)))) each(0, i++);
    each(1, n);
  }
  while (i < x.length) each(0, i++);
}

function playStories(db, now, earn, close) {
  let next = null;
  const perGame = new Map();
  let group, yesterday;
  // Wait until every session on a day has been read before calling it a
  // solo day. Keep just the previous two solo days for the weekend story.
  const solos = [];
  function finishDay() {
    if (!group) return;
    const { day, games, weekday } = group;
    if (games.size !== 1 || !yesterday) solos.length = 0;
    if (games.size !== 1) return;
    solos.push({day, id:games.values().next().value});
    if (solos.length < 3) return;
    const ids = solos.map(x => x.id);
    if (new Set(ids).size === 3) {
      earn('solo', day, ids, 'A different game had each of three days to itself.', solos[0].day);
      if (weekday === 0) earn('tour', day, ids, 'One game on Friday, a second on Saturday and a third on Sunday.', solos[0].day);
    }
    solos.shift();
  }
  const games = new Map(); // copy -> its game
  for (const row of statementRows(db.prepare('SELECT e.id entry, g.id, g.title, g.completed_on done FROM entries e JOIN games g ON g.id=e.game_id WHERE e.excluded=0 AND g.hidden=0'))) games.set(row.entry, row);
  const lists = sittings(db);
  const [entryAt, aAt, bAt, minutesAt, exactAt] = ['entry', 'a', 'b', 'minutes', 'exact'].map((k) => lists.map((l) => l.field(k)));
  let from = 0, to = 0, today = ''; // the day looked at last, from its midnight to the next
  inOrder(lists, (list, n) => {
    const of = games.get(entryAt[list](n));
    if (!of) return;
    const a = aAt[list](n), b = bAt[list](n), exact = !!exactAt[list](n);
    if (b > now) { next = Math.min(next ?? b, b); return; }
    if (a >= to || a < from) { from = startOfDay(a); to = nextDay(from); today = dayKey(a); }
    const day = today;
    // A sync window proves a play day only if all its minutes fit on it.
    if (!exact && b > to) return;
    const { id, title } = of;
    if (group?.day !== day) {
      finishDay();
      yesterday = group?.day === ago(day, 1) ? group.games : null;
      group = { day, weekAgo: ago(day,7), weekday: new Date(a).getDay(), games: new Set(), rematch: [], reunions: new Map(),
        initials: new Map(), vowels: [], tokens: new Map(), titles: new Map(), subtitles: new Map(),
        sequels: new Map(), numbers: new Map(), lengths: new Map(), morning: new Set() };
      for (const [key,,,, matches] of calendar) {
        if (matches(day)) earn(key, day, [id], key === 'lucky' ? 'You played on Friday the 13th.' :
          key === 'byte' ? 'You played on the 256th day of the year.' :
          'You played on ' + new Date(a).toLocaleDateString('en-US', { month:'long', day:'numeric' }) + '.');
      }
    }
    if (!perGame.has(id)) perGame.set(id, {
      dates: new Map(), months: new Set(), week: new Set(), times: new Map(),
      monthDays: new Map(), recent: [], quarters: new Set(), blocks: new Set(),
    });
    const history = perGame.get(id);
    if (of.done && of.done < day && fullDay(of.done)) earn('victory', day, [id], 'You returned to play after reaching 100%.', of.done);
    if (!group.games.has(id)) {
      const { games, rematch } = group;
      games.add(id);
      if (games.size === 4) close('sampler', day);
      if (games.size === 5) earn('sampler', day, [...games], 'You visited five games in a single day.');
      if (yesterday?.has(id)) {
        rematch.push(id);
        if (rematch.length === 2) earn('rematch', day, rematch.slice(), 'Both games came back for a second day together.', ago(day,1));
      }
      titlePatterns(group, title, id, earn, close);
      rituals(group, history, id, earn, close);
    }
    if (exact) timed(group, history, id, a, b, minutesAt[list](n), b > to ? dayKey(b - 1) : day, earn);
  });
  finishDay();
  return next;
}

function rituals(group, history, id, earn, close) {
  const { day, weekday, reunions } = group;
  const date = day.slice(5);
  if (!history.dates.has(date)) history.dates.set(date, []);
  const years = history.dates.get(date);
  if (years.length) earn('return', day, [id], 'You played on the same calendar date in different years.', years[0]);
  for (const previous of years) {
    if (reunions.has(previous)) earn('reunion', day, [reunions.get(previous), id], 'These games shared a date in two different years.', previous);
    else reunions.set(previous, id);
  }
  years.push(day);
  const month = monthNumber(day);
  if (history.months.has(month - 12)) {
    if (history.months.has(month - 24)) earn('tradition', day, [id], 'You came back in the same month three years running.');
    else close('tradition', day);
  }
  history.months.add(month);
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
  const previous = history.day;
  const consecutive = previous && previous === ago(day,1);
  history.streak = consecutive ? history.streak + 1 : 1;
  if (consecutive && weekday === 0) earn('both', day, [id], 'You played both days of the weekend.', previous);
  if (consecutive && date === '01-01') earn('turn', day, [id], 'You closed one year and opened the next with this game.', previous);
  if (previous && anniversary(previous,1) <= day) earn('rescue', day, [id], 'A year or more passed between recorded play days.', previous);
  if (weekday === 1 && history.recent.includes(ago(day,3))) earn('bridge', day, [id], 'You played on Friday and came back on Monday.', ago(day,3));
  if (weekday === 5 && history.streak >= 5) earn('workweek', day, [id], 'You played every day from Monday through Friday.', ago(day,4));
  if (history.recent.at(-2) === ago(day,4) && previous === ago(day,2)) earn('alternate', day, [id], 'You played every other day for five days.', ago(day,4));
  history.recent.push(day);
  if (history.recent.length > 3) history.recent.shift();
  const number = day.slice(8);
  const monthly = history.monthDays.get(number);
  const count = monthly?.month === month - 1 ? monthly.count + 1 : 1;
  if (count === 3) earn('standing', day, [id], 'You played on this day of the month three months running.');
  history.monthDays.set(number, {month, count});
  if (number === '01') history.opening = day;
  if (history.opening?.slice(0,7) === day.slice(0,7) && lastOfMonth(day)) {
    earn('month', day, [id], 'You played on the first and last day of the same month.', history.opening);
  }
  if (previous?.slice(0,4) !== day.slice(0,4)) history.quarters.clear();
  history.quarters.add(Math.floor(month / 3));
  if (history.quarters.size === 4) earn('quarters', day, [id], 'You played in every quarter of this year.');
  history.day = day;
  history.blocks.clear();
}

function timed(group, history, id, a, b, minutes, last, earn) {
  const { day } = group;
  const minute = clock(a);
  if (day !== last) {
    if (day.slice(0,4) !== last.slice(0,4)) earn('year', `${Number(day.slice(0,4)) + 1}-01-01`, [id], 'The year changed while you were playing.', day);
    earn('midnight', dayKey(addDays(a, 1)), [id], 'You kept playing past midnight.', day);
  }
  if (minute >= 300 && minute < 420) earn('breakfast', day, [id], `Your session began at ${clockText(minute)}.`);
  if (minute < 540) group.morning.add(id);
  if (minute >= 1200) {
    if (group.morning.has(id)) earn('split', day, [id], 'You started before 9 am and came back at or after 8 pm.');
    for (const other of group.morning) {
      if (other !== id) { earn('dawn', day, [other,id], 'One game before 9 am and another at or after 8 pm.'); break; }
    }
  }
  const first = history.times.get(minute);
  if (!first) history.times.set(minute, day);
  else if (first !== day) earn('mirror', day, [id], `Both sessions began at ${clockText(minute)}.`, first);
  if (minute < 720 && b > parseDay(day)) earn('lunch', day, [id], 'You were already playing at noon and carried on past it.');
  if (minute === 754) earn('staircase', day, [id], 'Your session began at 12:34 pm.');
  if (minute === 964) earn('lost', day, [id], 'You started at 4:04 pm.');
  if (minute === 671) earn('wish', day, [id], 'You started at 11:11 am.');
  if (minutes === 60) earn('hour', day, [id], 'This session lasted one whole hour.');
  if (minutes === 42) earn('answer', day, [id], 'Your session lasted 42 minutes.');
  if (clock(b) === 1439) earn('curfew', dayKey(b), [id], 'Your session ended at 11:59 pm.');
  const { weekAgo } = group;
  const appointments = history.appointments ??= new Map();
  for (const d of appointments.keys()) {
    if (d >= weekAgo) break;
    appointments.delete(d);
  }
  if (appointments.get(weekAgo)?.has(minute)) earn('appointment', day, [id], `Both sessions started at ${clockText(minute)}, a week apart.`, weekAgo);
  if (!appointments.has(day)) appointments.set(day, new Set());
  appointments.get(day).add(minute);
  history.blocks.add(Math.floor(minute / 360));
  if (history.blocks.size === 4) earn('round', day, [id], 'You started in every six-hour block of the day.');
  if (minutes >= 15) {
    const other = group.lengths.get(minutes);
    if (other == null) group.lengths.set(minutes, id);
    else if (other !== id) earn('equal', day, [other,id], `Both sessions lasted ${minutes} minutes.`);
  }
  const { prior, previous } = group;
  if (previous && previous.end <= a) {
    if (previous.id !== id && a - previous.end <= 300000) {
      earn('relay', day, [previous.id,id], 'You switched games within five minutes.');
    }
    if (prior && prior.end <= previous.start) {
      if (id === prior.id && id !== previous.id) earn('sandwich', day, [id,previous.id], 'You left for another game and came right back.');
      if (id !== prior.id && id !== previous.id && previous.id !== prior.id) earn('rotation', day, [prior.id,previous.id,id], 'You switched games twice in three sessions.');
      if (id === prior.id && id === previous.id && prior.minutes < previous.minutes && previous.minutes < minutes) {
        earn('crescendo', day, [id], `Three sessions lasted ${prior.minutes}, ${previous.minutes} and ${minutes} minutes.`);
      }
    }
  }
  group.prior = previous;
  group.previous = {id, start:a, end:b, minutes};
}

// Completion dates can stand on their own. Never fill a missing start or
// credits date from an import timestamp, a partial date or an achievement.
function finishStories(db, today, earn, close) {
  const rows = db.prepare(`SELECT id,started_on,beaten_on,completed_on FROM games g
    WHERE hidden=0 AND (started_on IS NOT NULL OR beaten_on IS NOT NULL OR completed_on IS NOT NULL)
      AND EXISTS (SELECT 1 FROM entries e WHERE e.game_id=g.id AND e.excluded=0)
    ORDER BY beaten_on, id`);
  const beats = new Map(), starts = new Map(), endings = new Map(), recent = [], completions = [];
  const valid = d => fullDay(d) && d <= today;
  for (const { id, started_on:start, beaten_on:day, completed_on:done } of statementRows(rows)) {
    if (valid(start)) {
      if (!starts.has(start)) starts.set(start, []);
      starts.get(start).push(id);
    }
    if (valid(done)) completions.push({ id, done, day, start });
    if (!valid(day)) continue;
    if (!beats.has(day)) beats.set(day, []);
    beats.get(day).push(id);
    if (lastOfMonth(day)) earn('finale', day, [id], 'You beat the game on the last day of the month.');
    if (valid(start) && start <= day) {
      if (start === day) earn('bookends', day, [id], 'You started and beat this game on the same day.');
      if (anniversary(start,5) <= day) earn('journey', day, [id], 'At least five years passed between starting and beating this game.', start);
      if (ago(day,7) === start) earn('seven', day, [id], 'You beat the game exactly a week after starting.', start);
      if (anniversary(start,1) === day) earn('birthday', day, [id], 'You beat the game on the anniversary of your first day.', start);
      if (start.slice(5,7) === '01' && day.slice(5,7) === '12' && start.slice(0,4) === day.slice(0,4)) earn('yearbook', day, [id], 'A January start and a December ending in one year.', start);
      if (new Date(parseDay(day)).getDay() === 0 && ago(day,2) === start) earn('longWeekend', day, [id], 'You started on Friday and beat it on Sunday.', start);
      if (day.slice(5,7) === '01' && monthNumber(start) === monthNumber(day)-1) earn('newChapter', day, [id], 'You started in December and beat it in January.', start);
      const sameStart = endings.get(start);
      if (sameStart?.day === day && day !== start) earn('photo', day, [sameStart.id,id], 'You started and beat both games together.', start);
      if (sameStart && sameStart.day !== day) earn('parallel', day, [sameStart.id,id], 'Both games started together and ended on different days.', start);
      endings.set(start, { id, day });
    }
    const previous = recent.at(-1);
    if (previous?.day === day) earn('double', day, [previous.id,id], 'You beat both games on the same day.');
    if (previous?.day === ago(day,1)) earn('cliff', day, [previous.id,id], 'Two endings on consecutive days.', previous.day);
    while (recent.length && recent[0].day < ago(day,6)) recent.shift();
    recent.push({ day, id });
    if (recent.length === 2) close('goodbyes', day);
    if (recent.length === 3) {
      earn('goodbyes', day, recent.map(x => x.id), 'You beat three games in seven days.', recent[0].day);
      recent.shift();
    }
  }
  // A start or 100% may belong to a game that never had a beaten date.
  for (const [day,ids] of beats) {
    if (!starts.has(day)) continue;
    for (const id of ids) {
      const other = starts.get(day).find(i => i !== id);
      if (other != null) { earn('curtain', day, [id,other], 'You beat one game and started the next on the same day.'); break; }
    }
  }
  completions.sort((a,b) => a.done.localeCompare(b.done) || a.id-b.id);
  const months = new Map();
  let previous;
  for (const {id, done, day, start} of completions) {
    if (valid(day)) {
      if (anniversary(day,1) <= done) earn('encore', done, [id], 'You reached 100% at least a year after beating this game.', day);
      if (day === done) earn('clean', done, [id], 'You reached 100% the day you beat this game.');
      if (ago(done,1) === day) {
        earn('nextDay', done, [id], 'You reached 100% the day after beating this game.', day);
        if (ago(day,1) === start) earn('hat', done, [id], 'Start, credits and 100% on three consecutive days.', start);
      }
    }
    if (valid(start)) {
      if (ago(done,100) === start) earn('hundred', done, [id], 'You reached 100% exactly 100 days after starting.', start);
      if (start.slice(0,3) < done.slice(0,3)) earn('decade', done, [id], 'You reached 100% in a different decade.', start);
      if (start.endsWith('-01') && start.slice(0,7) === done.slice(0,7) && lastOfMonth(done)) earn('book', done, [id], 'You started on the first and reached 100% on the last day of the month.', start);
    }
    if (previous?.done === done) earn('twoPerfect', done, [previous.id,id], 'You reached 100% in both games on this date.');
    if (done.endsWith('-01')) earn('opening', done, [id], 'You began the month with a perfect score.');
    const other = beats.get(done)?.find(i => i !== id);
    if (other != null) earn('catch', done, [id,other], 'You reached 100% in one game and beat another.');
    const month = monthNumber(done);
    if (months.has(month-1) && months.has(month-2)) {
      const first = months.get(month-2);
      earn('collector', done, [first.id, months.get(month-1).id,id], 'You reached 100% in three consecutive months.', first.done);
    }
    if (!months.has(month)) months.set(month, {id, done});
    previous = {id, done};
  }
}
