// World of Warcraft: Blizzard does not share how long you played, but add-ons keep what /played says for
// each character. Read from the files they save: Broker Played Time, SavedInstances and DataStore
// (Altoholic's). Your characters are added up as one game.
import { readLua, MOST_TABLES, MOST_VALUES } from './luatable.js';

const OLDEST = Date.UTC(2004, 10, 23) / 1000; // the day the game came out
const isTable = (v) => v instanceof Map;
const entries = (v) => (isTable(v) ? [...v] : []);
const get = (v, k) => (isTable(v) ? v.get(k) : undefined);
const played = (c, name, realm, time, seen) => ({ name: String(name ?? ''), realm, seconds: get(c, time), seen: get(c, seen) });

// each add-on's file, and the characters in it. DataStore's newer file does not say the realm: a character
// there has a number (n), and the realm is in the file beside it (REALMS).
const ADDONS = {
  // BrokerPlayedTimeDB = { [realm] = { [faction] = { [name] = { timePlayed, timeUpdated } } } } beside settings;
  // one who changed faction is listed under both
  'broker_playedtime.lua': (all) => entries(all.get('BrokerPlayedTimeDB')).flatMap(([realm, factions]) => entries(factions).flatMap(([, people]) => entries(people)
    .map(([name, c]) => played(c, name, realm, 'timePlayed', 'timeUpdated')))),
  // SavedInstancesDB = { Toons = { ["Name - Realm"] = { PlayedTotal, LastSeen } } }
  'savedinstances.lua': (all) => entries(get(all.get('SavedInstancesDB'), 'Toons')).map(([who, c]) => {
    const [name, ...realm] = who.split(' - ');
    return played(c, name, realm.join(' - '), 'PlayedTotal', 'LastSeen');
  }),
  'datastore_characters.lua': (all) => [
    // DataStore_Characters_Info = { { name, played, lastUpdate } }
    ...entries(all.get('DataStore_Characters_Info')).map(([n, c]) => ({ ...played(c, get(c, 'name'), null, 'played', 'lastUpdate'), n })),
    // until May 2024: DataStore_CharactersDB = { global = { Characters = { ["Account.Realm.Name"] = { played, lastUpdate } } } }
    ...entries(get(get(all.get('DataStore_CharactersDB'), 'global'), 'Characters')).map(([who, c]) => {
      const [, ...rest] = who.split('.');
      return played(c, rest.pop(), rest.join('.'), 'played', 'lastUpdate');
    }),
  ],
};
const REALMS = 'datastore.lua';
/** DataStore_CharacterIDs = { List = { "Account.Realm.Name" }, Set = { ["Account.Realm.Name"] = n } } as number -> realm. */
const realmsIn = (all) => {
  const ids = all.get('DataStore_CharacterIDs');
  return new Map([...entries(get(ids, 'Set')).map(([who, n]) => [String(n), who]), ...entries(get(ids, 'List'))]
    .filter(([, who]) => typeof who === 'string' && who.split('.').length > 2).map(([n, who]) => [n, who.split('.').slice(1, -1).join('.')]));
};
const fileOf = (name) => String(name).replace(/\\/g, '/').split('/').filter(Boolean);
const addonOf = (name) => ADDONS[fileOf(name).at(-1)?.toLowerCase()];
/** The files of these that are an add-on's saved play time, not its own code of the same name (Interface/AddOns/<add-on>/). */
export const wowFiles = (files) => {
  const saved = files.filter((f) => { const [dir, folder, name = folder ?? dir] = fileOf(f.name).slice(-3).map((x) => x.toLowerCase()); return (Object.hasOwn(ADDONS, name) || name === REALMS) && (dir !== 'addons' || folder === 'savedvariables'); });
  return saved.some((f) => addonOf(f.name)) ? saved : [];
};

/** Which game a file is of, by the folder the game is installed in: World of Warcraft/_classic_era_/WTF/…, or null when the folder chosen was inside it. */
function editionOf(path) {
  for (const x of path.slice(0, -1).reverse()) {
    const name = /^_(\w+)_$/.exec(x.toLowerCase())?.[1];
    if (!name) continue;
    if (/ptr|beta|alpha/.test(name)) return 'test';
    if (/^classic|^anniversary$/.test(name)) return 'classic';
    if (name === 'retail') return 'retail';
  }
  return null;
}

export function wowAddons(files, now = Date.now()) {
  const games = new Map(); // edition -> { known: realm and name -> { name, seconds, last }, numbered: number and name -> the same }
  const wrong = new Map(); let copies = 0; let unsaid = false;
  const room = { tables: MOST_TABLES, values: MOST_VALUES };
  const folderOf = (f) => fileOf(f.name).slice(0, -1).join('/');
  const realms = new Map(files.filter((f) => !addonOf(f.name)).map((f) => [folderOf(f), realmsIn(readLua(f.text, 'DataStore.lua', room))]));
  for (const f of files.filter((x) => addonOf(x.name))) {
    const path = fileOf(f.name);
    const said = editionOf(path);
    if (said === 'test') { copies++; continue; }
    unsaid ||= !said;
    const edition = said || 'retail';
    const game = games.get(edition) || { known: new Map(), numbered: new Map() }; games.set(edition, game);
    for (const c of addonOf(f.name)(readLua(f.text, path.at(-1), room))) {
      if (!(Number(c.seconds) > 0)) continue;
      const name = c.name.toLowerCase();
      c.realm ??= realms.get(folderOf(f))?.get(c.n) ?? null;
      // one character, whichever add-on, faction, account folder or copy of a folder lists it
      const [list, who] = c.realm == null ? [game.numbered, `${c.n}|${name}`] : [game.known, `${c.realm.toLowerCase().replace(/[\s'’-]/g, '')}|${name}`];
      // (Broker Played Time saves the clock itself when the game never answered: some 50 years)
      if (typeof c.seconds !== 'number' || c.seconds > now / 1000 - OLDEST) { wrong.set(`${edition}|${who}`, { list, who, name, game }); continue; }
      const last = typeof c.seen === 'number' && c.seen >= OLDEST && c.seen <= now / 1000 + 86_400 ? c.seen : 0;
      const had = list.get(who);
      list.set(who, { name, seconds: Math.max(c.seconds, had?.seconds || 0), last: Math.max(last, had?.last || 0) });
    }
  }
  const rows = []; const notes = [];
  for (const [edition, { known, numbered }] of games) {
    // those without a realm are the ones already known by that name, the longest played first; any more are others
    const byName = new Map();
    for (const list of [known, numbered]) {
      const here = new Map();
      for (const c of [...list.values()].sort((a, b) => b.seconds - a.seconds)) {
        const same = byName.get(c.name) || []; byName.set(c.name, same);
        const i = here.get(c.name) || 0; here.set(c.name, i + 1);
        same[i] = { seconds: Math.max(c.seconds, same[i]?.seconds || 0), last: Math.max(c.last, same[i]?.last || 0) };
      }
    }
    let people = 0; let seconds = 0; let last = 0;
    for (const list of byName.values()) { for (const c of list) { people++; seconds += c.seconds; last = Math.max(last, c.last); } }
    if (seconds < 30) continue;
    const title = edition === 'retail' ? 'World of Warcraft' : 'World of Warcraft Classic';
    rows.push({ title, platform: 'battlenet', playtime_minutes: Math.round(seconds / 60), last_played: last ? new Date(last * 1000).toISOString() : undefined });
    if (people > 1) notes.push(`${people} characters were added up as ${title}.`);
  }
  if (unsaid && rows.length) notes.push('Counted as the current World of Warcraft. If you play Classic, choose the _classic_, _classic_era_ or _anniversary_ folder itself, so its hours are kept apart.');
  // (one another add-on has right was not left out; without its realm, it goes by the name)
  const has = (m, name) => [...m.values()].some((c) => c.name === name);
  const left = [...wrong.values()].filter(({ list, who, name, game }) => !list.has(who) && !(list === game.numbered ? has(game.known, name) : has(game.numbered, name))).length;
  if (left) notes.push(`${left} ${left === 1 ? 'character was' : 'characters were'} left out, because the add-on saved a time that can’t be right. Log in with ${left === 1 ? 'it' : 'them'} once, then import again.`);
  if (copies) notes.push('Test servers were left out, because their characters are copies of yours.');
  return { rows, left_out: 0, notes };
}
