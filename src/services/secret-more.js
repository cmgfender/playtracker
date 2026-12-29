// Strange dates, dares and devotion: what the digits of a day add up to, one
// awkward thing asked of a single session, and how long you stay with a game.
import { ago } from './secret-days.js';

const DAY = 86_400_000;
const parts = day => [Number(day.slice(5,7)), Number(day.slice(8)), Number(day.slice(2,4))];
const prime = n => { for (let i=2; i*i<=n; i++) if (n % i === 0) return false; return n > 1; };
const weekday = day => new Date(day + 'T12:00:00').getDay();
const on = date => day => day.endsWith('-' + date);
const later = (day, years) => String(Number(day.slice(0,4)) + years).padStart(4,'0') + day.slice(4);
const monthOf = day => Number(day.slice(0,4)) * 12 + Number(day.slice(5,7)) - 1;
const weekOf = day => Math.floor((Date.parse(day + 'T00:00Z') / DAY + 3) / 7);
const dayOfYear = day => (Date.parse(day + 'T00:00Z') - Date.parse(day.slice(0,4) + '-01-01T00:00Z')) / DAY + 1;
const doubled = day => day.slice(5,7) === day.slice(8);

// The day alone earns the first ones. A birthday also needs a guest: the last
// entry is what the title has to say.
const strange = [
  ['sdMirror', 'Never odd or even', 'Hold the date up to a mirror. Nothing happens.', 'Play on a date that reads the same backwards when written year, month, day, like 2020-02-02 or 2021-12-02.', day => { const d = day.replaceAll('-',''); return d === [...d].reverse().join(''); }, 'The date read the same from both ends.'],
  ['sdRoot', 'Square root', 'The year has a root, and it was in the ground twice.', 'Play on a square root day: the month and the day are the same number, and multiplied they make the last two digits of the year, like May 5, 2025.', day => { const [m,d,y] = parts(day); return m === d && m * d === y; }, 'Month and day, both the square root of the year.'],
  ['sdTimes', 'Times table', 'Somebody checked the date with a calculator.', 'Play on a date whose month times its day makes the last two digits of the year, like February 13, 2026.', day => { const [m,d,y] = parts(day); return m * d === y; }, 'The month times the day made the year.'],
  ['sdPlus', 'It all adds up', 'One small plus sign turned the page into the year.', 'Play on a date whose month plus its day makes the last two digits of the year, like June 20, 2026.', day => { const [m,d,y] = parts(day); return m + d === y; }, 'The month plus the day made the year.'],
  ['sdFifth', 'Bonus Friday', 'You had used up all four. There was another one behind the sofa.', 'Play on the fifth Friday of a month.', day => day.slice(8) > '28' && weekday(day) === 5, 'It was the fifth Friday of the month.'],
  ['sdPrime', 'Indivisible', 'Month, day, year. Nobody could break any of them into pieces.', 'Play on a date whose month, day and full year are all prime numbers, like March 5, 2027.', day => prime(Number(day.slice(0,4))) && prime(Number(day.slice(5,7))) && prime(Number(day.slice(8))), 'Three prime numbers in one date.'],
  ['sdHundred', 'Day one hundred', 'The year needed a third digit.', 'Play on the 100th day of a year: April 10, or April 9 in a leap year.', day => dayOfYear(day) === 100, 'It was day 100 of the year.'],
  ['sdMiddle', 'Dead centre', 'As much behind you as in front.', 'Play on July 2, the middle of the year.', on('07-02'), 'You played on July 2, right in the middle.'],
  ['sdMole', 'A mole of fun', 'Chemists celebrate it at two minutes past six.', 'Play on October 23, Mole Day.', on('10-23'), 'You played on Mole Day.'],
  ['sdRabbits', 'Breeding like rabbits', 'One, one, two, three. You can guess what’s next.', 'Play on November 23, Fibonacci Day.', on('11-23'), 'You played on Fibonacci Day: 1, 1, 2, 3.'],
  ['sdNatural', 'Naturally', 'The other famous number that never ends.', 'Play on February 7. The number e starts with 2.7.', on('02-07'), 'You played on 2.7, the start of e.'],
  ['sdClose', 'Close enough', 'A circle, for people in a hurry.', 'Play on July 22. As a fraction, 22/7 is almost pi.', on('07-22'), 'You played on 22/7, which is nearly pi.'],
  ['sdDoubles', 'Double or quits', 'Twelve times a year, the page says the same thing twice.', 'Play on January 1, February 2, March 3 and so on, all the way to December 12. Any years count.', doubled],
  ['sdHedgehog', 'Birthday at full speed', 'Someone blue blew out the candles before you sat down.', 'On June 23, Sonic’s birthday, play a game with Sonic in the title.', on('06-23'), 'Sonic first ran on this date in 1991.', /\bsonic\b/],
  ['sdPellet', 'One more pellet', 'The guest of honour ate the cake, the plates and four ghosts.', 'On May 22, Pac-Man’s birthday, play a game with Pac-Man in the title.', on('05-22'), 'Pac-Man was first tried out on this date in 1980.', /\bpac[- ]?man\b/],
  ['sdPocket', 'It’s your day, I choose you', 'It fits in a pocket, and it is older than it looks.', 'On February 27, Pokémon Day, play a game with Pokémon in the title.', on('02-27'), 'The first Pokémon games came out on this date in 1996.', /\bpok[eé]mon\b/],
  ['sdLegend', 'A legend turns a page', 'He never says thank you for the present. He never says anything.', 'On February 21, play a game with Zelda in the title. The first one came out that day.', on('02-21'), 'The first Legend of Zelda came out on this date in 1986.', /\bzelda\b/],
  ['sdWorldOne', 'World 1-1', 'The first brick was broken on this day.', 'On September 13, play a game with Mario in the title. Super Mario Bros. came out that day.', on('09-13'), 'Super Mario Bros. came out on this date in 1985.', /\bmario\b/],
  ['sdBlocks', 'The long thin one', 'You waited all year for it, and it fit.', 'On June 6, World Tetris Day, play a game with Tetris in the title.', on('06-06'), 'You kept World Tetris Day.', /\btetris\b/],
  ['sdNormandy', 'N7', 'The month and the day are painted on the armour.', 'On November 7, N7 Day, play a game with Mass Effect in the title.', on('11-07'), 'You reported for duty on N7 Day.', /\bmass effect\b/],
  ['sdExtra', 'One for the road', 'Most years stop just before it.', 'Play on the 366th day of a year: December 31 in a leap year.', day => dayOfYear(day) === 366, 'It was day 366. Most years don’t have one.'],
  ['sdKeyboard', 'Broken keyboard', 'Three keys still work. It was enough to write the date.', 'Play on a date that needs no more than three different digits when written year, month, day, like 2026-06-26.', day => new Set(day.replaceAll('-','')).size <= 3, 'Three digits were enough for the whole date.'],
  ['sdThirteen', 'Thirteen in disguise', 'It came as eight smaller numbers, hoping you wouldn’t notice.', 'Play on a date whose digits add up to 13 when written year, month, day, like 2026-01-02.', day => [...day.replaceAll('-','')].reduce((n,c) => n + Number(c), 0) === 13, 'The digits of the date add up to 13.'],
  ['sdLastFriday', 'Pub o’clock', 'The month ran out just as the weekend came in.', 'Play on the last Friday of a month.', day => weekday(day) === 5 && ago(day,-7).slice(5,7) !== day.slice(5,7), 'It was the last Friday of the month.'],
  ['sdHobbit', 'Eleventy-one', 'Two birthdays, one party, and somebody left early.', 'On September 22, Hobbit Day, play a game with Hobbit, Rings, Gollum or Middle-earth in the title.', on('09-22'), 'Bilbo and Frodo share this birthday.', /\bhobbit\b|\brings\b|\bgollum\b|\bmiddle-earth\b/],
  ['sdLara', 'Locked the butler in the freezer', 'She spent it underground. She spends all of them underground.', 'On February 14, Lara Croft’s birthday, play a game with Tomb Raider or Lara Croft in the title.', on('02-14'), 'Lara Croft was born on Valentine’s Day.', /\btomb raider\b|\blara croft\b/],
  ['sdRing', 'Ring in the date', 'A pillar of autumn, right in the middle of it.', 'On November 15, play a game with Halo in the title. The first one came out that day.', on('11-15'), 'Halo: Combat Evolved came out on this date in 2001.', /\bhalo\b/],
  ['sdPuffball', 'Pink and round and hungry', 'There was cake. There was a table, too.', 'On April 27, play a game with Kirby in the title. The first one came out that day.', on('04-27'), 'Kirby first floated in on this date in 1992.', /\bkirby(?:'s|’s)?\b/],
  ['sdBounty', 'See you next mission', 'Under the helmet, somebody was a year older.', 'On August 6, play a game with Metroid in the title. The first one came out that day.', on('08-06'), 'Metroid came out on this date in 1986.', /\bmetroid\b/],
  ['sdShotgun', 'Rip and tear, then cake', 'The candles were already on fire when you got there.', 'On December 10, play a game with Doom in the title. The first one came out that day.', on('12-10'), 'Doom came out on this date in 1993.', /\bdoom\b/],
];
export const strangeDates = strange.map(card => card.slice(0,5));

export const dares = [
  ['dFirstFoot', 'First through the door', 'The fireworks were still going off when you sat down.', 'Start a timed session before 1 am on January 1.'],
  ['dPalindrome', 'Step on no pets', 'It looked the same coming in and going out. Both times.', 'Start a timed session at a time that reads the same backwards on a twenty-four hour clock, and end it at another, like 12:21 to 13:31.'],
  ['dEcho', 'Read it off the wall', 'The clock told you when to start. It also told you how long.', 'Start a timed session at an hour and minute, and play for exactly the number they make: start at 1:45, am or pm, and play for 145 minutes.'],
  ['dLetters', 'Letter by letter', 'One minute each, and no charge for the spaces.', 'Play a timed session lasting exactly as many minutes as there are letters in the title. The title needs at least five.'],
  ['dQuarters', 'Quarter past, quarter to', 'The big hand began on the right and finished on the left.', 'Start a timed session at exactly quarter past an hour and end it at exactly quarter to one.'],
  ['dPrimeTime', 'Prime time', 'We interrupt this programme.', 'Start a timed session at exactly 8:00 pm.'],
  ['dCinderella', 'Leave the slipper', 'The coach was already starting to look a bit orange.', 'End a timed session at exactly 12:00 am.'],
  ['dSchool', 'School’s out', 'The bag hit the floor, and nobody saw you until bedtime.', 'Start a timed session at or after 5 pm on a Friday that lasts five hours or more.'],
  ['dScaries', 'Sunday scaries', 'You had work in the morning. You both knew it.', 'Start a timed session at or after 10 pm on a Sunday and keep playing past 1 am.'],
  ['dDesk', 'Al desko', 'Crumbs in the keyboard, one eye on the door.', 'On a weekday, start and end a timed session of at least 20 minutes between noon and 1 pm.'],
  ['dBeast', 'Number of the beast', 'Six past six, and it went on for rather too long.', 'Start a timed session at 6:06, am or pm, that lasts exactly 66 minutes.'],
  ['dDate', 'As many as today', 'Tomorrow you would have had one minute more.', 'On the 10th of a month or later, play a timed session lasting exactly as many minutes as the day of the month: 23 minutes on the 23rd.'],
  ['dThreeClocks', 'This one’s always free', 'Three different faces have met you at the same minute.', 'Start three different games at the same hour and minute. Any days count.'],
  ['dLadder', 'Every day a little more', 'It started so innocently on the first day.', 'Play for five days in a row, each with more timed play in all than the day before.'],
  ['dRevolving', 'Revolving door', 'In. Out. In. Out. You should have propped it open.', 'Play ten separate timed sessions in one day, without overlap.'],
  ['dMeals', 'Three square meals', 'Breakfast, lunch and dinner, all served on a controller.', 'On one day, start timed sessions between 7 and 9 am, between noon and 2 pm, and between 6 and 8 pm.'],
  ['dStranger', 'Love at first night', 'You met after midnight. You should have been asleep.', 'Start your very first session of a game between midnight and 4 am.'],
  ['dSixty', 'Sixty front doors', 'You have come in at every minute there is.', 'Start timed sessions at all sixty minutes of the hour, from :00 to :59. Any hours and any days count.'],
  ['dTape', 'Tape measure', 'One of every length, up to and including an hour.', 'Play a timed session of every length from 1 to 60 minutes. Any games and any days count.'],
  ['dHabit', 'You could set a watch by it', 'Five days running, the neighbours knew what time it was.', 'Five days in a row, start your first timed session of the day within ten minutes of the same time.'],
];

export const devotion = [
  ['vTen', 'Getting to know you', 'Ten hellos.', 'Play one game on ten different days.'],
  ['vFifty', 'On first-name terms', 'It has stopped showing you the tutorial.', 'Play one game on 50 different days.'],
  ['vHundred', 'Part of the furniture', 'A hundred visits, and it no longer gets up when you walk in.', 'Play one game on 100 different days.'],
  ['vYear', 'A year of your life', 'Put side by side, those days go all the way around the sun.', 'Play one game on 365 different days.'],
  ['vHoneymoon', 'Honeymoon', 'You met, and then you did not leave the house.', 'Play a new game on its first five days in a row.'],
  ['vHeadFirst', 'Head over heels', 'Everybody noticed that you had stopped calling.', 'Play a game for 100 timed hours within 100 days of meeting it.'],
  ['vWeekend', 'Lost weekend', 'Friday was yesterday. So, somehow, is Monday.', 'Play one game for ten timed hours over a Saturday and the Sunday after it.'],
  ['vDayWeek', 'One day a week', 'Seven days went by, and one of them was entirely this.', 'Play one game for 24 timed hours within seven days.'],
  ['vFortnight', 'Two weeks’ notice', 'It noticed.', 'Play one game on fourteen days in a row.'],
  ['vCenturion', 'Hundred nights', 'It would have been quicker to move in.', 'Play one game on 100 days in a row.'],
  ['vSundays', 'Sunday service', 'Ten weeks, and never late for it.', 'Play one game on ten Sundays in a row.'],
  ['vHalfYear', 'Half-yearly review', 'Six pages turned, and it was on every one.', 'Play one game in six calendar months in a row.'],
  ['vTwoYears', 'Long-term relationship', 'Twenty-four rent payments, one flatmate.', 'Play one game in 24 calendar months in a row.'],
  ['vForty', 'Permanent resident', 'It took twelve weeks of holiday, and you were counting.', 'Play one game in 40 different weeks of one calendar year.'],
  ['vTwoLoves', 'Two true loves', 'You told each of them it was the only one.', 'Play one game on seven days in a row, and a different one on seven days in a row. They can overlap.'],
  ['vPair', 'Salt and pepper', 'You never see one out without the other.', 'Play the same two games on the same day, ten times.'],
  ['vTrio', 'The usual, please', 'Starter, main and dessert, five times over.', 'Play the same three games on the same day, five times.'],
  ['vOnOff', 'It’s complicated', 'You left for good. For good. For good.', 'Come back to one game after a year or more away, three separate times.'],
  ['vAnniversary', 'Remembered every time', 'Flowers, three years out of however many.', 'Play a game on the anniversary of its first recorded play day in three different years.'],
  ['vRegulars', 'Table for five', 'You had five favourites that year, and fed them all.', 'In one calendar year, play five different games on ten days each.'],
];

const VISITS = [[10,'vTen'],[50,'vFifty'],[100,'vHundred'],[365,'vYear']];

/** `visit` once for each game and day, `session` for a timed one, both in order. */
export function morePlay(earn, close) {
  const games = new Map();
  let today, year;
  const doubles = new Map(), streaks = new Map(), pairs = new Map(), minutes = new Map(), past = new Set(), lengths = new Set();
  let ladder = [], total, mornings = [], trio = false;

  // `n` of `need` is a find, and one short of it a near miss.
  const reach = (n, need, key, day, ids, note, since) => {
    if (n === need - 1) close(key, day);
    if (n === need) earn(key, day, ids, note, since);
  };

  function begin(day, id) {
    today = { day, week: weekOf(day), weekday: weekday(day), guests: strange.filter(([,,,, fits,, said]) => said && fits(day)), ids: [], spells: 0, until: 0, meals: new Set(), ladder: false };
    if (year?.name !== day.slice(0,4)) year = { name: day.slice(0,4), days: new Map(), regulars: [] };
    for (const [key,,,, fits, note, title] of strange) if (note && !title && fits(day)) earn(key, day, [id], note);
    const month = day.slice(5,7);
    if (doubled(day) && !doubles.has(month)) {
      doubles.set(month, { day, id });
      reach(doubles.size, 12, 'sdDoubles', day, [...new Set([...doubles.values()].map(x => x.id))], 'You have played on all twelve doubled dates.', doubles.values().next().value.day);
    }
  }

  // Two games share a day: remember which days, for the pair and for a third.
  function company(day, id) {
    for (const other of today.ids) {
      const key = other < id ? `${other} ${id}` : `${id} ${other}`;
      if (!pairs.has(key)) pairs.set(key, []);
      const days = pairs.get(key);
      days.push(day);
      reach(days.length, 10, 'vPair', day, [other,id], 'Ten days with both of these games.', days[0]);
    }
    if (trio) return;
    const shared = (a, b) => pairs.get(a < b ? `${a} ${b}` : `${b} ${a}`) || [];
    const friends = today.ids.filter(other => shared(other,id).length >= 5);
    for (const [i,a] of friends.entries()) for (const b of friends.slice(i+1)) {
      const with_a = new Set(shared(a,id)), days = shared(b,id).filter(d => with_a.has(d));
      if (days.length < 5) continue;
      trio = true;
      earn('vTrio', day, [a,b,id], 'Five days with all three of these games.', days[0]);
      return;
    }
  }

  function visit(day, week, id, title) {
    if (today?.day !== day) begin(day, id);
    for (const [key,,,,, note, said] of today.guests) if (said.test(title.toLowerCase().normalize('NFC'))) earn(key, day, [id], note);
    company(day, id);
    today.ids.push(id);
    const month = monthOf(day);
    let g = games.get(id);
    if (!g) games.set(id, g = { first: day, days: 0, streak: 0, months: 0, sundays: 0, away: 0, parties: 0, timed: 0, sessions: 0, recent: [] });
    const gap = g.last && later(g.last,1) <= day;
    g.streak = g.last === ago(day,1) ? g.streak + 1 : 1;
    if (g.month !== month) { g.months = g.month === month - 1 ? g.months + 1 : 1; g.month = month; }
    g.last = day;
    g.days++;
    for (const [n, key] of VISITS) if (g.days === n || g.days === n - 1) reach(g.days, n, key, day, [id], `This was your ${n}th day with this game.`, g.first);
    if (g.streak === 5 && ago(day,4) === g.first) earn('vHoneymoon', day, [id], 'You played it on each of its first five days.', g.first);
    if (g.streak === 7 && !streaks.has(id)) {
      streaks.set(id, day);
      if (streaks.size === 2) earn('vTwoLoves', day, [...streaks.keys()], 'Two games have each had seven days in a row.', ago(streaks.values().next().value,6));
    }
    reach(g.streak, 14, 'vFortnight', day, [id], 'Fourteen days in a row.', ago(day,13));
    reach(g.streak, 100, 'vCenturion', day, [id], 'One hundred days in a row.', ago(day,99));
    if (week === 0) {
      g.sundays = g.sunday === ago(day,7) ? g.sundays + 1 : 1;
      g.sunday = day;
      reach(g.sundays, 10, 'vSundays', day, [id], 'Ten Sundays in a row.', ago(day,63));
    }
    reach(g.months, 6, 'vHalfYear', day, [id], 'Six months in a row, and it was in all of them.');
    reach(g.months, 24, 'vTwoYears', day, [id], 'Two years without a month off.');
    if (gap) reach(++g.away, 3, 'vOnOff', day, [id], 'The third time you came back after a year or more.', g.first);
    if (day !== g.first && day.slice(5) === g.first.slice(5)) reach(++g.parties, 3, 'vAnniversary', day, [id], 'The third anniversary you kept.', g.first);
    if (g.year !== year.name) { g.year = year.name; g.weeks = new Set(); g.yearDays = 0; }
    const number = today.week;
    if (!g.weeks.has(number)) {
      g.weeks.add(number);
      reach(g.weeks.size, 40, 'vForty', day, [id], `Your 40th week with this game in ${year.name}.`);
    }
    if (++g.yearDays === 10) {
      year.regulars.push(id);
      reach(year.regulars.length, 5, 'vRegulars', day, year.regulars.slice(), `Five games had ten days each in ${year.name}.`);
    }
  }

  function session(day, minute, { id, title, precise: start, ended_at: end, minutes: length }) {
    const g = games.get(id), week = today.weekday, date = day.slice(5);
    const until = new Date(end), last = until.getHours() * 60 + until.getMinutes();
    const said = m => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2,'0')} ${m < 720 ? 'am' : 'pm'}`;
    const same = m => { const s = String(Math.floor(m / 60)).padStart(2,'0') + String(m % 60).padStart(2,'0'); return s[0] === s[3] && s[1] === s[2]; };
    if (date === '01-01' && minute < 60) earn('dFirstFoot', day, [id], `The year was ${minute} minute${minute === 1 ? '' : 's'} old.`);
    if (same(minute) && same(last) && minute !== last) earn('dPalindrome', day, [id], `From ${said(minute)} to ${said(last)}, which is a palindrome each way on a twenty-four hour clock.`);
    if (length === (Math.floor(minute / 60) % 12 || 12) * 100 + minute % 60) earn('dEcho', day, [id], `You started at ${said(minute)} and played for ${length} minutes.`);
    const letters = title.match(/\p{L}/gu)?.length;
    if (letters >= 5 && letters === length) earn('dLetters', day, [id], `${letters} letters, ${length} minutes.`);
    if (minute % 60 === 15 && last % 60 === 45) earn('dQuarters', day, [id], `From ${said(minute)} to ${said(last)}.`);
    if (minute === 1200) earn('dPrimeTime', day, [id], 'You started at 8:00 pm on the dot.');
    if (last === 0) earn('dCinderella', day, [id], 'You stopped right on midnight.');
    if (week === 5 && minute >= 1020 && length >= 300) earn('dSchool', day, [id], `It was Friday, and you played for ${Math.floor(length / 60)} hours.`);
    if (week === 0 && minute >= 1320 && end > new Date(start).setHours(25,0,0,0)) earn('dScaries', day, [id], `It was ${said(last)} on Monday when you stopped.`);
    if (week > 0 && week < 6 && length >= 20 && minute >= 720 && end <= new Date(start).setHours(13,0,0,0)) earn('dDesk', day, [id], `From ${said(minute)} to ${said(last)}, and back to work.`);
    if (minute % 720 === 366 && length === 66) earn('dBeast', day, [id], `You started at ${said(minute)} and played for 66 minutes.`);
    if (length >= 10 && length === Number(day.slice(8))) earn('dDate', day, [id], `${length} minutes on day ${length} of the month.`);
    if (!g.sessions++ && g.days === 1 && minute < 240) earn('dStranger', day, [id], `You first met at ${said(minute)}.`);

    if (!minutes.has(minute)) minutes.set(minute, new Map());
    const faces = minutes.get(minute);
    if (faces.size < 3 && !faces.has(id)) {
      faces.set(id, day);
      if (faces.size === 3) earn('dThreeClocks', day, [...faces.keys()], `All three have started at ${said(minute)}.`, faces.values().next().value);
    }
    if (!past.has(minute % 60)) { past.add(minute % 60); reach(past.size, 60, 'dSixty', day, [id], `:${String(minute % 60).padStart(2,'0')} was the last minute missing.`); }
    if (length <= 60 && Number.isInteger(length) && !lengths.has(length)) { lengths.add(length); reach(lengths.size, 60, 'dTape', day, [id], `${length} minute${length === 1 ? '' : 's'} was the last length missing.`); }

    if (start >= today.until) reach(++today.spells, 10, 'dRevolving', day, [...new Set(today.ids)], 'Ten sessions in one day.');
    today.until = Math.max(today.until, end);
    for (const [meal, from] of [420,720,1080].entries()) if (minute >= from && minute < from + 120 && !today.meals.has(meal)) {
      today.meals.add(meal);
      if (today.meals.size === 3) earn('dMeals', day, [...new Set(today.ids)], 'You sat down for all three.');
    }
    climb(day, id, length);
    if (mornings.at(-1)?.day !== day) {
      mornings = mornings.at(-1)?.day === ago(day,1) ? [...mornings.slice(-4), { day, id, minute }] : [{ day, id, minute }];
      const times = mornings.map(x => x.minute);
      if (times.length === 5 && Math.max(...times) - Math.min(...times) <= 10) earn('dHabit', day, [...new Set(mornings.map(x => x.id))], `Five days in a row, always around ${said(minute)}.`, mornings[0].day);
    }

    g.timed += length;
    if (g.timed >= 6000 && ago(day,99) <= g.first) earn('vHeadFirst', day, [id], '100 hours, and you had known it for 100 days at most.', g.first);
    if (g.recent.at(-1)?.day === day) g.recent.at(-1).length += length; else g.recent.push({ day, length });
    while (g.recent[0].day < ago(day,6)) g.recent.shift();
    const sum = from => g.recent.reduce((n,x) => n + (x.day >= from ? x.length : 0), 0);
    if (g.recent.length > 1 || length >= 1440) if (sum(ago(day,6)) >= 1440) earn('vDayWeek', day, [id], '24 hours of one game in seven days.', g.recent[0].day);
    const saturday = week === 6 ? day : week === 0 ? ago(day,1) : null;
    if (saturday && sum(saturday) >= 600) earn('vWeekend', day, [id], 'Ten hours or more, all in one weekend.', saturday);
  }

  // A day is settled once the next begins, and the one going on can only grow.
  function climb(day, id, length) {
    if (total?.day !== day) {
      if (total) {
        const step = ladder.at(-1);
        ladder = step?.day === ago(total.day,1) && step.length < total.length ? [...ladder.slice(-3), total] : [total];
        if (total.day !== ago(day,1)) ladder = [];
      }
      total = { day, id, length: 0 };
    }
    total.length += length;
    if (ladder.length === 4 && ladder[3].length < total.length) {
      earn('dLadder', day, [...new Set([...ladder.map(x => x.id), id])], `From ${ladder[0].length} minutes up to ${total.length}, five days running.`, ladder[0].day);
    }
  }
  return { visit, session };
}
