// =====================================================================
// Libraries other launchers and front ends keep in files: RetroArch, Batocera / ES-DE, LaunchBox,
// Playnite, GOG Galaxy (its database, or its export script), Heroic, Lutris, Cemu, Prism / MultiMC, NX Activity Log,
// Grouvee, Gamery, HowLongToBeat, Savepoint and Slaanesh, and play trackers' own files: Gaming Gaiden, Vaultime, Onion, LiveSplit,
// GameDiary, the Steam Deck's PlayTime plugin, and the reports of your own data from Activision (Call of Duty) and Blizzard (Overwatch) and World of Warcraft add-ons. Each is read into the same rows a spreadsheet gives (importer.js importRows), so an account that already tracks a game keeps its
// total, time only grows, and importing a newer copy of the file adds only what is new.
//
// A front end lists every ROM and every game you own. Only games with something to say come in
// (play, a status, a favourite); the rest are counted in `left_out`.
// =====================================================================
import { HttpError } from '../util.js';
import { parseCsv, numberOf, readDuration, MAX_IMPORT_ROWS } from './importer.js';
import { normalizeTitle } from './titles.js';
import { playedOn, PLAYED_ON } from './playedon.js';
import { isSqlite, readSqlite } from './sqlitefile.js';
import { emulatorRows, emulatorsIn } from './emulators.js';
import { galaxy, isGalaxy } from './galaxy.js';
import { callOfDuty, isActivisionReport } from './callofduty.js';
import { isBlizzardReport, overwatch } from './overwatch.js';
import { wowAddons, wowFiles } from './wowaddons.js';

const MAX_FILES = 20_000;
const MAX_TEXT = 64 * 1024 * 1024;
const minutes = (seconds) => Math.round(Math.max(0, Number(seconds) || 0) / 60);
const lower = (v) => String(v ?? '').trim().toLowerCase();
const yes = (v) => ['true', '1', 'yes'].includes(lower(v));

// ---------- names ----------

/** The name of a game from its ROM's file name: "Legend of Zelda, The (USA) (Rev 1) [!]" is "The Legend of Zelda". */
export function romTitle(name) {
  const bare = String(name).replace(/\s*[([][^()[\]]*[)\]]/g, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const s = bare || String(name).trim();
  const m = /^(.+?), (The|A|An)( - .+|: .+)?$/i.exec(s);
  return m ? `${m[2]} ${m[1]}${m[3] || ''}` : s;
}

// the system a RetroArch core plays, for the cores that play one (a core that plays several says
// nothing about which: Dolphin is GameCube and Wii)
const CORES = [
  [/^(snes9x|bsnes|mesen-s|beetle (super|snes))/, 'snes'], [/^(nestopia|fceumm|mesen$|quicknes)/, 'nes'],
  [/^(mupen64|parallel n64)/, 'n64'], [/^(mgba|vba|gpsp|beetle gba|meteor)/, 'gba'], [/^(gambatte|sameboy|gearboy|tgb dual)/, 'gb'],
  [/^(desmume|melonds|noods)/, 'nds'], [/^(citra|azahar|panda3ds)/, '3ds'], [/^(pcsx rearmed|pcsx-rearmed|pcsx_rearmed|beetle psx|swanstation|duckstation)/, 'ps1'],
  [/^(lrps2|pcsx2|play!)/, 'ps2'], [/^ppsspp/, 'psp'], [/^(beetle saturn|kronos|yabause|yabasanshiro)/, 'saturn'], [/^flycast/, 'dreamcast'],
  [/^(picodrive|blastem)/, 'genesis'], [/^stella/, 'atari2600'], [/^(mame|fbneo|finalburn|fb alpha|final burn)/, 'arcade'],
];
const coreSystem = (core) => CORES.find(([re]) => re.test(lower(core)))?.[1] || 'retroarch';

// a front end's folder for a system, where it is not already a name Vestigo reads
const FOLDERS = { gc: 'gamecube', megadrive: 'genesis', 'genesis-wide': 'genesis', psx: 'ps1', famicom: 'nes', sfc: 'snes', mastersystem: 'sms', gamegear: 'Game Gear',
  pcengine: 'PC Engine', pcenginecd: 'PC Engine CD', tg16: 'TurboGrafx-16', neogeo: 'Neo Geo', neogeocd: 'Neo Geo CD', ngp: 'Neo Geo Pocket', ngpc: 'Neo Geo Pocket Color',
  mame: 'arcade', fbneo: 'arcade', fba: 'arcade', cps1: 'arcade', cps2: 'arcade', cps3: 'arcade', naomi: 'arcade', atomiswave: 'arcade', n3ds: '3ds', psvita: 'vita', sega32x: 'Sega 32X',
  segacd: 'Sega CD', megacd: 'Sega CD', dos: 'pc', windows: 'pc', ports: 'pc', steam: 'steam', atari7800: 'Atari 7800', atari5200: 'Atari 5200', lynx: 'Atari Lynx', jaguar: 'Atari Jaguar',
  wswan: 'WonderSwan', wswanc: 'WonderSwan Color', virtualboy: 'Virtual Boy', msx1: 'MSX', msx2: 'MSX2', c64: 'Commodore 64', amiga500: 'Amiga', amiga1200: 'Amiga', scummvm: 'pc' };

/** Stores of one publisher or shop, by the first word of their name. */
export const SMALL_STORES = ['rockstar', 'humble', 'bethesda', 'riot', 'paradox', 'discord', 'oculus'];
const PC_STORES = ['steam', 'gog', 'epic', 'ea', 'ubisoft', 'battlenet', 'amazon', 'itch', ...SMALL_STORES];
/** A platform as a row's: one Vestigo knows by its key, a store by its own, anything else as written. */
export function platformKey(name) {
  const s = lower(name);
  if (!s) return '';
  const store = [[/^steam\b/, 'steam'], [/^gog\b/, 'gog'], [/^epic\b/, 'epic'], [/^(ea app|ea play|ea|origin)$/, 'ea'], [/^(ubisoft|uplay)/, 'ubisoft'],
    [/^(battle\.?net|blizzard)/, 'battlenet'], [/^(amazon|twitch)\b/, 'amazon'], [/^itch/, 'itch'], [/^(xbox|xbox live|(microsoft|windows) store|xbox game pass)$/, 'xbox'],
    ...SMALL_STORES.map((id) => [new RegExp(`^${id}\\b`), id]),
    [/^(playstation|playstation network|psn)$/, 'psn'], [/^nintendo$/, 'nintendo']].find(([re]) => re.test(s));
  if (store) return store[1];
  // "Nintendo Super Nintendo Entertainment System", "Sony Playstation 2", "PC (Windows)": the maker's name in front
  for (const t of [s, s.replace(/\(.*\)/g, '').trim(), s.replace(/^(sony|microsoft|nintendo|sega|atari)\s+/, '')]) {
    const key = playedOn(t).platform;
    if (key !== 'other' && PLAYED_ON[key]) return key;
  }
  return String(name).trim().slice(0, 32);
}

// ---------- reading the files ----------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e) => {
  if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});
/** Every <tag> element of a flat XML list as { child: text }, keys in lower case. Nothing in the file is expanded or fetched. */
export function xmlItems(text, tag) {
  const out = [];
  const close = `</${tag}>`;
  let at = 0;
  for (;;) {
    const start = text.indexOf(`<${tag}`, at);
    if (start < 0) break;
    const open = start + tag.length + 1;
    if (!/[\s>]/.test(text[open] || '')) { at = open; continue; } // <gameList>, <GameController>
    const end = text.indexOf(close, open);
    if (end < 0) throw new HttpError(400, 'This XML file is cut short. Copy it again, then import it.');
    const item = {};
    const body = text.slice(open, end);
    // where each name is closed last: a tag that is never closed is passed over without a search, so
    // a damaged file with thousands of them takes no longer than a good one
    const closed = new Map();
    for (const m of body.matchAll(/<\/([\w:-]+)>/g)) closed.set(m[1], m.index);
    let p = body.indexOf('>') + 1;
    while (p > 0) {
      const a = body.indexOf('<', p);
      if (a < 0) break;
      const b = body.indexOf('>', a);
      if (b < 0) break;
      const name = /^[\w:-]+/.exec(body.slice(a + 1, Math.min(b, a + 80)))?.[0];
      p = b + 1;
      if (!name || body[b - 1] === '/' || !(closed.get(name) >= p)) continue; // a comment, an empty element, one never closed
      const stop = body.indexOf(`</${name}>`, p);
      item[name.toLowerCase()] ??= unescapeXml(body.slice(p, stop).replace(/^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/, '$1')).trim();
      p = stop + name.length + 3;
    }
    out.push(item);
    if (out.length > 500_000) throw new HttpError(400, 'This file lists too many games to import at once.');
    at = end + close.length;
  }
  return out;
}

const parts = (name) => String(name).replace(/\\/g, '/').split('/').filter(Boolean);
/** A file of an upload: its bytes, and its text once somebody reads it. */
export function appFile(name, data) {
  let text = null;
  return { name, data, get text() { return text ??= textOf(data); } };
}
/** Text as a PC may save it: UTF-16 when it says so, UTF-8, or else the older Windows letters. */
function textOf(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le');
  const s = b.toString('utf8');
  if (!s.includes('\uFFFD')) return s;
  let high = 0;
  for (const x of b) if (x > 127) high++;
  // (mostly other bytes: another alphabet, which these letters would only garble; a real "unknown letter" sign stays)
  return high * 8 < b.length && !Buffer.from(s, 'utf8').equals(b) ? b.toString('latin1').replace(/[\x80-\x9f]/g, (c) => WINDOWS[c.charCodeAt(0) - 128]) : s;
}
// the letters Windows has at 128 to 159, where Latin-1 has none
const WINDOWS = [...'€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'];
const sizeOf = (f) => f.data?.length ?? f.text.length;
const readJson = (f) => { try { return JSON.parse(f.text.replace(/^\uFEFF/, '')); } catch { return null; } };
/** 20240115T203000, the way EmulationStation writes a moment (local time). */
const esTime = (v) => {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/.exec(String(v || '').trim());
  return m && Number(m[1]) > 1971 ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : undefined;
};

/**
 * Dates as a PC writes them ("3/4/2024 8:15 PM", "31.12.2023"), read for the whole file: one day
 * over 12 says which side the day is on. When none does, a slash date is left out, never guessed.
 */
export function dateReader(values) {
  const re = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})/;
  let day = null;
  for (const v of values) {
    const m = re.exec(String(v || '').trim());
    if (!m) continue;
    if (m[2] === '.' || Number(m[1]) > 12) { day = 1; break; }
    if (Number(m[3]) > 12) { day = 3; break; }
  }
  const pad = (n) => String(n).padStart(2, '0');
  return (v) => {
    const s = String(v || '').trim();
    const m = re.exec(s);
    if (!m) return /^\d{4}-\d\d-\d\d/.test(s) ? s : undefined;
    if (!day) return undefined;
    // ("8:15 PM", "20:15:00": the time of day, when the file has it)
    const t = /^[,\s]+(\d{1,2}):([0-5]\d)(?::[0-5]\d)?(?:\s*([ap])\.?m\.?)?$/i.exec(s.slice(m[0].length));
    const hour = t && (t[3] ? (Number(t[1]) % 12) + (lower(t[3]) === 'p' ? 12 : 0) : Number(t[1]));
    return `${m[4]}-${pad(day === 1 ? m[3] : m[1])}-${pad(day === 1 ? m[1] : m[3])}${t && hour < 24 ? `T${pad(hour)}:${t[2]}` : ''}`;
  };
}

// the furthest along wins: a finished game played again is still finished
const STATUS_RANK = ['wishlist', 'backlog', 'dropped', 'paused', 'playing', 'beaten', 'completed'];

/** One row a game and platform: two discs, two regions or two cores of one game are one copy, their time together. */
function together(rows) {
  const by = new Map();
  for (const r of rows) {
    // ("Pokémon" and "Pokemon" are one game to the importer too, which would keep only the longer time)
    // (a number is its IGDB id: two games with one title stay two)
    const k = `${r.platform || ''}|${normalizeTitle(r.title) || r.title.toLowerCase()}|${Number.isInteger(r.whole_game) ? r.whole_game : ''}`;
    const had = by.get(k);
    if (!had) { by.set(k, { ...r }); continue; }
    if (had.playtime_minutes != null || r.playtime_minutes != null) had.playtime_minutes = (had.playtime_minutes || 0) + (r.playtime_minutes || 0);
    had.play_count = (had.play_count || 0) + (r.play_count || 0) || undefined;
    if (r.last_played && (!had.last_played || r.last_played > had.last_played)) had.last_played = r.last_played;
    if (r.first_played && (!had.first_played || r.first_played < had.first_played)) had.first_played = r.first_played;
    if (r.sessions) had.sessions = [...(had.sessions || []), ...r.sessions];
    had.favorite ||= r.favorite;
    if (STATUS_RANK.indexOf(r.status) > STATUS_RANK.indexOf(had.status)) had.status = r.status;
    if (r.notes && !String(had.notes || '').includes(r.notes)) had.notes = had.notes ? `${had.notes}\n\n${r.notes}` : r.notes;
    had.hidden &&= r.hidden;
    had.whole_game &&= r.whole_game;
    for (const k of ['started_on', 'beaten_on', 'completed_on', 'dropped_on', 'date_added']) if (r[k] && (!had[k] || r[k] < had[k])) had[k] = r[k];
    // (anything else only one of them has: a rating, a cover)
    for (const k of Object.keys(r)) if (k !== 'hidden' && k !== 'whole_game' && (had[k] == null || had[k] === '')) had[k] = r[k];
  }
  return [...by.values()];
}
const worth = (r) => r.playtime_minutes > 0 || r.play_count > 0 || !!r.last_played || !!r.status || !!r.favorite;

// ---------- one reader an app ----------

function retroarch(files) {
  // logs/<core>/<game>.lrtl for each core; logs/<game>.lrtl adds the cores up (off unless turned on)
  const games = new Map(); let unread = 0; let brief = 0;
  for (const f of files) {
    const j = readJson(f);
    const t = /^(\d+):([0-5]?\d):([0-5]?\d)$/.exec(String(j?.runtime || '').trim());
    if (!t) { unread++; continue; }
    const path = parts(f.name);
    const file = path.at(-1).replace(/\.lrtl$/i, '');
    const dir = path.at(-2);
    const core = dir && !/^(logs|runtime|playlists)$/i.test(dir) ? dir : null;
    const seconds = Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3]);
    const last = /^[12]\d{3}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(String(j.last_played || '')) ? j.last_played.replace(' ', 'T') : undefined;
    const g = games.get(file) || { cores: [], all: null };
    const row = { seconds, last, count: Number(j.play_count) || 0, core };
    if (core) g.cores.push(row); else g.all = row;
    games.set(file, g);
  }
  const rows = [];
  for (const [file, g] of games) {
    const sum = g.cores.reduce((a, x) => a + x.seconds, 0);
    const main = [...g.cores].sort((a, b) => b.seconds - a.seconds)[0];
    const use = g.all && g.all.seconds >= sum ? [{ ...g.all, core: main?.core }] : g.cores;
    for (const x of use) {
      if (x.seconds < 60) { brief++; continue; } // opened and closed again
      rows.push({ title: romTitle(file), platform: coreSystem(x.core), playtime_minutes: minutes(x.seconds), last_played: x.last, play_count: x.count || undefined });
    }
  }
  return { rows, left_out: brief, unread,
    notes: rows.some((r) => r.platform === 'arcade') ? ['Arcade games are listed by their file name, such as mslug. You can rename them after importing.'] : [] };
}

function gamelists(files) {
  const rows = []; let left = 0; let nameless = false;
  for (const f of files) {
    const path = parts(f.name);
    const folder = lower(path.at(-2));
    const named = folder && !/^(gamelists|roms|\.emulationstation|es-de|userdata)$/.test(folder);
    if (!named) nameless = true;
    const platform = named ? FOLDERS[folder] || platformKey(folder) : 'import';
    for (const g of xmlItems(f.text, 'game')) {
      const file = parts(g.path || '').at(-1)?.replace(/\.[a-z0-9]{1,5}$/i, '');
      const row = {
        title: romTitle(g.name || file || ''), platform,
        // Batocera and its relatives write gametime, ES-DE playtime: both seconds
        playtime_minutes: minutes(g.gametime || g.playtime), play_count: Number(g.playcount) || undefined, last_played: esTime(g.lastplayed),
        favorite: yes(g.favorite) || undefined, status: yes(g.completed) ? 'beaten' : undefined,
      };
      // (rating is what a scraper found, not yours: it stays out)
      if (row.title && worth(row)) rows.push(row); else left++;
    }
  }
  return { rows, left_out: left, notes: nameless ? ['Choose the whole roms or gamelists folder to include which console each game is on.'] : [] };
}

function launchbox(files) {
  const rows = []; let left = 0;
  for (const f of files) for (const g of xmlItems(f.text, 'Game')) {
    const source = platformKey(g.source);
    const pc = platformKey(g.platform) === 'pc';
    const stars = Number(g.starratingfloat || g.starrating) || 0;
    const row = {
      title: g.title || '', platform: pc && [...PC_STORES, 'xbox'].includes(source) ? source : platformKey(g.platform) || 'import',
      playtime_minutes: minutes(g.playtime), play_count: Number(g.playcount) || undefined, last_played: g.lastplayeddate || undefined, date_added: g.dateadded || undefined,
      favorite: yes(g.favorite) || undefined, status: yes(g.completed) ? 'beaten' : undefined, rating: stars > 0 && stars <= 5 ? stars * 2 : undefined,
    };
    if (row.title && worth(row)) rows.push(row); else left++;
  }
  return { rows, left_out: left };
}

function heroic(files, gogOnly = false) {
  const names = new Map(); let times = null;
  const STORE = { legendary: 'epic', gog: 'gog', nile: 'amazon', sideload: 'pc' };
  for (const f of files) {
    const j = readJson(f);
    if (!j || typeof j !== 'object') continue;
    const file = lower(parts(f.name).at(-1));
    if (file === 'timestamp.json') { times = j; continue; }
    if (gogOnly && file !== 'gog_library.json') continue;
    const list = [j, ...Object.values(j)].filter(Array.isArray).flat();
    for (const g of list) {
      if (!g || typeof g !== 'object' || !g.app_name || typeof g.title !== 'string') continue;
      const store = STORE[g.runner] || STORE[Object.keys(STORE).find((k) => file.startsWith(k))] || 'pc';
      if (gogOnly && store !== 'gog') continue;
      names.set(String(g.app_name), { title: g.title, platform: store });
    }
  }
  if (!times) throw new HttpError(400, 'Heroic keeps play time in store/timestamp.json. Choose the whole heroic folder so it is included.');
  const rows = []; let unnamed = 0;
  for (const [id, t] of Object.entries(times)) {
    if (!t || typeof t !== 'object' || !(t.totalPlayed > 0 || t.lastPlayed)) continue;
    const g = names.get(id);
    if (!g) { if (!gogOnly) unnamed++; continue; }
    rows.push({ ...g, playtime_minutes: Math.round(Number(t.totalPlayed) || 0), first_played: t.firstPlayed, last_played: t.lastPlayed });
  }
  if (!rows.length && unnamed) throw new HttpError(400, 'Heroic keeps the names of your games in its store_cache folder. Choose the whole heroic folder so it is included.');
  return { rows, left_out: 0, notes: unnamed ? [`${unnamed} played game${unnamed === 1 ? ' is' : 's are'} no longer in Heroic’s library, so ${unnamed === 1 ? 'its name is' : 'their names are'} unknown and ${unnamed === 1 ? 'it was' : 'they were'} left out.`] : [] };
}

const PLAYNITE_STATUS = { playing: 'playing', beaten: 'beaten', completed: 'completed', abandoned: 'dropped', 'on hold': 'paused', 'plan to play': 'backlog' };
function playnite(csv) {
  const rows = []; let left = 0;
  const date = dateReader(csv.flatMap((r) => [r.last_played, r.added]));
  for (const g of csv) {
    const time = String(g.time_played || g.playtime || '').trim();
    // Playnite counts in seconds ("72,000" and "7200.5" too); a time written out ("12h 30m", "4:05") is read as it says
    const seconds = numberOf(time);
    const played = seconds >= 0 ? minutes(seconds) : readDuration(time);
    // the store, unless the game is on a console (an emulated game has no store worth naming)
    const on = String(g.platforms || g.platform || '').split(/[,;|]/)[0];
    const system = platformKey(on);
    const store = platformKey(String(g.sources || g.source || '').split(/[,;|]/)[0]);
    const row = {
      title: g.name || '', platform: (store && (!system || ['pc', 'mac'].includes(system)) ? store : system || store) || 'pc',
      // (one that can't be read goes on as it is, for the importer to name)
      ...(played != null || !time ? { playtime_minutes: played ?? 0 } : { playtime: time }),
      last_played: date(g.last_played), date_added: date(g.added), status: PLAYNITE_STATUS[lower(g.completion_status)],
      favorite: yes(g.favorite) || undefined, hidden: yes(g.hidden) || undefined, play_count: Number(g.play_count) || undefined,
      rating: Number(g.user_score) > 0 && Number(g.user_score) <= 100 ? Number(g.user_score) / 10 : undefined,
    };
    if (row.title && (worth(row) || row.playtime)) rows.push(row); else left++;
  }
  return { rows, left_out: left };
}

function gogGalaxy(csv, gogOnly = false) {
  const rows = []; let left = 0, shared = 0;
  for (const g of csv) {
    const list = String(g.platformlist || '').replace(/^\[|\]$/g, '').split(/[\t,;]/).map((x) => x.trim().replace(/^'|'$/g, '')).filter(Boolean);
    if (gogOnly && (list.length !== 1 || !/^gog(?:\.com| galaxy)?$/i.test(list[0]))) {
      if (list.some(store => /^gog\b/i.test(store))) shared++;
      continue;
    }
    const stars = Number(g.myrating) || 0;
    const row = {
      // the time is all the stores' together: with several, the row stands for the whole game
      // ("Xbox" is the first one there: the store of today's is "Xbox Live")
      title: g.title || '', platform: list.length !== 1 ? 'import' : /^xbox$/i.test(list[0]) ? 'xbox_og' : platformKey(list[0]),
      playtime_minutes: Math.round(Number(g.gamemins) || 0), last_played: g.lastplayed || undefined,
      hidden: yes(g.ishidden) || undefined, rating: stars > 0 && stars <= 5 ? stars * 2 : undefined,
    };
    if (row.title && worth(row)) rows.push(row); else left++;
  }
  const notes = shared ? [`Left out ${shared} ${shared === 1 ? 'game' : 'games'} with a combined total for several stores. Choose galaxy-2.0.db to separate their hours.`] : [];
  return { rows, left_out: left, notes };
}

function grouvee(csv) {
  const json = (v) => { try { return JSON.parse(v); } catch { return null; } };
  const rows = [];
  for (const g of csv) {
    const shelves = Object.keys(json(g.shelves) || {}).map(lower);
    const on = Object.keys(json(g.platforms) || {});
    const plays = [json(g.dates)].flat().filter((x) => x && typeof x === 'object');
    const day = (v) => (/^\d{4}-\d\d-\d\d/.test(String(v || '')) ? String(v).slice(0, 10) : undefined);
    const started = plays.map((p) => day(p.date_started)).filter(Boolean).sort();
    const finished = plays.map((p) => day(p.date_finished)).filter(Boolean).sort();
    const full = plays.some((p) => /100|completionist/i.test(String(p.level_of_completion || '')));
    const status = shelves.includes('playing') ? 'playing' : finished.length ? (full ? 'completed' : 'beaten')
      : shelves.includes('backlog') ? 'backlog' : shelves.some((s) => /^wish ?list$/.test(s)) ? 'wishlist' : undefined;
    rows.push({
      title: g.name || '', platform: on.length === 1 ? platformKey(on[0]) : 'import', status,
      playtime_minutes: minutes(plays.reduce((a, p) => a + (Number(p.seconds_played) || 0), 0)),
      rating: Number(g.rating) > 0 && Number(g.rating) <= 5 ? Number(g.rating) * 2 : undefined, notes: g.review || undefined,
      first_played: started[0], started_on: started[0], last_played: finished.at(-1), ...(finished.length ? { [full ? 'completed_on' : 'beaten_on']: finished.at(-1) } : {}),
    });
  }
  return { rows: rows.filter((r) => r.title), left_out: 0 };
}

/** "34:28:00" or Python's "2 days, 3:04:05" as minutes; "--" and anything else is no time. */
const clockTime = (v) => {
  const m = /^(?:(\d+) days?, )?(\d+):([0-5]?\d):([0-5]?\d)(?:\.\d+)?$/.exec(String(v ?? '').trim());
  return m ? minutes(Number(m[1] || 0) * 86_400 + Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4])) : 0;
};
/** Unix seconds as a moment; 0 is never. */
const unixTime = (v) => (Number(v) > 0 && Number(v) < 1e11 ? new Date(Number(v) * 1000).toISOString() : undefined);

// Lutris stores hours as a real number and last play as Unix seconds. Its
// ordinary command-line export omits the service that identifies GOG.
function lutrisDatabase(db, gogOnly) {
  const rows = [], products = new Map();
  let left = 0;
  for (const g of db.rows('games')) {
    const service = lower(g.service);
    if (gogOnly && service !== 'gog') continue;
    const title = typeof g.name === 'string' ? g.name.trim() : '';
    const platform = service === 'egs' ? 'epic' : PC_STORES.includes(service) ? service
      : lower(g.runner) === 'steam' ? 'steam' : 'pc';
    const hours = g.playtime;
    const row = { title, platform,
      playtime_minutes: Number.isFinite(hours) && hours > 0 ? Math.round(hours * 60) : 0,
      last_played: Number.isFinite(g.lastplayed) && g.lastplayed >= 315532800 && g.lastplayed <= Date.now()/1000 ? unixTime(g.lastplayed) : undefined };
    if (!title || !worth(row)) { left++; continue; }
    // A second installation of the same product can carry the same counter.
    const product = String(g.service_id ?? '').trim();
    const key = service && product ? JSON.stringify([service, product]) : null;
    const earlier = key && products.get(key);
    if (earlier) {
      earlier.playtime_minutes = Math.max(earlier.playtime_minutes, row.playtime_minutes);
      if (row.last_played > (earlier.last_played || '')) earlier.last_played = row.last_played;
    } else {
      rows.push(row);
      if (key) products.set(key, row);
    }
  }
  return { rows, left_out: left };
}

function lutris(list) {
  // lutris -lj: play time as H:MM:SS, the last play in local time, null (once 0:00:00 and 1970) for never
  const rows = []; let left = 0;
  for (const g of list) {
    const last = /^(\d{4})-\d\d-\d\d \d\d:\d\d:\d\d/.exec(String(g?.lastplayed || ''));
    const on = lower(g?.runner) === 'steam' ? 'steam' : platformKey(g?.platform);
    const row = {
      title: typeof g?.name === 'string' ? g.name.trim() : '', platform: !on || /^(linux|macos|web|flatpak|ms-dos|browser)$/i.test(on) ? 'pc' : on,
      playtime_minutes: clockTime(g?.playtime), last_played: last && Number(last[1]) > 1971 ? last[0].replace(' ', 'T') : undefined, hidden: g?.hidden === true || undefined,
    };
    if (row.title && worth(row)) rows.push(row); else left++;
  }
  return { rows, left_out: left };
}

/**
 * The sittings in a title's events, as the Switch logged them: opened to closed, `minutes` the time
 * the game was on screen (the HOME menu and sleep are not play). The console's clock can be set
 * back, so lengths come from its steady timer, which cannot. One with no "Closed" (a crash, a
 * power cut, a game still open) ends with its last event.
 */
function switchSessions(events) {
  const out = [];
  let open = null;
  const close = () => {
    if (open && open.seconds > 0 && open.end > open.start) out.push(open);
    open = null;
  };
  for (const e of Array.isArray(events) ? events : []) {
    const at = Number(e?.clockTimestamp); const steady = Number(e?.steadyTimestamp);
    if (!unixTime(at) || !Number.isFinite(steady)) continue;
    if (e.type === 'Launched') { close(); open = { start: at, end: at, seconds: 0, since: null }; }
    if (!open) continue;
    if (e.type === 'Gained Focus') open.since ??= steady;
    if (e.type === 'Lost Focus' || e.type === 'Closed') {
      if (open.since != null) open.seconds += Math.max(0, steady - open.since);
      open.since = null;
      open.end = Math.max(open.end, at);
    }
    if (e.type === 'Closed') close();
  }
  close();
  // Whole minutes that add up to the time played: each sitting is rounded with what the ones before
  // it left over, so a later export gives the same ones again
  let seconds = 0; let given = 0;
  return out.map((s) => {
    seconds += Math.min(s.seconds, s.end - s.start);
    const mins = Math.floor(seconds / 60) - given;
    given += mins;
    return { started_at: unixTime(s.start), ended_at: unixTime(s.end), minutes: mins };
  }).filter((s) => s.minutes > 0);
}

function switchLog(users) {
  // one console, several people: only the one who played most comes in, never a family's hours as one
  const people = users.map((u) => {
    const titles = Array.isArray(u?.titles) ? u.titles : [];
    return { name: (typeof u?.name === 'string' && u.name.trim() ? u.name.trim() : 'one user').slice(0, 40), titles, seconds: titles.reduce((a, t) => a + (Number(t?.summary?.playtime) || 0), 0) };
  }).sort((a, b) => b.seconds - a.seconds);
  const me = people[0];
  const others = people.slice(1).filter((p) => p.seconds > 0);
  const rows = []; let left = 0;
  for (const t of me?.titles || []) {
    const s = t?.summary || {};
    const sessions = switchSessions(t?.events);
    const row = { title: typeof t?.name === 'string' ? t.name.trim() : '', platform: 'switch', sessions: sessions.length ? sessions : undefined,
      playtime_minutes: Math.max(minutes(s.playtime), sessions.reduce((a, x) => a + x.minutes, 0)), play_count: Number(s.launches) || undefined,
      first_played: unixTime(s.firstPlayed), last_played: unixTime(s.lastPlayed) };
    if (row.title && worth(row)) rows.push(row); else left++;
  }
  return { rows, left_out: left, notes: others.length ? [`Only ${me.name}’s games are included, the most played on this Switch. ${others.map((p) => p.name).join(', ')} ${others.length === 1 ? 'was' : 'were'} left out.`] : [] };
}

function cemu(files) {
  const rows = []; let left = 0;
  for (const f of files) {
    const cache = /<GameCache>([\s\S]*?)<\/GameCache>/.exec(f.text)?.[1] || '';
    for (const g of xmlItems(cache, 'Entry')) {
      const row = { title: (g.custom_name || g.name || '').replace(/\s+/g, ' '), platform: 'wiiu', playtime_minutes: minutes(g.time_played), last_played: unixTime(g.last_played), favorite: yes(g.favorite) || undefined };
      if (row.title && worth(row)) rows.push(row); else left++;
    }
  }
  return { rows, left_out: left };
}

function minecraft(files) {
  // an instance is a copy of Minecraft with its own mods: their time together is the game's
  const rows = [];
  for (const f of files) {
    const value = (k) => Number(new RegExp(`^${k}=(\\d+)\\s*$`, 'm').exec(f.text)?.[1]) || 0;
    const row = { title: 'Minecraft: Java Edition', platform: 'pc', playtime_minutes: value('totalTimePlayed') / 60, last_played: unixTime(value('lastLaunchTime') / 1000) };
    if (row.playtime_minutes > 0) rows.push(row);
  }
  const [all] = together(rows);
  return { rows: all ? [{ ...all, playtime_minutes: Math.round(all.playtime_minutes) }] : [], left_out: 0,
    notes: rows.length > 1 ? [`${rows.length} Minecraft instances were added up as one game.`] : [] };
}

/** HowLongToBeat names two columns Completed, a tick and then a date: the second gets a name of its own. */
export function appHeader(text) {
  const s = String(text).replace(/^\uFEFF/, '');
  const end = s.search(/[\r\n]/);
  const head = end < 0 ? s : s.slice(0, end);
  if (!/\bmain story\b/i.test(head) || !/\bcompletionist\b/i.test(head)) return text;
  let seen = 0;
  return head.replace(/(^|[,;\t])("?)completed\2(?=[,;\t]|$)/gi, (all, sep, q) => (++seen === 2 ? `${sep}${q}Completed Date${q}` : all)) + s.slice(head.length);
}
function howLongToBeat(csv) {
  const rows = [];
  for (const g of csv) {
    const system = { playstation: 'ps1', xbox: 'xbox_og' }[lower(g.platform)] || platformKey(g.platform); // (the consoles, not the stores)
    const store = platformKey(g.storefront);
    const full = clockTime(g.completionist);
    const ticked = (k) => !!g[k] && !/^(-+|no|false|0)$/i.test(g[k]);
    const day = /^\d{4}-\d\d-\d\d$/.test(g.completed_date || '') ? g.completed_date : undefined;
    const done = ticked('completed') || !!day;
    const review = Number(g.review) || 0;
    rows.push({
      title: g.title || '', platform: (!system || system === 'pc') && PC_STORES.includes(store) ? store : system || 'import',
      // Progress is the time so far; a finished game can carry only the time it took
      playtime_minutes: Math.max(clockTime(g.progress), clockTime(g.main_story), clockTime(g.main_extras), full),
      status: ticked('playing') ? 'playing' : done ? (full ? 'completed' : 'beaten') : ticked('retired') ? 'dropped' : ticked('stalled') ? 'paused' : ticked('backlog') ? 'backlog' : undefined,
      rating: review > 0 && review <= 100 ? review / 10 : undefined, notes: [g.general_notes, g.review_notes].filter(Boolean).join('\n\n') || undefined,
      ...(day ? { [full ? 'completed_on' : 'beaten_on']: day } : {}),
    });
  }
  return { rows: rows.filter((r) => r.title), left_out: 0 };
}

function gamery(csv) {
  // progress runs to 100, never hours: a finish without a date still counts, and a start is playing
  const rows = csv.map((g) => {
    const story = Number(g.story_progress_1_100) || 0; const all = Number(g.overall_progress_1_100) || 0; const stars = Number(g.user_rating_1_5) || 0;
    const day = /^\d{4}-\d\d-\d\d/.exec(g.completed_date || '')?.[0];
    const systems = String(g.library_platforms || '').split(/[,;|]/).map((x) => x.trim()).filter(Boolean);
    return {
      title: g.name || '', platform: systems.length === 1 ? platformKey(systems[0]) : 'import',
      status: all >= 100 ? 'completed' : story >= 100 || day ? 'beaten' : story > 0 || all > 0 ? 'playing' : undefined,
      rating: stars > 0 && stars <= 5 ? stars * 2 : undefined, notes: g.user_review || undefined, date_added: /^\d{4}-\d\d-\d\d/.test(g.added_date || '') ? g.added_date : undefined,
      ...(day ? { [all >= 100 ? 'completed_on' : 'beaten_on']: day } : {}),
    };
  });
  return { rows: rows.filter((r) => r.title), left_out: 0 };
}

// ---------- play trackers: every session with its start ----------

const EARLIEST = Date.UTC(1995, 0, 1); // (a handheld with no clock of its own starts in 1970)
/**
 * One game's row from its sessions ([{ start: ms or local time, seconds }]). `total` (seconds) is what the
 * tracker counts in all: the rest, and a session with no real date, is history without its days.
 */
function sessionsRow(title, platform, list, { total = 0, ...more } = {}) {
  const sessions = []; let sum = 0; let last = null;
  for (const s of list) {
    const seconds = Number(s.seconds) || 0;
    if (!(seconds > 0 && seconds < Infinity)) continue;
    sum += seconds;
    const start = typeof s.start === 'number' ? s.start : Date.parse(s.start);
    // (a session that would end past any date there is, a fault in the file, has no days to give: its time still counts)
    if (!(start >= EARLIEST && start < 1e14) || seconds < 30 || !(start + seconds * 1000 < 8.64e15)) continue;
    sessions.push({ started_at: new Date(start).toISOString(), minutes: minutes(seconds), ...(s.note ? { note: s.note } : {}) });
    last = Math.max(last ?? 0, start + seconds * 1000);
  }
  const listed = sessions.reduce((a, s) => a + s.minutes, 0);
  return { title, platform, playtime_minutes: Math.max(minutes(Math.max(total, sum)), listed), last_played: last ? new Date(last).toISOString() : undefined, ...more, ...(sessions.length ? { sessions } : {}) };
}
/** The rows with play or a status in them; the rest are left out. */
const playedRows = (all) => { const rows = all.filter((r) => r.title && worth(r)); return { rows, left_out: all.length - rows.length }; };
const grouped = (list, key) => { const by = new Map(); for (const x of list) { const k = key(x); if (by.has(k)) by.get(k).push(x); else by.set(k, [x]); } return by; };

function gamingGaiden(db) {
  // play time in whole minutes, moments in unix seconds; the history began in a later version, so a total can hold more
  const plays = grouped(db.rows('session_history'), (s) => lower(s.game_name));
  const STATUS = { dropped: 'dropped', hold: 'paused', forever: 'playing' };
  return playedRows([...db.rows('games')].map((g) => {
    const row = sessionsRow(String(g.name ?? '').trim(), platformKey(g.platform) || 'pc', (plays.get(lower(g.name)) || []).map((s) => ({ start: Number(s.start_time) * 1000, seconds: Number(s.duration) * 60 })),
      { total: Number(g.play_time) * 60 || 0, play_count: Number(g.session_count) || undefined, status: STATUS[lower(g.status)] || (yes(g.completed) ? 'beaten' : undefined) });
    return { ...row, last_played: unixTime(g.last_play_date) ?? row.last_played };
  }));
}

function onion(db) {
  // an entry with no date was carried over from an older version; one being played has no time yet
  const plays = grouped(db.rows('play_activity'), (p) => p.rom_id);
  return playedRows([...db.rows('rom')].map((r) => {
    const folder = /(?:^|\/)Roms\/([^/]+)\//i.exec(String(r.file_path || ''))?.[1] || (/^orphan$/i.test(r.type) ? '' : r.type);
    return sessionsRow(romTitle(r.name ?? ''), HANDHELD[lower(folder)] || FOLDERS[lower(folder)] || platformKey(folder) || 'import', (plays.get(r.id) || []).map((p) => ({ start: Number(p.created_at) * 1000, seconds: p.play_time })));
  }));
}
// Onion's folders, where a front end's names above do not have them
const HANDHELD = { fc: 'nes', md: 'genesis', ps: 'ps1', ms: 'sms', gg: 'Game Gear', pce: 'PC Engine', pcecd: 'PC Engine CD', ngp: 'Neo Geo Pocket', ws: 'WonderSwan', atari: 'atari2600', vb: 'Virtual Boy' };

function deckPlayTime(dbs) {
  // each person on the Deck has a database of their own, and an older one may be left beside them
  const all = dbs.map((db) => { const plays = [...db.rows('play_time')]; return { db, plays, sum: plays.reduce((a, p) => a + (Number(p.duration) || 0), 0) }; }).sort((a, b) => b.sum - a.sum);
  const { db, plays } = all[0];
  const by = grouped(plays, (p) => String(p.game_id));
  // (a shortcut's number is made up, from 2^31 on; a smaller one is Steam's own game, whose time Steam keeps)
  const steam = (id) => /^\d+$/.test(id) && Number(id) < 2 ** 31;
  const rows = []; let store = 0;
  for (const g of db.rows('game_dict')) {
    const id = String(g.game_id); const list = by.get(id);
    if (!list) continue;
    if (steam(id)) { store++; continue; }
    // (time typed in or carried over has the moment it was entered, not when it was played)
    const own = list.filter((p) => p.migrated == null); const typed = list.filter((p) => p.migrated != null);
    rows.push(sessionsRow(String(g.name ?? '').trim(), 'pc', own.map((p) => ({ start: String(p.date_time), seconds: p.duration })), { total: Math.max(0, [...own, ...typed].reduce((a, p) => a + (Number(p.duration) || 0), 0)) }));
  }
  const out = playedRows(rows);
  return { ...out, notes: [
    ...(store ? [`${store} Steam ${store === 1 ? 'game was' : 'games were'} left out. Connect Steam in Accounts to include ${store === 1 ? 'it' : 'them'}.`] : []),
    ...(all.filter((x) => x.sum > 0).length > 1 ? ['This folder has more than one person’s play, or an older copy. Only the one with the most hours is included.'] : []),
  ] };
}

function vaultime(sessions, games = []) {
  // counted_*: what the app itself adds up, without time that is counted with another copy
  const by = grouped(sessions.filter((s) => s && typeof s === 'object' && yes(s.counts_as_play)), (s) => String(s.game_id || s.game));
  const STATUS = { playing: 'playing', finished: 'beaten', beaten: 'beaten', completed: 'completed', paused: 'paused', on_hold: 'paused', dropped: 'dropped', abandoned: 'dropped', backlog: 'backlog', planned: 'backlog' };
  const known = new Map(games.filter((g) => g && typeof g === 'object' && !g.counts_as).map((g) => [String(g.id), g]));
  const earlier = grouped(games.filter((g) => g && typeof g === 'object' && Number(g.earlier_seconds) > 0), (g) => String(g.counts_as || g.id));
  for (const id of by.keys()) if (!known.has(id)) known.set(id, { id, title: by.get(id)[0].game, launcher: by.get(id)[0].launcher });
  return playedRows([...known.values()].map((g) => {
    const list = (by.get(String(g.id)) || []).map((s) => ({ start: String(s.started_at), seconds: Number(s.counted_active_seconds) || 0, note: typeof s.note === 'string' ? s.note : '' }));
    const before = (earlier.get(String(g.id)) || []).reduce((a, x) => a + Number(x.earlier_seconds), 0);
    return sessionsRow(typeof g.title === 'string' ? g.title.trim() : '', platformKey(g.launcher) || 'pc', list, { total: before + list.reduce((a, s) => a + s.seconds, 0), status: STATUS[lower(g.status)], hidden: g.hidden === true || undefined });
  }));
}

function gameDiary(j) {
  const plays = grouped(j.sessions.filter((s) => s && typeof s === 'object'), (s) => String(s.game_id));
  return playedRows(j.games.filter((g) => g && typeof g === 'object').map((g) => sessionsRow(typeof g.name === 'string' ? romTitle(g.name) : '', 'psp', (plays.get(String(g.game_id)) || []).map((s) => ({ start: Number(s.timestamp) * 1000, seconds: s.duration })))));
}

const SITTING = 15 * 60_000;
/**
 * LiveSplit's splits (.lss): every attempt has its start and end. A run is often reset within seconds, so attempts
 * less than 15 minutes apart are one session, as long as its attempts took. `now`: one that may still go on waits.
 */
export function liveSplit(files, now = Date.now()) {
  const text = (xml, tag) => unescapeXml(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`).exec(xml)?.[1] || '').trim();
  const utc = (tag, name) => { const m = new RegExp(`\\s${name}="(\\d+)/(\\d+)/(\\d{4}) (\\d+):(\\d+):(\\d+)"`).exec(tag); return m ? Date.UTC(+m[3], +m[1] - 1, +m[2], +m[4], +m[5], +m[6]) : NaN; };
  const span = (v) => { const m = /^(?:(\d+)\.)?(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(v); return m ? (((Number(m[1]) || 0) * 24 + Number(m[2])) * 60 + Number(m[3])) * 60 + Number(m[4]) : 0; };
  const rows = []; let long = 0;
  for (const f of files) {
    const head = f.text.slice(0, f.text.indexOf('<AttemptHistory')); const platform = platformKey(text(head, 'Platform')) || 'pc';
    const dated = []; let undated = 0; let from = head.length;
    for (;;) {
      const start = f.text.indexOf('<Attempt ', from); if (start < 0) break;
      const open = f.text.indexOf('>', start); if (open < 0) break;
      const tag = f.text.slice(start, open); let inside = ''; from = open;
      if (!tag.endsWith('/')) { const end = f.text.indexOf('</Attempt>', open); if (end < 0) break; inside = f.text.slice(open, end); from = end; }
      const a = utc(tag, 'started'); const b = utc(tag, 'ended');
      const seconds = a > 0 && b > a ? Math.max(0, (b - a) / 1000 - span(text(inside, 'PauseTime'))) : span(text(inside, 'RealTime'));
      if (seconds > 86_400) { long++; continue; } // (a timer left running)
      if (a > 0 && b > a) dated.push({ start: a, end: b, seconds }); else undated += seconds;
    }
    const sittings = [];
    for (const x of dated.sort((x, y) => x.start - y.start)) {
      const had = sittings.at(-1);
      if (had && x.start - had.end < SITTING) { had.end = Math.max(had.end, x.end); had.seconds += x.seconds; } else sittings.push({ ...x });
    }
    const over = sittings.filter((x) => now - x.end >= SITTING);
    rows.push(sessionsRow(text(head, 'GameName'), platform, over, { total: undated + over.reduce((n, x) => n + x.seconds, 0) }));
  }
  return { ...playedRows(rows), once: true, notes: long ? [`${long} ${long === 1 ? 'attempt' : 'attempts'} longer than a day ${long === 1 ? 'was' : 'were'} left out, because the timer was probably left running.`] : [] };
}

/** Savepoint's export (Settings › Export there, or GET /api/export). Hours Vestigo itself wrote there stay out. */
function savepoint(games) {
  const STATUS = { playing: 'playing', finished: 'beaten', on_hold: 'paused', dropped: 'dropped', want_to_play: 'backlog' };
  const rows = []; let left_out = 0;
  const when = (y, m) => (Number.isInteger(y) ? `${y}${Number.isInteger(m) ? `-${String(m).padStart(2, '0')}` : ''}` : undefined);
  for (const g of games) {
    if (!g || typeof g !== 'object' || g.status === 'not_interested') { left_out++; continue; } // (turned down there, never a game of yours)
    const spans = (Array.isArray(g.periods) ? g.periods : []).filter((p) => p && typeof p === 'object' && p.note !== 'From Vestigo');
    const starts = spans.map((p) => when(p.start_year, p.start_month)).filter(Boolean).sort();
    const ends = spans.filter((p) => !p.ongoing).map((p) => when(p.end_year, p.end_month)).filter(Boolean).sort();
    const on = [...new Set(spans.map((p) => String(p.platform || '').trim()).filter(Boolean))];
    const status = STATUS[g.status]; const last = ends.at(-1);
    const minutes = Math.round(spans.reduce((n, p) => n + (Number(p.hours) > 0 ? Number(p.hours) * 60 : 0), 0));
    rows.push({
      title: String(g.title || ''), platform: on.length === 1 ? platformKey(on[0]) || 'import' : 'import',
      playtime_minutes: minutes, ...(!minutes && { whole_game: true }), // ("want to play" may be your wishlist's)
      status, rating: Number(g.rating) > 0 && Number(g.rating) <= 5 ? Number(g.rating) * 2 : undefined,
      notes: [g.review, g.liked && `Liked: ${g.liked}`, g.disliked && `Disliked: ${g.disliked}`, g.notes, ...spans.map((p) => p.note)].filter((x) => typeof x === 'string' && x.trim()).join('\n\n') || undefined,
      ...(g.favorite === true ? { favorite: true } : {}),
      ...(starts[0] ? { started_on: starts[0] } : {}),
      ...(last && status === 'beaten' ? { beaten_on: last } : {}), ...(last && status === 'dropped' ? { dropped_on: last } : {}),
    });
  }
  return { rows: rows.filter((r) => r.title), left_out };
}

/** Slaanesh's list, as GET /api/games there gives it. The playthroughs Vestigo itself wrote there stay out. */
function slaanesh(games) {
  const on = (g, list) => Array.isArray(g.categories) && g.categories.includes(list);
  const NAMED = { completed: 'beaten', mastered: 'completed', discarded: 'dropped', 'on hold': 'paused' };
  const rows = []; let left_out = 0;
  for (const g of games) {
    if (!g || typeof g !== 'object' || typeof g.name !== 'string') { left_out++; continue; }
    const plays = (Array.isArray(g.playthrough_info) ? g.playthrough_info : []).filter((p) => p && typeof p === 'object' && p.comment !== 'From Vestigo');
    const day = (p) => (/^\d{4}-\d\d-\d\d$/.test(p.date) ? p.date : null);
    const days = plays.map(day).filter(Boolean).sort();
    const status = NAMED[lower(g.game_status)] || (on(g, 'playing') ? 'playing' : on(g, 'played') ? 'beaten' : on(g, 'wishlist') ? 'wishlist' : on(g, 'backlog') ? 'backlog' : undefined);
    const rated = plays.map((p) => Number(p.rating)).filter((n) => n > 0 && n <= 100);
    const consoles = [...new Set(plays.map((p) => String(p.platform || '').trim()).filter(Boolean))];
    const minutes = Math.round(plays.reduce((n, p) => n + (Number(p.time_played_minutes) > 0 ? Number(p.time_played_minutes) : 0), 0));
    rows.push({
      title: g.name.trim(), platform: consoles.length === 1 ? platformKey(consoles[0]) || 'import' : 'import', status,
      playtime_minutes: minutes, ...(!minutes && { whole_game: Number.isSafeInteger(g.igdb_id) && g.igdb_id > 0 ? g.igdb_id : true }), // (one Vestigo sent is a game you have already)
      rating: rated.length ? Math.max(1, Math.round(rated.reduce((a, b) => a + b, 0) / rated.length / 10)) : undefined,
      notes: [g.comment, ...plays.map((p) => p.comment)].filter((x) => typeof x === 'string' && x.trim()).join('\n\n') || undefined,
      ...(days.length ? { last_played: days.at(-1) } : {}),
      ...(days.length && status === 'beaten' ? { beaten_on: days[0] } : {}), ...(days.length && status === 'completed' ? { completed_on: days.at(-1) } : {}), ...(days.length && status === 'dropped' ? { dropped_on: days.at(-1) } : {}),
    });
  }
  return { rows: rows.filter((r) => r.title), left_out };
}

// ---------- which app a file is from ----------

const has = (row, ...keys) => keys.every((k) => k in row);
/** Rows of a CSV another app wrote, or null when it is an ordinary spreadsheet. */
export function appCsv(csv) {
  const r = csv?.[0];
  if (!r) return null;
  if (has(r, 'game', 'started_at', 'counted_active_seconds', 'counts_as_play')) return finish('Vaultime', vaultime(csv));
  if (has(r, 'title') && (has(r, 'gamemins') || has(r, 'platformlist'))) return finish('GOG Galaxy', gogGalaxy(csv));
  if (has(r, 'name', 'shelves') && (has(r, 'giantbomb_id') || has(r, 'dates'))) return finish('Grouvee', grouvee(csv));
  if (has(r, 'name', 'igdb_id', 'library_platforms', 'overall_progress_1_100')) return finish('Gamery', gamery(csv));
  if (has(r, 'title', 'platform', 'main_story', 'completionist', 'progress')) return finish('HowLongToBeat', howLongToBeat(csv));
  if (has(r, 'name') && (has(r, 'completion_status') || has(r, 'sources')) && (has(r, 'time_played') || has(r, 'playtime') || has(r, 'last_played'))) return finish('Playnite', playnite(csv));
  return null;
}
/** JSON another app wrote (lutris -lj, NX Activity Log's and Vaultime's exports, GameDiary's backup), or null. */
export function appJson(j) {
  const g = Array.isArray(j) ? j[0] : null;
  if (g && typeof g === 'object' && has(g, 'name', 'slug', 'runner', 'playtime', 'lastplayed')) return finish('Lutris', lutris(j));
  if (j && Array.isArray(j.users) && has(j, 'exportTimestamp', 'exportVersion')) return finish('NX Activity Log', switchLog(j.users));
  if (j?.format === 'vaultime-sessions' && Array.isArray(j.sessions)) return finish('Vaultime', vaultime(j.sessions, Array.isArray(j.games) ? j.games : []));
  if (j && Array.isArray(j.games) && Array.isArray(j.sessions) && j.games.some((g) => g && has(Object(g), 'game_id', 'apitype'))) return finish('GameDiary', gameDiary(j));
  if (Array.isArray(j) && j.some((g) => g && typeof g === 'object' && has(g, 'igdb_id', 'game_status', 'playthrough_info'))) return finish('Slaanesh', slaanesh(j));
  if (j?.app === 'savepoint' && Array.isArray(j.games)) return finish('Savepoint', savepoint(j.games));
  return null;
}
// (lists someone fills in, where a larger total is a correction or another play through)
const BY_HAND = new Set(['Grouvee', 'Gamery', 'HowLongToBeat', 'Savepoint', 'Slaanesh']);
function finish(source_app, out) {
  // (a name with nothing to see in it, only spaces or control characters, is no game's)
  const read = out.rows.filter((r) => /[\p{L}\p{N}\p{P}\p{S}]/u.test(r.title));
  const rows = together(read);
  if (rows.length > MAX_IMPORT_ROWS) throw new HttpError(400, `This library has ${rows.length.toLocaleString('en-US')} played games; one import can hold up to ${MAX_IMPORT_ROWS.toLocaleString('en-US')}.`);
  return { notes: [], ...out, left_out: (out.left_out || 0) + out.rows.length - read.length, source_app, counts: !BY_HAND.has(source_app), rows };
}

/**
 * The files of one app ([{ name, text }], names with their folders) as { source_app, rows, left_out, notes }.
 * `person` is whose games were read from GOG Galaxy last time, and comes back with whose they are now.
 * `once`: a timer beside the game, so a game an account already counts must not come in a second time.
 */
export function appFiles(files, { person, store, profile } = {}) {
  if (store != null && store !== 'gog') throw new HttpError(400, 'Choose GOG or import the whole file.');
  const gogOnly = store === 'gog';
  if (files.length > MAX_FILES) throw new HttpError(400, 'Too many files. Choose only the folder this app keeps its play time in.');
  if (files.reduce((a, f) => a + sizeOf(f), 0) > MAX_TEXT) {
    throw new HttpError(413, files.some((f) => /galaxy-2\.0\.db$/i.test(f.name)) ? 'This GOG Galaxy database is too large to read here. Use the GOG Galaxy Export Script and choose the gameDB.csv it makes.' : 'These files are too large to import at once.');
  }
  const named = (re) => files.filter((f) => re.test(parts(f.name).at(-1) || ''));
  const lrtl = named(/\.lrtl$/i);
  const emulators = emulatorsIn(files);
  const lists = named(/^gamelist.*\.xml$/i);
  const splits = named(/\.lss$/i);
  const reports = named(/\.html?$/i).filter((f) => isActivisionReport(f.text));
  const blizzard = named(/\.html?$/i).filter((f) => isBlizzardReport(f.text));
  const boxes = named(/\.xml$/i).filter((f) => /<LaunchBox[\s>]/.test(f.text.slice(0, 2000)));
  const wiiu = named(/^settings\.xml$/i).filter((f) => f.text.includes('<GameCache>'));
  const instances = named(/^instance\.cfg$/i);
  // (what an app wrote last can still be in the "-wal" file beside its database)
  const warcraft = wowFiles(files);
  const dbs = files.filter((f) => f.data && isSqlite(f.data) && !/\.storedata$/i.test(f.name)).map((f) => readSqlite(f.data, files.find((x) => x.name === `${f.name}-wal`)?.data));
  const gaiden = dbs.find((d) => d.has('games', 'name', 'play_time', 'last_play_date'));
  const miyoo = dbs.find((d) => d.has('rom', 'id', 'name', 'file_path') && d.has('play_activity', 'rom_id', 'play_time'));
  const gog = dbs.find(isGalaxy);
  const pga = dbs.find(d => d.has('games', 'name', 'playtime', 'lastplayed', 'service', 'service_id'));
  if (profile != null && (!gogOnly || !gog)) throw new HttpError(400, 'Choose a person from a GOG Galaxy database.');
  if (gogOnly) {
    const exports = named(/^gameDB\.csv$/i);
    const times = named(/^timestamp\.json$/i), cache = named(/^gog_library\.json$/i);
    if (times.length > 1 || cache.length > 1 || dbs.length + exports.length + Number(!!(times.length || cache.length)) > 1)
      throw new HttpError(400, 'Choose one launcher and one library at a time.');
    if (times.length && !cache.length) throw new HttpError(400, 'Choose the heroic folder with both store_cache/gog_library.json and store/timestamp.json.');
    if (cache.length && !times.length) throw new HttpError(400, 'Choose the heroic folder so store/timestamp.json is included.');
    let app, out;
    if (gog) {
      app = 'GOG Galaxy';
      out = galaxy(gog, person, { gogOnly, profile });
      if (out.profiles) return { store, profiles: out.profiles };
    } else if (pga) {
      app = 'Lutris';
      out = lutrisDatabase(pga, true);
    } else if (times.length) {
      app = 'Heroic';
      out = heroic([...times, ...cache], true);
    } else if (exports.length && typeof exports[0].text === 'string') {
      app = 'GOG Galaxy';
      out = gogGalaxy(parseCsv(appHeader(exports[0].text)), true);
      if (!out.rows.length && out.notes.length) throw new HttpError(400, out.notes[0]);
    } else {
      throw new HttpError(400, 'Choose pga.db from Lutris, the heroic folder or galaxy-2.0.db from Galaxy. A Lutris JSON export does not identify the store.');
    }
    const rows = out.rows.filter(row => row.platform === 'gog');
    if (!rows.length) throw new HttpError(400, 'No played GOG games found. Check that the launcher lists playtime for GOG games and that you chose the right library.');
    return finish(app, { ...out, rows, store, notes: [...(out.notes || []), 'Only GOG games are included.'] });
  }
  const deck = dbs.filter((d) => d.has('play_time', 'date_time', 'duration', 'game_id') && d.has('game_dict', 'game_id', 'name'));
  const found = [
    gaiden && ['Gaming Gaiden', () => gamingGaiden(gaiden)],
    gog && ['GOG Galaxy', () => galaxy(gog, person)],
    pga && ['Lutris', () => lutrisDatabase(pga, false)],
    miyoo && ['Onion', () => onion(miyoo)],
    deck.length && ['PlayTime for Steam Deck', () => deckPlayTime(deck)],
    reports.length && ['Call of Duty', () => callOfDuty(reports)],
    blizzard.length && ['Overwatch', () => overwatch(blizzard)],
    warcraft.length && ['World of Warcraft', () => wowAddons(warcraft)],
    splits.length && ['LiveSplit', () => liveSplit(splits)],
    lrtl.length && ['RetroArch', () => retroarch(lrtl)],
    lists.length && ['Batocera or EmulationStation', () => gamelists(lists)],
    boxes.length && ['LaunchBox', () => launchbox(boxes)],
    named(/^timestamp\.json$/i).length && ['Heroic', () => heroic(files)],
    wiiu.length && ['Cemu', () => cemu(wiiu)],
    instances.length && ['Prism Launcher or MultiMC', () => minecraft(instances)],
      ...emulators.map(([app, read]) => [app, () => emulatorRows(read(), romTitle)]),
  ].filter(Boolean);
  if (found.length > 1) throw new HttpError(400, `This folder has files from ${found.map((x) => x[0]).join(' and ')}. Import one app at a time.`);
  if (found.length) { const { app, ...out } = found[0][1](); return finish(app || found[0][0], out); }
  const csv = named(/\.(csv|tsv|txt)$/i);
  const json = named(/\.json$/i);
  const out = csv.length === 1 ? appCsv(parseCsv(appHeader(csv[0].text))) : json.length === 1 ? appJson(readJson(json[0])) : null;
  if (!out) {
    const own = named(/\.(csv|tsv|json)$/i).length === 1;
    throw new HttpError(400, `No play time from an app Vestigo reads was found here. ${own ? 'If this is your own list of games, choose the CSV or JSON file itself, not a ZIP or a folder.'
      : 'See “Moving from a launcher or emulator” for the file or folder to choose.'}`);
  }
  return out;
}
