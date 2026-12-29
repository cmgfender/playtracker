// Call of Duty: the report Activision sends when you ask for your own data (support.activision.com/privacy),
// one HTML page. A heading names each game, a smaller one each list under it, and "… Match Data" lists every
// match with its start and end. Only those lists are read: the page also holds your address, purchases and
// where you signed in from, and none of that is looked at or kept.
import { platformKey } from './launchers.js';
import { normalizeTitle } from './titles.js';

const BETWEEN = 10 * 60_000; // matches less than this apart are one sitting: the wait for the next one is play too
const LONGEST = 6 * 3_600_000; // no match goes on longer: a broken end
const EARLIEST = Date.UTC(2015, 0, 1);
const APP_FROM = Date.UTC(2022, 9, 27); // Modern Warfare II, the first game played from the Call of Duty app
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const plain = (html) => html.replace(/<[^>]*>/g, ' ').replace(/&(#\d{1,7}|\w+);/g, (all, e) => (e[0] === '#' ? (Number(e.slice(1)) <= 0x10ffff ? String.fromCodePoint(Number(e.slice(1))) : '') : ENTITIES[e] ?? all)).replace(/\s+/g, ' ').trim();

/** Whether a page is Activision's report (it opens with its name). */
export const isActivisionReport = (text) => /<h[12][^>]*>[^<]*(match data|activision sar report)/i.test(text);

/** The elements of these names in their order, as [name, what is inside]. One left open ends the reading. */
export function* elements(html, names) {
  const open = new RegExp(`<(${names.join('|')})(?=[\\s>])[^>]*>`, 'gi');
  // (searched as it is: lower case can be longer, "İ" is two characters then, and every place after it is off)
  const closing = new Map(names.map((n) => [n, new RegExp(`</${n}`, 'gi')]));
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const name = m[1].toLowerCase();
    const shut = closing.get(name);
    shut.lastIndex = open.lastIndex;
    const end = shut.exec(html)?.index;
    if (end == null) return;
    yield [name, html.slice(open.lastIndex, end)];
    open.lastIndex = end;
  }
}
/** A row's cells (a cell need not be closed). */
export const cells = (row) => row.split(/<t[dh](?=[\s>])[^>]*>/i).slice(1).map((x) => plain(x.replace(/<\/t[dhr][\s\S]*$/i, '')));

/** A moment as the report writes it: "2024-12-06 22:13:58", in UTC. */
function moment(text) {
  const m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)(?::(\d\d))?(?:\.\d+)?\s*(?:Z|UTC)?$/i.exec(text || '');
  const t = m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) : NaN;
  return t >= EARLIEST ? t : NaN;
}

/** Where it was played: the console, or on a PC the store you signed in with. */
function platformOf(device, account) {
  const d = String(device).toLowerCase(); const a = platformKey(account);
  if (/^ps\d|playstation/.test(d)) return 'psn';
  if (/xbox|xb1|xsx|scarlett|durango/.test(d)) return 'xbox';
  if (/pc|win|steam|battle/.test(d)) return ['steam', 'battlenet', 'xbox'].includes(a) ? a : 'pc';
  return ['psn', 'xbox', 'steam', 'battlenet'].includes(a) ? a : 'import';
}

export function callOfDuty(files, now = Date.now()) {
  const games = new Map(); // platform and title -> { title, platform, matches: start and end -> [start, end] }
  let game = ''; let list = ''; let undated = 0;
  for (const f of files) {
    for (const [name, inside] of elements(f.text, ['h1', 'h2', 'table'])) {
      if (name === 'h1') { game = plain(inside); list = ''; continue; }
      if (name === 'h2') { list = plain(inside); continue; }
      if (!game || !/match data/i.test(list)) continue;
      const rows = inside.split(/<tr(?=[\s>])[^>]*>/i).slice(1);
      const head = cells(rows[0] || '').map((x) => x.toLowerCase());
      const col = (re) => head.findIndex((x) => re.test(x));
      const [from, to, device, account] = [col(/^match start/), col(/^match end/), col(/^device type|^platform/), col(/^account type/)];
      // (Warzone 2.0 was renamed Warzone, the name everything else knows it by)
      const title = game.replace(/^(call of duty: warzone) 2(\.0)?$/i, '$1');
      for (const r of rows.slice(1)) {
        const c = cells(r);
        if (!c.some(Boolean)) continue;
        const start = moment(c[from]); const end = moment(c[to]);
        if (!(end > start) || end - start > LONGEST || end > now + 86_400_000) { undated++; continue; }
        const platform = platformOf(c[device] ?? '', c[account] ?? '');
        const key = `${platform}|${title}`;
        const g = games.get(key) || { title, platform, matches: new Map() }; games.set(key, g);
        g.matches.set(`${start}:${end}`, [start, end]); // (the report lists some matches twice)
      }
    }
  }
  const rows = [...games.values()].map((g) => {
    const sittings = [];
    for (const [start, end] of [...g.matches.values()].sort((a, b) => a[0] - b[0])) {
      const had = sittings.at(-1);
      if (had && start - had[1] < BETWEEN) had[1] = Math.max(had[1], end); else sittings.push([start, end]);
    }
    const sessions = sittings.map(([a, b]) => ({ started_at: new Date(a).toISOString(), ended_at: new Date(b).toISOString(), minutes: Math.round((b - a) / 60_000) })).filter((s) => s.minutes > 0);
    return { title: g.title, platform: g.platform, playtime_minutes: sessions.reduce((n, s) => n + s.minutes, 0), last_played: sessions.at(-1)?.ended_at, sessions };
  }).filter((r) => r.sessions.length);
  return { rows, left_out: 0, place, notes: [
    ...(rows.length ? ['Time in matches, with waits of up to 10 minutes between them. Campaign play and menus are not in Activision’s report.'] : ['There are no matches with a start and an end in this report.']),
    ...(undated && rows.length ? [`${undated.toLocaleString('en-US')} ${undated === 1 ? 'match has' : 'matches have'} no usable start and end, and ${undated === 1 ? 'was' : 'were'} left out.`] : []),
  ] };
}

/**
 * Where each game's matches belong in this library. Steam, Xbox and PlayStation count the games since Modern
 * Warfare II as one, the Call of Duty app. An account that counts the app has their hours already, so their
 * matches are its sessions: under their own names they would be counted a second time.
 */
function place(db, rows) {
  const counted = db.prepare('SELECT e.platform, e.ext_id, e.title, g.title game FROM entries e JOIN games g ON g.id = e.game_id WHERE e.account_id IS NOT NULL AND e.excluded = 0 AND e.playtime_min > 0').all();
  const has = (platform, title) => counted.some((e) => e.platform === platform && (normalizeTitle(e.game) === title || normalizeTitle(e.title) === title));
  // (on Steam "Call of Duty" is also the game of 2003)
  const app = new Map(counted.filter((e) => normalizeTitle(e.title) === 'call of duty' && (e.platform !== 'steam' || e.ext_id === '1938090')).map((e) => [e.platform, e.game]));
  const out = new Map(); const moved = new Set();
  for (const r of rows) {
    const inApp = app.has(r.platform) && Date.parse(r.sessions[0].started_at) >= APP_FROM && !has(r.platform, normalizeTitle(r.title));
    const title = inApp ? app.get(r.platform) : r.title;
    if (inApp) moved.add(r.title);
    const key = `${r.platform}|${title}`; const had = out.get(key);
    if (!had) { out.set(key, { ...r, title }); continue; }
    had.sessions = [...had.sessions, ...r.sessions].sort((a, b) => (a.started_at < b.started_at ? -1 : 1));
    had.playtime_minutes += r.playtime_minutes;
    had.last_played = had.last_played > r.last_played ? had.last_played : r.last_played;
  }
  return { rows: [...out.values()], notes: moved.size ? [`Matches of ${[...moved].join(', ')} are filed under Call of Duty, because your account counts them together there.`] : [] };
}
