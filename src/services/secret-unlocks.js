// Unlocks: what the dates, names and numbers of your achievements add up to.
// Only one with a known time counts. Its day is the day it was unlocked.
import { statementRows } from '../util.js';
import { dayKey, storyMemo } from './stats.js';
import { ago } from './secret-days.js';
import { plain, sagaUnlocks } from './secret-sagas.js';
import { encoreUnlocks } from './secret-encore.js';

export const unlocks = [
  ['uFirst', 'First thing', 'The year was hours old and already had something to show for it.', 'Unlock an achievement on January 1.'],
  ['uGift', 'Some assembly required', 'It popped before the wrapping paper was in the bin.', 'Unlock an achievement on December 25.'],
  ['uMask', 'Trick and treat', 'Something jumped out at you. It was a reward.', 'Unlock an achievement on October 31.'],
  ['uLeap', 'Once every four years', 'The rarest square on the calendar has a trophy on it.', 'Unlock an achievement on February 29.'],
  ['uUnlucky', 'Not so unlucky', 'The black cat brought you something.', 'Unlock an achievement on a Friday the 13th.'],
  ['uOwl', 'Night owl', 'A small sound in a very quiet house.', 'Unlock an achievement at or after 3 am and before 4 am.'],
  ['uZero', 'Stroke of midnight', 'The clock had nothing on it but zeros.', 'Unlock an achievement at 12:00 am.'],
  ['uEleven', 'Wish granted', 'Four ones in a row, and then it happened.', 'Unlock an achievement at 11:11, am or pm.'],
  ['uVolley', 'Popcorn', 'Pop. Pop. Pop.', 'Unlock three achievements within 60 seconds.'],
  ['uTen', 'On a tear', 'You needed both hands to count them.', 'Unlock ten achievements in one day.'],
  ['uStorm', 'Perfect storm', 'It did not rain. It poured.', 'Unlock 25 achievements in one day.'],
  ['uRare', 'Off the beaten track', 'Nineteen in twenty never came this way.', 'Unlock an achievement that 5% of players or fewer have.'],
  ['uRarest', 'One in a hundred', 'Ninety-nine others looked at this and went to bed.', 'Unlock an achievement that 1% of players or fewer have.'],
  ['uEveryone', 'Participation award', 'Congratulations. So did everybody else.', 'Unlock an achievement that 90% of players or more have.'],
  ['uExtremes', 'Highs and lows', 'One anybody could do, one hardly anybody has.', 'On one day, unlock an achievement that 75% of players or more have and one that 10% or fewer have.'],
  ['uThree', 'Spread the love', 'Three different worlds were proud of you today.', 'Unlock achievements in three different games on one day.'],
  ['uWeek', 'A prize a day', 'Seven sleeps, seven surprises.', 'Unlock an achievement on seven days in a row.'],
  ['uFortnight', 'Advent calendar', 'You opened a door every day for two weeks.', 'Unlock an achievement on fourteen days in a row.'],
  ['uDates', 'Same time every year', 'This date is always good to you.', 'Unlock achievements on the same calendar date in three different years.'],
  ['uHours', 'Always open', 'There is no hour at which you cannot be congratulated.', 'Unlock achievements in all 24 hours of the day. Any days count.'],
  ['uReturn', 'Unfinished business', 'The list waited five years. You had not forgotten.', 'Unlock an achievement in a game at least five years after your one before it.'],
  ['uDecade', 'Cold case', 'Ten years on, somebody reopened the file.', 'Unlock an achievement in a game at least ten years after your one before it.'],
  ['uNamesake', 'Great minds', 'Two studios, one bright idea for a name.', 'Unlock achievements with exactly the same name in two different games.'],
  ['uCliche', 'Heard that one before', 'By the fourth time, somebody should have said something.', 'Unlock achievements with exactly the same name in four different games.'],
  ['uTitleDrop', 'Title drop', 'Somebody says the name of the film in the film.', 'Unlock an achievement with exactly the same name as its game.'],
  ['uCrossover', 'Crossover episode', 'One game gave you a prize named after another.', 'Unlock an achievement whose name is exactly the title of a different game in your library.'],
  ['uShout', 'No need to shout', 'Three times today, somebody raised their voice.', 'On one day, unlock three achievements whose names end in an exclamation mark.'],
  ['uAsk', 'Any questions?', 'The game wanted to know something.', 'Unlock an achievement whose name ends in a question mark.'],
  ['uLongName', 'Short story', 'You could read this one aloud as a bedtime story.', 'Unlock an achievement whose name has eight words or more.'],
  ['uShortName', 'Say less', 'Hardly worth the ink.', 'Unlock an achievement whose name has three letters or fewer. Digits count as letters.'],
  ['uNumbers', 'Just a number', 'Somebody forgot to write the words.', 'Unlock an achievement whose name has digits in it and no letters.'],
  ['uLetters', 'Alphabet of glory', 'Twenty-six certificates, filed in order.', 'Unlock achievements whose names start with every letter from A to Z. Any games and any days count.'],
  ['uPlatinum', 'Precious metal', 'All the others had to come first.', 'Unlock a PlayStation platinum trophy.'],
  ['uMetals', 'Full podium', 'Third, second and first place, all yours, all today.', 'Unlock a bronze, a silver and a gold PlayStation trophy on one day.'],
  ['uNothing', 'It’s the thought that counts', 'They made a prize, and then forgot to put anything in it.', 'Unlock an Xbox achievement worth 0 gamerscore.'],
  ['uHundred', 'Jackpot', 'One pop, three digits.', 'Unlock an Xbox achievement worth 100 gamerscore or more.'],
  ['uOdd', 'Untidy', 'Your score will never end in a five or a zero again.', 'Unlock an Xbox achievement whose gamerscore can’t be divided by 5.'],
  ['uPayday', 'Payday', 'Half a game’s worth of points before bed.', 'Unlock 500 gamerscore or more in one day.'],
  ['uTenK', 'Five figures', 'The score needed one more column.', 'Reach 10,000 gamerscore from achievements with a known unlock time.'],
  ['uThousand', 'Four digits', 'You heard that little sound a thousand times.', 'Unlock 1,000 achievements.'],
  ['uPlatforms', 'Two ceremonies', 'Two different shelves got something new today.', 'Unlock achievements on two different platforms on one day.'],
  ['uSpotless', 'All in a day', 'The first and the last on the list, with no bedtime in between.', 'Unlock every achievement in a game on a single day. The list needs at least ten.'],
  ['uSlow', 'Slow burn', 'The first tick and the last were half a decade apart.', 'Unlock every achievement in a game, the last at least five years after the first. The list needs at least ten.'],
  ['uHardLast', 'Saved the worst for last', 'You knew which one it would come down to.', 'Unlock every achievement in a game, finishing with the one the fewest players have. The list needs at least ten.'],
  ['uTwoLists', 'Two ribbons', 'Two long lists ran out on the same day.', 'Finish the achievement lists of two different games on one day. Each list needs at least ten.'],
];

const DAY_NOTES = { '01-01':['uFirst','January 1'], '12-25':['uGift','December 25'], '10-31':['uMask','October 31'], '02-29':['uLeap','February 29'] };
const years = (day, n) => String(Number(day.slice(0,4)) + n) + day.slice(4);

/**
 * What the unlocks have earned. Play changes none of it, so it is kept until an unlock, a copy or a game's name
 * does: a big library has tens of thousands of unlocks, and reading them was most of the deck's work.
 * Returns when the next one dated ahead of the clock begins to count, if there is one.
 */
export function unlockStories(db, now, earn, close) {
  // (as secretTrophies: one dated ahead of the clock counts from its time on)
  // The days are those of the clock here, which changes with the time zone.
  const year = new Date(now).getFullYear(), zone = [0, 6].map(month => new Date(year, month, 1).getTimezoneOffset());
  let told, after = `:${zone}`;
  do {
    told = storyMemo(db, 'unlock-stories' + after, () => tell(db, now));
    after = `:${zone}:${told.next}`;
  } while (told.next != null && now >= told.next);
  if (now < told.at) told = tell(db, now);
  for (const [key, { day, ids, note, since }] of told.won) earn(key, day, ids, note, since);
  for (const [key, day] of told.near) close(key, day);
  return told.next;
}

function tell(db, now) {
  const won = new Map(), near = new Map();
  const earn = (key, day, ids, note, since) => {
    if (!won.has(key) || won.get(key).day > day) won.set(key, { day, ids, note, since });
  };
  const close = (key, day) => {
    if (!near.has(key) || near.get(key) < day) near.set(key, day);
  };
  const saga = sagaUnlocks(earn, close), extra = encoreUnlocks(earn, close);
  const library = new Map(db.prepare('SELECT id, title FROM games WHERE hidden=0').all().map(g => [plain(g.title), g.id]));
  // (each copy and its game read once, not again with every unlock of it)
  const copies = new Map(db.prepare('SELECT e.id entry, e.platform, e.game_id id, g.title FROM entries e JOIN games g ON g.id=e.game_id WHERE e.excluded=0 AND g.hidden=0').all().map(e => [e.entry, e]));
  const rows = db.prepare(`SELECT entry_id entry, name, description, unlocked_at time, rarity, points, grade
    FROM achievements NOT INDEXED WHERE unlocked=1 AND unlocked_at > 0 AND unlocked_at <= ? ORDER BY unlocked_at, id`);
  const names = new Map(), letters = new Map(), games = new Map(), hours = new Set(), dates = new Map(), last = new Map(), lists = new Map(), recent = [];
  let today, streak = [], count = 0, score = 0;
  let from = 0, to = 0; // (the day of the last one read, from midnight to midnight: most are on the same one as the next)
  for (const row of statementRows(rows, now)) {
    const copy = copies.get(row.entry);
    if (!copy) continue;
    const { entry, time, name, grade } = row, { id, platform } = copy;
    row.id = id;
    row.title = copy.title;
    if (!(time >= from && time < to)) {
      row.day = dayKey(time);
      const edge = new Date(time);
      from = edge.setHours(0, 0, 0, 0);
      edge.setDate(edge.getDate() + 1);
      to = edge.setHours(0, 0, 0, 0);
    } else row.day = today.day;
    const { day } = row;
    // (on a day the clocks change, the time of day is the clock's own to tell)
    const clock = to - from === 86400000 ? null : new Date(time);
    const minute = clock ? clock.getHours() * 60 + clock.getMinutes() : Math.floor((time - from) / 60000), hour = Math.floor(minute / 60);
    row.called = plain(name);
    const title = name?.trim() || 'An achievement';
    const said = `“${title}”`;
    saga(row);
    extra(row);
    if (today?.day !== day) {
      streak = today?.day === ago(day,1) ? [...streak.slice(-13), { day, id }] : [{ day, id }];
      today = { day, ids:new Set(), n:0, points:0, shouts:[], grades:new Map(), platforms:new Map(), done:[] };
      if (streak.length === 6) close('uWeek', day);
      if (streak.length === 7) earn('uWeek', day, distinct(streak), 'An achievement a day, seven days running.', streak[0].day);
      if (streak.length === 13) close('uFortnight', day);
      if (streak.length === 14) earn('uFortnight', day, distinct(streak), 'An achievement a day, for two weeks.', streak[0].day);
      const date = day.slice(5);
      if (!dates.has(date)) dates.set(date, []);
      const same = dates.get(date);
      same.push({ day, id });
      if (same.length === 3) earn('uDates', day, distinct(same), 'Three different years, one lucky date.', same[0].day);
      const special = DAY_NOTES[date];
      if (special) earn(special[0], day, [id], `You unlocked ${said} on ${special[1]}.`);
      if (date.endsWith('-13') && new Date(time).getDay() === 5) earn('uUnlucky', day, [id], `You unlocked ${said} on Friday the 13th.`);
    }
    today.ids.add(id);
    today.n++;
    if (today.n === 9) close('uTen', day);
    if (today.n === 10) earn('uTen', day, [...today.ids], 'This was the day’s tenth achievement.');
    if (today.n === 25) earn('uStorm', day, [...today.ids], 'This was the day’s 25th achievement.');
    if (today.ids.size === 3) earn('uThree', day, [...today.ids], 'Three games had something for you on one day.');
    if (!today.platforms.has(platform)) {
      today.platforms.set(platform, id);
      if (today.platforms.size === 2) earn('uPlatforms', day, [...new Set(today.platforms.values())], 'You unlocked something on two platforms in one day.');
    }
    if (++count === 1000) earn('uThousand', day, [id], `${said} was your thousandth.`);
    if (minute >= 180 && minute < 240) earn('uOwl', day, [id], `You unlocked ${said} between 3 and 4 am.`);
    if (minute === 0) earn('uZero', day, [id], `You unlocked ${said} right on midnight.`);
    if (minute % 720 === 671) earn('uEleven', day, [id], `You unlocked ${said} at 11:11.`);
    if (!hours.has(hour)) {
      hours.add(hour);
      if (hours.size === 23) close('uHours', day);
      if (hours.size === 24) earn('uHours', day, [id], 'That was the last hour of the clock without an achievement.');
    }
    recent.push(row);
    if (recent.length > 3) recent.shift();
    if (recent.length === 3 && time - recent[0].time <= 60000) earn('uVolley', day, distinct(recent), 'Three achievements within 60 seconds.', recent[0].day);
    const before = last.get(id);
    const long = before && before !== day;
    if (long && years(before,5) <= day) earn('uReturn', day, [id], `${said} came more than five years after the one before it.`, before);
    if (long && years(before,10) <= day) earn('uDecade', day, [id], `${said} came more than ten years after the one before it.`, before);
    last.set(id, day);
    rare(row, today, said, earn);
    named(row, title, said, { names, letters, library, games, today }, earn, close);
    if (grade) {
      if (grade === 'platinum') earn('uPlatinum', day, [id], `You unlocked the platinum trophy, ${said}.`);
      else if (!today.grades.has(grade)) {
        today.grades.set(grade, id);
        if (today.grades.size === 3) earn('uMetals', day, [...new Set(today.grades.values())], 'Bronze, silver and gold in a single day.');
      }
    }
    if (platform === 'xbox' && row.points != null) {
      const { points } = row;
      if (points === 0) earn('uNothing', day, [id], `${said} was worth nothing at all.`);
      if (points >= 100) earn('uHundred', day, [id], `${said} was worth ${points} gamerscore.`);
      if (points % 5) earn('uOdd', day, [id], `${said} was worth ${points} gamerscore.`);
      if (today.points < 500 && today.points + points >= 500) earn('uPayday', day, [...today.ids], 'You passed 500 gamerscore in a single day.');
      if (score < 10000 && score + points >= 10000) earn('uTenK', day, [id], `${said} took you past 10,000 gamerscore.`);
      today.points += points;
      score += points;
    }
    let list = lists.get(entry);
    if (!list) lists.set(entry, list = { id, first:day, n:0, least:null });
    list.n++;
    list.last = day;
    list.end = row.rarity;
    if (row.rarity > 0) list.least = Math.min(list.least ?? 100, row.rarity);
    list.known = (list.known || 0) + (row.rarity > 0 ? 1 : 0);
  }
  finished(db, lists, earn);
  const { next } = db.prepare('SELECT MIN(unlocked_at) next FROM achievements WHERE unlocked=1 AND unlocked_at > ?').get(now);
  return { at: now, next, won, near };
}

const distinct = list => [...new Set(list.map(x => x.id))];

function rare({ id, day, rarity }, today, said, earn) {
  if (!(rarity > 0)) return;
  if (rarity <= 10) today.low ??= id;
  if (rarity >= 75) today.high ??= id;
  if (today.low != null && today.high != null && !today.both) {
    today.both = true;
    earn('uExtremes', day, [...new Set([today.high, today.low])], 'One that nearly everyone has, and one that hardly anyone does.');
  }
  if (rarity > 5 && rarity < 90) return;
  const share = rarity < 1 ? 'Fewer than 1%' : `About ${Math.round(rarity)}%`;
  if (rarity <= 5) earn('uRare', day, [id], `${share} of players have ${said}.`);
  if (rarity <= 1) earn('uRarest', day, [id], `${rarity < 1 ? share : '1%'} of players have ${said}.`);
  if (rarity >= 90) earn('uEveryone', day, [id], `${share} of players have ${said}.`);
}

const spaces = text => { let n = 0; for (let i = text.indexOf(' '); i >= 0; i = text.indexOf(' ', i + 1)) n++; return n; };
const WORDED = /[a-z][^a-z]*[a-z][^a-z]*[a-z][^a-z]*[a-z]/; // four plain letters: a name, not a short one, not a number

function named({ id, day, name, called:text, title:game }, title, said, { names, letters, library, games, today }, earn, close) {
  if (!name?.trim()) return;
  const solid = WORDED.test(text) ? null : [...text.replace(/[^\p{L}\p{N}]/gu, '')];
  if (solid && !solid.length) return;
  // (most names are one game's alone: a list is made once a second game has it)
  let same = names.get(text);
  if (!same) names.set(text, { id, day });
  else if (same.id !== id && !(same instanceof Map && same.has(id))) {
    if (!(same instanceof Map)) names.set(text, same = new Map([[same.id, same.day]]));
    same.set(id, day);
    const since = same.values().next().value;
    if (same.size === 2) earn('uNamesake', day, [...same.keys()], `Both games have one called ${said}.`, since);
    if (same.size === 3) close('uCliche', day);
    if (same.size === 4) earn('uCliche', day, [...same.keys()], `Four games have one called ${said}.`, since);
  }
  let own = games.get(game);
  if (own === undefined) games.set(game, own = plain(game));
  if (text === own) earn('uTitleDrop', day, [id], `${said} shares its name with its game.`);
  else if (library.has(text) && library.get(text) !== id) earn('uCrossover', day, [id, library.get(text)], `${said} is also the title of another game you have.`);
  if (text.endsWith('?')) earn('uAsk', day, [id], `The game asked: ${said}`);
  if (text.endsWith('!')) {
    today.shouts.push({ id });
    if (today.shouts.length === 3) earn('uShout', day, distinct(today.shouts), 'Three names in one day ended in an exclamation mark.');
  }
  if (text.length >= 15 && spaces(text) >= 7 && text.split(' ').filter(w => /[\p{L}\p{N}]/u.test(w)).length >= 8) earn('uLongName', day, [id], `The name in full: ${said}`);
  if (solid?.length <= 3) earn('uShortName', day, [id], `${said} is the whole name.`);
  if (solid?.every(c => /\p{N}/u.test(c))) earn('uNumbers', day, [id], `${said} has no letters at all.`);
  if (letters.size === 26) return;
  const letter = (/^[A-Za-z]/.test(title) ? title[0] : title.normalize('NFD').match(/^[^\p{L}\p{N}]*([A-Za-z])/u)?.[1])?.toUpperCase();
  if (letter && !letters.has(letter)) {
    letters.set(letter, { day, id });
    if (letters.size === 25) close('uLetters', day);
    if (letters.size === 26) earn('uLetters', day, distinct([...letters.values()]), `${letter} was the last letter missing.`, letters.values().next().value.day);
  }
}

// A list is finished only if every one on it is unlocked at a known time.
function finished(db, lists, earn) {
  const total = new Map(db.prepare('SELECT entry_id, count(*) n FROM achievements GROUP BY entry_id').all().map(x => [x.entry_id, x.n]));
  const days = new Map();
  for (const [entry, list] of [...lists].sort(([,a],[,b]) => a.last < b.last ? -1 : a.last > b.last ? 1 : a.id - b.id)) {
    if (list.n < 10 || total.get(entry) !== list.n) continue;
    const { id, first, last } = list;
    if (first === last) earn('uSpotless', last, [id], `All ${list.n} achievements in one day.`);
    if (years(first,5) <= last) earn('uSlow', last, [id], `All ${list.n} achievements, over five years or more.`, first);
    if (list.known === list.n && list.end === list.least) earn('uHardLast', last, [id], 'The last one left was the one the fewest players have.');
    const other = days.get(last);
    if (other == null) days.set(last, id);
    else if (other !== id) earn('uTwoLists', last, [other,id], 'You finished both lists on the same day.');
  }
}
