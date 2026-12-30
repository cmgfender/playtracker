import { playedOn } from './playedon.js';
import { JsonText } from '../util.js';

// Captures suggest a game. They never create sessions or change playtime.
// (whole minutes: a phone reads no other, and one play with a fraction would cost it the whole library)
const selectSessions = "SELECT e.game_id AS game,s.kind,s.source,s.confidence,s.started_at AS start,s.ended_at AS end,s.window_start AS 'from',s.window_end AS 'to',CAST(ROUND(s.minutes) AS INTEGER) AS minutes,s.basis AS day";
// (nearly every session qualifies: reading the table through beats looking each row up from an index)
const fromSessions = " FROM sessions s NOT INDEXED JOIN entries e ON e.id=s.entry_id JOIN games g ON g.id=e.game_id WHERE g.hidden=0 AND e.excluded=0 AND s.kind IN ('play','estimate') AND s.minutes>0 ORDER BY s.sort_time DESC,s.id DESC";
const MOST_SESSIONS = 50000;
/**
 * The catalog of plays as the phone reads it, as JSON text: SQLite writes the plays out itself, since tens of
 * thousands of them made objects of and written out again were most of the time it took.
 */
export function captureCatalogText(db, options={}) {
  const catalog = captureCatalog(db,{...options,text:true});
  const {games,sessions,moments,partial} = catalog;
  if (typeof sessions !== 'string') return catalog;
  return new JsonText(`{"games":${JSON.stringify(games)},"sessions":${sessions},"moments":${JSON.stringify(moments)},"partial":${partial}}`);
}

/**
 * The same without what a phone does not read (no empty fields, and no window where the exact times are known),
 * or null when SQLite cannot write it: the caller makes it of objects.
 */
export function slimCatalogText(db, options={}) {
  const {games,sessions,moments,partial} = captureCatalog(db,{...options,text:'slim'});
  if (typeof sessions !== 'string') return null;
  return `{"games":${JSON.stringify(games)},"sessions":${sessions},"moments":${JSON.stringify(moments)},"partial":${partial}}`;
}

/** One play as slimCatalogText() writes it. (A field that is not there makes its piece null, and so nothing.) */
const pieces = (...names) => names.map(n=>`COALESCE(',"${n}":'||"${n}",'')`).join('||');
const slimPlay = `'{"game":'||game||',"kind":'||json_quote(kind)||',"source":'||json_quote(source)||',"minutes":'||minutes
  ||CASE WHEN day IS 'steam-day' AND COALESCE(start,0)=0 THEN ',"day":true' ELSE ',"day":false' END
  ||CASE WHEN confidence IS NULL THEN '' ELSE ',"confidence":'||json_quote(confidence) END
  ||${pieces('start','end')}||CASE WHEN start IS NOT NULL AND "end" IS NOT NULL THEN '' ELSE ${pieces('from','to')} END||'}'`;

/** The plays as a JSON list and whether there are more; null when a number among them is not a whole one (SQLite writes those with fewer digits). */
function sessionText(db, slim) {
  const list = slim ? `'['||COALESCE(group_concat(${slimPlay},','),'')||']'`
    : `json_group_array(json_object('game',game,'kind',kind,'source',source,'confidence',confidence,'start',start,'end',"end",'from',"from",'to',"to",'minutes',minutes,
      'day',json(CASE WHEN day IS 'steam-day' AND COALESCE(start,0)=0 THEN 'true' ELSE 'false' END)))`;
  const row = db.prepare(`SELECT ${list} list,COUNT(*) n,
      MAX('real' IN (typeof(start),typeof("end"),typeof("from"),typeof("to"),typeof(minutes)) OR 'text' IN (typeof(start),typeof("end"),typeof("from"),typeof("to"),typeof(minutes))) parts FROM (${selectSessions}${fromSessions} LIMIT ${MOST_SESSIONS+1})`).get();
  if (row.parts) return null;
  if (row.n <= MOST_SESSIONS) return {list:row.list,partial:false};
  // (one more was asked for, to know there are more: it is the last)
  return {list:row.list.slice(0,row.list.lastIndexOf(',{"game":'))+']',partial:true};
}

export function captureCatalog(db, {text=false,identitiesOnly=false,gameID=null,manualLabels=false,copies=false,spans=false,hidden=false}={}) {
  const games = new Map();
  const params = gameID===null ? [] : [gameID];
  // (hidden: the games hidden from the library and no others, by their names alone, to tell their captures apart)
  const selectGames = 'SELECT id,title,created_at AS created FROM games WHERE hidden=' + (hidden ? 1 : 0) + (params.length ? ' AND id=?' : '');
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
  if (hidden) return {games:[...games.values()],spans:[],moments:[],partial:false};
  // When something happened in a game. `at`: an achievement earned, to the second. `about`: other
  // signs of play (a capture the platform dated, a time from an import), some of which are only when
  // an app looked. They reach back over years no session covers. One row a game, its times as text,
  // so a large library stays small here and on its way to a phone.
  const unlocks = 'SELECT e.game_id AS game,a.unlocked_at AS t FROM achievements a JOIN entries e ON e.id=a.entry_id WHERE e.excluded=0 AND a.unlocked_at>0';
  const signs = "SELECT e.game_id AS game,CAST(j.value AS INTEGER) AS t FROM entries e,json_each(CASE WHEN json_valid(e.hist) THEN e.hist ELSE '{}' END,'$.anchors') j WHERE e.excluded=0 AND j.value>0";
  const moments = [];
  for (const [field,sql] of [['at',`SELECT DISTINCT * FROM (${unlocks})`],['about',`${signs} EXCEPT ${unlocks}`]]) {
    for (const m of db.prepare(`SELECT game,group_concat(t) AS times FROM (${sql}) GROUP BY game`).all()) {
      if (games.has(m.game)) moments.push({game:m.game,[field]:m.times});
    }
  }
  if (spans) {
    // The server's own folder needs only when each play was and how sure that is: four numbers a
    // play, worked out by SQLite, so a large library's history fits a small container.
    const precise = 's.started_at IS NOT NULL AND s.ended_at IS NOT NULL';
    const rows = db.prepare(`SELECT e.game_id AS id,CASE WHEN ${precise} THEN s.started_at ELSE s.window_start END AS start,
      CASE WHEN ${precise} THEN s.ended_at ELSE s.window_end END AS end,
      CASE WHEN s.basis='steam-day' AND (s.started_at IS NULL OR s.started_at=0) THEN 2
        WHEN ${precise} AND s.kind='play' AND (s.confidence='exact' OR s.source='manual') THEN 0
        WHEN ${precise} AND s.kind='play' AND s.confidence='pinned' THEN 3 ELSE 1 END AS reason` + fromSessions + ' LIMIT 50001').all();
    const partial = rows.length > 50000;
    if (partial) rows.pop();
    return { games: [...games.values()], spans: rows, moments, partial };
  }
  const written = text ? sessionText(db,text==='slim') : null;
  if (written) return { games: [...games.values()], sessions: written.list, moments, partial: written.partial };
  const sessions = db.prepare(selectSessions + fromSessions + ' LIMIT 50001').all();
  const partial = sessions.length > 50000;
  if (partial) sessions.pop();
  for (const s of sessions) s.day = s.day === 'steam-day' && !s.start;
  return { games: [...games.values()], sessions, moments, partial };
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
// Three more ways a tool writes the moment after the title. Each is read into the usual form
// ("Title 20250310140005") and goes on from there:
//   RetroArch       "Super Metroid (USA, Europe)-250310-140005"  (the cartridge's tags are no part of the title; a year in brackets is)
//   Ubisoft Connect "Assassin's Creed® Valhalla2025-3-10-14-0-5"
//   AMD             "Hades_2025.03.10-14.00" and "..._1"         (to the minute)
const two = n => n.padStart(2,'0');
const others = [
  [/^(.*?)(?: *[([](?!\d+[)\]])[^()[\]]*[)\]])*-(\d{2})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/, m => '20'+m[2]+m[3]+m[4]+m[5]+m[6]+m[7]],
  [/^(.*?)((?:19|20)\d{2})-(\d{1,2})-(\d{1,2})-(\d{1,2})-(\d{1,2})-(\d{1,2})$/, m => m[2]+two(m[3])+two(m[4])+two(m[5])+two(m[6])+two(m[7])],
  [/^(.*)_((?:19|20)\d{2})\.(\d{2})\.(\d{2})-(\d{2})\.(\d{2})(?:_\d{1,3})?$/, m => m[2]+m[3]+m[4]+m[5]+m[6]+'00'],
];
function usual(stem) {
  if (tail.test(stem)) return stem;
  for (const [shape,digits] of others) {
    const m = shape.exec(stem);
    if (m) return (m[1] ? m[1]+' ' : '')+digits(m);
  }
  return stem;
}
const hour = 3600000, minute = 60000;
// Names a phone, a camera or a browser makes up: they say nothing about the game. (The few that
// parseCapture drops can't be a title either; a game called "Photo 51" still goes by its name.)
// (a number is read whole: tried in pieces, one long number in one file's name would stop the server)
const madeUp = /^(?:(?:img|image|photo|picture|dscn?|dscf|pxl|mvimg|vid|video|movie|mov|fullsizerender|screen ?shot|screen ?recording|rpreplay|capture|clip|replay|desktop|game bar)(?: ?(?:e?\d+(?!\d)|final|at|[ap]m))*|\d{8}[\d ]*|[0-9a-f]{8}(?: [0-9a-f]{4}){3} [0-9a-f]{12}(?: \d+)*|[0-9a-f]{16,})$/;
// What a phone's own camera writes. A photo of the room is not a capture of the game being played.
const camera = /\.(?:hei[cf]|dng)$|^img_e?\d+(?: \d+| ?\(\d+\))*\.mov$/i;
export function parseCapture(relative) {
  const parts = relative.split('/');
  const original = width(parts.pop()).replace(/\.[^.]+$/, '');
  const stem = usual(original.replace(copyNumber, ''));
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
  const titles = new Map(), steam = new Map();
  function add(map,k,id) {
    if (!k) return;
    if (!map.has(k)) map.set(k,new Set());
    map.get(k).add(id);
  }
  for (const g of catalog.games) {
    for (const alias of [g.title,...g.aliases]) add(titles,key(alias),g.id);
    for (const id of g.steamIDs) add(steam,id,g.id);
  }
  // Up to 50,000 spans of play, kept as columns in the order they came (newest first) and found
  // by their start: none is longer than 26 hours, so a moment's spans start within 26 hours before it.
  const reasons = ['session','estimate','day','tracked'];
  let size = 0, starts = new Float64Array(1024), ends = new Float64Array(1024), ids = new Float64Array(1024), kinds = new Uint8Array(1024);
  function keep(id,start,end,reason) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start <= 0 || end <= start || end-start > 26*hour) return;
    if (size === starts.length) {
      const wider = (from) => { const next = new from.constructor(size*2); next.set(from); return next; };
      starts = wider(starts); ends = wider(ends); ids = wider(ids); kinds = wider(kinds);
    }
    starts[size] = start; ends[size] = end; ids[size] = id; kinds[size] = reason;
    size++;
  }
  for (const s of catalog.spans || []) keep(s.id,s.start,s.end,s.reason);
  for (const s of catalog.spans ? [] : catalog.sessions) {
    const precise = s.start != null && s.end != null;
    if (s.minutes <= 0 || !['play','estimate'].includes(s.kind)) continue;
    const reason = s.day ? 'day'
      : precise && s.kind==='play' && (s.confidence==='exact' || s.source==='manual') ? 'session'
      : precise && s.kind==='play' && s.confidence==='pinned' ? 'tracked' : 'estimate';
    keep(s.game,precise ? s.start : s.from,precise ? s.end : s.to,reasons.indexOf(reason));
  }
  const byStart = new Uint32Array(size);
  for (let i=0;i<size;i++) byStart[i] = i;
  byStart.sort((a,b) => starts[a]-starts[b] || a-b);
  /** The spans that hold a moment, in the order they came. */
  function spansAt(time) {
    let lo = 0, hi = size;
    while (lo < hi) { const mid = (lo+hi) >> 1; if (starts[byStart[mid]] <= time) lo = mid+1; else hi = mid; }
    const found = [];
    for (let i=lo-1; i>=0; i--) {
      const n = byStart[i];
      if (time-starts[n] > 26*hour) break;
      if (time < ends[n]) found.push(n);
    }
    return found.sort((a,b) => a-b).map(n => ({ id:ids[n], reason:reasons[kinds[n]], start:starts[n], end:ends[n] }));
  }
  // What happened in each game, by time. An achievement is one kind, to the second. Other signs of
  // play and the two ends of a tracked session are the other (a picture is often sent to a phone
  // just after the game is closed): they suggest, and never decide.
  // A time on the exact half hour is a date somebody typed or a list without times: left out.
  let count = 0;
  for (const m of catalog.moments || []) count += (m.at || m.about).split(',').length;
  for (let i=0;i<size;i++) if (kinds[i]===0 || kinds[i]===3) count += 2;
  const when = new Float64Array(count), whose = new Float64Array(count), firm = new Uint8Array(count);
  {
    const at = new Float64Array(count), id = new Float64Array(count), sure = new Uint8Array(count);
    let n = 0;
    for (const m of catalog.moments || []) for (const text of (m.at || m.about).split(',')) {
      const t = Number(text);
      if (Number.isSafeInteger(t) && t > 0 && t % (hour/2) !== 0) { at[n] = t; sure[n] = m.at ? 1 : 0; id[n++] = m.game; }
    }
    for (let i=0;i<size;i++) if (kinds[i]===0 || kinds[i]===3) {
      at[n] = starts[i]; id[n++] = ids[i];
      at[n] = ends[i]; id[n++] = ids[i];
    }
    count = n;
    const sorted = new Uint32Array(n).map((_,i)=>i).sort((a,b)=>at[a]-at[b] || id[a]-id[b]);
    for (let i=0;i<n;i++) { when[i] = at[sorted[i]]; whose[i] = id[sorted[i]]; firm[i] = sure[sorted[i]]; }
  }
  /** The games something happened in within twelve hours of a moment, nearest first: `firm` is how near an achievement was. */
  function near(time) {
    let lo = 0, hi = count;
    while (lo < hi) { const mid = (lo+hi) >> 1; if (when[mid] < time-12*hour) lo = mid+1; else hi = mid; }
    const found = new Map();
    for (let i=lo; i<count && when[i] <= time+12*hour; i++) {
      const away = Math.abs(when[i]-time);
      let m = found.get(whose[i]);
      if (!m) found.set(whose[i],m={id:whose[i],away:Infinity,at:0,firm:Infinity});
      if (away < m.away) { m.away = away; m.at = when[i]; }
      if (firm[i] && away < m.firm) m.firm = away;
    }
    return [...found.values()].sort((a,b)=>a.away-b.away || a.id-b.id);
  }
  // The titles that begin with these words ("halo" for "halo infinite"), and none that only share letters.
  const begins = new Map();
  for (const [title,ids] of titles) {
    for (let at=title.indexOf(' '); at>0; at=title.indexOf(' ',at+1)) {
      if (at >= 4) for (const id of ids) add(begins,title.slice(0,at),id);
    }
  }
  /** Games whose title is the start of this name ("Forza Horizon 5 Standard Edition"), else that start with it. */
  function similar(name) {
    for (let at=name.lastIndexOf(' '); at>=4; at=name.lastIndexOf(' ',at-1)) {
      const ids = titles.get(name.slice(0,at));
      if (ids) return ids;
    }
    return begins.get(name) || new Set();
  }
  const order = ['steam','filename','session','tracked','near','similar','copiedName','estimate','day'];
  return (relative,modified) => {
    const parsed = parseCapture(relative);
    // A name dated past tomorrow is a wrong clock or a renamed file: the title still counts, its time does not.
    const named = parsed.time != null && parsed.time <= Date.now() + 86400000 ? parsed.time : null;
    const time = named ?? modified;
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
    const exact = new Set(choices.keys());
    const plain = !parsed.name || (!exact.size && madeUp.test(parsed.name));
    const alike = exact.size || plain || parsed.steam.length ? new Set() : similar(parsed.name);
    for (const id of alike) choices.set(id,{id,reason:'similar'});
    const around = near(time), playing = new Set();
    for (const span of spansAt(time)) {
      if (span.reason==='session') { playing.add(span.id); if (automatic!==span.id) automatic=null; }
      const current=choices.get(span.id);
      if (!current || order.indexOf(current.reason)>order.indexOf(span.reason)) choices.set(span.id,span);
    }
    for (const {id,away,at} of around.slice(0,3)) {
      const current=choices.get(id);
      if (!current || order.indexOf(current.reason)>order.indexOf('near')) choices.set(id,{id,reason:'near',start:at,end:at,away});
    }
    // No name to go by, or one that fits several games: the time decides when it leaves no doubt.
    // That is one tracked session, or an achievement earned within five minutes, with no other
    // game touched for an hour either way. A file's modified time is when it was copied, so it never decides.
    if (automatic==null && named!=null && !conflict && !parsed.copied && !camera.test(relative.split('/').pop())) {
      const hourly = around.filter(m=>m.away<=hour).map(m=>m.id);
      const sure = playing.size===1 ? [...playing][0] : !playing.size && around[0]?.firm<=5*minute ? around[0].id : null;
      const fits = exact.size ? exact.has(sure) : plain || alike.has(sure);
      if (sure!=null && fits && hourly.every(id=>id===sure)) automatic=sure;
    }
    const suggestions = [...choices.values()].sort((a,b)=>order.indexOf(a.reason)-order.indexOf(b.reason) || (a.away||0)-(b.away||0) || a.id-b.id);
    // The one to name on the tile while it waits: right nine times in ten within two hours. Between
    // two games of the same evening it is a coin toss once neither is within half an hour: then none.
    const [first,second] = suggestions;
    const torn = first?.reason==='near' && first.away>hour/2 && second?.reason==='near' && second.away<=2*hour;
    const likely = automatic==null && first && !torn && order.indexOf(first.reason)<=order.indexOf('similar') &&
      (first.reason==='near' ? first.away<=2*hour : second?.reason!==first.reason) && (named!=null || !['session','near','tracked'].includes(first.reason)) ? first.id : null;
    // Whether the captures beside it may say what it shows, and which games its name leaves open ([] for any).
    const open = automatic!=null || named==null || conflict || parsed.copied || !(exact.size || plain) ||
      camera.test(relative.split('/').pop()) ? null : [...exact];
    return { automatic, likely, time, timeSource:named != null ? 'filename' : 'modified', suggestions:suggestions.slice(0,12), open };
  };
}

/**
 * Captures that say nothing themselves, by the ones taken before and after them. Between two of one
 * game, each at most half an hour away, a capture is of that game; beside one within two hours it
 * probably is. A game played in between, or tracked at that moment, speaks against it. Only times
 * from file names count, and only captures that have their game without this. Changes the items it is given.
 */
export function besideCaptures(items) {
  const known = items.filter(f=>f.assigned!=null && f.timeSource==='filename').map(f=>({time:f.time,game:f.assigned})).sort((a,b)=>a.time-b.time);
  if (!known.length) return;
  // Keep a conflicting timestamp as a boundary. Neither file order nor
  // looking past a disputed neighbor should choose a game.
  const disputed = new Set();
  for (let i=1; i<known.length; i++) {
    const a=known[i-1], b=known[i];
    if (a.time===b.time && a.game!==b.game) disputed.add(a.time);
  }
  for (const f of items) {
    if (f.assigned!=null || f.dismissed || f.manual || f.hidden || !f.open) continue;
    let lo = 0, hi = known.length;
    while (lo < hi) { const mid = (lo+hi) >> 1; if (known[mid].time < f.time) lo = mid+1; else hi = mid; }
    // (one taken in the same second stands on both sides, unless others of that second differ)
    let after = known[lo], before = after?.time===f.time ? after : known[lo-1];
    if (before && f.time-before.time > 2*hour) before = undefined;
    if (after && after.time-f.time > 2*hour) after = undefined;
    if ((before && disputed.has(before.time)) || (after && disputed.has(after.time))) continue;
    const game = (before || after)?.game;
    if (game==null || (before && after && before.game!==after.game) || (f.open.length && !f.open.includes(game))) continue;
    const others = f.suggestions.filter(s=>s.id!==game);
    if (others.some(s=>s.reason==='session' || s.reason==='tracked')) continue;
    const away = Math.min(before ? f.time-before.time : Infinity, after ? after.time-f.time : Infinity);
    const between = before && after && f.time-before.time<=hour/2 && after.time-f.time<=hour/2 &&
      !others.some(s=>s.reason==='near' && s.start>=before.time && s.start<=after.time);
    if (between) f.automatic = f.assigned = game;
    else {
      const now = f.suggestions.find(s=>s.id===f.likely);
      if (f.likely!=null && f.likely!==game && (now?.reason!=='near' || now.away<=away)) continue;
    }
    f.likely = between ? null : game;
    f.suggestions = [{id:game,reason:'beside',start:(before || after).time,end:(after || before).time,away},...others].slice(0,12);
  }
}
