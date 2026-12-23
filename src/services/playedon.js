// Where you played a game, as you typed it ("PS2", "Nintendo 64", "x360"): a platform key and its name.
// Imports nothing but a table: db.js's migrations use it too.
import { MORE_LABELS, MORE_ALIASES } from '../data/consoles.js';

// where you played it: key -> name (the key is the copy's platform)
export const PLAYED_ON = {
  // (a platform can be typed as anything, "constructor" too: only the names below are in the table)
  __proto__: null,
  pc: 'PC', mac: 'Mac', steam: 'Steam', mobile: 'Phone or tablet', arcade: 'Arcade',
  atari2600: 'Atari 2600', nes: 'NES', snes: 'SNES', n64: 'Nintendo 64', gamecube: 'GameCube', wii: 'Wii', wiiu: 'Wii U', switch: 'Switch', switch2: 'Switch 2',
  gb: 'Game Boy', gbc: 'Game Boy Color', gba: 'Game Boy Advance', nds: 'Nintendo DS', '3ds': 'Nintendo 3DS',
  sms: 'Master System', genesis: 'Genesis / Mega Drive', saturn: 'Saturn', dreamcast: 'Dreamcast',
  ps1: 'PlayStation', ps2: 'PlayStation 2', ps3: 'PlayStation 3', ps4: 'PlayStation 4', ps5: 'PlayStation 5', psp: 'PSP', vita: 'PS Vita',
  xbox_og: 'Xbox (original)', x360: 'Xbox 360', xone: 'Xbox One', xsx: 'Xbox Series X|S', xbox: 'Xbox',
  ...MORE_LABELS,
  other: 'Somewhere else',
};
// Everything the picker prints must work again when typed, pasted or
// passed back by the client. Keep separate labels for network and system.
const compact = name => name.toLowerCase().replace(/[^a-z0-9]+/g,'');
const LABELS = new Map(Object.entries(PLAYED_ON).map(([k,v])=>[compact(v),k]));
const ALIAS = {
  playstationps1: 'ps1',
  windows: 'pc', computer: 'pc', iphone: 'mobile', ipad: 'mobile', ios: 'mobile', android: 'mobile', phone: 'mobile',
  atari: 'atari2600', famicom: 'nes', nintendo: 'nes', supernintendo: 'snes', superfamicom: 'snes', nintendo64: 'n64', ngc: 'gamecube', gc: 'gamecube',
  gameboy: 'gb', gameboycolor: 'gbc', gameboyadvance: 'gba', ds: 'nds', nintendods: 'nds', nintendo3ds: '3ds', nintendoswitch: 'switch', ns: 'switch',
  mastersystem: 'sms', segagenesis: 'genesis', megadrive: 'genesis', segasaturn: 'saturn', segadreamcast: 'dreamcast',
  playstation: 'ps1', psx: 'ps1', psone: 'ps1', playstation1: 'ps1', playstation2: 'ps2', playstation3: 'ps3', playstation4: 'ps4', playstation5: 'ps5',
  psvita: 'vita', playstationvita: 'vita', playstationportable: 'psp',
  originalxbox: 'xbox_og', xboxog: 'xbox_og', xboxoriginal: 'xbox_og', xbox360: 'x360', xboxone: 'xone', xb1: 'xone', xboxseries: 'xsx', xboxseriesx: 'xsx', xboxseriesxs: 'xsx', xboxseriess: 'xsx',
  // nicknames and short forms people type
  gcn: 'gamecube', supernes: 'snes', sfc: 'snes', 64: 'n64', 360: 'x360', xbo: 'xone', xboxonex: 'xone', xboxones: 'xone',
  seriesx: 'xsx', seriess: 'xsx', seriesxs: 'xsx', xsx: 'xsx', xss: 'xsx', ogxbox: 'xbox_og', gamepass: 'xbox', steamdeck: 'steam',
  vcs: 'atari2600', atarivcs: 'atari2600', atarivideocomputersystem: 'atari2600', 2600: 'atari2600', psvr: 'ps4', psvr2: 'ps5',
  elsewhere: 'other', unknown: 'other', emulator: 'other',
  // as IGDB names them
  pcmicrosoftwindows: 'pc', nintendoentertainmentsystem: 'nes', supernintendoentertainmentsystem: 'snes', segamegadrivegenesis: 'genesis',
  nintendogamecube: 'gamecube', segamastersystem: 'sms', nintendoswitch2: 'switch2', ns2: 'switch2', n3ds: '3ds',
  // ... and as emulators, launchers and other trackers do
  familycomputer: 'nes', familycomputerdisksystem: 'nes', famicomdisksystem: 'nes', fds: 'nes', nesfamicom: 'nes', famicomnes: 'nes', nesclassic: 'nes', nesclassicedition: 'nes',
  snesclassic: 'snes', snesclassicedition: 'snes', supernesclassic: 'snes', supernesclassicedition: 'snes', superfamicomsnes: 'snes', satellaview: 'snes', supernintendoentertainment: 'snes',
  md: 'genesis', smd: 'genesis', gen: 'genesis', megadrivegenesis: 'genesis', genesismini: 'genesis', megadrivemini: 'genesis', nomad: 'genesis',
  mastersystemmarkiii: 'sms', markiii: 'sms', segamarkiii: 'sms', nintendo64dd: 'n64', '64dd': 'n64', dmg: 'gb', supergameboy: 'gb', gameboypocket: 'gb', gameboyadvancesp: 'gba', gameboymicro: 'gba',
  dsi: 'nds', nintendodsi: 'nds', dslite: 'nds', newnintendo3ds: '3ds', '2ds': '3ds', nintendo2ds: '3ds', new3ds: '3ds', dc: 'dreamcast', sat: 'saturn', switchlite: 'switch', switcholed: 'switch',
  xboxclassic: 'xbox_og', microsoftxbox: 'xbox_og', firstxbox: 'xbox_og', ps5pro: 'ps5', ps4pro: 'ps4', pstv: 'vita', pspgo: 'psp', playstationtv: 'vita', playstationvr: 'ps4', playstationvr2: 'ps5',
  snesna: 'snes', sufami: 'snes', sufamiturbo: 'snes', n64dd: 'n64', gameboyplayer: 'gba',
  mame: 'arcade', fbneo: 'arcade', finalburnneo: 'arcade', fbneoarcadegames: 'arcade', fbalpha: 'arcade', arcademachine: 'arcade', cps1: 'arcade', cps2: 'arcade', cps3: 'arcade',
  ...MORE_ALIASES,
};
const MAKERS = /^(?:nintendo|sega|atari|sony|microsoft|nec|snk|bandai|commodore|sinclair|mattel|philips|panasonic)\s*[-:]?\s+/i;
/** One console named by a key, its label or another name of it; null for none. */
function nameOf(raw) {
  const k = compact(raw);
  if (!k) return null;
  return Object.hasOwn(PLAYED_ON, raw.toLowerCase()) ? raw.toLowerCase() : Object.hasOwn(PLAYED_ON, k) ? k : LABELS.get(k) || (Object.hasOwn(ALIAS, k) ? ALIAS[k] : null);
}
/**
 * The console a name stands for, or null. A name can carry its maker ("Sega Game Gear", "Nintendo - Game
 * Boy"), a second name after a slash, a dash or in brackets ("NES/Famicom", "Super Nintendo (SNES)") or a region
 * ("Mega Drive (Europe)"): its parts are read when the whole is not known, and count only when they agree
 * ("PS4/PS5" is no one console).
 */
export function consoleKey(text) {
  const raw = String(text ?? '').trim().slice(0, 120);
  const whole = nameOf(raw) || nameOf(raw.replace(MAKERS, ''));
  if (whole) return whole;
  if (!/[/()[\]|,]|\s-\s/.test(raw)) return null;
  const parts = raw.split(/[/()[\]|,]+|\s-\s/).map((x) => x.trim()).filter(Boolean);
  const keys = new Set(parts.map((x) => nameOf(x) || nameOf(x.replace(MAKERS, ''))).filter((k) => k && k !== 'other'));
  return keys.size === 1 ? [...keys][0] : null;
}

/** Every name a playthrough's platform knows: [{ platform, label, aliases }] (the phrase reader matches what you typed against them). */
export function playedOnList() {
  const aliases = {};
  for (const [a, k] of Object.entries(ALIAS)) (aliases[k] ||= []).push(a);
  return Object.entries(PLAYED_ON).map(([platform, label]) => ({ platform, label, aliases: aliases[platform] || [] }));
}
/** A platform you typed ("PS2", "Nintendo 64", "x360") as a copy's platform key, and its name. */
export function playedOn(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return { platform: 'other', label: PLAYED_ON.other };
  const k = compact(raw);
  const key = consoleKey(raw);
  if (key) return { platform: key, label: PLAYED_ON[key] };
  // a name Vestigo does not know: kept as you wrote it (never "manual": that is the copy sessions you log go to)
  const slug = k.slice(0, 24) || 'other';
  if (slug === 'manual') return { platform: 'other', label: PLAYED_ON.other };
  return { platform: slug, label: raw.slice(0, 60) };
}

// when an account began tracking a copy: the copy's first sync, or the account's own start if that
// came first (a game new to an account watched for a year was not played before that year)
