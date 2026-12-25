// The play time emulators keep: PCSX2, DuckStation, Dolphin, PPSSPP, RPCS3 and OpenEmu. All but OpenEmu
// write it down by the number on the disc, never by name, so the name comes from another file of the same
// emulator: its cached game list, or the PARAM.SFO beside a save or an installed game. A game with no
// name in any of them is left out, and said so. Each keeps one total per game, not its sessions.
import { HttpError } from '../util.js';
import { isSqlite, readSqlite } from './sqlitefile.js';

const file = (f) => f.name.split(/[\\/]/).at(-1).toLowerCase();
const oneLine = (s) => String(s ?? '').replace(/[\0\s]+/g, ' ').trim();
const iso = (seconds) => (seconds > 0 && seconds < 1e11 ? new Date(seconds * 1000).toISOString() : undefined);
const LONGEST = 4096; // a name or path

/** One section of an ini file as [[key, value]]. */
function section(text, name) {
  const out = []; let on = false;
  for (const line of text.split(/\r?\n/)) {
    const head = /^\uFEFF?\s*\[(.+?)\]\s*$/.exec(line);
    if (head) { on = head[1].toLowerCase() === name; continue; }
    const at = line.indexOf('=');
    if (on && at > 0 && !/^\s*[;#]/.test(line)) out.push([line.slice(0, at).trim(), line.slice(at + 1).trim().replace(/^"(.*)"$/, '$1')]);
  }
  return out;
}

/** Text with its length in front (u32), as PCSX2, DuckStation and Dolphin write it: [text, where it ends], or null. */
function textAt(b, at, longest = LONGEST) {
  if (at < 0 || at + 4 > b.length) return null;
  const n = b.readUInt32LE(at);
  return n <= longest && at + 4 + n <= b.length ? [b.toString('utf8', at + 4, at + 4 + n), at + 4 + n] : null;
}

/** The game's name in a PARAM.SFO, with its number from the file or from its folder's name. */
export function paramSfo(b, folder = '') {
  if (b.length < 20 || b.readUInt32BE(0) !== 0x00505346) return null;
  const keys = b.readUInt32LE(8); const data = b.readUInt32LE(12); const count = Math.min(b.readUInt32LE(16), 256);
  const v = new Map();
  for (let i = 0, at = 20; i < count && at + 16 <= b.length; i++, at += 16) {
    const key = keys + b.readUInt16LE(at); const end = b.indexOf(0, key);
    const from = data + b.readUInt32LE(at + 12); const length = b.readUInt32LE(at + 4);
    if (end < 0 || from + length > b.length || length > LONGEST) continue;
    v.set(b.toString('latin1', key, end), b.toString('utf8', from, from + length).split('\0')[0]);
  }
  const title = oneLine(v.get('TITLE'));
  const id = [v.get('DISC_ID'), v.get('TITLE_ID'), v.get('SAVEDATA_DIRECTORY'), folder].map((s) => /^[A-Z]{4}\d{5}/.exec(s || '')?.[0]).find(Boolean);
  return title && id ? { id, title } : null;
}
function sfoNames(files) {
  const names = new Map();
  for (const f of files) {
    if (file(f) !== 'param.sfo' || !f.data) continue;
    const found = paramSfo(f.data, f.name.split(/[\\/]/).at(-2));
    if (found && !names.has(found.id)) names.set(found.id, found.title);
  }
  return names;
}

const DUCKSTATION = 0x45434c48; const PCSX2 = 0x45434c47;
/** PCSX2 and DuckStation: playtime.dat (serial, seconds, last played), and the names in cache/gamelist.cache. */
function playtimeDat(files) {
  const cache = files.find((f) => file(f) === 'gamelist.cache' && f.data?.length > 8 && [DUCKSTATION, PCSX2].includes(f.data.readUInt32LE(0)))?.data;
  const duck = cache?.readUInt32LE(0) === DUCKSTATION;
  const games = files.filter((f) => file(f) === 'playtime.dat').flatMap((f) => f.text.split('\n')).map((line) => /^(\S.*?)\s+(\d+)\s+(\d+)\s*$/.exec(line)).filter(Boolean).map((m) => {
    const id = m[1]; let title = ''; let platform = duck ? 'ps1' : 'ps2';
    // the list has, for each game, its path, its serial and its name; how the rest is laid out changes with versions
    const wanted = Buffer.concat([Buffer.alloc(4), Buffer.from(id)]); wanted.writeUInt32LE(wanted.length - 4, 0);
    for (let at = cache ? cache.indexOf(wanted, 8) : -1; at >= 0 && !title; at = cache.indexOf(wanted, at + 1)) {
      const name = textAt(cache, at + wanted.length);
      title = oneLine(name?.[0]);
      if (!duck && title) { // (two more forms of the name, then what kind of disc it is)
        const kind = textAt(cache, textAt(cache, name[1])?.[1] ?? -1);
        if (kind && cache[kind[1]] === 1) platform = 'ps1';
      }
    }
    return { id, title, platform, seconds: Number(m[2]), last: iso(Number(m[3])) };
  });
  return { app: duck ? 'DuckStation' : cache ? 'PCSX2' : 'PCSX2 or DuckStation', games, need: 'playtime.dat and gamelist.cache, from the cache folder' };
}

/** The games in Dolphin's list, by their number: [name, platform]. */
function dolphinNames(b) {
  const names = new Map();
  for (let i = 0; i + 40 < b.length; i++) {
    // each begins with 1, its path, and the file's name, which is the end of that path
    if (b[i] !== 1) continue;
    const whole = textAt(b, i + 1); if (!whole?.[0]) continue;
    const name = textAt(b, whole[1]); if (!name?.[0] || !whole[0].endsWith(name[0])) continue;
    let at = name[1] + 8 + 8 + 4 + 1 + 1; // sizes, their kind, two marks
    const lists = [];
    for (let k = 0; k < 5 && at + 4 <= b.length; k++) { // short and long names, two of makers, descriptions
      const count = b.readUInt32LE(at); at += 4;
      if (count > 32) { at = b.length; break; }
      const list = new Map();
      for (let n = 0; n < count && at + 8 <= b.length; n++) {
        const language = b.readUInt32LE(at); const t = textAt(b, at + 4);
        if (!t) { at = b.length; break; }
        list.set(language, oneLine(t[0])); at = t[1];
      }
      lists.push(list);
    }
    const internal = textAt(b, at); const id = internal && textAt(b, internal[1], 32); const tdb = id && textAt(b, id[1], 32); const maker = tdb && textAt(b, tdb[1] + 8, 32);
    if (!maker || maker[1] + 12 > b.length || !id[0]) continue;
    const kind = b.readUInt32LE(maker[1] + 8);
    const pick = (list) => list.get(1) || [...list.values()].find(Boolean); // (1 is English)
    const title = pick(lists[1]) || pick(lists[0]) || oneLine(internal[0]) || name[0].replace(/\.[^.]+$/, '');
    if (!names.has(id[0])) names.set(id[0], [title, kind === 0 ? 'gamecube' : 'wii']);
    i = maker[1];
  }
  return names;
}
function dolphin(files) {
  const cache = files.find((f) => file(f) === 'gamelist.cache' && f.data)?.data;
  const names = cache ? dolphinNames(cache) : new Map();
  const games = section(files.find((f) => file(f) === 'timeplayed.ini').text, 'timeplayed').map(([id, ms]) => ({ id, title: names.get(id)?.[0] || '', platform: names.get(id)?.[1] || 'wii', seconds: Number(ms) / 1000 }));
  return { app: 'Dolphin', games, need: 'Config/TimePlayed.ini and Cache/gamelist.cache' };
}

function ppsspp(files) {
  const names = sfoNames(files);
  const games = section(files.find((f) => file(f) === 'ppsspp.ini').text, 'playtime').map(([id, v]) => {
    const [seconds, last] = v.split(',').map(Number);
    return { id, title: names.get(id) || '', platform: 'psp', seconds, last: iso(last) };
  });
  return { app: 'PPSSPP', games, need: 'the whole PSP folder, with SYSTEM and SAVEDATA in it' };
}

function rpcs3(files) {
  const names = sfoNames(files);
  // a disc game has no PARAM.SFO among RPCS3's own files until it saves, but its folder is named after it
  for (const f of files) {
    if (file(f) !== 'games.yml') continue;
    for (const m of f.text.matchAll(/^"?([A-Z]{4}\d{5})"?:\s*"?(.+?)"?\s*$/gm)) {
      const last = oneLine(m[2].split(/[\\/]/).filter((p) => p && !/^(PS3_GAME|USRDIR|EBOOT\.BIN)$/i.test(p)).at(-1)).replace(/\.iso$/i, '').replace(/[-\s]*[[(]?[A-Z]{4}-?\d{5}[\])]?[-\s]*/, ' ').trim();
      if (last && !names.has(m[1])) names.set(m[1], last);
    }
  }
  const text = files.find((f) => file(f) === 'persistent_settings.dat').text;
  const last = new Map(section(text, 'lastplayed')); const own = new Map(section(text, 'titles'));
  const when = (v) => (/^\d{4}-\d\d-\d\d/.test(v || '') && !Number.isNaN(Date.parse(v)) ? v : undefined);
  const games = section(text, 'playtime').map(([id, ms]) => ({ id, title: oneLine(own.get(id)) || names.get(id) || '', platform: 'ps3', seconds: Number(ms) / 1000, last: when(last.get(id)) }));
  return { app: 'RPCS3', games, need: 'the whole RPCS3 folder, with GuiConfigs, games.yml and dev_hdd0 in it' };
}

const OPENEMU = { gba: 'gba', gb: 'gb', nes: 'nes', fds: 'nes', snes: 'snes', n64: 'n64', nds: 'nds', gc: 'gamecube', psx: 'ps1', psp: 'psp', sg: 'genesis', scd: 'Sega CD', '32x': 'Sega 32X', sms: 'sms', gg: 'Game Gear', saturn: 'saturn', dc: 'dreamcast', '2600': 'atari2600' };
function openEmu(files) {
  const main = files.find((f) => file(f) === 'library.storedata');
  const db = readSqlite(main.data, files.find((f) => file(f) === 'library.storedata-wal')?.data);
  const of = (table) => new Map([...db.rows(table)].map((r) => [r.z_pk, r]));
  const titles = of('zgame'); const systems = of('zsystem');
  const games = [...db.rows('zrom')].map((rom) => {
    const g = titles.get(rom.zgame); const system = systems.get(g?.zsystem);
    const key = String(system?.zsystemidentifier || '').split('.').at(-1).toLowerCase();
    return { id: String(rom.zfilename || rom.z_pk), title: oneLine(g?.zgametitle || g?.zname || String(rom.zfilename || '').replace(/\.[^.]+$/, '')), platform: OPENEMU[key] || oneLine(system?.zlastlocalizedname) || 'import',
      seconds: rom.zplaytime, last: rom.zlastplayed > 0 ? iso(rom.zlastplayed + 978307200) : undefined, plays: rom.zplaycount, favorite: rom.zfavorite === 1 }; // (Apple counts from 2001)
  });
  return { app: 'OpenEmu', games, need: '' };
}

/** Which emulators' play time is among these files: [[name, read]]. */
export function emulatorsIn(files) {
  const has = (name) => files.some((f) => file(f) === name);
  return [
    has('playtime.dat') && ['PCSX2 or DuckStation', () => playtimeDat(files)],
    has('timeplayed.ini') && ['Dolphin', () => dolphin(files)],
    files.some((f) => file(f) === 'ppsspp.ini') && ['PPSSPP', () => ppsspp(files)],
    has('persistent_settings.dat') && ['RPCS3', () => rpcs3(files)],
    files.some((f) => file(f) === 'library.storedata' && f.data && isSqlite(f.data)) && ['OpenEmu', () => openEmu(files)],
  ].filter(Boolean);
}

/** What an emulator said, as rows for an import. `clean(title)` makes a file's name a game's name. */
export function emulatorRows({ app, games, need }, clean) {
  const played = games.filter((g) => g.seconds > 0 && g.seconds < 1e10);
  const unnamed = played.filter((g) => !g.title);
  if (played.length && unnamed.length === played.length) throw new HttpError(400, `${app} keeps play time by the number on the disc, and no names were found with it. Choose ${need}.`);
  const list = unnamed.sort((a, b) => b.seconds - a.seconds).slice(0, 5).map((g) => `${g.id} (${(g.seconds / 3600).toFixed(1)} h)`).join(', ');
  return {
    app,
    rows: played.filter((g) => g.title).map((g) => ({ title: clean(g.title), platform: g.platform, playtime_minutes: Math.round(g.seconds / 60), last_played: g.last, play_count: g.plays || undefined, favorite: g.favorite || undefined })),
    left_out: games.length - played.length + unnamed.length,
    notes: unnamed.length ? [`${app} has no name for ${unnamed.length} ${unnamed.length === 1 ? 'game' : 'games'} with play time, so ${unnamed.length === 1 ? 'it is' : 'they are'} left out: ${list}${unnamed.length > 5 ? ' and more' : ''}.`] : [],
  };
}
