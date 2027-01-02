// Late arrivals: cards for the older themes that no table of words, dates or
// rules can hold. Each list joins its theme in secret-cards.js.
import { ago } from './secret-days.js';

const weekday = day => new Date(day + 'T12:00:00').getDay();
const monthOf = day => Number(day.slice(0,4)) * 12 + Number(day.slice(5,7)) - 1;
const said = m => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2,'0')} ${m < 720 ? 'am' : 'pm'}`;

export const moreClock = [
  ['kFives', 'High five', 'All three digits had their hand up.', 'Start a timed session at 5:55, am or pm.'],
  ['kAdvert', 'Watch advert', 'Every clock in the shop window agrees on it.', 'Start a timed session at 10:10, am or pm.'],
  ['kOff', 'Clocking off', 'The chair was still spinning in the office.', 'Start a timed session at exactly 5:00 pm on a weekday.'],
];
export const moreStopwatch = [
  ['kMph', 'Where we’re going', 'Any slower and the car would have stayed in the car park.', 'Play a timed session lasting exactly 88 recorded minutes.'],
  ['kSpots', 'Too many puppies', 'You counted them. Then you counted the spots.', 'Play a timed session lasting exactly 101 recorded minutes.'],
  ['kDarts', 'One hundred and eighty!', 'Three darts, one very small patch of red, a man shouting.', 'Play a timed session lasting exactly 180 recorded minutes.'],
  ['kYear', 'A minute for every day', 'It took a year, if you squint.', 'Play a timed session lasting exactly 365 recorded minutes.'],
];
export const moreCredits = [
  ['cTriple', 'Triple bill', 'The cinema had to clean the carpet twice between showings.', 'Beat three different games on the same date.'],
  ['cRun', 'Roll credits, repeat', 'Yesterday you cried. The day before, you cried. Today was no different.', 'Beat a game on each of three days in a row.'],
  ['cThousand', 'A thousand and one nights', 'She kept leaving it on a cliffhanger.', 'Beat a game exactly 1,000 days after its start date.'],
];
export const moreCompletion = [
  ['pWeek', 'Spring cleaning', 'Three houses, top to bottom, before the weekend was out.', 'Reach 100% in three different games within seven days.'],
  ['pSprint', 'Speed cleaning', 'The dust had no time to settle.', 'Reach 100% within seven days of starting a game.'],
];
export const moreUnlocks = [
  ['uFive', 'Round robin', 'Five tables in the room, and a drink from each.', 'Unlock achievements in five different games in one day.'],
  ['uDownpour', 'Downpour', 'It was drizzling at ten and a storm at twenty-five. Then the roof went.', 'Unlock 50 achievements in one day.'],
  ['uThirty', 'Vitamin habit', 'One a day, with a glass of water, for a month.', 'Unlock at least one achievement on thirty days in a row.'],
  ['uTenYears', 'Decorated veteran', 'The jacket has ten service stripes, and it no longer closes.', 'Unlock achievements in ten different calendar years.'],
  ['uMirror', 'Mirror finish', 'Whoever named it could not decide which end to start from.', 'Unlock an achievement whose name reads the same backwards. It needs at least three letters; spaces and punctuation don’t count.'],
];
export const moreDares = [
  ['dYear', 'What year is it?', 'You looked at the clock, and it told you the year.', 'Start a timed session at the time that spells the year on a twenty-four hour clock: 20:26 in 2026.'],
  ['dStamp', 'Timestamp', 'The date and the time were wearing the same outfit.', 'Start a timed session at the time that matches the date, month then day, am or pm: 3:14 on March 14.'],
  ['dTwin', 'Double vision', 'One side of the clock was copying the other’s homework.', 'Start a timed session when the hour and the minute match on a twenty-four hour clock, from 1:01 am to 11:23 pm: 14:14 counts.'],
  ['dWrong', 'Wrong button', 'You came, you saw, you remembered something in the oven.', 'Play a timed session lasting exactly 1 recorded minute.'],
];
export const moreDevotion = [
  ['vJob', 'Second job', 'No salary, no pension, excellent attendance.', 'Play one game on 200 different days of one calendar year.'],
  ['vFiveHundred', 'Rent is due', 'You have slept in fewer hours than that this summer.', 'Play one game for 500 timed hours in all.'],
  ['vInner', 'Inner circle', 'Three names on the list, and the list is closed.', 'Play three different games on 50 days each.'],
];
export const moreExpert = [
  ['eLetters', 'Alphabetical order', 'A librarian watched you for five days and wept with joy.', 'On five days in a row, play games starting with five letters in a row, one letter a day: A, B, C, D, E, or any other five.'],
  ['eCountdown', 'Countdown', 'Fifty. Forty. Thirty. You could hear the engines.', 'Play five consecutive timed sessions lasting 50, 40, 30, 20 and 10 minutes on one day, without overlap. Any games count.'],
  ['eRibbons', 'Six ribbons', 'Half a year went by, and it left something on the wall every month.', 'Reach 100% in a game in each of six calendar months in a row.'],
  ['fiftyLeft', 'Down to the last fifty', 'You know what they all have in common? You haven’t done them.', 'Find 550 secret trophies.'],
];

const EXACT = new Map([[1,'dWrong'],[88,'kMph'],[101,'kSpots'],[180,'kDarts'],[365,'kYear']]);
const COUNTDOWN = '50,40,30,20,10';

/** `visit` once for each game and day, `session` for a timed one, both in order. */
export function encorePlay(earn, close) {
  const games = new Map(), inner = [];
  let chain = [], today;
  return {
    visit(day, id, title) {
      if (today?.day !== day) today = { day, letters: new Map(), before: today?.day === ago(day,1) ? today.letters : new Map() };
      const letter = title.trim().normalize('NFD')[0]?.toUpperCase();
      if (/^[A-Z]$/.test(letter)) {
        const steps = [...(today.before.get(String.fromCharCode(letter.charCodeAt(0) - 1)) || []).slice(-4), { day, id }];
        if (!(today.letters.get(letter)?.length >= steps.length)) today.letters.set(letter, steps);
        if (steps.length === 4) close('eLetters', day);
        if (steps.length === 5) earn('eLetters', day, [...new Set(steps.map(x => x.id))], `Five days, five letters, ending with ${letter}.`, steps[0].day);
      }
      let g = games.get(id);
      if (!g) games.set(id, g = { first: day, days: 0, timed: 0 });
      const year = day.slice(0,4);
      if (g.year !== year) { g.year = year; g.inYear = 0; }
      if (++g.inYear === 199) close('vJob', day);
      if (g.inYear === 200) earn('vJob', day, [id], `Your 200th day with this game in ${year}.`);
      if (++g.days !== 50) return;
      inner.push(id);
      if (inner.length === 2) close('vInner', day);
      if (inner.length === 3) earn('vInner', day, inner.slice(), 'Three games have each had fifty days of yours.');
    },
    session(day, minute, { id, precise:start, ended_at:end, minutes }) {
      const g = games.get(id), week = weekday(day);
      if (minute % 720 === 355) earn('kFives', day, [id], `You started at ${said(minute)}.`);
      if (minute % 720 === 610) earn('kAdvert', day, [id], `You started at ${said(minute)}.`);
      if (minute === 1020 && week > 0 && week < 6) earn('kOff', day, [id], 'You started at 5:00 pm on the dot.');
      const hour = Math.floor(minute / 60), year = Number(day.slice(0,4));
      if (hour === Math.floor(year / 100) && minute % 60 === year % 100) earn('dYear', day, [id], `You started at ${hour}:${String(minute % 60).padStart(2,'0')}, in ${year}.`);
      if ((hour % 12 || 12) === Number(day.slice(5,7)) && minute % 60 === Number(day.slice(8))) earn('dStamp', day, [id], `The date and the clock both read ${said(minute).slice(0,-3)}.`);
      if (hour && hour === minute % 60) earn('dTwin', day, [id], `You started at ${hour}:${String(hour).padStart(2,'0')}.`);
      const exact = EXACT.get(minutes);
      if (exact) earn(exact, day, [id], `This session lasted ${minutes} minute${minutes === 1 ? '' : 's'}.`);
      const before = g.timed;
      g.timed += minutes;
      if (before < 30000 && g.timed >= 30000) earn('vFiveHundred', day, [id], 'You passed 500 timed hours in this game.', g.first);
      const last = chain.at(-1);
      if (last && (last.day !== day || last.end > start)) chain = [];
      chain = [...chain.slice(-4), { day, id, end, minutes }];
      if (chain.map(x => x.minutes).join() === COUNTDOWN) earn('eCountdown', day, [...new Set(chain.map(x => x.id))], 'Your sessions lasted 50, 40, 30, 20 and 10 minutes.');
    },
  };
}

/** `rows` holds whole, past dates only, in order of beating: { id, start, day, done }. */
export function encoreFinishes(rows, earn, close) {
  const beaten = new Map();
  for (const { id, start, day } of rows) {
    if (!day) continue;
    if (!beaten.has(day)) beaten.set(day, []);
    const same = beaten.get(day);
    same.push(id);
    if (same.length === 3) earn('cTriple', day, same.slice(), 'You beat three games in a single day.');
    const one = beaten.get(ago(day,1)), two = beaten.get(ago(day,2));
    if (one && two) earn('cRun', day, [two[0], one[0], id], 'Three days, and a game beaten on each.', ago(day,2));
    if (start && ago(day,1000) === start) earn('cThousand', day, [id], 'You beat it exactly 1,000 days after you started.', start);
  }
  const perfect = rows.filter(x => x.done).sort((a,b) => a.done < b.done ? -1 : a.done > b.done ? 1 : a.id - b.id);
  let ribbons = [];
  for (const [i, { id, start, done }] of perfect.entries()) {
    if (start && start <= done && ago(done,6) <= start) earn('pSprint', done, [id], 'You reached 100% in its first week.', start);
    const third = perfect[i-2];
    if (third && ago(done,6) <= third.done) earn('pWeek', done, [third.id, perfect[i-1].id, id], 'You reached 100% in three games in seven days.', third.done);
    const month = monthOf(done);
    if (ribbons.at(-1)?.month === month) continue;
    ribbons = ribbons.at(-1)?.month === month - 1 ? [...ribbons.slice(-5), { month, id, done }] : [{ month, id, done }];
    if (ribbons.length === 5) close('eRibbons', done);
    if (ribbons.length === 6) earn('eRibbons', done, ribbons.map(x => x.id), 'Six months in a row, and a game at 100% in each.', ribbons[0].done);
  }
}

// The same from both ends begins and ends alike, and few names do. False only where the first and the last
// letter or digit are plain ones that differ.
function endsAlike(name) {
  if (!name) return false;
  let i = 0, j = name.length - 1;
  while (i < j && PLAIN[name.charCodeAt(i)] === 0) i++;
  while (i < j && PLAIN[name.charCodeAt(j)] === 0) j--;
  const a = PLAIN[name.charCodeAt(i)], b = PLAIN[name.charCodeAt(j)];
  return a === undefined || b === undefined || a === b;
}
// each ASCII character: itself in lower case for a letter or a digit, 0 for any other
const PLAIN = Array.from({ length: 128 }, (_, c) => /[a-z0-9]/i.test(String.fromCharCode(c)) ? String.fromCharCode(c).toLowerCase().charCodeAt(0) : 0);

/** Dated achievements, oldest first. */
export function encoreUnlocks(earn, close) {
  const years = new Map();
  let today, run = 0, from, mirrored = false;
  return ({ id, name, day }) => {
    if (today?.day !== day) {
      if (today?.day === ago(day,1)) run++; else { run = 1; from = day; }
      today = { day, ids: new Set(), n: 0 };
      if (run === 29) close('uThirty', day);
      if (run === 30) earn('uThirty', day, [id], 'An achievement a day, for thirty days.', from);
      const year = day.slice(0,4);
      if (!years.has(year)) {
        years.set(year, { day, id });
        if (years.size === 9) close('uTenYears', day);
        if (years.size === 10) earn('uTenYears', day, [...new Set([...years.values()].map(x => x.id))], 'This was your tenth calendar year with an achievement.', years.values().next().value.day);
      }
    }
    today.ids.add(id);
    if (today.ids.size === 4) close('uFive', day);
    if (today.ids.size === 5) earn('uFive', day, [...today.ids], 'Five games had something for you on one day.');
    if (++today.n === 50) earn('uDownpour', day, [...today.ids], 'This was the day’s 50th achievement.');
    if (mirrored || !endsAlike(name)) return;
    const solid = [...(name || '').toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '')];
    if (solid.filter(c => /\p{L}/u.test(c)).length >= 3 && solid.join('') === solid.toReversed().join('')) {
      mirrored = true;
      earn('uMirror', day, [id], `“${name.trim()}” is the same from both ends.`);
    }
  };
}
