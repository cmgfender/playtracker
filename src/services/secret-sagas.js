// Sagas: one idea carried through several games. Most look at the names and
// descriptions of dated achievements, the rest at the days you beat a game.
// Names differ between stores and editions, so each rule reads both texts.
import { crossovers as more } from './secret-crossovers.js';

// Most names are plain letters with nothing to straighten, and a big library has tens of thousands of them.
const SIMPLE = /^[!-~]+(?: [!-~]+)*$/;
export const plain = text => text && SIMPLE.test(text) ? text.toLowerCase() : (text || '').toLowerCase().normalize('NFC').replace(/[™®©]/g, '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();

// A remaster, a remake or another edition is the same chapter of its story.
const EDITION = /\s*[-:(]*\s*(?:\b(?:remastered|remaster|remake|redux|reloaded|hd|base game|director's cut|goty|(?:definitive|ultimate|legendary|complete|game of the year|anniversary|enhanced|special|deluxe|gold) edition)\b|\((?:19|20)\d\d\)).*$/;
export const chapter = title => plain(title).replace(EDITION, '') || plain(title);

const gears = title => /e-day|judgment|tactics/.exec(title)?.[0] ?? /\d/.exec(title)?.[0] ?? '1';
// The Master Chief Collection says in each description which game it means.
function halo(title, text) {
  const inside = text.match(/\b(?:halo: ?reach|halo:? ?ce\b|halo [234](?=:)|h3: ?odst)/)?.[0];
  const name = inside || title;
  return /reach|odst|infinite|wars 2|wars/.exec(name)?.[0] ?? /[2345]/.exec(name)?.[0] ?? 'ce';
}
const callOfDuty = title => /call of duty 4|warfare remastered/.test(title) ? 'modern warfare' : chapter(title);
const either = (a, b) => title => a.test(title) ? 'a' : b.test(title) ? 'b' : null;

const HARDEST = /\b(?:complet|finish|beat|clear)\w*\b.*\b(?:insane|insanity|legendary|veteran|nightmare|professional|inferno|zealot|impossible|grounded|death incarnate)\b/;

// `title` picks the games and `text` the achievements, read as "name: description".
// Without `text` the games have to be beaten. `key` says what counts as one
// step, `need` how many different steps it takes, and `whole` does it alone.
const rules = [
  ['insane', 'Certifiable', 'The doctors gave up on you after the third war.', 'Unlock the achievements for finishing the campaign on Insane in three different Gears of War games.',
    { title:/gears/, text:/\b(?:all (?:campaign )?acts|the campaign)\b(?!.*(?:hardcore|experienced|ironman)).*\binsane\b/, key:gears, need:3, note:'You finished three Gears campaigns on Insane.' }],
  ['seriously', 'Are you serious?', 'They keep asking. You keep answering.', 'Unlock a “Seriously” achievement in two different Gears of War games.',
    { title:/gears/, text:/^seriously\b/, key:gears, need:2, note:'Two Gears games asked “Seriously?” and you were.' }],
  ['fallen', 'Nobody left behind', 'You brought every name home, twice.', 'Unlock the achievements for finding every COG tag or every collectible in two different Gears of War games.',
    { title:/gears/, text:/\b(?:recover|find|found|collect)\w* all (?:\d+ |of )?(?:the )?(?:campaign )?(?:cog tags|collectibles)/, key:gears, need:2, note:'You found everything there was to find in two Gears games.' }],
  ['reclaimer', 'Reclaimer', 'Three rings, three wars, no easy way through any of them.', 'Unlock the achievements for finishing the campaign on Legendary in three different Halo games. The Master Chief Collection counts each game.',
    { title:/\bhalo\b/, text:/\b(?:every (?:level|mission)|campaign(?: missions)?|main missions)\b.*\bon legendary\b/, key:halo, need:3, whole:/all campaigns on legendary/, note:'You finished Halo on Legendary three times over.' }],
  ['boneyard', 'Boneyard', 'Your shelf has more heads on it than a natural history museum.', 'Unlock an achievement for finding a skull in three different Halo games.',
    { title:/\bhalo\b/, text:/\b(?:claim|collect|find|found|locate|discover)\w*\b.*\bskulls?\b/, key:halo, need:3, note:'You brought home a skull from three Halo games.' }],
  ['tank', 'Tank beats everything', 'The heavy vehicle came home without a scratch.', 'Unlock “Tank Beats Everything” or “Tank Still Beats Everything” in a Halo game.',
    { title:/\bhalo\b/, text:/^tank (?:still )?beats everything/, need:1, note:'You kept the Scorpion in one piece on Legendary.' }],
  ['oldSoldier', 'Old soldier', 'Three tours of duty, and none of them were training.', 'Unlock an achievement for playing on Veteran in three different Call of Duty games.',
    { title:/call of duty|^modern warfare/, text:/\bon veteran\b/, key:callOfDuty, need:3, note:'You served on Veteran in three Call of Duty games.' }],
  ['horsemen', 'Four horsemen', 'They ride in one at a time. You met them all.', 'Unlock The First, Second, Third and Fourth Horseman in Call of Duty 4: Modern Warfare or its remaster.',
    { title:/call of duty|^modern warfare/, text:/^the (?:first|second|third|fourth) horseman\b/, key:(_, text) => text.split(' ')[1], need:4, note:'All four horsemen are behind you.' }],
  ['mileHigh', 'Sixty seconds upstairs', 'One minute, one aeroplane, no second chances.', 'Unlock “Mile High Club” in Call of Duty 4: Modern Warfare or its remaster.',
    { title:/call of duty|^modern warfare/, text:/^mile high club/, need:1, note:'You left the plane on Veteran, with a hostage and a parachute.' }],
  ['intel', 'Intelligence officer', 'Somebody keeps leaving secret laptops lying around.', 'Unlock an achievement for finding intel in two different Call of Duty games.',
    { title:/call of duty|^modern warfare/, text:/\bintel\b/, key:callOfDuty, need:2, note:'You brought back intel from two Call of Duty games.' }],
  ['spectre', 'Beyond hardcore', 'The galaxy asked for its toughest commander, more than once.', 'Unlock the achievements for finishing two Mass Effect games on Insanity.',
    { title:/mass effect/, text:/\b(?:complete|finish)\w*\b(?!.*\bhardcore\b).*\binsanity\b/, key:chapter, need:2, whole:/(?:two|three) games\b.*\binsanity/, note:'You finished Mass Effect on Insanity twice over.' }],
  ['heartbreaker', 'Heartbreaker', 'One love letter crossed the galaxy. The other crossed Thedas.', 'Unlock a romance achievement in a Mass Effect game and another in a Dragon Age game.',
    { title:/mass effect|dragon age/, text:/romanc|romantic|paramour|relationship/, key:title => title.slice(0,4), need:2, note:'One romance in space, one among dragons.' }],
  ['knifeFight', 'Never bring a gun', 'The herbs were for the cuts.', 'Unlock an achievement about a knife in three different Resident Evil games.',
    { title:/resident evil/, text:/\bkni(?:fe|ves)\b/, key:chapter, need:3, note:'You brought a knife to three Resident Evil games.' }],
  ['cleanHands', 'Clean hands', 'Two whole adventures, and everyone is still breathing.', 'Unlock an achievement for finishing something without killing anyone in two different games.',
    { text:/without (?:killing (?:anyone|anybody|any (?:humans?|enemies)|a single)|anyone dying)/, key:chapter, need:2, note:'Two games, and nobody died by your hand.' }],
  ['gnome', 'Gnome and away', 'He is small, he is ceramic, and he keeps following you.', 'Unlock an achievement about a gnome in two different games.',
    { text:/\bgnomes?\b/, key:chapter, need:2, note:'Two games had a gnome for you to look after.' }],
  ['cake', 'Second helping', 'You were promised dessert. Twice.', 'Unlock an achievement with the word “cake” in two different games.',
    { text:/\bcakes?\b/, key:chapter, need:2, note:'Cake was served in two different games.' }],
  ['badDreams', 'Bad dreams', 'You wake up. It happens again. You wake up.', 'Unlock an achievement with the word “nightmare” in three different games.',
    { text:/\bnightmares?\b/, key:chapter, need:3, note:'Three games gave you nightmares.' }],
  ['shambling', 'They keep getting up', 'Slow, hungry, and in far too many of your games.', 'Unlock an achievement with the word “zombie” in three different games.',
    { text:/\bzombies?\b/, key:chapter, need:3, note:'Three games had zombies to spare.' }],
  ['unseen', 'Nobody saw a thing', 'Three crime scenes, no witnesses.', 'Unlock an achievement for not being seen, spotted, caught or detected in three different games.',
    { text:/without (?:ever )?being (?:seen|spotted|caught|detected|noticed)|\bundetected\b/, key:chapter, need:3, note:'You slipped through three games unseen.' }],
  ['unscathed', 'Not a scratch', 'Three times they swung. Three times they missed.', 'Unlock an achievement for taking no damage in three different games.',
    { text:/without (?:taking|receiving|suffering|getting|losing) (?:any |a )?(?:damage|hits?|health)\b|without being hit/, key:chapter, need:3, note:'Three games never laid a finger on you.' }],
  ['deathless', 'One life to live', 'The continue screen has never met you.', 'Unlock an achievement for not dying in two different games.',
    { text:/without (?:ever )?dying|without a (?:single )?death/, key:chapter, need:2, note:'You stayed alive in two games when it counted.' }],
  ['stopTheClock', 'Beat the clock', 'Three stopwatches, all still showing time to spare.', 'Unlock an achievement with a time limit in seconds, minutes or hours in three different games.',
    { text:/\b(?:under|within|less than) (?:\d+|an?|one|two|three|five|ten) (?:seconds?|minutes?|hours?)\b|\b\d+ (?:seconds|minutes|hours) or less\b/, key:chapter, need:3, note:'You beat the clock in three different games.' }],
  ['hardMode', 'Glutton for punishment', 'Every menu warned you. You scrolled to the bottom anyway.', 'Unlock an achievement for finishing something on Insane, Insanity, Legendary, Veteran, Nightmare, Professional, Inferno, Zealot, Impossible, Grounded or Death Incarnate in five different games.',
    { text:HARDEST, key:chapter, need:5, note:'Five games, always on one of their hardest settings.' }],
  ['headshots', 'Aim higher', 'Five games agreed on where to look.', 'Unlock an achievement about headshots in five different games.',
    { text:/\bhead ?shots?\b/, key:chapter, need:5, note:'Five games counted your headshots.' }],
  ['chainsaw', 'Lumberjack', 'There was not a single tree in either forest.', 'Unlock an achievement about a chainsaw in two different games.',
    { text:/\bchainsaws?\b/, key:chapter, need:2, note:'You started a chainsaw in two different games.' }],
  ['goodBoy', 'Good boy', 'The world could wait. There was a head to scratch.', 'Unlock an achievement for petting an animal.',
    { text:/\b(?:pet|petted|petting|pat|patted|stroked?|cuddled?)\b.*\b(?:dogs?|cats?|animals?|wolf|horses?|fox|puppy|kitten|capybaras?)\b/, need:1, note:'You stopped to pet somebody.' }],
  ['plumbing', 'Plumbing inspector', 'Somebody had to check whether it worked.', 'Unlock an achievement about a toilet.',
    { text:/\btoilets?\b/, need:1, note:'You gave the plumbing your full attention.' }],
  ['poultry', 'Poultry in motion', 'They crossed the road, and you were waiting.', 'Unlock an achievement about a chicken in two different games.',
    { text:/\bchickens?\b/, key:chapter, need:2, note:'Chickens featured in two of your games.' }],
  ['failure', 'Failing upward', 'You lost. They gave you a prize for it.', 'Unlock an achievement for dying or being killed in two different games.',
    { text:/: (?:you )?(?:die|died|get killed|got killed|be killed|were killed|kill yourself|killed yourself)\b/, key:chapter, need:2, note:'Two games rewarded you for dying.' }],
  ['detective', 'World’s greatest detective', 'Three long nights, one very pointy silhouette.', 'Unlock achievements in three different Batman: Arkham games.',
    { title:/batman.*arkham/, text:/./, key:title => /asylum|city|origins|knight|vr|shadow/.exec(title)?.[0], need:3, note:'You kept watch over Gotham in three Arkham games.' }],
  ['ancestors', 'Blood memory', 'Five ancestors have borrowed your hands.', 'Unlock achievements in five different Assassin’s Creed games.',
    { title:/assassin's creed/, text:/./, key:chapter, need:5, note:'You lived five lives in Assassin’s Creed.' }],
  ['petrol', 'Track day, road trip', 'One of them has lap times. The other has a festival.', 'Unlock achievements in a Forza Motorsport game and a Forza Horizon game.',
    { title:/forza/, text:/./, key:title => /motorsport|horizon/.exec(title)?.[0], need:2, note:'You raced on the track and on the open road.' }],
  ['wastes', 'War never changes', 'Three heavy doors rolled open onto the same bad weather.', 'Unlock achievements in three different Fallout games.',
    { title:/fallout/, text:/./, key:chapter, need:3, note:'You walked out into the wasteland three times.' }],
  ['lighthouse', 'There’s always a lighthouse', 'One city under the sea, one above the clouds.', 'Unlock achievements in BioShock Infinite and in BioShock or BioShock 2.',
    { title:/bioshock/, text:/./, key:title => /infinite/.test(title) ? 'sky' : 'sea', need:2, note:'You visited both Columbia and Rapture.' }],
  ['grandparents', 'Founding fathers', 'The two oldest names in the business of running and shooting.', 'Unlock achievements in a Doom game and a Wolfenstein game.',
    { title:/\bdoom\b|wolfenstein/, text:/./, key:either(/\bdoom\b/, /wolfenstein/), need:2, note:'You called on both Doom and Wolfenstein.' }],
  ['rings', 'Ring bearer', 'You dropped them. You picked them up. You dropped them again.', 'Unlock an achievement about rings in two different Sonic games.',
    { title:/\bsonic\b/, text:/\brings?\b/, key:chapter, need:2, note:'Two Sonic games counted your rings.' }],
  ['scrolls', 'Hey, you’re finally awake', 'You were a prisoner. Then you were a prisoner again.', 'Unlock achievements in Oblivion and Skyrim.',
    { title:/oblivion|skyrim/, text:/./, key:title => /oblivion|skyrim/.exec(title)[0], need:2, note:'You escaped into Cyrodiil and into Skyrim.' }],

  ['finishFight', 'Finish the fight', 'The green suit is ready to retire. You helped.', 'Beat Halo: Combat Evolved, Halo 2 and Halo 3 in any order. Anniversary editions count.',
    { title:/^halo(?:$| 2| 3$|: combat evolved|: ce\b|: campaign evolved)/, key:title => /[23]/.exec(title)?.[0] ?? 'ce', need:3, note:'You saw the first three Halo stories through.' }],
  ['triforce', 'It’s dangerous to go alone', 'Three times you were handed a sword, and three times it worked out.', 'Beat three different Legend of Zelda games.',
    { title:/\bzelda\b/, key:chapter, need:3, note:'You saved Hyrule, or somewhere like it, three times.' }],
  ['notFinal', 'Not so final', 'They keep saying it is the last one.', 'Beat three different Final Fantasy games.',
    { title:/final fantasy/, key:chapter, need:3, note:'Three final fantasies, and none of them were.' }],
  ['cardboard', 'Kept you waiting', 'Nobody ever suspects the box.', 'Beat three different Metal Gear games.',
    { title:/metal gear/, key:chapter, need:3, note:'You completed the mission in three Metal Gear games.' }],
  ['bonfires', 'Praise the sun', 'You died more often than anyone will ever know. Then you didn’t.', 'Beat three of these: Demon’s Souls, Dark Souls, Dark Souls II, Dark Souls III, Bloodborne, Sekiro and Elden Ring.',
    { title:/demon's souls|dark souls|bloodborne|sekiro|^elden ring(?!.*nightreign)/, key:chapter, need:3, note:'Three of the hardest worlds around, all beaten.' }],
  ['fortune', 'Small beginnings', 'The ledge crumbled. It always crumbles.', 'Beat three different Uncharted games.',
    { title:/\buncharted\b/, key:chapter, need:3, note:'You found three lost places, and broke most of them.' }],
  ['wakeUp', 'Wake up', 'It took him thirteen years to finish the page.', 'Beat Alan Wake and Alan Wake 2.',
    { title:/^alan wake(?:$| 2| ii| remastered)/, key:title => /wake (?:2|ii)\b/.test(title) ? 'second' : 'first', need:2, note:'You got him out of the lake. Mostly.' }],
  ['witcher', 'Toss a coin', 'One white wolf, three long contracts.', 'Beat The Witcher, The Witcher 2 and The Witcher 3.',
    { title:/^the witcher(?:$|:? enhanced| 2| 3)/, key:title => /[23]/.exec(title)?.[0] ?? '1', need:3, note:'You saw all three of Geralt’s stories through.' }],
  ['redeemed', 'Told in order', 'The second story happened first. You noticed.', 'Beat Red Dead Redemption 2, then beat Red Dead Redemption on a later day.',
    { title:/^red dead redemption/, key:title => /redemption (?:2|ii)\b/.test(title) ? 'before' : 'after', order:['before','after'], need:2, note:'You followed the gang to its end, in the order it happened.' }],
  ['gVaults', 'Vault hunter', 'Three planets, and a small robot who will not stop talking.', 'Unlock achievements in three different Borderlands games.',
    { title:/borderlands/, text:/./, key:chapter, need:3, note:'You went looking for a vault three times over.' }],
  ['gTombs', 'Grave robber', 'Three tombs, and you left all of them in worse condition.', 'Unlock achievements in three different Tomb Raider or Lara Croft games.',
    { title:/tomb raider|lara croft/, text:/./, key:chapter, need:3, note:'You raided three of Lara’s adventures.' }],
  ['gBarcode', 'Nice suit', 'The waiter, the gardener and the drummer all had the same haircut.', 'Unlock achievements in three different Hitman games.',
    { title:/^hitman/, text:/./, key:chapter, need:3, note:'You wore the tie in three Hitman games.' }],
  ['gBricks', 'Mind your feet', 'Everything you met fell apart into small, painful pieces.', 'Unlock achievements in four different LEGO games.',
    { title:/\blego\b/, text:/./, key:chapter, need:4, note:'Four worlds, all made of the same bricks.' }],
  ['gMadness', 'Did I ever tell you?', 'You climbed the same tower in three different countries.', 'Unlock achievements in three different Far Cry games.',
    { title:/far cry/, text:/./, key:chapter, need:3, note:'You did the same thing over and over in three Far Cry games.' }],
  ['gMascots', 'Cereal box heroes', 'One spins, one glides, and neither owns a shirt.', 'Unlock achievements in a Crash Bandicoot game and a Spyro game.',
    { title:/crash bandicoot|crash team|spyro/, text:/./, key:either(/crash/, /spyro/), need:2, note:'The bandicoot and the dragon both let you in.' }],
  ['gWhole', 'Aim for the limbs', 'Nobody could hear you, but you kept screaming to be polite.', 'Unlock achievements in two different Dead Space games.',
    { title:/^dead space/, text:/./, key:chapter, need:2, note:'You walked down the dark corridor in two Dead Space games.' }],
  ['gHerbs', 'Green, red and blue', 'You mixed them together and never asked what they were.', 'Beat three different Resident Evil games.',
    { title:/resident evil/, key:chapter, need:3, note:'You survived three Resident Evil stories.' }],
  ['gCastle', 'In another castle', 'You looked in all three. She was baking.', 'Beat three different games with Mario in the title.',
    { title:/\bmario\b/, key:chapter, need:3, note:'You saw three Mario games to the end.' }],
  ['gBadges', 'The very best', 'Eight badges, three times. You are running out of jacket.', 'Beat three different Pokémon games.',
    { title:/\bpok[eé]mon\b/, key:chapter, need:3, note:'You finished three Pokémon journeys.' }],
  ['gKaraoke', 'Karaoke night', 'You came for the crime. You stayed for the darts, the crane machine and the singing.', 'Beat three different Yakuza or Like a Dragon games.',
    { title:/yakuza|like a dragon/, key:chapter, need:3, note:'Three stories from the same loud streets.' }],
  ['gMasks', 'You’ll never see it coming', 'By day you did your homework.', 'Beat two different Persona games. A new edition is the same game.',
    { title:/^(?:shin megami tensei: )?persona \d/, key:title => /persona \d/.exec(title)[0], need:2, note:'You kept up your grades and saved the world, twice.' }],
  ['gBoy', 'Boy', 'He grew up while you were watching.', 'Beat God of War, then beat God of War Ragnarök on a later day.',
    { title:/^god of war(?:$|:? ragnar[oö]k)/, key:title => /ragnar/.test(title) ? 'second' : 'first', order:['first','second'], need:2, note:'You saw father and son through both winters.' }],
  ['gEndure', 'Endure and survive', 'The guitar was still in tune the second time.', 'Beat The Last of Us, then beat The Last of Us Part II on a later day.',
    { title:/^the last of us(?:$|:? part| remastered)/, key:title => /part (?:2|ii)\b/.test(title) ? 'second' : 'first', order:['first','second'], need:2, note:'You made it across the country, and then you went back.' }],
];
const crossing = more(chapter);
const cards = list => list.map(([id,name,hint,clue]) => [id,name,hint,clue]);
export const sagas = cards(rules), crossovers = cards(crossing);
const every = [...rules, ...crossing];
const unlocks = every.filter(r => r[4].text), endings = every.filter(r => !r[4].text);

// One watcher for each card. A step is a chapter of a series, or a game.
function follow(list, earn, close) {
  const steps = new Map(list.map(([id]) => [id, new Map()]));
  const byTitle = new Map(), done = new Set();
  // A card whose step is the game alone asks no more of a game once it has that step.
  const ofGame = x => !x.whole && !x.order && (x.key?.length ?? 0) < 2;
  // Every text asked at once whether any of the open cards for any game wants it. Most say no.
  let wanted, asked = -1;
  return {
    // The cards a title can count towards, less those settled: play comes in order, so one that has been found is.
    fits(title) {
      let found = byTitle.get(title);
      if (!found) {
        const t = plain(title);
        byTitle.set(title, found = { plain: t, at: done.size, cards: list.filter(([key,,,, x]) => !done.has(key) && (!x.title || x.title.test(t))) });
        found.named = found.cards.some(([,,,, x]) => x.title);
      } else if (found.at !== done.size) {
        found.at = done.size;
        found.cards = found.cards.filter(([key]) => !done.has(key));
        found.named = found.cards.some(([,,,, x]) => x.title);
      }
      return found;
    },
    /** Is there a card for any game that this text counts towards? */
    wants(text) {
      if (asked !== done.size) {
        asked = done.size;
        const open = list.filter(([key,,,, x]) => !x.title && !done.has(key)).map(([,,,, x]) => x.text);
        // (flags are one expression's own: a rule that came to have any would need asking by itself)
        wanted = !open.length ? null : open.some(text => text.flags) ? /(?:)/ : new RegExp(open.map(text => `(?:${text.source})`).join('|'));
      }
      return !!wanted?.test(text);
    },
    step(card, id, fit, text, day) {
      const [key,,,, x] = card;
      const alone = x.whole?.test(text);
      if (!alone && x.text && !x.text.test(text)) return;
      const seen = steps.get(key);
      const award = () => {
        const all = [...seen.values()];
        earn(key, day, [...new Set(all.map(s => s.id))], x.note, all[0].day);
        done.add(key);
      };
      if (alone) {
        earn(key, day, [id], x.note);
        done.add(key);
        return;
      }
      const name = x.key ? x.key(fit.plain, text) : 'once';
      if (ofGame(x)) fit.cards = fit.cards.filter(c => c !== card);
      if (name == null || seen.has(name)) return;
      if (x.order) {
        const last = [...seen.values()].at(-1);
        if (x.order[seen.size] !== name || last?.day === day) return;
      }
      seen.set(name, { day, id });
      if (seen.size === x.need) award();
      else if (seen.size === x.need - 1) close(key, day);
    },
  };
}

/** Dated achievements, oldest first, `called` the plain() of their name. */
export function sagaUnlocks(earn, close) {
  const watch = follow(unlocks, earn, close);
  return ({ id, title, called, description, day }) => {
    const fit = watch.fits(title);
    if (!fit.cards.length) return;
    const text = called + ': ' + plain(description);
    if (!fit.named && !watch.wants(text)) return;
    for (const card of fit.cards) watch.step(card, id, fit, text, day);
  };
}

/** `rows` holds whole, past dates only, in order of beating. */
export function sagaFinishes(rows, earn, close) {
  const watch = follow(endings, earn, close);
  for (const { id, title, day } of rows) {
    if (!day) continue;
    const fit = watch.fits(title);
    for (const card of fit.cards) watch.step(card, id, fit, '', day);
  }
}
