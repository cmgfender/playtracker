// An offline, hand-picked starting shelf, not a ranking. Years refer to the original
// North American console releases. Optional ranges are orientation only, never play
// entries. See docs/REMEMBER.md for sources and scope.
import { yearless } from './franchises/catalog.js';
import { releaseOf, splitSystem } from './franchises/parts.js';
import { normalizeTitle } from './titles.js';
import { moreGames } from './classic-systems.js';
import { LAUNCH, END } from './playoptions.js';
import { dayOf } from './statusdates.js';
import { knownLaunch, calendarDay, launchDay, localDay, copyPlatform, copyLabel } from './release-evidence.js';
import { familyOf } from './platforms.js';
import { PLAYED_ON, playedOn } from './playedon.js';
import { saneTimes } from './igdb.js';
import { findOrCreateGame } from './library.js';
import { scanRows, HttpError } from '../util.js';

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
    [2001, 'Super Smash Bros. Melee', 'Unlocking fighters and collecting trophies', null, ['Super Smash Brothers Melee', 'SSBM']],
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
function distinguish(game, year = game.year) {
  const release = releaseOf(game.title,year);
  return release ? {...game,release,library_title:yearless(game.title) + ' (' + release + ')'} : game;
}
const classics = Object.entries({ ...shelves, ...moreGames }).flatMap(([platform, rows]) => rows.map(([year, title, cue, hours, aliases]) =>
  distinguish({ platform, year, title, release_on: launchDay(platform,title), cue, hours: hours || null, aliases: aliases || [] })));

// Match only a unique title on the named system. Never apply a shelf date
// from a different console or to a different numbered edition.
const bySystem = new Map();
for (const game of classics) {
  for (const title of [game.title,game.library_title,...game.aliases]) {
    if (!title) continue;
    const id = game.platform+':'+key(title);
    bySystem.set(id,bySystem.has(id) && bySystem.get(id)!==game ? null : game);
  }
}
// A hand-entered title can describe several games. Use the copy the user
// named, never the first normalized title. Look up the decorated names we
// generate on Remember too, so repeat plays find the same game.
export function manualDestination(db,title,system,igdbId) {
  const {platform,label}=playedOn(system);
  const scoped=platform!=='other';
  const hardware=splitSystem(title);
  if (hardware.system && scoped && playedOn(hardware.system).platform!==platform)
    throw new HttpError(400,'The title says '+hardware.system+' but you chose '+label+'. Check which copy you played.');
  const local=bySystem.get(platform+':'+key(hardware.name));
  const names=new Set([title,local?.title,local?.library_title].filter(Boolean));
  if (scoped) for (const name of [...names]) names.add(name+' ('+label+')');
  const keys=[...new Set([...names].map(normalizeTitle))];
  const games=db.prepare(`SELECT g.id,g.title,g.merge_locked,m.igdb_id FROM games g
    LEFT JOIN game_meta m ON m.game_id=g.id WHERE g.norm_title IN (${keys.map(()=>'?')})`).all(...keys);
  const copies=db.prepare('SELECT title,platform,meta FROM entries WHERE game_id=? AND excluded=0');
  const matches=games.filter(g=>{
    if (igdbId && g.igdb_id && g.igdb_id!==igdbId) return false;
    if (!scoped) return !g.merge_locked;
    const entries=copies.all(g.id);
    // A locked, explicitly named console copy may receive another play on
    // that system. Never pick an arbitrary member of a split pair.
    if (g.merge_locked && !splitSystem(g.title).system) return false;
    return entries.some(e=>copyPlatform(e)===platform);
  });
  if (matches.length>1 || (!scoped && games.length>1))
    throw new HttpError(409,'There are several copies of '+title+'. Open the one you played in Librarian or enter a more specific title and system.');
  const target=matches[0];
  const separate=!target && games.length>0 && scoped;
  const name=local?.library_title || title;
  return {target,separate,title:separate && !hardware.system ? name+' ('+label+')' : title};
}

export function manualGame(db,dest,coverUrl,now) {
  if (dest.target) {
    if (coverUrl) db.prepare("UPDATE games SET cover_url=? WHERE id=? AND COALESCE(cover_url,'')=''").run(coverUrl,dest.target.id);
    return dest.target.id;
  }
  const gid=findOrCreateGame(db,{title:dest.title,coverUrl},{autoMerge:false,now});
  if (dest.separate) db.prepare('UPDATE games SET merge_locked=1 WHERE id=?').run(gid);
  return gid;
}

export function dateTypedPlay(p,title,b,now) {
  if (!p.start && !p.end) return p;
  const {name,system} = splitSystem(title);
  if (system && PLAYED_ON[p.platform]!==system) return p;
  const game = bySystem.get(p.platform+':'+key(name));
  if (!game) return p;
  const floor = game.release_on || game.year+'-01-01';
  if (p.year_only && Number(b.year)===game.year && !b.at_release) {
    dateMemory(p,game,{year:game.year},now);
  } else if ([p.start,p.end].some(d => d && dayOf(d)<floor)) {
    throw new HttpError(400, game.title+' on '+p.label+' came out in North America '+(game.release_on ? 'on '+game.release_on : 'in '+game.year)+'. Check the year or system.');
  }
  return p;
}

// Classify copies, not titles. Unknown hardware is deliberately conservative.
// Running this again at save time protects against a sync while the shelf is open.
function knownGames(db, owned) {
  const known = new Map();
  const add = (k, value) => {
    if (!known.has(k)) known.set(k,[]);
    known.get(k).push(value);
  };
  for (const r of scanRows(db, `SELECT g.id,g.title,g.hidden,e.title AS copy,e.meta,e.platform,m.name,m.igdb_id,m.release_date
    FROM games g LEFT JOIN entries e ON e.game_id=g.id LEFT JOIN game_meta m ON m.game_id=g.id`)) {
    const platform = copyPlatform({...r,title:r.copy || r.title});
    const year = r.release_date ? new Date(r.release_date).getUTCFullYear() : null;
    const copy={id:r.id,hidden:r.hidden,platform,igdb_id:r.igdb_id,title:r.title};
    if (r.igdb_id) add('#'+r.igdb_id,copy);
    for (const title of new Set([r.title,r.copy,r.name])) {
      if (!title) continue;
      const { name, system } = splitSystem(title);
      const hardware = system || PLAYED_ON[platform] || platform;
      const release = releaseOf(name, null, hardware) || releaseOf(name,year,hardware);
      add(key(yearless(name)),{...copy,release});
    }
  }
  return g => {
    const related = new Set(), possible = new Map();
    const names = [g.title,...g.aliases].map(t=>key(yearless(t))).filter(Boolean);
    if (g.igdb_id) names.push('#'+g.igdb_id);
    for (const name of names) for (const prev of known.get(name) || []) {
      const p = prev.platform;
      if ((g.release && prev.release && prev.release !== g.release) ||
          (g.igdb_id && prev.igdb_id && g.igdb_id !== prev.igdb_id)) {
        if (copyLabel(p) && p!=='other') related.add(copyLabel(p));
        continue;
      }
      if (p===g.platform || (p==='steam' && g.platform==='pc')) {
        if (owned && !prev.hidden) owned.push({id:prev.id,title:g.title,library_title:prev.title,platform:g.platform,year:g.year,aliases:g.aliases});
        return null;
      }
      if (!copyLabel(p) || p==='other' || (['psn','nintendo'].includes(p) && familyOf(g.platform)===p) ||
          (p==='xbox' && ['xbox_og','x360','xone','xsx'].includes(g.platform))) {
        if (prev.hidden) return null;
        possible.set(prev.id,{id:prev.id,title:prev.title,system:p!=='other' ? copyLabel(p) : null});
      } else related.add(copyLabel(p));
    }
    return {...g,...(related.size ? {also_on:[...related].sort()} : {}),
      ...(possible.size ? {possible:[...possible.values()].sort((a,b)=>a.id-b.id)} : {})};
  };
}
export function missingClassics(db, owned) {
  return classics.map(knownGames(db,owned)).filter(Boolean);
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
  const release = dates.sort((a,b) => rank(a) - rank(b) || a.y - b.y || (a.date || Infinity) - (b.date || Infinity))[0];
  if (!release) return null;
  const minutes = v => Math.round(v / 60);
  const time = saneTimes({ main:minutes(g.ttb?.hastily), extra:minutes(g.ttb?.normally), complete:minutes(g.ttb?.completely) }).main;
  const image = g.cover?.image_id;
  const title = g.name.trim();
  const local = classics.find(c => c.platform === platform && key(c.title) === key(title));
  const aliases = (Array.isArray(g.alternative_names) ? g.alternative_names : []).map(n => n?.name).filter(n => typeof n === 'string' && n.length <= 200);
  // IGDB can supply a placeholder timestamp for a year, month or quarter.
  const format = release.date_format?.format;
  // IGDB calls its day-precision format YYYYMMMMDD. An unqualified
  // timestamp can be a placeholder, so fail closed when precision is absent.
  const exact = format ? /^YYYY[. -]?MM(?:MM)?[. -]?DD$/i.test(format) : release.category === 0;
  const day = exact && Number.isSafeInteger(release.date) && release.date > 0 && new Date(release.date * 1000).getUTCFullYear() === release.y
    ? calendarDay(release.date * 1000) : null;
  const release_on = day || (local?.year === release.y ? local.release_on : null);
  return distinguish({ platform, title, release_on, year: release.y, region: release.release_region?.region || 'First known release',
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
    const candidate = edition(record, platform);
    const game = candidate && missing(candidate);
    if (!game || (year && game.year !== year) || seen.has(game.igdb_id)) continue;
    seen.add(game.igdb_id);
    keep(choices, platform + ':' + record.id, { game:candidate, record:game.cover_url ? record : {...record,cover:null} }, 3000);
    items.push(game);
  }
  return { items, more:records.length === size && page < 99 };
}

export function checkMemories(db, rows, igdb) {
  const missing = knownGames(db);
  const selected = new Map(), matched = new Set();
  const verified = rows.map((row,pickIndex) => {
    const choice = row.igdb_id != null && igdb?.configured() && cacheFor(igdb).choices.get(row.platform + ':' + row.igdb_id);
    const found = row.igdb_id == null ? classics.find(g => g.title === row.title && g.platform === row.platform) : choice?.game;
    const game = found && missing(found);
    const identities = game ? [game.title,...game.aliases].map(key).filter(Boolean).map(k=>row.platform+':'+k+':'+(game.release || '')) : [];
    if (!game || game.title !== row.title || game.platform !== row.platform || (choice && game.igdb_id !== row.igdb_id) ||
        identities.some(name=>selected.has(name) && (!choice || !selected.get(name))) || (choice && matched.has(row.platform + ':' + game.igdb_id))) {
      const reason = found && !game ? ' is already in your library.' : !game ? ' needs a fresh lookup.' : ' was selected twice.';
      throw new HttpError(409, row.title + reason + ' Remove this pick to continue with the others.',{pickIndex});
    }
    identities.forEach(name=>selected.set(name,game.igdb_id || null));
    if (choice) matched.add(row.platform + ':' + game.igdb_id);
    const possible=(game.possible || []).map(x=>x.id);
    if (JSON.stringify(row.confirm_separate ?? [])!==JSON.stringify(possible))
      throw new HttpError(409,'Check the existing copy of '+game.title+' before adding another. Remove this pick and look it up again if your library changed.',{pickIndex});
    const expected = game.also_on || [];
    if (row.also_on != null && JSON.stringify(expected) !== JSON.stringify(row.also_on))
      throw new HttpError(409, 'Your copies of ' + game.title + ' changed. Remove this pick and find it again to check the other copy.',{pickIndex});
    if ((row.release_on !== undefined && row.release_on !== game.release_on) ||
        (row.release_year !== undefined && row.release_year !== game.year))
      throw new HttpError(409, 'The release date changed. Refresh and review ' + game.title + ' again.',{pickIndex});
    const dates = [row.first_played_at,row.last_played_at].filter(v=>v != null && v !== '');
    if (dates.length && row.year != null) throw new HttpError(400, 'Choose either a year or specific dates for ' + game.title + '.');
    const floor = game.release_on || game.year + '-01-01';
    const invalid = d => {
      const t = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? localDay(d) : new Date(d).getTime();
      return !Number.isFinite(t) || dayOf(t) < floor || dayOf(t) > dayOf(Date.now());
    };
    if (dates.some(invalid) ||
        (row.year != null && (!Number.isInteger(row.year) || row.year < game.year))) {
      throw new HttpError(400, game.title + ' on ' + PLAYED_ON[game.platform] + ' was released ' + (game.release_on || game.year) + '. Choose that date or later.');
    }
    return {game,record:choice?.record};
  });
  const repeated = new Set(), seen = new Set();
  for (const {game} of verified) {
    const name = key(game.library_title || game.title);
    if (seen.has(name)) repeated.add(name);
    seen.add(name);
  }
  return verified.map(({game,record})=>{
    const base = game.library_title || game.title;
    const separate = !!game.possible || !!game.also_on || repeated.has(key(base));
    const title = !game.library_title && game.igdb_id && separate ? base+' ('+game.year+')' : base;
    return {title:separate ? title + ' (' + PLAYED_ON[game.platform] + ')' : title,game,separate,record};
  });
}

// Keep the precision of the memory distinct from the interval usable by the chart.
export function dateMemory(p, game, row, now) {
  p.memory = { platform:game.platform, year:row.year || null, release_on:game.release_on, release_year:game.year };
  if (!p.start && !p.end) p.undated = true;
  if (row.year === game.year) {
    if (!game.release_on) {
      p.start = p.end = null;
      p.undated = true;
      return;
    }
    p.start = localDay(game.release_on);
  } else if (row.year) {
    p.start = localDay(row.year+'-01-01');
  } else if (!p.start && p.end && game.release_on) {
    p.start = localDay(game.release_on);
  }
  if (row.year) {
    p.end = Math.min(now, localDay((row.year+1)+'-01-01')-1);
    if (p.minutes > Math.floor((p.end-p.start+1)/60000)) {
      throw new HttpError(400, game.title+' has more hours than fit in '+row.year+'. Check the hours or choose Year unknown for a lifetime total.');
    }
  }
  if (p.start > now) throw new HttpError(400,'This release is still in the future.');
}

// A year on a remembered play is a personal recollection. It is separate
// from the game's start/finish dates and from an inferred chart window.
export function memoryYearOptions(e, h = JSON.parse(e.hist || '{}')) {
  if (e.account_id!=null || !e.ext_id?.startsWith('playthrough:') || e.excluded ||
      (h.manual && (!h.manual.year_only || h.manual.stretches || h.manual.confirmed))) return null;
  const m=JSON.parse(e.meta || '{}');
  const platform=copyPlatform(e,m);
  const game=bySystem.get(platform+':'+key(splitSystem(e.title).name));
  const release=knownLaunch(e) || (game && (game.release_on || String(game.year))) || null;
  const year=m.memory?.year ?? (h.manual?.start ? new Date(h.manual.start).getFullYear() : null);
  const min=Number(release?.slice(0,4)) || LAUNCH[platform] || 1950;
  const max=new Date(Math.min(h.tracking_start || e.first_seen_at || Date.now(),Date.now())).getFullYear();
  return {year,min,max,release,platform};
}

export function setMemoryYear(e,h,b) {
  const o=memoryYearOptions(e,h);
  const year=b.memory_year;
  if (!o || b.expected_year!==o.year || b.expected_game!==e.game_id ||
      b.expected_entry!==e.ext_id || b.expected_minutes!==e.playtime_min || b.expected_platform!==o.platform) {
    throw new HttpError(409,'This play changed. Open the game again to check it.');
  }
  if (Object.keys(b).some(k=>!['memory_year','expected_year','expected_game','expected_entry','expected_minutes','expected_platform'].includes(k))) {
    throw new HttpError(400,'Change the year separately from other details.');
  }
  if (year!==null && (!Number.isInteger(year) || year<o.min || year>o.max)) {
    throw new HttpError(400,'Choose a year from '+o.min+' to '+o.max+', or leave it unknown.');
  }
  const releaseYear=o.release ? Number(o.release.slice(0,4)) : null;
  const game={title:e.title,platform:o.platform,year:releaseYear,release_on:o.release?.length===10 ? o.release : null};
  const p={minutes:e.baseline_min,start:year ? localDay(year+'-01-01') : null,end:null};
  const now=Math.min(h.tracking_start || e.first_seen_at || Date.now(),Date.now());
  if (year) dateMemory(p,game,{year},now);
  h.manual=p.start ? {start:p.start,end:p.end,coarse:true,year_only:true} : null;
  h.mode=p.start ? 'auto' : 'undated';
  const meta=JSON.parse(e.meta || '{}');
  meta.memory=p.memory || {platform:o.platform,year:null,release_on:game.release_on,release_year:releaseYear};
  return meta;
}
