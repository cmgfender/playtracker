// How a game feels, for "What should I play?": "cozy", "dark and tense", "rainy night".
//
// IGDB says what a game is (a role-playing game, set in the future), hardly ever how it feels. Steam's
// players do: they tag each game (services/steamtags.js), and the more of them agree, the more a tag
// counts. A vibe is a few of those tags, each with how strongly it speaks for it, and what speaks against
// it. A game with no Steam page goes by its IGDB genres and themes and a few words of its summary, which
// say less, so it can never fit as well.
//
// Fixed lists and no language model.

/** The Steam tags that are read, by Steam's own number for them. */
export const STEAM_TAGS = {
  Casual: 597, Building: 1643, 'Tower Defense': 1645, Relaxing: 1654, Zombies: 1659, Survival: 1662, Puzzle: 1664, Horror: 1667, Stealth: 1687, 'Open World': 1695, Crafting: 1702, Surreal: 1710,
  Psychedelic: 1714, Roguelike: 1716, Comedy: 1719, 'Psychological Horror': 1721, Unforgiving: 1733, 'Fast-Paced': 1734, 'Hidden Object': 1738, 'Story Rich': 1742, Space: 1755, 'Great Soundtrack': 1756,
  Arcade: 1773, 'Visual Novel': 3799, Sandbox: 3810, Exploration: 3834, 'Post-apocalyptic': 3835, 'Local Co-Op': 3841, Multiplayer: 3859, Competitive: 3878, 'Old School': 3916, Immersive: 3934,
  Gothic: 3952, Roguelite: 3959, Epic: 3965, 'Survival Horror': 3978, Retro: 4004, Difficult: 4026, Thriller: 4064, Cyberpunk: 4115, Funny: 4136, Cinematic: 4145, Atmospheric: 4166, Addictive: 4190,
  Short: 4234, Colorful: 4305, 'City Builder': 4328, Dark: 4342, Gore: 4345, Abstract: 4400, 'Dark Fantasy': 4604, Violent: 4667, 'Replay Value': 4711, Cute: 4726, Romance: 4947, Dystopian: 5030,
  Psychological: 5186, 'Family Friendly': 5350, Destruction: 5363, Beautiful: 5411, Emotional: 5608, Detective: 5613, Mystery: 5716, 'Walking Simulator': 5900, 'Dark Humor': 5923, Noir: 6052,
  'Choices Matter': 6426, 'Hand-drawn': 6815, 'Party Game': 7178, 'Base Building': 7332, 'Local Multiplayer': 7368, Lovecraftian: 7432, Narrative: 7702, Investigation: 8369, 'Bullet Hell': 4885,
  'Life Sim': 10235, Snow: 9803, Supernatural: 10808, Experimental: 13782, Management: 12472, Nostalgia: 14720, Philosophical: 15277, Fishing: 15564, 'Split Screen': 10816, Cats: 17894,
  Nature: 30358, 'Souls-like': 29482, 'Jump Scare': 42089, 'Action Roguelike': 42804, 'Farming Sim': 87918, Cozy: 97376, Clicker: 379975, Automation: 255534, Wholesome: 552282, Idler: 615955,
  Singleplayer: 4182, 'Online Co-Op': 3843, 'Massively Multiplayer': 128, '4 Player Local': 4840,
  'Bullet Heaven': 723991, 'Boomer Shooter': 1023537, Decorating: 889937,
};
const NAMES = new Map(Object.entries(STEAM_TAGS).map(([name, id]) => [id, name]));
export const tagName = (id) => NAMES.get(id) || null;

const SCARY = { Horror: 1, 'Psychological Horror': 1, 'Survival Horror': 1, Gore: 0.9, Violent: 0.7, 'Jump Scare': 1 };
const HECTIC = { 'Fast-Paced': 0.9, 'Bullet Hell': 1, Competitive: 0.9, 'Boomer Shooter': 1 };
const HARD = { Difficult: 0.8, Unforgiving: 1, 'Souls-like': 1 };
// Read the time before matching a general mood. Wet weather alone is not evidence for noir.
const DAY_NAME = '(?:mon|tues|wednes|thurs|fri|satur|sun)day';
const RAIN = '(?:rain(?:y|ing)?|storm(?:y|ing)?|foggy|gloomy)';
const rainy = (time) => new RegExp(String.raw`\b${RAIN}(?: outside)?[- ](?:(?:this|${DAY_NAME}) )?(?:${time})s?(?: coffee)?\b`);
const MORNING = {
  tags: { Relaxing: 1, Cozy: 0.9, Wholesome: 0.75, 'Farming Sim': 0.7, Casual: 0.55, Puzzle: 0.5, Nature: 0.5, 'Life Sim': 0.55 },
  not: { ...SCARY, ...HECTIC, ...HARD }, igdb: ['Puzzle'], words: /\b(?:relax|peaceful|co[sz]y|gentle|garden|farm)\w*/i,
};
const DAYTIME = { tags: { Relaxing: 1, Cozy: 1, Casual: 0.6, 'Life Sim': 0.7, 'Farming Sim': 0.8, 'City Builder': 0.6, Management: 0.4, Building: 0.4, Wholesome: 0.8 }, not: { ...SCARY, ...HECTIC, ...HARD }, igdb: ['Simulator', 'Puzzle'], words: /\b(?:relax|peaceful|cozy|charming|farm)\w*/i };
const SUNNY = { tags: { Colorful: 0.9, Exploration: 0.3, Relaxing: 0.6, Nature: 0.7, Fishing: 0.6, 'Open World': 0.25, Cute: 0.4, Funny: 0.2 }, not: { ...SCARY, Dark: 1, Noir: 0.8, Snow: 0.8 }, igdb: ['Sport', 'Racing'], words: /\b(?:island|beach|summer|sun|ocean|sea)\b/i };
/**
 * name: { say: the words for it, tags: Steam's (how strongly, 0 to 1), not: what speaks against it,
 *   igdb: genres and themes, words: in a summary (both for a game Steam's players say nothing of),
 *   lean: it can be asked for more or less of in "Your taste" }
 * The scenes come first: "rainy night" is taken before "night" could mean anything else.
 */
export const VIBES = {
  'Rainy morning': { say: rainy('morning'), ...MORNING },
  'Rainy afternoon': { say: rainy('afternoon'), ...DAYTIME },
  'Rainy night': { say: rainy('night|evening|tonight'), tags: { Noir: 1, Mystery: 0.7, Detective: 0.7, Atmospheric: 0.5, Investigation: 0.6, 'Story Rich': 0.25, Cozy: 0.7, 'Walking Simulator': 0.3 }, not: { ...HECTIC, Gore: 0.6, 'Local Multiplayer': 0.4 }, igdb: ['Mystery'], words: /\b(?:rain|noir|detective|mystery|fog)\w*/i },
  'Rainy day': { say: new RegExp(String.raw`\b${RAIN}(?:[- ](?:day|weather|outside|${DAY_NAME}))*\b`), ...DAYTIME },
  'Before bed': { say: /\b(?:(?:quiet|relaxing|calm) )?(?:before (?:bed|sleep|bedtime)|bedtime|wind(?:ing)? down for bed)\b/, ...MORNING },
  'Low energy': { say: /\b(?:exhausted|worn out|drained|tired|low[- ]energy|burnt out|burned out|brain is fried)\b/, ...MORNING },
  'Jump scares': { say: /\bjump[- ]?scares?\b/, tags: { 'Jump Scare': 1 }, igdb: [], words: /\bjump[- ]?scares?\b/i },
  Roguelike: { say: /\brogue[- ]?likes?\b/, tags: { Roguelike: 1, 'Action Roguelike': 1 }, igdb: [], words: /\brogue[- ]?likes?\b/i },
  Roguelite: { say: /\brogue[- ]?lites?\b/, tags: { Roguelite: 1 }, igdb: [], words: /\brogue[- ]?lites?\b/i },
  'Short sessions': { say: /\b(?:lunch break|coffee break|short (?:bursts?|sessions?)|pick[- ]up[- ]and[- ]play)\b/, tags: { Arcade: 1, Casual: 0.9, Puzzle: 0.7, Roguelite: 0.5, Short: 0.5 }, igdb: ['Arcade', 'Puzzle'], words: /\b(?:short (?:runs?|rounds?|sessions?)|quick (?:rounds?|sessions?))\b/i },
  Farming: { say: /\b(?:farming|farm)(?: sim(?:ulator)?s?)?\b/, tags: { 'Farming Sim': 1 }, igdb: [], words: /\b(?:farm|farmer|farming|harvest crops)\b/i },
  Violent: { say: /\b(?:violence|violent)\b/, tags: { Violent: 1, Gore: 1 }, igdb: [], words: /\b(?:violence|violent|gory|gore)\b/i },
  Gory: { say: /\b(?:gore|gory|blood and guts)\b/, tags: { Gore: 1 }, igdb: [], words: /\b(?:gore|gory|bloodshed)\b/i },
  'Couch co-op': { say: /\b(?:(?:couch|local|sofa|same[- ]screen) co[- ]?op|co[- ]?op on (?:the )?(?:couch|sofa))\b/, tags: { 'Local Co-Op': 1 }, igdb: [], words: /\b(?:couch|local|sofa|same[- ]screen) co[- ]?op\b/i },
  'Online co-op': { say: /\bonline co[- ]?op\b/, tags: { 'Online Co-Op': 1 }, igdb: [], words: /\bonline co[- ]?op\b/i },
  'Snowed in': { say: /\b(?:snow(?:ed in|y|ing)?|winter(?:y)?|by the fire(?:place)?|fireplace)(?: (?:day|morning|afternoon|night|evening|weather|outside))*\b/, tags: { Snow: 1, Cozy: 0.8, 'Life Sim': 0.5, 'City Builder': 0.4, 'Story Rich': 0.2, Atmospheric: 0.35 }, not: { ...HECTIC }, igdb: [], words: /\b(?:snow|winter|frozen|ice)\w*/i },
  'Late night': { say: /\b(?:late(?: at)? night|midnight|after midnight|can'?t sleep|3 ?am|lights off|headphones on)\b/, tags: { Atmospheric: 0.6, Dark: 0.6, Noir: 0.8, Surreal: 0.5, Horror: 0.5, 'Great Soundtrack': 0.35, Cyberpunk: 0.6, Psychological: 0.6 }, not: { 'Family Friendly': 0.8, Cute: 0.5, 'Party Game': 0.8 }, igdb: ['Thriller', 'Horror'], words: /\b(?:night|dark|neon)\w*/i },
  'Sunny morning': { say: new RegExp(String.raw`\bsunny (?:(?:${DAY_NAME}) )?morning\b`), ...SUNNY },
  'Quiet morning': { say: new RegExp(String.raw`\b(?:(?:quiet|slow|lazy|early|peaceful|coffee|${DAY_NAME}) ){0,2}mornings?(?: coffee)?\b`), ...MORNING },
  'Slow afternoon': { say: /\b(?:lazy|slow|quiet|sunday|saturday) afternoon\b/, ...DAYTIME },
  'Lazy Sunday': { say: /\b(?:lazy|slow|quiet) sunday\b/, ...DAYTIME },
  'Easygoing': { say: /\b(?:(?:lazy|slow|quiet|hungover|sick) (?:saturday|day|weekend|evening)|hangover|easygoing)\b/, ...DAYTIME },
  'After work': { say: /\b(?:(?:after|long day(?: at)?|home from|hard day(?: at)?) (?:work|school)|(?:after (?:a )?)?(?:long|rough|bad|hard|stressful) (?:day|week)|wind(?:ing)? down|unwind)\b/, tags: { Relaxing: 1, Cozy: 0.9, Casual: 0.8, Arcade: 0.4, Funny: 0.3, Colorful: 0.35 }, not: { ...SCARY, ...HARD, Competitive: 0.9 }, igdb: ['Puzzle', 'Arcade'], words: /\b(?:relax|peaceful|cozy|simple)\w*/i },
  'Sunny evening': { say: /\b(?:summer(?:y)?|sunny|beach) (?:night|evening)\b/, ...SUNNY },
  'Summer day': { say: /\b(?:summer(?:y)?|sunny|beach|vacation|holiday)(?: (?:day|morning|afternoon|vibes?))*\b/, ...SUNNY },
  Spooky: { say: /\b(?:spook(?:y|ier)|creepy|eerie|haunted|halloween|ghosts?)\b/, tags: { Supernatural: 0.8, Horror: 0.7, 'Psychological Horror': 0.9, Gothic: 0.8, Lovecraftian: 0.9, 'Survival Horror': 0.8 }, igdb: ['Horror'], words: /\b(?:haunt|ghost|eerie|creepy|supernatural)\w*/i },
  'Easy on the brain': { say: /\b(?:(?:turn|switch|shut)(?:ing)? (?:my |your )?brain off|brain off|switch off|brainless|mindless|no thinking|zone out|zoning out|podcast|while (?:watching|listening)(?: to)?(?: tv| a show| a podcast| music)?)\b/, tags: { Casual: 0.9, Relaxing: 0.7, Arcade: 0.6, Clicker: 0.9, Idler: 0.9, 'Bullet Heaven': 1, Addictive: 0.6, Destruction: 0.5, 'Action Roguelike': 0.35, 'Farming Sim': 0.7 }, not: { ...HARD, 'Story Rich': 0.6, Mystery: 0.8, 'Psychological Horror': 0.9 }, igdb: ['Arcade'], words: /\b(?:simple|casual|arcade)\w*/i },
  Cozy: { say: /\b(?:co[sz](?:y|ier)|comfy|comforting|comfort|wholesome|heart-?warming|warm(?: and fuzzy)?|hygge|blanket)\b/, tags: { Cozy: 1, Wholesome: 1, Relaxing: 0.7, 'Life Sim': 0.6, 'Farming Sim': 0.8, Cute: 0.35, 'Family Friendly': 0.3, Decorating: 0.8 }, not: { ...SCARY, ...HECTIC, ...HARD, Dark: 0.8 }, igdb: [], words: /\b(?:cozy|cosy|charming|heartwarming|wholesome|peaceful)\b/i, lean: true },
  Relaxing: { say: /\b(?:quiet|relax(?:ing|ed|er)?|chill(?:ed|ing)?|calm(?:ing)?|peaceful|laid[- ]back|soothing|zen|low[- ]key|gentle|(?:no|low|stress)[- ](?:stress|free))\b/, tags: { Relaxing: 1, Cozy: 0.9, Casual: 0.45, Nature: 0.5, Fishing: 0.6, 'Farming Sim': 0.7, 'City Builder': 0.4 }, not: { ...SCARY, ...HECTIC, ...HARD }, igdb: [], words: /\b(?:relax|peaceful|calm|tranquil|serene)\w*/i, lean: true },
  Dark: { say: /\b(?:dark(?:er)?|grim|gritty|bleak|grimdark|oppressive)\b/, tags: { Dark: 1, 'Dark Fantasy': 0.9, Dystopian: 0.5, Gothic: 0.7, Lovecraftian: 0.7, Noir: 0.6, 'Psychological Horror': 0.6, 'Post-apocalyptic': 0.4 }, not: { 'Family Friendly': 1, Cute: 0.5, Cozy: 1 }, igdb: ['Horror'], words: /\b(?:dark|grim|bleak|brutal)\b/i, lean: true },
  Tense: { say: /\b(?:tense|tension|thrill(?:er|ing)|suspense(?:ful)?|nail[- ]?bit(?:er|ing)|on edge|edge of my seat|stressful)\b/, tags: { Thriller: 1, 'Survival Horror': 0.8, 'Psychological Horror': 0.8, Psychological: 0.5, Stealth: 0.4, Horror: 0.5 }, not: { Relaxing: 1, Cozy: 1, Casual: 0.5 }, igdb: ['Thriller', 'Horror', 'Stealth'], words: /\b(?:tense|thriller|suspense|hunted)\w*/i, lean: true },
  Emotional: { say: /\b(?:emotional|sad(?:der)?|moving|touching|heartfelt|heart-?breaking|tear-?jerker|cry|bittersweet|melanchol(?:y|ic)|the feels)\b/, tags: { Emotional: 1, Philosophical: 0.4, 'Story Rich': 0.3 }, not: { Competitive: 1, 'Party Game': 1 }, igdb: ['Drama'], words: /\b(?:emotional|moving|heartfelt|touching|grief|loss|bittersweet)\b/i, lean: true },
  'Story rich': { say: /\b(?:(?:good|great|strong|deep|rich)? ?(?:stor(?:y|ies)|narrative|plot|writing)(?:[- ](?:rich|driven|heavy))?|like a (?:movie|film|book|tv show)|cinematic|binge(?:able)?)\b/, tags: { 'Story Rich': 1, Narrative: 0.8, 'Choices Matter': 0.5, Cinematic: 0.5 }, not: { Competitive: 0.7 }, igdb: ['Visual Novel', 'Drama'], words: /\b(?:story|narrative|tale)\b/i, lean: true },
  Atmospheric: { say: /\b(?:atmospher(?:ic|e)|mood(?:y|ier)|immersive|get lost in|lose myself(?: in)?)\b/, tags: { Atmospheric: 1, Immersive: 0.7 }, igdb: [], words: /\b(?:atmospheric|immersive|haunting)\b/i, lean: true },
  Beautiful: { say: /\b(?:beautiful|gorgeous|pretty|stunning|breathtaking|scenic|eye candy)\b/, tags: { Beautiful: 1, 'Hand-drawn': 0.6, Colorful: 0.4 }, igdb: [], words: /\b(?:beautiful|gorgeous|stunning|breathtaking|hand-?(?:drawn|painted))\b/i, lean: true },
  'Fast and intense': { say: /\b(?:fast(?:er)?(?:[- ]paced)?|adrenaline|frantic|intense|chaotic|chaos|hectic|pumped(?: up)?|blow (?:stuff|things|off steam)(?: up)?|let off steam|angry|rage)\b/, tags: { 'Fast-Paced': 1, 'Bullet Hell': 0.9, 'Boomer Shooter': 1, Destruction: 0.6, 'Action Roguelike': 0.5 }, not: { Relaxing: 1, Cozy: 1, 'Walking Simulator': 1, 'Visual Novel': 1 }, igdb: ['Arcade', "Hack and slash/Beat 'em up"], words: /\b(?:fast-?paced|frantic|adrenaline|explosive|frenetic)\b/i, lean: true },
  Hard: { say: /\b(?:hard(?:er|core)?|difficult|challeng(?:e|ing)|punishing|brutal|souls-?likes?|tough)\b/, tags: { Difficult: 1, Unforgiving: 1, 'Souls-like': 1 }, not: { Casual: 0.5, Relaxing: 0.7 }, igdb: [], words: /\b(?:challenging|punishing|brutal|unforgiving|difficult)\b/i, lean: true },
  Easy: { say: /\b(?:easy(?: going)?|easier|beginner[- ]?friendly|simple)\b/, tags: { Casual: 0.9, Relaxing: 0.7, 'Family Friendly': 0.7, Cozy: 0.7 }, not: { ...HARD, 'Survival Horror': 0.6 }, igdb: ['Kids'], words: /\b(?:simple|casual|for all ages)\b/i },
  Funny: { say: /\b(?:fun(?:ny|nier)|comed(?:y|ies)|hilarious|silly|goofy|cheer (?:me )?up|laughs?|light-?hearted)\b/, tags: { Funny: 1, Comedy: 1, 'Dark Humor': 0.7 }, igdb: ['Comedy'], words: /\b(?:hilarious|comedy|comedic|humou?r|funny|absurd)\w*/i, lean: true },
  Weird: { say: /\b(?:weird|strange|surreal|trippy|bizarre|odd|out there|experimental|dream(?:y|-?like))\b/, tags: { Surreal: 1, Psychedelic: 1, Abstract: 0.8, Experimental: 0.9 }, igdb: [], words: /\b(?:surreal|bizarre|strange|psychedelic|dream)\w*/i, lean: true },
  Cute: { say: /\b(?:cute|adorable|cats?)\b/, tags: { Cute: 1, Cats: 0.9, Wholesome: 0.7 }, not: { ...SCARY }, igdb: ['Kids'], words: /\b(?:cute|adorable|charming)\b/i },
  'Thought-provoking': { say: /\b(?:thought[- ]provoking|make(?:s)? me think|think(?:y|ing)|deep|philosoph(?:y|ical)|clever|smart)\b/, tags: { Philosophical: 1, Psychological: 0.7, Puzzle: 0.5, 'Choices Matter': 0.4 }, not: { Clicker: 1 }, igdb: ['Puzzle'], words: /\b(?:philosoph|puzzl|question|mind)\w*/i },
  Exploring: { say: /\b(?:explor(?:e|ing|ation)|wander(?:ing)?|roam(?:ing)?|get lost|road trip)\b/, tags: { Exploration: 1, 'Open World': 0.6, 'Walking Simulator': 0.7 }, igdb: ['Open world'], words: /\bexplor\w*/i, lean: true },
  'Great music': { say: /\b(?:(?:great|good|amazing|killer) (?:music|soundtrack|ost|tunes)|soundtrack|ost|vibes? and music)\b/, tags: { 'Great Soundtrack': 1 }, igdb: ['Music'], words: /\b(?:soundtrack|music|score)\b/i },
  Creative: { say: /\b(?:creative|build(?:ing)?(?: (?:stuff|things|something))?|make (?:stuff|things|something))\b/, tags: { Building: 1, 'Base Building': 0.8, 'City Builder': 0.9, Crafting: 0.4, Sandbox: 0.6, Decorating: 0.9, Automation: 0.7 }, igdb: ['Sandbox'], words: /\b(?:build|craft|creat)\w*/i },
  'One more turn': { say: /\b(?:one more (?:turn|run|go|round)|addict(?:ive|ing)|can'?t put (?:it )?down|quick runs?|replayable)\b/, tags: { Addictive: 1, 'Replay Value': 0.8, Roguelite: 0.7, Roguelike: 0.7, 'Action Roguelike': 0.7, 'Bullet Heaven': 0.8 }, igdb: [], words: /\b(?:roguelike|roguelite|addictive|procedural)\w*/i, lean: true },
  Nostalgic: { say: /\b(?:nostalgi(?:c|a)|childhood|like the old days|throwback)\b/, tags: { Nostalgia: 1, Retro: 0.8, 'Old School': 0.9 }, igdb: [], words: /\b(?:classic|retro|nostalgi)\w*/i },
  'On the couch together': { say: /\b(?:with (?:my |the |a )?(?:wife|husband|girlfriend|boyfriend|partner|kids?|family|roommates?|son|daughter|brother|sister)|date night|game night|people over|together|pass the controller)\b/, tags: { 'Local Co-Op': 1, 'Split Screen': 1, 'Local Multiplayer': 0.9, 'Party Game': 0.9 }, igdb: ['Split screen', 'Party', 'Co-operative'], words: /\b(?:couch|local (?:co-?op|multiplayer)|party)\b/i },
};
/** The vibes "Your taste" can ask for more or less of. */
export const LEAN_VIBES = Object.keys(VIBES).filter((k) => VIBES[k].lean);
/** What a game must reach to be called one. */
export const FITS = 0.4;
const WITHOUT_STEAM = 0.55; // the most a game can fit without Steam's tags

const SAID = Object.entries(VIBES).map(([name, v]) => [name, new RegExp(v.say.source, 'g')]);
const NOT = /\b(?:not|no|without|nothing|isn't|except)(?: (?:too|a|an|any|very|really|so|that))* /g;
/** The vibes in some words (lower case): { vibes: [name], without: [name], rest: the text without them }. */
export function readVibes(text) {
  const vibes = []; const without = [];
  // "not too hard": what it must not be, first. Any other "not" is left for the words that follow it
  text = text.replace(/\bno stress\b/g, 'low stress').replace(/\bno thinking\b/g, 'mindless');
  text = text.replace(NOT, (no) => `${no.trimEnd()}\uE000`);
  for (const [name, re] of SAID) {
    const next = text.replace(re, (said, ...more) => {
      const at = more.findLast((x) => typeof x === 'number');
      (text[at - 1] === '\uE000' ? without : vibes).push(name);
      return '\uE001';
    });
    text = next;
  }
  text = text.replace(/\b(?:not|no|without|nothing|isn't|except)(?: (?:too|a|an|any|very|really|so|that))*\uE000\uE001/g, ' ').replace(/[\uE000\uE001]/g, ' ');
  return { vibes: [...new Set(vibes)], without: [...new Set(without)], rest: text };
}

/**
 * How well a game fits several at once, or null when it does not: every one of them has to be there, if only
 * a little, and none of `without`. A game nothing is known of is not a yes. -> { fit, by: [Steam tag] }
 */
export function vibesOf(vibes, without, game) {
  const all = vibes.map((name) => vibeOf(name, game));
  const fit = all.length ? all.reduce((a, x) => a + x.fit, 0) / all.length : 1;
  if (fit < FITS || all.some((x) => x.fit < FITS / 2)) return null;
  if (without.length && (!(game.steam?.size || game.kinds?.size) || without.some((name) => vibeOf(name, game).fit >= FITS))) return null;
  return { fit, by: [...new Set(all.flatMap((x) => x.by.slice(0, all.length > 1 ? 2 : 3)))].slice(0, 3) };
}
/** Why a game fits, in Steam's players' words, or null. */
export const vibeText = (by) => (by.length ? `Steam’s players call it ${by.length > 1 ? `${by.slice(0, -1).join(', ')} and ${by.at(-1)}` : by[0]}` : null);

/**
 * How well a game fits a vibe, 0 to 1, and the Steam tags that say so (strongest first).
 * game: { steam: Map(tag -> 0..1, how much of its players' say it has) | null, kinds: Set of IGDB names, summary }
 */
export function vibeOf(name, { steam, kinds, summary }) {
  const v = VIBES[name];
  if (steam?.size) {
    const by = [];
    let miss = 1; // each tag that fits leaves less doubt
    for (const [tag, w] of Object.entries(v.tags)) { const s = w * (steam.get(tag) || 0); if (s > 0.1) { miss *= 1 - s; by.push([tag, s]); } }
    const against = Math.max(0, ...Object.entries(v.not || {}).map(([tag, w]) => w * (steam.get(tag) || 0)));
    return { fit: (1 - miss) * (1 - against), by: by.sort((a, b) => b[1] - a[1]).map(([tag]) => tag) };
  }
  const said = v.igdb.some((n) => kinds?.has(n));
  const told = v.words.test(summary || '');
  // (a word in a summary may be about anything: enough only for what no genre says)
  return { fit: said && told ? WITHOUT_STEAM : said || told ? 0.42 : 0, by: [] };
}
