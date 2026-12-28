// "Played at release during the summer for 100 hours": a time you played a game, said in your own
// words, read into the plays the "Add past play" sheet adds. Rules, not a model: the
// words are few (consoles, seasons, years, hours, a dozen game words), so every phrase it knows is
// pinned by a test, the answer is the same every time, and it runs wherever Vestigo does (the web
// page, the iPhone app's own engine) with nothing leaving the device.
//
// No imports: the page loads it as it is, and the tests read it from Node.
//
// readPlayText(text, ctx) -> {
//   plays: [{ on: { platform, label, by } | null, from, to (YYYY-MM-DD) | null, minutes | null,
//             minutes_by, status | null, separate, why: [text] }],
//   asks: [{ kind: 'on' | 'year' | 'era' | 'days' | 'day', ... }]  (questions to answer before saving),
//   warn: [text], marks: [{ start, end, kind }] (the words used), unused: [word],
// }
// `by` says where a value came from: 'said' (you typed it) or a guess ('only', 'copy', 'launch',
// 'vague', 'answer'). A guess is never saved as if you said it: the sheet shows which parts are its.
//
// ctx = { today: 'YYYY-MM-DD', release: ms | ISO | null (IGDB's first release), releasedOn:
//   [IGDB platform names], copyOn: a console name (your copy's) | null, platforms: [{ platform,
//   label, aliases }] (GET /playthroughs/platforms), eras: [{ name, from, to }] (your own),
//   south: true below the equator (seasons flip), anchors: { beat, first, last, sequel } (days you
//   played it, beat it, the sequel came out: "a little after beating it"), answers: { on, year, days,
//   day: { '5/6/2023': 'YYYY-MM-DD' }, eras: { name: { from, to } }, anchors: { beat: 'YYYY-MM' } }, app: the app's name (brand.js) }

const DAYMS = 86400000;
const pad = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
const parts = (s) => s.split('-').map(Number);
const addDays = (s, n) => { const [y, m, d] = parts(s); return ymd(y, m, d + n); };
const addMonths = (s, n) => { const [y, m, d] = parts(s); const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate(); return ymd(y, m + n, Math.min(d, last)); };
const lastOf = (y, m) => ymd(y, m + 1, 0);
const yearOf = (s) => Number(s.slice(0, 4));
const days = (a, b) => Math.round((Date.UTC(...ymdArgs(b)) - Date.UTC(...ymdArgs(a))) / DAYMS) + 1;
function ymdArgs(s) { const [y, m, d] = parts(s); return [y, m - 1, d]; }
const maxS = (a, b) => (a > b ? a : b);
const minS = (a, b) => (a < b ? a : b);
const dayOf = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const t = typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "29 Jun 1998" */
export const dayWords = (s) => { const [y, m, d] = parts(s); return `${d} ${MONTHS[m - 1].slice(0, 3)} ${y}`; };
/**
 * A month typed by hand, as "2004-06": Firefox, and Safari on a Mac, have no month field and show a plain
 * box instead. Reads "June 2004", "jun 2004", "6/2004" and "2004-06". '' = nothing typed, null = not a month.
 */
export function readMonth(text) {
  const words = String(text || '').toLowerCase().match(/[a-z]+|\d+/g) || [];
  if (!words.length) return String(text || '').trim() ? null : '';
  const year = words.find((w) => /^(19|20)\d\d$/.test(w));
  const [m, more] = words.filter((w) => w !== year);
  if (!year || !m || more) return null;
  const n = /^\d{1,2}$/.test(m) ? Number(m) : m.length >= 3 ? MONTHS.findIndex((x) => x.toLowerCase().startsWith(m)) + 1 : 0;
  return n >= 1 && n <= 12 ? `${year}-${String(n).padStart(2, '0')}` : null;
}

// ---------------------------------------------------------------------------------------------
// words
// ---------------------------------------------------------------------------------------------
const NUMW = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, 'a hundred': 100, 'a couple': 2, 'a couple of': 2, couple: 2, 'a few': 3, few: 3, several: 5, dozens: 30, 'dozens of': 30, hundreds: 200, 'hundreds of': 200, 'a dozen': 12, dozen: 12 };
const VAGUE = new Set(['a couple', 'a couple of', 'couple', 'a few', 'few', 'several', 'dozens', 'dozens of', 'hundreds', 'hundreds of']);
const ONES = 'one|two|three|four|five|six|seven|eight|nine';
const TEENS = 'ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen';
const TENS = 'twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const UNDER100 = `(?:(?:${TENS})(?:[- ](?:${ONES}))?|${TEENS}|${ONES})`;
// numbers of several words come first, or "twenty-five hours" would be read as five
const COMPOUND = `(?:(?:(?:a\\s+)?couple(?:\\s+of)?|(?:a\\s+)?few|several)\\s+hundred|(?:a|${UNDER100})\\s+thousand|(?:a|${ONES})\\s+hundred(?:\\s+(?:and\\s+)?${UNDER100})?|hundred\\s+(?:and\\s+)?${UNDER100}|(?:${TENS})[- ](?:${ONES}))`;
const NUMRE = `(\\d[\\d,]*(?:\\.\\d+)?(?:k|\\s*thousand)?|${COMPOUND}|a hundred|a couple of|a couple|couple|a few|few|several|dozens of|dozens|hundreds of|hundreds|a dozen|dozen|an|a|${ONES}|${TEENS}|${TENS}|hundred)`;
/** "a hundred and fifty", "twenty-five", "two thousand": the words added up. */
const wordNum = (w) => {
  let sum = 0; let n = 0;
  for (const x of w.replace(/\b(?:and|of)\b/g, ' ').replace(/\ba (?=couple|few)/g, '').split(/[\s-]+/).filter(Boolean)) {
    if (x === 'hundred') n = (n || 1) * 100;
    else if (x === 'thousand') { sum += (n || 1) * 1000; n = 0; } else if (Object.hasOwn(NUMW, x)) n += NUMW[x];
    else return undefined;
  }
  return sum + n;
};
const isVague = (w) => VAGUE.has(w) || /\b(?:couple|few|several)\b/.test(w);
// "1,234" is a thousand and more; "1,5" and "2,25" (one or two digits after the comma) are a decimal comma: 1.5, 2.25
const num = (w) => {
  if (!/^\d/.test(w)) return NUMW[w] ?? wordNum(w);
  const d = w.replace(/\s*(?:k|thousand)$/, '');
  return Number(/^\d+,\d{1,2}$/.test(d) ? d.replace(',', '.') : d.replace(/,/g, '')) * (d === w ? 1 : 1000);
};
const MONRE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const monOf = (w) => MON.indexOf(w.slice(0, 3)) + 1;
const YRE = "(\\d{4}|'\\d{2})";
// a year right after a month, season or holiday may be bare: "summer 98", "March 04"
const YRE2 = "(\\d{4}|'?\\d{2})";
const yr = (w, today) => {
  if (!w) return null;
  if (w[0] === "'" || w.length === 2) { const n = Number(w.replace("'", '')); const now = yearOf(today) % 100; return n <= now ? 2000 + n : 1900 + n; }
  return Number(w);
};
const FILLER = new Set(('i ive i\'ve id i\'d we me my mine it its it\'s the a an and or of for to in on at during about around roughly approximately approx maybe probably like ' +
  'played play playing plays was were is when back then over game this that whole all mostly just got had did do spent put into total altogether time times ' +
  'think guess some lot lots really so very least once first really pretty much basically straight solid good easily well over under than more less ' +
  'since started start finished-up up through thru from til till until while also too ~ + , . ! ? - – —').split(/\s+/));

// life stretches: a phrase, the era name it is asked as, and the names an era of yours may have for it
const LIFE = [
  { re: /\b(?:in|during|at|through|while in|when i was in|back in)?\s*(?:college|university|uni)\b/, name: 'College', names: ['college', 'university', 'uni'] },
  { re: /\b(?:in|during|through|while in|when i was in|back in)?\s*grad(?:uate)? school\b/, name: 'Grad school', names: ['grad school', 'graduate school'] },
  { re: /\b(?:in|during|through|while in|when i was in|back in)?\s*(?:high ?school)\b/, name: 'High school', names: ['high school', 'highschool'] },
  { re: /\b(?:in|during|through|while in|when i was in|back in)?\s*(?:middle school|junior high)\b/, name: 'Middle school', names: ['middle school', 'junior high'] },
  { re: /\b(?:in|during|through|while in|when i was in|back in)?\s*(?:elementary school|grade school|primary school)\b/, name: 'Elementary school', names: ['elementary school', 'grade school', 'primary school'] },
  { re: /\b(?:as a (?:kid|child)|when i was (?:a )?(?:kid|little|young|a child)|growing up|in my childhood)\b/, name: 'Childhood', names: ['childhood', 'kid', 'growing up'] },
  { re: /\b(?:as a teen(?:ager)?|in my teens|when i was a teen(?:ager)?)\b/, name: 'Teens', names: ['teens', 'teenager'] },
  { re: /\bin my (twenties|thirties|forties)\b/, name: null, names: [] },
];

// the consoles and home computers beyond the best-known ones: the first and the last year with new games
const MORE = {
  odyssey: [1972, 1975], channelf: [1976, 1983], astrocade: [1978, 1983], odyssey2: [1979, 1984], intellivision: [1979, 1990], gamewatch: [1980, 1991],
  arcadia2001: [1982, 1984], colecovision: [1982, 1985], vectrex: [1982, 1984], atari5200: [1982, 1986], sg1000: [1983, 1987], atari7800: [1986, 1992], tg16: [1989, 1995],
  lynx: [1989, 1995], neogeo: [1990, 2004], gamegear: [1991, 1998], cdi: [1991, 1999], segacd: [1992, 1996], supervision: [1992, 1996], pico: [1994, 1998],
  cd32: [1993, 1995], '3do': [1993, 1996], jaguar: [1993, 1998], sega32x: [1994, 1996], pcfx: [1994, 1998], virtualboy: [1995, 1996], pippin: [1996, 1997],
  gamecom: [1997, 2000], ngp: [1999, 2001], wonderswan: [1999, 2004], nuon: [2000, 2003], pokemonmini: [2001, 2002], ngage: [2003, 2006], gizmondo: [2005, 2006],
  zeebo: [2009, 2011], ouya: [2013, 2015], stadia: [2019, 2023], evercade: [2020, null], playdate: [2022, null], appleii: [1977, 1993], trs80: [1977, 1991],
  atari8bit: [1979, 1992], vic20: [1981, 1985], ti99: [1981, 1984], bbcmicro: [1981, 1994], pc88: [1981, 1991], zxspectrum: [1982, 1992], c64: [1982, 1994],
  pc98: [1982, 2000], msx: [1983, 1995], amstradcpc: [1984, 1990], atarist: [1985, 1993], amiga: [1985, 1996], x68000: [1987, 1993], fmtowns: [1989, 1997],
  quest: [2019, null],
};
const moreYears = (i) => Object.fromEntries(Object.entries(MORE).filter(([, y]) => y[i]).map(([k, y]) => [k, y[i]]));
// consoles: launch years (a console that did not exist yet is never guessed) and IGDB's names
export const LAUNCH = { atari2600: 1977, nes: 1985, sms: 1986, gb: 1989, genesis: 1989, snes: 1991, ps1: 1995, saturn: 1995, n64: 1996, gbc: 1998, dreamcast: 1999, ps2: 2000, gba: 2001, gamecube: 2001, xbox_og: 2001, nds: 2004, psp: 2005, x360: 2005, ps3: 2006, wii: 2006, '3ds': 2011, vita: 2012, wiiu: 2012, ps4: 2013, xone: 2013, switch: 2017, ps5: 2020, xsx: 2020, switch2: 2025, ...moreYears(0) };
// the last year a console had new games (a game can't have come out on it after): a remaster's
// IGDB release (Banjo-Kazooie on Xbox 360, 2008) is not when it came out on the N64
const END = { atari2600: 1992, nes: 1995, sms: 1996, gb: 2003, genesis: 1998, snes: 1999, ps1: 2006, saturn: 2000, n64: 2002, gbc: 2003, dreamcast: 2002, ps2: 2013, gba: 2008, gamecube: 2007, xbox_og: 2008, nds: 2014, psp: 2014, x360: 2016, ps3: 2017, wii: 2013, '3ds': 2020, vita: 2019, wiiu: 2017, ...moreYears(1) };
export { END as CONSOLE_END };
/** The family a console's play is tracked in (an account syncs its family: Xbox, PlayStation, Switch, Steam). */
const FAM = (k) => (/^(?:x360|xone|xsx|xbox|xbox_og)$/.test(k) ? 'xbox' : /^(?:ps[1-5]|psp|vita|psn)$/.test(k) ? 'psn' : /^(?:switch2?|nintendo)$/.test(k) ? 'nintendo' : /^(?:steam|pc)$/.test(k) ? 'steam' : k);
/** Consoles that had games in a year, the best-known ones first, then newest first (what you may have played it on then). */
export const aliveIn = (y) => Object.keys(LAUNCH).filter((k) => LAUNCH[k] <= y && (!END[k] || END[k] >= y)).sort((a, b) => Object.hasOwn(MORE, a) - Object.hasOwn(MORE, b) || LAUNCH[b] - LAUNCH[a]);
const IGDB = { xbox: 'xbox_og', pcmicrosoftwindows: 'pc', nintendoentertainmentsystem: 'nes', familycomputer: 'nes', supernintendoentertainmentsystem: 'snes', supernesclassicedition: 'snes', segamegadrivegenesis: 'genesis', nintendogamecube: 'gamecube', segamastersystemmarkiii: 'sms', segasaturn: 'saturn', superfamicom: 'snes', dreamcast: 'dreamcast', xboxseriesxs: 'xsx', playstationvita: 'vita', playstationportable: 'psp', nintendoswitch2: 'switch2', ios: 'mobile', android: 'mobile' };
// names never taken for a console without "on" before them (they are common words, or too broad)
const BARE_NO = new Set(['switch', 'phone', 'mobile', 'arcade', 'other', 'unknown', 'elsewhere', 'computer', 'emulator', 'nintendo', 'mac', 'ds', 'gc', 'ns', 'pc', 'steam', 'xbox', 'playstation', 'ios', 'atari', 'windows',
  'quest', 'quest2', 'quest3', 'odyssey', 'odyssey2', 'pico', 'lynx', 'jaguar', 'spectrum', 'supervision', 'astrocade', 'fairchild', 'gg', 'vb', 'cpc', 'gen', 'md', 'pce', 'scd', 'wsc', 'adam']);
// a capitalised word after a console that is not part of its name ("on N64 In 1998")
const NOT_NAME = /^(?:in|for|at|on|during|from|and|with|back|the|then|about|around|over|until|til|till|when|while|as|after|before|since|every|each|summer|spring|fall|autumn|winter|christmas|xmas|thanksgiving|halloween|easter|jan\w*|feb\w*|mar\w*|apr\w*|may|june?|july?|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*|\d{1,3}h?|\d{4}|version|console|edition|copy|I)$/i;
const norm = (s) => String(s || '').toLowerCase().replace(/\([^)]*\)/g, (x) => (x.includes('windows') ? 'microsoftwindows' : '')).replace(/[^a-z0-9]+/g, '');

export function consoleIndex(platforms) {
  const idx = new Map();
  // a console's own key first: "xbox" is any Xbox, not "Xbox (original)" (whose label, less the brackets, reads "xbox")
  for (const p of platforms || []) idx.set(norm(p.platform), { platform: p.platform, label: p.label });
  for (const p of platforms || []) {
    const v = { platform: p.platform, label: p.label };
    for (const k of [p.platform, p.label, ...(p.aliases || [])]) { const n = norm(k); if (n && !idx.has(n)) idx.set(n, v); }
  }
  return idx;
}
const byKey = (idx, key) => { for (const v of idx.values()) if (v.platform === key) return v; return null; };
/**
 * A console you typed, or an IGDB platform name (igdb: IGDB's own names win, so its "Xbox" is the
 * original Xbox; a typed "Xbox" is any Xbox), as { platform, label }, or null.
 */
export function consoleOf(idx, name, igdb = false) {
  const n = norm(name);
  if (!n) return null;
  const fromIgdb = () => (IGDB[n] ? byKey(idx, IGDB[n]) || { platform: IGDB[n], label: name } : null);
  if (igdb && IGDB[n]) return fromIgdb();
  return idx.get(n) || idx.get(norm(String(name).replace(/\([^)]*\)/g, ''))) || fromIgdb();
}

// ---------------------------------------------------------------------------------------------
// the year's recurring stretches: seasons, holidays, a month with no year
// ---------------------------------------------------------------------------------------------
const SEASON = { spring: [3, 5], summer: [6, 8], fall: [9, 11], autumn: [9, 11], winter: [12, 2] };
const FLIP = { spring: 'fall', summer: 'winter', fall: 'spring', autumn: 'spring', winter: 'summer' };
function seasonIn(name, y, part, south) {
  const [a, b] = SEASON[south ? FLIP[name] : name];
  let from = ymd(y, a, 1); let to = b < a ? lastOf(y + 1, b) : lastOf(y, b);
  if (part === 'early') to = lastOf(...parts(from).slice(0, 2));
  if (part === 'late') from = ymd(...parts(to).slice(0, 2), 1);
  if (part === 'mid') { const m = parts(addMonths(from, 1)); from = ymd(m[0], m[1], 1); to = lastOf(m[0], m[1]); }
  return { from, to };
}
const thanksgiving = (y) => { const first = new Date(Date.UTC(y, 10, 1)).getUTCDay(); const d = 1 + ((4 - first + 7) % 7) + 21; return { from: ymd(y, 11, d), to: ymd(y, 11, d + 3) }; };
const HOLIDAY = {
  christmas: (y) => ({ from: ymd(y, 12, 20), to: ymd(y + 1, 1, 5) }),
  newyear: (y) => ({ from: ymd(y, 12, 31), to: ymd(y + 1, 1, 1) }),
  thanksgiving,
  springbreak: (y) => ({ from: ymd(y, 3, 8), to: ymd(y, 3, 22) }),
  halloween: (y) => ({ from: ymd(y, 10, 31), to: ymd(y, 10, 31) }),
};
const HOLIDAY_WORDS = { christmas: 'Christmas', newyear: 'New Year', thanksgiving: 'Thanksgiving', springbreak: 'spring break', halloween: 'Halloween' };

// ---------------------------------------------------------------------------------------------
// reading one part of the text ("summer 1998", "and again in 2008 on Xbox 360 for 20 hours")
// ---------------------------------------------------------------------------------------------
function readPart(seg, base, ctx, idx) {
  let w = seg.toLowerCase().replace(/[’‘]/g, "'");
  const marks = [];
  // a mark that takes in others ("on my brother's N64" around "my brother's") replaces them
  const mark = (start, end, kind) => { for (let i = marks.length - 1; i >= 0; i--) if (marks[i].start >= start && marks[i].end <= end) marks.splice(i, 1); marks.push({ start, end, kind }); };
  const take = (re, kind, fn) => {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    let m;
    const found = [];
    while ((m = g.exec(w))) { if (!m[0].trim()) { g.lastIndex++; continue; } found.push({ m, i: m.index }); }
    for (const { m, i } of found) {
      if (fn(m, i) === false) continue;
      // the words it used: never the spaces round them, nor words an earlier match took
      // ("in the summer late 90s": "late 90s", not across "the summer")
      let a = i; const b = i + m[0].length;
      for (const x of marks) if (x.start - base < b && x.end - base > a) a = Math.max(a, x.end - base);
      while (a < b && /\s/.test(w[a])) a++;
      let z = b; while (z > a && /\s/.test(w[z - 1])) z--;
      if (z > a) marks.push({ start: base + a, end: base + z, kind });
      w = w.slice(0, i) + ' '.repeat(m[0].length) + w.slice(i + m[0].length);
    }
  };
  const out = { endAt: null, rel: null, future: false, on: null, separate: false, status: null, minutes: null, minutes_by: null, rate: null, daysAsk: null, weekend: null, release: null, ranges: [], rec: [], every: false, eras: [], asks: [] };
  const today = ctx.today;
  const ty = yearOf(today);

  // when, tied to something you did: "a little after beating it", "right before I beat it",
  // "two months after the first time", "a while after it came out" (before the status words: here
  // "beating it" is a time, not how it went)
  {
    const AMT = `(right|just|shortly|soon|a little|a little bit|a bit|not long|a while|some time|sometime|a few months|a couple (?:of )?months|a few weeks|a couple (?:of )?weeks|(?:${NUMRE.slice(1, -1)})\\s+(?:days?|weeks?|months?|years?))`;
    const ANCHOR = '((?:i\\s+)?(?:first\\s+)?(?:beat(?:ing)?|finish(?:ed|ing)?|complet(?:ed|ing)|rolled the credits|rolling the credits|platinum(?:ed|ing)?|100%(?:ed|ing)?)(?:\\s+it)?(?:\\s+the first time)?'
      + '|(?:my\\s+|the\\s+)?first (?:play(?:through)?|time(?: i played(?: it)?)?|run)|i first played(?: it)?|i started(?: it)?|(?:the\\s+)?last time(?: i played(?: it)?)?'
      + '|(?:the\\s+)?sequel (?:came out|launched|was released)|the sequel'
      + '|(?:it|the game)\\s+(?:first\\s+)?(?:came out|launched|was released)|(?:its\\s+)?(?:release|launch))';
    take(new RegExp(`\\b(?:${AMT}\\s+)?(after|before|following)\\s+${ANCHOR}\\b`), 'when', (m) => {
      const amt = (m[1] || 'a little').trim();
      const a = m[3];
      const anchor = /sequel/.test(a) ? 'sequel' : /first (?:play|time|run)|first played|started/.test(a) ? 'first' : /last time/.test(a) ? 'last' : /came out|launched|released|release|launch/.test(a) ? 'release' : 'beat';
      // the stretch after (or before) it, in days
      let span;
      const n = /^(\S+(?:\s+\S+)??)\s+(days?|weeks?|months?|years?)$/.exec(amt);
      if (/^(right|just)$/.test(amt)) span = [0, 30];
      else if (/^(a while|some time|sometime)$/.test(amt)) span = [90, 365];
      else if (/few months/.test(amt)) span = [60, 180];
      else if (/couple (?:of )?months/.test(amt)) span = [45, 90];
      else if (/few weeks/.test(amt)) span = [14, 35];
      else if (/couple (?:of )?weeks/.test(amt)) span = [10, 21];
      else if (n && num(n[1]) && anchor === 'release') return false; // "two years after it came out": that calendar year (below)
      else if (n && num(n[1])) {
        const k = num(n[1]); const u = n[2][0];
        span = u === 'd' ? [k, k] : u === 'w' ? [7 * k, 7 * k + 6] : u === 'm' ? [30 * k - 15, 30 * k + 15] : [365 * k - 182, 365 * k + 182];
      } else span = [7, 90];
      if (m[2] === 'before') span = [-span[1], -Math.max(1, span[0])];
      out.rel = { anchor, span, words: `${m[1] ? `${amt} ` : ''}${m[2]} ${{ beat: 'you beat it', first: 'you first played it', last: 'the last time you played it', sequel: 'the sequel came out', release: 'it came out' }[anchor]}` };
    });
  }

  // status (before the hours: "100%")
  take(/\b(?:never|didn'?t|did not|couldn'?t|could not)\s+(?:finish(?:ed)?|beat|complete)(?:\s+it)?\b|\b(?:gave up(?: on it)?|dropped it|quit(?: it)?|stopped playing(?: it)?)\b/, 'status', () => { out.status = 'dropped'; });
  take(/\b100\s?%|\b100 percent\b|\bplatinum(?:ed)?(?: it)?\b|\bgot (?:all|every) (?:the )?(?:achievements|trophies)\b|\bcompleted? it\b|\bcompleted\b/, 'status', () => { out.status = 'completed'; });
  take(/\b(?:beat|beaten|finished|finish|rolled credits on|saw the credits of)(?: it| the game)?\b/, 'status', () => { if (!out.status) out.status = 'beaten'; });

  // Match a whole duration before its parts. Otherwise “1 hour 30 minutes”
  // is consumed twice and the last number silently replaces the first.
  const mixed = (hours, minutes, rate) => {
    const total = Math.round(hours * 60 + minutes);
    if (!Number.isSafeInteger(total) || total <= 0) return false;
    if (rate) out.rate = total / (/^week/.test(rate) ? 7 : 1);
    else out.minutes = total;
    out.minutes_by = 'said';
  };
  const rateSuffix = '(?:\\s*(?:a|per|each|every)\\s*(day|night|week(?:end)?))?\\b';
  take(new RegExp(`\\b${NUMRE}\\s*(?:hours?|hrs?|h)\\s*(?:,|and|\\+)?\\s*${NUMRE}\\s*(?:minutes?|mins?|m)${rateSuffix}`), 'hours',
    m => mixed(num(m[1]),num(m[2]),m[3]));
  take(new RegExp(`\\b${NUMRE}\\s*(?:hours?|hrs?|h)\\s+and\\s+a\\s+half${rateSuffix}`), 'hours',
    m => mixed(num(m[1]),30,m[2]));
  take(new RegExp(`\\b${NUMRE}(?:\\s+and\\s+a\\s+half|\\s*½)\\s*(?:hours?|hrs?|h)${rateSuffix}`), 'hours',
    m => mixed(num(m[1]),30,m[2]));
  // "half an hour", "1/2 hour", "1 1/2 hours", "three quarters of an hour"
  take(/(?:\b(\d+)\s*)?(?:\b(half|quarter|three[- ]quarters|[13]\/[24])|([½¼¾]))\s*(?:of\s+)?(?:an?\s+)?(?:hours?|hrs?|h)\b/, 'hours', (m) => {
    const part = { half: 30, '1/2': 30, '½': 30, quarter: 15, '1/4': 15, '¼': 15, '3/4': 45, '¾': 45 }[m[2] || m[3]] || (/^three/.test(m[2] || '') ? 45 : 0);
    if (!part) return false;
    out.minutes = Number(m[1] || 0) * 60 + part; out.minutes_by = 'said';
  });
  // "1h30", as a timetable writes it
  take(/\b(\d+)h([0-5]\d)\b/, 'hours', m => mixed(Number(m[1]),Number(m[2])));
  take(new RegExp(`\\b(\\d+)\\s*m${rateSuffix}`), 'hours', m => mixed(0,Number(m[1]),m[2]));
  // hours: a rate first ("2 hours a day"), then an amount ("about 100 hours", "100h", "4 days of play")
  take(new RegExp(`${NUMRE}\\s*(?:\\+\\s*)?(hours?|hrs?|h|minutes?|mins?)\\s*(?:a|per|each|every)\\s*(day|night|week(?:end)?)\\b`), 'hours', (m) => {
    const n = num(m[1]); if (!n) return false;
    const perDay = (/^m/.test(m[2]) ? n : n * 60) / (/^week/.test(m[3]) ? 7 : 1);
    out.rate = perDay; out.minutes_by = isVague(m[1]) ? 'vague' : 'said';
  });
  take(new RegExp(`\\b${NUMRE}\\s*(?:\\+\\s*)?(?:(?:-|to)\\s*(\\d[\\d,]*)\\s*)?(hours?|hrs?|hr|h|minutes?|mins?)\\b`), 'hours', (m) => {
    let n = num(m[1]); if (!n) return false;
    if (m[2]) n = (n + num(m[2])) / 2;
    out.minutes = Math.round(/^m/.test(m[3]) ? n : n * 60);
    out.minutes_by = isVague(m[1]) ? 'vague' : 'said';
  });
  take(new RegExp(`\\b${NUMRE}\\s+(days?|weeks?)\\s+(of\\s+(?:play(?:\\s?time)?|game\\s?time|in-?game(?: time)?)|played|straight)\\b`), 'hours', (m) => {
    const n = num(m[1]); if (!n) return false;
    out.minutes = Math.round(n * (/^week/.test(m[2]) ? 7 : 1) * 24 * 60); out.minutes_by = 'said';
  });
  // "1:30" alone is a length, as a stopwatch shows it; "at 1:30", "1:30 pm" and "1:30 to 3" are times of day
  take(/(^|[^\w:])(\d{1,2}):([0-5]\d)(?!:|\d|\s*(?:[ap]\.?m\b|-|–|to\b|until\b|till\b))/, 'hours', (m, i) => {
    if (out.minutes != null || out.rate != null || /(?:\b(?:at|from|until|till|til|to|by|around|about|since|before|after|past)|[-–])\s*$/.test(w.slice(0, i + m[1].length))) return false;
    const n = Number(m[2]) * 60 + Number(m[3]);
    if (!n || n > 24 * 60) return false;
    out.minutes = n; out.minutes_by = 'clock';
  });
  take(new RegExp(`\\b(?:for|over)\\s+${NUMRE}\\s+(days?)\\b`), 'hours', (m) => { const n = num(m[1]); if (!n) return false; out.daysAsk = n; });

  // The day it was played, before the consoles: "on Dec 20" is a day, not a console called "Dec 20".
  const range = (from, to, by = 'said', words = null) => out.ranges.push({ from, to, by, words });
  {
    const real = (y, mo, d) => mo >= 1 && mo <= 12 && d >= 1 && d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const exact = []; // days with their year
    const open = []; // days without one: [month, day]
    const before = marks.length;
    const src = (m) => (m.index == null ? m[0] : seg.slice(m.index, m.index + m[0].length)); // as typed
    const bad = (m) => { out.asks.push({ kind: 'day', text: src(m).replace(/^(?:on|in|of|during|around)\s+/i, '').trim(), options: [] }); };
    const known = (m, y, mo, d) => (real(y, mo, d) ? void exact.push(ymd(y, mo, d)) : bad(m));
    const yearless = (m, mo, d) => (real(2024, mo, d) ? void open.push([mo, d]) : bad(m));
    // "before June 5", "until June 5": no day of play
    const bound = (i) => /\b(?:before|after|by|until|till|til)\s+(?:the\s+)?$/.test(w.slice(0, i));
    const DAY = '(\\d{1,2})(?:st|nd|rd|th)?';
    const YEAR = "(\\d{4}|'\\d{2})";
    const TO = '\\s*(?:-|–|to|through|thru|until|till|and)\\s*';
    take(/\b(\d{4})-(\d{2})-(\d{2})\b/, 'when', (m) => known(m, +m[1], +m[2], +m[3]));
    // "June 5-10, 2024", "June 5 to 10"; "5-10 June"
    take(new RegExp(`\\b${MONRE}\\s+${DAY}${TO}${DAY}(?:,?\\s+${YEAR})?\\b(?![/.:]?\\d)(?!\\s+${MONRE})`), 'when', (m, i) => {
      if (bound(i) || +m[2] > 31 || +m[3] > 31 || +m[2] > +m[3]) return false;
      for (const d of [m[2], m[3]]) if (m[4]) known(m, yr(m[4], today), monOf(m[1]), +d); else yearless(m, monOf(m[1]), +d);
    });
    take(new RegExp(`\\b${DAY}${TO}${DAY}\\s+(?:of\\s+)?${MONRE}(?:,?\\s+${YEAR})?\\b`), 'when', (m, i) => {
      if (bound(i) || +m[1] > 31 || +m[2] > 31 || +m[1] > +m[2]) return false;
      for (const d of [m[1], m[2]]) if (m[4]) known(m, yr(m[4], today), monOf(m[3]), +d); else yearless(m, monOf(m[3]), +d);
    });
    // "Dec 20 to Dec 25": days, though each alone could be a year; "June 29 to July 4, 1998"
    take(new RegExp(`\\b${MONRE}\\s+${DAY}${TO}${MONRE}\\s+${DAY}(?:,?\\s+${YEAR})?\\b(?![/.:]?\\d)`), 'when', (m, i) => {
      if (bound(i) || !+m[2] || !+m[4] || +m[2] > 31 || +m[4] > 31 || m[2][0] === '0' || m[4][0] === '0') return false;
      const [a, b] = [monOf(m[1]), monOf(m[3])];
      if (!m[5]) { yearless(m, a, +m[2]); yearless(m, b, +m[4]); return; }
      const y = yr(m[5], today);
      known(m, a > b ? y - 1 : y, a, +m[2]); known(m, y, b, +m[4]);
    });
    take(new RegExp(`\\b${MONRE}\\s+${DAY},?\\s+${YEAR}\\b`), 'when', (m) => { if (+m[2] > 31) return false; return known(m, yr(m[3], today), monOf(m[1]), +m[2]); });
    take(new RegExp(`\\b${DAY}\\s+(?:of\\s+)?${MONRE},?\\s+${YEAR}\\b`), 'when', (m) => { if (+m[1] > 31) return false; return known(m, yr(m[3], today), monOf(m[2]), +m[1]); });
    take(/\b(christmas|xmas|new year'?s?) (eve|day)(?:,?\s+(?:of\s+)?(\d{4}|'\d{2}))?\b/, 'when', (m, i) => {
      if (bound(i)) return false;
      const eve = m[2] === 'eve';
      const [mo, d] = /mas$/.test(m[1]) ? [12, eve ? 24 : 25] : eve ? [12, 31] : [1, 1];
      return m[3] ? known(m, yr(m[3], today), mo, d) : yearless(m, mo, d);
    });
    // "20 Dec", "the 5th of June"
    take(new RegExp(`\\b${DAY}\\s+(?:of\\s+)?${MONRE}\\b`), 'when', (m, i) => {
      if (bound(i) || +m[1] > 31 || !+m[1]) return false;
      return yearless(m, monOf(m[2]), +m[1]);
    });
    // "June 5", "June 5th", "on Dec 20". Two bare digits may be a year ("March 04", "December 98"): a day
    // after "on", where play is dated today unless you say so (nowDefault), and when it is no year so far.
    take(new RegExp(`\\b(?:(on|in|of|during|around)\\s+)?${MONRE}\\s+(\\d{1,2})(st|nd|rd|th)?\\b(?![/.:]?\\d)`), 'when', (m, i) => {
      const d = +m[3];
      if (bound(i) || !d || d > 31) return false;
      const day = m[4] || m[3].length === 1 || m[1] === 'on' || d > ty % 100
        || (m[3][0] !== '0' && ctx.nowDefault && !/^(?:in|of|during|around)$/.test(m[1] || ''));
      if (!day) return false;
      return yearless(m, monOf(m[2]), d);
    });
    // "12/20/2026", "20.12.2026", "on 12/20". A number over 12 is the day; when both could be the month, it is asked.
    take(/(^|[^\w/.:,-])(\d{1,2})([/.-])(\d{1,2})\3(\d{4}|\d{2})\b(?![/.-]?\d)|(^|[^\w/.:,-])(\d{1,2})\/(\d{1,2})\b(?![/.-]?\d|\s*(?:hours?|hrs?|h|of)\b)/, 'when', (m, i) => {
      const text = m[0].slice((m[1] ?? m[6]).length);
      const [a, b] = m[2] ? [+m[2], +m[4]] : [+m[7], +m[8]];
      if (!a || !b || (a > 12 && b > 12) || a > 31 || b > 31 || text === '24/7' || bound(i + m[0].length - text.length)) return false;
      const y = m[5] ? yr(m[5], today) : null;
      const on = /\bon\s*$/.test(w.slice(0, i + m[0].length - text.length));
      const both = a <= 12 && b <= 12 && a !== b && m[3] !== '.';
      // ("8/10" is as likely a rating)
      if (!y && both && !on) return false;
      if (both) {
        const said = ctx.answers?.day?.[text];
        if (said) { exact.push(said); return; }
        const last = (mo, d) => { const x = ymd(y || ty, mo, d); return y || x <= today ? x : ymd(ty - 1, mo, d); };
        out.asks.push({ kind: 'day', text, options: [[a, b], [b, a]].filter(([mo, d]) => real(y || 2024, mo, d)).map(([mo, d]) => last(mo, d)) });
        return;
      }
      const [mo, d] = m[3] === '.' || a > 12 ? [b, a] : [a, b];
      return y ? known([text], y, mo, d) : yearless([text], mo, d);
    });
    const since = marks.length > before && /\b(?:since|starting)\s+(?:on\s+)?$/.test(w.slice(0, marks[before].start - base));
    if (exact.length) { exact.sort(); range(exact[0], since ? maxS(exact[0], today) : exact[exact.length - 1]); }
    if (open.length) {
      let [a, b] = [open[0], open[open.length - 1]];
      // "Dec 22 and Dec 20": the short way round
      const at = ([mo, d]) => (mo - 1) * 31 + d;
      if ((at(b) - at(a) + 372) % 372 > 186) [a, b] = [b, a];
      const name = ([mo, d]) => `${d} ${MONTHS[mo - 1]}`;
      out.rec.push({ kind: 'day', a, b, since, words: at(a) === at(b) ? name(a) : `${name(a)} to ${name(b)}` });
    }
    // "on the 5th": the last one
    if (!open.length && !exact.length) {
      take(/\bon the (\d{1,2})(?:st|nd|rd|th)\b(?!\s+(?:of|day|time|try|attempt|run|play\w*|floor|level|anniversary)\b)/, 'when', (m) => {
        const d = +m[1];
        if (!d || d > 31 || new RegExp(`\\b${MONRE}\\b|\\b${YRE}\\b`).test(w)) return false;
        for (let k = 0; k < 4; k++) {
          const [y, mo] = parts(addMonths(`${today.slice(0, 8)}01`, -k));
          if (real(y, mo, d) && ymd(y, mo, d) <= today) { range(ymd(y, mo, d), ymd(y, mo, d)); return; }
        }
        return false;
      });
    }
  }
  const dayRange = (d, end, words) => { range(d, d, 'said', words); if (end) out.endAt = end; };
  /** The most recent such day before today. */
  const weekday = (name, part) => {
    const back = ((new Date(`${today}T12:00:00Z`).getUTCDay() - ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(name.slice(0, 3)) + 7) % 7) || 7;
    dayRange(addDays(today, -back), { morning: '11:00', afternoon: '16:00', evening: '22:00', night: '23:00' }[part] || null);
  };
  // "Sat 3h", "on Sat for 3 hours": the day, not a Sega Saturn, where play is hours of a day or two
  if (ctx.nowDefault || (out.minutes > 0 && out.minutes <= 24 * 60)) {
    take(/(?:^|[,.;]|\b(?:on|last|this)\b)\s*(sun|mon|tues?|wed|thur?s?|fri|sat)(?:\s+(morning|afternoon|evening|night))?(?=\s*(?:$|[,.;]|(?:for|and)\b))/, 'when', (m) => weekday(m[1], m[2]));
  }

  // someone else's console, or another time through: a play of its own (not in any account's hours)
  take(/\b(?:my|a|his|her|their|our)\s+(?:best\s+)?(friend|buddy|brother|sister|cousin|roommate|room-mate|dad|mom|mum|father|mother|uncle|aunt|neighbou?r|kid|son|daughter|grandparents|grandma|grandpa|parents|girlfriend|boyfriend|wife|husband)(?:'s|s'|s)\b/, 'on', () => { out.separate = true; });
  take(/\b(?:again|second time|third time|replayed(?: it)?|played it again|another copy|rented(?: it)?|borrowed(?: it)?)\b/, 'other', () => { out.separate = true; });

  // where: "on N64", "on my PS2", "on the Xbox 360 version", or a console named bare ("N64, summer 1998")
  {
    const re = /\b(?:on|using|with)\s+(?:(?:my|the|a|an|our|his|her|their)\s+)?(?:(?:old|original|first|launch|own)\s+)?([a-z0-9|+/.' -]{1,40})/g;
    let m;
    while (!out.on && (m = re.exec(w))) {
      const words = m[1].trim().split(/\s+/).slice(0, 5);
      for (let n = words.length; n >= 1; n--) {
        const raw = words.slice(0, n).join(' ').replace(/\s+(?:version|console|cartridge|cart|disc|edition)$/, '');
        const hit = consoleOf(idx, raw);
        if (!hit) continue;
        const next = seg.slice(m.index).match(/[^\s]+/g)?.slice(1)[(m[0].slice(0, m[0].indexOf(m[1])).trim().split(/\s+/).length - 1) + n];
        if (next && /^[A-Z0-9]/.test(next) && !NOT_NAME.test(next.replace(/[^\w]/g, '')) && !consoleOf(idx, `${raw} ${next}`)) break;
        const len = m[0].indexOf(m[1]) + m[1].indexOf(words[0]) + words.slice(0, n).join(' ').length;
        const end = /\s+(?:version|console|cartridge|cart|disc|edition)\b/.exec(w.slice(m.index + len))?.index === 0 ? len + /\s+(?:version|console|cartridge|cart|disc|edition)\b/.exec(w.slice(m.index + len))[0].length : len;
        // "the original Xbox", "my OG Xbox": the first one, not any Xbox
        out.on = hit.platform === 'xbox' && /\b(?:original|og|first|old)\s+(?:\w+\s+)?$/.test(m[0].slice(0, m[0].indexOf(m[1]) + m[1].indexOf(words[0]))) ? { ...(byKey(idx, 'xbox_og') || hit), by: 'said' } : { ...hit, by: 'said' };
        mark(base + m.index, base + m.index + end, 'on');
        w = w.slice(0, m.index) + ' '.repeat(end) + w.slice(m.index + end);
        break;
      }
      if (!out.on && /^on\b/.test(m[0])) {
        // a console Vestigo does not know, written with capitals or numbers ("on my Atari Lynx"): kept as typed
        const orig = seg.slice(m.index + m[0].indexOf(m[1]));
        const mm = /^((?:[A-Z][\w-]*|\d[\w-]*)(?:\s+(?:[A-Z][\w-]*|\d[\w-]*)){0,2})/.exec(orig);
        if (mm && !/^(?:Christmas|Thanksgiving|Halloween|Easter|January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Steam\s+Deck|\d+(?:st|nd|rd|th).*)$/.test(mm[1]) && !/^\d+$/.test(mm[1])) {
          const len = m[0].indexOf(m[1]) + mm[1].length;
          out.on = { platform: null, label: mm[1], by: 'said' };
          mark(base + m.index, base + m.index + len, 'on');
          w = w.slice(0, m.index) + ' '.repeat(len) + w.slice(m.index + len);
        }
      }
      if (!out.on) re.lastIndex = m.index + 2;
    }
    if (!out.on) {
      const ws = [...w.matchAll(/[a-z0-9|+'-]+/g)];
      for (let i = 0; i < ws.length && !out.on; i++) {
        for (let n = Math.min(4, ws.length - i); n >= 1; n--) {
          const s = ws[i].index; const e = ws[i + n - 1].index + ws[i + n - 1][0].length;
          const raw = w.slice(s, e);
          if (BARE_NO.has(norm(raw)) || /^\d+$/.test(raw.trim())) continue;
          const hit = consoleOf(idx, raw);
          if (!hit || norm(raw).length < 2) continue;
          out.on = { ...hit, by: 'said' };
          mark(base + s, base + e, 'on');
          w = w.slice(0, s) + ' '.repeat(e - s) + w.slice(e);
          break;
        }
      }
    }
  }

  // when, tied to the game: "at release", "the year it came out", "two years after it came out"
  const ITCAME = "(?:it|the game)\\s+(?:first\\s+)?(?:came out|launched|was released|released|dropped|hit shelves)|(?:its\\s+)?(?:release|launch)";
  take(new RegExp(`\\b(?:the\\s+)?(?:first\\s+)?(day|week|month|year)\\s+(?:that\\s+)?(?:${ITCAME})\\b`), 'when', (m) => { out.release = { kind: m[1] }; });
  take(new RegExp(`\\b${NUMRE}\\s+(years?|months?)\\s+(?:after|later than|since)\\s+(?:${ITCAME})\\b`), 'when', (m) => { const n = num(m[1]); if (!n) return false; out.release = { kind: 'after', n, unit: m[2][0] === 'y' ? 'y' : 'm', vague: isVague(m[1]) }; });
  take(/\b(?:on\s+)?(?:day one|day 1|launch day|release day|the day it came out|launch night|midnight launch)\b/, 'when', () => { out.release = { kind: 'day' }; });
  take(new RegExp(`\\b(?:(?:right|just|soon)\\s+)?(?:at|on|around|near|after|when|from|since)\\s+(?:its\\s+|the\\s+)?(?:release|launch)\\b|\\b(?:(?:right|just)\\s+)?when\\s+(?:${ITCAME})\\b|\\bnew\\b(?=.*\\b(?:came out|release|launch))`), 'when', () => { if (!out.release) out.release = { kind: 'release' }; });

  // your own eras ("in college"), and the life stretches that may become one
  const eras = (ctx.eras || []).filter((e) => e && e.name && e.from).sort((a, b) => b.name.length - a.name.length);
  for (const e of eras) {
    const n = e.name.toLowerCase().trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    take(new RegExp(`\\b(?:(?:in|during|at|through|while in|when i was in|when i was at|back in|my)\\s+)?(?:the\\s+)?${n}(?:\\s+(?:years|days))?\\b`), 'when', () => { out.eras.push({ name: e.name, from: dayOf(e.from), to: dayOf(e.to) || today, by: 'era' }); });
  }
  for (const L of LIFE) {
    take(L.re, 'when', (m) => {
      const name = L.name || `My ${m[1]}`;
      const mine = eras.find((e) => [name.toLowerCase(), ...L.names].includes(e.name.toLowerCase().trim()));
      const ans = ctx.answers?.eras?.[name];
      if (mine) out.eras.push({ name: mine.name, from: dayOf(mine.from), to: dayOf(mine.to) || today, by: 'era' });
      else if (ans?.from) out.eras.push({ name, from: dayOf(ans.from), to: dayOf(ans.to) || today, by: 'answer', made: true });
      else out.asks.push({ kind: 'era', name });
    });
  }

  // when, on the calendar
  // month ranges: "March to June 2010", "from Nov 2009 to Feb 2010", "March-June"
  take(new RegExp(`\\b(?:from\\s+|between\\s+)?${MONRE}(?:\\s+(?:of\\s+)?${YRE})?\\s*(?:-|–|to|through|thru|until|till|and)\\s*${MONRE}(?:\\s+(?:of\\s+)?${YRE})?\\b`), 'when', (m) => {
    const a = monOf(m[1]); const b = monOf(m[3]);
    let ya = yr(m[2], today); let yb = yr(m[4], today);
    if (!ya && !yb) { out.rec.push({ kind: 'months', a, b, words: `${MONTHS[a - 1]} to ${MONTHS[b - 1]}` }); return; }
    if (!ya) ya = a > b ? yb - 1 : yb;
    if (!yb) yb = a > b ? ya + 1 : ya;
    range(ymd(ya, a, 1), lastOf(yb, b));
  });
  // a month and year: "March 2010", "march of '10"
  take(new RegExp(`\\b${MONRE}\\s+(?:of\\s+)?${YRE2}\\b`), 'when', (m) => { const a = monOf(m[1]); const y = yr(m[2], today); range(ymd(y, a, 1), lastOf(y, a)); });

  // seasons and holidays, with a year or without ("summer of '98", "every summer", "Christmas 1999")
  const yearAfter = `(?:\\s+(?:of\\s+)?${YRE2})?`;
  take(new RegExp(`\\b(?:(every|each|all the|those|that|the)\\s+)?(?:(early|mid|late)[- ]?)?(spring|summer|fall|autumn|winter)(s)?(?:\\s+(?:break|vacation|holidays?))?${yearAfter}\\b`), 'when', (m) => {
    const name = m[3]; const y = yr(m[5], today);
    const every = m[1] === 'every' || m[1] === 'each' || m[1] === 'all the' || m[1] === 'those' || !!m[4];
    if (name === 'spring' && /break/.test(m[0])) { if (y) range(...Object.values(HOLIDAY.springbreak(y)), 'said', `spring break ${y}`); else out.rec.push({ kind: 'holiday', key: 'springbreak', words: 'spring break' }); return; }
    if (y) { const s = seasonIn(name, y, m[2], ctx.south); range(s.from, s.to, 'said', `${m[2] ? `${m[2]} ` : ''}${name} ${y}`); return; }
    out.rec.push({ kind: 'season', name, part: m[2] || null, words: `${m[2] ? `${m[2]} ` : ''}${name}` });
    if (every) out.every = true;
  });
  take(new RegExp(`\\b(?:(every|each)\\s+)?(?:over\\s+)?(?:the\\s+)?(christmas|xmas|holidays|holiday break|winter break|christmas break|new year'?s?(?: eve)?|thanksgiving|halloween)(?:\\s+(?:break|vacation|holidays?|weekend))?${yearAfter}\\b`), 'when', (m) => {
    const key = /christmas|xmas|holiday|winter/.test(m[2]) ? 'christmas' : /new/.test(m[2]) ? 'newyear' : m[2];
    const y = yr(m[3], today);
    if (y) { const s = HOLIDAY[key](y); range(s.from, s.to, 'said', `${HOLIDAY_WORDS[key]} ${y}`); return; }
    out.rec.push({ kind: 'holiday', key, words: HOLIDAY_WORDS[key] });
    if (m[1]) out.every = true;
  });

  // decades: "the 90s", "late '90s", "the early 2000s", "the nineties"
  const DEC = { seventies: 1970, eighties: 1980, nineties: 1990, 'two thousands': 2000, noughties: 2000, aughts: 2000 };
  take(/\b(?:(?:in|during)\s+)?(?:the\s+)?(?:(early|mid|late)[- ]?)?(?:the\s+)?('?\d0s|\d{2}0s|\d{3}0s|seventies|eighties|nineties|two thousands|noughties|aughts)\b/, 'when', (m) => {
    let d = m[2];
    let y0 = DEC[d];
    if (!y0) { d = d.replace(/^'|s$/g, ''); y0 = d.length === 4 ? Number(d) : d.length === 3 ? Number(`1${d}`) : (Number(d) <= ty % 100 ? 2000 : 1900) + Number(d); }
    if (!(y0 >= 1950 && y0 <= ty)) return false;
    const [a, b] = m[1] === 'early' ? [0, 3] : m[1] === 'mid' ? [3, 6] : m[1] === 'late' ? [6, 9] : [0, 9];
    range(ymd(y0 + a, 1, 1), ymd(y0 + b, 12, 31), 'said', `${m[1] ? `${m[1]} ` : ''}${y0}s`);
  });

  // relative: "last year", "this summer" (with the seasons above), "three years ago", "since 2019"
  // not play yet: never read as part of the title, and never dated today instead
  take(/\b(?:tomorrow(?: (?:morning|afternoon|evening|night))?|next (?:week(?:end)?|month|year|(?:sun|mon|tues|wednes|thurs|fri|satur)day(?: (?:morning|afternoon|evening|night))?))\b/, 'when', () => { out.future = true; });
  // recent days: "today", "last night", "yesterday", "on Saturday", "3 days ago" (a session, when it has hours)
  take(/\b(?:just now|right now|earlier today|today|this evening|tonight)\b/, 'when', (m) => dayRange(today, 'now'));
  take(/\bthis morning\b/, 'when', () => dayRange(today, '11:00'));
  take(/\bthis afternoon\b/, 'when', () => dayRange(today, '16:00'));
  take(/\b(?:last night|yesterday (?:evening|night))\b/, 'when', () => dayRange(addDays(today, -1), '23:00'));
  take(/\byesterday morning\b/, 'when', () => dayRange(addDays(today, -1), '11:00'));
  take(/\byesterday afternoon\b/, 'when', () => dayRange(addDays(today, -1), '16:00'));
  take(/\b(?:the day before yesterday)\b/, 'when', () => dayRange(addDays(today, -2)));
  take(/\byesterday\b/, 'when', () => dayRange(addDays(today, -1)));
  take(new RegExp(`\\b${NUMRE}\\s+days?\\s+ago\\b`), 'when', (m) => { const n = num(m[1]); if (!n || n > 400) return false; dayRange(addDays(today, -n)); });
  take(/\b(?:(?:on|last|this past|this)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?:\s+(morning|afternoon|evening|night))?\b/, 'when', (m) => {
    weekday(m[1], m[2]);
  });

  // "last weekend", "over the weekend": the last Saturday and Sunday that have begun. Said on one of
  // them, "last weekend" is the one before. Hours on it belong to a day, which is asked.
  take(/\b(?:(?:on|over|at|during|all)\s+)?(?:(last|this past|this|the|all)\s+)?weekend\b/, 'when', (m) => {
    const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
    let sat = addDays(today, -((dow + 1) % 7));
    if (m[1] === 'last' && (dow === 6 || dow === 0)) sat = addDays(sat, -7);
    const sun = minS(addDays(sat, 1), today);
    if (sat === sun) return dayRange(sat, 'now');
    out.weekend = { sat, sun };
    range(sat, sun);
  });

  take(/\blast year\b/, 'when', () => range(ymd(ty - 1, 1, 1), ymd(ty - 1, 12, 31)));
  take(/\bthis year\b/, 'when', () => range(ymd(ty, 1, 1), today));
  take(/\blast month\b/, 'when', () => { const [y, mo] = parts(addMonths(today.slice(0, 8) + '01', -1)); range(ymd(y, mo, 1), lastOf(y, mo)); });
  take(new RegExp(`\\b${NUMRE}\\s+(years?|months?|weeks?)\\s+ago\\b`), 'when', (m) => {
    const n = num(m[1]); if (!n) return false;
    const by = isVague(m[1]) ? 'vague' : 'said';
    if (m[2][0] === 'y') { const y = ty - n; range(ymd(y, 1, 1), ymd(y, 12, 31), by); }
    else if (m[2][0] === 'm') { const s = addMonths(today, -n); const [y, mo] = parts(s); range(ymd(y, mo, 1), lastOf(y, mo), by); }
    else { const s = addDays(today, -7 * n); range(s, addDays(s, 6), by); }
  });
  take(new RegExp(`\\b(since|from|starting in|starting)\\s+${YRE}(?!\\s*(?:-|–|to|through|thru|until|till|and)\\s*${YRE})\\b`), 'when', (m) => { const y = yr(m[2], today); if (!(y >= 1950 && y <= ty)) return false; range(ymd(y, 1, 1), today); });
  // years: "1998 to 2001", "between '98 and 2000", "in 1998", "in 98"
  take(new RegExp(`\\b(?:from\\s+|between\\s+)?${YRE}\\s*(?:-|–|to|through|thru|until|till|and)\\s*${YRE}\\b`), 'when', (m) => {
    const a = yr(m[1], today); const b = yr(m[2], today);
    if (!(a >= 1950 && b >= a && b <= ty)) return false;
    range(ymd(a, 1, 1), ymd(b, 12, 31));
  });
  take(new RegExp(`(?:^|[^\\w'])${YRE}\\b`), 'when', (m) => {
    const y = yr(m[1], today);
    if (y > ty && y < ty + 50) { out.future = true; return; }
    if (!(y >= 1950 && y <= ty)) return false;
    range(ymd(y, 1, 1), ymd(y, 12, 31));
  });
  take(/\b(?:in|of|during|around|back in|circa)\s+(\d{2})\b(?!\s*(?:hours?|hrs?|h|minutes?|mins?|days?|%))/, 'when', (m) => {
    const y = yr(`'${m[1]}`, today);
    if (!(y >= 1950 && y <= ty)) return false;
    range(ymd(y, 1, 1), ymd(y, 12, 31));
  });
  // a month with no year: "in March"
  take(new RegExp(`\\b(?:in|during|over|through|that|one)\\s+${MONRE}\\b`), 'when', (m) => { const a = monOf(m[1]); if (m[1] === 'may' && !/\b(?:in|during)\s+may\b/.test(m[0])) return false; out.rec.push({ kind: 'months', a, b: a, words: MONTHS[a - 1] }); });

  // what was left over
  const unused = [];
  for (const m of w.matchAll(/[^\s,;.!?()]+(?: [^\s,;.!?()]+)*/g)) {
    const ws = m[0].split(' ');
    if (ws.every((x) => FILLER.has(x))) continue;
    let a = 0; let b = ws.length;
    while (a < b && FILLER.has(ws[a]) && !/^(?:with|my)$/.test(ws[a])) a++;
    while (b > a && FILLER.has(ws[b - 1])) b--;
    const start = m.index + ws.slice(0, a).join(' ').length + (a ? 1 : 0);
    unused.push(seg.slice(start, start + ws.slice(a, b).join(' ').length));
  }
  return { ...out, marks, unused };
}

// ---------------------------------------------------------------------------------------------
// windows: what the parts mean together
// ---------------------------------------------------------------------------------------------
function recIn(r, y, south) {
  if (r.kind === 'season') return seasonIn(r.name, y, r.part, south);
  if (r.kind === 'holiday') return HOLIDAY[r.key](y);
  if (r.kind === 'day') return { from: ymd(y, ...r.a), to: r.since ? '9999-12-31' : ymd(r.b[0] < r.a[0] ? y + 1 : y, ...r.b) };
  return r.b >= r.a ? { from: ymd(y, r.a, 1), to: lastOf(y, r.b) } : { from: ymd(y, r.a, 1), to: lastOf(y + 1, r.b) };
}
const recName = (r, from) => (r.kind === 'season' && r.name === 'winter' ? `winter ${yearOf(from)}–${String(yearOf(from) + 1).slice(2)}` : `${r.words} ${yearOf(from)}`);

function windowsOf(p, ctx, why, asks, warn, onSaid = null, idx = null) {
  const today = ctx.today;
  let rel = dayOf(ctx.release);
  // a console you named that this release can't be on (it launched after, or had stopped by then):
  // another version of the game, so its own release is not known. Play on it starts no earlier than
  // the console; "at release" asks the year it came out there, unless you said one.
  const k = onSaid?.platform;
  let floor = null; let portAnswer = false; let orig = null;
  // a remake's or remaster's original came out on that console (MGS4: the 2026 Master Collection, PS3 in 2008): its release
  const oy = ctx.original?.year;
  if (rel && k && LAUNCH[k] && oy && oy < yearOf(rel) && (yearOf(rel) < LAUNCH[k] || (END[k] && yearOf(rel) > END[k])) && LAUNCH[k] <= oy + 1 && (!END[k] || END[k] >= oy)) {
    orig = oy; rel = ymd(oy, 1, 1);
  } else if (rel && k && LAUNCH[k] && (yearOf(rel) < LAUNCH[k] || (END[k] && yearOf(rel) > END[k]))) {
    rel = null;
    floor = { day: ymd(LAUNCH[k], 1, 1), words: `${onSaid.label} came out in ${LAUNCH[k]}` };
    const said = [...p.ranges, ...p.eras].find((r) => r.by === 'said' || r.by === 'answer');
    const y = Number(ctx.answers?.release_year) || (said ? yearOf(said.from) : null);
    if (y) { rel = ymd(y, 1, 1); portAnswer = true; } else if (p.release || p.rel?.anchor === 'release') {
      const ys = []; for (let i = LAUNCH[k]; i <= Math.min(END[k] || yearOf(today), yearOf(today)) && ys.length < 16; i++) ys.push(i);
      asks.push({ kind: 'release_year', on: onSaid.label, options: ys });
    }
    if (p.release && y) why.push(`Came out on ${onSaid.label} in ${y}, as you said (${ctx.app || 'Vestigo'}’s date is another version’s)`);
  }
  const ranges = [...p.ranges, ...p.eras];
  for (const e of p.eras) why.push(`${e.name}: ${dayWords(e.from)} – ${e.to === today ? 'today' : dayWords(e.to)}${e.made ? ', saved as an era of yours when you add this' : ', an era of yours'}`);
  // tied to the release
  if (p.release) {
    if (!rel) {
      if (!floor) asks.push({ kind: 'release' });
    } else if (orig && p.release.kind !== 'after') {
      // (only its year is known: the whole year)
      ranges.push({ from: ymd(orig, 1, 1), to: ymd(orig, 12, 31), by: 'release' }); why.push(`The ${orig} release, on ${onSaid.label}: ${orig}`);
    } else {
      const k = p.release.kind;
      const [y, mo] = parts(rel);
      if (k === 'day') { ranges.push({ from: rel, to: addDays(rel, 6), by: 'release' }); why.push(`Start: its release, ${dayWords(rel)}`); }
      else if (k === 'week') ranges.push({ from: rel, to: addDays(rel, 6), by: 'release' });
      else if (k === 'month') ranges.push({ from: rel, to: addDays(addMonths(rel, 1), -1), by: 'release' });
      else if (k === 'year') { ranges.push({ from: rel, to: ymd(y, 12, 31), by: 'release' }); why.push(`From its release, ${dayWords(rel)}, to the end of ${y}`); }
      else if (k === 'after') {
        if (p.release.unit === 'y') { const yy = y + p.release.n; ranges.push({ from: ymd(yy, 1, 1), to: ymd(yy, 12, 31), by: p.release.vague ? 'vague' : 'release' }); why.push(`${yy}: ${p.release.n} year${p.release.n === 1 ? '' : 's'} after it came out`); }
        else { const s = addMonths(ymd(y, mo, 1), p.release.n); const [sy, sm] = parts(s); ranges.push({ from: s, to: lastOf(sy, sm), by: 'release' }); }
      }
    }
  }
  // tied to something you did: the anchor's day, then the stretch after (or before) it
  if (p.rel) {
    const ans = ctx.answers?.anchors?.[p.rel.anchor];
    const prevBeat = p.rel.anchor === 'beat' ? ctx.beatInSentence : null;
    const at = p.rel.anchor === 'release' ? rel
      : ans ? (/^\d{4}-\d{2}$/.test(ans) ? lastOf(...parts(`${ans}-01`).slice(0, 2)) : dayOf(ans))
      : prevBeat || dayOf(ctx.anchors?.[p.rel.anchor]);
    if (!at) asks.push({ kind: 'anchor', anchor: p.rel.anchor, words: { beat: 'When did you beat it?', first: 'When did you first play it?', last: 'When did you last play it?', sequel: 'When did the sequel come out?', release: 'When did it come out?' }[p.rel.anchor] });
    else {
      const from = addDays(at, p.rel.span[0]); const to = addDays(at, p.rel.span[1]);
      ranges.push({ from, to, by: ans ? 'answer' : 'said' });
      const src = ans ? 'your answer' : prevBeat ? 'as you said' : p.rel.anchor === 'release' ? 'its release' : { beat: 'your last play of it', first: 'your first play of it', last: 'your last play of it', sequel: 'the sequel’s release' }[p.rel.anchor];
      why.push(`${p.rel.words[0].toUpperCase()}${p.rel.words.slice(1)} (${dayWords(at)}, ${src}): ${dayWords(from)} – ${dayWords(to)}`);
    }
  }
  // all the stretches with dates must hold together
  let R = null;
  for (const r of ranges) {
    if (!R) { R = { from: r.from, to: r.to }; continue; }
    const from = maxS(R.from, r.from); const to = minS(R.to, r.to);
    // two times that don't overlap ("started in 1999, beat it in 2000"): from the first to the last
    if (from > to) { R = { from: minS(R.from, r.from), to: maxS(R.to, r.to) }; why.push(`From ${dayWords(R.from)} to ${dayWords(R.to)}`); continue; }
    R = { from, to };
  }
  let wins = [];
  const rec = p.rec[0] || null;
  if (rec) {
    if (p.release && p.release.kind === 'release' && rel) {
      // "at release during the summer": the part of the first summer that ends after it came out
      for (let y = yearOf(rel) - 1; y <= yearOf(rel) + 2; y++) {
        const s = recIn(rec, y, ctx.south);
        if (s.to < rel || (R && (s.to < R.from || s.from > R.to))) continue;
        const from = maxS(s.from, rel);
        wins.push({ from: R ? maxS(from, R.from) : from, to: R ? minS(s.to, R.to) : s.to });
        if (!portAnswer) why.push(s.from <= rel ? `Start: its release, ${dayWords(rel)}. End: the end of ${rec.words}` : `The ${rec.words} after it came out (${dayWords(rel)})`);
        break;
      }
    } else if (R) {
      const inR = [];
      for (let y = yearOf(R.from) - 1; y <= yearOf(R.to); y++) {
        const s = recIn(rec, y, ctx.south);
        // an instance counts when most of it is inside ("every Christmas from 1998": not the one ending 5 Jan 1998)
        const inside = days(maxS(s.from, R.from), minS(s.to, R.to));
        if (s.to < R.from || s.from > R.to || inside * 2 < days(s.from, s.to)) continue;
        inR.push({ from: maxS(s.from, R.from), to: minS(s.to, R.to), y: yearOf(s.from), name: recName(rec, s.from) });
      }
      const pick = ctx.answers?.year && inR.find((x) => x.y === Number(ctx.answers.year));
      if (pick) wins = [pick];
      else if (p.every || inR.length <= 1) wins = inR;
      else { wins = []; asks.push({ kind: 'year', words: rec.words, options: inR.slice(0, 16).map((x) => x.y) }); }
      if (wins.length > 1) why.push(`Every ${rec.words}: ${wins.length} of them, the hours split evenly`);
    } else if (p.asks.some((a) => a.kind === 'era') || (floor && p.release)) {
      // "summers in college": asked when college was first; "at release on N64": the year it came out there
      // "summers in college": asked when college was first
    } else {
      // "summer", nothing else: which one?
      const y = Number(ctx.answers?.year) || null;
      if (y) { const s = recIn(rec, y, ctx.south); wins = [{ from: s.from, to: s.to }]; }
      else {
        const from = rel ? yearOf(rel) : yearOf(today) - 9;
        const opts = []; for (let i = from; i <= yearOf(today) && opts.length < 16; i++) opts.push(i);
        asks.push({ kind: 'year', words: rec.words, options: opts });
      }
    }
  } else if (R) wins = [R];
  else if (p.release && p.release.kind === 'release' && rel && portAnswer) {
    // released on that console in a year you gave: that year
    wins = [{ from: rel, to: ymd(yearOf(rel), 12, 31) }];
  } else if (p.release && p.release.kind === 'release' && rel) {
    // the sheet's "At release": the first 3 months from the release date
    wins = [{ from: rel, to: addMonths(rel, 3) }];
    why.push(`At release: the 3 months from ${dayWords(rel)}`);
  }

  // never before it came out (unless all of it is: then say so), never after today
  const out = [];
  for (const x of wins) {
    let { from, to } = x;
    // no console named, and none it came out on existed then: another version (a remake, a port), not too early
    const rels = !onSaid && idx ? (ctx.releasedOn || []).map((n) => consoleOf(idx, n, true)).filter((x) => x && LAUNCH[x.platform]) : [];
    const older = rels.length && rels.every((x) => LAUNCH[x.platform] > yearOf(to));
    if (floor && to < floor.day) warn.push(`That is before ${floor.words}.`);
    else if (older) { /* another version's play: its dates stand */ }
    else if (!portAnswer && rel && to < rel) warn.push(`That is before it came out (${dayWords(rel)}).`);
    else if (!portAnswer && rel && from < rel) { from = rel; if (!p.release) why.push(`Start: its release, ${dayWords(rel)} (it wasn’t out before)`); }
    if (from > today) { warn.push('That is in the future: a time you played is play you did.'); continue; }
    if (to > today) to = today;
    out.push({ ...x, from, to });
  }
  return out;
}

/** The console of a play you did not name: your answer, the only one it was out on then, your copy's. */
function guessOn(p, win, ctx, idx, asks, why, prev) {
  if (p.on) return p.on;
  if (ctx.answers?.on) { const hit = consoleOf(idx, ctx.answers.on) || { platform: null, label: String(ctx.answers.on) }; return { ...hit, by: 'answer' }; }
  if (prev?.by === 'said') return { ...prev, by: 'before' };
  // when is still asked: the console is worked out from the answer
  if (!win && asks.some((a) => ['year', 'era', 'day'].includes(a.kind))) return null;
  const startYear = win ? yearOf(win.from) : null;
  const seen = new Set();
  const all = (ctx.releasedOn || []).map((n) => consoleOf(idx, n, true)).filter((c) => c && c.platform && !seen.has(c.platform) && seen.add(c.platform));
  const then = all.filter((c) => !startYear || !LAUNCH[c.platform] || LAUNCH[c.platform] <= startYear);
  const copy0 = ctx.copyOn ? consoleOf(idx, ctx.copyOn) || { platform: null, label: ctx.copyOn } : null;
  // your copy's console, if it existed then (an Xbox 360 copy of a game you played in 1998 was not that play)
  const copy = copy0 && (!startYear || !LAUNCH[copy0.platform] || LAUNCH[copy0.platform] <= startYear) ? copy0 : null;
  if (copy && (!then.length || then.some((c) => c.platform === copy.platform))) { why.push(`Console: ${copy.label}, as your copy`); return { ...copy, by: 'copy' }; }
  if (then.length === 1) {
    why.push(all.length === 1 ? `Console: the only one it came out on` : `Console: the only one it was out on in ${startYear}`);
    return { ...then[0], by: all.length === 1 ? 'only' : 'launch' };
  }
  // nothing it was out on then (a remake, a port): the consoles of that year
  const alive = !then.length && startYear ? aliveIn(startYear).map((k2) => byKey(idx, k2)).filter(Boolean) : [];
  asks.push({ kind: 'on', options: (then.length ? then : alive.length ? alive : all).map((c) => c.label).concat(copy && !then.some((c) => c.platform === copy.platform) ? [copy.label] : []).slice(0, 8) });
  return null;
}

/** Read what you typed into the plays it describes. */
export function readPlayText(text, ctx = {}) {
  const c = { ...ctx, today: dayOf(ctx.today) || new Date().toISOString().slice(0, 10) };
  const idx = consoleIndex(c.platforms);
  const src = String(text || '').slice(0, 500);
  const res = { plays: [], asks: [], warn: [], marks: [], unused: [] };
  if (!src.trim()) return res;
  // "-5 hours of Hades", "remove 2 hours": this only adds play, and read as 5 hours it would do the opposite
  if (/^\s*(?:[-−]\d|(?:minus|remove|subtract|delete|take (?:away|off))\s+(?:an?\b|\d))/i.test(src)) res.asks.push({ kind: 'minus' });
  // separate plays: "summer 1998 and again in 2008 on Xbox 360", "…; then 2010", "…, then…"
  const cuts = [0];
  for (const m of src.toLowerCase().matchAll(/;|\bthen\b|\band\s+(?=(?:again|later|also|another time|once more)\b)|,\s*(?=(?:again|later)\b)|\band\s+(?=(?:in|on|during)\s+(?:\d{4}|'\d{2})\b)/g)) cuts.push(m.index);
  cuts.push(src.length);
  let prevOn = null;
  for (let i = 0; i < cuts.length - 1; i++) {
    const seg = src.slice(cuts[i], cuts[i + 1]);
    if (!seg.trim()) continue;
    const p = readPart(seg, cuts[i], c, idx);
    // Two dated amounts describe two sessions, including after voice
    // dictation (“an hour yesterday and 20 minutes today”). Split only
    // between amounts. A comma inside 1,5 or 1h, 30m is part of the time.
    const amounts = p.marks.filter(m => m.kind === 'hours' && !/^(?:for|over)\s+.+days?$/i.test(src.slice(m.start,m.end)))
      .sort((a,b) => a.start-b.start);
    if (amounts.length > 1) {
      const first = amounts[0], next = amounts[1];
      const between = src.slice(first.end,next.start);
      const split = /\band\b|,|\n|\+/i.exec(between);
      const point = split && first.end + split.index;
      const dated = part => /\b(?:yesterday|today|last night|this (?:morning|afternoon|evening)|days? ago|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i.test(part) || new RegExp(`\\b(?:${MONRE}\\s+\\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONRE})\\b|\\bon the \\d|\\b\\d{1,2}/\\d{1,2}\\b(?!\\s*h)`, 'i').test(part);
      if (point && dated(src.slice(cuts[i],point)) && dated(src.slice(point, cuts[i+1]))) {
        cuts.splice(i+1,0,point);
        i--;
        continue;
      }
      // A correction or an alternative is not necessarily extra play.
      // Leave no unconfirmed total available to save.
      if (!res.asks.some(a => a.kind === 'duration')) res.asks.push({kind:'duration'});
      res.marks.push(...p.marks);
      res.unused.push(...p.unused);
      continue;
    }
    res.unused.push(...p.unused);
    // a part with nothing in it ("back then" cut at "then") makes no play
    if (!p.marks.length) continue;
    res.marks.push(...p.marks);
    const why = []; const asks = [...p.asks]; const warn = [];
    if (p.daysAsk && !p.minutes) {
      const a = c.answers?.days;
      if (a === 'play') { p.minutes = p.daysAsk * 24 * 60; p.minutes_by = 'answer'; }
      else if (a !== 'span') asks.push({ kind: 'days', n: p.daysAsk });
    }
    if (p.future) { warn.push('That hasn’t happened yet. Add it once you’ve played, or change the day.'); asks.push({ kind: 'future' }); }
    // "3 hours on Dec 20": the last one, when it is a sitting or two or play you log now; else the year is asked
    const day = p.rec[0]?.kind === 'day' && !c.answers?.year && !p.ranges.length && !p.eras.length && !p.release && !p.rel && !p.asks.length ? p.rec[0] : null;
    if (day && (c.nowDefault || (p.minutes != null && p.minutes <= 24 * 60))) {
      const y = yearOf(c.today);
      let at = recIn(day, y);
      if ((day.since ? at.from : at.to) > c.today || (day.a[0] === 2 && day.a[1] === 29 && !at.from.endsWith('02-29'))) at = [1, 2, 3, 4, 5, 6, 7, 8].map((k) => recIn(day, y - k)).find((x) => day.a[1] !== 29 || day.a[0] !== 2 || x.from.endsWith('02-29'));
      p.rec.shift();
      p.ranges.push({ from: at.from, to: minS(at.to, c.today), by: 'said' });
    }
    // hours and nothing about when, where you log play (the + buttons): today, ending now
    if (c.nowDefault && !p.future && ((p.minutes != null && p.minutes <= 24 * 60) || p.rate) && !p.ranges.length && !p.rec.length && !p.eras.length && !p.release && !p.rel && !p.asks.length) {
      p.ranges.push({ from: c.today, to: c.today, by: 'now' }); p.endAt = 'now';
      why.push('When: today, ending now');
    }
    const ans = c.answers?.on ? consoleOf(idx, c.answers.on) : null;
    let wins = windowsOf(p, c, why, asks, warn, p.on || ans || (prevOn?.by === 'said' ? prevOn : null), idx);
    if (p.daysAsk && c.answers?.days === 'span' && wins.length === 1) wins = [{ from: wins[0].from, to: minS(wins[0].to, addDays(wins[0].from, p.daysAsk - 1)) }];
    // hours on a weekend were played on one of its days, or some on each
    if (p.weekend && (p.minutes > 0 || p.rate) && c.sessions !== false && wins.length === 1 && wins[0].from === p.weekend.sat && wins[0].to === p.weekend.sun) {
      const { sat, sun } = p.weekend;
      const day = c.answers?.weekend;
      if (day === 'both') wins = [sat, sun].map((d) => ({ from: d, to: d }));
      else if (day === 'sat' || day === 'sun') wins = [{ from: p.weekend[day], to: p.weekend[day] }];
      else { asks.push({ kind: 'weekend', sat, sun }); wins = [{ from: sat, to: sat }]; }
    }
    const oneDay = wins.length >= 1 && wins.every((x) => x.from === x.to) && (wins.length === 1 || p.weekend) && wins[0].from === wins[0].to && (p.minutes > 0 || p.rate) && c.sessions !== false;
    const on = oneDay && !p.on ? null : guessOn(p, wins[0], c, idx, asks, why, prevOn);
    if (p.on) prevOn = p.on;
    // the hours: said, or a rate over the days ("2 hours a day" all summer), split over the stretches
    let minutes = p.minutes;
    let by = p.minutes_by;
    if (minutes == null && p.rate) {
      if (wins.length) { minutes = Math.round(p.rate * wins.reduce((a, x) => a + days(x.from, x.to), 0)); const over = wins.reduce((a, x) => a + days(x.from, x.to), 0); why.push(`${hoursADay(Math.round((p.rate / 60) * 10) / 10)} over ${over} ${over === 1 ? 'day' : 'days'}`); }
      else warn.push('Say when too, so the hours a day can be added up.');
    }
    if (by === 'vague' && minutes != null) why.push(`Hours: about ${Math.round(minutes / 60)}, from “${p.marks.find((x) => x.kind === 'hours') ? src.slice(p.marks.find((x) => x.kind === 'hours').start, p.marks.find((x) => x.kind === 'hours').end).trim() : ''}”`);
    const n = Math.max(1, wins.length);
    const each = minutes != null ? Math.floor(minutes / n) : null;
    const list = wins.length ? wins : [null];
    list.forEach((x, j) => {
      const m = each == null ? null : j === n - 1 ? minutes - each * (n - 1) : each;
      if (x && m && m / days(x.from, x.to) > 14 * 60) {
        const h = Math.round(m / 60 / days(x.from, x.to));
        warn.push(`That is about ${h} hours a day${m / days(x.from, x.to) > 24 * 60 ? ', more than a day has' : ''}. Check the hours and the dates. You can still save it.`);
      }
      if (j === n - 1 && x && (p.status === 'beaten' || p.status === 'completed')) c.beatInSentence = x.to;
      // one day with hours, where sessions can be logged: a session of that day, not a playthrough
      // a console you named that none of your copies is on (N64, with an Xbox copy): a play on that
      // console of its own, not a session (sessions go to the game's copy, whatever its console)
      const own = !p.on || (c.copies || []).some((k2) => k2 === p.on.platform || FAM(k2) === FAM(p.on.platform));
      const session = c.sessions !== false && own && !!x && x.from === x.to && m > 0 && m <= 24 * 60;
      res.plays.push({ on, from: x?.from || null, to: x?.to || null, minutes: m, minutes_by: m == null ? null : by, status: j === n - 1 ? p.status : null, separate: p.separate, why: j === 0 ? why : [], ...(session ? { session: true, end_at: p.endAt || null } : {}) });
    });
    for (const a of asks) if (!res.asks.some((b) => JSON.stringify(b) === JSON.stringify(a))) res.asks.push(a);
    for (const x of warn) if (!res.warn.includes(x)) res.warn.push(x);
  }
  // nothing you said made a play: no plays at all (the sheet's fields stay as they are)
  if (!res.marks.length) { res.plays = []; res.asks = []; res.warn = []; }
  res.marks.sort((a, b) => a.start - b.start);
  return res;
}

/** A play read from text as the body of POST /games/:id/playthroughs (dates at local noon / evening). */
export function playBody(p, said) {
  const at = (s, h) => { const [y, m, d] = parts(s); return new Date(y, m - 1, d, h).toISOString(); };
  const b = { platform: p.on?.platform || p.on?.label || 'other', separate: !!p.separate };
  if (p.from) { b.first_played_at = at(p.from, 12); b.last_played_at = at(p.to || p.from, 20); b.coarse = true; }
  if (p.minutes) b.minutes = Math.round(p.minutes);
  if (p.status) b.status = p.status;
  if (said) b.said = String(said).slice(0, 300);
  return b;
}

/** One play in a sentence: "Nintendo 64, 29 Jun – 31 Aug 1998, 100 hours". */
export function playWords(p) {
  const when = !p.from ? 'no dates' : p.from === p.to ? dayWords(p.from) : yearOf(p.from) === yearOf(p.to) ? `${dayWords(p.from).replace(/ \d{4}$/, '')} – ${dayWords(p.to)}` : `${dayWords(p.from)} – ${dayWords(p.to)}`;
  const h = Math.round((p.minutes / 60) * 10) / 10;
  const hrs = p.minutes == null ? 'no hours' : p.minutes < 60 ? `${p.minutes} minutes` : `${h} hour${h === 1 ? '' : 's'}`;
  return { on: p.on?.label || 'Somewhere', when, hours: hrs, perDay: p.from && p.minutes ? Math.round((p.minutes / 60 / days(p.from, p.to)) * 10) / 10 : null };
}

// ---------------------------------------------------------------------------------------------
// a game named in the sentence ("Banjo-Kazooie at release, 100 hours"), from the titles you have
// ---------------------------------------------------------------------------------------------
// (accents folded: "ragnarok" is Ragnarök, "pokemon" is Pokémon)
const plain = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const gnorm = (t) => plain(t).replace(/[’‘]/g, "'").replace(/[™®©]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9']+/g, ' ').replace(/'/g, '').trim();
const ROMAN = { ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10', xi: '11', xii: '12', xiii: '13', xiv: '14', xv: '15', xvi: '16' };
const DIGIT = Object.fromEntries(Object.entries(ROMAN).map(([r, d]) => [d, r]));
/** The same name with its numbers written the other way ("hades ii" and "hades 2"), never its first word. */
const numbered = (name) => name.split(' ').map((x, i) => (i && (ROMAN[x] || DIGIT[x])) || x).join(' ');
// "portal 2 hours" is two hours of Portal, also when Portal 2 is yours
const UNIT = /^ ?(?:hours?|hrs?|h|minutes?|mins?|m|days?|weeks?|months?|years?)\b/;
/**
 * A match has { id, title, start, end }. An ambiguous span has { choices, start, end }
 * and no default ID. No match returns null. The longest
 * name wins; a one-word name counts only when you wrote it with a capital or began with it
 * ("Control in 2019", not "in control"). Titles answer to their subtitle too ("Ocarina of Time").
 */
export function findGame(text, games) {
  const src = String(text || '');
  // the text, normalised, with each character's place in what you typed
  let n = ''; const at = [];
  for (let i = 0; i < src.length; i++) {
    let ch = plain(src[i])[0] ?? ' ';
    if (/[\u0300-\u036f]/.test(src[i])) continue; // (an accent typed as a character of its own)
    if (ch === '’' || ch === '‘' || ch === "'" || '™®©'.includes(ch)) continue;
    if (!/[a-z0-9]/.test(ch)) ch = ' ';
    if (ch === ' ' && (n.endsWith(' ') || !n)) continue;
    n += ch; at.push(i);
  }
  let best = null;
  for (const g of games || []) {
    const full = gnorm(g.title);
    if (!full) continue;
    const names = new Set([full, full.replace(/^the /, '')]);
    const [head, ...rest] = String(g.title).split(/\s*[:–—]\s+|\s+-\s+/);
    if (rest.length) { const sub = gnorm(rest.join(' ')); if (sub.split(' ').length >= 2 || sub.length >= 8) names.add(sub); const h = gnorm(head); if (h.split(' ').length >= 2) names.add(h); }
    for (const name of [...names]) names.add(numbered(name));
    for (const name of names) {
      if (name.length < 3 || (best && name.length < best.len)) continue;
      let i = n.indexOf(name);
      while (i >= 0) {
        const okL = i === 0 || n[i - 1] === ' '; const okR = i + name.length === n.length || n[i + name.length] === ' ';
        const one = !name.includes(' ');
        const start = at[i]; const end = at[i + name.length - 1] + 1;
        if (okL && okR && !(/ \d+$/.test(name) && UNIT.test(n.slice(i + name.length))) && (!one || (name.length >= 4 && (i === 0 || /[A-Z0-9]/.test(src[start]))))) {
          // Prefer a full title over another game's shortened alias for
          // the same words, regardless of which result was returned first.
          const exact = name === full;
          const same = best && best.start === start && best.end === end;
          if (!best || name.length > best.len || (same && exact && !best.exact)) {
            best = { id: g.id, title: g.title, start, end, len: name.length, exact };
          } else if (same && exact === best.exact && best.id !== g.id) {
            // Two editions can share a title or subtitle. Their order is
            // recent play, which says nothing about this particular session.
            best.choices ||= [{ id: best.id, title: best.title }];
            best.choices.push({ id: g.id, title: g.title });
          }
          break;
        }
        i = n.indexOf(name, i + 1);
      }
    }
  }
  if (!best) return null;
  if (best.choices) return { choices: best.choices, start: best.start, end: best.end };
  const { len, exact, ...hit } = best;
  return hit;
}

// Words beside a title that say how you played, not which game: "beat Hades", "Hades with Sam",
// "Minecraft survival". Anything else next to it may be the rest of another game's name.
const BESIDE = new Set(('with without alone solo coop co op online offline multiplayer campaign story mode dlc session sessions run runs level levels boss bosses ranked casual survival creative duos trios squads ' +
  'beat beaten finished finishing started starting tried trying continued continuing resumed streamed streaming watched enjoyed loved hated liked did done doing playing session logged log add added ' +
  'some more another bit little extra few nearly over out off by my our his her their your you he she they them me us him friend friends brother sister wife husband kids son daughter dad mom mum ' +
  'after before work school dinner lunch breakfast bed sleep morning afternoon evening night late early day daily every each not no never again still now soon later here there because but so if as ' +
  'yes ok okay hey hi please thanks fun good great bad boring awesome').split(' '));
/**
 * The longer name a found title may be part of, or null: with only Hollow Knight in the library,
 * "hollow knight silksong 3 hours" is not surely Hollow Knight. hit: findGame's { start, end };
 * marks: what the reader used (its hours and dates are no part of a name).
 * Returns { phrase, start, end } in what you typed.
 */
export function longerTitle(text, hit, marks = []) {
  const src = String(text || '');
  const used = (a, b) => marks.some((m) => m.kind !== 'game' && m.start < b && m.end > a);
  const part = (word) => { const x = gnorm(word); return !!x && !x.split(' ').every((y) => FILLER.has(y) || BESIDE.has(y)); };
  let { start, end } = hit;
  for (;;) {
    const m = /^(\s*:\s*|\s+[-–—]\s+|\s+)([^\s,;.!?():]+)/.exec(src.slice(end));
    if (!m || used(end + m[1].length, end + m[0].length) || !part(m[2])) break;
    end += m[0].length;
  }
  for (;;) {
    const m = /([^\s,;.!?():]+)(\s*:\s*|\s+[-–—]\s+|\s+)$/.exec(src.slice(0, start));
    if (!m || used(m.index, m.index + m[1].length) || !part(m[1])) break;
    start = m.index;
  }
  return start === hit.start && end === hit.end ? null : { phrase: src.slice(start, end), start, end };
}

// Approval screens must show minute-level differences even for long games.
export function exactPlaytime(minutes) {
  const m = Math.round(Number(minutes) || 0);
  const h = Math.floor(Math.abs(m) / 60), rest = Math.abs(m) % 60;
  return (m < 0 ? '−' : '') + (h ? h.toLocaleString() + 'h' : '') +
    (h && rest ? ' ' : '') + (rest || !h ? rest + 'm' : '');
}

// How the engine explains the dates it gave to older hours, in words for the game page. (The notes
// are saved with each game as the engine wrote them, so they are put into words here, where a
// library dated long ago reads the same as one dated today.)
/** @type {[RegExp, (m: RegExpMatchArray) => string][]} */
const DATE_REASONS = [
  [/^(\d+) min placed in the last (\d+) days/, (m) => `${exactPlaytime(Number(m[1]))} played in the ${m[2]} days before tracking began`],
  [/^Charting disabled for this game$/, () => 'You left these hours out of the charts'],
  [/^No dates available/, () => 'No dates are known, so these hours count only in your lifetime total'],
  [/^The rest does not fit after the first played date/, () => 'Some hours don’t fit after the first played date, so they count only in your lifetime total'],
  [/^Window set manually$/, () => 'You set these dates'],
  [/^Platform reports first and last played dates$/, () => 'The platform gave the first and last day played'],
  [/^(\d+) achievement\/trophy unlock times$/, (m) => `Dated by ${m[1]} ${m[1] === '1' ? 'achievement' : 'achievements'}`],
  [/^Bounded by date added\/first activity and last played$/, () => 'Between the first sign of play and the last day played'],
  [/^Only the last played date is known$/, () => 'Only the last day played is known'],
  [/^(\d+) launches reported$/, (m) => `Started ${m[1]} ${m[1] === '1' ? 'time' : 'times'}`],
  [/^Achievements unlocked after the platform's last played date/, () => 'Achievements came after the platform’s last played date, so play runs to the last one'],
  [/^An achievement unlocked long after the platform's last played date/, () => 'An achievement came long after the platform’s last played date, so one session is placed there'],
  [/^Played before the (release|account creation) date/, (m) => (m[1] === 'release' ? 'Played before the release date' : 'Played before the account was made')],
  [/^Clamped to release date$/, () => 'Not before the release date'],
];

/** "1 hour a day", "2.5 hours a day". */
export const hoursADay = (h) => `${h} ${h === 1 ? 'hour' : 'hours'} a day`;

/** One of the engine's notes on how it dated older hours, in plain words (any other note as it is). */
export function dateReason(note) {
  for (const [re, say] of DATE_REASONS) { const m = re.exec(note); if (m) return say(m); }
  return note;
}
