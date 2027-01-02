import { fixedPart, knownPart, launchPart, periodBounds, validPart } from '../../public/memory-periods.js';
import { catalog, yearless } from './franchises/catalog.js';
import { releaseOf, splitSystem, onlyGame, versionYears, portOf } from './franchises/parts.js';
import { normalizeTitle } from './titles.js';
import { classics, shelfGame, distinguish, titleKey as key } from './release-catalog.js';
import { LAUNCH, END } from './playoptions.js';
import { dayOf } from './statusdates.js';
import { knownLaunch, calendarDay, localDay, copyPlatform, copyLabel, launchPlayEnd } from './release-evidence.js';
import { familyOf } from './platforms.js';
import { PLAYED_ON, playedOn, playedOnList } from './playedon.js';
import { MORE_CONSOLES } from '../data/consoles.js';
import { saneTimes, storyOnly, tagsOf } from './igdb.js';
import { findOrCreateGame } from './library.js';
import { scanRows, HttpError } from '../util.js';

// IGDB platform identifiers, grouped in the order shown in the system picker.
// Keep the same platform keys as manual playthroughs and the history charts.
const families = {
  Nintendo: { nes:[18,99,51], snes:[19,58], n64:[4], gamecube:[21], wii:[5], wiiu:[41], switch:[130], switch2:[508] },
  'Nintendo handhelds': { gb:[33], gbc:[22], gba:[24], nds:[20,159], '3ds':[37,137] },
  PlayStation: { ps1:[7], ps2:[8], ps3:[9], ps4:[48], ps5:[167], psp:[38], vita:[46] },
  Xbox: { xbox_og:[11], x360:[12], xone:[49], xsx:[169] },
  Sega: { sms:[64], genesis:[29], saturn:[32], dreamcast:[23] },
  Atari: { atari2600:[59] },
  'NEC and SNK': {},
  'Older consoles': {},
  'Newer consoles': {},
  'Home computers': {},
  'More systems': { pc:[6,13], arcade:[52], mobile:[34,39] },
};
for (const c of MORE_CONSOLES) families[c.family][c.key] = c.igdb;
/** IGDB's platform ids of each console a copy can be on. */
export const systemIds = Object.assign({}, ...Object.values(families));
const ids = systemIds;
const systemsById = new Map();
for (const [platform, values] of Object.entries(ids)) for (const id of values) {
  if (!systemsById.has(id)) systemsById.set(id,[]);
  systemsById.get(id).push(platform);
}
// Only expose versions with release evidence. A cross-system search sends
// one title query, never a separate request for each possible console.
function releaseSystems(record) {
  const found = new Set();
  if (Array.isArray(record?.release_dates)) for (const d of record.release_dates) {
    for (const key of systemsById.get(d?.platform?.id ?? d?.platform) || []) found.add(key);
  }
  return found;
}
const namesOf = Object.fromEntries(playedOnList().map(p => [p.platform,p.aliases]));
export const systems = Object.entries(families).flatMap(([family, members]) =>
  Object.keys(members).map(key => ({ key, label: key === 'ps1' ? 'PlayStation (PS1)' : PLAYED_ON[key], family,
    // every name a search box should know it by: "super nintendo", "mega drive"
    aliases: namesOf[key] || [],
    start: LAUNCH[key] || ({ pc:1981, arcade:1971, mobile:2007 })[key], end: END[key] || null })));

// A hand-entered title can describe several games. Use the copy the user
// named, never the first normalized title. Look up the decorated names we
// generate on Remember too, so repeat plays find the same game.
export function manualDestination(db,title,system,igdbId,{review=false}={}) {
  const {platform,label}=playedOn(system);
  const scoped=platform!=='other';
  const hardware=splitSystem(title);
  if (hardware.system && scoped && playedOn(hardware.system).platform!==platform)
    throw new HttpError(400,'The title says '+hardware.system+' but you chose '+label+'. Check which copy you played.');
  const local=shelfGame(platform,hardware.name);
  const names=new Set([title,local?.title,local?.library_title].filter(Boolean));
  if (scoped) for (const name of [...names]) names.add(name+' ('+label+')');
  const keys=[...new Set([...names].map(normalizeTitle))];
  const games=db.prepare(`SELECT g.id,g.title,g.merge_locked,m.igdb_id,m.locked FROM games g
    LEFT JOIN game_meta m ON m.game_id=g.id WHERE g.norm_title IN (${keys.map(()=>'?')})`).all(...keys);
  const copies=db.prepare('SELECT title,platform,meta FROM entries WHERE game_id=?'+(review?'':' AND excluded=0'));
  const matches=games.filter(g=>{
    if (igdbId && g.igdb_id && g.igdb_id!==igdbId && (!review || g.locked)) return false;
    if (!scoped) return review || !g.merge_locked;
    // Even a split or excluded copy should be offered to view. A review
    // never authorizes adding to that game or changing its metadata.
    if (review) return copies.all(g.id).some(e=>copyPlatform(e)===platform);
    const entries=copies.all(g.id);
    // A locked, explicitly named console copy may receive another play on
    // that system. Never pick an arbitrary member of a split pair.
    if (g.merge_locked && !splitSystem(g.title).system) return false;
    return entries.some(e=>copyPlatform(e)===platform);
  });
  if (review && matches.length) return {matches:matches.map(x=>x.id)};
  // Every candidate has a different, explicitly chosen catalogue ID.
  // A new edition can be distinct even before the player remembers the console.
  if (review && !scoped && games.length && igdbId) return {title,separate:true};
  if (matches.length>1 || (!scoped && games.length>1))
    throw new HttpError(409,'There are several copies of '+title+'. Open the one you played in Library › Tidy up or enter a more specific title and system.');
  const target=matches[0];
  // the game is here on another system: one page holds its play on every system
  const other=!target && scoped && games.length ? samePage(db,{title:local?.title || hardware.name,platform,
    year:local?.year ?? null,release:(local && (releaseOf(hardware.name,local.year) || portOf(hardware.name,local.year))) || releaseOf(hardware.name,null,label),igdb_id:igdbId || undefined},games.map(g=>g.id)) : null;
  if (other) return {target:db.prepare('SELECT id,title,merge_locked FROM games WHERE id=?').get(other),joins:true,separate:false,title};
  const separate=!target && games.length>0 && scoped;
  const name=local?.library_title || title;
  return {target,separate,title:separate && !hardware.system ? name+' ('+label+')' : title};
}

export function manualGame(db,dest,coverUrl,now) {
  if (dest.target) {
    if (dest.joins) openPage(db,dest.target.id);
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
  const game = shelfGame(p.platform,name);
  if (!game) return p;
  const floor = game.release_on || game.year+'-01-01';
  if (p.year_only && Number(b.year)===game.year && !b.at_release) {
    dateMemory(p,game,{year:game.year},now);
  } else if ([p.start,p.end].some(d => d && dayOf(d)<floor)) {
    throw new HttpError(400, game.title+' on '+p.label+' came out in North America '+(game.release_on ? 'on '+game.release_on : 'in '+game.year)+'. Check the year or system.');
  }
  return p;
}

// Two releases of one name are the same game on another system unless something says otherwise: the
// series list knows several games of that name, IGDB holds them apart, or one of them first came out
// after the other was out already (first_year: anywhere; year, seen_year: on that console). A port is
// often years later, so a late console says nothing.
// (two makers' games under one licence, or years apart, that no list tells apart by name)
const TWINS = new Set(['Aladdin','Haunted House'].map(normalizeTitle));
export const oneName = title => !versionYears(title) && !TWINS.has(normalizeTitle(yearless(title)));
function sameGame(g, prev, title) {
  const a = g.release || portOf(title,g.year), b = prev.release || portOf(title,prev.seen_year ?? prev.first_year);
  if (a && b) return a === b;
  if (g.igdb_id && prev.igdb_id) return g.igdb_id === prev.igdb_id;
  const later = (first, year) => first != null && year != null && first - year > 1;
  return oneName(title) && !later(prev.first_year,g.year) && !later(g.first_year,prev.seen_year ?? prev.first_year);
}

/** A page named after one console, "Doom (Jaguar)", that takes play on another: the console leaves its name. */
export function openPage(db, id) {
  const g = db.prepare('SELECT title,merge_locked FROM games WHERE id=?').get(id);
  const {name,system} = splitSystem(g.title);
  if (!g.merge_locked || !system) return;
  const plain = yearless(name), base = normalizeTitle(plain);
  // The year and the lock stay while another game of that name is here.
  const alone = !db.prepare('SELECT title FROM games WHERE id<>?').all(id).some(x=>normalizeTitle(yearless(splitSystem(x.title).name))===base);
  const title = alone ? plain : name;
  db.prepare('UPDATE entries SET title=? WHERE game_id=? AND account_id IS NULL AND title=?').run(title,id,g.title);
  db.prepare('UPDATE games SET title=?,norm_title=?,merge_locked=? WHERE id=?').run(title,normalizeTitle(title),alone ? 0 : 1,id);
}

// Classify copies, not titles. Unknown hardware is deliberately conservative.
// Running this again at save time protects against a sync while the shelf is open.
function knownGames(db, owned, only) {
  const known = new Map();
  const add = (k, value) => {
    if (!known.has(k)) known.set(k,[]);
    known.get(k).push(value);
  };
  for (const r of scanRows(db, `SELECT g.id,g.title,g.hidden,g.merge_locked,e.title AS copy,e.meta,e.platform,m.name,m.igdb_id,m.release_date
    FROM games g LEFT JOIN entries e ON e.game_id=g.id LEFT JOIN game_meta m ON m.game_id=g.id${only ? ' WHERE g.id IN (SELECT value FROM json_each(?))' : ''}`,...(only ? [JSON.stringify(only)] : []))) {
    const platform = copyPlatform({...r,title:r.copy || r.title});
    const year = r.release_date ? new Date(r.release_date).getUTCFullYear() : null;
    const copy={id:r.id,hidden:r.hidden,platform,igdb_id:r.igdb_id,title:r.title,first_year:year,locked:!!r.merge_locked,apart:!!r.meta && r.meta.includes('"apart":true')};
    if (r.meta && r.meta.includes('"memory"')) {
      try {
        const memory=JSON.parse(r.meta)?.memory;
        if (memory?.platform===platform && Number.isInteger(memory.year) && memory.year>=1950 && memory.year<=new Date().getFullYear()) copy.played_year=memory.year;
        if (Number.isInteger(memory?.release_year)) copy.seen_year=memory.release_year;
      } catch { /* A missing or unreadable memory is not a date. */ }
    }
    if (r.igdb_id) add('#'+r.igdb_id,copy);
    for (const title of new Set([r.title,r.copy,r.name])) {
      if (!title) continue;
      const { name, system } = splitSystem(title);
      const hardware = system || PLAYED_ON[platform] || platform;
      // (what the shelf knows of this console's release comes before a guess from the console's years)
      const out = shelfGame(platform,name)?.year;
      const release = (out && (releaseOf(name,out,hardware) || portOf(name,out))) || releaseOf(name, null, hardware) || releaseOf(name,year,hardware);
      add(key(yearless(name)),{...copy,release,seen_year:copy.seen_year ?? out});
    }
  }
  return g => {
    const related = new Set(), possible = new Map(), joins = new Map(), apart = new Set();
    const names = [g.title,...(g.aliases || [])].map(t=>key(yearless(t))).filter(Boolean);
    if (g.igdb_id) names.push('#'+g.igdb_id);
    for (const name of names) for (const prev of known.get(name) || []) {
      const p = prev.platform;
      if ((g.release && prev.release && prev.release !== g.release) ||
          (g.igdb_id && prev.igdb_id && g.igdb_id !== prev.igdb_id && !(g.release && prev.release))) {
        apart.add(prev.id);
        if (copyLabel(p) && p!=='other') related.add(copyLabel(p));
        continue;
      }
      if (p===g.platform || (p==='steam' && g.platform==='pc')) {
        if (owned && !prev.hidden) owned.push({id:prev.id,...(prev.played_year>=g.year ? {played_year:prev.played_year} : {}),title:g.title,library_title:prev.title,platform:g.platform,year:g.year,release_on:g.release_on,aliases:g.aliases});
        return null;
      }
      // One page holds a game's play on every system. Games you keep apart or hid stay as they are.
      // (a page Vestigo named after its console is locked against other releases, not against this one)
      if (!prev.hidden && !prev.apart && (!prev.locked || splitSystem(prev.title).system) && sameGame(g,prev,g.title)) {
        if (!joins.has(prev.id)) joins.set(prev.id,{id:prev.id,title:prev.title,igdb_id:prev.igdb_id,locked:prev.locked,sure:true,systems:new Set()});
        if (!(prev.release && prev.release===g.release) && !(g.igdb_id && prev.igdb_id===g.igdb_id) && !onlyGame(g.title)) joins.get(prev.id).sure=false;
        if (copyLabel(p) && p!=='other') joins.get(prev.id).systems.add(copyLabel(p));
      }
      if (!copyLabel(p) || p==='other' || (['psn','nintendo'].includes(p) && familyOf(g.platform)===p) ||
          (p==='xbox' && ['xbox_og','x360','xone','xsx'].includes(g.platform))) {
        if (prev.hidden) return null;
        possible.set(prev.id,{id:prev.id,title:prev.title,system:p!=='other' ? copyLabel(p) : null});
      } else related.add(copyLabel(p));
    }
    let same = [...joins.values()].filter(x=>!apart.has(x.id));
    if (same.some(x=>!x.locked)) same = same.filter(x=>!x.locked);
    if (same.length>1 && g.igdb_id && same.some(x=>x.igdb_id===g.igdb_id)) same = same.filter(x=>x.igdb_id===g.igdb_id);
    // Two pages of this very game (one split off by hand, or a double): the play goes on the first of
    // them, not on a third. Two that only share its name stay a question.
    const twins = same.length>1 && same.every(x=>x.sure) ? same : same.length===1 ? same : [];
    same = twins.length ? twins.reduce((a,b)=>a.id<b.id ? a : b) : null;
    for (const x of twins) possible.delete(x.id);
    if (possible.size) same = null;
    return {...g,...(same ? {same:{id:same.id,title:same.title,systems:[...same.systems].sort()}} : {}),...(related.size ? {also_on:[...related].sort()} : {}),
      ...(possible.size ? {possible:[...possible.values()].sort((a,b)=>a.id-b.id)} : {})};
  };
}
// Recognition only. An exact catalog name may suggest its series, but
// never supplies a release year, a play date or a saved copy's identity.
export function memorySeries(game) {
  const hits = catalog().byKey.get(normalizeTitle(game.title));
  if (!hits?.length || hits.some(h=>h.f.id!==hits[0].f.id)) return game;
  return {...game,series:hits[0].f.id};
}

/** The page a play of `g` ({ title, platform, year?, release?, igdb_id? }) on another system belongs on, or null. `only`: ids to look among. */
export function samePage(db, g, only) {
  return knownGames(db,null,only)(g)?.same?.id ?? null;
}

export function missingClassics(db, owned) {
  return classics().map(knownGames(db,owned)).filter(Boolean);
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
  const times = saneTimes({ main:minutes(g.ttb?.hastily), extra:minutes(g.ttb?.normally), complete:minutes(g.ttb?.completely), story:storyOnly(tagsOf(g)) });
  const time = times.main;
  const image = g.cover?.image_id;
  const title = g.name.trim();
  const local = classics().find(c => c.platform === platform && c.year===release.y && key(c.title) === key(title));
  const aliases = (Array.isArray(g.alternative_names) ? g.alternative_names : []).map(n => n?.name).filter(n => typeof n === 'string' && n.length <= 200);
  // IGDB can supply a placeholder timestamp for a year, month or quarter.
  const format = release.date_format?.format;
  // IGDB calls its day-precision format YYYYMMMMDD. An unqualified
  // timestamp can be a placeholder, so fail closed when precision is absent.
  const exact = format ? /^YYYY[. -]?MM(?:MM)?[. -]?DD$/i.test(format) : release.category === 0;
  const day = exact && Number.isSafeInteger(release.date) && release.date > 0 && new Date(release.date * 1000).getUTCFullYear() === release.y
    ? calendarDay(release.date * 1000) : null;
  const release_on = day || local?.release_on || null;
  const same = local && (!local.release_on || local.release_on===release_on) ? local : null;
  return distinguish({ platform, title, release_on, year: release.y, region: release.release_region?.region || 'First known release',
    cue: same?.cue || (Array.isArray(g.genres) ? g.genres : []).map(x => x?.name).filter(Boolean).slice(0,2).join(' · '),
    cover_url: typeof image === 'string' && /^[a-zA-Z0-9_-]+$/.test(image) ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${image}.jpg` : null,
    igdb_id: g.id, ...(g.first_release_date ? {first_year:new Date(g.first_release_date * 1000).getUTCFullYear()} : {}), hours: time ? String(Math.max(.5, Math.round(time / 30) / 2)) : same?.hours || null,
    ...(times.extra && times.extra>time ? {extra_minutes:times.extra} : {}),
    ...(times.complete && times.complete>=Math.max(time||0,times.extra||0) ? {complete_minutes:times.complete} : {}),
    ...(time ? {story_minutes:time} : {}),
    aliases: [...new Set([...(same?.aliases || []), ...aliases])] }, g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : release.y);
}

export async function discoverClassics(db, igdb, params) {
  const platform = params.platform;
  const year = Number(params.year || 0), page = Number(params.page || 0), size = 40;
  const query = String(params.q || '').trim();
  const across = platform==='all' && query.length>=2;
  if ((!across && !Object.hasOwn(ids,platform)) || !Number.isInteger(page) || page < 0 || page > 99 || query.length > 90 ||
    /\p{Cc}/u.test(query) || (params.year && (!Number.isInteger(year) || year < 1950 || year > new Date().getFullYear()))) {
    throw new HttpError(400,'Choose a system, release year or shorter title.');
  }
  if (!igdb?.configured()) throw new HttpError(409,'Connect IGDB in Game details to browse more releases.');
  const {pages, choices} = cacheFor(igdb);
  const k = JSON.stringify([platform,year,query,page]);
  let entry = pages.get(k);
  if (!entry || entry.until <= Date.now()) {
    const result = igdb.browseReleases({ ids:across ? [...systemsById.keys()] : ids[platform], query, year, page, size });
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
  for (const record of records) for (const system of across ? releaseSystems(record) : [platform]) {
    const candidate = edition(record, system);
    const game = candidate && missing(candidate);
    if (!game || (year && game.year !== year)) continue;
    const id = system + ':' + record.id;
    if (seen.has(id)) continue;
    seen.add(id);
    keep(choices, id, { game:candidate, record:game.cover_url ? record : {...record,cover:null} }, 3000);
    items.push(game);
  }
  return { items, more:records.length === size && page < 99 };
}

// Retain only releases verified by this library's provider. Never accept
// provider metadata supplied by the browser as evidence for a later save.
export function draftRelease(igdb, id) {
  return igdb?.configured() && cacheFor(igdb).choices.get(id);
}
export function draftCards(db, releases) {
  const missing=knownGames(db);
  return Object.values(releases).map(x=>missing(x.game) || {...x.game,unavailable:true});
}

export function checkMemories(db, rows, igdb, retained={}) {
  const missing = knownGames(db);
  const selected = new Map(), matched = new Set();
  const verified = rows.map((row,pickIndex) => {
    const ref=row.platform+':'+row.igdb_id;
    // A previously verified selection remains reviewable if the library
    // has since disconnected the catalog. A new id still needs a lookup.
    const choice = row.igdb_id != null && (draftRelease(igdb,ref) || retained[ref]);
    const found = row.igdb_id == null ? classics().find(g => g.title === row.title && g.platform === row.platform) : choice?.game;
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
    // same_game: the page this play joins, or false: a different game that happens to share the name
    if (row.same_game !== undefined && row.same_game !== false && row.same_game !== (game.same?.id ?? null))
      throw new HttpError(409, 'Your copies of ' + game.title + ' changed. Remove this pick and find it again to check the other copy.',{pickIndex});
    const expected = game.also_on || [];
    if (row.also_on != null && JSON.stringify(expected) !== JSON.stringify(row.also_on))
      throw new HttpError(409, 'Your copies of ' + game.title + ' changed. Remove this pick and find it again to check the other copy.',{pickIndex});
    if ((row.release_on !== undefined && row.release_on !== game.release_on) ||
        (row.release_year !== undefined && row.release_year !== game.year))
      throw new HttpError(409, 'The release date changed. Refresh and review ' + game.title + ' again.',{pickIndex});
    const dates = [row.first_played_at,row.last_played_at].filter(v=>v != null && v !== '');
    if (dates.length && row.year != null) throw new HttpError(400, 'Choose either a year or specific dates for ' + game.title + '.', {pickIndex, field:'year'});
    const floor = game.release_on || game.year + '-01-01';
    const invalid = d => {
      const t = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? localDay(d) : new Date(d).getTime();
      return !Number.isFinite(t) || dayOf(t) < floor || dayOf(t) > dayOf(Date.now());
    };
    if (dates.some(invalid) ||
        (row.year != null && (!Number.isInteger(row.year) || row.year < game.year))) {
      throw new HttpError(400, game.title + ' on ' + PLAYED_ON[game.platform] + ' was released ' + (game.release_on || game.year) + '. Choose that date or later.', {pickIndex, field:'year'});
    }
    return {game,record:choice?.record,join:row.same_game === false ? null : game.same?.id ?? null,apart:row.same_game === false};
  });
  // Two systems of one game picked together share a page as well: the later pick joins the first.
  verified.forEach((x,i)=>{
    if (x.join || x.apart || x.game.possible) return;
    const first = verified.findIndex((y,j)=>j<i && !y.apart && !y.game.possible && !y.join && y.with==null && y.game.platform!==x.game.platform &&
      key(y.game.title)===key(x.game.title) && sameGame(x.game,{release:y.game.release,igdb_id:y.game.igdb_id,first_year:y.game.first_year,seen_year:y.game.year},x.game.title));
    if (first>=0) x.with=first;
  });
  const repeated = new Set(), seen = new Set();
  for (const {game,join,with:first} of verified) {
    if (join || first!=null) continue;
    const name = key(game.library_title || game.title);
    if (seen.has(name)) repeated.add(name);
    seen.add(name);
  }
  return verified.map(({game,record,join,with:first})=>{
    const base = game.library_title || game.title;
    const separate = !!game.possible || !!game.also_on || repeated.has(key(base));
    const title = !game.library_title && game.igdb_id && separate ? base+' ('+game.year+')' : base;
    return {title:separate ? title + ' (' + PLAYED_ON[game.platform] + ')' : title,game,separate,record,join,with:first};
  });
}

// Keep the precision of the memory distinct from the interval usable by the chart.
export function dateMemory(p, game, row, now) {
  // until: "I played it until 2004", the last year of a play that began in `year`. The year itself
  // is an answer too, where the hours would run on from a launch day: "no later than that year".
  // Optional calendar clues constrain play. A gift by itself is only a recollection.
  const launch = !!row.year && row.year === game.year && !!game.release_on;
  const until = row.year && (row.until > row.year || (launch && row.until === row.year)) ? row.until : null;
  const part = knownPart(row.part) ? row.part : null;
  if (part && (!validPart(part,row.year,game.release_on,now) || (fixedPart(part) && row.until!=null)))
    throw new HttpError(400,'Choose a period after '+game.title+' came out and before today, or leave the dates blank.',{field:'part'});
  const range = periodBounds(part,row.year,game.release_on);
  p.memory = { platform:game.platform, year:row.year || null, ...(until ? {until} : {}), ...(part ? {part:row.part} : {}), release_on:game.release_on, release_year:game.year };
  if (row.gift_year!=null) {
    if (!Number.isInteger(row.gift_year) || !(row.gift_year>=game.year && row.gift_year<row.year) ||
        part || !validPart('gift',row.gift_year,game.release_on,now))
      throw new HttpError(400,'Choose a Christmas after release and before the year you played.',{field:'part'});
    p.memory.gift_year=row.gift_year;
    if (p.status_year===undefined) p.status_year=null;
  }
  // Getting a game gives an earliest possible start, never a play or finish date.
  if (part==='gift') {
    p.memory.gift_year=row.year || null;
    p.memory.year=null;
    p.start=p.end=p.status_year=null;
    p.undated=true;
    return;
  }
  if (fixedPart(part) && p.status_year===undefined) p.status_year=null;
  if (!p.start && !p.end) p.undated = true;
  if (row.year) {
    p.start = range?.start ?? localDay(row.year+'-01-01');
    if (launch) p.start = Math.max(p.start,localDay(game.release_on));
    const last = !until && range ? range.end : new Date(until || row.year,12,1).getTime()-1;
    if (p.start>last) throw new HttpError(400,'That period ended before this game came out.',{field:'part'});
    // Only from a launch day do many hours run on (launchPlayEnd): nobody chose that day. A year,
    // a part of one or a last year that was chosen is kept, and so is a finish already dated
    // (finish_by: the play does not run past the year the game was finished in).
    let end = last;
    if (launch && !until && !range) {
      end = launchPlayEnd(p.start,p.minutes,last);
      if (row.finish_by >= row.year) end = Math.max(last,Math.min(end,new Date(row.finish_by+1,0,1).getTime()-1));
    }
    p.end = Math.min(now,end);
    if (p.start <= now && p.minutes > Math.floor((p.end-p.start+1)/60000)) {
      throw new HttpError(400, game.title+' has more hours than fit in '+(part ? 'the selected period' : until > row.year ? row.year+' to '+until : row.year)+'. Choose a longer period or check your hours.');
    }
  } else if (!p.start && p.end && game.release_on) {
    p.start = localDay(game.release_on);
  }
  if (p.start > now) throw new HttpError(400,row.part ? 'That part of the year has not come yet.' : 'This release is still in the future.', {field:row.part ? 'part' : 'year'});
}

/**
 * What you remember of a play, on the console you correct it to. The part of the year, the last year,
 * the Christmas you got it and "a different game" are about the play, not the console. Only a period
 * counted from a launch goes, unless both consoles had the same one.
 */
export function moveMemory(was, to) {
  const {year=null,part,until,gift_year,apart} = was;
  const fits = launchPart(part) ? !!to.release_on && to.release_on===was.release_on : validPart(part,part==='gift' ? gift_year : year,to.release_on);
  return {...to,year,...(until ? {until} : {}),...(part && fits ? {part} : {}),...(gift_year ? {gift_year} : {}),...(apart ? {apart} : {})};
}

// A year on a remembered play is a personal recollection. It is separate
// from the game's start/finish dates and from an inferred chart window.
export function memoryYearOptions(e, h = JSON.parse(e.hist || '{}')) {
  if (e.account_id!=null || !e.ext_id?.startsWith('playthrough:') || e.excluded ||
      (h.manual && (!h.manual.year_only || h.manual.stretches || h.manual.confirmed))) return null;
  const m=JSON.parse(e.meta || '{}');
  const platform=copyPlatform(e,m);
  const game=shelfGame(platform,e.title);
  const release=knownLaunch(e) || (game && (game.release_on || String(game.year))) || null;
  const year=m.memory?.year ?? (h.manual?.start ? new Date(h.manual.start).getFullYear() : null);
  const min=Math.max(Number(release?.slice(0,4)) || LAUNCH[platform] || 1950,m.memory?.gift_year || 0);
  const max=new Date(Math.min(h.tracking_start || e.first_seen_at || Date.now(),Date.now())).getFullYear();
  return {year,min,max,release,platform};
}

export function setMemoryYear(e,h,b,finishBy=null) {
  const o=memoryYearOptions(e,h);
  const year=b.memory_year;
  if (!o || b.expected_year!==o.year || b.expected_game!==e.game_id ||
      b.expected_entry!==e.ext_id || b.expected_minutes!==e.playtime_min || b.expected_platform!==o.platform) {
    throw new HttpError(409,'This play changed. Open the game again to check it.');
  }
  if (Object.keys(b).some(k=>!['memory_year','expected_year','expected_game','expected_entry','expected_minutes','expected_platform','expected_copy'].includes(k))) {
    throw new HttpError(400,'Change the year separately from other details.');
  }
  if (year!==null && (!Number.isInteger(year) || year<o.min || year>o.max)) {
    throw new HttpError(400,'Choose a year from '+o.min+' to '+o.max+', or leave it unknown.');
  }
  const releaseYear=o.release ? Number(o.release.slice(0,4)) : null;
  const game={title:e.title,platform:o.platform,year:releaseYear,release_on:o.release?.length===10 ? o.release : null};
  const p={minutes:e.baseline_min,start:year ? localDay(year+'-01-01') : null,end:null};
  const now=Math.min(h.tracking_start || e.first_seen_at || Date.now(),Date.now());
  // (the part of the year and the last year you gave stay with the play where they still fit)
  const was=JSON.parse(e.meta || '{}').memory || {};
  const clue=was.gift_year ? (year===was.gift_year ? 'christmas' : null) :
    (launchPart(was.part) && year!==releaseYear) || was.part==='gift' ? null : was.part;
  if (year) dateMemory(p,game,{year,part:clue,until:was.until >= year ? was.until : null,finish_by:finishBy},now);
  h.manual=p.start ? {start:p.start,end:p.end,coarse:true,year_only:true} : null;
  h.mode=p.start ? 'auto' : 'undated';
  const meta=JSON.parse(e.meta || '{}');
  meta.memory=p.memory || {platform:o.platform,year:null,release_on:game.release_on,release_year:releaseYear};
  if (was.apart) meta.memory.apart=true;
  if (was.gift_year) {
    meta.memory.gift_year=was.gift_year;
    if (!year) meta.memory.part='gift';
  } else if (!year && validPart(was.part,null,game.release_on,now)) meta.memory.part=was.part;
  return meta;
}
