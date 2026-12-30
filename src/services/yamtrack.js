// Yamtrack (github.com/FuzzyGrim/Yamtrack), the self-hosted media tracker: its CSV in, a CSV it
// imports out, and an automatic send of your games to your Yamtrack server.
//
// Yamtrack's CSV (Settings › Import/Export there) has one row per entry of any media:
//   media_id, source, media_type, title, image, season_number, episode_number, score, progress,
//   status, start_date, end_date, notes, created_at, progressed_at
// For games media_type is "game", source "igdb" (media_id the IGDB id) or "manual" (a UUID), score
// 0-10, progress the time played ("3h 00min"; a bare number is HOURS to Yamtrack), status
// Completed | In progress | Planning | Paused | Dropped. A replayed game has one row per playthrough.
//
// Yamtrack has no API to write to (its webhooks only take TV and films from Jellyfin, Plex and
// Emby). The send does what you would do in its web UI: signs in with your username and password
// and uploads this CSV to Import › Yamtrack in its "new" mode, which merges: an entry already there
// only gains (time played only goes up, the status only moves forward, empty score, notes and
// dates are filled), nothing there is deleted or replaced. Only games whose time, status, rating or
// notes changed since the last send are sent.
import { dayOf } from './statusdates.js';
import crypto from 'node:crypto';
import { parseCsv, importRows, noteInvalidPlaytime, formulaSafe } from './importer.js';
import { normalizeTitle } from './titles.js';
import { HttpError } from '../util.js';
import { BRAND } from '../brand.js';
import { baseUrl } from '../providers/address.js';

export { baseUrl };

const MIN = 60_000;

/** The columns Yamtrack's own export writes, in its order (created_at left out: it sets that itself). */
export const YAMTRACK_COLS = ['media_id', 'source', 'media_type', 'title', 'image', 'season_number', 'episode_number', 'score', 'progress', 'status', 'start_date', 'end_date', 'notes', 'progressed_at'];

/** Is this text a Yamtrack CSV export? (its header names media_type and media_id) */
export function isYamtrackCsv(text) {
  const head = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0].toLowerCase();
  return /(^|[,;\t"])media_type\b/.test(head) && /(^|[,;\t"])media_id\b/.test(head);
}

/**
 * Yamtrack's time played to minutes, read as Yamtrack reads it: "3h 00min", "3h", "45min", "5:30"
 * (h:mm) and a bare number (hours, "1.5" is 1h 30m). Anything else is 0.
 */
export function yamtrackMinutes(v) {
  return readProgress(v) ?? 0;
}

// Keep invalid values distinct from an actual zero until the preview can flag them.
function readProgress(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return 0;
  let m = /^(\d+(?:\.\d+)?)$/.exec(s);
  if (m) return Math.round(Number(m[1]) * 60);
  m = /^(\d+):([0-5]?\d)$/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*min)?$/.exec(s);
  if (m && (m[1] || m[2]) && !(m[1] && Number(m[2]) >= 60)) return Number(m[1] || 0) * 60 + Number(m[2] || 0);
  return null;
}

/** Minutes as Yamtrack writes them ("3h 05min", "45min"): never a bare number, which it reads as hours. */
export function yamtrackDuration(min) {
  const n = Math.max(0, Math.round(Number(min) || 0));
  const h = Math.floor(n / 60);
  const m = n % 60;
  return h ? `${h}h ${String(m).padStart(2, '0')}min` : `${m}min`;
}

const FROM_YAMTRACK = { completed: 'completed', 'in progress': 'playing', planning: 'backlog', paused: 'paused', dropped: 'dropped' };
// the furthest along wins when a game has several entries (a replay in progress after a completion)
const RANK = { completed: 5, playing: 4, paused: 3, dropped: 2, backlog: 1 };

const date = (v) => {
  const s = String(v ?? '').trim();
  if (!s) return null;
  // (a day entered without a time comes out as midnight UTC, the evening before anywhere west of Greenwich)
  const day = /^(\d{4}-\d{2}-\d{2})(?:[ T]00:00:00(?:\.0+)?(?:Z|\+00:?00))?$/.exec(s);
  const t = Date.parse(day ? `${day[1]}T12:00:00` : s.replace(' ', 'T'));
  return Number.isFinite(t) && t > Date.UTC(1971, 0, 1) ? t : null;
};
const VESTIGO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const isoOf = (t) => (t ? new Date(t).toISOString() : '');

/**
 * Yamtrack's rows as Vestigo import rows: its games only, one row per game (a replay's entries
 * add up), with the IGDB id where Yamtrack has one. Other media are counted, not imported.
 */
export function yamtrackGames(text) {
  // Floppy, which grew out of Yamtrack, says what kind each row is, and has a "status" of the game itself
  // (released, in early access) in front of yours
  const floppy = /^\uFEFF?"?row_type"?,/i.test(text);
  const rows = parseCsv(floppy ? text.replace(/,("?)status\1(?=,)/i, ',$1release_status$1') : text, { commaOnly: true })
    .filter((r) => !floppy || String(r.row_type).toLowerCase() === 'media'); // (not its lists, nor what you own)
  const games = new Map();
  const warnings = {};
  let otherMedia = 0;
  for (const r of rows) {
    const type = String(r.media_type || '').toLowerCase();
    if (type !== 'game') { if (type) otherMedia++; continue; }
    const title = String(r.title || '').trim();
    if (!title) continue;
    const source = String(r.source || '').toLowerCase();
    const id = String(r.media_id || '').trim();
    const key = id ? `${source}:${id}` : `title:${title.toLowerCase()}`;
    const g = games.get(key) || { title, source, id, image: '', minutes: 0, status: null, score: null, notes: [], first: null, last: null, ends: {} };
    // (hours Vestigo sent to Floppy, or Floppy read from Vestigo, are here already and would add to your own)
    const duration = floppy && /^vestigo$/i.test(String(r.entry_source || '').trim()) ? 0 : readProgress(r.progress);
    if (duration === null) noteInvalidPlaytime(warnings, title);
    else g.minutes += duration;
    const st = FROM_YAMTRACK[String(r.status || '').trim().toLowerCase()];
    if (st && (!g.status || RANK[st] > RANK[g.status])) g.status = st;
    const score = Number(r.score);
    if (r.score !== '' && Number.isFinite(score) && score > 0) g.score = Math.max(g.score ?? 0, Math.min(10, score));
    const note = String(r.notes || '').trim();
    if (note && !g.notes.includes(note)) g.notes.push(note);
    const start = date(r.start_date);
    if (start && (!g.first || start < g.first)) g.first = start;
    // its end date says when that status was reached (the first completion, the first drop)
    const end = date(r.end_date);
    if (st && end && (!g.ends[st] || end < g.ends[st])) g.ends[st] = end;
    for (const v of [r.end_date, r.progressed_at]) {
      const t = date(v);
      if (t && (!g.last || t > g.last)) g.last = t;
    }
    if (!g.image && /^https?:\/\//i.test(r.image || '') && !/\/none\.svg$|img_none/i.test(r.image)) g.image = r.image;
    games.set(key, g);
  }
  // (those IGDB knows first: of two games with one title, the match goes to the first)
  const list = [...games.values()].sort((a, b) => (b.source === 'igdb') - (a.source === 'igdb')).map((g) => ({
    title: g.title,
    // (an id Vestigo made, see manualId: a game it kept apart from any other of its title)
    ...(g.source === 'manual' && VESTIGO_ID.test(g.id) && { whole_key: g.id }),
    // no platform: Yamtrack doesn't say where a game was played, so a game one of your accounts
    // tracks keeps that account's total (the file adds dates and details), as any import
    platform: 'import',
    whole_game: g.source === 'igdb' && /^\d+$/.test(g.id) ? Number(g.id) : true, // (which of two games with one title)
    playtime_minutes: g.minutes,
    last_played: g.minutes > 0 && g.last ? isoOf(g.last) : '',
    first_played: g.minutes > 0 && g.first ? isoOf(g.first) : '',
    status: g.status || '',
    // when you started it, completed it, dropped it: as Yamtrack's start and end dates say
    started_on: g.first ? dayOf(g.first) : '',
    completed_on: g.ends.completed ? dayOf(g.ends.completed) : '',
    dropped_on: g.status === 'dropped' && g.ends.dropped ? dayOf(g.ends.dropped) : '',
    // Vestigo rates in stars (2 per star)
    rating: g.score ? Math.max(2, Math.round(g.score / 2) * 2) : '',
    notes: g.notes.join('\n\n'),
    cover_url: g.image,
    igdb_id: g.source === 'igdb' && /^\d+$/.test(g.id) ? Number(g.id) : null,
  }));
  return { games: list, otherMedia, rows: rows.length, warnings, app: floppy ? 'Floppy' : 'Yamtrack' };
}

/**
 * Different games with one title (Doom of 1993 and of 2016: two IGDB entries). One of them goes by the
 * title, as any row does; the others are returned, to be games of their own.
 */
function sameTitles(db, games) {
  const by = new Map();
  for (const g of games) if (g.igdb_id) { const k = normalizeTitle(g.title); by.set(k, [...(by.get(k) || []), g]); }
  // the one an earlier file, or an account, already has under that title
  const here = db.prepare(`SELECT m.igdb_id FROM games g JOIN game_meta m ON m.game_id = g.id JOIN entries e ON e.game_id = g.id
    WHERE g.norm_title = ? AND m.igdb_id IS NOT NULL ORDER BY e.ext_id = 'import:' || g.norm_title DESC, e.account_id IS NULL, g.id`);
  const apart = new Set();
  for (const [norm, list] of by) {
    if (list.length < 2) continue;
    const known = here.all(norm).map((r) => r.igdb_id).find((id) => list.some((g) => g.igdb_id === id));
    const main = list.find((g) => g.igdb_id === known) || list.reduce((a, b) => (b.playtime_minutes > a.playtime_minutes ? b : a));
    for (const g of list) if (g !== main) apart.add(g);
  }
  return apart;
}

/**
 * Import a Yamtrack CSV: its games join the library as any import does (empty details filled,
 * totals only grow, untracked hours become dated history), and a game new here, or one IGDB has
 * not matched yet, takes Yamtrack's IGDB entry.
 */
export function importYamtrack(db, text, { settings, now = Date.now() } = {}) {
  if (!isYamtrackCsv(text)) throw new HttpError(400, 'That is not a Yamtrack CSV: export it in Yamtrack under Settings › Import / Export › Export CSV');
  const { games, otherMedia, rows, warnings, app } = yamtrackGames(text);
  const apart = sameTitles(db, games);
  const res = importRows(db, [...games].sort((a, b) => apart.has(a) - apart.has(b)).map((g) => {
    const { igdb_id: id, ...row } = g;
    return { ...row, ...(apart.has(g) && { account: `igdb ${id}`, separate_play: true, vestigo_group: id }) };
  }), { settings, now });
  Object.assign(res, warnings);
  res.yamtrack_app = app;
  res.yamtrack_rows = rows;
  res.yamtrack_games = games.length;
  res.other_media = otherMedia;
  res.matches = 0;
  const gameOf = db.prepare('SELECT id FROM games WHERE norm_title = ? ORDER BY id LIMIT 1');
  const metaOf = db.prepare('SELECT igdb_id, matched_by, locked FROM game_meta WHERE game_id = ?');
  const setMeta = db.prepare(`INSERT INTO game_meta(game_id, igdb_id, matched_by, locked, fetched_at, tries) VALUES (?, ?, 'import', 0, 0, 0)
    ON CONFLICT(game_id) DO UPDATE SET igdb_id = excluded.igdb_id, matched_by = 'import', fetched_at = 0, tries = 0, name = NULL, slug = NULL, url = NULL, summary = NULL,
      release_date = NULL, rating = NULL, rating_count = NULL, ttb_main = NULL, ttb_extra = NULL, ttb_complete = NULL, cover_image = NULL`);
  const held = db.prepare('SELECT 1 FROM game_meta m JOIN games g ON g.id = m.game_id WHERE m.igdb_id = ? AND g.norm_title = ?');
  const dropTags = db.prepare('DELETE FROM game_tags WHERE game_id = ?');
  const apartOf = db.prepare("SELECT game_id id FROM entries WHERE ext_id = ?");
  for (const g of games) {
    if (!g.igdb_id) continue;
    const norm = normalizeTitle(g.title);
    const id = (apart.has(g) ? apartOf.get(`import:igdb ${g.igdb_id}:${norm}`) : gameOf.get(norm))?.id;
    if (!id) continue;
    const m = metaOf.get(id);
    if (m?.igdb_id !== g.igdb_id && held.get(g.igdb_id, normalizeTitle(g.title))) continue; // (another game of this title is that one)
    // only where IGDB has nothing yet, or matched by the title alone; a match you picked stays
    if (m && (m.locked || m.igdb_id === g.igdb_id || (m.igdb_id != null && m.matched_by !== 'title'))) continue;
    setMeta.run(id, g.igdb_id);
    dropTags.run(id);
    res.matches++;
  }
  return res;
}

const TO_YAMTRACK = { playing: 'In progress', completed: 'Completed', beaten: 'Completed', paused: 'Paused', dropped: 'Dropped', backlog: 'Planning', wishlist: 'Planning' };

/** A stable UUID for a game IGDB has not matched, so every send lands on the same Yamtrack entry. */
export function manualId(gameId, salt = '') {
  const h = crypto.createHash('sha1').update(`vestigo:${salt}:${gameId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Your games as Yamtrack rows, one per game: every platform's time added up (copies you stopped
 * counting and assumed hours left out). Hidden games are left out. A game IGDB matched goes as
 * that IGDB entry (the one Yamtrack lists); one it has not, as a manual entry with an id of its own.
 * No end date: Yamtrack keeps a replay apart by its end date, so sending one would add a new
 * playthrough each time the date moved. The last time played goes in progressed_at instead.
 */
export function yamtrackRows(db, { gameIds = null, salt = '' } = {}) {
  const rows = db.prepare(`SELECT g.id, g.title, g.status, g.rating, g.notes, g.cover_url, m.igdb_id, m.cover_image,
      COALESCE(SUM(CASE WHEN e.excluded = 0 AND e.ext_id NOT LIKE 'assumed:%' THEN e.playtime_min END), 0) minutes,
      MAX(CASE WHEN e.excluded = 0 THEN e.last_played_at END) last_played,
      MIN(CASE WHEN e.excluded = 0 THEN json_extract(e.hist, '$.first_played_at') END) first_hist,
      (SELECT MIN(COALESCE(s.started_at, s.window_start)) FROM sessions s JOIN entries x ON x.id = s.entry_id WHERE x.game_id = g.id AND x.excluded = 0 AND s.kind = 'play') first_session
    FROM games g JOIN entries e ON e.game_id = g.id LEFT JOIN game_meta m ON m.game_id = g.id
    WHERE g.hidden = 0
    GROUP BY g.id ORDER BY g.title COLLATE NOCASE`).all();
  const only = gameIds ? new Set(gameIds) : null;
  const out = [];
  for (const r of rows) {
    if (only && !only.has(r.id)) continue;
    // a game never played and never set to anything says nothing to Yamtrack
    if (!r.minutes && (r.status === 'unset' || !TO_YAMTRACK[r.status])) continue;
    const status = TO_YAMTRACK[r.status] || 'In progress';
    const first = [r.first_hist, r.first_session].filter((t) => t > 0).sort((a, b) => a - b)[0] || null;
    const image = [r.cover_url, r.cover_image].find((u) => /^https?:\/\//i.test(u || '')) || '';
    out.push({
      game_id: r.id,
      media_id: r.igdb_id ? String(r.igdb_id) : manualId(r.id, salt),
      source: r.igdb_id ? 'igdb' : 'manual',
      media_type: 'game',
      title: r.title,
      image,
      season_number: '', episode_number: '',
      score: r.rating ? String(Math.min(10, r.rating)) : '',
      progress: r.minutes ? yamtrackDuration(r.minutes) : '',
      status,
      start_date: r.minutes && first ? isoOf(first) : '',
      end_date: '',
      notes: r.notes || '',
      progressed_at: r.minutes && r.last_played ? isoOf(r.last_played) : '',
    });
  }
  return out;
}

/**
 * Rows as Yamtrack's CSV: every value quoted, as its own export writes them. A file you may open in a
 * spreadsheet has text that looks like a formula marked with an apostrophe; what is sent straight to
 * Yamtrack (plain) does not, because Yamtrack would keep the apostrophe in the title or the note.
 */
export function yamtrackCsv(rows, { plain = false } = {}) {
  const esc = (v) => { const s = String(v ?? ''); return `"${(plain ? s : formulaSafe(s)).replace(/"/g, '""')}"`; };
  return [YAMTRACK_COLS.map(esc).join(','), ...rows.map((r) => YAMTRACK_COLS.map((c) => esc(r[c])).join(','))].join('\r\n') + '\r\n';
}

/** What a game's row says, so a send only carries games that changed. */
export const signature = (r) => crypto.createHash('sha1').update([r.media_id, r.title, r.progress, r.status, r.score, r.notes, r.start_date].join('\u0001')).digest('hex').slice(0, 16);

// ------------------------------------------------------------------------------- the send

class Cookies {
  constructor() { this.jar = new Map(); }
  take(res) {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
    for (const c of list) {
      const [pair, ...attrs] = c.split(';');
      const i = pair.indexOf('=');
      if (i < 1) continue;
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      const expired = attrs.some((a) => /^\s*max-age=0\b/i.test(a)) || value === '' || value === '""';
      if (expired) this.jar.delete(name); else this.jar.set(name, value);
    }
  }
  get(name) { return this.jar.get(name); }
  header() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
}

export class YamtrackError extends Error {
  constructor(message, { status = 502, kind = 'error' } = {}) { super(message); this.status = status; this.kind = kind; }
}

/**
 * A signed-in session with a Yamtrack server: the sign-in form, then its CSV import, with the
 * CSRF token Django asks for. The session is kept between sends and renewed when it lapses.
 */
export class YamtrackClient {
  constructor({ url, username, password, fetch: f = globalThis.fetch, timeout = 30_000 }) {
    this.base = baseUrl(url);
    this.username = username;
    this.password = password;
    this.fetch = f;
    this.timeout = timeout;
    this.cookies = new Cookies();
    this.signedIn = false;
  }

  async request(path, { method = 'GET', body, headers = {} } = {}) {
    const url = `${this.base}${path}`;
    let res;
    try {
      res = await this.fetch(url, {
        method, body, redirect: 'manual', signal: AbortSignal.timeout(this.timeout),
        headers: { 'User-Agent': `${BRAND.name}`, Accept: 'text/html,*/*', Cookie: this.cookies.header(), ...(method === 'POST' ? { Origin: new URL(this.base).origin, Referer: url } : {}), ...headers },
      });
    } catch (err) {
      const why = err.name === 'TimeoutError' ? 'did not answer in time' : (err.cause?.code || err.message);
      throw new YamtrackError(`Could not reach Yamtrack at ${this.base} (${why})`, { kind: 'unreachable' });
    }
    this.cookies.take(res);
    return res;
  }

  /** The CSRF token for a form: the one in the page, else the cookie's. */
  static formToken(html) {
    return /name=["']csrfmiddlewaretoken["']\s+value=["']([^"']+)/i.exec(html)?.[1] || /value=["']([^"']+)["']\s+name=["']csrfmiddlewaretoken/i.exec(html)?.[1] || null;
  }

  async signIn() {
    this.cookies = new Cookies();
    this.signedIn = false;
    const page = await this.request('/accounts/login/');
    if (page.status === 404) throw new YamtrackError(`${this.base} has no Yamtrack sign-in page. Check the address (include any sub-path, e.g. https://example.com/yamtrack).`, { kind: 'address', status: 400 });
    if (page.status >= 300 && page.status < 400) {
      // signed in already (a proxy in front), or sent elsewhere (single sign-on only)
      const to = page.headers.get('location') || '';
      if (/accounts\/login/.test(to) || !/^\//.test(to)) throw new YamtrackError('Yamtrack sends its sign-in elsewhere (single sign-on). The send needs a Yamtrack username and password.', { kind: 'auth', status: 400 });
    }
    const html = await page.text();
    if (page.status !== 200 || !/csrfmiddlewaretoken/.test(html)) throw new YamtrackError(`${this.base} did not answer like Yamtrack (HTTP ${page.status}). Check the address.`, { kind: 'address', status: 400 });
    const token = YamtrackClient.formToken(html) || this.cookies.get('csrftoken');
    const form = new URLSearchParams({ csrfmiddlewaretoken: token, login: this.username, password: this.password, remember: 'on' });
    const res = await this.request('/accounts/login/', { method: 'POST', body: form.toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    if (res.status === 403) throw new YamtrackError('Yamtrack refused the sign-in (CSRF check). If it runs behind a proxy, set its URLS variable to the address you use here.', { kind: 'csrf', status: 400 });
    if (res.status !== 302 || !this.cookies.get('sessionid')) {
      const body = res.status === 200 ? await res.text() : '';
      if (/too many|rate/i.test(body)) throw new YamtrackError('Yamtrack is blocking sign-ins for a while after too many attempts. Try again later.', { kind: 'auth', status: 429 });
      throw new YamtrackError('Yamtrack did not accept that username and password.', { kind: 'auth', status: 400 });
    }
    // Django renews the CSRF token at sign-in: the cookie holds the new one
    this.signedIn = true;
    return true;
  }

  /** Upload a CSV to Yamtrack's import in "new" (merge) mode. Yamtrack queues it and imports it in the background. */
  async upload(csv, { retry = true } = {}) {
    if (!this.signedIn) await this.signIn();
    const token = this.cookies.get('csrftoken');
    const form = new FormData();
    form.set('csrfmiddlewaretoken', token || '');
    form.set('mode', 'new');
    form.set('yamtrack_csv', new Blob([csv], { type: 'text/csv' }), 'vestigo.csv');
    const res = await this.request('/import/yamtrack', { method: 'POST', body: form });
    const to = res.headers.get('location') || '';
    // the session lapsed (signed out, a restart that dropped it): sign in again, once
    if ((res.status === 302 && /accounts\/login/.test(to)) || res.status === 403) {
      if (!retry) throw new YamtrackError(res.status === 403 ? 'Yamtrack refused the upload (CSRF check)' : `Yamtrack signed ${BRAND.name} out`, { kind: 'auth' });
      this.signedIn = false;
      return this.upload(csv, { retry: false });
    }
    if (res.status === 302 || res.status === 200) return true;
    throw new YamtrackError(`Yamtrack answered the import with HTTP ${res.status}`);
  }
}

/**
 * The automatic send: after a sync that changed something (and every half hour for changes you
 * made by hand), the games whose row changed since the last send go to Yamtrack in one upload.
 * What was sent is remembered per game (yamtrack_sent), so a game goes again only when it changes.
 */
export class YamtrackSync {
  constructor({ db, settings, log, fetch: f }) {
    this.db = db;
    this.settings = settings;
    this.log = log;
    this.fetch = f;
    this.client = null;
    this.clientKey = '';
    this.busy = null;
    this.failures = 0;
    this.retryAt = 0;
  }

  config() {
    const s = this.settings.all();
    return { url: s.yamtrack_url, username: s.yamtrack_username, password: s.yamtrack_password, auto: !!s.yamtrack_auto };
  }

  configured() { const c = this.config(); return !!(c.url && c.username && c.password); }

  clientFor(c) {
    const key = `${c.url}\u0001${c.username}\u0001${c.password}`;
    if (!this.client || this.clientKey !== key) {
      this.client = new YamtrackClient({ ...c, fetch: this.fetch || globalThis.fetch });
      this.clientKey = key;
    }
    return this.client;
  }

  /** Games whose row differs from what was last sent (all of them with all). */
  pending({ all = false } = {}) {
    const sent = new Map(this.db.prepare('SELECT game_id, sig FROM yamtrack_sent').all().map((r) => [r.game_id, r.sig]));
    const rows = yamtrackRows(this.db, { salt: this.salt() });
    return rows.filter((r) => all || sent.get(r.game_id) !== signature(r));
  }

  /** This library's own salt for manual ids (set when the database got the Yamtrack table). */
  salt() { return String(this.settings.get('yamtrack_salt') || ''); }

  status() {
    const c = this.config();
    const last = this.settings.get('yamtrack_last') || null;
    let pending = null;
    try { pending = this.configured() ? this.pending().length : null; } catch { pending = null; }
    return { configured: this.configured(), auto: c.auto, url: c.url ? baseUrl(c.url) : '', username: c.username || '', password_set: !!c.password, last, pending, busy: !!this.busy };
  }

  /** Sign in with the saved details, or with `with` ({ url, username, password }: what a form is about to save, the saved password when it has none) without saving them. */
  async test(given = null) {
    const c = given ? { ...this.config(), ...Object.fromEntries(Object.entries(given).filter(([, v]) => v != null && v !== '')) } : this.config();
    if (!(c.url && c.username && c.password)) throw new YamtrackError('Add the Yamtrack address, username and password first', { status: 400 });
    const client = given ? new YamtrackClient({ ...c, fetch: this.fetch || globalThis.fetch }) : this.clientFor(c);
    await client.signIn();
    return { ok: true, url: client.base };
  }

  /** Send the changed games now (every game with all). Resolves to what was sent. */
  send({ all = false, reason = 'manual' } = {}) {
    if (this.busy) return this.busy;
    this.busy = this.run({ all, reason }).finally(() => { this.busy = null; });
    return this.busy;
  }

  async run({ all, reason }) {
    if (!this.configured()) throw new YamtrackError('Add the Yamtrack address, username and password first', { status: 400 });
    const rows = this.pending({ all });
    const now = Date.now();
    if (!rows.length) {
      const last = { at: now, ok: true, sent: 0, reason };
      this.settings.set({ yamtrack_last: last });
      return last;
    }
    try {
      // big libraries go in parts, so one upload never holds thousands of rows
      for (let i = 0; i < rows.length; i += 500) {
        const part = rows.slice(i, i + 500);
        await this.clientFor(this.config()).upload(yamtrackCsv(part, { plain: true }));
        const mark = this.db.prepare('INSERT INTO yamtrack_sent(game_id, sig, sent_at) VALUES (?, ?, ?) ON CONFLICT(game_id) DO UPDATE SET sig = excluded.sig, sent_at = excluded.sent_at');
        for (const r of part) mark.run(r.game_id, signature(r), now);
      }
      this.failures = 0;
      this.retryAt = 0;
      const last = { at: now, ok: true, sent: rows.length, reason, titles: rows.slice(0, 5).map((r) => r.title) };
      this.settings.set({ yamtrack_last: last });
      this.log?.info(`Sent ${rows.length} game${rows.length === 1 ? '' : 's'} to Yamtrack`);
      return last;
    } catch (err) {
      this.failures++;
      // tried again with growing gaps: 5, 10, 20 ... minutes, at most 6 hours
      this.retryAt = now + Math.min(360, 5 * 2 ** (this.failures - 1)) * MIN;
      const last = { at: now, ok: false, sent: 0, reason, error: err.message, kind: err.kind || 'error' };
      this.settings.set({ yamtrack_last: last });
      this.log?.warn(`Yamtrack send failed: ${err.message}`);
      throw err;
    }
  }

  /** After a sync: send soon, once the burst of account syncs is over. */
  kick(delay = 60_000) {
    if (!this.config().auto || !this.configured()) return;
    clearTimeout(this.kickTimer);
    this.kickTimer = setTimeout(() => this.tick(), delay);
    this.kickTimer.unref?.();
  }

  async tick(now = Date.now()) {
    if (!this.config().auto || !this.configured() || this.busy || now < this.retryAt) return null;
    try { return await this.send({ reason: 'auto' }); } catch { return null; }
  }

  start() {
    this.timer = setInterval(() => this.tick(), 30 * MIN);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); clearTimeout(this.kickTimer); }
}
