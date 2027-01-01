// Reading what someone chose to import: which importer a ZIP, a folder or several files belong to, and
// a file's text. The importer is told by the files' names alone, never by what is inside them: a
// GameTrack export is a ZIP stored without compression, and the picture links in it can hold ".xml"
// by chance.

const MAX_FILE = 64 * 1024 * 1024; // what the server unpacks at most, too
const MAX_PAGE = 512 * 1024 * 1024; // (Activision's page, of which little is sent)
const last = (name) => name.slice(name.lastIndexOf('/') + 1);
const folder = (name) => name.slice(0, name.lastIndexOf('/') + 1);
// (what macOS adds to a ZIP beside the files)
const extra = (name) => name.endsWith('/') || name.startsWith('__MACOSX/') || last(name).startsWith('._');

/** What the server reads of another app's folder: never a ROM, a save or a file of sign-ins (GOG Galaxy keeps its own in the one database that has the hours). */
export const appFile = (name) => /\.lrtl$|\.lss$|(^|\/)gamelist[^/]*\.xml$|(^|\/)platforms\/[^/]+\.xml$|(^|\/)timestamp\.json$|(^|\/)(legendary|gog|nile)_library\.json$|(^|\/)sideload_apps\/library\.json$|(^|\/)settings\.xml$|(^|\/)instance\.cfg$|(^|\/)gaminggaiden\.db$|(^|\/)play_activity_db\.sqlite$|(^|\/)storage\.db$|(^|\/)galaxy-2\.0\.db(-wal)?$|(^|\/)(playtime\.dat|gamelist\.cache|timeplayed\.ini|ppsspp\.ini|persistent_settings\.dat|games\.yml|param\.sfo|library\.storedata(-wal)?)$|(^|\/)savedvariables\/(broker_playedtime|savedinstances|datastore|datastore_characters)\.lua$/i.test(name);

/** A page Activision made of what it knows about you: "SAR/123-ACTIVISION_ACCOUNT.html". */
export const isPage = (name) => /\.html?$/i.test(name);
/** Where a closing tag begins, or -1. (Not looked for in a lower case copy: "İ" is longer there, and every place after it is off.) */
function tagEnd(html, tag, from) {
  const shut = new RegExp(`</${tag}`, 'gi');
  shut.lastIndex = from;
  return shut.exec(html)?.index ?? -1;
}
/**
 * Of that page, only what says when you played: each game's name and, from its lists of matches, the times and the
 * console. The rest (your address, purchases, where you signed in from) never leaves the browser.
 */
export function matchTimes(html) {
  const out = []; let list = '';
  const open = /<(h1|h2|table)(?=[\s>])[^>]*>/gi;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const tag = m[1].toLowerCase();
    const end = tagEnd(html, tag, open.lastIndex);
    if (end < 0) break;
    const inside = html.slice(open.lastIndex, end);
    open.lastIndex = end;
    if (tag === 'h1') { list = ''; out.push(`<h1>${inside}</h1>`); continue; }
    if (tag === 'h2') { list = inside; continue; }
    if (!/match data/i.test(list)) continue;
    const rows = inside.split(/<tr(?=[\s>])[^>]*>/i).slice(1).map((r) => r.split(/<t[dh](?=[\s>])[^>]*>/i).slice(1).map((c) => c.replace(/<\/t[dhr][\s\S]*$/i, '').trim()));
    const keep = (rows[0] || []).flatMap((c, i) => (/^(match (start|end)|device type|platform|account type)/i.test(c) ? [i] : []));
    out.push('<h2>Match Data</h2><table>', ...rows.map((r) => `<tr>${keep.map((i) => `<td>${r[i] ?? ''}</td>`).join('')}</tr>`), '</table>');
  }
  return out.join('');
}

/**
 * Of the page Blizzard sends, only Overwatch's two tables, and in them only what is counted: time, matches,
 * eliminations and the like for each hero and map. Your chats, purchases and addresses never leave the browser.
 */
export function heroTimes(html) {
  const out = []; let list = '';
  const open = /<(h[1-6]|table)(?=[\s>])[^>]*>/gi;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const tag = m[1].toLowerCase();
    const end = tagEnd(html, tag, open.lastIndex);
    if (end < 0) break;
    const inside = html.slice(open.lastIndex, end);
    open.lastIndex = end;
    if (tag !== 'table') { list = inside.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); continue; }
    if (!/^(hero stat|player map stat)$/i.test(list)) continue;
    const rows = inside.split(/<tr(?=[\s>])[^>]*>/i).slice(1).map((r) => r.split(/<t[dh](?=[\s>])[^>]*>/i).slice(1).map((c) => c.replace(/<\/t[dhr][\s\S]*$/i, '').trim()));
    const head = rows[0] || [];
    const keep = head.flatMap((c, i) => (/^(hero|map|stat context type|stat context name|stat|amount)$/i.test(c) ? [i] : []));
    const stat = head.findIndex((c) => /^stat$/i.test(c));
    const wanted = rows.filter((r, i) => !i || /^(time played|hero damage done|healing done|(final |map )?(rpl )?\{0\}:(elimination|blow|death|enter|win):[^:;]*;)$/i.test(r[stat] || ''));
    out.push(`<h2>${list}</h2><table>`, ...wanted.map((r) => `<tr>${keep.map((i) => `<td>${r[i] ?? ''}</td>`).join('')}</tr>`), '</table>');
  }
  return out.join('');
}
/** What is sent of a page a game's maker made of what it knows about you. */
export const ofPage = (html) => heroTimes(html) || matchTimes(html);

const isGames = (name) => /^games\.csv$/i.test(last(name));
const isBeside = (name) => /^(playthroughs|diary|game_lists|steam_games|xbox_games|playstation_games|nintendo_games)\.csv$/i.test(last(name));

/** The files of a GameTrack export among these names: its games.csv and the tables beside it, or none. */
export function gameTrackFiles(names) {
  const seen = names.filter((n) => !extra(n));
  const games = seen.filter(isGames);
  const at = games.find((g) => seen.some((n) => isBeside(n) && folder(n) === folder(g)));
  if (at == null) return [];
  return seen.filter((n) => folder(n) === folder(at) && /(\.csv|^manifest\.json)$/i.test(last(n)));
}

/** The files in a ZIP (an ArrayBuffer), read from its own list of them; null when it has none to read. */
export function zipEntries(buffer) {
  const v = new DataView(buffer);
  const end = v.byteLength;
  let at = end - 22;
  while (at >= 0 && at >= end - 65_557 && v.getUint32(at, true) !== 0x06054b50) at--;
  if (at < 0 || at < end - 65_557) return null;
  const text = new TextDecoder();
  const files = [];
  let p = v.getUint32(at + 16, true);
  for (let left = v.getUint16(at + 10, true); left > 0; left--) {
    if (p + 46 > end || v.getUint32(p, true) !== 0x02014b50) return null;
    const long = v.getUint16(p + 28, true);
    if (p + 46 + long > end) return null;
    files.push({
      name: text.decode(new Uint8Array(buffer, p + 46, long)).replace(/\\/g, '/'),
      locked: (v.getUint16(p + 8, true) & 1) === 1, method: v.getUint16(p + 10, true), packed: v.getUint32(p + 20, true), size: v.getUint32(p + 24, true), at: v.getUint32(p + 42, true),
    });
    p += 46 + long + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return files.filter((f) => !extra(f.name));
}

/**
 * Where a ZIP with these files goes: to the 'gametrack' or the 'apps' importer whole, or, when it
 * only wraps one list of games, that file ({ file }), to be read as if it had been chosen itself.
 */
export function zipImporter(files) {
  const names = files.map((f) => f.name);
  if (gameTrackFiles(names).length) return 'gametrack';
  if (names.some((n) => appFile(n) || /\.xml$/i.test(n))) return 'apps';
  const page = files.filter((f) => isPage(f.name)).sort((a, b) => b.size - a.size)[0];
  if (page && !page.locked && [0, 8].includes(page.method) && page.size <= MAX_PAGE) return { file: page };
  const lists = files.filter((f) => /\.(csv|tsv|json)$/i.test(f.name));
  const one = lists.length ? lists : files.filter((f) => /\.txt$/i.test(f.name));
  return one.length === 1 && !one[0].locked && [0, 8].includes(one[0].method) && one[0].size <= MAX_FILE ? { file: one[0] } : 'apps';
}

/** The bytes of one file in a ZIP. Throws when it is damaged, or larger than the ZIP says. */
export async function unzip(buffer, { at, packed, method, size }) {
  const v = new DataView(buffer);
  if (v.getUint32(at, true) !== 0x04034b50) throw new Error('Damaged ZIP');
  const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
  const data = new Uint8Array(buffer, start, packed);
  if (method === 0) return data;
  const out = new Uint8Array(size);
  let n = 0;
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    if (n + r.value.length > size) { reader.cancel().catch(() => {}); throw new Error('Damaged ZIP'); }
    out.set(r.value, n);
    n += r.value.length;
  }
  if (n !== size) throw new Error('Damaged ZIP');
  return out;
}

/**
 * The text of a file. Excel's plain "CSV" is not UTF-8 on Windows, and its "Unicode Text" is UTF-16:
 * read as UTF-8, "Pokémon" loses its é. A file mostly of such letters (Cyrillic, Japanese) is in an
 * encoding there is no telling, and keeps the marks that say so.
 */
export function readText(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { /* another encoding */ }
  let high = 0;
  for (const x of b) if (x > 127) high++;
  return new TextDecoder(high * 8 < b.length ? 'windows-1252' : 'utf-8').decode(b);
}


// The dedicated GOG picker never sends an entire Heroic folder. Extract
// only the GOG titles and corresponding local play counters in the browser.
export async function gogSelection(picked, folderMode, base64) {
  const path = f => (f.webkitRelativePath || f.name).replace(/\\/g, '/');
  const files = folderMode ? picked.filter(f => /^(?:[^/]+\/)?(?:store\/timestamp|store_cache\/gog_library)\.json$/i.test(path(f))) : picked;
  const find = name => files.find(f => f.name.toLowerCase() === name);
  if (files.reduce((n,f) => n + f.size, 0) > MAX_FILE) throw new Error('This import is larger than 64 MB. For Galaxy, choose gameDB.csv from the GOG Galaxy Export Script instead.');
  if (folderMode || find('timestamp.json') || find('gog_library.json')) {
    const timeFile = find('timestamp.json'), libraryFile = find('gog_library.json');
    if (!timeFile || !libraryFile || files.length !== 2)
      throw new Error('Choose the heroic folder itself, or select both store/timestamp.json and store_cache/gog_library.json.');
    const json = async f => {
      try { return JSON.parse(readText(await f.arrayBuffer())); }
      catch { throw new Error('Couldn’t read ' + f.name + '. Close Heroic and choose the folder again.'); }
    };
    const times = await json(timeFile);
    const library = await json(libraryFile);
    if (!times || typeof times !== 'object' || Array.isArray(times) || !Array.isArray(library?.games))
      throw new Error('Refresh your GOG library in Heroic, then close Heroic and choose its folder again.');
    const games = [], played = Object.create(null);
    for (const g of library.games) {
      if (!g?.app_name || typeof g.title !== 'string' || (g.runner && g.runner !== 'gog')) continue;
      const id = String(g.app_name);
      const t = Object.hasOwn(times,id) ? times[id] : null;
      if (!t || !(t.totalPlayed > 0 || t.lastPlayed)) continue;
      games.push({app_name:id, title:g.title, runner:'gog'});
      played[id] = {totalPlayed:t.totalPlayed, firstPlayed:t.firstPlayed, lastPlayed:t.lastPlayed};
    }
    if (!games.length) throw new Error('No played GOG games found in Heroic. Check that Heroic shows hours for these games.');
    return [
      {name:'gog_library.json',text:JSON.stringify({games})},
      {name:'timestamp.json',text:JSON.stringify(played)},
    ];
  }
  if (files.length === 1 && find('gamedb.csv')) return [{name:'gameDB.csv',text:readText(await files[0].arrayBuffer())}];
  const main = find('pga.db') || find('galaxy-2.0.db');
  const wal = main && find(main.name.toLowerCase() + '-wal');
  if (!main || files.length !== (wal ? 2 : 1))
    throw new Error('Choose one pga.db from Lutris, galaxy-2.0.db or gameDB.csv from Galaxy, or the heroic folder. A Lutris JSON export leaves out the store.');
  return Promise.all([main, wal].filter(Boolean).map(async f => ({name:f.name.toLowerCase(),base64:await base64(f)})));
}
