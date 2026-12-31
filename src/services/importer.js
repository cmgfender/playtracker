import { fixedPart, validPart, periodBounds } from '../../public/memory-periods.js';
import { createHash } from 'node:crypto';
import { matchExportSessions, sessionReplay, sessionOrigin } from './session-revisions.js';
import { copyPlatform, filePeriod, launchDay, launchPlayEnd, localDay } from './release-evidence.js';
import { importedStatus } from './status.js';
import { fillDates } from './statusdates.js';
import { tx } from '../db.js';
import { nextDay, startOfDay } from './stats.js';
import { rememberPlaced } from './session-revisions.js';
import { findOrCreateGame } from './library.js';
import { normalizeTitle, givenTitle, importedAccount } from './titles.js';
import { scanRows, toTime, launchCount, HttpError, safeJson } from '../util.js';
import { playerOf } from './accountmerge.js';
import { fileOwner } from './fileowner.js';
import { flushRollups } from './rollup.js';
import { importAchievements } from './achievements.js';
import { evidenceFor, mergeEvidence, reinferMany, keptChunks, keptStretches, KEEP_SPANS } from './inference.js';
import { loggedSince, newDays, savedFile } from './newer-file.js';
import { copyFamily, CONSOLE_META, familyOf, markSamePlay as markSame, NO_PLATFORM, beyondRounding, canonicalPlatform } from './platforms.js';
import { readPlaythrough, insertPlaythrough } from './playthroughs.js';
import { playedOn, PLAYED_ON } from './playedon.js';
import { BRAND } from '../brand.js';
import { Settings, DEFAULT_SETTINGS } from './settings.js';

const playUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const legacyKey = /^[0-9a-f]{64}$/;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const STATUSES = new Set(['unset', 'backlog', 'playing', 'paused', 'completed', 'beaten', 'dropped', 'wishlist']);

/**
 * A file's one delimiter: whichever of comma, semicolon or tab its header line uses most. That is
 * the first line with any text, as in parseCsv: blank lines before it (or bare delimiters) are skipped.
 */
function delimiterOf(src) {
  let n = { ',': 0, ';': 0, '\t': 0 };
  let q = false; let text = false;
  for (const c of src) {
    if (c === '"') q = !q;
    else if (!q && (c === '\n' || c === '\r')) {
      if (text) break;
      n = { ',': 0, ';': 0, '\t': 0 };
    } else if (!q && c in n) n[c]++;
    else if (c.trim()) text = true;
  }
  return n[';'] > n[','] && n[';'] >= n['\t'] ? ';' : n['\t'] > n[','] ? '\t' : ',';
}

// Recognize common spreadsheet headings without changing the table
// formats used by GameTrack and Yamtrack.
function spreadsheetColumn(name) {
  const match = /^(?:play_?time|time_played|total_play_?time|total)_(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)$/.exec(name);
  if (match) return match[1][0] === 'h' ? 'playtime_hours' : match[1][0] === 'm' ? 'playtime_minutes' : 'playtime_seconds';
  if (name === 'play_time') return 'playtime';
  if (name === 'minutes_played' || name === 'mins') return 'minutes';
  if (name === 'hrs') return 'hours';
  if (name === 'seconds' || name === 'secs') return 'playtime_seconds';
  return name;
}

// Keep the original property names for callers that read the parsed rows.
function unitColumn(name) {
  if (name === 'hours' || name === 'hours_played') return 'playtime_hours';
  if (name === 'minutes' || name === 'playtime_min') return 'playtime_minutes';
  if (name === 'seconds_played') return 'playtime_seconds';
  return name;
}

// rejoin: a file whose writer leaves line breaks inside values unquoted (GameTrack's achievement
// texts) splits one row over several lines: a short line and the next are one row when they fit
export function parseCsv(text, { commaOnly = false, rejoin = false } = {}) {
  let src = String(text).replace(/^\uFEFF/, '');
  // "sep=;" on a line of its own: how a file tells Excel its delimiter
  const told = commaOnly ? null : /^"?sep=([,;\t])"?(?=[\r\n])/i.exec(src);
  if (told) src = src.slice(told[0].length);
  const sep = commaOnly ? ',' : told ? told[1] : delimiterOf(src);
  const rows = [];
  let head, row = [], cell = '', quoted = false, closed = false, line = 1, first = 1;
  const problem = message => { throw new HttpError(400, `CSV line ${first} · ${message}`); };
  let short = null;
  const keep = (cells) => {
    // Remove the apostrophe csvEsc put before formula-like cells.
    rows.push(Object.fromEntries(head.map((h, i) => [h, (cells[i] ?? '').replace(/^'(?=[=@+-])/, '')])));
  };
  const join = () => {
    if (short && row.length < head.length && short.length + row.length - 1 <= head.length) {
      row = [...short.slice(0, -1), `${short.at(-1)}\n${row[0]}`, ...row.slice(1)];
    } else if (short) keep(short);
    short = row.length < head.length ? row : null;
    return !short;
  };
  const endCell = () => {
    row.push(cell.trim());
    cell = '';
    closed = false;
  };
  const endRow = () => {
    endCell();
    if (row.some(Boolean)) {
      if (!head) {
        head = row.map(h => h.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
        if (!commaOnly) head = head.map(spreadsheetColumn);
        const seen = new Map();
        head.forEach((name, i) => {
          if (!name) return;
          const key = commaOnly ? name : unitColumn(name);
          if (seen.has(key)) problem(`Columns ${seen.get(key)} and ${i + 1} both read as “${key.slice(0,80)}”. Keep one or rename the other.`);
          seen.set(key, i + 1);
        });
      } else {
        // (empty cells past the last heading, as a spreadsheet leaves on some rows, hold nothing)
        while (row.length > head.length && !row.at(-1)) row.pop();
        if (row.length > head.length) {
          const kind = sep === ',' ? 'commas' : sep === '\t' ? 'tabs' : 'semicolons';
          problem(`Found ${row.length} fields under ${head.length} column headings. Put quotes around values containing ${kind} or check for an extra separator.`);
        }
        if (!rejoin || join()) keep(row);
      }
    }
    row = [];
    first = line + 1;
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const newline = c === '\n' || c === '\r';
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else cell += c;
    } else if (c === sep) endCell();
    else if (newline) {
      if (c === '\r' && src[i + 1] === '\n') i++;
      endRow();
    } else if (closed) {
      if (c.trim()) problem('Unexpected text after a closing quote. Double any quote inside the value.');
    } else if (c === '"' && !cell.trim()) { cell = ''; quoted = true; }
    else cell += c;
    if (newline && !(c === '\r' && quoted && src[i + 1] === '\n')) line++;
  }
  if (quoted) problem('Missing closing quote. Close the value before the next row.');
  if (cell || row.length || closed) endRow();
  if (short) keep(short);
  return rows;
}

// A number as a person or a spreadsheet writes it: "1,234" and "1 234" are thousands, "12,5" and
// "1.234,5" use a decimal comma, "1,234.5" a decimal point. Unreadable text is NaN, never a guess.
export function numberOf(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').trim();
  if (!s) return NaN;
  // Only remove a separator if every group contains exactly three digits.
  // A pasted pair of values like "1 2" is not twelve hours.
  if (/^[-+]?\d{1,3}(?:[ '\u00a0\u202f]\d{3})+(?:[.,]\d+)?$/.test(s)) return Number(s.replace(/[ '\u00a0\u202f]/g,'').replace(',', '.'));
  if (/^[-+]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s)) return Number(s.replace(/,/g,''));
  if (/^[-+]?\d{1,3}(?:\.\d{3})+(?:,\d+)$/.test(s) || /^[-+]?\d{1,3}(?:\.\d{3}){2,}$/.test(s)) return Number(s.replace(/\./g,'').replace(',', '.'));
  return /^[-+]?(\d+[.,]?\d*|[.,]\d+)$/.test(s) ? Number(s.replace(',', '.')) : NaN;
}

// Report a bounded sample even when every row of a large file uses an unknown format.
export function noteInvalidPlaytime(report, title) {
  report.invalid_playtimes = (report.invalid_playtimes || 0) + 1;
  const examples = report.invalid_playtime_titles ||= [];
  if (examples.length < 5) examples.push(title.slice(0, 80));
}

/** A time as text ("12h 30m", "4:05", "12.5" hours) in minutes; null when it is none. */
export function readDuration(value, minutesColumn = false) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  if (/^(?:[-–—]+|n\/?a)$/i.test(text)) return 0; // how trackers write "no time recorded"
  if (!minutesColumn) {
    // Spreadsheet clocks may exceed 24 hours. Only seconds and minutes wrap.
    const clock = /^(\d+):([0-5]\d)(?::([0-5]\d))?$/.exec(text);
    if (clock) return Number(clock[1]) * 60 + Number(clock[2]) + Math.round(Number(clock[3] || 0) / 60);
    const units = /^(\d+)\s*(?:h|hrs?|hours?)\s*([0-5]?\d)\s*(?:(?:m|mins?|minutes?)(?:\s*([0-5]?\d)\s*(?:s|secs?|seconds?))?)?$/i.exec(text);
    if (units) return Number(units[1]) * 60 + Number(units[2]) + Math.round(Number(units[3] || 0) / 60);
  }
  const minutes = /(?:m|mins?|minutes?)$/i.test(text);
  const amount = numberOf(text.replace(/(?:m|mins?|minutes?|h|hrs?|hours?)$/i, ''));
  if (!(amount >= 0) || (minutesColumn && /(?:h|hrs?|hours?)$/i.test(text))) return null;
  return Math.round(amount * (minutesColumn || minutes ? 1 : 60));
}

function minutesOf(row, report, title) {
  const pick = (...keys) => keys.map(k => row[k]).find(v => v != null && (typeof v !== 'string' || v.trim()));
  const m = pick('playtime_minutes', 'minutes', 'playtime_min', 'time_played_minutes');
  const h = pick('playtime_hours', 'hours', 'hours_played', 'playtime', 'time_played');
  const value = m ?? h;
  if (value === undefined) {
    const seconds = pick('playtime_seconds', 'seconds_played');
    if (seconds === undefined) return 0; // a library can include games with no recorded time
    if (!['number','string'].includes(typeof seconds)) return null;
    const amount = numberOf(seconds);
    return amount >= 0 ? Math.round(amount / 60) : null;
  }
  const total = readDuration(value, m !== undefined);
  if (total === null) return null;
  // An export has exact minutes and hours rounded to a tenth (up to 3 minutes
  // apart). A homemade sheet can instead mean two parts of the same clock.
  if (m !== undefined && h !== undefined && total <= MAX_ROW_MINUTES && (report.warnings?.length || 0) < 5) {
    const hours = readDuration(h, false);
    if (hours !== null && Math.abs(hours - total) > 3) {
      const example = hours % 60 === 0 && total < 60 && hours <= MAX_ROW_MINUTES
        ? `${hours/60}:${String(total).padStart(2,'0')}` : '2:15';
      (report.warnings ||= []).push(`${title.slice(0,80)} has different hour and minute totals. Using ${total} ${total === 1 ? 'minute' : 'minutes'}. To combine hours and minutes, use one hours column in clock format, like ${example}.`);
    }
  }
  return total;
}

const TITLE_COLUMNS = ['title', 'name', 'game'];
// how you have a game (the API's HAVE: routes/common.js)
const HAVE_WAYS = new Set(['bought', 'subscription', 'borrowed', 'disc']);
/** A price in a file (59.99, "59,99") in hundredths; null for anything that is not a plain amount. */
const paidOf = (v) => { const s = String(v ?? '').trim().replace(',', '.'); return /^\d{1,6}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : null; };
const READ_COLUMNS = new Set(['platform', 'account', 'source', 'playtime_minutes', 'minutes', 'playtime_min', 'time_played_minutes', 'playtime_hours', 'hours', 'hours_played',
  'playtime', 'time_played', 'playtime_seconds', 'seconds_played', 'first_played', 'first_played_at', 'last_played', 'last_played_at', 'played_on', 'played_before', 'date_added', 'added',
  'date_acquired', 'acquired', 'purchased', 'status', 'rating', 'notes', 'favorite', 'cover_url', 'started', 'started_on', 'beaten', 'beaten_on', 'completed', 'completed_on', 'dropped', 'dropped_on',
  'play_count', 'launches', 'sessions', 'sessions_count', 'history', 'history_start', 'history_end', 'achievements', 'kind', 'hidden', 'excluded', 'copy', 'have', 'have_via', 'paid']);

/**
 * A plain list, one game per line and no columns, as rows; null when the text is anything else (its
 * first line names columns, or it is markup, prose or not text at all). Bullets and numbers go.
 */
export function plainTitles(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r\n?|\n/).map((x) => x.trim()).filter(Boolean);
  if (!lines.length || lines.length > MAX_IMPORT_ROWS) return null;
  const head = lines[0].toLowerCase().replace(/^"|"$/g, '');
  if (/[,;\t|]/.test(head) || TITLE_COLUMNS.includes(head) || READ_COLUMNS.has(head)) return null;
  // eslint-disable-next-line no-control-regex
  if (lines.some((x) => x.length > 120 || /^[<{[]|[\u0000-\u0008\ufffd\t]/.test(x))) return null;
  if (lines.length > 1 && /\b(?:my|games?|backlog)\b.*\blist\b|:$|^(?:(?:video ?)?games?(?: ?(?:titles?|names?))?|titles|names)$/i.test(lines[0])) lines.shift(); // "my game list", "Games:", "Game title"
  return lines.map((x) => ({ title: x.replace(/^(?:[-*•–]|\d{1,4}[.)])\s+/, '').replace(/^"(.*)"$/, '$1') }));
}

/**
 * What a preview says about a file before anyone trusts it: the first names it would add, and the
 * file's columns when none of them is about playing (a contact list has names too).
 */
export function describeFile(rows) {
  const titles = []; const columns = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const title = TITLE_COLUMNS.map((k) => row[k]).find((v) => v != null && String(v).trim());
    if (title != null && titles.length < 5) titles.push(String(title).trim().slice(0, 80));
    for (const k of Object.keys(row)) if (columns.size < 40) columns.add(k);
  }
  const others = [...columns].filter((k) => k && !TITLE_COLUMNS.includes(k));
  return { titles, unread_columns: others.some((k) => READ_COLUMNS.has(k)) ? [] : others.slice(0, 5) };
}

/**
 * Import games + optional session history. Totals not covered by explicit sessions become a
 * 'baseline' (lifetime only), so a mass import never shows up as one giant burst of play.
 * Rows: { title, platform?, playtime_minutes|playtime_hours, last_played?, status?, rating?, notes?, started_on?, beaten_on?, completed_on?, dropped_on? (YYYY[-MM[-DD]] or a timestamp), sessions?: [{date|started_at, minutes, note}] }
 */
// ENGINE-6/7: what one import may hold. A few KB of zip inflated to millions of rows ran the server
// (or the iPhone's engine) out of memory, and one row could add a hundred years
export const MAX_IMPORT_ROWS = 50_000;
export const MAX_IMPORT_SESSIONS = 1_000_000;
export const MAX_ROW_MINUTES = 100 * 366 * 1440; // a hundred years, as the API's own limit

/** A fingerprint of the player an account is signed in as, or null while that is not known. */
function accountKey({ platform, state }) {
  const id = playerOf({ platform, state: safeJson(state, {}) });
  return id ? createHash('sha256').update(`${platform}:${id}`).digest('hex').slice(0, 16) : null;
}

// What a session's days rest on, as the export says it and as an import keeps it: 'gap', spread over days
// without a sync (kept as 'spread': the same days, but no "Which days did you play?" about play the other
// server has asked about), and 'steam-day', a day you confirmed.
const BASIS_OUT = { __proto__: null, gap: 'gap', spread: 'gap', 'steam-day': 'steam-day' };
const BASIS_IN = { __proto__: null, gap: 'spread', 'steam-day': 'steam-day' };

// The settings that decide what a library's numbers are, where they are not the defaults: an export says them,
// and an empty library takes them with the games (the route). No address, sign-in or look is among them.
export const COUNTING_SETTINGS = ['assumed_hours', 'history_max_day_minutes', 'history_max_game_day_minutes', 'history_learn', 'stats_estimates', 'week_starts_on', 'min_session_minutes'];
function countingSettings(db) {
  const all = new Settings(db).all();
  return Object.fromEntries(COUNTING_SETTINGS.filter((k) => all[k] !== DEFAULT_SETTINGS[k]).map((k) => [k, all[k]]));
}

// app: the app whose own count of each game these rows are (launchers.js), so that a newer copy of its file adds play since the last one
export function importRows(db, rows, { settings, now = Date.now(), ownExport = false, app = null } = {}) {
  if (rows.length > MAX_IMPORT_ROWS) throw new HttpError(400, `This file lists ${rows.length.toLocaleString('en-US')} games; one import can hold up to ${MAX_IMPORT_ROWS.toLocaleString('en-US')}. Split it into smaller files.`);
  let sessionRows = 0;
  for (const r of rows) if (Array.isArray(r?.sessions)) sessionRows += r.sessions.length;
  if (sessionRows > MAX_IMPORT_SESSIONS) throw new HttpError(400, `This file lists ${sessionRows.toLocaleString('en-US')} sessions; one import can hold up to ${MAX_IMPORT_SESSIONS.toLocaleString('en-US')}.`);
  const res = {
    games: 0, entries_created: 0, entries_updated: 0, merged_synced: 0, sessions: 0, sessions_restored: 0,
    baseline_minutes: 0, tracked_minutes: 0, skipped: 0, details_filled: 0,
    // synced games the file adds something to; rows that are already here in full
    synced_updated: 0, unchanged: 0,
  };
  const st = {
    // imports assist: they fill what is empty and never overwrite what is already set
    game: db.prepare('SELECT status, rating, notes, favorite, have, have_via, paid FROM games WHERE id = ?'),
    setGame: db.prepare('UPDATE games SET status = ?, rating = ?, notes = ?, favorite = ?, have = ?, have_via = ?, paid = ?, updated_at = ? WHERE id = ?'),
    // Older builds edited the manual window without rewriting the entry's
    // first/last columns. Compare the window the person actually saved.
    playthroughs: db.prepare(`SELECT e.id, e.game_id, e.hist, e.meta, e.playtime_min, e.first_seen_at, g.notes, g.status FROM entries e JOIN games g ON g.id = e.game_id
      WHERE g.norm_title = ? AND e.account_id IS NULL AND e.ext_id LIKE 'playthrough:%'
        AND e.platform = ? ORDER BY e.id`),
    gamesNamed: db.prepare('SELECT g.id, g.status, m.igdb_id FROM games g LEFT JOIN game_meta m ON m.game_id = g.id WHERE g.norm_title = ? ORDER BY g.id'),
    copiesOf: db.prepare(`SELECT id, game_id, account_id, platform, ext_id, playtime_min, excluded FROM entries
      WHERE game_id = ? AND ext_id NOT LIKE 'assumed:%' AND platform <> 'wishlist' ORDER BY id`),
    consoles: db.prepare('SELECT title, platform, meta FROM entries WHERE game_id=? AND excluded=0'),
    manualCopies: db.prepare(`SELECT e.*,g.notes,g.status FROM games g JOIN entries e ON g.id=e.game_id
      WHERE g.norm_title=? AND e.account_id IS NULL AND e.platform='manual' ORDER BY e.id`),
    setConsole: db.prepare("UPDATE entries SET meta=json_set(COALESCE(NULLIF(meta,''),'{}'),'$.played_on',?) WHERE id=?"),
    findEntry: db.prepare('SELECT * FROM entries WHERE account_id IS NULL AND platform = ? AND ext_id = ?'),
    // the copies an export lists under this game's title, in the order it numbers them (exportChunks)
    exportedAs: db.prepare(`SELECT e.* FROM games g JOIN entries e ON e.game_id = g.id
      WHERE g.norm_title = ? AND e.account_id IS NULL AND e.platform = ? AND COALESCE(e.ext_id, '') NOT LIKE 'assumed:%'
      ORDER BY (+g.title) COLLATE NOCASE, e.id`),
    keepMatch: db.prepare('INSERT INTO game_meta(game_id, igdb_id, matched_by, locked, fetched_at, tries) VALUES (?, ?, ?, ?, 0, 0) ON CONFLICT(game_id) DO NOTHING'),
    linkedById: db.prepare('SELECT * FROM entries WHERE account_id = ? AND platform = ? AND ext_id = ?'),
    sourced: db.prepare(`SELECT id, json_extract(hist, '$.source.id') source, json_extract(hist, '$.source.account') account
      FROM entries WHERE account_id IS NULL AND ext_id LIKE 'import:%' AND json_extract(hist, '$.source.id') IS NOT NULL ORDER BY id`),
    namePlatform: db.prepare('UPDATE entries SET platform = ? WHERE id = ?'),
    raiseTotal: db.prepare('UPDATE entries SET playtime_min = playtime_min + ?, baseline_min = baseline_min + ? WHERE id = ?'),
    insEntry: db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, last_played_at, first_seen_at, last_synced_at) VALUES (NULL, ?, ?, ?, ?, 0, ?, ?, ?)'),
    getEntry: db.prepare('SELECT * FROM entries WHERE id = ?'),
    // same key the export writes (start, else the window), so re-imports are recognised
    existing: db.prepare("SELECT COALESCE(started_at, window_start, window_end) started_at, minutes FROM sessions WHERE entry_id = ? AND kind = 'play'"),
    playSpans: db.prepare("SELECT COALESCE(started_at, window_start) s, COALESCE(ended_at, window_end) e FROM sessions WHERE entry_id = ? AND kind = 'play'"),
    overlaps: db.prepare("SELECT 1 FROM sessions WHERE entry_id = ? AND kind = 'play' AND COALESCE(started_at, window_start) < ? AND COALESCE(ended_at, window_end) > ? LIMIT 1"),
    overlapping: db.prepare("SELECT COALESCE(started_at, window_start) s, COALESCE(ended_at, window_end) e FROM sessions WHERE entry_id = ? AND kind = 'play' AND COALESCE(started_at, window_start) < ? AND COALESCE(ended_at, window_end) > ?"),
    dayLogged: db.prepare("SELECT 1 FROM sessions WHERE entry_id = ? AND kind = 'play' AND basis = 'steam-day' AND started_at IS NULL AND window_start >= ? AND window_start < ? LIMIT 1"),
    insPlay: db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, note, basis, confidence, created_at) VALUES (?, 'import', 'play', ?, ?, ?, ?, ?, ?, ?, ?, ?)"),
    savedSessions: db.prepare(`SELECT COALESCE(started_at, window_start, window_end) started_at, minutes, kind, note
      FROM sessions WHERE entry_id = ? AND (kind = 'play' OR (kind = 'baseline' AND source != 'inferred'))`),
    insUncharted: db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, note, basis, confidence, created_at) VALUES (?, 'import', 'baseline', ?, ?, ?, ?, ?, ?, ?, ?, ?)"),
    spans: db.prepare("SELECT COALESCE(started_at, window_start, window_end) a, COALESCE(ended_at, window_end) b FROM sessions WHERE entry_id = ? AND source != 'inferred'"),
    addHistory: db.prepare('UPDATE entries SET baseline_min = baseline_min + ? WHERE id = ?'),
    // (no last-played date stays none: a 0 would read as "played, in 1970" and count an untouched game as played)
    updEntry: db.prepare('UPDATE entries SET playtime_min = ?, last_played_at = NULLIF(MAX(COALESCE(last_played_at, 0), COALESCE(?, 0)), 0) WHERE id = ?'),
    exclude: db.prepare('UPDATE entries SET excluded = 1 WHERE id = ?'),
    setHist: db.prepare('UPDATE entries SET hist = ? WHERE id = ?'),
    setFile: db.prepare("UPDATE entries SET hist = json_set(COALESCE(NULLIF(hist, ''), '{}'), '$.file', json(?)) WHERE id = ?"),
    insNewDay: db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, confidence, basis, created_at) VALUES (?, 'import', 'play', ?, ?, ?, 'window', 'gap', ?)"),
    hasEntries: db.prepare('SELECT 1 FROM entries WHERE game_id = ? LIMIT 1'),
    hide: db.prepare('UPDATE games SET hidden = 1 WHERE id = ?'),
    lock: db.prepare('UPDATE games SET merge_locked = 1 WHERE id = ?'),
  };
  const toInfer = new Set();
  // A transfer into an existing library may include a correction made
  // elsewhere. Never silently replace a local total, even on an exact match.
  const corrections = new Map();
  const lock = new Set(); // games to lock against auto-merging once every row has joined them
  // Existing entries, so a file that overlaps what is already here joins it instead of adding a
  // second copy: by platform + account name + title (our own exports; an imported copy also by
  // the account its ext_id names), and synced entries by platform + title / title alone.
  let index = null; let synced = null; let byHand = null;
  const build = () => {
    index = new Map(); synced = new Map(); byHand = new Map();
    for (const e of scanRows(db, `SELECT e.id, e.game_id, e.platform, ${CONSOLE_META}, e.title, e.account_id, e.ext_id, e.playtime_min, e.excluded, CASE WHEN e.platform = 'manual' THEN e.hist END hist, CASE WHEN e.platform = 'manual' AND json_valid(e.meta) THEN json_extract(e.meta, '$.played_on') END played_on, lower(a.name) acc FROM entries e LEFT JOIN accounts a ON a.id = e.account_id`)) {
      // (a playthrough you typed is never a file's or an account's copy)
      if (e.account_id == null && e.ext_id?.startsWith('playthrough:')) continue;
      const norm = normalizeTitle(e.title);
      if (e.account_id == null && e.platform === 'manual') {
        if (!byHand.has(norm)) byHand.set(norm, []);
        byHand.get(norm).push(e);
        // a row joined before keeps joining, whatever was logged or excluded since
        for (const k of JSON.parse(e.hist || '{}').joined || []) if (!byHand.has(`joined|${k}`)) byHand.set(`joined|${k}`, [e]);
      }
      // (a game kept apart from another of its name, yamtrack.js: never the one a row means by the title alone)
      const keys = /^import:igdb \d+:/.test(e.ext_id || '') ? [] : [`${e.platform}|${e.acc || ''}|${norm}`];
      if (e.account_id == null && e.ext_id?.startsWith('import:')) keys.push(`${e.platform}|${importedAccount(e.ext_id, e.title)}|${norm}`);
      for (const k of keys) if (!index.has(k)) index.set(k, [e]); else if (e.platform === 'manual') index.get(k).push(e);
      if (e.account_id != null) for (const sk of [`${copyFamily(e.platform, e.meta)}|${norm}`, `*|${norm}`]) {
        if (!synced.has(sk)) synced.set(sk, []);
        synced.get(sk).push(e);
      }
    }
  };
  const indexed = () => { if (!index) build(); return index; };
  // Imported copies by the platform's title id and the account they came with, and the platforms that hold
  // a copy of no account: read once, then kept up with what this file adds. Asked of the table for every
  // row, each read every imported copy: twice the file took four times as long.
  let bySource = null;
  const sourceKey = (id, account) => JSON.stringify([id, account]);
  const addSource = (id, account, entryId) => { const k = sourceKey(id, account); if (!bySource.has(k)) bySource.set(k, []); bySource.get(k).push(entryId); };
  const importedById = (platform, id, account) => {
    if (!bySource) { bySource = new Map(); for (const e of st.sourced.all()) addSource(e.source, e.account, e.id); }
    return (bySource.get(sourceKey(id, account)) || []).map((entryId) => st.getEntry.get(entryId)).filter((e) => e?.platform === platform);
  };
  const localPlatforms = new Set(db.prepare('SELECT DISTINCT platform FROM entries WHERE account_id IS NULL').all().map((e) => e.platform));
  const importedNamed = (extId, on = [...localPlatforms]) => on.map((p) => st.findEntry.get(p, extId)).filter(Boolean).sort((a, b) => a.id - b.id);
  // Games kept apart can each hold a hand-logged copy whose title reads the same ("Celeste" and
  // "Celeste (PC)", or two games both called "Doom"): the row is the one of its own game, never one
  // another row of the file already is. Taking only the first of them, or none for the copies an
  // export numbers, added the row again and counted its hours twice.
  const sameHere = (platform, acc, norm, { key, copy, title }) => {
    const at = (who) => (indexed().get(`${platform}|${who}|${norm}`) || []).filter((e) => belongs(key, e.game_id));
    const own = at(acc);
    if (platform !== 'manual') return own[0] ?? null;
    const copies = (own.length || !copy ? own : at('')).filter((e) => !(key || copy) || !usedHere.has(e.id));
    return copies.find((e) => e.title === title && !e.played_on) ?? copies.find((e) => !e.played_on) ?? copies[0] ?? null;
  };
  // An export names a copy by its game. The copy itself keeps the title it came with, so after a game
  // was renamed or merged into another, a search by title missed it and its hours were added again.
  const exportedCopy = (platform, system, norm, { key, copy, minutes, excluded }) => {
    const all = st.exportedAs.all(norm, platform);
    const free = all.filter((e) => !e.ext_id?.startsWith('playthrough:') && !usedHere.has(e.id) && belongs(key, e.game_id)
      && (platform !== 'manual' || (JSON.parse(e.meta || '{}').played_on ? copyPlatform(e) : null) === system));
    const nth = all[(copy || 1) - 1];
    return free.find((e) => e.playtime_min === minutes && !!e.excluded === excluded) ?? free.find((e) => e.id === nth?.id) ?? free[0] ?? null;
  };
  // Vestigo's own export names each synced copy by its platform's title id, and the account by a
  // fingerprint of its player id: the same copy is recognised whatever the account is called here
  // and however many copies share a title.
  const linkedAccounts = db.prepare('SELECT id, platform, name, state FROM accounts ORDER BY id').all()
    .map((a) => ({ id: a.id, platform: a.platform, name: String(a.name || '').trim().toLowerCase(), key: accountKey(a) }));
  const accountsOf = (platform, name, key) => {
    const mine = linkedAccounts.filter((a) => a.platform === platform);
    const exact = key ? mine.filter((a) => a.key === key) : [];
    if (exact.length) return exact.map((a) => ({ ...a, sure: true }));
    // (two people can both have called their account "Xbox": a different player is never this one)
    const same = mine.filter((a) => a.name === name && !(key && a.key));
    return same.length || key ? same : samePlay(platform, name);
  };
  // The accounts that report to Vestigo themselves give no player id, nor did Nintendo up to 1.1.0. Such an account
  // called something else here is still the same one when its games hold the same minutes: two people
  // do not play the same games for the same number of minutes.
  const played = new Map(); // what the file says of each such account: platform|name -> { title id: minutes }
  for (const row of rows) {
    const titleId = row && typeof row === 'object' && !row.vestigo_account && String(row.vestigo_title_id ?? '').trim().slice(0, 200);
    if (!titleId) continue;
    const k = `${canonicalPlatform(String(row.platform || row.source || 'import')) || 'import'}|${String(row.account ?? '').trim().toLowerCase()}`;
    if (!played.has(k)) played.set(k, new Map());
    played.get(k).set(titleId, Number(row.vestigo_source_minutes || row.playtime_minutes) || 0);
  }
  const samePlayer = new Map();
  const samePlay = (platform, name) => {
    const k = `${platform}|${name}`;
    if (samePlayer.has(k)) return samePlayer.get(k);
    const theirs = played.get(k);
    const found = !theirs ? [] : linkedAccounts.filter((a) => {
      if (a.platform !== platform || (a.key && platform !== 'nintendo') || played.has(`${platform}|${a.name}`)) return false;
      let both = 0; let equal = 0;
      for (const e of db.prepare("SELECT ext_id, playtime_min - COALESCE(json_extract(hist, '$.library_adjustment'), 0) m FROM entries WHERE account_id = ?").all(a.id)) {
        const m = theirs.get(e.ext_id);
        if (!(m >= 60 && e.m >= 60)) continue; // a few minutes can be alike by chance
        both++;
        if (m === e.m) equal++;
      }
      return equal >= 2 && equal * 2 >= both;
    });
    const out = found.length === 1 ? [{ ...found[0], sure: true }] : [];
    samePlayer.set(k, out);
    return out;
  };
  const usedLinked = new Set(); // synced copies a title id of this file already named
  const usedHere = new Set(); // entries this file already filled: another row is another copy, never the same one
  const wholeGame = new Set(); // titles whose platform-less row stands for every synced copy together
  // (rows that name no account are one person's: with two PlayStation accounts here, the one they fit)
  const fileOwners = new Map();
  const ownerIn = (family) => {
    if (!fileOwners.has(family)) {
      const copies = [...synced].filter(([k]) => k.startsWith(`${family}|`)).flatMap(([k, list]) => list.map((e) => ({ account_id: e.account_id, id: e.ext_id, norm: k.slice(family.length + 1), minutes: e.playtime_min })));
      const several = new Set(copies.map((c) => c.account_id)).size > 1;
      fileOwners.set(family, fileOwner(copies, !several ? [] : rows.flatMap((r) => {
        const title = r && typeof r === 'object' && !String(r.account ?? '').trim() ? TITLE_COLUMNS.map((k) => r[k]).find((v) => v != null && String(v).trim()) : null;
        if (!title || familyOf(canonicalPlatform(String(r.platform || r.source || 'import')) || 'import') !== family) return [];
        return [{ norm: normalizeTitle(String(title)), minutes: minutesOf(r, { warnings: Array(5) }, '') || 0 }];
      })));
    }
    return fileOwners.get(family);
  };
  const syncedFor = (platform, acc, norm, minutes) => {
    if (!synced) build();
    // by platform family: a file's Switch games are the Nintendo account's, its PS4 and PS5 games
    // the PlayStation account's, its Xbox 360 games the Xbox account's
    const same = synced.get(`${familyOf(platform)}|${norm}`) || [];
    // a row that names an account none of yours is (Bob's PS5, beside your PSN account) is a copy
    // of its own: Bob's account takes it when it is linked
    if (same.length) return acc ? (same.find((e) => e.acc === acc) || (same.some((e) => e.acc) ? null : same[0])) : same.find((e) => e.account_id === ownerIn(familyOf(platform))) || same[0];
    // no platform in the file: the one synced copy of this title, when the file's hours fit it
    // (more hours than the platform reports means a different copy, e.g. another console)
    if (GENERIC.has(platform)) {
      const any = synced.get(`*|${norm}`) || [];
      if (any.length === 1 && (!minutes || minutes <= any[0].playtime_min * 1.05 + 60)) return any[0];
      // a row for the whole game (Yamtrack and other trackers add up every platform): when the
      // copies your accounts track already hold its hours, it is them, never another copy
      const counted = any.filter((e) => !e.excluded);
      const sum = counted.reduce((a, e) => a + e.playtime_min, 0);
      if (counted.length > 1 && (!minutes || minutes <= sum * 1.05 + 60)) {
        wholeGame.add(norm);
        return counted.reduce((a, e) => (e.playtime_min > a.playtime_min ? e : a));
      }
    }
    return null;
  };
  // The copy an earlier file made of this title when only one of the two says where it was played.
  // A synced copy is asked first (syncedFor), and an unclear match stays a copy of its own.
  const fileCopyFor = (platform, extId, norm, minutes) => {
    if (!synced) build();
    const unnamed = NO_PLATFORM.has(platform) || GENERIC.has(platform);
    if (synced.has(unnamed ? `*|${norm}` : `${familyOf(platform)}|${norm}`)) return null;
    const fits = (part, whole) => part <= whole * 1.05 + 60;
    const files = importedNamed(extId).filter((e) => !e.excluded && !usedHere.has(e.id) && !JSON.parse(e.hist || '{}').separate_play);
    if (!unnamed) {
      const e = files.length === 1 && NO_PLATFORM.has(files[0].platform) ? files[0] : null;
      if (!e || !minutes || !fits(e.playtime_min, minutes)) return null;
      st.namePlatform.run(platform, e.id); localPlatforms.add(platform); // now it is known where
      if (index) index.set(`${platform}||${norm}`, { ...e, platform });
      return { entry: st.getEntry.get(e.id) };
    }
    const named = files.filter((e) => !NO_PLATFORM.has(e.platform));
    if (!named.length || named.length < files.length) return null;
    const most = named.reduce((a, e) => (e.playtime_min > a.playtime_min ? e : a));
    if (named.length === 1) return !minutes || fits(minutes, most.playtime_min) ? { entry: most } : null;
    // (a row for the whole game: the copies together already hold its hours, so it adds none)
    return !minutes || fits(minutes, named.reduce((n, e) => n + e.playtime_min, 0)) ? { entry: most, within: true } : null;
  };
  // A row that names no platform at all, nor an account, for a game you only log by hand, joins it
  // when its hours fit what you logged (an older count of the same play) - the same rule as for
  // synced games. More hours stay a copy of their own: a spreadsheet can't say whether its hours
  // include yours, so nothing you logged is ever absorbed; so does play the file dates before the
  // first session you logged. A row listing a session you logged is your play whatever its hours.
  // A file that lists hand-logged rows itself (an export) keeps its entries apart, as it recorded
  // them. A join is remembered, so the same row keeps joining.
  const firstLogged = db.prepare("SELECT MIN(COALESCE(started_at, window_start, window_end)) t FROM sessions WHERE entry_id = ? AND kind = 'play'");
  const handLoggedFor = (platform, acc, norm, minutes, lastPlayed, fileHasHand, spans) => {
    if (!UNNAMED.has(platform) || acc || fileHasHand) return null;
    if (!byHand) build();
    const before = byHand.get(`joined|${norm}`)?.[0];
    if (before) return before;
    const m = (byHand.get(norm) || []).filter((e) => !e.excluded);
    if (m.length !== 1) return null;
    if (spans.some(([start, end, , day]) => sameAsLogged(m[0].id, start, end, day))) return m[0];
    if (minutes && minutes > m[0].playtime_min * 1.05 + 60) return null;
    const first = firstLogged.get(m[0].id)?.t;
    return lastPlayed && first && lastPlayed < first - DAY ? null : m[0];
  };
  /** Remember that rows for this title join this hand-logged entry. */
  const rememberJoin = (entryId, norm) => {
    const h = JSON.parse(st.getEntry.get(entryId)?.hist || '{}');
    if ((h.joined || []).includes(norm)) return;
    h.joined = [...(h.joined || []), norm];
    st.setHist.run(JSON.stringify(h), entryId);
    byHand.set(`joined|${norm}`, [st.getEntry.get(entryId)]);
  };
  const str = (v) => (v == null ? '' : typeof v === 'string' ? v : typeof v === 'object' ? '' : String(v));
  const flag = (v) => v === true || v === 'true' || v === '1' || v === 1;
  // a session's end as given when it is after its start, else start + its minutes
  const endOf = (s, start, minutes) => { const end = toTime(s.ended_at); return end > start ? end : start + minutes * MIN; };
  // a session's minutes: never more than its own start and end leave room for (5,000 minutes in an
  // hour), and none for a number that is no play time (1e15, Infinity), which became the lifetime total
  // One of our own export keeps the minutes the platform credited when they pass its times by no more than
  // a sync allows (sync/delta.js: a quarter and 5 minutes, as live presence sees a sitting late). Cut to its
  // times, tracked minutes came back as an estimate of history.
  const lengthOf = (s, start, own = ownExport) => {
    const minutes = Math.round(Number(s.minutes) || 0);
    if (!(minutes > 0 && minutes <= MAX_ROW_MINUTES)) return 0;
    const room = Math.ceil((toTime(s.ended_at) - start) / MIN);
    return room > 0 && minutes > (own ? room * 1.25 + 6 : room + 1) ? room : minutes;
  };
  // (a date and no time: the file knows the day, not the hour)
  const dateAlone = (s) => /^\d{4}-\d{2}-\d{2}$/.test(str(s.started_at || s.date || s.start)) && !toTime(s.ended_at);
  /**
   * When a session was played. `named` is the time the file gives it, noon for a date alone, and what a later
   * import knows it by. Before noon, "today" would lie ahead: it is placed in the day so far instead, like
   * one you log without a time (routes/sessions.js placeInDay), and `moved` says so.
   */
  const spanOf = (s) => {
    const named = toTime(s.started_at || s.date || s.start);
    const minutes = lengthOf(s, named);
    const end = endOf(s, named, minutes);
    if (named && minutes && dateAlone(s) && end > now + 5 * MIN && startOfDay(named) <= now) {
      const last = nextDay(named) - 1; // (an end at midnight reads as played on the next day)
      const start = Math.max(startOfDay(named), Math.min(named, last + 1 - minutes * MIN, now - minutes * MIN));
      return { named, minutes, start, end: Math.min(last, start + minutes * MIN), moved: true };
    }
    return { named, minutes, start: named, end, moved: false };
  };
  // Old files never said whether the clock was measured. A calculated end, a
  // date alone or a sync gap must not turn a best guess into a measured time.
  const precisionOf = (s, start, end) => {
    if (!ownExport) return null;
    if (s.confidence === 'window') return 'window';
    if (!start || !end || end <= start || toTime(s.started_at) !== start || toTime(s.ended_at) !== end ||
        s.day_only === true || BASIS_IN[s.basis]) return null;
    return s.confidence === 'exact' || s.confidence === 'pinned' ? s.confidence : null;
  };
  // where a session goes: window start and end, started, ended, note, basis, confidence. One of Vestigo's own export with
  // no end was known only to lie between two syncs: it comes back so, and no hour is made up for it.
  // (day_only, or a date alone: the file knows the day and not the hour, so no hour is claimed. A date alone
  // stands at noon, a day of play like one logged without a time)
  const placed = (s, start, end, latest = Infinity) => {
    const by = ownExport && !toTime(s.ended_at) ? Math.min(toTime(s.window_end) || 0, latest) : 0;
    const loose = by >= start;
    const dayAlone = dateAlone(s);
    const times = loose || dayAlone || s.day_only === true ? [null, null] : [start, end];
    return [loose && by === start ? null : start, loose ? by : end, ...times, str(s.note) || null, dayAlone ? 'steam-day' : (ownExport && BASIS_IN[s.basis]) || null, precisionOf(s, times[0], times[1])];
  };
  // the same session as one already here: they overlap by at least half of the shorter one, or both have
  // only the day (one logged in the morning lies before noon, where the file's would be)
  const sameAsLogged = (entryId, start, end, day = 0) => (!!day && !!st.dayLogged.get(entryId, startOfDay(day), nextDay(day))) || st.overlapping.all(entryId, end, start)
    .some((o) => Math.min(end, o.e) - Math.max(start, o.s) >= Math.min(end - start, o.e - o.s) / 2);

  const detailedGames = new Set();
  /** Count a game once, even if separate copies contribute different details. */
  const fillGame = (gameId, row) => {
    const g = st.game.get(gameId);
    if (!g) return false;
    // which game IGDB knows it as, from our own export: kept where this library has no match of its own yet
    const igdb = ownExport ? Number(row.igdb_id) : 0;
    if (Number.isSafeInteger(igdb) && igdb > 0) st.keepMatch.run(gameId, igdb, row.igdb_chosen === true ? 'manual' : 'import', row.igdb_chosen === true ? 1 : 0);
    const said = str(row.status).toLowerCase();
    // (an imported "Playing" counts only with recent play; your own export is restored as it was)
    // (Vestigo's own CSV says what its JSON does, and is believed the same)
    const status = ownExport || Object.hasOwn(row, 'vestigo_group') ? said : importedStatus(db, gameId, said, { now, lastPlayed: toTime(row.last_played || row.last_played_at, { span: 'end' }) });
    const rating = row.rating !== undefined && row.rating !== '' && Number.isFinite(numberOf(row.rating)) && numberOf(row.rating) > 0 ? Math.min(10, Math.max(0, numberOf(row.rating))) : null;
    const notes = str(row.notes).trim();
    const next = {
      status: (g.status === 'unset' || g.status === 'wishlist') && status && STATUSES.has(status) && status !== 'unset' ? status : g.status,
      rating: g.rating == null && rating != null ? rating : g.rating,
      // notes are added to yours (once), never replace them
      notes: !notes ? g.notes : !g.notes ? notes : String(g.notes).includes(notes) ? g.notes : `${g.notes}\n\n${notes}`,
      favorite: Math.max(g.favorite || 0, flag(row.favorite) ? 1 : 0),
      // how you have it: only for a game that does not say, and only one of the four ways
      ...(g.have || !HAVE_WAYS.has(str(row.have).trim().toLowerCase()) ? { have: g.have, have_via: g.have_via }
        : { have: str(row.have).trim().toLowerCase(), have_via: str(row.have_via).replace(/\s+/g, ' ').trim().slice(0, 60) || null }),
      // what you paid: only for a game with no price, and only a plain amount
      paid: g.paid ?? paidOf(row.paid),
    };
    // when you started, beat, completed or dropped it: only dates the game has none of
    // (started / beaten / completed / dropped are read too: a spreadsheet's own column names)
    const dated = fillDates(db, gameId, {
      started_on: row.started_on ?? row.started, beaten_on: row.beaten_on ?? row.beaten, completed_on: row.completed_on ?? row.completed, dropped_on: row.dropped_on ?? row.dropped,
    }, { now });
    const changed = next.status !== g.status || next.rating !== g.rating || next.notes !== g.notes || next.favorite !== (g.favorite || 0) || next.have !== g.have || next.paid !== g.paid;
    if (changed) st.setGame.run(next.status, next.rating, next.notes, next.favorite, next.have, next.have_via, next.paid, now, gameId);
    if (changed || dated > 0) detailedGames.add(gameId);
    res.details_filled = detailedGames.size;
    return changed || dated > 0;
  };

  /** Dates from the file, as evidence: fill gaps, keep the earliest first-played. */
  const fillEvidence = (entryId, ev) => {
    const h = JSON.parse(st.getEntry.get(entryId)?.hist || '{}');
    const patch = {};
    if (ev.first_played_at && (!h.first_played_at || ev.first_played_at < h.first_played_at)) {
      patch.first_played_at = ev.first_played_at;
      patch.first_played_precision = ev.first_played_precision;
    }
    if (ev.date_added && !h.date_added) patch.date_added = ev.date_added;
    if (ev.last_played_at && !h.last_played_at) patch.last_played_at = ev.last_played_at;
    if (ev.play_count && !(h.play_count >= ev.play_count)) patch.play_count = ev.play_count;
    if (ev.tracking_start) patch.tracking_start = ev.tracking_start; // mergeEvidence keeps an existing one
    if (Object.keys(patch).length) mergeEvidence(db, entryId, patch);
    return Object.keys(patch).length > 0;
  };

  /** The unlock times stored for a copy as evidence for dating its history. True if any is new. */
  const unlockTimes = db.prepare('SELECT DISTINCT unlocked_at t FROM achievements WHERE entry_id = ? AND unlocked = 1 AND unlocked_at BETWEEN ? AND ? ORDER BY t DESC LIMIT 500');
  const fillUnlocks = (entryId) => {
    // Only earlier unlocks can date pre-tracking hours. Apply that boundary
    // before the 500-row limit so recent activity cannot crowd them out.
    const { trackingStart, anchors: had } = evidenceFor(st.getEntry.get(entryId));
    const times = unlockTimes.all(entryId, DAY, Math.min(now, trackingStart || now)).map((r) => r.t).reverse();
    const known = new Set(had);
    if (had.length >= 500 || times.every((t) => known.has(t))) return false;
    mergeEvidence(db, entryId, { anchors: times });
    return true;
  };

  // dates as evidence lie after 1970 and never in the future: a date-only "today" is noon, which can
  // still be ahead
  const past = (v, span = 'start') => { const t = toTime(v, { span }); return t > 0 && t <= now + DAY ? Math.min(t, now) : undefined; };
  const evidenceOf = (row) => ({
    first_played_at: past(row.first_played || row.first_played_at || row.started),
    // The lower boundary used for charting a year or month is not a known day.
    first_played_precision: String(row.first_played || row.first_played_at || row.started).trim().match(/^\d{4}(?:-\d{2})?$/)?.[0] || 'day',
    date_added: past(row.date_added || row.added || row.purchased || row.acquired || row.date_acquired),
    play_count: launchCount(numberOf(row.play_count || row.launches || row.sessions_count)) || undefined,
  });

  // a list in a JSON export, or in one cell of a CSV one; anything else is no list
  const listOf = (v, max) => {
    let list = v;
    if (typeof v === 'string' && v.trim().startsWith('[')) { try { list = JSON.parse(v); } catch { return []; } }
    return Array.isArray(list) ? list.slice(0, max) : [];
  };

  /** What else our own export says a platform saw of a copy before tracking: days of play, play in the last weeks. True if any is new. */
  const fillActivity = (entryId, row) => {
    const entry = st.getEntry.get(entryId);
    const h = JSON.parse(entry.hist || '{}');
    const known = new Set(h.anchors || []);
    // Platform activity and achievements share the same 500 dates. A day
    // after tracking started must not push an earlier unlock off the list.
    const until = Math.min(now, evidenceFor({ ...entry, hist: h }).trackingStart || now);
    const days = [];
    for (const value of listOf(row.activity, MAX_IMPORT_ROWS)) {
      if (known.size >= 500) break;
      const day = past(value);
      if (day && day <= until && !known.has(day)) { known.add(day); days.push(day); }
    }
    const recent = Number(row.recent_minutes); const over = Number(row.recent_days);
    const patch = {
      ...(days.length ? { anchors: days } : {}),
      ...(Number.isSafeInteger(recent) && recent > 0 && !h.recent_min && !h.dated_seen ? { recent_min: recent, recent_days: Number.isSafeInteger(over) && over > 0 && over <= 90 ? over : 14 } : {}),
    };
    if (!Object.keys(patch).length) return false;
    mergeEvidence(db, entryId, patch);
    return true;
  };

  /**
   * Your history choice from the file (Don't chart / a first-played window / a confirmed
   * estimate), for an entry that has history and no choice of its own here. True if applied.
   */
  const fillChoice = (entryId, row) => {
    const x = row.history && typeof row.history === 'object' && !Array.isArray(row.history) ? row.history : {};
    const mode = str(x.mode ?? row.history_mode).toLowerCase();
    const start = past(x.start ?? row.history_start);
    const end = past(x.end ?? row.history_end, 'end');
    if (mode !== 'undated' && !start && !end) return false;
    if (start && end && end < start) return false;
    const e = st.getEntry.get(entryId);
    const h = JSON.parse(e?.hist || '{}');
    // any choice made here (Don't chart, chart again, a window, reset) stands
    if (!e?.baseline_min || h.mode || 'manual' in h) return false;
    if (mode === 'undated') h.mode = 'undated';
    // a confirmed estimate's exact days come back while they still add up to the history; a day
    // that doesn't make sense (outside the window, in the future, more minutes than it holds)
    // leaves just the window
    const chunks = Array.isArray(x.chunks) ? x.chunks.map((c) => (Array.isArray(c) ? [past(c[0]), past(c[1]), Number(c[2]), c[3] === 'recent' ? 'recent' : 'history'] : null)) : [];
    const exact = mode !== 'undated' && x.confirmed === true && chunks.length > 0 && chunks.every((c) => c && c[0] && c[1] >= c[0]
      && Number.isSafeInteger(c[2]) && c[2] > 0 && c[2] <= (c[1] - c[0]) / MIN + 1 && (!start || c[0] >= start) && (!end || c[1] <= end));
    // (hours you gave to separate stretches of it, while they still add up to it)
    const list = listOf(x.stretches ?? row.history_stretches, 12).map((c) => (Array.isArray(c) ? [past(c[0]), past(c[1]), Number(c[2])] : []));
    const parts = mode !== 'undated' && list.length > 1 && list.every((c, i) => c[0] && c[1] >= c[0] && Number.isSafeInteger(c[2]) && c[2] >= 0 && (!i || c[0] > list[i - 1][1]))
      && list.reduce((a, c) => a + c[2], 0) === e.baseline_min;
    if (parts) h.manual = { start: list[0][0], end: list.at(-1)[1], stretches: list };
    else if (start || end) h.manual = { start, end, ...(exact ? { confirmed: true, chunks, undated: Math.max(0, Math.round(Number(x.undated) || 0)) } : {}) };
    // (dates you said are right are not asked about again)
    if (ownExport && h.manual && x.acknowledged === true) h.manual.ack = true;
    st.setHist.run(JSON.stringify(h), entryId);
    toInfer.add(entryId);
    res.history_choices = (res.history_choices || 0) + 1;
    return true;
  };

  const unchartedOf = (row) => {
    const rows = [];
    for (const s of listOf(row.uncharted_sessions, MAX_IMPORT_ROWS)) {
      const start = toTime(s?.started_at); const minutes = Number(s?.minutes);
      if (!start || !Number.isSafeInteger(minutes) || minutes <= 0 || minutes > MAX_ROW_MINUTES) continue;
      const ended = toTime(s.ended_at) > start ? toTime(s.ended_at) : null;
      // No end: only the time by which it had been played is known.
      const by = ended || Math.max(start, toTime(s.window_end) || 0);
      if (by <= now + 5 * MIN) rows.push({ s, started_at: start, minutes, ended, by, kind: 'baseline', note: str(s.note) });
    }
    return rows;
  };
  // The minutes of plays kept out of charts arrive as history. On an existing
  // manual copy, never use unrelated history to pay for an incoming play.
  const fillUncharted = (entryId, rows, before = Infinity, limit = Infinity) => {
    if (!rows.length || limit <= 0) return false;
    let room = Math.min(limit, st.getEntry.get(entryId).baseline_min);
    let any = false;
    const here = before < Infinity ? st.spans.all(entryId) : [];
    for (const { s, started_at: start, minutes, ended, by } of rows) {
      if (minutes > room || by > before || here.some((x) => x.a <= by && x.b >= start)) continue;
      st.insUncharted.run(entryId, minutes, by > start ? start : null, by, ended && start, ended, str(s.note) || null, (ownExport && !ended && BASIS_IN[s.basis]) || null, precisionOf(s, start, ended), now);
      st.addHistory.run(-minutes, entryId);
      room -= minutes; any = true;
    }
    if (any) toInfer.add(entryId);
    return any;
  };

  /**
   * What you changed on single rows of the history the file has (taken out of the charts, deleted, a note,
   * times of your own), for an entry with none of its own here, dated as it was there. True if any was applied.
   */
  const fillRows = (entryId, row, { typed = false } = {}) => {
    const out = []; const edits = []; const removed = [];
    for (const x of listOf(row.history_rows, KEEP_SPANS)) {
      const from = past(x?.from); const to = past(x?.to);
      if (!from || !(to >= from)) continue;
      if (x.left_out === true) out.push([from, to]);
      if (Number.isSafeInteger(x.removed) && x.removed > 0) { removed.push([from, to, x.removed]); continue; }
      const start = past(x.started_at); const end = past(x.ended_at);
      const edit = { ...(typeof x.note === 'string' ? { note: x.note.slice(0, 2000) } : {}), ...(start && end > start ? { started_at: start, ended_at: end } : {}) };
      if (Object.keys(edit).length) edits.push([from, to, edit]);
    }
    if (!out.length && !edits.length && !removed.length) return false;
    const e = st.getEntry.get(entryId);
    const h = JSON.parse(e?.hist || '{}');
    if (!e?.baseline_min || h.left_out || h.row_edits || h.removed_rows) return false;
    // other dates chosen here: the file's rows are not these
    const x = row.history && typeof row.history === 'object' && !Array.isArray(row.history) ? row.history : {};
    const same = (h.mode === 'undated') === (str(x.mode ?? row.history_mode).toLowerCase() === 'undated')
      && (h.manual?.start || null) === (past(x.start ?? row.history_start) || null) && (h.manual?.end || null) === (past(x.end ?? row.history_end, 'end') || null);
    if (!typed && !same) return false;
    if (out.length) h.left_out = out;
    if (edits.length) h.row_edits = edits;
    if (removed.length) h.removed_rows = removed;
    st.setHist.run(JSON.stringify(h), entryId);
    toInfer.add(entryId);
    return true;
  };

  // One index per file, independent of titles, hours, dates and file order.
  // A renamed game can still own the original play. Never join across hardware.
  let plays;
  const playKey = (platform, id) => platform + ':' + id;
  const knownPlay = (platform, id) => {
    if (!id) return null;
    if (!plays) {
      plays = new Map();
      for (const e of scanRows(db, `SELECT e.id,e.platform,json_extract(e.meta,'$.play_id') play_id
        FROM entries e WHERE e.account_id IS NULL AND e.ext_id LIKE 'playthrough:%' AND json_valid(e.meta)`)) {
        if (e.play_id) plays.set(playKey(e.platform, e.play_id), e.id);
      }
    }
    return plays.get(playKey(platform, id));
  };
  const byPlay = db.prepare(`SELECT e.id,e.game_id,e.hist,e.meta,e.playtime_min,e.first_seen_at,g.norm_title,g.title
    FROM entries e JOIN games g ON g.id=e.game_id WHERE e.id=?`);
  // A file can describe two releases with exactly the same title. Export numbers
  // only relate rows in this file. They never identify a game in the destination.
  const groups = new Map();
  const owners = new Map();
  const belongs = (key, id) => !key || ((!owners.has(id) || owners.get(id) === key)
    && (!groups.has(key) || groups.get(key) === id));
  const bind = (key, id) => {
    if (key) { groups.set(key, id); owners.set(id, key); }
  };
  // A single release exported on its own has no group number. Its title
  // alone must not move notes, status or dates onto a different console.
  // Preserve a multi-entry game the file already kept together.
  const fromFile = new Set();
  const importedGame = (key, title, row, match, system = null) => {
    const incoming = system || canonicalPlatform(row.platform || row.source);
    const accepts = incoming && incoming !== 'manual' && !NO_PLATFORM.has(incoming) ? game => {
      if (fromFile.has(game.id)) return true;
      const copies = st.consoles.all(game.id);
      // Ordinary account/file imports keep their family matching. An
      // explicit console choice on either side needs a hardware match.
      if (!system && !copies.some(e => JSON.parse(e.meta || '{}')?.played_on)) return true;
      const known = copies.map(e => copyPlatform(e)).filter(k => k !== 'manual' && !NO_PLATFORM.has(k));
      return !known.length || known.includes(incoming);
    } : undefined;
    const id = groups.get(key) ?? match ?? findOrCreateGame(db, { title, coverUrl: str(row.cover_url) || null },
      { autoMerge: !key && settings?.auto_merge_titles !== false, accepts, now });
    if (ownExport || Object.hasOwn(row, 'vestigo_group')) fromFile.add(id);
    bind(key, id);
    if (!st.hasEntries.get(id)) {
      if (flag(row.hidden)) st.hide.run(id);
      if (flag(row.merge_locked)) lock.add(id);
    }
    return id;
  };
  const titleOf = row => {
    for (const value of [row.title, row.name, row.game]) {
      // (a damaged file can hold a NUL, and SQLite ends a text there: the title would be cut or empty)
      const text = typeof value === 'string' ? value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim() : ''; // eslint-disable-line no-control-regex
      if (givenTitle(text)) return givenTitle(text);
      if (Number.isFinite(value)) return String(value);
    }
    return '';
  };
  // Our own export lists a game's copies under one title and, with no group number, as one game. Where
  // an account signed in here already holds one of them, the others (a playthrough on the console it
  // first came out for) belong with it, whichever comes first in the file - not in a second game.
  if (ownExport) {
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const titleId = str(row.vestigo_title_id).trim().slice(0, 200);
      const system = titleId && canonicalPlatform(row.platform || row.source);
      if (!system) continue;
      // (of several games with one title the file numbers each: a number goes with the game that holds its copy)
      const group = Number(row.vestigo_group);
      const key = Number.isSafeInteger(group) && group > 0 ? `${group}:${normalizeTitle(titleOf(row))}` : null;
      for (const a of accountsOf(system, str(row.account).trim().toLowerCase(), str(row.vestigo_account).trim())) {
        const held = st.linkedById.get(a.id, system, titleId);
        if (!held) continue;
        if (!key) fromFile.add(held.game_id);
        else if (!groups.has(key) && belongs(key, held.game_id)) bind(key, held.game_id);
      }
    }
  }
  const fileHand = new Set();
  for (const row of rows) {
    if (row && typeof row === 'object' && String(row.platform || row.source || '').toLowerCase() === 'manual') fileHand.add(normalizeTitle(titleOf(row)));
  }

  // Games of one title that Vestigo kept apart, in a tracker's file: each row is a game of its own
  // (whole_key: the id Vestigo gave a game IGDB has no match for). A row goes to the game here that
  // holds its hours, and the rows left over become games of their own.
  const gameMeant = new Map(); // row -> the game it is
  const splitTwins = () => {
    const titles = new Map();
    for (const row of rows) {
      if (!row?.whole_game || flag(row.separate_play)) continue;
      const norm = normalizeTitle(titleOf(row));
      titles.set(norm, [...(titles.get(norm) || []), row]);
    }
    const apart = new Map();
    for (const [norm, all] of titles) {
      if (all.length < 2 || !all.some((row) => row.whole_key)) continue;
      const free = st.gamesNamed.all(norm).map((g) => ({ ...g, minutes: st.copiesOf.all(g.id).reduce((n, e) => n + (e.excluded ? 0 : e.playtime_min), 0) }));
      const take = (row, g) => { gameMeant.set(row, g.id); free.splice(free.indexOf(g), 1); };
      const known = (row) => free.find((g) => g.igdb_id && g.igdb_id === row.whole_game);
      const minutes = (row) => Number(row.playtime_minutes) || 0;
      for (const row of all) if (known(row)) take(row, known(row));
      const open = all.filter((row) => !gameMeant.has(row) && row.whole_key).sort((a, b) => minutes(b) - minutes(a));
      for (const row of open) {
        const fits = free.filter((g) => !g.igdb_id && g.minutes >= minutes(row)).sort((a, b) => a.minutes - b.minutes)[0];
        if (fits) take(row, fits);
      }
      // (none here yet: the first row makes the game that goes by the title)
      let main = all.some((row) => !row.whole_key || gameMeant.has(row));
      for (const row of open) {
        if (gameMeant.has(row)) continue;
        const grown = free.find((g) => !g.igdb_id);
        if (grown) take(row, grown);
        else if (!main) main = true;
        else apart.set(row, { ...row, account: `yamtrack ${row.whole_key}`, separate_play: true, vestigo_group: 2 ** 52 + apart.size, whole_game: undefined });
      }
    }
    return apart;
  };

  return tx(db, () => {
    const ownGames = splitTwins();
    for (const given of rows) {
      const row = ownGames.get(given) || given;
      if (!row || typeof row !== 'object' || Array.isArray(row)) { res.skipped++; continue; }
      const title = titleOf(row);
      if (!title) { res.skipped++; continue; }
      const platform = canonicalPlatform(String(row.platform || row.source || 'import')) || 'import';
      const norm = normalizeTitle(title);
      const group = Number(row.vestigo_group);
      const key = Number.isSafeInteger(group) && group > 0 ? `${group}:${norm}` : null;
      // (an export numbers the second and later entries that share a title, platform and account - two
      // copies the library kept apart - so they arrive as the entries they were, not folded into one)
      const copy = Number.isInteger(Number(row.copy)) && Number(row.copy) >= 2 && Number(row.copy) <= 99 ? Number(row.copy) : 0;
      const titleId = str(row.vestigo_title_id).trim().slice(0, 200);
      const named = str(row.account).trim().toLowerCase();
      const owners = titleId ? accountsOf(platform, named, str(row.vestigo_account).trim()) : [];
      const owner = owners[0] ?? null;
      const accName = owner?.name ?? named;
      const acc = `${accName}${copy ? ` (copy ${copy})` : ''}`.trim();
      // ENGINE-12: a quote left open swallows the rest of the file into one title
      if (title.length > 300 || /[\r\n]/.test(title)) {
        (res.warnings ||= []).push(`A row whose title runs over several lines (${title.slice(0, 40).replace(/\s+/g, ' ')}…) was left out: a quote in the file may be left open`);
        res.skipped++; continue;
      }
      const duration = minutesOf(row, res, title);
      if (duration === null) noteInvalidPlaytime(res, title);
      // Keep usable sessions, metadata and previous hours even if the total is broken.
      let reported = duration ?? 0;
      if (reported > MAX_ROW_MINUTES) {
        (res.warnings ||= []).push(`${title.slice(0, 80)}: ${Math.round(reported / 60).toLocaleString('en-US')} hours is more than a hundred years, so this row was left out`);
        res.skipped++; continue;
      }
      // never in the future (a date-only "today" is noon; a later date is no evidence)
      const lp = toTime(row.last_played || row.last_played_at, { span: 'end' });
      let lastPlayed = lp && lp <= now + DAY ? Math.min(lp, now) : null;
      // Validate once before matching copies. A bad session must not even
      // influence which copy receives the other rows in this file.
      const sessions = Array.isArray(row.sessions) ? row.sessions.filter(s => {
        const value = s?.minutes;
        const minutes = typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()))
          ? Math.round(Number(value)) : 0;
        const start = toTime(s?.started_at || s?.date || s?.start);
        if (minutes > 0 && minutes <= MAX_ROW_MINUTES && start && spanOf(s).end <= now + 5 * MIN) return true;
        res.skipped_sessions = (res.skipped_sessions || 0) + 1;
        const examples = res.skipped_session_titles ||= [];
        const example = title.slice(0, 80);
        if (examples.length < 5 && !examples.includes(example)) examples.push(example);
        return false;
      }) : [];
      res.games++;

      // a playthrough you typed (Vestigo's own export): a copy of its own again, once
      if (row.kind === 'playthrough') {
        let p;
        // (a CSV row has the dates as columns)
        const said = { platform: row.played_on || row.platform, first_played_at: row.history?.start ?? (str(row.history_start) || undefined), last_played_at: row.history?.end ?? (str(row.history_end) || undefined), coarse: row.history?.coarse === true || flag(row.history_coarse), minutes: Math.round(reported || 0) };
        try {
          p = readPlaythrough(db, null, said, { now });
        } catch {
          // dates a playthrough cannot have (set in the future, or backwards, after it was added):
          // its hours still came back from the export, undated - a restore never loses play
          try { p = readPlaythrough(db, null, { ...said, first_played_at: null, last_played_at: null, coarse: false }, { now }); } catch { res.skipped++; res.games--; continue; }
        }
        // This is a memory about the copy, independent of a later status change.
        // Restoring it must not create a finish date or add time.
        if (flag(row.kept_playing)) p.kept_playing = true;
        if (ownExport && row.history?.acknowledged === true) p.ack = true;
        // The year can be known even when there is no chart window. Restore
        // that precision without turning the year into a day or a finish date.
        const yr=Number(row.memory_year);
        const rawRelease=str(row.memory_release);
        const known=launchDay(p.platform,title);
        const goodDay=/^\d{4}-\d{2}-\d{2}$/.test(rawRelease) && Number.isFinite(Date.parse(rawRelease)) &&
          new Date(rawRelease).toISOString().slice(0,10)===rawRelease;
        const release=known || (goodDay || /^\d{4}$/.test(rawRelease) ? rawRelease : null);
        const released=Number(release?.slice(0,4));
        const year=Number.isInteger(yr) && yr>=1950 && yr<=new Date(now).getFullYear() && (!released || yr>=released) ? yr : null;
        const part=str(row.memory_part);
        const validPeriod=validPart(part,year,release?.length===10 ? release : null,now);
        const gift=Number(row.memory_gift_year);
        const giftYear=Number.isInteger(gift) && gift>=1950 && (!released || gift>=released) && (!year || gift<=year)
          && validPart('gift',gift,release?.length===10 ? release : null,now) ? gift : null;
        if (year || giftYear || validPeriod || (release && released>=1950 && released<=new Date(now).getFullYear())) {
          p.memory={platform:p.platform,year,release_year:released || null,release_on:release?.length===10 ? release : null};
          // (the last year and the part of the year that were given with it: dateMemory)
          const last=Number(row.memory_until);
          const pinned=year===released && !!p.memory.release_on;
          const until=year && Number.isInteger(last) && last<=new Date(now).getFullYear() && (last>year || (pinned && last===year)) ? last : null;
          if (until) p.memory.until=until;
          if (validPeriod && (!fixedPart(part) || !until)) p.memory.part=part;
          if (giftYear) p.memory.gift_year=giftYear;
          if (p.memory.part==='gift') {
            p.memory.gift_year=giftYear ?? year;
            p.memory.year=null;
            p.start=p.end=null;
            p.undated=true;
          }
          if (year && p.coarse && p.start && p.end) {
            // A remembered year is a local calendar period. UTC midnight in
            // the exporting zone can be yesterday or tomorrow on this device.
            // Leave timestamped sessions and explicitly dated plays untouched.
            p.year_only=true;
            const launch=year===released;
            const range=periodBounds(p.memory.part,year,p.memory.release_on);
            const lower=range?.start ?? localDay((launch && p.memory.release_on) || year+'-01-01');
            // (many hours run on from a launch day, and a play can last until a later year)
            const lastDay=localDay(((until || year)+1)+'-01-01')-1;
            const upper=Math.min(now,range && !until ? range.end : pinned && !until ? launchPlayEnd(lower,p.minutes,lastDay) : lastDay);
            if (p.end<lower || p.start>upper) {
              p.start=p.end=null;
              p.undated=true;
            } else {
              // Rebuild an annual boundary only when a zone shift pushed it
              // outside the local window. Keep partial years cut by tracking.
              if (p.start<lower || p.end>upper) {
                const drift=26*3600000; // UTC-12 to UTC+14
                const closed=upper<now;
                p.start=p.start<=lower+drift ? lower : p.start;
                p.end=p.end>upper || (closed && p.end>=upper-drift) ? upper : p.end;
              }
              if (p.minutes>Math.floor((p.end-p.start+1)/60000)) p.undated=true;
            }
          }
        }
        // New exports carry an opaque play ID. For an older export, remember
        // exactly the version received, including its original copy number.
        const tracked = past(row.tracked_from);
        const explicit = typeof row.play_id === 'string' && (playUUID.test(row.play_id) || legacyKey.test(row.play_id));
        const playId = explicit ? row.play_id : tracked ? createHash('sha256').update(JSON.stringify([
          norm, p.platform, row.tracked_from, p.minutes, said.first_played_at, said.last_played_at, copy
        ])).digest('hex') : undefined;
        const id = knownPlay(p.platform, playId);
        // (a playthrough keeps only the dates it has: a 0 in the file is no date, as it was saved)
        const sameWindow = h => (h.manual?.start || null) === (p.start || null) && (h.manual?.end || null) === (p.end || null);
        let had = id && byPlay.get(id);
        if (!had) {
          const pool = st.playthroughs.all(norm, p.platform).filter(e => {
            const saved = JSON.parse(e.meta || '{}').play_id;
            return (!explicit || !playUUID.test(row.play_id) || !playUUID.test(saved)) && sameWindow(JSON.parse(e.hist || '{}'));
          });
          // Before IDs existed, require both the original total and the
          // tracking instant for a correction. A matching title is insufficient.
          const corrected = tracked && pool.filter(e => {
            const h = JSON.parse(e.hist || '{}');
            return h.tracking_start === tracked && h.library_adjustment &&
              e.playtime_min - h.library_adjustment === p.minutes;
          });
          const available = e => e && belongs(key, e.game_id) && (!usedHere.has(e.id) || (!copy && !key));
          const matches = pool.filter(e => e.playtime_min === p.minutes);
          const candidates = matches.filter(available);
          const details = candidates.filter(e => e.status === row.status && (e.notes || '') === (row.notes || ''));
          const numbered = matches[(copy || 1) - 1];
          had = !candidates.length && corrected?.length === 1 && available(corrected[0]) ? corrected[0]
            : details.length === 1 ? details[0] : available(numbered) ? numbered : candidates[0];
        }
        const conflicts = entry => {
          const h = JSON.parse(entry.hist || '{}');
          if (entry.playtime_min !== p.minutes || !sameWindow(h)) return true;
          if (!id) return false;
          const meta = JSON.parse(entry.meta || '{}');
          const savedYear = meta.memory?.year || (h.manual?.year_only && h.manual.start ? new Date(h.manual.start).getFullYear() : null);
          // A year or a win can be meaningful even without a chart window.
          return entry.norm_title !== norm || !belongs(key, entry.game_id) ||
            savedYear !== (p.memory?.part==='gift' ? null : year) || meta.memory?.gift_year!==p.memory?.gift_year ||
            meta.memory?.part!==p.memory?.part || meta.memory?.until!==p.memory?.until || !!meta.kept_playing !== !!p.kept_playing ||
            (h.mode === 'undated') !== (str(row.history?.mode ?? row.history_mode).toLowerCase() === 'undated' || !!p.undated);
        };
        if (had && conflicts(had)) {
          // Do not let stale metadata from this row refill a cleared finish
          // date or apply to another game. Still process other rows in the file.
          usedHere.add(had.id);
          res.unchanged++;
          res.kept_plays = (res.kept_plays || 0) + 1;
          const kept = res.kept_play_titles ||= [];
          if (kept.length < 5) kept.push(had.title || title);
          continue;
        }
        const gid = importedGame(key, title, row, had?.game_id, p.platform);
        const trackingStart = tracked && tracked >= (p.end || p.start || 0) ? tracked : undefined;
        if (!had) {
          const undated = str(row.history?.mode ?? row.history_mode).toLowerCase() === 'undated';
          const id = insertPlaythrough(db, gid, p, { now, settings, trackingStart, undated, playId });
          if (playId) plays.set(playKey(p.platform, playId), id);
          if (undated) res.history_choices = (res.history_choices || 0) + 1;
          fillRows(id, row, { typed: true });
          usedHere.add(id);
          if (flag(row.excluded)) { st.exclude.run(id); res.excluded = (res.excluded || 0) + 1; }
          res.entries_created++; res.playthroughs = (res.playthroughs || 0) + 1;
          if (p.minutes) res.baseline_minutes += p.minutes;
          fillGame(gid, row);
        } else {
          usedHere.add(had.id);
          const h = JSON.parse(had.hist || '{}');
          // Older transfers used the import instant. Only a matching Vestigo
          // export can supply an earlier boundary for that default.
          const recover = ownExport && trackingStart != null && trackingStart < had.first_seen_at && h.tracking_start === had.first_seen_at;
          if (recover) {
            h.tracking_start = trackingStart;
            st.setHist.run(JSON.stringify(h), had.id);
            if (p.minutes) toInfer.add(had.id);
          }
          if (fillGame(gid, row) || recover) res.entries_updated++;
          else res.unchanged++;
        }
        continue;
      }

      // 0) a tracker's row is the whole game (whole_game): its hours are every copy's together, so
      //    copies that already hold them gain none (a number: its IGDB id). Such a tracker has one word for a game you own
      //    and one you wish for: with no hours, a game on your wishlist stays there.
      // 1) one of your synced accounts already tracks this game: the platform's total stands; the
      //    file only adds evidence (dates, details) and exact past sessions in place of estimates
      const separate = flag(row.separate_play);
      const wholeId = Number.isSafeInteger(row.whole_game) ? row.whole_game : 0;
      if (wholeId || (row.whole_game === true && !separate)) {
        const file = `import:${acc ? `${acc}:` : ''}${norm}`; // the copy this row fills
        const minutesIn = (list) => list.reduce((n, e) => n + (e.excluded ? 0 : e.playtime_min), 0);
        const named = st.gamesNamed.all(norm).map((g) => ({ ...g, copies: st.copiesOf.all(g.id) }));
        // of several games with one title: the ones with its IGDB id, or the first, which is given that
        // id. A row without one is the game an earlier file is in; Vestigo's own, the one its hours fit
        let here = named.filter((g) => (gameMeant.has(row) ? g.id === gameMeant.get(row) : wholeId && g.igdb_id === wholeId));
        if (!here.length && !separate && named.length > 1) {
          const open = named.filter((g) => !g.igdb_id);
          const pool = row.whole_key && open.length ? open : named;
          const earlier = pool.filter((g) => g.id === st.findEntry.get(platform, file)?.game_id);
          const fits = pool.filter((g) => minutesIn(g.copies) >= reported).sort((a, b) => minutesIn(a.copies) - minutesIn(b.copies)).slice(0, 1);
          here = wholeId ? named.slice(0, 1) : row.whole_key ? (fits.length ? fits : earlier) : earlier.length ? earlier : fits;
        } else if (!here.length && !separate) here = named;
        const copies = here.flatMap((g) => g.copies).sort((a, b) => a.excluded - b.excluded || b.playtime_min - a.playtime_min);
        const sum = minutesIn(copies);
        const own = copies.length > 1 && copies.find((e) => !e.excluded && e.account_id == null && e.platform === platform && e.ext_id === file);
        const wish = here.length === 1 && here[0].status === 'wishlist' && !reported && str(row.status).toLowerCase() === 'backlog';
        if (wish || (copies.length && reported <= sum)) {
          const details = fillGame(wish ? here[0].id : copies[0].game_id, wish ? { ...row, status: '' } : row);
          // (dates belong to the copy an earlier file made, so the same file again changes nothing)
          const dated = (own || copies[0])?.id;
          const filled = !wish && fillEvidence(dated, { ...evidenceOf(row), last_played_at: undefined });
          if (filled) toInfer.add(dated);
          const ofAccount = copies[0]?.account_id != null;
          if (ofAccount) res.merged_synced++;
          if (!details && !filled) res.unchanged++;
          else if (ofAccount) res.synced_updated++;
          else res.entries_updated++;
          continue;
        }
        // (more hours than all its copies together: only what is beyond them is new)
        if (own) reported = own.playtime_min + reported - sum;
      }
      // A Vestigo transfer carries the displayed total. Keep the source
      // reading too, so replaying a correction cannot apply it twice.
      const fromVestigo = ownExport || (Object.hasOwn(row, 'vestigo_group') && Object.hasOwn(row, 'tracked_from'));
      const original = row.vestigo_source_minutes;
      const reading = typeof original === 'number' || (typeof original === 'string' && /^\d+$/.test(original)) ? Number(original) : NaN;
      const hasReading = duration != null && Number.isSafeInteger(reading) && reading >= 0 && reading <= MAX_ROW_MINUTES
        && Math.abs(reported - reading) <= 10_000_000;
      const sourceMinutes = (entry, edit) => {
        if (hasReading) {
          // A new copy carries the adjustment. For existing copies, only
          // compare unedited readings and keep the destination's choice.
          if (edit || reading === entry.playtime_min) return reading;
          return Math.min(reported, reading);
        }
        // Older exports had only the displayed value. An exact replay
        // should be a no-op. Ordinary spreadsheets still report raw hours.
        return fromVestigo && edit && reported === entry.playtime_min ? reported - edit : reported;
      };
      const reviewCorrection = (entry) => {
        if (!hasReading || reading === reported) return;
        const prior = corrections.get(entry.id);
        if (prior && (prior.minutes !== reported || prior.reading !== reading)) prior.ambiguous = true;
        else if (!prior) corrections.set(entry.id, { minutes: reported, reading });
      };
      let extId = acc ? `import:${acc}:${norm}` : `import:${norm}`;
      const label = platform === 'manual' ? str(row.played_on).trim().slice(0,60) : '';
      const system = label ? playedOn(label).platform : null;
      // (the copy an earlier file made of this title on this platform family: "Xbox One" then
      // "xbox", "PS5" then "PlayStation 5" are the same copy, never a second one)
      let entry = st.findEntry.get(platform, extId) ?? (key || GENERIC.has(platform) || NO_PLATFORM.has(platform) ? null
        : importedNamed(extId, [...localPlatforms].filter((p) => familyOf(p) === familyOf(platform))).find((e) => !usedHere.has(e.id) || samePlatform(e.platform, platform) || (!ownExport && !e.excluded && !flag(row.excluded))) ?? null);
      // One file says where you played, another does not (a spreadsheet beside Playnite, a game two
      // stores share): the same play when the hours fit, in either order, as for synced copies.
      if (!entry && !key && !acc && !separate && !titleId && !fromVestigo && platform !== 'manual') {
        const other = fileCopyFor(platform, extId, norm, reported);
        if (other?.within) reported = Math.min(reported, other.entry.playtime_min);
        entry = other?.entry ?? null;
      }
      // The title id settles which copy this is. On Xbox an id that is not here is another build of
      // the game with minutes of its own, never the build that happens to share its title.
      // (two accounts with one name can hold the same title: each row takes the next one)
      const held = separate ? [] : owners.map((a) => st.linkedById.get(a.id, platform, titleId)).filter(Boolean);
      const linked = held.find((e) => !usedLinked.has(e.id)) ?? held[0] ?? null;
      const apart = !!owner && !linked && platform === 'xbox';
      if (linked) { entry = null; usedLinked.add(linked.id); }
      else if (titleId) {
        const sourceId = (e) => JSON.parse(e?.hist || '{}').source?.id;
        if (entry && ![undefined, titleId].includes(sourceId(entry))) entry = null;
        if (sourceId(entry) !== titleId) entry = importedById(platform, titleId, accName).find((e) => !usedHere.has(e.id)) ?? entry;
        if (!entry && st.findEntry.get(platform, extId)) {
          // (named by its title id then; a file that lists that id once more means the same copy, as it
          // does for a copy with the plain name - it was added a second time and the import failed)
          extId = `import:${acc} (${titleId}):${norm}`;
          entry = st.findEntry.get(platform, extId) ?? null;
        }
      }
      // Two manually added games both say "manual". Resolve the actual
      // console before considering the title index or a file's copy number.
      if (system) {
        const matches = st.manualCopies.all(norm).filter(e => copyPlatform(e) === system
          && belongs(key, e.game_id) && (!usedHere.has(e.id) || (!key && !copy)));
        const details = matches.filter(e => e.status === row.status && (e.notes || '') === (row.notes || ''));
        entry = details.length === 1 ? details[0] : matches.find(e => e.ext_id === extId) ?? matches[0] ?? null;
        if (!entry && st.findEntry.get(platform, extId)) {
          const base = extId;
          for (let i = 2; st.findEntry.get(platform, extId); i++) extId = `${base}:console:${system}:${i}`;
        }
      }
      if (fromVestigo && !accName && !titleId) entry = exportedCopy(platform, system, norm, { key, copy, minutes: reported, excluded: flag(row.excluded) }) ?? entry;
      // (Vestigo's own export lists each copy once: a Steam row and a PC row there are two copies the
      // library counted apart - "Same play?" answered separate, games merged - and stay two, or a
      // restore loses the smaller one; found by the random-operations test, seed 34)
      // a second row of this title on another platform of the family ("PC" and "Steam", "PS4" and
      // "PS5"): the same play, counted once - the most either row says - until you answer "Same
      // play?" (separate: a copy of its own). A copy you set not to count is left apart above.
      if (entry && usedHere.has(entry.id) && !samePlatform(entry.platform, platform) && reported > 0) {
        markSame(db, entry.id, { importedMin: reported, platformMin: entry.playtime_min, from: platform, at: now });
      }
      const same = entry || system || separate || linked || apart ? null : sameHere(platform, acc, norm, { key, copy, title });
      const syncedEntry = linked ? linked : !separate && !apart && !entry && !(same && same.account_id == null) ? (same?.account_id != null ? same : key ? null : syncedFor(platform, acc, norm, reported)) : null;
      if (syncedEntry) {
        let se = st.getEntry.get(syncedEntry.id);
        bind(key, se.game_id);
        // the same play, counted once: the most either says (until you answer "Same play?"). The
        // platform's total stands; hours the file has beyond it are history from before tracking
        // A previous file may already have raised the counted hours. Compare
        // a new file with the account for rounding, then add only the part
        // above the counted total. Keep both sides of an open question intact.
        const history = JSON.parse(se.hist || '{}');
        const overlap = history.same_play;
        const keepMost = overlap?.answered === 'most';
        // Compare unedited figures. An edit belongs to the copy and must
        // survive a replay or an increase from either source exactly once.
        const counted = se.playtime_min - (history.library_adjustment || 0);
        const accountMinutes = overlap && (!overlap.answered || keepMost) ? overlap.platform_min : counted;
        reviewCorrection(se);
        const fileMinutes = sourceMinutes(se, history.library_adjustment);
        // An earlier snapshot of this very account is not competing
        // evidence of a second play. A spreadsheet may still be one.
        const older = fromVestigo && (linked || (acc && syncedEntry.acc === acc)) && se.platform === platform && fileMinutes <= counted;
        const acceptsFile = !older && !wholeGame.has(norm) && !['account', 'separate'].includes(overlap?.answered);
        // The same copy of the same player's account: what it once reported is not a second play to
        // ask about, and even a few minutes the platform no longer gives are missing here.
        const certain = !!linked && owner.sure && !overlap && !(hasReading && reading !== reported);
        // (an account that gives the copy no time at all has no figure of its own to round to: any time
        // the file has stands, as it does when the file was there first - sync/run.js adopt)
        const silent = !counted && !accountMinutes && fileMinutes > 0;
        const surplus = acceptsFile && (certain ? fileMinutes > counted : silent || beyondRounding(fileMinutes, accountMinutes)) ? fileMinutes - counted : 0;
        if (keepMost && surplus > 0 && !se.excluded && fileMinutes > overlap.imported_min) {
          // Keep the choice and raise the floor for later syncs as well.
          history.same_play = { ...overlap, imported_min: fileMinutes };
          st.setHist.run(JSON.stringify(history), se.id);
        } else if (acceptsFile && !certain && !keepMost && fileMinutes > (overlap?.imported_min || 0)) {
          const asked = markSame(db, se.id, { importedMin: fileMinutes, platformMin: accountMinutes, from: platform, at: now });
          // too little to ask about: kept as "keep the most" would, so later reads count on from it
          if (silent && !asked && !overlap && !se.excluded) {
            st.setHist.run(JSON.stringify({ ...JSON.parse(st.getEntry.get(se.id).hist || '{}'), same_play: { imported_min: fileMinutes, platform_min: 0, from: platform, at: now, answered: 'most', answered_at: now } }), se.id);
          }
        }
        if (surplus > 0 && !se.excluded) {
          st.raiseTotal.run(surplus, surplus, se.id);
          toInfer.add(se.id);
          res.raised_synced = (res.raised_synced || 0) + 1;
          se = st.getEntry.get(se.id);
        }
        const details = fillGame(se.game_id, row);
        const filled = fillEvidence(se.id, { ...evidenceOf(row), last_played_at: undefined });
        // exact sessions from before tracking began replace that much estimated history
        const h = JSON.parse(se.hist || '{}');
        const trackedFrom = h.tracking_start || se.first_seen_at;
        let room = se.baseline_min;
        let restored = 0;
        const existing = sessions.length ? st.existing.all(se.id) : [];
        const replay = sessions.length ? sessionReplay(h, existing, sessions) : null;
        const have = new Set(existing.map((x) => `${x.started_at}:${x.minutes}`));
        // (our own export is one library's record: two of its sessions that touch or overlap were both in
        // it, and both come back, as they do into an empty library. Only play already here stands in the way.)
        const here = ownExport ? st.playSpans.all(se.id) : null;
        const taken = (start, end) => (here ? here.some((x) => x.s < end && x.e > start) : !!st.overlaps.get(se.id, end, start));
        for (const s of sessions) {
          const start = toTime(s.started_at || s.date || s.start);
          const minutes = lengthOf(s, start);
          if (minutes <= 0 || !start || minutes > room) continue;
          const end = endOf(s, start, minutes);
          if (end > trackedFrom || have.has(`${start}:${minutes}`) || taken(start, end)) continue;
          if (replay?.conflict(s, start, minutes)) {
            res.kept_sessions = (res.kept_sessions || 0) + 1;
            const titles = res.kept_session_titles ||= [];
            if (titles.length < 5 && !titles.includes(title)) titles.push(title);
            continue;
          }
          st.insPlay.run(se.id, minutes, ...placed(s, start, end, trackedFrom), now);
          have.add(`${start}:${minutes}`);
          room -= minutes; restored += minutes; res.sessions_restored++;
        }
        if (replay?.changed) db.prepare("UPDATE entries SET hist=json_set(hist,'$.session_revisions',json(?)) WHERE id=?")
          .run(JSON.stringify(h.session_revisions), se.id);
        if (restored) { st.addHistory.run(-restored, se.id); res.tracked_minutes += restored; }
        if (restored || filled) toInfer.add(se.id);
        const apart = fillUncharted(se.id, unchartedOf(row), trackedFrom);
        const chose = fillChoice(se.id, row);
        const kept = fillRows(se.id, row) || apart;
        res.merged_synced++;
        if (restored || filled || details || chose || kept || (surplus > 0 && !se.excluded)) res.synced_updated++; else res.unchanged++;
        continue;
      }

      // 2) a manual / imported entry for this game is already here: join it
      let hand = null;
      if (!separate && !entry && !same && !key) {
        const spans = sessions.map((s) => { const x = spanOf(s); return x.minutes > 0 && x.named ? [x.start, x.end, x.minutes, dateAlone(s) ? x.named : 0] : null; }).filter(Boolean);
        hand = handLoggedFor(platform, acc, norm, reported || spans.reduce((a, x) => a + x[2], 0), lastPlayed, fileHand.has(norm), spans);
      }
      if (hand) { entry = st.getEntry.get(hand.id); rememberJoin(hand.id, norm); }
      // The person may already have combined these editions in the destination.
      // Leave their grouping alone rather than copying details across games.
      if (entry && !belongs(key, entry.game_id)) {
        (res.warnings ||= []).push(`${title}: this copy already belongs to a different game in your library. It was left unchanged.`);
        res.skipped++; res.games--; continue;
      }
      const gameId = importedGame(key, title, row, entry?.game_id ?? same?.game_id, system);
      if (!entry && same) entry = st.getEntry.get(same.id);
      const details = fillGame(gameId, row);
      const existed = !!entry;
      if (entry) { usedHere.add(entry.id); reviewCorrection(entry); }
      if (!entry) {
        const r = st.insEntry.run(gameId, platform, extId, title, lastPlayed, now, now);
        localPlatforms.add(platform);
        if (label) st.setConsole.run(label,r.lastInsertRowid);
        if (separate || hasReading || titleId) {
          const history = { ...(titleId && !separate ? { source: { id: titleId, account: accName } } : {}), ...(separate ? { separate_play: true } : {}), ...(hasReading && reported !== reading ? { library_adjustment: reported - reading } : {}) };
          st.setHist.run(JSON.stringify(history), r.lastInsertRowid);
          if (history.source && bySource) addSource(titleId, accName, Number(r.lastInsertRowid));
        }
        entry = st.getEntry.get(r.lastInsertRowid);
        usedHere.add(entry.id);
        const at = `${platform}|${acc}|${norm}`;
        const mine = { id: entry.id, game_id: gameId, account_id: null, title, played_on: label };
        // (a copy the file just made comes first: later rows of its title join it)
        indexed().set(at, platform === 'manual' ? [mine, ...(indexed().get(at) || [])] : [mine]);
        res.entries_created++;
        // your exclusions only apply to entries the file creates; existing ones keep yours
        if (flag(row.excluded)) { st.exclude.run(entry.id); res.excluded = (res.excluded || 0) + 1; }
      }

      let sessionMinutes = 0;
      let earliestSession = Infinity;
      const existing = !existed || !(sessions.length || (ownExport && unchartedOf(row).length)) ? []
        : ownExport ? st.savedSessions.all(entry.id) : st.existing.all(entry.id);
      const holds = (start, minutes) => existing.some(x => x.started_at === start && x.minutes === minutes);
      // A Vestigo export lists individual sittings, including those kept
      // out of charts. A spreadsheet may instead repeat one line many times.
      const incoming = sessions.map(s => {
        const { named, minutes: said, start, end, moved } = spanOf(s);
        let minutes = said;
        // (a library restored before 1.3.0 holds it cut to its times: that one is this one)
        const cut = ownExport && existed && minutes > 0 ? lengthOf(s, named, false) : minutes;
        if (cut !== minutes && holds(named, cut) && !holds(named, minutes)) minutes = cut;
        return { s, started_at: named, minutes, kind: 'play', note: str(s.note), start, end, moved };
      });
      if (ownExport) for (const off of unchartedOf(row)) incoming.push(off);
      if (ownExport) matchExportSessions(existing, incoming);
      const have = ownExport ? null : new Set(existing.map(x => `${x.started_at}:${x.minutes}`));
      const history = JSON.parse(entry.hist || '{}');
      const replay = incoming.length ? sessionReplay(history, existing, incoming.map(x => x.s), { apart: ownExport }) : null;
      // Reserve matched originals before looking at any incoming edits.
      // A shortened twin can occur before its unchanged sibling in the file.
      if (ownExport && replay) {
        for (const item of incoming) if (item.match) replay.exact(item.started_at, item.minutes);
      }
      const uncharted = [];
      let latestNew = 0;
      const placedNow = [];
      let noted = false;
      for (const item of incoming) {
        const { s, started_at: named, minutes, start = named, end, moved, match, kind } = item;
        const k = `${named}:${minutes}`;
        if (match?.kind === kind) continue;
        if (have && (have.has(k) || replay?.holds(named, minutes))) { replay?.exact(named, minutes); continue; }
        if (dateAlone(s) && history.logged_days?.includes(k)) continue;
        if (!match && kind === 'play' && hand && sameAsLogged(entry.id, start, end, dateAlone(s) ? named : 0)) {
          // (read again this evening it would lie at noon, clear of the one you logged)
          if (moved) { (history.logged_days ||= []).push(k); noted = true; }
          continue;
        }
        have?.add(k);
        if (match || replay?.conflict(s, named, minutes)) {
          // Keep the local chart choice, edit or deletion. Do not let
          // superseded minutes come back as history or reset the date.
          if (lastPlayed === end) lastPlayed = null;
          res.kept_sessions = (res.kept_sessions || 0) + 1;
          const titles = res.kept_session_titles ||= [];
          if (titles.length < 5 && !titles.includes(title)) titles.push(title);
          continue;
        }
        if (kind === 'baseline') { uncharted.push(item); continue; }
        latestNew = Math.max(latestNew,end);
        st.insPlay.run(entry.id, minutes, ...placed(s, start, end), now);
        if (moved) placedNow.push([named, start, minutes]);
        sessionMinutes += minutes;
        earliestSession = Math.min(earliestSession, start);
        res.sessions++;
        res.tracked_minutes += minutes;
      }
      // Totals never go down: the larger of the file's total and what is already here. Sessions
      // the file's own total covers (an updated file listing one more session) take their
      // minutes from the history; without such a total they add to what is here.
      const tracked = entry.playtime_min - entry.baseline_min + sessionMinutes;
      for (const [named, start, minutes] of placedNow) rememberPlaced(history, named, start, minutes);
      if (replay?.changed || placedNow.length || noted) st.setHist.run(JSON.stringify(history),entry.id);
      if (latestNew && !lastPlayed && lp) lastPlayed = latestNew;
      const adjustment = history.library_adjustment || 0;
      const raw = sourceMinutes(entry, adjustment);
      // An app's own count, read before: what it has more now was played since, and play you logged in
      // those days is part of it (newer-file.js).
      const counts = app && reported > 0 && !sessions.length && entry.platform !== 'manual';
      const was = counts && existed && history.file?.app === app ? history.file : null;
      const lastKnown = lastPlayed ?? now;
      const logged = was ? Math.max(0, Math.min(loggedSince(db, entry, was.from, lastKnown), reported - was.base)) : 0;
      if (logged > (was?.logged || 0)) res.logged_minutes = (res.logged_minutes || 0) + logged - (was.logged || 0);
      const adjusted = reported > 0 ? Math.max(0, raw - logged - (replay?.adjustment || 0) + adjustment) : reported;
      const newTotal = adjusted >= tracked ? Math.max(adjusted, entry.playtime_min) : entry.playtime_min + sessionMinutes;
      if (adjustment && !hasReading && reported > 0 && reported !== entry.playtime_min) {
        (res.protected_hours ||= []).push({ entry_id: entry.id, title, reported, counted: newTotal });
      }
      let baseline = newTotal - tracked - entry.baseline_min; // change of the history
      let changed = sessionMinutes > 0 || details || newTotal !== entry.playtime_min || (lastPlayed != null && lastPlayed > (entry.last_played_at || 0));
      if (was && baseline > 0) {
        const since = lastKnown > (entry.last_played_at || 0) ? Math.max(entry.last_played_at || 0, lastKnown > was.at ? was.at : 0) : was.from;
        for (const d of newDays(baseline, since, lastKnown, now)) {
          st.insNewDay.run(entry.id, d.minutes, d.start, d.end, now);
          baseline -= d.minutes; res.sessions++; res.tracked_minutes += d.minutes;
        }
      }
      if (baseline > 0) {
        // Totals not covered by explicit sessions are history: date them from whatever the
        // file tells us (first played / date added / last played / play count).
        st.addHistory.run(baseline, entry.id);
        // Vestigo's own export says when tracking began and what was known of the play before it
        // (ENGINE-1): history stays before that start, dated from the same evidence as before
        const trackedFrom = past(row.tracked_from);
        const start = Number.isFinite(earliestSession) ? earliestSession : now;
        fillEvidence(entry.id, {
          ...evidenceOf(row),
          tracking_start: trackedFrom ? Math.min(trackedFrom, start) : start,
          last_played_at: trackedFrom ? past(row.played_before)
            : lastPlayed ? Math.min(lastPlayed, Number.isFinite(earliestSession) ? earliestSession : lastPlayed) : undefined,
        });
        toInfer.add(entry.id);
        res.baseline_minutes += baseline;
      } else {
        if (baseline < 0) { st.addHistory.run(baseline, entry.id); toInfer.add(entry.id); }
        // Dates are evidence even on a platform which never reports hours,
        // or when every minute is already explained by logged sessions.
        if (fillEvidence(entry.id, evidenceOf(row))) { changed = true; if (entry.baseline_min > 0) toInfer.add(entry.id); }
      }
      st.updEntry.run(newTotal, lastPlayed, entry.id);
      if (counts && !(was && was.minutes === reported && was.logged === logged)) {
        st.setFile.run(JSON.stringify({ app, at: now, minutes: reported, from: was?.from ?? lastKnown, base: was?.base ?? reported, logged }), entry.id);
      } else if (ownExport && !history.file) {
        const kept = savedFile(row.app_file);
        if (kept) st.setFile.run(JSON.stringify(kept), entry.id);
      }
      // ENGINE-9: achievements a file brought (TrueAchievements' 360 lists, GameTrack) come back from
      // Vestigo's own export: no platform reads them again. Only for copies no account reads
      if (entry.account_id == null && Array.isArray(row.achievements) && row.achievements.length) {
        const a = importAchievements(db, entry.id, row.achievements, { now, source: 'import', restoreProgress: ownExport });
        if (a.added || a.updated) { changed = true; res.achievements = (res.achievements || 0) + a.added; }
        // their times say when the hours before tracking were played, as they did where the file came from
        if (fillUnlocks(entry.id) && entry.baseline_min + baseline > 0) { changed = true; toInfer.add(entry.id); }
      }
      if (ownExport && entry.account_id == null && fillActivity(entry.id, row) && entry.baseline_min + baseline > 0) { changed = true; toInfer.add(entry.id); }
      if (ownExport ? fillUncharted(entry.id, uncharted, Infinity, baseline)
        : !existed && fillUncharted(entry.id, unchartedOf(row))) changed = true;
      if (fillChoice(entry.id, row)) changed = true;
      if (fillRows(entry.id, row)) changed = true;
      if (existed) { if (changed) res.entries_updated++; else res.unchanged++; }
    }
    for (const id of lock) st.lock.run(id);
    res.estimated_minutes = 0;
    res.undated_minutes = 0;
    flushRollups(db);
    for (const r of reinferMany(db, toInfer, { settings })) {
      if (r) { res.estimated_minutes += r.chunks.reduce((a, c) => a + c.minutes, 0); res.undated_minutes += r.undated; }
    }
    flushRollups(db);
    if (corrections.size) {
      const read = db.prepare(`SELECT e.*, g.title AS game_title, g.created_at AS game_created, a.name AS account
        FROM entries e JOIN games g ON g.id=e.game_id LEFT JOIN accounts a ON a.id=e.account_id WHERE e.id=?`);
      for (const [id, { minutes, reading, ambiguous }] of corrections) {
        const e = read.get(id);
        if (!e || (!ambiguous && e.playtime_min === minutes)) continue;
        const h = JSON.parse(e.hist || '{}');
        const ready = !ambiguous && !e.excluded && !h.library_adjustment && !h.same_play
          && e.playtime_min === reading && minutes >= e.playtime_min - e.baseline_min && minutes <= 10_000_000;
        if (!ready) {
          res.kept_hours = (res.kept_hours || 0) + 1;
          const titles = res.kept_hour_titles ||= [];
          if (titles.length < 5) titles.push(e.game_title);
          continue;
        }
        (res.file_corrections ||= []).push({
          title: e.game_title, platform: e.platform, account: e.account, before: reading, after: minutes,
          action: { type: 'hours', game: e.game_id, entry: id, expected: reading, minutes,
            expected_game: { title: e.game_title, created_at: e.game_created }, expected_first_seen: e.first_seen_at },
        });
      }
    }
    return res;
  });
}

// one platform spelled two ways ("Nintendo Switch" and "switch", "PS5" and "PlayStation 5"): the same
// copy, as when a file spells it the same way twice. Names Vestigo does not know compare as written.
const canonical = (p) => { const k = playedOn(p).platform; return PLAYED_ON[k] && k !== 'other' ? k : String(p || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); };
const samePlatform = (a, b) => canonical(a) === canonical(b);

// platforms that say nothing about where a game was played; UNNAMED ones not even the device
// ('pc' is not generic: it is the Steam account's family, see platforms.js)
const GENERIC = new Set(['import', 'imported', 'other', 'unknown', '']);
const UNNAMED = new Set(['import', 'imported', 'unknown', '']);

// columns added later go at the end, so whatever reads the export by position keeps working
const CSV_COLS = ['title', 'platform', 'account', 'playtime_minutes', 'playtime_hours', 'last_played', 'status', 'rating', 'favorite', 'excluded', 'sessions', 'notes', 'hidden', 'merge_locked', 'cover_url',
  'first_played', 'date_added', 'history_mode', 'history_start', 'history_end', 'started_on', 'beaten_on', 'completed_on', 'dropped_on',
  // (ENGINE-3: a second copy on one console and a playthrough you typed come back as what they were)
  'copy', 'kind', 'played_on', 'history_coarse', 'tracked_from', 'played_before', 'vestigo_group', 'kept_playing', 'memory_year', 'memory_gift_year', 'memory_release', 'memory_until', 'memory_part', 'play_id', 'separate_play', 'vestigo_source_minutes', 'vestigo_title_id', 'vestigo_account', 'history_rows', 'history_stretches', 'have', 'have_via', 'paid'];
/** A cell a spreadsheet would run as a formula (=, @, a tab, or a sign that does not start a plain
 * number) gets a leading apostrophe, the way spreadsheets themselves mark text; parseCsv takes it
 * off again. (WEB-5: a hostile title can arrive from a platform or an import, not only the user.) */
export const formulaSafe = (s) => (/^[=@\t\r]/.test(s) || (/^[-+]/.test(s) && !/^[-+]?(\d+([.,]\d*)?|[.,]\d+)$/.test(s)) ? `'${s}` : s);
export const csvEsc = (v) => {
  const s = formulaSafe(v == null ? '' : String(v));
  return /[",\n\r\t;']/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const iso = (t) => (Number.isFinite(t) && t && Math.abs(t) <= 8.64e15 ? new Date(t).toISOString() : null);

/**
 * Stream the whole library as JSON or CSV, one entry at a time, so exports of huge
 * histories never have to be built in memory. Yields string chunks.
 */
export function* exportChunks(db, format = 'json') {
  // Only names with multiple games need group numbers. Use local ordinals,
  // not database IDs. Copies on different systems can belong to one game.
  const groups = new Map();
  const groupOf = r => {
    if (!r.siblings) return {};
    if (!groups.has(r.source_game)) groups.set(r.source_game, groups.size + 1);
    return { vestigo_group: groups.get(r.source_game) };
  };
  const rowQuery = `SELECT g.id source_game,
      EXISTS (SELECT 1 FROM games other WHERE other.norm_title = g.norm_title AND other.id != g.id) siblings,
      e.id, e.platform, e.playtime_min, e.last_played_at, e.excluded, e.hist, e.ext_id, e.account_id, e.meta, a.name account_name, a.platform account_platform, a.state account_state,
      g.title, g.status, g.rating, g.notes, g.favorite, g.hidden, g.merge_locked, g.cover_url, g.started_on, g.beaten_on, g.completed_on, g.dropped_on, g.have, g.have_via, g.paid, gm.igdb_id, gm.locked igdb_locked
    FROM entries e JOIN games g ON g.id = e.game_id LEFT JOIN accounts a ON a.id = e.account_id LEFT JOIN game_meta gm ON gm.game_id = g.id
    WHERE NOT (e.account_id IS NULL AND e.ext_id LIKE 'assumed:%')
    ORDER BY (+g.title) COLLATE NOCASE, e.id`;
  // ((+title): sorted whole before the first row goes out, never walked along games_title as it
  // streams - a game renamed during a slow download would move ahead in that index and come twice;
  // with table statistics SQLite would otherwise pick the index)
  const sessions = db.prepare("SELECT started_at, ended_at, window_start, window_end, minutes, source, note, basis, confidence FROM sessions WHERE entry_id = ? AND kind = 'play' ORDER BY sort_time");
  const uncharted = db.prepare("SELECT started_at, ended_at, window_start, window_end, minutes, source, note, basis, confidence FROM sessions WHERE entry_id = ? AND kind = 'baseline' AND source != 'inferred' ORDER BY sort_time");
  const count = db.prepare("SELECT COUNT(*) n FROM sessions WHERE entry_id = ? AND kind = 'play'");
  const sessionOf = (s) => ({
    ...(['exact', 'pinned', 'window'].includes(s.confidence) ? { confidence: s.confidence } : {}),
    started_at: iso(s.started_at || s.window_start || s.window_end), ended_at: iso(s.ended_at), window_end: iso(s.window_end), minutes: s.minutes, source: s.source, note: s.note, ...(BASIS_OUT[s.basis] ? { basis: BASIS_OUT[s.basis] } : {}),
  });
  // achievements / trophies, compact (empty fields left out). For the record: an import reads
  // only those of copies no account reads (a platform reads its own again; ENGINE-9).
  const achievements = db.prepare(`SELECT a.ach_id, a.name, a.description, a.unlocked, a.unlocked_at, a.rarity, a.points, a.grade,
      a.hidden, a.group_id, p.current, p.target
    FROM achievements a LEFT JOIN achievement_progress p ON p.entry_id=a.entry_id AND p.ach_id=a.ach_id AND a.unlocked=0
    WHERE a.entry_id = ? ORDER BY a.sort, a.id`);
  const achievementsOf = (entryId) => achievements.all(entryId).map((a) => Object.fromEntries(Object.entries({
    id: a.ach_id, name: a.name, description: a.description, unlocked: !!a.unlocked, unlocked_at: iso(a.unlocked_at), rarity: a.rarity, points: a.points, grade: a.grade,
    hidden: a.hidden == null ? null : !!a.hidden, group: a.group_id,
    progress: a.current > 0 && a.target > a.current ? { current: a.current, target: a.target } : null,
  }).filter(([, v]) => v != null)));
  // the dates history is dated from, and your choice for it (Don't chart / window / confirmed)
  const historyOf = (r) => {
    const h = JSON.parse(r.hist || '{}');
    const m = h.manual;
    const parts = keptStretches(h);
    const win = m && (m.start || m.end) ? { start: iso(parts[0]?.[0] ?? m.start), end: iso(parts.at(-1)?.[1] ?? m.end) } : {};
    const choice = h.mode === 'undated' ? { mode: 'undated', ...win }
      : win.start || win.end ? { mode: 'auto', ...win, confirmed: !!m.confirmed, ...(m.confirmed && keptChunks(h).length ? { chunks: keptChunks(h).map(([a, b, n, why]) => [iso(a), iso(b), n, why]), undated: m.undated || 0 } : {}), ...(parts.length ? { stretches: parts.map(([a, b, n]) => [iso(a), iso(b), n]) } : {}) }
        : null;
    // (ENGINE-1: when tracking began, and the last-played date known from before it: a restore dates
    // history from the same evidence, never into weeks Vestigo was already watching)
    return {
      ...(r.account_id == null && r.ext_id?.startsWith('import:') && h.separate_play === true ? { separate_play: true } : {}),
      ...(h.library_adjustment ? { vestigo_source_minutes: r.playtime_min - h.library_adjustment } : {}),
      ...(h.file ? { app_file: h.file } : {}),
      // On the next move the platform's evidence belongs to a file copy.
      // It still dates the same play even without the original sign-in.
      ...(h.play_count > 0 ? { play_count: h.play_count } : {}),
      ...(h.recent_min > 0 && !h.dated_seen ? { recent_minutes: h.recent_min, recent_days: h.recent_days || 14 } : {}),
      first_played: (r.account_id == null && r.ext_id?.startsWith('import:') && filePeriod(h)) || iso(h.first_played_at), date_added: iso(h.date_added), history: choice, ...(h.tracking_start ? { tracked_from: iso(h.tracking_start) } : {}), ...(h.last_played_at ? { played_before: iso(h.last_played_at) } : {}) };
  };
  // what you changed on single rows of that history: taken out of the charts, deleted, a note, times of your own
  const rowsOf = (r) => {
    const h = JSON.parse(r.hist || '{}');
    const list = [...(h.left_out || []).map(([a, b]) => ({ from: iso(a), to: iso(b), left_out: true })),
      ...(h.removed_rows || []).map(([a, b, n]) => ({ from: iso(a), to: iso(b), removed: n })),
      ...(h.row_edits || []).map(([a, b, x]) => ({ from: iso(a), to: iso(b), ...(x.note != null ? { note: x.note } : {}), ...(x.started_at && x.ended_at ? { started_at: iso(x.started_at), ended_at: iso(x.ended_at) } : {}) }))];
    return list.length ? { history_rows: list } : {};
  };
  // when you started, beat, completed or dropped it (only those it has)
  const datesOf = (r) => Object.fromEntries(['started_on', 'beaten_on', 'completed_on', 'dropped_on'].filter((k) => r[k]).map((k) => [k, r[k]]));
  // a game kept apart from another of its name (yamtrack.js): said, so that a restore keeps it the same one
  const keptApart = (r) => (r.account_id == null && /^import:(igdb \d+):/.exec(r.ext_id || '')?.[1]) || null;
  // a copy from a TrueAchievements collection: said, so that it is that copy again (its hours can be assumed, the same collection fills it)
  const collectionOf = (r) => { const m = r.account_id == null && /^import:trueachievements( 360)?(?: \(copy \d+\))?:/.exec(r.ext_id || ''); return m ? `TrueAchievements${m[1] || ''}` : null; };
  // which game IGDB knows it as, and whether you picked that yourself
  const matchOf = (r) => (r.igdb_id ? { igdb_id: r.igdb_id, ...(r.igdb_locked ? { igdb_chosen: true } : {}) } : {});
  // how you have it, and from what (only when you said)
  const haveOf = (r) => ({ ...(r.have ? { have: r.have, ...(r.have_via ? { have_via: r.have_via } : {}) } : {}), ...(r.paid != null ? { paid: r.paid / 100 } : {}) });
  // which copy of which account this is (importRows: linkedById)
  const keys = new Map();
  const sourceOf = (r) => {
    if (r.account_id == null) return {};
    if (!keys.has(r.account_id)) keys.set(r.account_id, accountKey({ platform: r.account_platform, state: r.account_state }));
    const key = keys.get(r.account_id);
    return { vestigo_title_id: r.ext_id, ...(key ? { vestigo_account: key } : {}) };
  };
  const manualConsole = r => {
    if (r.account_id != null || r.platform !== 'manual') return {};
    const label = JSON.parse(r.meta || '{}').played_on;
    return label ? { played_on: label } : {};
  };
  // a playthrough you typed: where, and its dates as you set them (an import makes it a playthrough again)
  const playthroughOf = (r) => {
    if (r.account_id != null || !String(r.ext_id || '').startsWith('playthrough:')) return {};
    const h = JSON.parse(r.hist || '{}');
    const m = h.manual || {};
    const meta = JSON.parse(r.meta || '{}');
    const year=meta.memory?.year || (m.year_only && m.start ? new Date(m.start).getFullYear() : null);
    const release=meta.memory?.platform===r.platform && (meta.memory.release_on || meta.memory.release_year);
    return { kind: 'playthrough', ...(meta.play_id ? {play_id:meta.play_id} : {}), ...(year ? {memory_year:year} : {}), ...(meta.memory?.gift_year ? {memory_gift_year:meta.memory.gift_year} : {}), ...(release ? {memory_release:String(release)} : {}), ...(year && meta.memory?.until ? {memory_until:meta.memory.until} : {}), ...(meta.memory?.part ? {memory_part:meta.memory.part} : {}), ...(meta.kept_playing ? {kept_playing:true} : {}), last_played: iso(m.end || m.start), played_on: meta.played_on || r.platform, history: { start: iso(m.start), end: iso(m.end), ...(m.coarse ? { coarse: true } : {}), mode: h.mode === 'undated' ? 'undated' : 'auto', confirmed: !!m.confirmed } };
  };
  if (format === 'csv') {
    yield CSV_COLS.join(',') + '\n';
    let buf = '';
    const seenCsv = new Map();
    for (const r of scanRows(db, rowQuery)) {
      r.account_name ||= keptApart(r) || collectionOf(r);
      const key = `${r.platform}|${(r.account_name || '').toLowerCase()}|${normalizeTitle(r.title)}`;
      const copy = (seenCsv.get(key) || 0) + 1;
      seenCsv.set(key, copy);
      const rec = { ...groupOf(r), ...sourceOf(r), ...manualConsole(r), title: r.title, platform: r.platform, account: r.account_name, playtime_minutes: r.playtime_min, playtime_hours: (r.playtime_min / 60).toFixed(1),
        last_played: iso(r.last_played_at), status: r.status, rating: r.rating, favorite: !!r.favorite, hidden: !!r.hidden, merge_locked: !!r.merge_locked,
        excluded: !!r.excluded, sessions: count.get(r.id).n, cover_url: r.cover_url, notes: r.notes,
        started_on: r.started_on, beaten_on: r.beaten_on, completed_on: r.completed_on, dropped_on: r.dropped_on, ...haveOf(r) };
      const hx = historyOf(r);
      Object.assign(rec, { separate_play: hx.separate_play, vestigo_source_minutes: hx.vestigo_source_minutes, first_played: hx.first_played, date_added: hx.date_added, history_mode: hx.history?.mode, history_start: hx.history?.start, history_end: hx.history?.end, tracked_from: hx.tracked_from, played_before: hx.played_before });
      const changed = rowsOf(r).history_rows;
      if (changed) rec.history_rows = JSON.stringify(changed);
      if (hx.history?.stretches) rec.history_stretches = JSON.stringify(hx.history.stretches);
      if (copy > 1) rec.copy = copy;
      const pt = playthroughOf(r);
      if (pt.kind) Object.assign(rec, { kind: pt.kind, play_id: pt.play_id, kept_playing:pt.kept_playing, memory_year:pt.memory_year, memory_gift_year:pt.memory_gift_year, memory_release:pt.memory_release, memory_until:pt.memory_until, memory_part:pt.memory_part, last_played: pt.last_played, played_on: pt.played_on, history_mode: pt.history.mode, history_start: pt.history.start, history_end: pt.history.end, history_coarse: pt.history.coarse ? true : null });
      buf += CSV_COLS.map((c) => csvEsc(rec[c])).join(',') + '\n';
      if (buf.length > 64_000) { yield buf; buf = ''; }
    }
    if (buf) yield buf;
    return;
  }
  // "playtracker-export" is the data format's id: kept, so older versions and scripts still read the file
  yield `{"format":"playtracker-export","version":1,"app":"${BRAND.name}","exported_at":"${new Date().toISOString()}","settings":${JSON.stringify(countingSettings(db))},"games":[`;
  let first = true;
  let buf = '';
  // entries that share a title, platform and account (two copies kept apart): the second is copy 2, and
  // an import keeps them apart again. Without it a restore folded them into one and lost the smaller total.
  const seen = new Map();
  for (const r of scanRows(db, rowQuery)) {
    r.account_name ||= keptApart(r) || collectionOf(r);
    const key = `${r.platform}|${(r.account_name || '').toLowerCase()}|${normalizeTitle(r.title)}`;
    const revisions = JSON.parse(r.hist || '{}').session_revisions;
    const copy = (seen.get(key) || 0) + 1;
    seen.set(key, copy);
    const rec = {
      ...groupOf(r), ...sourceOf(r), ...manualConsole(r), title: r.title, platform: r.platform, account: r.account_name || null, ...(copy > 1 ? { copy } : {}), playtime_minutes: r.playtime_min, last_played: iso(r.last_played_at),
      status: r.status, rating: r.rating, notes: r.notes, favorite: !!r.favorite, hidden: !!r.hidden, merge_locked: !!r.merge_locked,
      excluded: !!r.excluded, cover_url: r.cover_url, ...matchOf(r), ...datesOf(r), ...haveOf(r), ...historyOf(r), ...rowsOf(r), ...playthroughOf(r),
      sessions: sessions.all(r.id).map((s) => ({ ...sessionOf(s), ...sessionOrigin(revisions,s) })),
    };
    // (dates you said are right, although something speaks against them)
    if (rec.history && JSON.parse(r.hist || '{}').manual?.ack) rec.history = { ...rec.history, acknowledged: true };
    // (a list of its own: read as sessions, older versions would put them in the charts)
    const apart = uncharted.all(r.id).map(s => ({ ...sessionOf(s), ...sessionOrigin(revisions, s) }));
    if (apart.length) rec.uncharted_sessions = apart;
    const ach = achievementsOf(r.id);
    if (ach.length) rec.achievements = ach;
    // days a platform saw it played that no achievement says (Nintendo's play days, a second clock on a trophy)
    const stored = JSON.parse(r.hist || '{}').anchors || [];
    if (stored.length) {
      const said = new Set(ach.map((a) => a.unlocked_at));
      const days = stored.map(iso).filter((t) => t && !said.has(t));
      if (days.length) rec.activity = days;
    }
    buf += (first ? '\n' : ',\n') + JSON.stringify(rec);
    first = false;
    if (buf.length > 64_000) { yield buf; buf = ''; }
  }
  yield `${buf}\n]}\n`;
}
