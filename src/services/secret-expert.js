// The Expert cards: long hunts, exact sequences and trophies about the other
// trophies. They read the same evidence, in the same order, as every other
// card, and keep only what a longer pattern needs between two sessions.
import { parseDay } from './stats.js';
import { ago } from './secret-days.js';

const weekdayOf = day => new Date(parseDay(day)).getDay();
const minuteText = list => `${list.slice(0,-1).join(', ')} and ${list.at(-1)} minutes`;

// Each has its own theme, so the clue has to say exactly what counts.
export const expert = [
  ['keyring', 'Key ring', 'Every door in the house has let you in once.', 'Find at least one secret trophy in every other theme.'],
  ['thereBack', 'There and back again', 'Walk out through three rooms, then home the way you came.', 'Start five consecutive timed sessions in order A, B, C, B, A on one day, without overlap.'],
  ['abcShelf', 'The whole alphabet', 'Twenty-six doors, one for every letter.', 'Play games whose titles start with every letter from A to Z. Any days count.'],
  ['trilogy', 'Trilogy', 'Part one, part two, part three. No skipping ahead.', 'Beat a game, then its 2 or II, then its 3 or III, on three different days in that order.'],
  ['clockwork', 'Clockwork', 'Every number on a twenty-four hour clock has heard you press start.', 'Start timed sessions in all 24 hours of the day. Any games and any days count.'],
  ['golden', 'Golden ratio', 'Each number is the sum of the two before it.', 'Play four consecutive timed sessions lasting 8, 13, 21 and 34 minutes on one day, without overlap. Any games count.'],
  ['matchmaker', 'Matchmaker', 'Three perfect matches before midnight.', 'Complete three different title pairs on one day.'],
  ['headliners', 'Seven headliners', 'A week on tour. Nobody shares the stage, nobody plays twice.', 'Play exactly one game a day for seven days in a row, a different one each day.'],
  ['juggler', 'Juggler', 'One going up, one coming down, one caught.', 'Within seven days, start one game, beat a second and reach 100% in a third.'],
  ['rabbits', 'Hat full of rabbits', 'One day pulled off far more than one trick.', 'Have seven secret trophies share the same discovery day.'],
  ['chain', 'Chain reaction', 'It doubled. Then it doubled again.', 'Play three consecutive timed sessions of one game on one day, each exactly twice as long as the last. The first lasts at least 10 minutes.'],
  ['moon', 'Phases of the moon', 'New moon to new moon, the same save every night.', 'Play one game on thirty days in a row.'],
  ['mwf', 'Monday, Wednesday, Friday', 'Three classes on the timetable, and you graduated.', 'Start a game on Monday, beat it that Wednesday and reach 100% that Friday.'],
  ['fiveActs', 'Five acts', 'Five shows in one day, and every one ran longer than the last.', 'Play five different games in five consecutive timed sessions on one day, each longer than the one before, without overlap.'],
  ['everyDate', 'The whole calendar', 'No square on the calendar is empty any more.', 'Play on every date from January 1 to December 31, in any years. February 29 is optional.'],
  ['guard', 'Changing of the guard', 'The old year’s hero handed over to someone new.', 'Start a timed session at or after 11 pm on December 31, then a different game before 1 am on January 1.'],
  ['straight', 'Straight', 'Five numbers in a row, dealt from five different boxes.', 'Play games whose titles end in 2, 3, 4, 5 and 6. Any days count.'],
  ['institution', 'An institution', 'The same date, kept for five different years.', 'Play the same game on the same date in five different years.'],
  ['endings', 'Twelve endings', 'Every month of the year had its own credits.', 'Beat a game in each of the twelve months of one calendar year.'],
  ['thirteen', 'Thirteen past', 'The unluckiest minute of the unluckiest day.', 'Start a timed session at 1:13, am or pm, on a Friday the 13th.'],
  ['epochs', 'Three eras', 'A beginning, an ending and a last secret, each from another year.', 'Start, beat and reach 100% in one game in three different calendar years.'],
  ['twins', 'Identical twins', 'Two stories with the same three dates.', 'Start two games on one day, beat both on a later day and reach 100% in both on a day after that.'],
  ['lifer', 'Lifer', 'Ten calendars have come down from the wall. The save is still there.', 'Play one game in ten different calendar years.'],
  ['halfway', 'Half the deck', 'More of this deck faces up than down.', 'Find 100 secret trophies.'],
  ['skeleton', 'Skeleton key', 'There is nothing left to unlock but this.', 'Find every other secret trophy.'],
];

// Play in order of its start. `visit` is a game's first evidence on a day,
// `session` a timed session, `solo` a day that belonged to a single game.
export function expertPlay(earn, close) {
  const letters = new Map(), hours = new Set(), dates = new Set(), numbers = new Map();
  let chain = [], tour = [], eve;
  return {
    visit(day, id, title, history) {
      const date = day.slice(5);
      if (date !== '02-29' && !dates.has(date)) {
        dates.add(date);
        if (dates.size === 364) close('everyDate', day);
        if (dates.size === 365) earn('everyDate', day, [id], 'This was the last date of the year without any play.');
      }
      const letter = title.trim().normalize('NFD')[0]?.toUpperCase();
      if (/^[A-Z]$/.test(letter) && !letters.has(letter)) {
        letters.set(letter, { day, id });
        if (letters.size === 25) close('abcShelf', day);
        if (letters.size === 26) {
          earn('abcShelf', day, [...letters].sort(([a],[b]) => a < b ? -1 : 1).map(([,x]) => x.id), `${letter} was the last letter missing from your shelf.`, letters.values().next().value.day);
        }
      }
      const number = Number(title.trim().match(/\s([2-6])$/)?.[1]);
      if (number && !numbers.has(number)) {
        numbers.set(number, { day, id });
        if (numbers.size === 4) close('straight', day);
        if (numbers.size === 5) earn('straight', day, [2,3,4,5,6].map(n => numbers.get(n).id), 'Your titles ended in 2, 3, 4, 5 and 6.', numbers.values().next().value.day);
      }
      if (history.streak === 29) close('moon', day);
      if (history.streak === 30) earn('moon', day, [id], 'You played on thirty days in a row.', ago(day,29));
      const same = history.dates.get(date);
      if (same.length === 4) close('institution', day);
      if (same.length === 5) earn('institution', day, [id], 'Five years, one date, the same game.', same[0]);
      const year = day.slice(0,4);
      if (history.year !== year) {
        history.year = year;
        history.years = (history.years || 0) + 1;
        if (history.years === 9) close('lifer', day);
        if (history.years === 10) earn('lifer', day, [id], 'You’ve played this game in ten different years.', history.first);
      }
    },
    solo(day, id) {
      if (tour.length && tour.at(-1).day !== ago(day,1)) tour = [];
      // A second night with one game starts the tour again just after its first.
      tour = [...tour.slice(tour.findIndex(x => x.id === id) + 1), { day, id }];
      if (tour.length === 6) close('headliners', day);
      if (tour.length < 7) return;
      earn('headliners', day, tour.map(x => x.id), 'Seven days, seven games, one each.', tour[0].day);
      tour.shift();
    },
    session(day, weekday, minute, { id, precise:start, ended_at:end, minutes }) {
      const hour = Math.floor(minute / 60);
      if (!hours.has(hour)) {
        hours.add(hour);
        if (hours.size === 23) close('clockwork', day);
        if (hours.size === 24) earn('clockwork', day, [id], 'You’ve started a session in every hour of the day.');
      }
      if (weekday === 5 && day.endsWith('-13') && minute % 720 === 73) earn('thirteen', day, [id], 'You started at 1:13 on Friday the 13th.');
      if (day.endsWith('-12-31') && minute >= 1380) {
        if (eve?.day !== day) eve = { day, ids: new Set() };
        eve.ids.add(id);
      }
      if (day.endsWith('-01-01') && minute < 60 && eve?.day === ago(day,1)) {
        const other = [...eve.ids].find(x => x !== id);
        if (other != null) earn('guard', day, [other,id], 'One game saw the old year out. Another opened the new one.', eve.day);
      }
      const last = chain.at(-1);
      if (last && (last.day !== day || last.end > start)) chain = [];
      chain.push({ day, id, end, minutes });
      if (chain.length > 5) chain.shift();
      sequences(chain, day, earn);
    },
  };
}

function sequences(chain, day, earn) {
  const three = chain.slice(-3);
  if (three.length === 3 && three.every(x => x.id === three[0].id) && three[0].minutes >= 10
    && three[1].minutes === three[0].minutes * 2 && three[2].minutes === three[1].minutes * 2) {
    earn('chain', day, [three[0].id], `Your sessions lasted ${minuteText(three.map(x => x.minutes))}.`);
  }
  const four = chain.slice(-4);
  if (four.map(x => x.minutes).join() === '8,13,21,34') earn('golden', day, [...new Set(four.map(x => x.id))], 'Your sessions lasted 8, 13, 21 and 34 minutes.');
  if (chain.length < 5) return;
  const ids = chain.map(x => x.id), different = new Set(ids).size;
  if (different === 3 && ids[0] === ids[4] && ids[1] === ids[3]) earn('thereBack', day, ids.slice(0,3), 'Out through three games and back again, in five sessions.');
  if (different === 5 && chain.every((x,i) => !i || x.minutes > chain[i-1].minutes)) {
    earn('fiveActs', day, ids, `Your sessions lasted ${minuteText(chain.map(x => x.minutes))}.`);
  }
}

// `rows` holds whole, past dates only, in order of beating: { id, title, start, day, done }.
export function expertFinishes(rows, earn, close) {
  const series = new Map(), twins = new Map(), events = [];
  let year;
  for (const { id, title, start, day, done } of rows) {
    if (start) events.push({ on: start, kind: 0, id });
    if (day) events.push({ on: day, kind: 1, id });
    if (done) events.push({ on: done, kind: 2, id });
    if (start && day && done && start < day && day < done) {
      if (weekdayOf(start) === 1 && ago(day,2) === start && ago(done,4) === start) earn('mwf', done, [id], 'Started on Monday, beaten on Wednesday, 100% on Friday.', start);
      if (start.slice(0,4) < day.slice(0,4) && day.slice(0,4) < done.slice(0,4)) {
        earn('epochs', done, [id], `Started in ${start.slice(0,4)}, beaten in ${day.slice(0,4)} and 100% in ${done.slice(0,4)}.`, start);
      }
      const key = [start,day,done].join();
      if (twins.has(key)) earn('twins', done, [twins.get(key), id], 'Both games share their start, their ending and their 100%.', start);
      else twins.set(key, id);
    }
    if (!day) continue;
    if (year?.name !== day.slice(0,4)) year = { name: day.slice(0,4), months: new Map() };
    const month = day.slice(5,7);
    if (!year.months.has(month)) {
      year.months.set(month, { day, id });
      if (year.months.size === 11) close('endings', day);
      if (year.months.size === 12) earn('endings', day, [...year.months.values()].map(x => x.id), 'You beat a game in every month of this year.', year.months.values().next().value.day);
    }
    const text = title.trim().toLowerCase().normalize('NFC').replace(/\s+/gu, ' ');
    const [, base, part] = text.match(/^(.+) (2|ii|3|iii)$/) || [];
    const story = series.get(base);
    if (part && story) {
      if (part === '2' || part === 'ii') { if (!story.two && story.one.day < day) { story.two = { day, id }; close('trilogy', day); } }
      else if (story.two && story.two.day < day) earn('trilogy', day, [story.one.id, story.two.id, id], 'You beat all three parts in order.', story.one.day);
    }
    if (!series.has(text)) series.set(text, { one: { day, id } });
  }
  juggle(events, earn);
}

// Three games in one week, one for each kind of date. The last three games
// of a kind are enough: with those, a choice of different games always exists
// when there is one.
function juggle(events, earn) {
  events.sort((a,b) => a.on < b.on ? -1 : a.on > b.on ? 1 : a.id - b.id);
  const recent = [[],[],[]];
  for (const { on, kind, id } of events) {
    recent[kind].push({ on, id });
    if (recent[kind].length > 3) recent[kind].shift();
    const from = ago(on,6);
    const [starts, beats, perfects] = recent.map(list => list.filter(x => x.on >= from));
    for (const s of starts) for (const b of beats) for (const p of perfects) {
      if (s.id === b.id || s.id === p.id || b.id === p.id) continue;
      earn('juggler', on, [s.id,b.id,p.id], 'You started one game, beat another and reached 100% in a third.', [s.on,b.on,p.on].sort()[0]);
      return;
    }
  }
}

// Trophies about the trophies, once every other card has been settled.
export function expertDeck(deck, won, earn) {
  const themes = new Map(deck.map(card => [card.id, card.theme]));
  const order = () => [...won].map(([id, award]) => ({ ...award, id })).sort((a,b) => a.day < b.day ? -1 : a.day > b.day ? 1 : a.id < b.id ? -1 : 1);
  const first = order();
  const doors = new Map();
  for (const x of first) {
    const theme = themes.get(x.id);
    if (theme !== 'Expert' && !doors.has(theme)) doors.set(theme, x);
  }
  if (doors.size === new Set(themes.values()).size - 1) {
    const last = [...doors.values()].at(-1);
    earn('keyring', last.day, last.ids, `${themes.get(last.id)} was the last theme you opened.`, first[0].day);
  }
  const days = new Map();
  for (const x of first) {
    if (!days.has(x.day)) days.set(x.day, []);
    days.get(x.day).push(x);
  }
  for (const [day, list] of days) if (list.length >= 7) {
    earn('rabbits', day, [...new Set(list.flatMap(x => x.ids))], `${list.length} secret trophies came from this one day.`);
    break;
  }
  const hundredth = order()[99];
  if (hundredth) earn('halfway', hundredth.day, hundredth.ids, 'This day brought your hundredth secret trophy.', first[0].day);
  if (won.size === deck.length - 1) {
    const last = order().at(-1);
    earn('skeleton', last.day, last.ids, 'This day completed every other card in the deck.', first[0].day);
  }
}
