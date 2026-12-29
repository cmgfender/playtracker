// The odd ones: titles that suit the moment, sets of words to hunt for in
// titles, the age of a game on the day you play it, and what you play it on.
import { igdbDay } from './histcontext.js';
import { dayKey } from './stats.js';
import { ago } from './secret-days.js';
import { maps } from './secret-maps.js';
import { morePlay } from './secret-more.js';
import { encorePlay } from './secret-encore.js';
import { consoleLaunch, copyConsoles, pickByDay } from './legends/consoles.js';

const list = text => text.split(' ');
const on = date => day => day.endsWith('-' + date);
const onWeekday = n => (day, weekday) => weekday === n;
const between = (from, to) => minute => from < to ? minute >= from && minute < to : minute >= from || minute < to;

// Any of `words` has to stand in the title by itself. `day` looks at the date,
// `minute` at the start of a timed session.
const suited = [
  ['nightShift', 'Night shift', 'The title and the window agreed: it was dark.', 'Start a timed session at or after 10 pm or before 4 am in a game with Night or Nights in the title.', { words:'night nights', minute:between(1320,240) }],
  ['darkHours', 'Darkest hour', 'You could have turned on a lamp. It would have spoiled it.', 'Start a timed session after midnight and before 4 am in a game with Dark, Darkness, Shadow or Shadows in the title.', { words:'dark darkness shadow shadows', minute:between(0,240) }],
  ['batSignal', 'The signal is lit', 'A shape on the clouds, and you were still up.', 'Start a timed session at or after 9 pm or before 4 am in a game with Batman, Bat or Gotham in the title.', { words:'batman bat gotham', minute:between(1260,240) }],
  ['firstLight', 'First light', 'The box said what the sky was doing.', 'Start a timed session at or after 5 am and before 8 am in a game with Dawn, Morning, Sunrise or Sunshine in the title.', { words:'dawn morning sunrise sunshine', minute:between(300,480) }],
  ['goldenHour', 'Golden hour', 'The sun went down on both sides of the screen.', 'Start a timed session at or after 5 pm and before 9 pm in a game with Dusk, Sunset, Twilight or Evening in the title.', { words:'dusk sunset twilight evening', minute:between(1020,1260) }],
  ['graveyard', 'Graveyard shift', 'The guests were not all wearing costumes.', 'On October 31, play a game with Dead, Evil, Ghost, Ghosts, Zombie, Zombies, Vampire or Haunted in the title.', { words:'dead evil ghost ghosts zombie zombies vampire haunted', day:on('10-31') }],
  ['snowDay', 'Snow day', 'Cold outside. Colder on the box.', 'In December, play a game with Snow, Ice, Frozen, Frost, Cold or Winter in the title.', { words:'snow ice frozen frost cold winter', day:day => day.slice(5,7) === '12' }],
  ['heatwave', 'Heatwave', 'You closed the curtains and it was still hot in there.', 'In July, play a game with Sun, Summer, Fire, Beach, Hot or Heat in the title.', { words:'sun summer fire beach hot heat', day:day => day.slice(5,7) === '07' }],
  ['blackFriday', 'Black Friday', 'No queue, no discount, right day.', 'On any Friday, play a game with Black in the title.', { words:'black', day:onWeekday(5) }],
  ['moonday', 'Moon day', 'The day was named after it. So was the game.', 'On a Monday, play a game with Moon, Moonlight or Lunar in the title.', { words:'moon moonlight lunar', day:onWeekday(1) }],
  ['sunday', 'Sunday best', 'The day was named after it, and it shone.', 'On a Sunday, play a game with Sun, Sunshine or Solar in the title.', { words:'sun sunshine solar', day:onWeekday(0) }],
  ['candlelight', 'Table for one', 'Dinner, candles, and a title that blushed.', 'On February 14, play a game with Love, Heart, Hearts, Kiss or Romance in the title.', { words:'love heart hearts kiss romance', day:on('02-14') }],
  ['armistice', 'Eleventh hour', 'On the day the guns fell silent, you picked one up.', 'On November 11, play a game with War, Wars, Warfare or Battlefield in the title.', { words:'war wars warfare battlefield', day:on('11-11') }],
  ['fireworks', 'Land of the free', 'Loud bangs outside, one long word inside.', 'On July 4, play a game with Liberty, Freedom, America, American or Independence in the title.', { words:'liberty freedom america american independence', day:on('07-04') }],
  ['clover', 'Four-leaf clover', 'You were wearing something green, and so was the box.', 'On March 17, play a game with Green, Gold, Luck, Lucky or Clover in the title.', { words:'green gold luck lucky clover', day:on('03-17') }],
  ['farAway', 'A long time ago', 'Yellow letters floated away from you on exactly the right day.', 'On May 4, play a game with Star Wars in the title.', { phrase:'star wars', day:on('05-04') }],
  ['smallStep', 'One small step', 'An anniversary nobody on Earth was there for.', 'On July 20, play a game with Moon, Lunar, Space, Star, Stars or Apollo in the title.', { words:'moon lunar space star stars apollo', day:on('07-20') }],
  ['shiver', 'Shiver me timbers', 'You talked funny all day, and brought a boat.', 'On September 19, play a game with Pirate, Pirates, Sea, Ocean, Island or Treasure in the title.', { words:'pirate pirates sea ocean island treasure', day:on('09-19') }],
  ['curtainCall', 'Last call', 'The year and the title both had their coats on.', 'On December 31, play a game with Final, Last or End in the title.', { words:'final last end', day:on('12-31') }],
  ['fromTheTop', 'From the top', 'A new year, and a title to match.', 'On January 1, play a game with First, New, Origins, Dawn, Genesis or Rebirth in the title.', { words:'first new origins dawn genesis rebirth', day:on('01-01') }],
  ['catDay', 'Nine lives', 'It knocked your drink off the table to celebrate.', 'On August 8, International Cat Day, play a game with Cat, Cats, Kitty or Kitten in the title.', { words:'cat cats kitty kitten', day:on('08-08') }],
  ['dogDay', 'Who’s a good game?', 'There is a day for them, and you remembered.', 'On August 26, Dog Day, play a game with Dog, Dogs, Hound, Puppy or Wolf in the title.', { words:'dog dogs hound puppy wolf', day:on('08-26') }],
  ['earthDay', 'Down to earth', 'You saved the planet from the sofa.', 'On April 22, Earth Day, play a game with Earth, Planet, World, Nature or Green in the title.', { words:'earth planet world nature green', day:on('04-22') }],
  ['thirteenth', 'Mask on', 'Bad day for a walk in the woods.', 'On a Friday the 13th, play a game with Friday, Evil, Curse, Cursed, Witch, Blood or Fear in the title.', { words:'friday evil curse cursed witch blood fear', day:(day, weekday) => weekday === 5 && day.endsWith('-13') }],
  ['borrowed', 'Borrowed time', 'You spent a day that does not usually exist on something about clocks.', 'On February 29, play a game with Time, Clock, Chrono, Future or Past in the title.', { words:'time clock chrono future past', day:on('02-29') }],
  ['teaTime', 'Four o’clock sharp', 'Little fingers out. Somebody has cut the crusts off.', 'Start a timed session at or after 4 pm and before 5 pm in a game with Tea, Coffee, Cafe, Cake, Cookie, Bakery or Biscuit in the title.', { words:'tea coffee cafe café cake cookie cookies bakery biscuit', minute:between(960,1020) }],
  ['rushHour', 'Rush hour', 'Bumper to bumper, and you never left the house.', 'Start a timed session at or after 7 am and before 9 am in a game with Road, Drive, Driver, Rush, Traffic, Taxi, Bus, Truck or Train in the title.', { words:'road drive driver rush traffic taxi bus truck train', minute:between(420,540) }],
  ['lateLaugh', 'Boo', 'It was behind the door. It is always behind the door.', 'Start a timed session at or after 10 pm or before 4 am in a game with Fear, Horror, Scream, Haunted, Haunting or Nightmare in the title.', { words:'fear horror scream haunted haunting nightmare nightmares', minute:between(1320,240) }],
  ['shinobi', 'You saw nothing', 'There is a day for them. Nobody has ever seen it celebrated.', 'On December 5, the Day of the Ninja, play a game with Ninja, Ninjas, Shinobi or Shadow in the title.', { words:'ninja ninjas shinobi shadow', day:on('12-05') }],
  ['beeDay', 'Busy, busy', 'Black and yellow, and very behind on its paperwork.', 'On May 20, World Bee Day, play a game with Bee, Bees, Honey, Hive or Swarm in the title.', { words:'bee bees honey hive swarm', day:on('05-20') }],
  ['treesDay', 'If a tree falls', 'You were there to hear it, for once.', 'On March 21, the International Day of Forests, play a game with Forest, Forests, Tree, Trees, Wood or Woods in the title.', { words:'forest forests tree trees wood woods', day:on('03-21') }],
  ['highTide', 'High tide', 'It came all the way up to the sofa.', 'On June 8, World Oceans Day, play a game with Ocean, Sea, Reef, Wave, Waves, Island or Deep in the title.', { words:'ocean sea reef wave waves island deep', day:on('06-08') }],
  ['animalDay', 'Two by two', 'Someone let the whole house in, and then sat on the sofa with it.', 'On October 4, World Animal Day, play a game with Animal, Animals, Zoo, Pet, Pets, Beast or Beasts in the title.', { words:'animal animals zoo pet pets beast beasts', day:on('10-04') }],
  ['remember', 'Remember, remember', 'Bonfires on every hill, and one on your screen.', 'On November 5, play a game with Fire, Rebel, Rebellion, Revolution, Resistance or Mask in the title.', { words:'fire rebel rebellion revolution resistance mask', day:on('11-05') }],
  ['bookDay', 'Once upon a time', 'You read all of it, including the bit on the back.', 'On April 23, World Book Day, play a game with Book, Story, Stories, Tale, Tales, Chronicles, Page or Library in the title.', { words:'book story stories tale tales chronicles page library', day:on('04-23') }],
];
export const timing = [
  ...suited.map(([id,name,hint,clue]) => [id,name,hint,clue]),
  ['rightNumber', 'Right number', 'The calendar and the box showed the same digits.', 'Play a game whose title has a number from 2 to 31 in it, on that day of the month.'],
  ['saysSo', 'As advertised', 'The number on the box was also how long you lasted.', 'Play a timed session lasting exactly as many minutes as a number in the title, 2 or higher.'],
  ['onTheHour', 'Numbered door', 'The big hand agreed with the title.', 'Start a timed session in the hour named by a number from 2 to 12 in the title, am or pm. Left 4 Dead counts from 4:00 to 4:59.'],
  ['currentYear', 'This year’s model', 'It was still the year it said on the box.', 'Play a game with a year in the title during that very year.'],
  ['fromThePast', 'Dated', 'The year on the box is old enough to rent a car.', 'Play a game with a year in the title at least 25 years after that year.'],
];

// One title fills one place in a set. Any days count.
const sets = [
  ['zoo', 'Day at the zoo', 'Five enclosures, and somebody left them all open.', 'five', 'animals', 5, 'cat|cats dog|dogs wolf|wolves lion|lions tiger|tigers bear|bears fox bird|birds snake monkey|ape|kong horse goat duck frog fish shark rabbit bee spider eagle|hawk|falcon hedgehog crow|raven rat|mouse pig cow'],
  ['elements', 'All four elements', 'Something solid, something wet, something hot and something you can’t see.', 'all four', 'Earth, Water, Fire and Air (or Wind)', 4, 'earth water fire air|wind'],
  ['spectrum', 'Full spectrum', 'Rain, then sun, then your shelf.', 'all six', 'Red, Orange, Yellow, Green, Blue and Purple', 6, 'red orange yellow green blue purple'],
  ['menu', 'Three-course meal', 'You should not play hungry.', 'three', 'food or drink', 3, 'apple banana cherry orange lemon|lime peach pizza burger cake pie cookie|cookies candy|sugar chocolate bread|toast cheese honey soup noodle|noodles|ramen sushi coffee tea beer|wine milk potato tomato onion bacon|ham egg|eggs'],
  ['family', 'Family reunion', 'Somebody is going to bring up that thing from last year.', 'three', 'members of a family', 3, 'brother|brothers|bros sister|sisters mother|mom|mama father|dad|daddy|papa son|sons daughter|daughters baby|babies grandma|grandpa uncle|aunt'],
  ['court', 'Royal court', 'Everyone bowed to everyone else until it got awkward.', 'four', 'King, Queen, Prince, Princess, Knight, Duke, Emperor and Lord', 4, 'king|kings queen|queens prince princess knight|knights duke emperor lord|lords'],
  ['allPoints', 'All points of the compass', 'You have been everywhere there is to go.', 'all four', 'North, South, East and West', 4, 'north south east west'],
  ['anatomy', 'Anatomy lesson', 'Dem bones, connected to dem games.', 'four', 'parts of a body', 4, 'head|heads hand|hands heart|hearts eye|eyes blood bone|bones skull|skulls|skullgirls face finger|fingers foot|feet tooth|teeth brain|brains soul|souls arm|arms leg|legs'],
  ['metals', 'Heavy metal', 'The shelf is starting to bend.', 'four', 'metals', 4, 'gold|golden silver bronze iron steel copper platinum titanium|titan lead tin mercury metal'],
  ['timepiece', 'All the time in the world', 'Seconds, hours, ages. You had plenty.', 'three', 'Second, Minute, Hour, Day, Night, Week, Month, Year, Century and Age', 3, 'second|seconds minute|minutes hour|hours day|days night|nights week|weeks month|months year|years century|centuries age|ages'],
  ['seasons', 'Vivaldi', 'Four violin concertos, no violins.', 'all four', 'Spring, Summer, Autumn (or Fall) and Winter', 4, 'spring summer autumn|fall winter'],
  ['planets', 'Grand tour', 'Three postcards with very unusual stamps.', 'three', 'planets, with Pluto', 3, 'mercury venus earth mars jupiter saturn uranus neptune pluto'],
  ['forecast', 'Changeable weather', 'You packed for everything, and you needed it.', 'three', 'kinds of weather', 3, 'storm|storms rain snow wind|winds thunder lightning cloud|clouds fog|mist hail frost sunshine|sunny hurricane|tornado'],
  ['careers', 'Careers fair', 'Four people told you about their jobs. One was armed.', 'four', 'jobs', 4, 'doctor|dr hunter|hunters thief|thieves|burglar soldier|soldiers|trooper detective pilot|pilots captain|commander farmer|farming chef|cook|cooking driver|driving police|cop builder|builders assassin|assassins|assassin\'s|hitman miner|miners mechanic lawyer|attorney teacher|professor wizard|witch|witcher surgeon fisherman|fishing'],
  ['jewels', 'Jewel thief', 'Your pockets are sparkling.', 'three', 'gems', 3, 'diamond|diamonds ruby emerald sapphire pearl crystal|crystals jade amber opal topaz amethyst'],
  ['garage', 'Full garage', 'There is nowhere left to park.', 'three', 'ways to travel', 3, 'car|cars|kart train|trains|railway truck|trucks ship|ships boat|boats plane|flight bus taxi bike|biker|bikes rocket|rockets tank|tanks motorcycle|moto|motor'],
  ['property', 'Property ladder', 'You have the keys to four very different places.', 'four', 'places to live or stay', 4, 'house|home room|rooms castle|castles mansion|manor hotel|motel tower|towers apartment|apartments basement|cellar village|town city|cities island dungeon|dungeons farm palace fort|fortress inn|tavern'],
  ['armoury', 'Fully armed', 'You will never get all that through the airport.', 'three', 'weapons', 3, 'sword|swords axe bow|arrow gun|guns|pistol hammer blade|blades spear|lance knife|dagger rifle|sniper bomb|bombs|bomberman shotgun cannon|cannons'],
  ['undead', 'Monster mash', 'It was a graveyard smash.', 'three', 'monsters', 3, 'zombie|zombies vampire|vampires|dracula|castlevania ghost|ghosts skeleton|skeletons mummy werewolf|wolfman witch|witches demon|demon\'s|demons|devil dragon|dragons|dragon\'s giant|giants|troll goblin|goblins frankenstein monster|monsters'],
  ['pantheon', 'Pantheon', 'Somewhere up a mountain, two of them are arguing about you.', 'two', 'gods of any mythology', 2, 'zeus hades athena apollo ares poseidon artemis thor loki odin ra anubis osiris medusa|gorgon titan|titans god|gods kratos hercules|heracles'],
  ['feelings', 'Mixed feelings', 'It has been a lot, emotionally.', 'three', 'feelings', 3, 'love hate|hatred fear|terror|panic rage|fury|anger|angry joy|happy|bliss hope sorrow|sad|grief pride lust jealousy|envy madness|crazy|insane lonely|alone|solitude'],
  ['bandCamp', 'Band practice', 'The neighbours have been in touch.', 'three', 'musical words', 3, 'rock band guitar rhythm|beat|beats song|songs dance|dancing music|musical symphony|orchestra drum|drums piano jazz|blues opera melody|harmony metal bass hero'],
  ['sportsDay', 'Sports day', 'You did not have to leave the sofa for any of them.', 'three', 'sports', 3, 'golf tennis football|madden soccer|fifa basketball|nba baseball|mlb hockey|nhl bowling skate|skater|skateboarding racing|racer boxing|punch wrestling|wwe|wrestlemania snowboarding|ski|skiing|ssx surf|surfing|surfers volleyball rugby cricket pool|billiards|snooker darts'],
  ['pronouns', 'You, me and them', 'Nobody in this story has a name.', 'three', 'the words I, You, He, She, It, We, They, Me, Us or Them', 3, 'i you he|him she|her it we|us they|them me|my'],
  ['highStraight', 'High straight', 'The top of the ladder, one rung at a time.', 'all four', 'the numbers 7, 8, 9 and 10 (or VII, VIII, IX and X)', 4, '7|vii 8|viii 9|ix 10|x'],
  ...maps,
].map(([id,name,hint,count,what,need,text]) => ({ id, name, hint, need, places:new Map(list(text).flatMap((group,i) => group.split('|').map(w => [w,i]))),
  clue:`Play games with ${count === 'three' || count === 'four' || count === 'five' || count === 'two' ? `${count} different` : count} of these in their titles: ${what}. Each needs its own game. Any days count.` }));
const cards = list => list.map(({id,name,hint,clue}) => [id,name,hint,clue]);
export const hunts = cards(sets.slice(0,-maps.length));
export const treasure = cards(sets.slice(-maps.length));

export const releases = [
  ['launchDay', 'Launch day', 'You were at the door when it opened.', 'Play a game on the day it came out.'],
  ['dayAfter', 'Fashionably late', 'Everybody else had one day on you.', 'Play a game the day after it came out.'],
  ['launchWeek', 'Hot off the press', 'The ink was still wet.', 'Play a game within seven days of its release.'],
  ['early', 'Before it was cool', 'You were there first. So early, in fact, that it wasn’t.', 'Play a game before its release date, as in early access or a beta.'],
  ['cakeDay', 'Many happy returns', 'It never told you it was its birthday.', 'Play a game on an anniversary of its release.'],
  ['tenCandles', 'Ten candles', 'A decade to the day.', 'Play a game exactly ten years after it came out.'],
  ['quarterCentury', 'Silver jubilee', 'Twenty-five years to the day, and it still remembers you.', 'Play a game exactly 25 years after it came out.'],
  ['vintage10', 'Second-hand', 'Its price sticker has faded.', 'Play a game at least ten years after it came out.'],
  ['vintage20', 'Old enough to vote', 'It could order its own drink, in some countries.', 'Play a game at least 20 years after it came out.'],
  ['vintage30', 'Museum piece', 'Please do not touch the exhibits. Except this one.', 'Play a game at least 30 years after it came out.'],
  ['eighties', 'Big hair', 'Shoulder pads, synthesisers and three lives.', 'Play a game that came out in the 1980s.'],
  ['nineties', 'Be kind, rewind', 'The manual was thicker than the disc.', 'Play a game that came out in the 1990s.'],
  ['threeDecades', 'Three generations', 'Grandparent, parent and child, all at one table.', 'On one day, play games that came out in three different decades.'],
  ['fiveDecades', 'Time traveller', 'You have been to five decades, and brought back souvenirs.', 'Play games that came out in five different decades. Any days count.'],
  ['oldAndNew', 'Something old, something new', 'One was still in its wrapper. One had forgotten what a wrapper was.', 'On one day, play a game released that year and one released at least 20 years earlier.'],
  ['sameBirthday', 'Separated at birth', 'They came into the world on the very same day.', 'Play two different games that share an exact release date. Any days count.'],
  ['firstWeekFinish', 'Couldn’t wait', 'The credits rolled before most people had opened the box.', 'Beat a game within seven days of its release.'],
  ['lateFinish', 'Better late than never', 'Spoilers have been legal for a very long time.', 'Beat a game at least 20 years after it came out.'],
  ['birthdayFinish', 'Birthday present', 'You gave it the ending it always wanted.', 'Beat a game on an anniversary of its release.'],
  ['birthdayPerfect', 'Cherry on top', 'It got everything it wished for this year.', 'Reach 100% in a game on an anniversary of its release.'],
];

export const hardware = [
  ['twoSystems', 'Input two', 'You had to find the other remote.', 'Play on two different systems on one day. A computer counts as one.'],
  ['threeSystems', 'Tangle of cables', 'Nobody knows which plug is which any more.', 'Play on three different systems on one day. A computer counts as one.'],
  ['peaceTreaty', 'Peace treaty', 'Three rivals sat down at the same table and nobody flipped it.', 'Play on a Nintendo, a PlayStation and an Xbox within seven days.'],
  ['nineties16', 'Playground argument', 'You finally heard out both sides.', 'Play on a Nintendo system and a Sega system on one day.'],
  ['bigSmall', 'Sofa and bus', 'One needed a television. The other fitted in a coat.', 'Play on a home console and a handheld on one day. The Switch counts as neither.'],
  ['commuter', 'Commuter', 'Five days in a row, held in two hands.', 'Play on a handheld such as a Game Boy, DS, 3DS, PSP or Vita on five days in a row.'],
  ['dusty', 'Blow the dust off', 'It still turned on. You did not expect that.', 'Play on a console after leaving it alone for at least a year.'],
  ['attic', 'Up in the attic', 'You had to ask your family where it was.', 'Play on a console after leaving it alone for at least five years.'],
  ['twentyYears', 'They don’t make them like that', 'Two decades old, and it never asked for an update.', 'Play on a console at least 20 years after it was launched.'],
  ['cartridge', 'Blow on the cartridge', 'It does nothing. You did it anyway.', 'Play on a console launched before 1990.'],
  ['wirelessless', 'Mind the cord', 'The controller only reached so far.', 'Play on a console launched in the 1990s.'],
  ['upgrade', 'Passing the crown', 'The old one sat next to the new one and tried to look happy for it.', 'On one day, play on a console and on the one that replaced it, like a PlayStation 4 and a PlayStation 5.'],
  ['secondHome', 'Second home', 'The same story moved in next door.', 'Play the same game on two different systems. Any days count.'],
  ['newMachine', 'New machine smell', 'You peeled off the plastic very slowly.', 'Play on a console within a year of its launch.'],
  ['sixSystems', 'Electronics shop', 'You could charge admission.', 'Play on six different systems. Any days count, and a computer counts as one.'],
];

const MAKERS = new Map([
  ...list('nes snes n64 gamecube wii wiiu switch switch2 gb gbc gba nds 3ds virtualboy gamewatch pokemonmini').map(k => [k,'nintendo']),
  ...list('ps1 ps2 ps3 ps4 ps5 psp vita').map(k => [k,'sony']), ...list('xbox_og x360 xone xsx').map(k => [k,'xbox']),
  ...list('sg1000 sms genesis segacd sega32x saturn dreamcast gamegear pico').map(k => [k,'sega']),
]);
const HANDHELDS = new Set(list('gb gbc gba nds 3ds psp vita gamewatch pokemonmini gamegear lynx supervision gamecom ngp wonderswan ngage gizmondo playdate evercade'));
const NEITHER = new Set(['switch','switch2']);
const REPLACED = new Map(list('nes>snes snes>n64 n64>gamecube gamecube>wii wii>wiiu wiiu>switch switch>switch2 gb>gbc gbc>gba gba>nds nds>3ds sms>genesis genesis>saturn saturn>dreamcast ps1>ps2 ps2>ps3 ps3>ps4 ps4>ps5 psp>vita xbox_og>x360 x360>xone xone>xsx').map(x => x.split('>')));
const COMPUTERS = new Set(list('pc steam mac linux gog epic ea ubisoft battlenet gamevault'));

const later = (day, years) => String(Number(day.slice(0,4)) + years).padStart(4,'0') + day.slice(4);
const wordsOf = title => title.toLowerCase().normalize('NFC').replace(/[’]/g, "'").match(/[\p{L}\p{M}\p{N}']+/gu) || [];

// The day each game came out. IGDB keeps a release known only by its year on
// the first or last day of it, so those dates can't say what day it was.
function releaseDays(db) {
  const days = new Map();
  for (const { game_id, release_date } of db.prepare('SELECT game_id, release_date FROM game_meta WHERE igdb_id IS NOT NULL AND release_date IS NOT NULL').all()) {
    const time = igdbDay(release_date);
    if (time == null) continue;
    const day = dayKey(time);
    const whole = !/-(?:01-01|12-31)$/.test(day);
    days.set(game_id, { day, latest: whole ? day : day.slice(0,4) + '-12-31', whole });
  }
  return days;
}

/** Play in order of its start: `visit` once for each game and day, `copy` for every session, `session` for a timed one. */
export function oddPlay(db, earn, close) {
  const more = morePlay(earn, close), extra = encorePlay(earn, close);
  const released = releaseDays(db);
  const places = copyPlaces(db);
  const facts = new Map();
  const progress = sets.map(() => new Map());
  const birthdays = new Map(), decades = new Map(), systems = new Map(), homes = new Map(), makers = new Map();
  let ages, desk, carried;
  function about(id, title) {
    let known = facts.get(id);
    if (known) return known;
    const words = wordsOf(title), own = new Set(words), phrase = ` ${words.join(' ')} `;
    const fits = suited.filter(([,,,, x]) => x.phrase ? phrase.includes(` ${x.phrase} `) : list(x.words).some(w => own.has(w)));
    const numbers = [...own].filter(w => /^\d{1,4}$/.test(w)).map(Number).filter(n => n >= 2);
    facts.set(id, known = { fits, numbers, words });
    return known;
  }
  function hunt(id, words, day) {
    sets.forEach(({ id:key, need, places:wanted }, i) => {
      const seen = progress[i];
      if (seen.size >= need) return;
      for (const w of words) {
        const place = wanted.get(w);
        if (place == null || seen.has(place)) continue;
        seen.set(place, { day, id, word:w });
        if (seen.size === need - 1) close(key, day);
        if (seen.size === need) {
          const all = [...seen.values()], said = all.map(x => x.word[0].toUpperCase() + x.word.slice(1));
          earn(key, day, all.map(x => x.id), `Your titles had ${said.slice(0,-1).join(', ')} and ${said.at(-1)}.`, all[0].day);
        }
        return;
      }
    });
  }
  function age(id, day) {
    const release = released.get(id);
    if (!release) return;
    const { day:born, latest, whole } = release;
    if (ages?.day !== day) ages = { day, decades:new Map(), fresh:null, old:null };
    const decade = born.slice(0,3) + '0s';
    for (const n of [10,20,30]) if (later(latest,n) <= day) earn('vintage' + n, day, [id], `This game came out in ${born.slice(0,4)}.`);
    if (decade === '1980s') earn('eighties', day, [id], `This game came out in ${born.slice(0,4)}.`);
    if (decade === '1990s') earn('nineties', day, [id], `This game came out in ${born.slice(0,4)}.`);
    if (!ages.decades.has(decade)) {
      ages.decades.set(decade, id);
      if (ages.decades.size === 3) earn('threeDecades', day, [...ages.decades.values()], `One each from the ${[...ages.decades.keys()].sort().join(', the ').replace(/, the ([^,]+)$/, ' and the $1')}.`);
    }
    if (!decades.has(decade)) {
      decades.set(decade, { day, id });
      if (decades.size === 4) close('fiveDecades', day);
      if (decades.size === 5) earn('fiveDecades', day, [...decades.values()].map(x => x.id), 'Your games come from five different decades.', decades.values().next().value.day);
    }
    if (born.slice(0,4) === day.slice(0,4)) ages.fresh ??= id;
    if (later(latest,20) <= day) ages.old ??= id;
    if (ages.fresh != null && ages.old != null) earn('oldAndNew', day, [ages.old,ages.fresh], 'One was brand new. The other had been out for 20 years or more.');
    if (!whole) return;
    if (born === day) earn('launchDay', day, [id], 'You played on the day it came out.');
    if (born === ago(day,1)) earn('dayAfter', day, [id], 'You played the day after it came out.');
    if (born <= day && ago(day,6) <= born) earn('launchWeek', day, [id], 'You played in its first week.', born);
    if (born > day) earn('early', day, [id], 'You played before it was officially out.');
    if (born < day && born.slice(5) === day.slice(5)) {
      const n = Number(day.slice(0,4)) - Number(born.slice(0,4));
      earn('cakeDay', day, [id], `It came out ${n} year${n === 1 ? '' : 's'} earlier, to the day.`);
      if (n === 10) earn('tenCandles', day, [id], 'It came out exactly ten years earlier.');
      if (n === 25) earn('quarterCentury', day, [id], 'It came out exactly 25 years earlier.');
    }
    const twin = birthdays.get(born);
    if (!twin) birthdays.set(born, { day, id });
    else if (twin.id !== id) earn('sameBirthday', day, [twin.id,id], 'Both games came out on the same day.', twin.day);
  }
  // Two sessions of one copy on one day say the same about where it was played.
  const checked = new Set();
  function place(entry, id, day) {
    if (desk?.day !== day) { desk = { day, on:new Map() }; checked.clear(); }
    if (checked.has(entry)) return;
    checked.add(entry);
    const where = places(entry, day);
    if (!where) return;
    const { on:today } = desk;
    if (!homes.has(id)) homes.set(id, new Map());
    const home = homes.get(id);
    if (!home.has(where)) {
      home.set(where, day);
      if (home.size === 2) earn('secondHome', day, [id], 'You’ve played this one on two different systems.', home.values().next().value);
    }
    if (!today.has(where)) {
      today.set(where, id);
      const ids = () => [...new Set(today.values())];
      if (today.size === 2) earn('twoSystems', day, ids(), 'You played on two systems in one day.');
      if (today.size === 3) earn('threeSystems', day, ids(), 'You played on three systems in one day.');
      const pair = (key, a, b, note) => {
        const x = [...today.keys()].find(a), y = [...today.keys()].find(b);
        if (x && y) earn(key, day, [...new Set([today.get(x), today.get(y)])], note);
      };
      pair('nineties16', k => MAKERS.get(k) === 'nintendo', k => MAKERS.get(k) === 'sega', 'Nintendo and Sega, on the same day.');
      pair('bigSmall', k => MAKERS.has(k) && !HANDHELDS.has(k) && !NEITHER.has(k), k => HANDHELDS.has(k), 'One on the big screen, one in your hands.');
      for (const k of today.keys()) if (today.has(REPLACED.get(k))) earn('upgrade', day, [...new Set([today.get(k), today.get(REPLACED.get(k))])], 'You played on a console and its replacement in one day.');
    }
    const before = systems.get(where);
    systems.set(where, { day, id, first:before?.first ?? day });
    if (!before) {
      if (systems.size === 5) close('sixSystems', day);
      if (systems.size === 6) earn('sixSystems', day, [...new Set([...systems.values()].map(x => x.id))], 'You’ve played on six different systems.', systems.values().next().value.first);
    }
    const maker = MAKERS.get(where);
    if (maker) {
      makers.set(maker, { day, id });
      const three = ['nintendo','sony','xbox'].map(m => makers.get(m));
      if (three.every(x => x && x.day >= ago(day,6))) earn('peaceTreaty', day, [...new Set(three.map(x => x.id))], 'Nintendo, PlayStation and Xbox, all in one week.', three.map(x => x.day).sort()[0]);
    }
    if (HANDHELDS.has(where) && carried?.day !== day) {
      carried = { day, run: carried?.day === ago(day,1) ? [...carried.run.slice(-4), id] : [id] };
      if (carried.run.length === 4) close('commuter', day);
      if (carried.run.length === 5) earn('commuter', day, [...new Set(carried.run)], 'Five days in a row on a handheld.', ago(day,4));
    }
    const launch = consoleLaunch(where);
    if (!launch) return;
    if (before && later(before.day,1) <= day) earn('dusty', day, [id], 'This console had been waiting for a year or more.', before.day);
    if (before && later(before.day,5) <= day) earn('attic', day, [id], 'This console had been waiting for five years or more.', before.day);
    if (later(launch,20) <= day) earn('twentyYears', day, [id], `This console first came out in ${launch.slice(0,4)}.`);
    if (launch < '1990') earn('cartridge', day, [id], `This console first came out in ${launch.slice(0,4)}.`);
    else if (launch < '2000') earn('wirelessless', day, [id], `This console first came out in ${launch.slice(0,4)}.`);
    if (launch <= day && day < later(launch,1)) earn('newMachine', day, [id], 'This console was less than a year old.');
  }
  return {
    visit(day, weekday, id, title, first) {
      more.visit(day, weekday, id, title);
      extra.visit(day, id, title);
      const { fits, numbers, words } = about(id, title);
      for (const [key,,,, x] of fits) if (x.day?.(day, weekday)) earn(key, day, [id], `The title suited the day: ${new Date(day + 'T12:00:00').toLocaleDateString('en-US', { weekday:'long', month:'long', day:'numeric' })}.`);
      for (const n of numbers) {
        if (n === Number(day.slice(8))) earn('rightNumber', day, [id], `A title with ${n} in it, on day ${n} of the month.`);
        if (n >= 1900 && n <= 2099) {
          const year = Number(day.slice(0,4));
          if (n === year) earn('currentYear', day, [id], `You played it in ${n}.`);
          if (year - n >= 25) earn('fromThePast', day, [id], `${n} was ${year - n} years ago when you played it.`);
        }
      }
      if (first) hunt(id, words, day);
      age(id, day);
    },
    copy: place,
    session(day, minute, row) {
      const { id, title, minutes } = row;
      more.session(day, minute, row);
      extra.session(day, minute, row);
      const { fits, numbers } = about(id, title);
      for (const [key,,,, x] of fits) if (x.minute?.(minute)) earn(key, day, [id], `The title suited the hour. You started at ${Math.floor(minute / 60) % 12 || 12}:${String(minute % 60).padStart(2,'0')} ${minute < 720 ? 'am' : 'pm'}.`);
      for (const n of numbers) {
        if (n === minutes) earn('saysSo', day, [id], `The title said ${n}, and you played for ${n} minutes.`);
        if (n <= 12 && n % 12 === Math.floor(minute / 60) % 12) earn('onTheHour', day, [id], `The title said ${n}, and so did the clock.`);
      }
    },
    finish(id, day, done) {
      const release = released.get(id);
      if (!release) return;
      const { day:born, latest, whole } = release;
      if (day && later(latest,20) <= day) earn('lateFinish', day, [id], `This game came out in ${born.slice(0,4)}.`);
      if (!whole) return;
      if (day && born <= day && ago(day,6) <= born) earn('firstWeekFinish', day, [id], 'You beat it in its first week.', born);
      if (day && born < day && born.slice(5) === day.slice(5)) earn('birthdayFinish', day, [id], 'You beat it on the anniversary of its release.');
      if (done && born < done && born.slice(5) === done.slice(5)) earn('birthdayPerfect', done, [id], 'You reached 100% on the anniversary of its release.');
    },
  };
}

// What a copy was played on: a console, "pc", or nothing when it doesn't say.
function copyPlaces(db) {
  const copies = new Map();
  const read = db.prepare('SELECT platform, meta FROM entries WHERE id=?');
  return (entry, day) => {
    let copy = copies.get(entry);
    if (!copy) {
      const { platform, meta } = read.get(entry);
      copy = copyConsoles(platform, meta);
      // an account that never said which of its consoles leaves nothing to go by
      if (platform === 'xbox' && copy.keys.length === 4 || platform === 'psn' && copy.keys.length === 2) copy.keys = [];
      copies.set(entry, copy);
    }
    return pickByDay(copy.keys, day) || (COMPUTERS.has(copy.place) ? 'pc' : null);
  };
}
