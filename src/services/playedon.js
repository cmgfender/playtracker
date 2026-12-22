// Where you played a game, as you typed it ("PS2", "Nintendo 64", "x360"): a platform key and its name.
// No imports: db.js's migrations use it too.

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
  vcs: 'atari2600', segacd: 'genesis', psvr: 'ps4', psvr2: 'ps5',
  elsewhere: 'other', unknown: 'other', emulator: 'other',
  // as IGDB names them
  pcmicrosoftwindows: 'pc', nintendoentertainmentsystem: 'nes', supernintendoentertainmentsystem: 'snes', segamegadrivegenesis: 'genesis',
  nintendogamecube: 'gamecube', segamastersystem: 'sms', nintendoswitch2: 'switch2', ns2: 'switch2', n3ds: '3ds',
};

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
  const key = Object.hasOwn(PLAYED_ON,raw.toLowerCase()) ? raw.toLowerCase() : Object.hasOwn(PLAYED_ON,k) ? k : LABELS.get(k) || (Object.hasOwn(ALIAS,k) ? ALIAS[k] : null);
  if (key) return { platform: key, label: PLAYED_ON[key] };
  // a name Vestigo does not know: kept as you wrote it (never "manual": that is the copy sessions you log go to)
  const slug = k.slice(0, 24) || 'other';
  if (slug === 'manual') return { platform: 'other', label: PLAYED_ON.other };
  return { platform: slug, label: raw.slice(0, 60) };
}

// when an account began tracking a copy: the copy's first sync, or the account's own start if that
// came first (a game new to an account watched for a year was not played before that year)
