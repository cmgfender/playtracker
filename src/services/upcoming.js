// Games you want that are still to come, with the day each comes out (GET /releases/upcoming, and the
// calendar link for upcoming releases): your Steam wishlist, read with the account's own sync, and the
// games marked Wishlist here, whose dates IGDB knows.
//
// A date is kept as exactly as the store tells it: '2027-03-05', '2027-03', '2027-Q1' or '2027'. Both
// keep a full timestamp behind a vaguer date, and that day would be made up.
import { dayKey } from './stats.js';
import { normalizeTitle } from './titles.js';

const DAY = 86_400_000;
const LATEST = Date.UTC(9999, 0) / 1000; // (a time past what a date can hold is no date)
/** A game stays this long after it came out, so its day does not vanish from the calendar that morning. */
export const STAYS_DAYS = 60;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The first and last day a date can mean, or null when it is none. */
export function span(on) {
  const m = /^(\d{4})(?:-(\d\d)(?:-(\d\d))?|-Q([1-4]))?$/.exec(on || '');
  if (!m) return null;
  const y = Number(m[1]);
  if (m[3]) return { first: on, last: on };
  const [from, to] = m[2] ? [Number(m[2]) - 1, Number(m[2])] : m[4] ? [(m[4] - 1) * 3, m[4] * 3] : [0, 12];
  return { first: isoDay(Date.UTC(y, from, 1)), last: isoDay(Date.UTC(y, to, 0)) };
}
export const precision = (on) => (!span(on) ? null : on.length === 10 ? 'day' : on.includes('Q') ? 'quarter' : on.length === 7 ? 'month' : 'year');
/** 'March 2027', 'Q1 2027', '2027'. */
export function spoken(on) {
  const p = precision(on);
  if (p === 'month') return `${MONTHS[Number(on.slice(5)) - 1]} ${on.slice(0, 4)}`;
  return p === 'quarter' ? `${on.slice(5)} ${on.slice(0, 4)}` : on;
}

const cut = (day, how) => (how === 'day' ? day : how === 'month' ? day.slice(0, 7) : how === 'quarter' ? `${day.slice(0, 4)}-Q${Math.ceil(Number(day.slice(5, 7)) / 3)}` : how === 'year' ? day.slice(0, 4) : null);

let pacificDays = null; // (made when first needed: making one takes a while on a phone, and most starts read no Steam release)
const pacific = () => (pacificDays ??= new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }));
/** A Steam release (IStoreBrowseService's `release`): its day in Pacific time, as the store shows it, no closer than the store says. */
export function steamDate(release) {
  const t = Number(release?.steam_release_date);
  if (!(t > 0 && t < LATEST)) return null;
  const p = Object.fromEntries(pacific().formatToParts(t * 1000).map((x) => [x.type, x.value]));
  const day = `${p.year}-${p.month}-${p.day}`;
  if (!release.is_coming_soon) return day;
  // (a way of saying it this version does not know is taken as no date, never as a day)
  return cut(day, { date_full: 'day', date_month: 'month', date_quarter: 'quarter', date_year: 'year' }[release.coming_soon_display]);
}

/** The next release of an IGDB game from its release_dates, one per console and region: the earliest still to come. */
export function igdbDate(game, now = Date.now()) {
  const since = now - STAYS_DAYS * DAY;
  // out before that on anything: no release to wait for
  if (Number(game?.first_release_date) > 0 && game.first_release_date * 1000 < since) return null;
  const how = (d) => {
    const f = String(d?.date_format?.format || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return /^YYYYMM(MM)?DD$/.test(f) ? 'day' : /^YYYYMM(MM)?$/.test(f) ? 'month' : /^YYYYQ[1-4]$/.test(f) ? 'quarter' : f === 'YYYY' ? 'year' : null;
  };
  const first = (Array.isArray(game?.release_dates) ? game.release_dates : [])
    .filter((d) => Number(d?.date) * 1000 >= since && d.date < LATEST && how(d)).sort((a, b) => a.date - b.date)[0];
  return first ? cut(isoDay(first.date * 1000), how(first)) : null;
}

const parse = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };
const CLOSER = { day: 4, month: 3, quarter: 2, year: 1 };

/** The dates IGDB gave for wished games: { at, dates: { igdb id: date or null } }. */
export const wishDates = (db) => parse(db.prepare("SELECT value FROM settings WHERE key = 'wish_dates'").get()?.value);

export function upcomingReleases(db, now = Date.now()) {
  const since = dayKey(now - STAYS_DAYS * DAY);
  const today = dayKey(now);
  const found = new Set();
  const known = new Map(); // title, Steam app or IGDB game -> its release
  const closer = (a, b) => ((CLOSER[precision(b)] || 0) > (CLOSER[precision(a)] || 0) ? b : a);
  const add = (r) => {
    const keys = [`t:${normalizeTitle(r.title)}`, r.steam_appid && `s:${r.steam_appid}`, r.igdb_id && `g:${r.igdb_id}`].filter(Boolean);
    // on both, or wished for under two names: one release, with the closer date (the first's when they are as close)
    const same = [...new Set(keys.map((k) => known.get(k)).filter(Boolean))];
    const one = [...same, { ...r, keys }].reduce((had, x) => ({ ...had, on: closer(had.on, x.on), url: had.url || x.url,
      steam_appid: had.steam_appid ?? x.steam_appid, game_id: had.game_id ?? x.game_id, igdb_id: had.igdb_id ?? x.igdb_id,
      wishlists: [...new Set([...had.wishlists, ...x.wishlists])], keys: [...new Set([...had.keys, ...x.keys])] }));
    for (const k of one.keys) { found.delete(known.get(k)); known.set(k, one); }
    found.add(one);
  };
  let steam = null;
  for (const a of db.prepare("SELECT state FROM accounts WHERE platform = 'steam' AND enabled = 1 ORDER BY id").all()) {
    const s = parse(a.state);
    const w = s.wishlist;
    if (!w || w.steamid !== s.steamid64) continue; // (another profile's)
    steam = { checked_at: Math.max(steam?.checked_at || 0, w.at), games: (steam?.games || 0) + (w.total || 0) };
    for (const g of w.games || []) add({ title: g.title, on: g.on, wishlists: ['steam'], steam_appid: g.id, igdb_id: null, game_id: null, url: `https://store.steampowered.com/app/${g.id}` });
  }
  const dates = wishDates(db).dates || {};
  for (const g of db.prepare(`SELECT g.id, g.title, m.igdb_id, m.url, m.release_date FROM games g LEFT JOIN game_meta m ON m.game_id = g.id
    WHERE g.status = 'wishlist' AND g.hidden = 0 ORDER BY g.id`).all()) {
    const asked = g.igdb_id != null && Object.hasOwn(dates, g.igdb_id);
    // a wish for a game that is out long ago waits for no release
    if (g.release_date && g.release_date < now - STAYS_DAYS * DAY) continue;
    add({ title: g.title, on: asked ? dates[g.igdb_id] : null, wishlists: ['vestigo'], steam_appid: null, igdb_id: g.igdb_id, game_id: g.id, url: g.url || null });
  }
  // a game you hid stays out, whichever wishlist it is on
  for (const g of db.prepare('SELECT title FROM games WHERE hidden = 1').all()) found.delete(known.get(`t:${normalizeTitle(g.title)}`));

  const releases = []; let undated = 0;
  for (const { keys, ...r } of found) {
    const s = span(r.on);
    const p = precision(r.on);
    // a year alone is no place on a calendar
    if (!s || p === 'year') { undated++; continue; }
    if (s.last < (p === 'day' ? since : today)) continue;
    releases.push({ ...r, precision: p, date_text: p === 'day' ? null : spoken(r.on), out: p === 'day' && r.on <= today });
  }
  releases.sort((a, b) => (span(a.on).first < span(b.on).first ? -1 : span(a.on).first > span(b.on).first ? 1 : a.title.localeCompare(b.title)));
  return { releases, undated, steam };
}
