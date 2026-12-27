// Named cards stay on the server until earned. Theme labels can be shown
// for every card, so a large collection is still easy to explore.
const on = suffix => day => day.endsWith('-' + suffix);
const programmersDay = day => day.slice(5) === (new Date(Number(day.slice(0,4)), 1, 29).getMonth() === 1 ? '09-12' : '09-13');

export const calendar = [
  ['leap', 'Bonus level', 'An extra square on the calendar.', 'Play on February 29.', on('02-29')],
  ['lucky', 'Lucky thirteen', 'Some people would stay home today.', 'Play on a Friday the 13th.', d => d.endsWith('-13') && new Date(d + 'T12:00:00').getDay() === 5],
  ['halloween', 'Trick or cheat', 'A night for masks and extra lives.', 'Play on October 31.', on('10-31')],
  ['pie', 'Just one slice', 'A circle hides the date in its first three digits.', 'Play on March 14, Pi Day.', on('03-14')],
  ['jester', 'Trust no tutorial', 'Check the patch notes twice today.', 'Play on April 1.', on('04-01')],
  ['fourth', 'A good feeling about this', 'The fourth is with you.', 'Play on May 4.', on('05-04')],
  ['slot', 'Lucky sevens', 'The month and the day hit the jackpot.', 'Play on July 7.', on('07-07')],
  ['byte', 'Byte club', 'Eight bits can hold this many different values.', 'Play on day 256 of the year, September 12 in a leap year or 13 otherwise.', programmersDay],
  ['sticks', 'Four player co-op', 'Four identical digits stand in a row.', 'Play on November 11.', on('11-11')],
  ['gift', 'Batteries included', 'Something under the tree needs a controller.', 'Play on December 25.', on('12-25')],
  ['reset', 'New game plus', 'The calendar just hit reset.', 'Start a session on January 1.', on('01-01')],
  ['half', 'Intermission', 'Roll the credits on the first half of the year.', 'Play on June 30.', on('06-30')],
];

const clock = [
  ['midnight', 'One more turn', 'Tomorrow arrived before you put it down.', 'Play through midnight in one timed session.'],
  ['year', 'Save across years', 'One session. Two calendars.', 'Keep a timed session going across midnight on New Year’s Eve.', on('12-31')],
  ['breakfast', 'Before breakfast', 'The early bird gets the controller.', 'Start a timed session at or after 5 am and before 7 am.'],
  ['split', 'Double shift', 'The same world before breakfast and after dinner.', 'Start the same game before 9 am and again at or after 8 pm on one day.'],
  ['mirror', 'Twice upon a time', 'Your clock has a favourite minute.', 'Start the same game at the same hour and minute on two different days.'],
  ['lunch', 'Lunch break', 'The sun reached the middle of the clock while you played.', 'Play through noon in one timed session that starts that morning.'],
  ['staircase', 'Up the steps', 'Four digits climb one stair at a time.', 'Start a timed session at 12:34 pm.'],
  ['lost', 'Level not found', 'An error number hides in the afternoon.', 'Start a timed session at 4:04 pm.'],
  ['wish', 'Make a wish', 'Four matching digits before lunch.', 'Start a timed session at 11:11 am.'],
  ['hour', 'One lap', 'The minute hand came right back to you.', 'Play a timed session lasting exactly 60 recorded minutes.'],
  ['answer', 'Life, the universe and play', 'A famous answer, measured in minutes.', 'Play a timed session lasting 42 recorded minutes.'],
  ['curfew', 'Beat the bell', 'Save with one minute left in the day.', 'Finish a timed session at 11:59 pm.'],
];

const habits = [
  ['return', 'Back to the save', 'An old save survived a trip around the sun.', 'Play the same game on the same date in two different years.'],
  ['tradition', 'A tradition', 'Your calendar knows when you’ll be back.', 'Play the same game in the same month three years in a row.'],
  ['weekdays', 'Seven save slots', 'A slot for every day of the week.', 'Play one game on all seven days of the week. Any weeks count.'],
  ['weekend', 'Saturday regular', 'The weekend has a standing appointment.', 'Play the same game on three consecutive Saturdays.'],
  ['both', 'Weekend pass', 'Two days off, one save file.', 'Play the same game on Saturday and the very next Sunday.'],
  ['bridge', 'Mind the gap', 'The weekend sits between two familiar loading screens.', 'Play the same game on a Friday and the following Monday.'],
  ['workweek', 'Nine to five', 'The same adventure, every workday.', 'Play one game Monday through Friday in the same week.'],
  ['alternate', 'Skip a beat', 'On, off, on, off, on.', 'Play one game every other day across five days, skipping both days between.'],
  ['standing', 'Standing order', 'Your save file has a monthly appointment.', 'Play one game on the same numbered day three months in a row.'],
  ['quarters', 'Four seasons', 'One save, four chapters of the year.', 'Play one game in all four calendar quarters of a single year.'],
  ['month', 'Cover to cover', 'The calendar page began and ended in the same place.', 'Play the same game on the first and last day of one month.'],
  ['turn', 'Out with the old', 'Last night’s save was last year’s save.', 'Start sessions in one game on December 31 and the next January 1.'],
  ['appointment', 'Same time next week', 'The weekly reminder went off right on cue.', 'Start one game at the same hour and minute exactly seven days apart.'],
  ['rescue', 'Time capsule', 'You found an old save after a long silence.', 'Leave a full year between consecutive play days for one game.'],
];

const variety = [
  ['sampler', 'Arcade hopper', 'Five worlds, one ticket.', 'Play five different games on the same day.'],
  ['rematch', 'Double date', 'Two familiar faces came back tomorrow.', 'Play the same pair of different games on two consecutive days.'],
  ['solo', 'Changing lanes', 'A different solo act every day.', 'Play just one game per day for three consecutive days, all three different.'],
  ['tour', 'Passing the torch', 'One weekend, three different headliners.', 'Play exactly three games over Friday, Saturday and Sunday, a different one each day.'],
  ['round', 'Around the dial', 'Four corners of a clock, one destination.', 'Start one game in all four six-hour blocks of a day, starting at midnight.'],
  ['sandwich', 'Round trip', 'Make a detour and come right back.', 'Start three consecutive timed sessions in order A, B, A on one day, without overlap.'],
  ['relay', 'Hot swap', 'The next world loaded while the controller was still warm.', 'Start a different game within five minutes of ending a timed session the same day.'],
  ['crescendo', 'Crescendo', 'Each encore went on a little longer.', 'Play three consecutive timed sessions of increasing length in one game on one day, without overlap.'],
  ['equal', 'Even split', 'Equal time for both sides.', 'On one day, play two different games for the same timed session length of at least 15 minutes.'],
  ['rotation', 'Rotating cast', 'Three lead roles before the credits.', 'Play three different games in three consecutive timed sessions on one day, without overlap.'],
  ['dawn', 'Day shift, night shift', 'Change worlds between sunrise and sunset.', 'Start different games before 9 am and at or after 8 pm on the same day.'],
  ['reunion', 'Class reunion', 'The same two games share an anniversary.', 'Play a pair of different games together on the same calendar date in two different years.'],
];

const words = [
  ['alphabet', 'From A to Z', 'At opposite ends of the shelf.', 'Play a game starting with A and one starting with Z on the same day.'],
  ['echo', 'Triple letter score', 'The same letter opens three doors.', 'Play three different games whose titles start with the same letter on one day.'],
  ['abc', 'First steps', 'The opening of the alphabet, side by side.', 'Play three games starting with A, B and C on one day.'],
  ['vowels', 'Open vowels', 'Five vowels. Any three will do.', 'Play games starting with three different letters from A, E, I, O and U on one day.'],
  ['punctuation', 'Ask and shout', 'One asks a question. Another shouts back.', 'Play a title containing ? and a different title containing ! on the same day.'],
  ['colour', 'Choose your team', 'The classic colours of rival teams.', 'Play titles with the words Red and Blue in different games on the same day.'],
  ['count', 'Counting up', 'The last digit points to the next game.', 'Play two titles ending in consecutive numbers on one day, like Portal 2 and Fallout 3.'],
  ['sequel', 'Part two', 'An old friend picked up a second chapter.', 'Play a title and the same title followed by 2 or II on the same day.'],
  ['subtitle', 'After the colon', 'An adventure gains a subtitle.', 'Play a title and another with that exact title plus a colon and subtitle on one day.'],
  ['palindrome', 'Reverse gear', 'Read the title from either end.', 'Play a title with at least three letters that reads the same backwards, ignoring spaces and punctuation.'],
  ['initials', 'Alphabet soup', 'Five vowels hiding in a single box.', 'Play a game whose title contains all five letters A, E, I, O and U.'],
  ['repeat', 'Say it twice', 'The title has an echo of its own.', 'Play a game whose title repeats the same word twice in a row.'],
];

// Each word must occur on its own. A title containing both halves can
// contribute to either side, but cannot fill both places by itself.
export const pairs = [
  ['eclipse', 'Total eclipse', 'Two lights in the same sky.', 'Sun', 'Moon'],
  ['thaw', 'Steam rising', 'Opposites meet at the melting point.', 'Fire', 'Ice'],
  ['twilight', 'Twilight zone', 'One world sleeps while another wakes.', 'Day', 'Night'],
  ['check', 'Checkmate', 'The royal couple leaves the chessboard.', 'King', 'Queen'],
  ['compass', 'Pole to pole', 'Two ends of a compass needle.', 'North', 'South'],
  ['potion', 'Potion shop', 'Two precious metals sit on the same shelf.', 'Gold', 'Silver'],
  ['knight', 'A fair fight', 'The armoured hero meets a fire breather.', 'Knight', 'Dragon'],
  ['contrast', 'Monochrome', 'Two colours, no shades of grey.', 'Black', 'White'],
  ['sandbox', 'Sea to sky', 'Look above the waves.', 'Sea', 'Sky'],
  ['balance', 'Balanced build', 'One hand attacks. The other defends.', 'Sword', 'Shield'],
  ['void', 'A light in the dark', 'Flip the switch between two worlds.', 'Light', 'Dark'],
  ['frontier', 'Beyond orbit', 'Leave the ground and look up.', 'Earth', 'Space'],
];

const credits = [
  ['bookends', 'Start to finish', 'The opening scene and the credits share a page.', 'Have the same exact date for starting and beating a game.'],
  ['journey', 'The long way home', 'Some endings wait years for you.', 'Beat a game at least five years after its recorded start date.'],
  ['double', 'Double feature', 'Two sets of credits before the day is out.', 'Beat two different games on the same date.'],
  ['goodbyes', 'Three goodbyes', 'A busy week for endings.', 'Beat three different games within seven calendar days.'],
  ['curtain', 'Next in line', 'One adventure closed as another opened.', 'Beat one game and record the start of a different game on the same day.'],
  ['seven', 'One week later', 'The opening and the ending share a weekday.', 'Beat a game exactly seven days after its start date.'],
  ['birthday', 'Candle on the cake', 'The credits rolled on your first anniversary.', 'Beat a game on the first anniversary of starting it.'],
  ['yearbook', 'Yearbook', 'The first chapter of the year met the last.', 'Start a game in January and beat it in December of that year.'],
  ['longWeekend', 'Weekend warrior', 'Friday night’s beginning was Sunday’s ending.', 'Start a game on Friday and beat it that Sunday.'],
  ['newChapter', 'Two calendars', 'An ending just beyond the end of the year.', 'Start in December and beat the game the following January.'],
  ['photo', 'Photo finish', 'Two endings shared a starting line.', 'Beat two games on the same day that also share an earlier start date.'],
  ['cliff', 'To be continued', 'Two endings, one sleep apart.', 'Beat different games on consecutive days.'],
  ['finale', 'Last page', 'The credits rolled just as you turned the calendar page.', 'Beat a game on the last day of a month.'],
  ['parallel', 'Parallel journeys', 'Two adventures began together and ended on different days.', 'Start two games on one date and beat them on different dates.'],
];

const completion = [
  ['encore', 'The last one percent', 'You saw the ending. There was still more to do.', 'Reach 100% at least a year after beating the game.'],
  ['clean', 'Clean sweep', 'The last collectible came with the credits.', 'Beat a game and reach 100% on the same day.'],
  ['hundred', 'Centurion', 'One day for each percentage point.', 'Reach 100% exactly 100 days after starting a game.'],
  ['twoPerfect', 'Perfect pair', 'Two full progress bars in a single day.', 'Reach 100% in two different games on the same day.'],
  ['victory', 'Victory lap', 'Come back after there is nothing left to collect.', 'Play a game on a later day after its 100% date.'],
  ['nextDay', 'One last thing', 'You slept on the last collectible.', 'Reach 100% the day after beating a game.'],
  ['hat', 'Three acts', 'A beginning, an ending and a perfect score, one per day.', 'Start, beat and reach 100% in one game on three consecutive days.'],
  ['decade', 'Across decades', 'A final secret in a new decade.', 'Start a game in one decade and reach 100% in a later one.'],
  ['opening', 'Fresh page', 'A perfect score opens a new month.', 'Reach 100% on the first day of a month.'],
  ['catch', 'Passing the baton', 'One game still had secrets when the next one ended.', 'Reach 100% in one game and beat a different game on the same day.'],
  ['book', 'Full circle', 'One month holds the whole adventure.', 'Start on the first day of a month and reach 100% on its last day.'],
  ['collector', 'On a roll', 'Three calendar pages, three full progress bars.', 'Reach 100% in different games in three consecutive months.'],
];

export const collections = {
  Calendar: calendar, Clock: clock, Rituals: habits, Variety: variety, Wordplay: words,
  'Title pairs': pairs.map(([key, name, hint, a, b]) =>
    [key, name, hint, `Play different titles containing the words ${a} and ${b} on the same day.`]),
  Credits: credits, '100%': completion,
};
