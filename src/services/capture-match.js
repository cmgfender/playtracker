import { playedOn } from './playedon.js';

// Captures suggest a game. They never create sessions or change playtime.
export function captureCatalog(db, {identitiesOnly=false,gameID=null,manualLabels=false,copies=false}={}) {
  const games = new Map();
  const params = gameID===null ? [] : [gameID];
  const selectGames = 'SELECT id,title,created_at AS created FROM games WHERE hidden=0' + (params.length ? ' AND id=?' : '');
  // A native SQLite iterator crashed during a large album refresh on Node 23.
  // Read each result synchronously and reuse rows to avoid a second full copy.
  for (const g of db.prepare(selectGames).all(...params)) {
    games.set(g.id, Object.assign(g, { systems: [], aliases: [], steamIDs: [], ...(copies ? { copies: [] } : {}) }));
  }
  const columns = identitiesOnly ? '' : 'title,ext_id,';
  const selectEntries = "SELECT game_id,platform," + columns + "CASE WHEN json_valid(meta) THEN json_extract(meta,'$.played_on') END played FROM entries WHERE excluded=0" +
    (params.length ? ' AND game_id=?' : '');
  for (const e of db.prepare(selectEntries).all(...params)) {
    const g = games.get(e.game_id);
    if (!g) continue;
    // The older /games endpoint gives phones the display name for a typed
    // console (e.g. GCN -> GameCube). Keep the same identity on upgrade.
    // Folder assignments retain their existing raw system snapshots.
    const typed = typeof e.played === 'string' && e.played.trim();
    const system = manualLabels && typed && e.platform === 'manual' ? playedOn(e.played).label
      : typeof e.played === 'string' && e.played || e.platform;
    if (!g.systems.includes(system)) g.systems.push(system);
    if (identitiesOnly) continue;
    if (copies) g.copies.push(e.platform+':'+e.ext_id);
    if (e.title && e.title !== g.title && !g.aliases.includes(e.title)) g.aliases.push(e.title);
    if (e.platform === 'steam' && /^[1-9]\d{0,9}$/.test(e.ext_id)) g.steamIDs.push(e.ext_id);
  }
  // A private album checks every visible identity in one read. No selected
  // title, game ID, file or choice has to be sent back to the server.
  if (identitiesOnly) return {games:[...games.values()],sessions:[],partial:false};
  const sessions = db.prepare("SELECT e.game_id AS game,s.kind,s.source,s.confidence,s.started_at AS start,s.ended_at AS end,s.window_start AS 'from',s.window_end AS 'to',s.minutes,s.basis AS day FROM sessions s JOIN entries e ON e.id=s.entry_id JOIN games g ON g.id=e.game_id WHERE g.hidden=0 AND e.excluded=0 AND s.kind IN ('play','estimate') AND s.minutes>0 ORDER BY s.sort_time DESC,s.id DESC LIMIT 50001").all();
  const partial = sessions.length > 50000;
  if (partial) sessions.pop();
  for (const s of sessions) s.day = s.day === 'steam-day' && !s.start;
  return { games: [...games.values()], sessions, partial };
}

/** The copies a game holds ("steam:620"): they outlive its row in a merge or a rebuilt library. */
export function captureCopies(db,gameID) {
  return db.prepare('SELECT platform,ext_id FROM entries WHERE game_id=? AND excluded=0 ORDER BY id').all(gameID).map(e=>e.platform+':'+e.ext_id);
}

// Ignore Latin accents without deleting phonetic marks in other scripts.
// Fold width before parsing copy numbers. A broad compatibility fold of the
// whole title would also change meaningful symbols and Roman numerals.
const width = text => text.replace(/[\u3000\uff01-\uffef]+/gu, part=>part.normalize('NFKC'));
const key = text => width(text).normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu,'$1').normalize('NFC')
  .replace(/['’™®©]/gu,'').toLowerCase().replaceAll('ß','ss').replaceAll('ς','σ').replace(/[^\p{L}\p{M}\p{N}+]+/gu,' ').trim();
const tail = /(?:^|[ _.-]+)((?:19|20)\d{2})[-_.]?(\d{2})[-_.]?(\d{2})( - |[ T_-])?(\d{2})[-_.:]?(\d{2})[-_.:]?(\d{2})(?:[_.-]\d{1,4})?(?:\.DVR)?(?: \(\d+\))?$/;
const regional = /[ _]+\d{1,2}[-_.]\d{1,2}[-_.](?:\d{2}|\d{4})[ _-]+\d{1,2}[-_.:]\d{2}[-_.:]\d{2}(?:[_.-]\d+)?(?:\s?[ap]m)?$/i;
// A Switch names a capture by its time and a code for the game, never by the title.
const nintendo = /^(\d{14})\d{2}(?:-[0-9a-f]{32}|_[a-z])?$/i;
const copyNumber = /(?: *\(\d{1,3}\))+$/;
const hour = 3600000;
export function parseCapture(relative) {
  const parts = relative.split('/');
  const original = width(parts.pop()).replace(/\.[^.]+$/, '');
  const stem = original.replace(copyNumber, '');
  const console = nintendo.exec(stem)?.[1];
  const stamp = tail.exec(console || stem);
  let title = regional.test(stem) ? stem.replace(regional, '') : original, time = null;
  if (stamp) {
    const [y,m,d,h,min,s] = [...stamp.slice(1,4),...stamp.slice(5)].map(Number);
    const t = new Date(y,m-1,d,h,min,s);
    if (t.getFullYear() === y && t.getMonth() === m-1 && t.getDate() === d && t.getHours() === h && t.getMinutes() === min && t.getSeconds() === s) {
      time = t.getTime();
      // NVIDIA writes "Title Screenshot 2025.03.10 - 14.00.05.03" and "Title 2025.03.10 - 14.00.05.03.DVR"
      title = console ? '' : stem.slice(0,stamp.index);
      if (stamp[4]===' - ') title = title.replace(/ Screenshot$/,'');
    }
  }
  const folder = /(?:^|\/)remote\/([1-9]\d{0,9})\/screenshots$/i.exec(parts.join('/'))?.[1];
  const prefix = time != null && /^(?:steam[ _-]+|appid[ _-]+)([1-9]\d{0,9})$/i.exec(title)?.[1];
  const numeric = time != null && /^([1-9]\d{0,9})_\d{14}_\d+$/.exec(stem)?.[1];
  const base = title.replace(copyNumber,'');
  let name = key(base);
  if (prefix || /^(?:img|dsc|pxl|screenshot|screen recording|video|mov|capture|clip|game bar)(?: [0-9 ]+)?$/.test(name)) name = '';
  const copied = name && title!==base ? key(title) : null;
  return { time, name, copied, steam: [...new Set([folder,prefix,numeric].filter(Boolean))] };
}

export function captureMatcher(catalog) {
  const titles = new Map(), steam = new Map(), hours = new Map();
  function add(map,k,id) {
    if (!k) return;
    if (!map.has(k)) map.set(k,new Set());
    map.get(k).add(id);
  }
  for (const g of catalog.games) {
    for (const alias of [g.title,...g.aliases]) add(titles,key(alias),g.id);
    for (const id of g.steamIDs) add(steam,id,g.id);
  }
  for (const s of catalog.sessions) {
    const precise = s.start != null && s.end != null;
    const start = precise ? s.start : s.from, end = precise ? s.end : s.to;
    if (s.minutes <= 0 || !['play','estimate'].includes(s.kind) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
        || start <= 0 || end <= start || end-start > 26*hour) continue;
    const reason = s.day ? 'day'
      : precise && s.kind==='play' && (s.confidence==='exact' || s.source==='manual') ? 'session' : 'estimate';
    const item = { id:s.game, reason, start, end };
    for (let h=Math.floor(start/hour);h<=Math.floor(end/hour);h++) {
      if (!hours.has(h)) hours.set(h,[]);
      hours.get(h).push(item);
    }
  }
  const order = ['steam','filename','session','copiedName','estimate','day'];
  return (relative,modified) => {
    const parsed = parseCapture(relative);
    const time = parsed.time ?? modified;
    const choices = new Map();
    for (const name of [parsed.name,parsed.copied]) {
      for (const id of titles.get(name) || []) choices.set(id,{id,reason:parsed.copied?'copiedName':'filename'});
    }
    // A numeric prefix can be both a game title and a Steam ID. Keep
    // both suggestions. Only a unique resolved identity can be automatic.
    for (const app of parsed.steam) {
      for (const id of steam.get(app) || []) choices.set(id,{id,reason:'steam'});
    }
    // A known filename must not overrule a different or unresolved Steam ID.
    const conflict = parsed.steam.length > 1 || parsed.steam.some(id => !steam.has(id));
    let automatic = !conflict && !parsed.copied && choices.size === 1 ? choices.keys().next().value : null;
    for (const span of hours.get(Math.floor(time/hour)) || []) {
      if (time < span.start || time >= span.end) continue;
      if (span.reason==='session' && automatic!==span.id) automatic=null;
      const current=choices.get(span.id);
      if (!current || order.indexOf(current.reason)>order.indexOf(span.reason)) choices.set(span.id,span);
    }
    const suggestions = [...choices.values()].sort((a,b)=>order.indexOf(a.reason)-order.indexOf(b.reason) || a.id-b.id);
    return { automatic, time, timeSource:parsed.time != null ? 'filename' : 'modified', suggestions:suggestions.slice(0,12) };
  };
}
