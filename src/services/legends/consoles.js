// The console a copy's play happened on, as far as Vestigo can tell, and its generation: a console
// generation is what you played on its consoles, not what came out in its years.
//
//   a typed console (a playthrough on "N64", "PS2")    that console
//   Xbox (an account, or "Xbox" typed)                  the devices Xbox lists for the title (Xbox 360,
//                                                       Xbox One, Xbox Series): the newest of them out on the day
//   PlayStation (an account)                            the title's format (a PS4 game, a PS5 game)
//   Nintendo (an account)                               the console Nintendo names (Switch, Switch 2)
//   Steam, PC, Mac, a phone                             no console: no generation
//   play logged by hand, imported, "somewhere else"     the console of the game's other copies when
//                                                       they agree; else the consoles IGDB lists for
//                                                       the game, unless it came out on PC too (then
//                                                       there is no telling: no generation)
// No database here: legends/members.js reads the rows and asks.

import { MORE_OUT, MORE_TO, isMore } from '../../data/consoles.js';
import { GENS } from './catalog.js';
import { playedOn } from '../playedon.js';
import { MANY_CONSOLES } from '../platforms.js';

/** A console's generation (index into GENS), by the key playedon.js gives it. */
const KEY_GEN = new Map();
for (const g of GENS) for (const k of g.keys || []) KEY_GEN.set(k, g.index);
export const keyGeneration = (key) => (key == null ? null : KEY_GEN.get(key) ?? null);
export const isConsole = (key) => KEY_GEN.has(key);

/** Where play is on no console: a computer, a phone (the place is the copy's own platform). */
const NO_CONSOLE = new Set(['steam', 'pc', 'mac', 'gog', 'gamevault', 'ea', 'epic', 'ubisoft', 'battlenet', 'rockstar', 'humble', 'bethesda', 'riot', 'paradox', 'discord', 'oculus', 'mobile', 'ios', 'android', 'linux', 'arcade', 'vr', 'lichess', 'guildwars2', 'chesscom', 'activitywatch', 'pcgames', 'drop', 'tetrio', 'rescuetime', 'homeassistant', 'onlinego', 'lishogi', 'tachi', 'itch']);
/** Where the copy says nothing of the console: the game's other copies and IGDB decide. */
const NO_PLACE = new Set(['manual', 'import', 'custom', 'questarr', 'gamescrobbler', 'other', 'unknown', 'csv', 'json', 'gametrack', 'yamtrack', '']);

const XBOX_DEVICE = (d) => {
  const s = String(d).toLowerCase().replace(/[^a-z0-9]/g, '');
  return s === 'xbox360' ? 'x360' : s === 'xboxone' ? 'xone' : s.startsWith('xboxseries') || s === 'scarlett' ? 'xsx' : null;
};

/** The day a console came out (its first launch anywhere). */
const LAUNCH = {
  atari2600: '1977-09-11', nes: '1983-07-15', sms: '1985-10-20', genesis: '1988-10-29', gb: '1989-04-21', snes: '1990-11-21',
  ps1: '1994-12-03', saturn: '1994-11-22', n64: '1996-06-23', gbc: '1998-10-21', dreamcast: '1998-11-27', ps2: '2000-03-04', gba: '2001-03-21',
  gamecube: '2001-09-14', xbox_og: '2001-11-15', nds: '2004-11-21', psp: '2004-12-12',
  x360: '2005-11-22', ps3: '2006-11-11', wii: '2006-11-19', '3ds': '2011-02-26', vita: '2011-12-17', wiiu: '2012-11-18', ps4: '2013-11-15', xone: '2013-11-22', switch: '2017-03-03',
  xsx: '2020-11-10', ps5: '2020-11-12', switch2: '2025-06-05',
  ...MORE_OUT,
};
const launchOf = (k) => LAUNCH[k] || GENS[KEY_GEN.get(k)].fromDay;
/** The console you would move on to from each one, in its own line (the Switch follows both the Wii U and the 3DS). */
const NEXT = {
  nes: 'snes', snes: 'n64', n64: 'gamecube', gamecube: 'wii', wii: 'wiiu', wiiu: 'switch', switch: 'switch2',
  gb: 'gbc', gbc: 'gba', gba: 'nds', nds: '3ds', '3ds': 'switch',
  sms: 'genesis', genesis: 'saturn', saturn: 'dreamcast',
  ps1: 'ps2', ps2: 'ps3', ps3: 'ps4', ps4: 'ps5', psp: 'vita',
  xbox_og: 'x360', x360: 'xone', xone: 'xsx',
  sg1000: 'sms', segacd: 'saturn', sega32x: 'saturn', atari5200: 'atari7800', gamewatch: 'gb',
};
/** The end of a line: the day the console was retired, with nothing of its own to move on to. */
const RETIRED = { ...Object.fromEntries(Object.entries(MORE_TO).map(([k, y]) => [k, `${y + 1}-01-01`])), atari2600: '1992-01-01', dreamcast: '2001-03-31', vita: '2019-03-01' };

/** The day a console came out. */
export const consoleLaunch = (k) => (KEY_GEN.has(k) ? launchOf(k) : null);
/** When a console's time ended: its successor's launch (or the day it was retired); null for one still current. */
export const consoleSuccessorDay = (k) => (NEXT[k] ? launchOf(NEXT[k]) : RETIRED[k] || null);
/** The consoles that came after one in its own line (the PS5 after the PS4, the 3DS and Switch after the DS). */
export function consoleLine(k) {
  const out = []; const seen = new Set([k]);
  for (let x = NEXT[k]; x && !seen.has(x); x = NEXT[x]) { seen.add(x); out.push(x); }
  return out;
}
/** Every console Vestigo knows, by key. */
export const CONSOLE_KEYS = [...KEY_GEN.keys()];

/** The newest of `keys` (consoles) already out on `day`; the oldest when none was yet. Null for none. */
export function pickByDay(keys, day) {
  const list = [...new Set(keys.filter((k) => KEY_GEN.has(k)))].sort((a, b) => KEY_GEN.get(a) - KEY_GEN.get(b) || (launchOf(a) < launchOf(b) ? -1 : 1));
  if (!list.length) return null;
  if (!day) return list.at(-1);
  const out = list.filter((k) => launchOf(k) <= day);
  return out.length ? out.at(-1) : list[0];
}

const metaOf = (m) => { if (m && typeof m === 'object') return m; try { return JSON.parse(m || '{}') || {}; } catch { return {}; } };

/**
 * The consoles a copy can stand for, before its days are known: { keys, inherit, place }.
 * `inherit`: the copy says nothing of its console (logged by hand, imported) - see playConsole.
 * `place`: where it was played when that is no console (steam, pc, mobile), else null.
 */
export function copyConsoles(platform, meta) {
  const p = String(platform || '').toLowerCase();
  const m = metaOf(meta);
  const none = { keys: [], inherit: false, place: null };
  if (KEY_GEN.has(p)) return { ...none, keys: [p] };
  if (p === 'xbox') {
    const devices = Array.isArray(m.devices) ? m.devices : [];
    const from = [...devices, m.platform].filter(Boolean).map(XBOX_DEVICE).filter(Boolean);
    // a title Xbox lists for PC only (a Game Pass PC game): no console
    if (!from.length && devices.length) return { ...none, place: 'pc' };
    return { ...none, keys: from.length ? from : ['xbox_og', 'x360', 'xone', 'xsx'] };
  }
  if (p === 'psn') {
    const c = String(m.category || '');
    if (/^ps5/.test(c)) return { ...none, keys: ['ps5'] };
    if (/^ps4/.test(c)) return { ...none, keys: ['ps4'] };
    if (/^ps3/.test(c)) return { ...none, keys: ['ps3'] };
    if (/^psvita/.test(c)) return { ...none, keys: ['vita'] };
    if (/pspc|pc_game/.test(c)) return { ...none, place: 'pc' };
    return { ...none, keys: ['ps4', 'ps5'] };
  }
  if (p === 'nintendo') {
    const devs = String(m.device || '').split('+').filter(Boolean);
    return { ...none, keys: devs.length ? devs.map((d) => (/bee|switch ?2|^s2$/i.test(d) ? 'switch2' : 'switch')) : ['switch'] };
  }
  if (MANY_CONSOLES.has(p)) {
    // an emulator plays one console's game; the service names which
    const { platform: key } = playedOn(m.device);
    if (KEY_GEN.has(key)) return { ...none, keys: [key] };
    return { ...none, place: NO_CONSOLE.has(key) ? key : p };
  }
  if (NO_CONSOLE.has(p)) return { ...none, place: p };
  if (NO_PLACE.has(p) || p.startsWith('import')) return { ...none, inherit: true };
  // a console Vestigo does not know, typed by name: a place of its own, no generation
  return { ...none, place: p };
}

/** A platform as IGDB names it, as a console key (IGDB's "Xbox" is the first one); null for none. */
function igdbConsole(name) {
  const n = String(name).toLowerCase();
  if (n === 'xbox') return 'xbox_og';
  const k = n.replace(/[^a-z0-9]+/g, '');
  const key = KEY_GEN.has(k) ? k : null;
  if (key) return key;
  const { platform } = playedOn(name);
  return KEY_GEN.has(platform) ? platform : null;
}

/**
 * What a game itself says of where it could have been played: { keys (consoles, from IGDB's platforms),
 * pc (it came out on a computer too), copies (the consoles its own copies stand for) }.
 */
export function gameConsoles(igdbPlatforms, copies = []) {
  const keys = new Set(); let pc = false;
  for (const name of igdbPlatforms || []) {
    if (/\b(?:pc|windows|mac|linux|dos|ios|android|steamos)\b/i.test(String(name))) { pc = true; continue; }
    const k = igdbConsole(name);
    if (k) keys.add(k);
  }
  // (Sonic came out on the Genesis and the Game Gear: with nothing said, it was the better-known one)
  const known = [...keys].filter((k) => !isMore(k));
  return { keys: known.length ? known : [...keys], pc, copies: [...new Set(copies.filter(Boolean))] };
}

/**
 * The console (a key) one day's play on a copy was on, or null when it was on none or there is no telling.
 * `copy`: copyConsoles' answer; `game`: gameConsoles' answer for its game; `day`: YYYY-MM-DD (null: undated).
 */
export function playConsole(copy, game, day) {
  if (copy.keys.length) return pickByDay(copy.keys, day);
  if (!copy.inherit) return null;
  // the game's own console copies (the day settles which, when there are several)
  if (game.copies.length) return pickByDay(game.copies, day);
  if (game.pc || !game.keys.length) return null;
  return pickByDay(game.keys, day);
}

/** Where one day's play on a copy happened: a console's key, else the copy's own place (steam, pc), else null. */
export const playPlace = (copy, game, day) => playConsole(copy, game, day) ?? copy.place;

/** The generation (index into GENS, or null) one day's play on a copy belongs to. */
export const playGeneration = (copy, game, day) => keyGeneration(playConsole(copy, game, day));
