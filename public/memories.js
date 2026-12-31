import { fixedPart, knownPart, periodBounds, validPart } from './memory-periods.js';
// Read completion clues locally. No API keys, usernames, files or achievement
// dates are sent to Vestigo. A modern award doesn't date an original play.
// Preserve scripts and their marks. Ignore Latin accents for title search,
// but never turn unrelated non-Latin titles into the same empty string.
export const memoryKey = s => s.replace(/[™®©℠]/gu,'').normalize('NFKC').toLowerCase()
  .replace(/\p{Script=Latin}/gu, c => c.normalize('NFD').replace(/\p{Mark}/gu,''))
  .replace(/[^\p{Letter}\p{Number}\p{Mark}]/gu,'');

// Only for finding candidates. Never use loose matching for the identity of
// a saved copy, for completion clues or for assigning release dates.
const roman={ii:2,iii:3,iv:4,v:5,vi:6,vii:7,viii:8,ix:9,xi:11,xii:12,xiii:13,xiv:14,xv:15,xvi:16};
// A maker in front of its console says nothing new: "Sega Game Gear", "Nintendo SNES".
const maker=/^(?:nintendo|sega|atari|sony|microsoft|nec|snk|bandai|commodore|sinclair)(?=.)/;
// Some names of consoles are words of titles too: Dragon Quest, Super Mario Odyssey. Those need the whole
// box, or "on" before them. Others only open a title: PlayStation All-Stars, Nintendo World Cup.
const titleWords=new Set(['quest','odyssey','pico','lynx','jaguar','spectrum','other','gen','nomad','windows','computer','phone','android']);
const titleStarts=new Set(['playstation','xbox','nintendo','mobile','ds','dc','gc','md','sat','ns','pc','mac']);
const short={ff:'final fantasy',gta:'grand theft auto',mgs:'metal gear solid',thps:'tony hawk pro skater',oot:'ocarina of time'};
function words(text) {
  return (text.toLowerCase().replace(/['’]/g,'').match(/[\p{L}\p{N}\p{M}]+/gu) || [])
    .map(memoryKey).map(s=>Object.hasOwn(roman,s) ? String(roman[s]) : s==='brothers' ? 'bros' : s);
}
// These are ways people ask for the first game or for two versions
// together. Keep them out of edition matching and saved game identities.
const firstGames = new Map([
  ['halo','Halo: Combat Evolved'],['zelda','The Legend of Zelda'],['mario bros','Super Mario Bros.'],
  ['super mario bros','Super Mario Bros.'],['sonic','Sonic the Hedgehog'],['metroid','Metroid'],
  ['final fantasy','Final Fantasy'],['resident evil','Resident Evil'],['metal gear solid','Metal Gear Solid'],
  ['crash bandicoot','Crash Bandicoot'],['mega man','Mega Man'],['kingdom hearts','Kingdom Hearts'],
  ['donkey kong country','Donkey Kong Country'],['pikmin','Pikmin'],['golden sun','Golden Sun'],
]);
function searchNames(title,terms) {
  const names = new Set();
  if (['one','1','i'].includes(terms.at(-1))) {
    const first=firstGames.get(terms.slice(0,-1).join(' '));
    if (first) names.add(memoryKey(first));
  }
  const pair=memoryKey(title.replace(/\s+(?:and|or)\s+/gi,' ')).match(/^pokemon(.+)$/);
  if (pair) {
    for (const [a,b] of [['red','blue'],['gold','silver'],['ruby','sapphire'],['x','y']]) {
      if (pair[1]!==a+b && pair[1]!==b+a) continue;
      for (const color of [a,b]) names.add('pokemon'+color+(color.length===1 ? '' : 'version'));
    }
  }
  return names;
}
// Common hardware revisions share the same release catalog. Only a whole
// model name can act as a system in the title search.
const models = {
  nes:['Original Nintendo','Original NES'],
  ps1:['Original PlayStation','PS one','PS1 Slim','PlayStation One','PlayStation Classic'],
  ps2:['PS2 Slim','PlayStation 2 Slim'], ps3:['PS3 Slim','PS3 Super Slim','PlayStation 3 Slim'],
  ps4:['PS4 Slim','PlayStation 4 Slim','PlayStation 4 Pro'],ps5:['PS5 Slim','PlayStation 5 Pro'],
  gba:['GBA SP','GBA Micro','Gameboy SP'], gbc:['Game Boy Colour'],gb:['GB Pocket','Original Game Boy','Original Gameboy DMG'],
  nds:['DS Lite','Nintendo DS Lite','DSi XL','Nintendo DSi XL'],
  '3ds':['3DS XL','2DS XL','New 3DS XL','Nintendo 3DS XL','New Nintendo 3DS XL','New Nintendo 2DS XL','Nintendo 2DS XL'],
  x360:['Xbox 360 S','Xbox 360 Slim','Xbox 360 Elite'], xone:['Xbox 1'],
  switch:['Nintendo Switch Lite','Nintendo Switch OLED'],wii:['Wii Mini'],
};
const aliasesOf=s=>[s.label,s.key,...(s.aliases || []),...(models[s.key] || [])];
export function memorySearch(raw,systems=[],exactTitles) {
  const labels=new Map([['xbox','xbox_og'],['playstation1','ps1'],['psx','ps1'],['ngc','gamecube'],['gcn','gamecube'],['nintendogamecube','gamecube']]);
  for (const s of systems) for (const name of aliasesOf(s)) labels.set(memoryKey(name),s.key);
  let parts=raw.trim().split(/\s+/), platform='', also=null;
  // Only strip a complete console name at either end. "64" is part of
  // Mario 64. A console at the start of a title can also be a filter.
  const isTitle=exactTitles?.has(memoryKey(raw));
  for (let n=Math.min(5,parts.length);n>0 && !platform && !isTitle;n--) {
    // ("32X Star Wars Arcade": the console is the one in front)
    const ends=memoryKey(parts.slice(-n).join(''))==='arcade' ? [0,parts.length-n] : [parts.length-n,0];
    for (const start of ends) {
      const name=memoryKey(parts.slice(start,start+n).join(''));
      const k=labels.get(name) || (n>1 && labels.get(name.replace(maker,'')));
      if (!k) continue;
      if (n<parts.length) {
        const on=start>1 && /^(?:on|for|the|my)$/i.test(parts[start-1]);
        // A number is the title's: Mario 64.
        const digits=/^\d+$/.test(name);
        // "Xbox Halo" and "Combat 2600" can be either: the title is read as typed, and a match on that console counts too.
        if ((!start && titleStarts.has(name)) || (digits && name!=='64')) {
          const rest=parts.filter((_,i)=>i<start || i>=start+n).join(' ');
          also ||= memorySearch(rest+' '+systems.find(s=>s.key===k)?.label,systems);
        }
        if (digits || (!on && (titleWords.has(name) || (name==='odyssey2' && start))) || (!start && titleStarts.has(name))) continue;
      }
      platform=k;
      parts.splice(start,n);
      // "Super Metroid on SNES", "Sonic for my Game Gear"
      if (start && parts.length>1) parts=parts.join(' ').replace(/\s+(?:on|for)(?:\s+(?:the|my|an?))?$/i,'').split(' ');
      break;
    }
  }
  // "NDS Super Mario 64 DS": the console is named in front too, and the DS at the end can be the title's.
  for (let n=Math.min(4,parts.length-1);n>0 && platform;n--) {
    if (labels.get(memoryKey(parts.slice(0,n).join('')))!==platform || titleStarts.has(memoryKey(parts.slice(0,n).join('')))) continue;
    parts.splice(0,n);
    break;
  }
  const title=parts.join(' ');
  const needle=memoryKey(title);
  const numberWords={two:'2',three:'3',four:'4',five:'5',six:'6',seven:'7',eight:'8',nine:'9'};
  const spoken=title.replace(/\bsixty[ -]four$/i,'64').replace(/\s(two|three|four|five|six|seven|eight|nine)$/i,(_,n)=>' '+numberWords[n.toLowerCase()]);
  const terms=words(spoken.replace(/\b(ff|gta|mgs|thps|oot)(?=\b|\d)/gi,s=>short[s.toLowerCase()]+' '));
  const alternatives=searchNames(title,terms);
  const numbered=terms.some(t=>/^\d+$/.test(t));
  const test=g=>{
    // "Star Wars Arcade" and "Atari Coll" are titles.
    if (memoryKey(g.title)===memoryKey(raw) || (platform && title && !numbered && memoryKey(g.title).startsWith(memoryKey(raw)))) return true;
    if (also?.platform && also.test(g)) return true;
    if (platform && g.platform!==platform) return false;
    if (!needle) return !!platform && !title;
    if (alternatives.has(memoryKey(g.title))) return true;
    return [g.title,...(g.aliases || [])].some(s=>{
      const name=memoryKey(s);
      if (name===needle || (!numbered && !/\d/.test(needle) && name.includes(needle))) return true;
      const tokens=words(s);
      return terms.length>0 && terms.every(t=>tokens.some(w=>/^\d+$/.test(t) ? w===t : w.includes(t)) ||
        (!numbered && t.length>=5 && name.includes(t)));
    });
  };
  // Recognition cues belong only to browsing. A hint never identifies a
  // saved copy, an achievement or a release date.
  const clues = terms.filter(t=>t.length>2 && !['and','the','with','from','for','was','you','that','where'].includes(t));
  const clue = g => {
    if (!clues.length || !g.cue || (platform && g.platform!==platform) || numbered || /\d/.test(title)) return false;
    const tokens = words(g.cue);
    return clues.every(t=>tokens.some(w=>w===t || (t.length>=4 && w.startsWith(t))));
  };
  return {platform,title,test,clue};
}

// Match titles before recognition cues. If a title isn't on the current
// system, show the other systems' actual cards without requiring another tap.
// A year filter or a system typed as part of the query is an explicit limit.
export function memoryShelf({items, owned, match, platform, year, by, focused=false, query='', remote=[]}) {
  const searching = !!memoryKey(query);
  const fits = g => !year || (by ? g.year <= Number(year) : g.year === Number(year));
  const scope = focused ? platform : match.platform || platform;
  const inScope = g => scope === 'all' || g.platform === scope;
  const direct = g => focused ? g.title===query : match.test(g);
  const pool = items.filter(g => fits(g) && (searching || !g.possible?.length));
  const local = pool.filter(g => inScope(g) && (!searching || direct(g)));
  const have = searching ? owned.filter(g => fits(g) && inScope(g) && direct(g)) : [];
  // A direct title on the requested system also counts when it came
  // from the provider. Do not mix in a clue from a different machine.
  const directHit = searching && remote.some(g=>fits(g) && inScope(g) && direct(g));
  const elsewhere = searching && !directHit && !focused && !year && !match.platform && platform!=='all' && !local.length && !have.length;
  const hits = elsewhere ? pool.filter(direct) : local;
  const found = elsewhere ? owned.filter(direct) : have;
  const tryClues = searching && !directHit && !focused && !hits.length && !found.length;
  const choices = tryClues ? pool.filter(g => (elsewhere || inScope(g)) && match.clue(g)) : hits;
  const fromClues = tryClues && choices.length>0;
  if (searching) {
    const k = memoryKey(match.title);
    const rank = g => memoryKey(g.title)===k ? 0 : (g.aliases || []).some(a=>memoryKey(a)===k) ? 1 : 2;
    choices.sort((a,b) => rank(a)-rank(b) || a.year-b.year);
  } else if (by && year) choices.sort((a,b)=>b.year-a.year);
  else if (platform==='all') {
    // Deal a mix of consoles instead of showing every game from one first.
    const lanes = new Map();
    for (const g of choices) {
      if (!lanes.has(g.platform)) lanes.set(g.platform,[]);
      lanes.get(g.platform).push(g);
    }
    choices.length=0;
    for (let i=0; lanes.size; i++) for (const [id,lane] of lanes) {
      if (i>=lane.length) lanes.delete(id);
      else choices.push(lane[i]);
    }
  }
  return { choices, found, elsewhere, fromClues };
}

// A player can recognize a period by what else was out, even when they
// cannot recall a date. Only the option label changes. The value stays
// a year explicitly chosen by the player.
export function memoryYearHints(game,items,owned) {
  const hints = new Map();
  const same = other => other.platform===game.platform && other.title!==game.title && !other.hidden;
  const eligible = year => Number.isInteger(year) && year>game.year;
  for (const other of [...items,...owned]) {
    if (!same(other) || !eligible(other.year) || hints.has(other.year)) continue;
    hints.set(other.year,other.title+' came out');
  }
  for (const other of owned) {
    if (same(other) && eligible(other.played_year) && other.played_year>=other.year)
      hints.set(other.played_year,'You played '+(other.library_title || other.title));
  }
  return hints;
}

// RetroAchievements files a leading article at the end ("Legend of Zelda, The - Ocarina of Time")
// and joins regional names with " | ". Read each name with the article back in front.
// Tagged sets (~Hack~, ~Homebrew~, [Subset - ...]) are other games and never match.
function retroTitles(title) {
  if (/^~|\[subset/i.test(title)) return [title];
  return [title, ...title.split(' | ')].map(t => t.replace(/^(.+?), (The|A|An)\b(?=\s*(?:[:\-–]|$))/i, '$2 $1'));
}

export function retroClues(input, games, labels = null) {
  const results = Array.isArray(input) ? input : input?.Results;
  if (!Array.isArray(results) || results.length > 10000 ||
      (results.length && !results.some(row => typeof row?.ConsoleName === 'string' && typeof row.Title === 'string'))) {
    throw new Error('Choose a RetroAchievements User Completion Progress JSON file.');
  }
  const consoles = new Map(Object.entries(labels || {}).flatMap(([k,v])=>[[memoryKey(v),k],[memoryKey(k),k]]));
  Object.entries({ nintendo64:'n64', nintendogamecube:'gamecube', gamecube:'gamecube', n64:'n64', playstation:'ps1', playstationportable:'psp', megadrive:'genesis', segagenesis:'genesis', genesismegadrive:'genesis', mastersystem:'sms', segasaturn:'saturn', segadreamcast:'dreamcast', famicom:'nes', superfamicom:'snes', atari2600:'atari2600', pcengine:'tg16', turbografx16:'tg16', pcenginecd:'tg16', turbografxcd:'tg16', pcenginecdturbografxcd:'tg16', pcengineturbografx16:'tg16', atarijaguarcd:'jaguar', neogeocd:'neogeo', neogeopocketcolor:'ngp', '32x':'sega32x', sega32x:'sega32x', '3dointeractivemultiplayer':'3do', magnavoxodyssey2:'odyssey2', nintendodsi:'nds', wonderswancolor:'wonderswan', msx2:'msx', 'supernintendoentertainmentsystem':'snes', nintendoentertainmentsystem:'nes', xbox:'xbox_og' }).forEach(([k,v]) => consoles.set(k,v));
  const names = new Map();
  for (const game of games) for (const name of [game.title, ...game.aliases]) {
    const normalized = memoryKey(name);
    if (!/[\p{Letter}\p{Number}]/u.test(normalized)) continue;
    const id = game.platform + ':' + normalized;
    // Shared aliases cannot identify a release. Keep the ambiguity even
    // if the same alias recurs in a later result.
    names.set(id, names.has(id) && names.get(id) !== game ? null : game);
  }
  const matches = new Map();
  for (const r of results) {
    if (typeof r?.Title !== 'string' || typeof r.ConsoleName !== 'string') continue;
    // RetroAchievements names some consoles by two names ("SNES/Super Famicom", "NES/Famicom").
    const platform = [r.ConsoleName, ...r.ConsoleName.split('/')].map(memoryKey).map(c => consoles.get(c)).find(Boolean);
    if (!platform) continue;
    // A name shared by two games (null) withholds the badge, whichever spelling found it.
    const found = retroTitles(r.Title).map(t => names.get(platform + ':' + memoryKey(t))).filter(x => x !== undefined);
    const game = found.includes(null) || new Set(found).size!==1 ? null : found[0];
    if (!game) continue;
    const title = labels ? platform + ':' + game.title : game.title;
    const beaten = ['beaten', 'beaten-softcore', 'beaten-hardcore', 'mastered', 'completed'].includes(r.HighestAwardKind);
    if (beaten) matches.set(title, 'Beaten on RetroAchievements');
    else if (r.NumAwarded > 0 && !matches.has(title)) matches.set(title, 'RetroAchievements progress');
  }
  return matches;
}

// The days a remembered play's hours are spread over, or null when they get no dates (dateMemory on
// the server). A year is spread whole unless a part of it is chosen. Play in the year a game came
// out starts on its launch day, where that is known. Only from a launch day do many hours run on:
// two days for each hour, two years at most (launchPlayEnd), and never past a last year that was
// chosen (until: the launch year itself means "no later than that year") or a finish already dated
// (finishBy). A year or a part of one that was chosen keeps all its hours.

export function memoryWindow(game, year, minutes, now = new Date(), until = null, part = null, finishBy = null) {
  year = Number(year);
  if (!year || part==='gift' || (!(minutes > 0) && !fixedPart(part))) return null;
  const range = periodBounds(part,year,game.release_on);
  if (part && !validPart(part,year,game.release_on,Number(now))) return null;
  const launch = year === game.year && !!game.release_on;
  let start = range ? new Date(range.start) : new Date(year,0,1);
  if (launch && new Date(game.release_on+'T00:00:00') > start) start = new Date(game.release_on+'T00:00:00');
  until = Number(until) > year || (launch && Number(until) === year) ? Number(until) : null;
  const last = range && !until ? new Date(range.end) : new Date(until || year,12,1,0,0,0,-1);
  let end = last;
  if (launch && !until && !range) {
    const d = new Date(start);
    d.setDate(d.getDate() + Math.min(730,Math.ceil(minutes/30)));
    d.setMilliseconds(-1);
    if (d > end) end = d;
    const stop = Number(finishBy) >= year ? new Date(Number(finishBy)+1,0,1,0,0,0,-1) : null;
    if (stop && end > stop) end = stop > last ? stop : last;
  }
  const whole = !launch && !range && !until;
  // (ran: the hours left the year they began in, with nobody having chosen a last year)
  return { start, end:end > now ? now : end, whole, until, open:end > now, ran:end > last };
}
const month = d => d.toLocaleDateString('en-US',{month:'short',year:'numeric'});
export const memoryMonth = month;
/** "from Dec 2001 to May 2002", "across 2003": where the hours go, in words. */
export function memorySpan(w, year) {
  if (w.whole) return 'across '+year+(w.open ? ' so far' : '');
  const from = w.start.getMonth() || w.start.getDate() > 1 ? month(w.start) : year;
  if (!w.open && from !== year && (w.until || w.end.getFullYear()) === w.start.getFullYear()) {
    // (inside one year: "in Dec 2001", "from Mar 2001 to the end of 2001", "from Sep 1996 to Dec 1996")
    if (month(w.start) === month(w.end)) return 'in '+month(w.start);
    return 'from '+from+' to '+(w.until ? 'the end of '+w.until : month(w.end));
  }
  return 'from '+from+' to '+(w.open ? 'today' : w.until || month(w.end));
}

/** The last year of a play: the year it began, or the later year it ran until. */
export const lastYear = (year,until) => year && Number(until) > Number(year) ? until : year;
// The year someone played and the year they finished can be different.
const milestone = {beaten:'beat it',completed:'got 100%',dropped:'stopped playing'};
export function yearQuestion(status,year) {
  return year && Object.hasOwn(milestone,status) ? 'I '+milestone[status]+' in '+Number(year) : '';
}
/** "When did you beat it?": asked where a play covers more than one year. */
export const finishQuestion = status => ({beaten:'When did you beat it?',completed:'When did you get 100%?',dropped:'When did you stop playing?'})[status] || '';
/**
 * The year a remembered play's result is dated in. It follows the play: the year it was played in,
 * if the estimated window crosses New Year, the player chooses the finish year. Otherwise use the play year unless
 * the player says otherwise (finish: '' is "not sure", a year is their own answer). A play that
 * covers several years by the player's own word (a last year, or playing on after the ending) lets
 * them choose among those years, and playing on after the ending leaves it open until they do.
 * Returns { years, choose, value } (value null: no date), or null where there is nothing to date.
 */
export function memoryFinish({ game, status, kept, year, until, part, hours, finish }, now = new Date()) {
  const first = Number(year);
  if (!first || part==='gift' || !Object.hasOwn(milestone,status)) return null;
  const minutes = Math.round(Number(hours)*60);
  const w = memoryWindow(game,first,Number.isFinite(minutes) ? minutes : 0,now,until,part);
  const said = Number(until) > first;
  const last = w ? w.end.getFullYear() : said ? Number(until) : first;
  const choose = last > first;
  const years = choose ? Array.from({length:last-first+1},(_,i)=>first+i) : [last];
  const usual = fixedPart(part) || choose && (!said || (kept && status !== 'dropped')) ? null : last;
  const own = finish == null || finish === '' ? null : Number(finish);
  return { years, choose, value:finish === '' ? null : years.includes(own) ? own : usual };
}
export function yearAnswer(status,year,confirmed) {
  return yearQuestion(status,year) ? {status_year:confirmed ? Number(year) : null} : {};
}
export function yearSummary(row) {
  if (row.status_year === undefined) return '';
  if (row.status_year !== null) return 'You '+milestone[row.status]+' in '+row.status_year+'.';
  return row.status==='dropped' ? 'Stop date unknown.' : 'Finish date unknown.';
}

export function memoryRows(picks) {
  return Array.from(picks.values(), (pick, pickIndex) => {
    const gift=pick.playYear ? Number(pick.year) : null;
    if (pick.playYear) {
      const {game,part,year}=pick;
      if (part!=='gift' || !year || !(Number(pick.playYear)>Number(year)) || !validPart('gift',year,game.release_on))
        throw Object.assign(new Error('Choose when you started playing '+game.title+'.'),{pickIndex,field:'[data-part]'});
      // Keep the gift as a clue. Only the later play year reaches the calendar.
      pick={...pick,part:'',year:pick.playYear,playYear:'',finish:''};
    }
    const { game, status, kept, year, until, part, hours, invalid, separate } = pick;
    const finish = memoryFinish(pick);
    if (part && (!validPart(part,year,game.release_on) || (fixedPart(part) && until)))
      throw Object.assign(new Error('Check the period for '+game.title+'. It must be after release and before today.'),{pickIndex,field:'[data-part]'});
    if (game.possible?.length && !separate)
      throw Object.assign(new Error('Check whether '+game.title+' is a different copy.'),{pickIndex,field:'[data-separate]'});
    const minutes = hours === '' ? null : Math.round(Number(hours) * 60);
    if (invalid || (minutes !== null && (!Number.isFinite(minutes) || minutes < 1 || minutes > 10000000))) {
      throw Object.assign(new Error('Check your hours for ' + game.title + ' or leave them blank.'),{pickIndex});
    }
    return { title: game.title, ...(gift ? {gift_year:gift} : {}), ...(game.possible?.length ? {confirm_separate:game.possible.map(g=>g.id)} : {}), ...(game.same ? {same_game:separate ? false : game.same.id} : {}), ...('release_on' in game ? {release_on:game.release_on,also_on:game.also_on || []} : {}), ...(game.igdb_id ? {igdb_id:game.igdb_id,release_year:game.year} : {}), platform: game.platform, status, ...(finish ? {status_year:finish.value} : {}), ...(Number(pick.rating) > 0 ? {rating:Number(pick.rating)} : {}), ...(kept && ['beaten','completed'].includes(status) ? {kept_playing:true} : {}), year: year ? Number(year) : null, ...(year && Number(until) >= Number(year) ? {until:Number(until)} : {}), ...(knownPart(part) ? {part} : {}), minutes };
  });
}

// Only system names and positions go into the device bookmark. Never accept
// a title, draft, answer, or release date from storage as library evidence.
export function memorySystems(systems, input) {
  const allowed = new Set(systems.map(s=>s.key));
  const ids = Array.isArray(input?.ids) ? [...new Set(input.ids.filter(id=>allowed.has(id)))] : [];
  const active = ids.includes(input?.active) ? input.active : ids[0];
  const positions = Object.fromEntries(ids.map(id=>{
    const n = input?.positions?.[id];
    return [id,Number.isSafeInteger(n) && n>=0 && n<1000 ? n : 0];
  }));
  return {ids,active,positions};
}

export function consoleMatches(system, text) {
  const names = [...aliasesOf(system),system.family,system.family+' '+system.label].map(memoryKey);
  const phrase=memoryKey(text);
  return names.some(n=>n.includes(phrase)) || text.trim().split(/\s+/).map(memoryKey).every(term=>names.some(t=>t.includes(term)));
}

// Resolve an exact hardware name before searching fragments. A family
// such as "Xbox" still shows all of its generations. Do not select an
// ambiguous model when somebody pastes a list.
export function consoleResults(systems,text) {
  const parts=text.split(/[,;\n]/).map(x=>x.trim()).filter(Boolean);
  if (!parts.length) return {matches:systems,exact:[],unresolved:[]};
  const exact=new Set(), matches=new Set(), unresolved=[];
  for (const part of parts) {
    const clean=part.replace(/^(?:the|my)\s+/i,'');
    const term=memoryKey(clean);
    const family=['nintendo','playstation','ps','sony','sonyplaystation','xbox','microsoftxbox','sega','atari','gameboy','nintendogameboy'].includes(term);
    const brand=term.match(/^(sony|microsoft|nintendo|sega|atari)(.+)$/);
    const direct=family || !term ? [] : systems.filter(s=>{
      const names=aliasesOf(s).map(memoryKey);
      if (names.includes(term)) return true;
      // Only expand a maker for hardware from that maker, never "Sony NES".
      const makerKey=brand && ({sony:'playstation',microsoft:'xbox'}[brand[1]] || brand[1]);
      return brand && memoryKey(s.family).startsWith(makerKey) && names.includes(brand[2]);
    });
    const found=direct.length ? direct : systems.filter(s=>term==='ps' || term==='sony' || term==='sonyplaystation' ? s.family==='PlayStation' :
      term==='gameboy' || term==='nintendogameboy' ? ['gb','gbc','gba'].includes(s.key) :
      term==='microsoftxbox' ? s.family==='Xbox' : !!term && consoleMatches(s,clean));
    if (direct.length===1) exact.add(direct[0].key);
    else unresolved.push(part);
    for (const sys of found) matches.add(sys);
  }
  return {matches:[...matches],exact:[...exact],unresolved};
}

// Only propose spelling corrections after title and clue searches failed.
// The player must select one before a card appears. Never use spelling
// distance to identify a copy, a sequel or a saved game.
export function memorySpelling(title,items) {
  const terms=words(title);
  if (terms.length>10 || !terms.some(t=>t.length>=4 && !/\d/.test(t))) return [];
  function near(a,b) {
    if (a===b) return true;
    if (Math.min(a.length,b.length)<(terms.length>1?3:4) || Math.abs(a.length-b.length)>1 || /\d/.test(a+b)) return false;
    if (b.length>a.length) [a,b]=[b,a];
    let i=0;
    while (a[i]===b[i]) i++;
    if (a.length!==b.length) return a.slice(i+1)===b.slice(i);
    if (a.slice(i+1)===b.slice(i+1)) return true;
    // Adjacent keys swapped, or one letter typed a character too late.
    let j=a.length-1;
    while (a[j]===b[j]) j--;
    return j-i<=2 && (a[i]+a.slice(i+1,j+1)===b[j]+b.slice(i,j) ||
      b[i]+b.slice(i+1,j+1)===a[j]+a.slice(i,j));
  }
  const names=new Set();
  for (const g of items) {
    if (g.hidden) continue;
    for (const name of [g.title,...(g.aliases || [])]) {
      const tokens=words(name);
      let errors=0;
      if (terms.every(t=>tokens.includes(t) || (++errors===1 && tokens.some(w=>near(t,w)))) && errors===1) {
        names.add(g.title);
        break;
      }
    }
    if (names.size===3) break;
  }
  return [...names];
}

// Lead with recognizable titles within the group. These are editorial
// starting points, never a popularity score or evidence someone played.
const openers = ['Super Mario 64','Golden Sun','Golden Sun: The Lost Age','GoldenEye 007',
  'Super Smash Bros. Melee','The Legend of Zelda: Ocarina of Time','Super Mario Bros.',
  'Super Mario World','Sonic the Hedgehog','Final Fantasy VII','Halo: Combat Evolved',
  'Mario Kart 64','Super Metroid','Metroid Prime','Crash Bandicoot','Wii Sports',
  'Pokémon Red Version','Mario Kart DS','The Legend of Zelda: Breath of the Wild','Tetris'];
const position = g=>openers.includes(g.title) ? openers.indexOf(g.title) : openers.length;

// The same six releases share a page before and after a save. Already
// recorded games reserve their place, but are never offered for re-entry.
export const memorySlot = g=>g.platform+':'+g.year+':'+memoryKey(g.title);
export function memoryGroups(platform, items, owned) {
  const missing = items.filter(g=>g.platform===platform && !g.possible?.length && !g.hidden);
  const slots = new Map(missing.map(g=>[memorySlot(g),g]));
  const known = new Set();
  for (const g of owned) {
    if (g.platform!==platform || g.hidden) continue;
    slots.set(memorySlot(g),g);
    known.add(memorySlot(g));
  }
  const games = [...slots.values()].sort((a,b)=>a.year-b.year || (a.title<b.title ? -1 : a.title>b.title ? 1 : 0));
  const groups = [];
  for (let i=0; i<games.length; i+=6) {
    const set = games.slice(i,i+6);
    const first = set[0].year, last = set.at(-1).year;
    groups.push({years:first===last ? String(first) : first+'–'+last,
      games:set.filter(g=>!known.has(memorySlot(g))).sort((a,b)=>position(a)-position(b))});
  }
  return groups;
}

// Bookmarks refer to stable groups of releases. Keep their indexes, but
// don't send a returning player through pages containing only saved games.
export function memoryPage(groups,at,step=0) {
  const i=Math.min(Math.max(0,Number.isSafeInteger(at) ? at : 0),Math.max(0,groups.length-1));
  if (!step && groups[i]?.games.length) return i;
  if (step>=0) for (let n=i+1;n<groups.length;n++) if (groups[n].games.length) return n;
  if (step<=0) for (let n=i-1;n>=0;n--) if (groups[n].games.length) return n;
  return step ? -1 : 0;
}

// A late catalog reply may add a jacket to a particular release. It must
// not change a selected copy, swap editions or reorder the player's page.
export function memoryArtwork(game, records) {
  if (game.igdb_id) return game;
  const matches = records.filter(r=>memorySlot(r)===memorySlot(game) && !r.possible?.length &&
    (!r.release_on || !game.release_on || r.release_on===game.release_on));
  if (matches.length!==1) return game;
  const hit = matches[0];
  // Before a pick, the exact same release can also supply the known
  // launch day and story time. These travel with its verified provider ID.
  if (hit.title===game.title && hit.igdb_id && (!game.release_on || hit.release_on===game.release_on) &&
      ((!game.release_on && hit.release_on) || (!game.hours && hit.hours) || hit.extra_minutes || hit.complete_minutes))
    return {...hit,cue:game.cue || hit.cue,hours:hit.hours || game.hours};
  return hit.cover_url ? {...game,cover_url:hit.cover_url} : game;
}

// One clear prompt at a time. Keep other hardware, the current page and
// uncertain copies out. A shared word or a similar cover is not a series.
export function memoryConnections({ids,items,owned,selected,visible,later,skipped}) {
  const onList = new Set(ids);
  const busy = new Set([...visible,...selected,...owned].map(memorySlot));
  const index = new Map(items.map(g=>[memorySlot(g),g]));
  const sources = [...selected].reverse().map(g=>index.get(memorySlot(g))).concat(owned);
  const seen = new Set();
  for (const source of sources) {
    if (!source?.series || source.hidden || !onList.has(source.platform) || seen.has(source.series)) continue;
    seen.add(source.series);
    const games = items.filter(g=>g.series===source.series && onList.has(g.platform) &&
      !g.hidden && !g.possible?.length && !busy.has(memorySlot(g)) && !later.has(memorySlot(g)) &&
      !skipped.has(memorySlot(g)) && memoryKey(g.title)!==memoryKey(source.title));
    if (!games.length) continue;
    const near = g=>Math.abs(g.year-source.year);
    games.sort((a,b)=>near(a)-near(b));
    return {source,games:games.slice(0,3)};
  }
  return null;
}

// Extra releases come from the same paged lookup as ordinary browsing.
// Keep provider order and IDs. Leave possible duplicate copies to Search,
// where the full comparison and separate-copy confirmation are available.
export function memoryExtras(platform, builtIn, batches) {
  const names = new Set(), ids = new Set(), groups = [];
  const keys = g=>[g.title,...(g.aliases || [])].map(memoryKey).filter(Boolean).map(t=>g.year+':'+t);
  for (const g of builtIn) if (g.platform===platform) keys(g).forEach(t=>names.add(t));
  // Finish a partial set at the end of each response. A second page
  // must never backfill a set that the player already moved past.
  for (const records of batches) {
    const games = [];
    for (const game of records) {
      if (game.platform!==platform || !game.igdb_id || ids.has(game.igdb_id) || game.hidden || game.possible?.length) continue;
      const same = keys(game);
      if (same.some(t=>names.has(t))) continue;
      ids.add(game.igdb_id);
      same.forEach(t=>names.add(t));
      games.push(game);
    }
    // Keep a saved release's space in the original set. Filtering it
    // earlier would pull the next unseen game back onto a previous page.
    for (let i=0;i<games.length;i+=6) groups.push({extra:true,games:games.slice(i,i+6).filter(g=>!g.unavailable)});
  }
  return groups;
}

// The guides are available choices, never minutes silently added to a pick.
export function memoryGuides(game) {
  const values = String(game.hours || '').match(/^(\d+(?:\.\d+)?)(?:\s*[–-]\s*(\d+(?:\.\d+)?))?$/);
  const first=Number(values?.[1]), last=Number(values?.[2] || first);
  const story=game.story_minutes ?? (first>0 && last>=first ? Math.round((first+last)*30) : null);
  const sane=(time,cap)=>Number.isSafeInteger(time) && time>0 && time<=cap*60;
  const main=sane(story,200) ? story : null;
  const extra=sane(game.extra_minutes,400) && game.extra_minutes>main ? game.extra_minutes : null;
  const complete=sane(game.complete_minutes,1000) && game.complete_minutes>=Math.max(main || 0,extra || 0) ? game.complete_minutes : null;
  return {main,extra,complete};
}

// A routine describes the whole play, including the story. Approximate months
// use the mean calendar month. Round once, to the nearest recorded minute.
export function routineMinutes({times,minutes,length,unit}) {
  const positive = x=>/^[1-9]\d{0,5}$/.test(String(x));
  if (![times,minutes,length].every(positive) || !['weeks','months'].includes(unit)) return null;
  const weekly=Number(times)*Number(minutes);
  if (weekly>7*24*60 || Number(minutes)>1440) return null;
  const total=Math.round(weekly*Number(length)*(unit==='months' ? 365.2425/84 : 1));
  return total<=10000000 ? total : null;
}
