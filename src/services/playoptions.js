// What "Add a play" offers for a game, worked out once here so the web page and the iPhone (which
// runs this same server code) ask the same questions: which release it can be (the original of a
// remake, remaster or re-release that came out years before, or this one), the consoles each was on
// (IGDB's where it is set up, else the consoles that had games that year), the typical times to
// offer as hours, and whether to ask if you finished it.
import { playedOn, PLAYED_ON } from './playedon.js';
import { MORE_FROM, MORE_TO, isMore } from '../data/consoles.js';
import { consoleLaunch, copyConsoles } from './legends/consoles.js';
import { launchDay, shelfGame } from './release-catalog.js';
import { originalOf, originalBefore as originalFor, versionYear } from './originals.js';

// launch years and the last year with new games (kept equal to public/playtext.js: a test holds it)
export const LAUNCH = { atari2600: 1977, nes: 1985, sms: 1986, gb: 1989, genesis: 1989, snes: 1991, ps1: 1995, saturn: 1995, n64: 1996, gbc: 1998, dreamcast: 1999, ps2: 2000, gba: 2001, gamecube: 2001, xbox_og: 2001, nds: 2004, psp: 2005, x360: 2005, ps3: 2006, wii: 2006, '3ds': 2011, vita: 2012, wiiu: 2012, ps4: 2013, xone: 2013, switch: 2017, ps5: 2020, xsx: 2020, switch2: 2025, ...MORE_FROM };
export const END = { atari2600: 1992, nes: 1995, sms: 1996, gb: 2003, genesis: 1998, snes: 1999, ps1: 2006, saturn: 2000, n64: 2002, gbc: 2003, dreamcast: 2002, ps2: 2013, gba: 2008, gamecube: 2007, xbox_og: 2008, nds: 2014, psp: 2014, x360: 2016, ps3: 2017, wii: 2013, '3ds': 2020, vita: 2019, wiiu: 2017, ...MORE_TO };
const aliveIn = (y) => Object.keys(LAUNCH).filter((k) => LAUNCH[k] <= y && (!END[k] || END[k] >= y)).sort((a, b) => isMore(a) - isMore(b) || LAUNCH[b] - LAUNCH[a]);
const HANDHELD = new Set(['gb', 'gbc', 'gba', 'nds', '3ds', 'psp', 'vita', 'gamewatch', 'gamegear', 'lynx', 'virtualboy', 'ngp', 'wonderswan', 'gamecom', 'pokemonmini', 'ngage', 'gizmondo', 'supervision', 'playdate', 'evercade']);
// ... and of the less known ones, those people had when few others were out
const EARLY = new Set(['colecovision', 'intellivision', 'atari5200', 'atari7800', 'odyssey2', 'gamewatch']);
// IGDB's short platform names, as names Vestigo reads (its "XBOX" is the original Xbox)
const IGDB_ON = { PS1: 'ps1', PS: 'ps1', PSX: 'ps1', PS2: 'ps2', PS3: 'ps3', PS4: 'ps4', PS5: 'ps5', X360: 'x360', XONE: 'xone', XBOX: 'xbox_og', 'Series X|S': 'xsx',
  N64: 'n64', NGC: 'gamecube', GC: 'gamecube', Wii: 'wii', WiiU: 'wiiu', NES: 'nes', SNES: 'snes', 'Game Boy': 'gb', GB: 'gb', GBC: 'gbc', GBA: 'gba', NDS: 'nds', DS: 'nds', '3DS': '3ds',
  PSP: 'psp', Vita: 'vita', PC: 'pc', DOS: 'pc', Linux: 'pc', Mac: 'mac', DC: 'dreamcast', Saturn: 'saturn', SAT: 'saturn', Genesis: 'genesis', 'Genesis/MegaDrive': 'genesis', 'Genesis/Megadrive': 'genesis',
  Switch: 'switch', 'Switch 2': 'switch2', iOS: 'mobile', Android: 'mobile', Mobile: 'mobile', Atari2600: 'atari2600', SMS: 'sms' };
// (IGDB's year is the first anywhere: a Famicom game of 1983 is a NES game, though the NES reached America in 1985)
const firstYear = (k) => Math.min(LAUNCH[k] || 0, Number(consoleLaunch(k)?.slice(0, 4)) || Infinity);
const bare = (t) => String(t || '').toLowerCase().replace(/\s*\((?:19|20)\d{2}\)$/, '').replace(/[^a-z0-9]+/g, '');
export const yearless = (t) => String(t || '').replace(/\s*\((?:19|20)\d{2}\)$/, '');

/**
 * The consoles a release came out on, from IGDB's search answers (each port is an entry of its own:
 * the entries with this name from its year or the next; a console that came later, a re-release,
 * is left out), home consoles first, then PC, handhelds, a phone only when it is all there is.
 * [] when IGDB has nothing for it.
 */
export function consolesFromIgdb(hits, title, year) {
  const name = yearless(title);
  const near = (h) => !year || !h.year || (h.year >= year && h.year <= year + 1);
  let mine = (hits || []).filter((h) => bare(h.name) === bare(name) && near(h));
  if (!mine.length) mine = (hits || []).filter((h) => h.year && year && h.year === year && bare(h.name).startsWith(bare(name).slice(0, 12))).slice(0, 1);
  // the release itself first (its year), its ports of the next year after
  mine.sort((a, b) => (a.year || 0) - (b.year || 0));
  const seen = new Set(); const out = [];
  for (const p of mine.flatMap((h) => h.platforms || [])) {
    const c = IGDB_ON[p] ? playedOn(IGDB_ON[p]) : playedOn(p);
    if (seen.has(c.platform) || (year && firstYear(c.platform) > year + 1)) continue;
    seen.add(c.platform); out.push(c);
  }
  const rank = (c) => (c.platform === 'mobile' ? 4 : isMore(c.platform) ? (EARLY.has(c.platform) ? 0.5 : 2.5) : LAUNCH[c.platform] == null && !['pc', 'mac'].includes(c.platform) ? 3 : HANDHELD.has(c.platform) ? 2 : ['pc', 'mac'].includes(c.platform) ? 1 : 0);
  const got = out.map((c, i) => [c, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([c]) => c);
  return got.filter((c) => c.platform !== 'mobile' || got.length === 1).slice(0, 6);
}

/** The consoles that had games in a year: up to four home consoles (newest first), PC, one handheld. */
export function consolesOfYear(year) {
  if (!year) return [];
  const keys = aliveIn(year).filter((k) => !isMore(k) || EARLY.has(k));
  return [...keys.filter((k) => !HANDHELD.has(k)).slice(0, 4), 'pc', ...keys.filter((k) => HANDHELD.has(k)).slice(0, 1)].map((k) => playedOn(k));
}

const COMPUTER = new Set(['pc', 'steam', 'gog', 'ea', 'epic', 'ubisoft', 'battlenet', 'rockstar', 'humble', 'bethesda', 'riot', 'paradox', 'discord', 'oculus', 'gamevault', 'drop', 'guildwars2', 'linux']);
const PHONE = new Set(['mobile', 'ios', 'android']);
/** The systems your own copies of a game are on, newest first: what to offer when nothing says when it came out. */
export function consolesOfCopies(db, gameId) {
  const keys = new Set();
  for (const e of db.prepare('SELECT platform, meta FROM entries WHERE game_id = ? ORDER BY playtime_min DESC, id').all(gameId)) {
    const c = copyConsoles(e.platform, e.meta);
    for (const k of c.keys) keys.add(k);
    if (COMPUTER.has(c.place)) keys.add('pc'); else if (PHONE.has(c.place)) keys.add('mobile'); else if (c.place === 'mac') keys.add('mac');
  }
  return [...keys].sort((a, b) => (LAUNCH[b] || 0) - (LAUNCH[a] || 0)).slice(0, 6).map((k) => playedOn(k));
}

/** The titles IGDB is asked about for a game's play options: { original (when it has one that came out years before), self }. */
export function playLookupTitles(db, gameId, { now = Date.now() } = {}) {
  const o = originalFor(db, gameId, { now });
  return { original: o ? yearless(o.title) : null, self: yearless(db.prepare('SELECT title FROM games WHERE id = ?').get(gameId)?.title || '') };
}

/**
 * Everything "Add a play" asks about a game: { original: { title, year } | null, version: { title,
 * year, kind }, releases: [{ release: "original" | "this", title, year, consoles: [{ platform, label }] }]
 * (the original first), typical: { main,
 * extra, complete } minutes | null, has_release_date, ask_finished }. hits: IGDB's search answers
 * for playLookupTitles: { original, self } (null without IGDB).
 */
export function playOptions(db, gameId, { hits = null, now = Date.now() } = {}) {
  const g = db.prepare('SELECT id, title, status FROM games WHERE id = ?').get(gameId);
  if (!g) return null;
  const m = db.prepare('SELECT release_date, ttb_main, ttb_extra, ttb_complete FROM game_meta WHERE game_id = ?').get(gameId) || {};
  const o = originalFor(db, gameId, { now });
  const raw = originalOf(db, gameId, { now });
  const vy = versionYear(db, gameId, raw);
  const consoles = (h, title, year) => { const c = h ? consolesFromIgdb(h, title, year) : []; return c.length ? c : consolesOfYear(year); };
  const releases = [];
  if (o) releases.push({ release: 'original', title: yearless(o.title), year: o.year, consoles: consoles(hits?.original, o.title, o.year) });
  // (this version's own consoles: IGDB's for its year; without IGDB, the consoles of its year; with no year, your copies')
  const mine = hits?.self ? consolesFromIgdb(hits.self, g.title, vy) : [];
  releases.push({ release: 'this', title: g.title, year: vy, kind: raw?.version?.kind || null, consoles: mine.length ? mine : vy ? consolesOfYear(vy) : consolesOfCopies(db, gameId) });
  // A typed system can be outside the suggested consoles. Resolve each copy
  // separately and never use the remaster's metadata for the original.
  for (const rel of releases) {
    const meta = rel.release === 'this' ? m : o?.game_id && o.game_id !== gameId
      ? db.prepare('SELECT release_date FROM game_meta WHERE game_id = ?').get(o.game_id) : null;
    const stamp = new Date(meta?.release_date || NaN);
    if (stamp.getUTCFullYear() === rel.year) rel.release_on = stamp.toISOString().slice(0, 10);
    const dates = {};
    for (const platform of Object.keys(PLAYED_ON)) {
      const copy = shelfGame(platform, rel.title);
      const day = launchDay(platform, rel.title) || copy?.release_on;
      if (day) dates[platform] = day;
      else if (copy && copy.year !== rel.year) dates[platform] = copy.year + '-01-01';
    }
    if (Object.keys(dates).length) rel.release_days = dates;
  }
  const typical = m.ttb_main || m.ttb_extra || m.ttb_complete ? { main: m.ttb_main || null, extra: m.ttb_extra || null, complete: m.ttb_complete || null } : null;
  return { game_id: g.id, original: o ? { title: yearless(o.title), year: o.year, game_id: o.game_id && o.game_id !== gameId ? o.game_id : null } : null, releases, typical, has_release_date: !!m.release_date, ask_finished: !['beaten', 'completed'].includes(g.status) };
}
