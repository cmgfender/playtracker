// An offline, hand-picked starting shelf, not a ranking. Years refer to the original
// North American console releases. Optional ranges are orientation only, never play
// entries. See docs/REMEMBER.md for sources and scope.
import { BY_KEY, yearless } from './franchises/catalog.js';
import { entryOf } from './franchises/match.js';
import { hardwareYears } from './franchises/parts.js';
import { normalizeTitle } from './titles.js';
import { moreGames } from './classic-systems.js';
import { LAUNCH, END } from './playoptions.js';
import { PLAYED_ON } from './playedon.js';
import { saneTimes } from './igdb.js';
import { HttpError } from '../util.js';

const shelves = {
  n64: [
    [1996, 'Super Mario 64', 'Jumping through paintings in the castle', '10–15', ['Mario 64']],
    [1996, 'Pilotwings 64', 'Hang gliders and the rocket belt'],
    [1996, 'Wave Race 64', 'Jet skis and red and yellow buoys'],
    [1996, 'Star Wars: Shadows of the Empire', 'The Battle of Hoth'],
    [1997, 'Mario Kart 64', 'The train on Kalimari Desert'],
    [1997, 'GoldenEye 007', 'Four friends on a split screen', null, ['GoldenEye', 'GoldenEye 64']],
    [1997, 'Star Fox 64', 'Taking different paths through the planets', '1–3', ['Lylat Wars']],
    [1997, 'Diddy Kong Racing', 'Planes, hovercraft and karts'],
    [1997, 'Turok: Dinosaur Hunter', 'The foggy jungle'],
    [1998, 'The Legend of Zelda: Ocarina of Time', 'The Temple of Time and the Master Sword', '25–30', ['Ocarina of Time', 'Zelda: Ocarina of Time']],
    [1998, 'Banjo-Kazooie', 'Collecting Jiggies with a bird in your backpack'],
    [1998, 'F-Zero X', 'Racing thirty machines at once'],
    [1998, 'Star Wars: Rogue Squadron', 'Flying an X-wing over Tatooine'],
    [1998, 'Yoshi’s Story', 'A pop-up book full of fruit'],
    [1999, 'Super Smash Bros.', 'Knocking friends off the stage'],
    [1999, 'Pokémon Snap', 'Photographing Pokémon from a rail car', '3–5'],
    [1999, 'Donkey Kong 64', 'Five Kongs and golden bananas', '25–30'],
    [1999, 'Mario Party', 'Mini-games and the spinning control stick'],
    [1999, 'Star Wars Episode I: Racer', 'Podracing on Tatooine'],
    [2000, 'The Legend of Zelda: Majora’s Mask', 'A falling moon and three days to save the town', null, ['Majora’s Mask', 'Zelda: Majora’s Mask']],
    [2000, 'Banjo-Tooie', 'The Isle o’ Hags'],
    [2000, 'Pokémon Stadium', 'The Transfer Pak and mini-games'],
    [2000, 'Mario Tennis', 'Waluigi on the court'],
    [2000, 'Mario Party 2', 'Costumes for every board'],
    [2001, 'Paper Mario', 'Star Spirits and turn-based battles'],
    [2001, 'Conker’s Bad Fur Day', 'A red squirrel trying to get home']
  ],
  gamecube: [
    [2001, 'Luigi’s Mansion', 'Catching ghosts with a vacuum', '5–8'],
    [2001, 'Super Smash Bros. Melee', 'Unlocking fighters and collecting trophies'],
    [2001, 'Pikmin', 'Olimar and the missing ship parts', '7–10'],
    [2001, 'Star Wars Rogue Squadron II: Rogue Leader', 'The Death Star trench run', null, ['Rogue Leader', 'Star Wars: Rogue Leader']],
    [2001, 'Super Monkey Ball', 'Tilting platforms above the clouds'],
    [2002, 'Super Mario Sunshine', 'Cleaning up Isle Delfino with FLUDD', '12–18'],
    [2002, 'Metroid Prime', 'Exploring Tallon IV through a visor', '12–16'],
    [2002, 'Animal Crossing', 'Paying off the house and meeting the neighbors'],
    [2002, 'Resident Evil Zero', 'Swapping between Rebecca and Billy', '10–14', ['Resident Evil 0']],
    [2002, 'Eternal Darkness: Sanity’s Requiem', 'The mansion and the sanity meter'],
    [2002, 'Star Fox Adventures', 'Exploring Dinosaur Planet'],
    [2003, 'The Legend of Zelda: The Wind Waker', 'Sailing the Great Sea in a red boat', '25–32', ['The Wind Waker', 'Zelda: The Wind Waker']],
    [2003, 'Mario Kart: Double Dash!!', 'Two drivers on one kart'],
    [2003, 'F-Zero GX', 'Racing through Mute City'],
    [2003, 'Soulcalibur II', 'Link as a guest fighter'],
    [2003, 'Viewtiful Joe', 'Slowing down an action movie'],
    [2004, 'Paper Mario: The Thousand-Year Door', 'Rogueport and the Crystal Stars', '28–35'],
    [2004, 'Pikmin 2', 'Underground caves full of treasure', '10–15'],
    [2004, 'Metroid Prime 2: Echoes', 'Switching between two worlds', '15–20'],
    [2004, 'Pokémon Colosseum', 'Rescuing Shadow Pokémon'],
    [2005, 'Resident Evil 4', 'Leon and the village bell', '14–19'],
    [2005, 'Super Mario Strikers', 'Five-a-side soccer and Super Strikes'],
    [2005, 'Fire Emblem: Path of Radiance', 'Ike and the Greil Mercenaries'],
    [2006, 'The Legend of Zelda: Twilight Princess', 'Wolf Link and Midna', '32–42', ['Twilight Princess', 'Zelda: Twilight Princess']]
  ]
};

// IGDB platform identifiers, grouped in the order shown in the system picker.
// Keep the same platform keys as manual playthroughs and the history charts.
const families = {
  Nintendo: { nes:[18], snes:[19], n64:[4], gamecube:[21], wii:[5], wiiu:[41], switch:[130], switch2:[508] },
  'Nintendo handhelds': { gb:[33], gbc:[22], gba:[24], nds:[20], '3ds':[37] },
  PlayStation: { ps1:[7], ps2:[8], ps3:[9], ps4:[48], ps5:[167], psp:[38], vita:[46] },
  Xbox: { xbox_og:[11], x360:[12], xone:[49], xsx:[169] },
  Sega: { sms:[64], genesis:[29], saturn:[32], dreamcast:[23] },
  'More systems': { atari2600:[59], pc:[6,13], arcade:[52], mobile:[34,39] },
};
const ids = Object.assign({}, ...Object.values(families));
export const systems = Object.entries(families).flatMap(([family, members]) =>
  Object.keys(members).map(key => ({ key, label: key === 'ps1' ? 'PlayStation (PS1)' : PLAYED_ON[key], family,
    start: LAUNCH[key] || ({ pc:1981, arcade:1971, mobile:2007 })[key], end: END[key] || null })));

const key = title => normalizeTitle(title).replace(/[^\p{Letter}\p{Number}]/gu, '');
// Use the series catalog and its hardware windows for same-name releases.
// An unresolved title stays excluded. Never guess a release from the latest year.
function releaseOf(title, year, hardware) {
  const versions = BY_KEY.get(normalizeTitle(yearless(title)));
  if (!versions || versions.length < 2) return null;
  const typed = /\(((?:19|20)\d{2})\)$/.exec(title);
  if (typed) year = Number(typed[1]);
  if (!year) {
    const span = hardwareYears(hardware);
    if (!span) return null;
    const sameEra = versions.filter(({e}) => e.year >= span[0] && (!span[1] || e.year <= span[1]));
    if (sameEra.length !== 1) return null;
    year = sameEra[0].e.year;
  }
  const hit = entryOf({title,release_year:year})?.e;
  return hit && Math.abs(hit.year - year) <= 1 ? hit.year : null;
}
function distinguish(game, year = game.year) {
  const release = releaseOf(game.title,year);
  return release ? {...game,release,library_title:yearless(game.title) + ' (' + release + ')'} : game;
}
const classics = Object.entries({ ...shelves, ...moreGames }).flatMap(([platform, rows]) => rows.map(([year, title, cue, hours, aliases]) =>
  distinguish({ platform, year, title, cue, hours: hours || null, aliases: aliases || [] })));

function knownGames(db) {
  const known = new Map(), matched = new Set();
  const rows = db.prepare(`SELECT g.title, e.title AS copy, m.name, m.igdb_id, m.release_date,
      COALESCE(json_extract(e.meta, '$.device'), json_extract(e.meta, '$.played_on'),e.platform) AS hardware
    FROM games g LEFT JOIN entries e ON e.game_id=g.id LEFT JOIN game_meta m ON m.game_id=g.id`);
  for (const row of rows.iterate()) {
    if (row.igdb_id) matched.add(row.igdb_id);
    const year = row.release_date ? new Date(row.release_date).getUTCFullYear() : null;
    for (const title of new Set([row.title,row.copy,row.name])) {
      if (!title) continue;
      const name = title.replace(/\s*\((?:N64|Nintendo 64|GCN|GameCube|PS[1-5]|PlayStation(?: [1-5])?|Xbox(?: 360| One)?|[A-Z]{2,3}S)\)$/i, '');
      const id = key(yearless(name));
      const release = releaseOf(name,year,row.hardware);
      if (!known.has(id)) known.set(id,new Set());
      known.get(id).add(release);
    }
  }
  return g => !matched.has(g.igdb_id) && ![g.title,...g.aliases].some(t => {
    const releases = known.get(key(yearless(t)));
    return releases && (!g.release || releases.has(null) || releases.has(g.release));
  });
}
export function missingClassics(db) {
  return classics.filter(knownGames(db));
}

// Track only results actually offered by this engine. A preview and save can
// verify the ID, title and platform without making network calls in a transaction.
const caches = new WeakMap();
function cacheFor(igdb) {
  if (!caches.has(igdb)) caches.set(igdb, { pages:new Map(), choices:new Map() });
  return caches.get(igdb);
}
function keep(map, k, v, cap) {
  map.delete(k);
  map.set(k, v);
  while (map.size > cap) map.delete(map.keys().next().value);
}
function edition(g, platform) {
  if (!Number.isSafeInteger(g?.id) || g.id < 1 || typeof g.name !== 'string' || !g.name.trim() || g.name.length > 200) return null;
  if (!Array.isArray(g.release_dates)) return null;
  const dates = g.release_dates.filter(d => d && ids[platform].includes(d.platform?.id ?? d.platform)
    && Number.isInteger(d.y) && d.y >= 1950 && d.y <= new Date().getFullYear() && (!d.date || d.date * 1000 <= Date.now()));
  const region = d => String(d.release_region?.region || '').toLowerCase().replace(/[^a-z]/g,'');
  const rank = d => region(d) === 'northamerica' ? 0 : region(d) === 'worldwide' ? 1 : 2;
  const release = dates.sort((a,b) => rank(a) - rank(b) || a.y - b.y)[0];
  if (!release) return null;
  const minutes = v => Math.round(v / 60);
  const time = saneTimes({ main:minutes(g.ttb?.hastily), extra:minutes(g.ttb?.normally), complete:minutes(g.ttb?.completely) }).main;
  const image = g.cover?.image_id;
  const title = g.name.trim();
  const local = classics.find(c => c.platform === platform && key(c.title) === key(title));
  const aliases = (Array.isArray(g.alternative_names) ? g.alternative_names : []).map(n => n?.name).filter(n => typeof n === 'string' && n.length <= 200);
  return distinguish({ platform, title, year: release.y, region: release.release_region?.region || 'First known release',
    cue: local?.cue || (Array.isArray(g.genres) ? g.genres : []).map(x => x?.name).filter(Boolean).slice(0,2).join(' · '),
    cover_url: typeof image === 'string' && /^[a-zA-Z0-9_-]+$/.test(image) ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${image}.jpg` : null,
    igdb_id: g.id, hours: time ? String(Math.max(.5, Math.round(time / 30) / 2)) : local?.hours || null,
    aliases: [...new Set([...(local?.aliases || []), ...aliases])] }, g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : release.y);
}

export async function discoverClassics(db, igdb, params) {
  const platform = params.platform;
  const year = Number(params.year || 0), page = Number(params.page || 0), size = 40;
  const query = String(params.q || '').trim();
  if (!Object.hasOwn(ids,platform) || !Number.isInteger(page) || page < 0 || page > 99 || query.length > 90 ||
    /\p{Cc}/u.test(query) || (params.year && (!Number.isInteger(year) || year < 1950 || year > new Date().getFullYear()))) {
    throw new HttpError(400,'Choose a system, release year or shorter title.');
  }
  if (!igdb?.configured()) throw new HttpError(409,'Connect IGDB in Game details to browse more releases.');
  const {pages, choices} = cacheFor(igdb);
  const k = JSON.stringify([platform,year,query,page]);
  let entry = pages.get(k);
  if (!entry || entry.until <= Date.now()) {
    const result = igdb.browseReleases({ ids:ids[platform], query, year, page, size });
    entry = { result, until:Date.now() + 600000 };
    keep(pages,k,entry,24);
  }
  let records;
  try { records = await entry.result; }
  catch {
    pages.delete(k);
    throw new HttpError(502,'IGDB is unavailable. You can still use the built-in games.');
  }
  const missing = knownGames(db);
  const items = [], seen = new Set();
  for (const record of records) {
    const game = edition(record, platform);
    if (!game || (year && game.year !== year) || !missing(game) || seen.has(key(game.library_title || game.title))) continue;
    seen.add(key(game.library_title || game.title));
    keep(choices, platform + ':' + record.id, { game, record:game.cover_url ? record : {...record,cover:null} }, 3000);
    items.push(game);
  }
  return { items, more:records.length === size && page < 99 };
}

export function checkMemories(db, rows, igdb) {
  const missing = knownGames(db);
  const selected = new Set(), matched = new Set();
  return rows.map(row => {
    const choice = row.igdb_id != null && igdb?.configured() && cacheFor(igdb).choices.get(row.platform + ':' + row.igdb_id);
    const game = row.igdb_id == null ? classics.find(g => g.title === row.title && g.platform === row.platform) : choice?.game;
    if (!game || game.title !== row.title || game.platform !== row.platform || (choice && game.igdb_id !== row.igdb_id) ||
        !missing(game) || selected.has(key(game.library_title || game.title)) || (choice && matched.has(game.igdb_id))) {
      throw new HttpError(409, 'A game was added twice, is already in your library or needs a fresh lookup. Check your selections before saving.');
    }
    selected.add(key(game.library_title || game.title));
    if (choice) matched.add(game.igdb_id);
    if (row.year != null && (!Number.isInteger(row.year) || row.year < game.year)) {
      throw new HttpError(400, 'Choose the release year on this system or later, or leave the year open.');
    }
    return {title:game.library_title || game.title,record:choice?.record};
  });
}
