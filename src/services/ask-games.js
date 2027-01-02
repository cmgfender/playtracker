// A few plain words for "What should I play?": "90s RPGs", "short co-op", "something like Hades but not
// horror". Fixed rules and no language model: the words only narrow the games. (Outside the library they are also
// looked for at IGDB: suggest-outside.js.)
// How a game feels ("cozy", "rainy night") is read by vibes.js. What was understood is said back, and so is any word nothing in the library matches.
import { HttpError } from '../util.js';
import { readVibes, vibesOf } from './vibes.js';
import { libraryTags } from './steamtags.js';
import { memo, SMALL } from './stats.js';

/** What a word asks for: its name, the words for it, and the IGDB tags that fit it (any of them). */
const TAGS = [
  ['Role-playing', /\b(?:j|c|a)?rpgs?\b|\brole[- ]?playing\b/, ['Role-playing (RPG)']],
  ['Shooter', /\b(?:shooters?|fps)\b/, ['Shooter']],
  ['Platformer', /\bplatform(?:ers?|ing)\b/, ['Platform']],
  ['Puzzle', /\bpuzz(?:les?|lers?)\b/, ['Puzzle']],
  ['Racing', /\b(?:racing|racers?|driving)\b/, ['Racing']],
  ['Strategy', /\b(?:strateg(?:y|ic)|tactic(?:s|al)|rts|4x|turn[- ]based)\b/, ['Strategy', 'Real Time Strategy (RTS)', 'Turn-based strategy (TBS)', 'Tactical', '4X (explore, expand, exploit, and exterminate)']],
  ['Simulation', /\b(?:sims?|simulat(?:ors?|ion))\b/, ['Simulator']],
  ['Sports', /\bsports?\b/, ['Sport']],
  ['Fighting', /\b(?:fight(?:ing|ers?)|beat ?'?em ups?)\b/, ['Fighting', "Hack and slash/Beat 'em up"]],
  ['Point-and-click', /\bpoint[- ](?:and|&|n)[- ]click\b/, ['Point-and-click']],
  ['Visual novel', /\bvisual novels?\b/, ['Visual Novel']],
  ['Card or board', /\b(?:cards?|deck[- ]?builders?|board)\b/, ['Card & Board Game']],
  ['Music', /\b(?:music|rhythm)\b/, ['Music']],
  ['Arcade', /\barcade\b/, ['Arcade']],
  ['Indie', /\bindies?\b/, ['Indie']],
  ['Adventure', /\badventures?\b/, ['Adventure']],
  ['Action', /\baction\b/, ['Action']],
  ['Horror', /\b(?:horror|scary)\b/, ['Horror']],
  ['Survival', /\bsurvival\b/, ['Survival']],
  ['Stealth', /\b(?:stealth|sneaky)\b/, ['Stealth']],
  ['Open world', /\bopen[- ]world\b/, ['Open world']],
  ['Sandbox', /\bsandbox\b/, ['Sandbox']],
  ['Fantasy', /\bfantasy\b/, ['Fantasy']],
  ['Science fiction', /\b(?:sci[- ]?fi|science fiction|space)\b/, ['Science fiction']],
  ['Comedy', /\bcomed(?:y|ies)\b/, ['Comedy']],
  ['Mystery', /\b(?:myster(?:y|ies)|detectives?)\b/, ['Mystery']],
  ['Historical', /\bhistor(?:y|ical)\b/, ['Historical']],
  ['War', /\b(?:war|military)\b/, ['Warfare']],
  ['Party', /\bparty\b/, ['Party']],
  ['For kids', /\b(?:kids?|children|family)\b/, ['Kids']],
  ['Co-op', /\bco[- ]?op(?:erative)?\b/, ['Co-operative']],
  ['Split screen', /\b(?:split[- ]?screen|couch)\b/, ['Split screen']],
  ['Single player', /\b(?:single[- ]?player|solo)\b/, ['Single player']],
  ['Multiplayer', /\b(?:multi[- ]?player|online|with (?:my )?friends)\b/, ['Multiplayer', 'Co-operative', 'Split screen', 'Massively Multiplayer Online (MMO)', 'Battle Royale']],
  ['First person', /\bfirst[- ]person\b/, ['First person']],
  ['Third person', /\bthird[- ]person\b/, ['Third person']],
  ['Isometric', /\b(?:isometric|top[- ]down)\b/, ['Bird view / Isometric']],
  ['Side view', /\b(?:side[- ]?scroll(?:ers?|ing)|2d)\b/, ['Side view']],
  ['VR', /\b(?:vr|virtual reality)\b/, ['Virtual Reality']],
];
const FILLER = new Set(('a an the and or of in on at to for from with by about that which is are was were be it its this some any something anything '
  + 'i im me my we us you want wanna need find give get gimme recommend suggest pick please play playing tonight now really very quite kind sort bit little '
  + 'more most lot stuff thing things one ones good game games videogame videogames mood vibe vibes feel feeling like there have not but no made what should can could lets just').split(' '));
export const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Who is playing: the IGDB modes that say a game is for that, and Steam's players' words for it. */
export const WHO = {
  solo: { modes: ['Single player'], tags: ['Singleplayer'] },
  couch: { modes: ['Split screen'], tags: ['Local Co-Op', 'Split Screen', 'Local Multiplayer', '4 Player Local', 'Party Game'] },
  online: { modes: ['Multiplayer', 'Co-operative', 'Massively Multiplayer Online (MMO)', 'Battle Royale'], tags: ['Online Co-Op', 'Multiplayer', 'Massively Multiplayer'] },
};
const SAID = 0.15; // of its strongest tag: fewer, and it is a slip
/** Is this a game for that? One nothing is known of is not. game: { kinds: Set of IGDB names, steam } */
export const playsWith = (who, { kinds, steam }) => WHO[who].modes.some((m) => kinds?.has(m)) || WHO[who].tags.some((t) => (steam?.get(t) || 0) >= SAID);

/** A sitting, never the length of the whole game. Bare durations can be titles ("12 Minutes"). */
export function sessionRequest(raw) {
  if (typeof raw !== 'string' || raw.length > 160) return null;
  const match = /\b(?:(i(?:['’]ve)? (?:only )?(?:have|got)(?: got)?|got|for) )?(?:(\d{1,4})[- ]?(minutes?|mins?|m|hours?|hrs?|h)|half an hour|an hour)( to play| session| to spare)?\b/i.exec(raw);
  if (!match) return null;
  // Also allow compact times and comma-separated budgets. Keep bare words such as "12 Minutes" searchable.
  if (!match[1] && !match[4] && !/^\d+(?:m|h)$/i.test(raw.trim())
      && !/,\s*$/.test(raw.slice(0, match.index)) && !/^\s*,/.test(raw.slice(match.index + match[0].length))) return null;
  const minutes = match[2] ? Number(match[2]) * (/^h/i.test(match[3]) ? 60 : 1) : /half/i.test(match[0]) ? 30 : 60;
  if (minutes < 5 || minutes > 1440) return null;
  const rest = raw.replace(match[0], ' ').replace(/\s+/g, ' ').replace(/^[,\s]+|[,\s]+$/g, '');
  return { minutes, rest: fold(rest).split(' ').some((w) => w && !FILLER.has(w)) ? rest : '' };
}

/** -> { vibes, unvibes: [name in vibes.js], whole (all that was typed), from, to (years), min, max (minutes of a typical main story), any: [[tags]], without: [tag], like, terms, chips: [text] } */
export function parseAsk(raw, year) {
  if (typeof raw !== 'string' || !fold(raw)) throw new HttpError(400, 'Say what you’re after, like “90s RPGs”.');
  if (raw.length > 160) throw new HttpError(400, 'Keep it under 160 characters.');
  const q = { avoid: [], from: null, to: null, min: null, max: null, any: [], without: [], like: null, terms: [], chips: [], vibes: [], unvibes: [], whole: fold(raw) };
  let text = ` ${raw.toLowerCase().replace(/’/g, "'").replace(/[–—]/g, '-')} `;
  const take = (re) => {
    const m = re.exec(text);
    if (m) text = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`;
    return m;
  };
  text = text.replace(/\s+/g, ' ');
  const like = take(/(?:^ *|\b(?:games?|something|anything|stuff|more) )(?:similar to|like) (?!a (?:movie|film|book|tv show|rainy|quiet|slow|sunny|snowy)\b|the old days\b)(.+?)(?=,| but | without | except | from the | from \d| under | $)/);
  if (like) q.like = fold(like[1]);
  // Preserve exclusions across a list before one half is consumed as a mood and the other as a genre.
  const exclude = 'scary|horror|gore|gory|violent|violence|stressful|tense|hard|difficult|spooky|dark|combat|shooters?|racing|puzzles?|platformers?|rpgs?|multiplayer|strategy|sports?|jump[- ]?scares?';
  const list = new RegExp(String.raw`\b(?:no|not|nothing|without) (?:too )?(?:${exclude})(?:(?:, | or | and )(?:${exclude})\b)+`, 'g');
  text = text.replace(list, (words) => words.replace(/, | or | and /g, ' no '))
    .replace(/\b(?:nothing|not|no) (?:too )?long\b/g, 'short');
  const felt = readVibes(text);
  q.vibes = felt.vibes; q.unvibes = felt.without; text = felt.rest;
  q.chips.push(...q.vibes, ...q.unvibes.map((v) => `Not ${v[0].toLowerCase()}${v.slice(1)}`));

  const decade = take(/\b(early |late )?(19|20)?(\d)0'?s\b/);
  let m;
  if (decade) {
    const d = Number(decade[3]) * 10;
    const start = (decade[2] ? Number(decade[2]) * 100 : d > year % 100 ? 1900 : 2000) + d;
    [q.from, q.to] = decade[1] === 'early ' ? [start, start + 3] : decade[1] === 'late ' ? [start + 6, start + 9] : [start, start + 9];
  } else if ((m = take(/\b((?:19|20)\d\d) ?(?:-|to|and) ?((?:19|20)\d\d)\b/))) [q.from, q.to] = [Number(m[1]), Number(m[2])].sort((a, b) => a - b);
  else if ((m = take(/\b(?:before|older than) ((?:19|20)\d\d)\b/))) q.to = Number(m[1]) - 1;
  else if ((m = take(/\b(after|since|newer than) ((?:19|20)\d\d)\b/))) q.from = Number(m[2]) + (m[1] === 'since' ? 0 : 1);
  else if ((m = take(/\bfrom ((?:19|20)\d\d)\b/))) q.from = q.to = Number(m[1]); // a bare year may be a title: "2048"
  else if (take(/\b(?:recent|new|newer|latest)\b/)) q.from = year - 2;
  else if (take(/\b(?:retro|classics?|old(?:er)?)\b/)) q.to = year - 20;
  if (q.from || q.to) q.chips.push(q.from && q.to ? (q.from === q.to ? `${q.from}` : `${q.from} to ${q.to}`) : q.from ? `${q.from} or later` : `Up to ${q.to}`);

  if ((m = take(/\b(?:under|less than|shorter than|up to|within|(?:finish|beat)(?: it)? in) (\d{1,3}) ?(?:hours?|hrs?|h)\b/))) q.max = Number(m[1]) * 60;
  else if ((m = take(/\b(?:over|more than|longer than|at least) (\d{1,3}) ?(?:hours?|hrs?|h)\b/))) q.min = Number(m[1]) * 60;
  else if (take(/\b(?:short|quick)\b/)) q.max = 600;
  else if (take(/\b(?:long|huge|epic)\b/)) q.min = 2400;
  if (q.max) q.chips.push(`Up to ${q.max / 60} h to finish`);
  if (q.min) q.chips.push(`${q.min / 60} h or more to finish`);

  // what it must not be, before what it should be
  for (let guard = 0; guard < 6; guard++) {
    const no = /\b(?:not|no|without|nothing|isn't|except)(?: (?:too|a|an|any|very|really))* /.exec(text);
    if (!no) break;
    const rest = text.slice(no.index + no[0].length);
    const hit = TAGS.map(([label, re, names]) => ({ label, names, m: re.exec(rest) })).find((g) => g.m?.index === 0);
    if (hit) { q.without.push(...hit.names); q.chips.push(`No ${hit.label.toLowerCase()}`); }
    const word = hit?.m[0] ?? /^[\p{L}\p{N}'-]+/u.exec(rest)?.[0] ?? '';
    if (!hit && word) q.avoid.push(fold(word));
    text = `${text.slice(0, no.index)} ${rest.slice(word.length)}`;
  }
  const either = [];
  for (const [label, re, names] of TAGS) {
    if (!re.exec(text)) continue;
    const or = new RegExp(`(?:${re.source})\\s+or\\b`).test(text) || new RegExp(`\\bor\\s+(?:${re.source})`).test(text);
    if (or) either.push({ label, names }); else { q.any.push(names); q.chips.push(label); }
    for (let i = 0; i < 4 && take(re); i++); // every time it is said
  }
  if (either.length) { q.any.push(either.flatMap((g) => g.names)); q.chips.push(either.map((g) => g.label).join(' or ')); }
  q.terms = [...new Set(fold(text).split(' ').filter((w) => w.length > 1 && !FILLER.has(w)))].slice(0, 6);
  return q;
}

/**
 * Which of these games ({ id, title }) fit the words. What is not known about a game is not a yes.
 * { ids: Set, understood: [text], ignored: [word] }: with nothing understood, no game fits.
 */
export function askGames(db, raw, games, now = Date.now()) {
  return fitting(parseAsk(raw, new Date(now).getFullYear()), games, libraryFacts(db));
}

/** What the library knows of its games: { meta: Map id -> { release_date, ttb_main, summary }, tags: Map id -> as addTag() makes them, steam: Map id -> what Steam's players call it }. */
export function libraryFacts(db) {
  // (asked again with every few words you try: read once per data version, where there is room to hold it)
  return SMALL ? readFacts(db) : memo(db, 'library-facts', () => readFacts(db));
}

function readFacts(db) {
  const meta = new Map(db.prepare('SELECT game_id, release_date, ttb_main, summary FROM game_meta').all().map((m) => [m.game_id, m]));
  const tags = new Map();
  for (const t of db.prepare("SELECT game_id, kind, name FROM game_tags WHERE kind IN ('genre', 'theme', 'mode', 'perspective', 'franchise', 'developer', 'publisher')").iterate()) {
    if (!tags.has(t.game_id)) tags.set(t.game_id, { kinds: new Set(), all: [] });
    addTag(tags.get(t.game_id), t.kind, t.name);
  }
  return { meta, tags, steam: libraryTags(db) };
}

export function addTag(g, kind, name) {
  if (['genre', 'theme'].includes(kind) && name !== 'Indie') g.like = (g.like || new Set()).add(name);
  if (!['franchise', 'developer', 'publisher'].includes(kind)) g.kinds.add(name);
  g.all.push(name);
  return g;
}

/**
 * askGames() with the facts given. With a vibe in the words, felt says how well each game fits: Map(id -> { fit, by }).
 * from: { games, tags } to find the "like" game in, when it is not one of `games`.
 */
export function fitting(q, games, { meta, tags, steam }, from = { games, tags }) {
  // "Dark Souls" is a game, not a mood
  if (q.whole.includes(' ') && (q.vibes.length || q.unvibes.length || q.avoid.length || q.from || q.to || q.any.length || q.min || q.max)) {
    const titled = games.filter((g) => q.vibes.length || q.unvibes.length || q.avoid.length
      ? ` ${fold(g.title)} `.includes(` ${q.whole} `) : fold(g.title) === q.whole);
    if (titled.length) return { ids: new Set(titled.map((g) => g.id)), understood: [`“${q.whole}”`], ignored: [], felt: new Map() };
  }
  const felt = new Map();
  const NONE = { kinds: new Set(), all: [] };
  const named = q.like ? from.games.filter((g) => fold(g.title) === q.like || fold(g.title).startsWith(`${q.like} `)).sort((a, b) => a.title.length - b.title.length || a.id - b.id)[0] : null;
  const its = named && from.tags.get(named.id)?.like;
  let pool = games.filter((g) => {
    const m = meta.get(g.id);
    const t = tags.get(g.id) || NONE;
    if (q.from || q.to) {
      const y = m?.release_date ? new Date(m.release_date).getUTCFullYear() : null;
      if (y == null || y < (q.from || 0) || y > (q.to || 9999)) return false;
    }
    if ((q.min || q.max) && !(m?.ttb_main > 0 && m.ttb_main >= (q.min || 0) && m.ttb_main <= (q.max || Infinity))) return false;
    if (!q.any.every((names) => names.some((n) => t.kinds.has(n)))) return false;
    if (q.without.length && (!t.kinds.size || q.without.some((n) => t.kinds.has(n)))) return false;
    // A Steam horror tag still counts even when the only IGDB genre is Adventure.
    if (q.without.includes('Horror') && ['Horror', 'Survival Horror', 'Psychological Horror', 'Jump Scare'].some((tag) => steam?.get(g.id)?.get(tag) >= SAID)) return false;
    if (q.vibes.length || q.unvibes.length) {
      const f = vibesOf(q.vibes, q.unvibes, { steam: steam?.get(g.id), kinds: t.kinds, summary: m?.summary });
      if (!f) return false;
      if (q.vibes.length) felt.set(g.id, f);
    }
    if (q.like) {
      if (!its || g === named || !t.like) return false;
      if ([...its].filter((n) => t.like.has(n)).length < Math.max(1, Math.ceil(its.size / 2))) return false;
    }
    return true;
  });
  const used = []; const ignored = [];
  // A word following "without" must never narrow the pool to games containing it.
  for (const term of new Set([...q.avoid, ...q.terms])) {
    const forms = [` ${term} `, ` ${term}s `, ...(term.length > 4 && term.endsWith('s') ? [` ${term.slice(0, -1)} `] : [])];
    const hits = pool.filter((g) => {
      const words = ` ${fold([g.title, meta.get(g.id)?.summary, ...(tags.get(g.id)?.all || [])].join(' '))} `;
      return forms.some((f) => words.includes(f));
    });
    if (q.avoid.includes(term)) {
      const blocked = new Set(hits);
      pool = pool.filter((g) => !blocked.has(g));
      if (hits.length) used.push(`Without “${term}”`); else ignored.push(`without ${term}`);
    } else if (hits.length) { pool = hits; used.push(`“${term}”`); } else ignored.push(term);
  }
  if (q.like && !named) ignored.push(q.like);
  const understood = [...q.chips, ...(named ? [`Like ${named.title}`] : []), ...used];
  return { ids: new Set(understood.length ? pool.map((g) => g.id) : []), understood, ignored, felt };
}
