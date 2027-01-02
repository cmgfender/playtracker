// GOG Galaxy's own database (galaxy-2.0.db): minutes and last play of each game, for GOG and for every
// store Galaxy was connected to. Read as a file you choose: GOG is never asked, because its user
// agreement allows no other program to collect from its services. The file also holds the games' own
// sign-in keys: only the tables named here are read, and it is not kept.
import { createHash } from 'node:crypto';
import { HttpError } from '../util.js';
import { platformKey } from './launchers.js';
import { normalizeTitle } from './titles.js';

/** Galaxy's database among these open ones, or none. */
export const isGalaxy = (db) => db.has('gametimes', 'releasekey', 'minutesingame') && db.has('gamepieces', 'releasekey', 'gamepiecetypeid', 'value') && db.has('gamepiecetypes', 'id', 'type');

// A release is named "<store>_<its number there>". Those whose name is not already one Vestigo reads
const STORES = { uplay: 'ubisoft', origin: 'ea', eaapp: 'ea', xboxone: 'xbox', winstore: 'xbox', twitch: 'amazon', generic: 'pc', nswitch: 'switch', nwii: 'wii', nwiiu: 'wiiu', ncube: 'gamecube',
  ngameboy: 'gb', psx: 'ps1', psvita: 'vita', xboxog: 'xbox_og', jaguar: 'Atari Jaguar', atari: 'atari2600', dc: 'dreamcast', segag: 'genesis', sega32: 'Sega 32X', segacd: 'Sega CD', '3do': '3DO',
  pce: 'PC Engine', neo: 'Neo Geo', vision: 'ColecoVision', stadia: 'Google Stadia', zx: 'zxspectrum' };
const KNOWN = new Set(['gog', 'steam', 'epic', 'battlenet', 'amazon', 'itch', 'rockstar', 'humble', 'bethesda', 'riot', 'paradox', 'discord', 'oculus', 'psn', '3ds', 'n64', 'nds', 'nes', 'snes', 'ps2', 'psp', 'saturn', 'sms', 'c64', 'amiga']);
const storeOf = (key) => {
  const id = key.slice(0, key.indexOf('_')).toLowerCase();
  // (the rest are single games' and small shops' own launchers, all on a PC)
  return Object.hasOwn(STORES, id) ? STORES[id] : KNOWN.has(id) ? platformKey(id) : 'pc';
};
/** "2017-07-01 03:32:16", which Galaxy writes in UTC. (A day before any store kept such dates is a blank one.) */
const moment = (v) => {
  const t = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/.test(String(v)) ? `${v.slice(0, 10)}T${v.slice(11, 19)}Z` : '';
  return Date.parse(t) > Date.UTC(1995, 0, 1) ? t : undefined;
};
const markOf = (id) => createHash('sha256').update(`galaxy ${id}`).digest('hex').slice(0, 24);

/** `before`: whose games were read last time, as `person` said then. */
export function galaxy(db, before, { gogOnly = false, profile } = {}) {
  const kinds = new Map(); // piece type -> what it says
  for (const t of db.rows('gamepiecetypes')) if (['title', 'originalTitle', 'myRating'].includes(t.type)) kinds.set(t.id, t.type);
  const people = new Map(); // each GOG user of this computer -> release -> { minutes, last }
  const release = (user, key) => {
    const id = String(user ?? '');
    if (!people.has(id)) people.set(id, new Map());
    const games = people.get(id);
    if (!games.has(key)) games.set(key, { minutes: 0 });
    return games.get(key);
  };
  const isKey = (key) => typeof key === 'string' && key.indexOf('_') > 0 && (!gogOnly || /^gog_/i.test(key));
  for (const t of db.rows('gametimes')) if (isKey(t.releasekey) && Number(t.minutesingame) > 0) release(t.userid, t.releasekey).minutes = Number(t.minutesingame);
  for (const t of db.rows('lastplayeddates')) if (isKey(t.gamereleasekey) && moment(t.lastplayeddate)) release(t.userid, t.gamereleasekey).last = moment(t.lastplayeddate);
  // one person's: with several users here, the one read before, else the one who played most
  const all = [...people].map(([id, games]) => ({ id, games, minutes: [...games.values()].reduce((a, g) => a + g.minutes, 0) })).sort((a, b) => b.minutes - a.minutes || b.games.size - a.games.size);
  // The full-library importer previously read rounded IDs. The GOG picker can ask instead of guessing.
  const exact = before && all.find(x => markOf(x.id) === before);
  const legacy = !gogOnly && before && !exact ? all.filter(x => /^\d+$/.test(x.id) && markOf(Number(x.id)) === before) : [];
  const again = exact || (legacy.length === 1 ? legacy[0] : null);
  const chosen = profile != null ? all.find(x => markOf(x.id) === profile) : null;
  if (profile != null && !chosen) throw new HttpError(400, 'Choose a person from this Galaxy file.');
  if (gogOnly && !chosen && all.length && (all.length > 1 || (before && !again))) {
    return { profiles: all.map(x => ({ key: markOf(x.id), games: x.games.size, minutes: x.minutes, previous: x === again })) };
  }
  const me = chosen || again || all[0];
  if (!me) return { rows: [], left_out: 0 };
  const said = new Map(); // release -> { title, originalTitle, myRating }
  for (const p of db.rows('gamepieces')) {
    const kind = kinds.get(p.gamepiecetypeid);
    if (!kind || !me.games.has(p.releasekey) || (p.userid != null && me.id && String(p.userid) !== me.id)) continue;
    let v; try { v = JSON.parse(p.value)?.[kind === 'originalTitle' ? 'title' : kind]; } catch { continue; }
    if (typeof v !== (kind === 'myRating' ? 'number' : 'string')) continue;
    if (!said.has(p.releasekey)) said.set(p.releasekey, {});
    said.get(p.releasekey)[kind] = v;
  }
  const hidden = new Set();
  for (const p of db.rows('userreleaseproperties')) if (p.ishidden && String(p.userid ?? '') === me.id) hidden.add(p.releasekey);
  const extras = new Set();
  for (const p of db.rows('releaseproperties')) if (p.isdlc) extras.add(p.releasekey);
  const rows = []; let unnamed = 0;
  for (const [key, g] of me.games) {
    const about = said.get(key) || {};
    const title = (about.title || about.originalTitle || '').trim();
    // (a whole game can be marked as an extra: one with time and a name of its own counts)
    if (extras.has(key) && (!g.minutes || !title || /^dlc_/i.test(title))) continue;
    if (!title) { unnamed++; continue; }
    // Xbox play can be listed under the console's and the Windows store's number: once
    const platform = storeOf(key);
    const twin = platform === 'xbox' ? rows.find((r) => r.platform === 'xbox' && normalizeTitle(r.title) === normalizeTitle(title)) : null;
    if (twin) { twin.playtime_minutes = Math.max(twin.playtime_minutes, Math.round(g.minutes)); if (g.last > (twin.last_played ?? '')) twin.last_played = g.last; continue; }
    rows.push({ release: key, title, platform, playtime_minutes: Math.round(g.minutes), last_played: g.last, hidden: hidden.has(key) || undefined, rating: about.myRating > 0 && about.myRating <= 5 ? about.myRating * 2 : undefined });
  }
  return { rows, left_out: unnamed, person: markOf(me.id), notes: [
    ...(unnamed ? [`${unnamed} played ${unnamed === 1 ? 'game has' : 'games have'} no name in Galaxy, so ${unnamed === 1 ? 'it was' : 'they were'} left out.`] : []),
    ...(chosen ? ['Only the Galaxy profile you chose is included.'] : all.filter((x) => x.minutes > 0).length > 1 ? ['More than one person uses GOG Galaxy on this computer. Only ' + (again ? 'the one you imported before' : 'the one who played most') + ' is included.'] : []),
    ...(before && me !== again ? ['These are another person’s games than the ones you imported from GOG Galaxy before.'] : []),
  ] };
}
