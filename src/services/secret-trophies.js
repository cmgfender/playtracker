// Personal discoveries live alongside the milestone shelves. Each one has
// two clues. Its name and the games behind it only leave here once earned.
import { scanRows, statementRows } from '../util.js';
import { Columns } from './columns.js';
import { addDays, dayKey, libraryMemo, nextDay, parseDay, sittingParts, startOfDay } from './stats.js';
import { calendar, collections } from './secret-cards.js';
import { titleFacts, titlePatterns } from './secret-titles.js';
import { ago } from './secret-days.js';
import { oddPlay } from './secret-odd.js';
import { sagaFinishes } from './secret-sagas.js';
import { unlockStories } from './secret-unlocks.js';
import { expert, expertDeck, expertFinishes, expertPlay } from './secret-expert.js';
import { rarity } from './secret-rarity.js';

const fullDay = d => /^\d{4}-\d\d-\d\d$/.test(d) && dayKey(parseDay(d)) === d;
const anniversary = (day, years) => String(Number(day.slice(0, 4)) + years) + day.slice(4);
const clock = t => {
  const d = new Date(t);
  return d.getHours() * 60 + d.getMinutes();
};
const clockText = minute => `${Math.floor(minute / 60) % 12 || 12}:${String(minute % 60).padStart(2, '0')} ${minute < 720 ? 'am' : 'pm'}`;

// The page and TV share the same discoveries. A locked card needs its key to apply
// Settings, but that key must never appear in the answer or the browser cache.
const hintIds = new WeakMap();
const achievementThemes = new Set(['Sagas', 'Unlocks', 'Crossovers']);
const streaks = new Set([
  'unbroken', 'moon', 'uWeek', 'uFortnight', 'uThirty', 'vHoneymoon', 'vTwoLoves', 'vFortnight', 'vCenturion',
  'commuter', 'dLadder', 'dHabit', 'eLetters', 'headliners', 'workweek', 'metronome', 'rematch', 'solo', 'tour',
  'cliff', 'cRun', 'hat', 'chores', 'nextDay',
]);
const percentages = new Set(['uRare', 'uRarest', 'uEveryone', 'uExtremes', 'uHardLast']);
// Whole-deck awards can themselves name a hidden theme, game or discovery.
// Filtering changes what is shown, never what the player has earned.
const wholeDeck = new Set(['keyring', 'rabbits', 'quarter', 'halfway', 'threeQuarters', 'fiftyLeft', 'gems',
  'commons', 'constellation', 'almanac', 'hatTrick', 'longMemory', 'skeleton']);

function visibleCards(deck, hide) {
  if (!hide || !['achievements','streaks','rarity','devices'].some(k => hide.has(k))) return deck;
  const shown = card => {
    const id = card.id ?? hintIds.get(card);
    if (hide.has('achievements') && (achievementThemes.has(card.theme) || id === 'sagaTeller')) return false;
    if (hide.has('devices') && card.theme === 'Hardware') return false;
    if (hide.has('rarity') && percentages.has(id)) return false;
    if (hide.has('streaks') && streaks.has(id)) return false;
    return !wholeDeck.has(id);
  };
  return { found: deck.found.filter(shown), hints: deck.hints.filter(shown) };
}

export function secretTrophies(db, now = Date.now(), hide = null) {
  const today = dayKey(now);
  // A dated session entered just ahead of the clock must become eligible
  // when it ends, even without another write.
  let result, after = '';
  do {
    result = libraryMemo(db, 'secret-trophies:' + today + after, () => collect(db, now, today));
    after = ':' + result.next;
  } while (result.next != null && now >= result.next);
  // (a clock set back: an answer worked out later may know of a session that has not ended yet)
  return visibleCards((now < result.at ? collect(db, now, today) : result).deck, hide);
}

const monthNumber = day => Number(day.slice(0,4)) * 12 + Number(day.slice(5,7)) - 1;
const lastOfMonth = day => ago(day, -1).endsWith('-01');
// Interleave themes in the first hand while still giving seasonal clues
// and near misses priority when we sort the remaining cards.
const deck = Object.entries({ ...collections, Expert: expert }).flatMap(([theme, cards]) =>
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
  const odd = oddPlay(db, earn, close);
  const next = playStories(db, now, today, earn, close, odd);
  finishStories(db, today, earn, close, odd);
  const unlock = unlockStories(db, now, earn, close);
  expertDeck(deck, won, earn, rarity);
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
      const card = { theme, rarity: rarity.get(id), hint, clue, today: !!occasion?.(today), close: near.get(id) || null };
      hintIds.set(card, id);
      hints.push(card);
      continue;
    }
    const { day, ids, since, note } = award;
    found.push({ id, theme, rarity: rarity.get(id), name, day, since: since || null, note, games: ids.map(game) });
  }
  found.sort((a, b) => b.day.localeCompare(a.day));
  hints.sort((a, b) => Number(b.today) - Number(a.today) || (b.close || '').localeCompare(a.close || ''));
  return { at: now, next: next == null || unlock == null ? next ?? unlock : Math.min(next, unlock), deck: { found, hints } };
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
    WHERE s.kind='play' AND s.minutes > 0 AND s.source != 'inferred' AND COALESCE(s.basis, '') NOT IN ('gap', 'spread') AND e.excluded=0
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

function playStories(db, now, today, earn, close, odd) {
  let next = null;
  const perGame = new Map();
  const master = expertPlay(earn, close);
  let group, yesterday;
  // Wait until every session on a day has been read before calling it a
  // solo day. Keep just the previous two solo days for the weekend story.
  const solos = [];
  // The last play day of each game over the past week, oldest first.
  const week = new Map();
  let page;
  // A month has only one game once it is over: until then another can still join.
  function finishMonth() {
    if (page?.games.size === 1 && page.days >= 10 && page.month < monthNumber(today)) {
      earn('devoted', page.last, [...page.games], `The only game you played that month, on ${page.days} different days.`, page.first);
    }
  }
  function lineup(day, id) {
    week.delete(id);
    week.set(id, day);
    for (const [other, seen] of week) {
      if (seen >= ago(day,6)) break;
      week.delete(other);
    }
    if (week.size === 6) close('mixtape', day);
    if (week.size === 7) earn('mixtape', day, [...week.keys()], 'Seven different games in seven days.', week.values().next().value);
    if (page.games.has(id)) return;
    page.games.add(id);
    if (page.games.size === 9) close('crowd', day);
    if (page.games.size === 10) earn('crowd', day, [...page.games], 'You played ten different games that month.', page.first);
  }
  function finishDay() {
    if (!group) return;
    const { day, games, weekday } = group;
    if (games.size !== 1 || !yesterday) solos.length = 0;
    if (games.size !== 1) return;
    master.solo(day, games.values().next().value);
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
  let from = 0, to = 0, on = ''; // the day looked at last, from its midnight to the next
  inOrder(lists, (list, n) => {
    const of = games.get(entryAt[list](n));
    if (!of) return;
    const a = aAt[list](n), b = bAt[list](n), exact = !!exactAt[list](n);
    if (b > now) { next = Math.min(next ?? b, b); return; }
    if (a >= to || a < from) { from = startOfDay(a); to = nextDay(from); on = dayKey(a); }
    const day = on;
    // A sync window proves a play day only if all its minutes fit on it.
    if (!exact && b > to) return;
    const { id, title } = of;
    if (group?.day !== day) {
      finishDay();
      yesterday = group?.day === ago(day, 1) ? group.games : null;
      group = { day, weekAgo: ago(day,7), weekday: new Date(a).getDay(), games: new Set(), rematch: [], reunions: new Map(),
        initials: new Map(), vowels: [], tokens: new Map(), titles: new Map(), subtitles: new Map(),
        sequels: new Map(), numbers: new Map(), lengths: new Map(), morning: new Set(),
        colours: [], openers: new Map(), closers: new Map(), newcomers: [], veteran: null, matches: new Map() };
      const month = monthNumber(day);
      if (page?.month !== month) {
        finishMonth();
        page = { month, first: day, days: 0, games: new Set() };
      }
      page.days++;
      page.last = day;
      for (const [key,,,, matches, note] of calendar) {
        if (matches(day)) earn(key, day, [id], note || 'You played on ' + new Date(a).toLocaleDateString('en-US', { month:'long', day:'numeric' }) + '.');
      }
    }
    const firstVisit = !perGame.has(id);
    if (firstVisit) perGame.set(id, {
      first: day, returns: 0, bells: new Map(), lengths: new Map(), yearMonths: new Set(),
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
      if (firstVisit) titleFacts(title, id, day, earn);
      titlePatterns(group, title, id, earn, close);
      lineup(day, id);
      introductions(group, history, id, earn);
      rituals(group, history, id, earn, close);
      master.visit(day, id, title, history);
      odd.visit(day, group.weekday, id, title, firstVisit);
    }
    odd.copy(of.entry, id, day);
    if (exact) {
      const row = { id, title, precise: a, ended_at: b, minutes: minutesAt[list](n) };
      timed(group, history, row, b > to ? dayKey(b - 1) : day, earn, close);
      master.session(day, group.weekday, clock(a), row);
      odd.session(day, clock(a), row);
    }
  });
  finishDay();
  finishMonth();
  return next;
}

function introductions(group, history, id, earn) {
  const { day, newcomers } = group;
  if (history.first === day) {
    newcomers.push(id);
    if (newcomers.length === 2) earn('arrivals', day, newcomers.slice(), 'Your first recorded day with both of these games.');
  } else if (anniversary(history.first,5) <= day) group.veteran ??= id;
  if (newcomers.length && group.veteran != null) {
    earn('oldNew', day, [group.veteran, newcomers[0]], 'One game you had known for five years or more, and one you had just met.');
  }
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
  if (history.streak === 6) close('unbroken', day);
  if (history.streak === 7) earn('unbroken', day, [id], 'You played on seven days in a row.', ago(day,6));
  const visited = d => history.dates.get(d.slice(5))?.includes(d);
  if (visited(ago(day,14))) {
    if (visited(ago(day,28))) earn('fortnight', day, [id], 'Three visits, each two weeks after the last.', ago(day,28));
    else close('fortnight', day);
  }
  if (anniversary(history.first,1) === day) earn('paper', day, [id], 'Exactly a year after your first recorded day with this game.', history.first);
  if (previous && previous <= ago(day,30) && ++history.returns === 2) earn('boomerang', day, [id], 'You came back a second time after 30 days or more away.', previous);
  if (previous && anniversary(previous,5) <= day) earn('flame', day, [id], 'Five years or more passed between recorded play days.', previous);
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
  if (previous?.slice(0,4) !== day.slice(0,4)) {
    history.quarters.clear();
    history.yearMonths.clear();
  }
  if (!history.yearMonths.has(month)) {
    history.yearMonths.add(month);
    if (history.yearMonths.size === 11) close('twelve', day);
    if (history.yearMonths.size === 12) earn('twelve', day, [id], 'You played in every month of this year.');
  }
  history.quarters.add(Math.floor(month / 3));
  if (history.quarters.size === 4) earn('quarters', day, [id], 'You played in every quarter of this year.');
  history.day = day;
  history.blocks.clear();
  history.visits = 0;
  history.until = 0;
}

const exact = new Map([
  [5, ['quick', 'This session lasted five minutes.']],
  [7, ['sevenMinutes', 'This session lasted seven minutes.']],
  [13, ['bakers', 'This session lasted 13 minutes.']],
  [24, ['twentyFour', 'This session lasted 24 minutes.']],
  [59, ['almost', 'This session lasted 59 minutes.']],
  [90, ['fullTime', 'This session lasted 90 minutes.']],
  [99, ['balloons', 'This session lasted 99 minutes.']],
  [100, ['century', 'This session lasted 100 minutes.']],
  [111, ['fence', 'This session lasted 111 minutes.']],
  [123, ['steps', 'This session lasted 123 minutes.']],
  [194, ['slice', 'This session lasted 3 hours and 14 minutes.']],
  [222, ['ducks', 'This session lasted 222 minutes.']],
  [256, ['kilobyte', 'This session lasted 256 minutes.']],
]);

function lengths(history, day, id, minutes, earn) {
  const award = exact.get(minutes);
  if (award) earn(award[0], day, [id], award[1]);
  if (minutes >= 240) {
    const note = `This session lasted ${Math.floor(minutes / 60)} hours${minutes % 60 ? ` and ${minutes % 60} minute${minutes % 60 === 1 ? '' : 's'}` : ''}.`;
    for (const [key, least] of [['long',240],['shift',480],['odyssey',720]]) if (minutes >= least) earn(key, day, [id], note);
  }
  if (minutes >= 15) {
    // The last day with each length is enough: sessions arrive in order.
    const before = history.lengths.get(minutes);
    if (before === ago(day,1)) earn('metronome', day, [id], `${minutes} minutes on both days.`, before);
    history.lengths.set(minutes, day);
  }
  if ((minutes === 15 || minutes === 30 || minutes === 45) && !history.bells.has(minutes)) {
    history.bells.set(minutes, day);
    if (history.bells.size === 3) earn('bells', day, [id], 'Sessions of 15, 30 and 45 minutes in one game.', history.bells.values().next().value);
  }
}

function timed(group, history, row, last, earn, close) {
  const { day, weekday } = group;
  const { precise:a, ended_at:b, id, minutes } = row;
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
  if (minute === 817) earn('leet', day, [id], 'You started at 13:37.');
  if (minute % 720 === 201) earn('launch', day, [id], `You started at ${clockText(minute)}.`);
  if (minute % 720 === 549) earn('nines', day, [id], `You started at ${clockText(minute)}.`);
  if (minute >= 180 && minute < 240) earn('witching', day, [id], `Your session began at ${clockText(minute)}.`);
  if (minute === 0) earn('zero', day, [id], 'You started right on midnight.');
  if (weekday === 1 && minute >= 300 && minute < 540) earn('mondays', day, [id], `Your Monday began at ${clockText(minute)}.`);
  if (minute < 300 && b > new Date(a).setHours(6,0,0,0)) earn('sunrise', day, [id], `You started at ${clockText(minute)} and played past 6 am.`);
  if (minute % 60 === 0 && clock(b) % 60 === 0) earn('dot', day, [id], `You started at ${clockText(minute)} and stopped at ${clockText(clock(b))}.`);
  if (weekday === 5 && minute >= 1080 && history.friday !== day) {
    history.fridays = history.friday === ago(day,7) ? history.fridays + 1 : 1;
    history.friday = day;
    if (history.fridays === 2) close('fridayNight', day);
    if (history.fridays === 3) earn('fridayNight', day, [id], 'Three Friday nights in a row, the same game.', ago(day,14));
  }
  // Two copies can report one sitting. Only a session after the last one ended is another visit.
  if (a >= history.until && ++history.visits === 3) earn('magnet', day, [id], 'You came back to this game twice in one day.');
  history.until = Math.max(history.until, b);
  lengths(history, day, id, minutes, earn);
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
  const { earlier, prior, previous } = group;
  if (previous && previous.end <= a) {
    if (previous.id !== id && previous.end === a && previous.minutes + minutes === 60 &&
        b - previous.start === 3600000 && clock(previous.start) % 60 === 0 && clock(b) % 60 === 0) {
      earn('stationBreak',day,[previous.id,id],`You split the hour starting at ${clockText(clock(previous.start))} into ${previous.minutes} and ${minutes} minutes.`);
    }
    if (previous.id !== id && a - previous.end <= 300000) {
      earn('relay', day, [previous.id,id], 'You switched games within five minutes.');
    }
    if (previous.id === id && previous.minutes >= 10 && minutes === previous.minutes * 2) {
      earn('twice', day, [id], `${previous.minutes} minutes, then ${minutes}.`);
    }
    if (prior && prior.end <= previous.start) {
      if (prior.id !== previous.id && prior.id !== id && previous.id !== id &&
          /^g/i.test(row.title) && /^r/i.test(prior.title) && /^p/i.test(previous.title)) {
        earn('partySpell',day,[prior.id,previous.id,id],'The first letters of three games in a row spelled RPG.');
      }
      if (earlier && earlier.end <= prior.start) {
        const four = [earlier.id, prior.id, previous.id, id];
        const different = new Set(four).size;
        if (different === 2 && earlier.id === id && prior.id === previous.id &&
            earlier.minutes === minutes && prior.minutes === previous.minutes && minutes !== previous.minutes) {
          earn('sideB',day,[id,previous.id],`Two games, then the same two in reverse. Even the minutes matched: ${minutes}, ${previous.minutes}, ${previous.minutes}, ${minutes}.`);
        }
        if (different === 4) earn('chairs', day, four, 'Four sessions in a row, each in a different game.');
        if (different === 2 && earlier.id === previous.id && prior.id === id) earn('rally', day, [previous.id,id], 'You went back and forth between these two games.');
      }
      if (id === prior.id && id === previous.id && prior.minutes > previous.minutes && previous.minutes > minutes) {
        earn('fade', day, [id], `Three sessions lasted ${prior.minutes}, ${previous.minutes} and ${minutes} minutes.`);
      }
      if (id === prior.id && id !== previous.id) earn('sandwich', day, [id,previous.id], 'You left for another game and came right back.');
      if (id !== prior.id && id !== previous.id && previous.id !== prior.id) earn('rotation', day, [prior.id,previous.id,id], 'You switched games twice in three sessions.');
      if (id === prior.id && id === previous.id && prior.minutes < previous.minutes && previous.minutes < minutes) {
        earn('crescendo', day, [id], `Three sessions lasted ${prior.minutes}, ${previous.minutes} and ${minutes} minutes.`);
      }
    }
  }
  group.earlier = prior;
  group.prior = previous;
  group.previous = {id, title:row.title, start:a, end:b, minutes};
}

// Completion dates can stand on their own. Never fill a missing start or
// credits date from an import timestamp, a partial date or an achievement.
function finishStories(db, today, earn, close, odd) {
  const rows = db.prepare(`SELECT id,title,started_on,beaten_on,completed_on FROM games g
    WHERE hidden=0 AND (started_on IS NOT NULL OR beaten_on IS NOT NULL OR completed_on IS NOT NULL)
      AND EXISTS (SELECT 1 FROM entries e WHERE e.game_id=g.id AND e.excluded=0)
    ORDER BY beaten_on, id`);
  const beats = new Map(), starts = new Map(), endings = new Map(), recent = [], completions = [];
  const dates = new Map(), weekdays = new Map(), whole = [];
  // The game with the latest start among those beaten so far, and those beaten today.
  let year, newest, latest;
  const valid = d => fullDay(d) && d <= today;
  for (const { id, title, started_on:start, beaten_on:day, completed_on:done } of statementRows(rows)) {
    if (valid(start)) {
      if (!starts.has(start)) starts.set(start, []);
      starts.get(start).push(id);
    }
    if (valid(done)) completions.push({ id, done, day, start });
    whole.push({ id, title, start: valid(start) ? start : null, day: valid(day) ? day : null, done: valid(done) ? done : null });
    if (!valid(day)) continue;
    if (!beats.has(day)) beats.set(day, []);
    beats.get(day).push(id);
    const date = day.slice(5), weekday = new Date(parseDay(day)).getDay();
    if (date === '01-01') earn('firstCredits', day, [id], 'You beat a game on the first day of the year.');
    if (date === '10-31') earn('survivor', day, [id], 'You beat this game on October 31.');
    const same = dates.get(date);
    if (!same) dates.set(date, { day, id });
    else if (same.day !== day) earn('annual', day, [same.id,id], 'You beat these games on the same date in different years.', same.day);
    if (!weekdays.has(weekday)) {
      weekdays.set(weekday, { day, id });
      if (weekdays.size === 6) close('anyDay', day);
      if (weekdays.size === 7) earn('anyDay', day, [...weekdays.values()].map(x => x.id), 'You’ve beaten a game on every day of the week.', weekdays.values().next().value.day);
    }
    if (year?.name !== day.slice(0,4)) year = { name: day.slice(0,4), first: day, ids: [] };
    year.ids.push(id);
    if (year.ids.length === 11) close('dozen', day);
    if (year.ids.length === 12) earn('dozen', day, year.ids.slice(), 'You beat twelve games that year.', year.first);
    if (lastOfMonth(day)) earn('finale', day, [id], 'You beat the game on the last day of the month.');
    if (valid(start) && start <= day) {
      if (start === day) earn('bookends', day, [id], 'You started and beat this game on the same day.');
      if (anniversary(start,5) <= day) earn('journey', day, [id], 'At least five years passed between starting and beating this game.', start);
      if (ago(day,30) === start) earn('thirty', day, [id], 'You beat the game exactly 30 days after starting.', start);
      if (start.endsWith('-12-25') && day.slice(0,4) === start.slice(0,4)) earn('newToy', day, [id], 'You started on December 25 and beat it before the year was out.', start);
      if (latest && latest.day !== day) {
        if (!newest || latest.start > newest.start) newest = latest;
        latest = null;
      }
      if (newest && newest.start > start) earn('overtake', day, [newest.id,id], 'You started the first game later and beat it sooner.', newest.day);
      if (!latest || start > latest.start) latest = { id, start, day };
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
  expertFinishes(whole, earn, close);
  sagaFinishes(whole, earn, close);
  for (const { id, day, done } of whole) odd.finish(id, day, done);
  // A start or 100% may belong to a game that never had a beaten date.
  for (const [day,ids] of beats) {
    if (!starts.has(day)) continue;
    for (const id of ids) {
      const other = starts.get(day).find(i => i !== id);
      if (other != null) { earn('curtain', day, [id,other], 'You beat one game and started the next on the same day.'); break; }
    }
  }
  completions.sort((a,b) => a.done.localeCompare(b.done) || a.id-b.id);
  const months = new Map(), quarters = new Map();
  let previous, season;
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
      if (start === done) earn('wonder', done, [id], 'You started this game and reached 100% on the same day.');
      if (anniversary(start,1) === done) earn('steady', done, [id], 'You reached 100% a year to the day after starting.', start);
      if (anniversary(start,5) <= done) earn('patience', done, [id], 'At least five years passed between starting and reaching 100%.', start);
      if (ago(done,100) === start) earn('hundred', done, [id], 'You reached 100% exactly 100 days after starting.', start);
      if (start.slice(0,3) < done.slice(0,3)) earn('decade', done, [id], 'You reached 100% in a different decade.', start);
      if (start.endsWith('-01') && start.slice(0,7) === done.slice(0,7) && lastOfMonth(done)) earn('book', done, [id], 'You started on the first and reached 100% on the last day of the month.', start);
    }
    if (done.endsWith('-12-31')) earn('wire', done, [id], 'You reached 100% on the last day of the year.');
    if (previous?.done === ago(done,1) && new Date(parseDay(done)).getDay() === 0) earn('chores', done, [previous.id,id], 'A perfect score on Saturday and another on Sunday.', previous.done);
    if (season?.name !== done.slice(0,4)) {
      season = { name: done.slice(0,4), first: done, ids: [] };
      quarters.clear();
    }
    season.ids.push(id);
    if (season.ids.length === 3) earn('podium', done, season.ids.slice(), 'You reached 100% in three games that year.', season.first);
    const quarter = Math.floor(monthNumber(done) / 3);
    if (!quarters.has(quarter)) {
      quarters.set(quarter, id);
      if (quarters.size === 4) earn('perfectYear', done, [...quarters.values()], 'You reached 100% in every quarter of this year.', season.first);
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
