import { importedStatus } from './status.js';
import { fillDates } from './statusdates.js';
import { tx } from '../db.js';
import { findOrCreateGame } from './library.js';
import { normalizeTitle, importedAccount } from './titles.js';
import { toTime, HttpError } from '../util.js';
import { flushRollups } from './rollup.js';
import { mergeEvidence, reinferMany } from './inference.js';
import { familyOf, markSamePlay as markSame, NO_PLATFORM, beyondRounding } from './platforms.js';
import { readPlaythrough, insertPlaythrough } from './playthroughs.js';
import { playedOn, PLAYED_ON, importPlatform } from './playedon.js';
import { importAchievements } from './achievements.js';

// where an achievement known only from a file came from (an export keeps it); others are 'import'
const ACH_SOURCES = new Set(['gametrack', 'trueachievements', 'import']);

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const STATUSES = new Set(['unset', 'backlog', 'playing', 'paused', 'completed', 'beaten', 'dropped', 'wishlist']);
// hours one game can have in a file: above the first, the row is left out (more than anyone could
// have played: a typo, or minutes in an hours column); above the second, it is taken and named
export const IMPORT_MAX_MIN = 100_000 * 60;
export const IMPORT_WARN_MIN = 20_000 * 60;
const hoursText = (min) => Math.round(min / 60).toLocaleString('en-US');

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

// the most games one import takes (and rows a CSV may have): far beyond any real library, small
// enough that a file can't take the server's (or the phone's) memory
export const MAX_IMPORT_ROWS = 50_000;
const tooMany = (n, what = 'games') => new HttpError(413, `This file has more than ${n.toLocaleString('en-US')} ${what}. Vestigo imports up to ${n.toLocaleString('en-US')} at a time: split the file and import each part.`);

export function parseCsv(text, { commaOnly = false, maxRows = MAX_IMPORT_ROWS, what = 'rows' } = {}) {
  const rows = [];
  let row = []; let cell = ''; let q = false;
  let line = 1; let qLine = 0;
  const src = String(text).replace(/^\uFEFF/, '');
  const sep = commaOnly ? ',' : delimiterOf(src);
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') { q = true; qLine = line; }
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      line++;
      row.push(cell);
      // (blank lines are never kept: a file of millions of them costs nothing)
      if (row.some((x) => x.trim())) rows.push(row);
      if (rows.length > maxRows + 1) throw tooMany(maxRows, what);
      row = []; cell = '';
    } else cell += c;
  }
  // a quote never closed: the rest of the file would be one value (one game titled with every
  // line after it), so the file is refused and the line named
  if (q) throw new HttpError(400, `A quote mark (") on line ${qLine} is never closed, so everything after it would be read as one value. Fix that line and import the file again.`);
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const nonEmpty = rows.filter((r) => r.some((c) => c.trim()));
  if (nonEmpty.length > maxRows + 1) throw tooMany(maxRows, what);
  if (!nonEmpty.length) return [];
  const head = nonEmpty[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
  const out = nonEmpty.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
  out.columns = head; // (the header's names, also when no row follows)
  return out;
}

/**
 * A CSV for the general import: its rows, and what its header lacks. A file whose first line names
 * no title column is refused with that line shown (a file without a header reads its first game as
 * the column names); one with no hours column is imported, and says so.
 */
export function readImportCsv(text) {
  const rows = parseCsv(text);
  const warnings = [];
  const cols = rows.columns || [];
  if (!cols.length) return { rows, warnings };
  if (!cols.some((k) => ['title', 'name', 'game'].includes(k))) {
    const first = String(text).replace(/^﻿/, '').split(/\r?\n/).find((l) => l.trim()) || '';
    throw new HttpError(400, `The file has no title column. Its first line must name the columns, for example: title,platform,playtime_hours. Its first line is: ${first.slice(0, 120)}`);
  }
  if (!cols.some((k) => ['playtime_minutes', 'minutes', 'playtime_min', 'time_played_minutes', 'playtime_hours', 'hours', 'hours_played', 'playtime', 'time_played'].includes(k))) {
    warnings.push('The file has no hours column (playtime_hours or playtime_minutes), so its games come without playtime.');
  }
  return { rows, warnings };
}

// A number as a person or a spreadsheet writes it: "1,234" and "1 234" are thousands, "12,5" and
// "1.234,5" use a decimal comma, "1,234.5" a decimal point. Unreadable text is NaN, never a guess.
export function numberOf(v) {
  if (typeof v === 'number') return v;
  let s = String(v ?? '').trim().replace(/[\s\u00a0\u202f']/g, '');
  if (!s) return NaN;
  const comma = s.lastIndexOf(','); const dot = s.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) {
    // both: the later one is the decimal mark
    s = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (comma >= 0) {
    s = /^[-+]?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (/^[-+]?\d{1,3}(\.\d{3}){2,}$/.test(s)) {
    s = s.replace(/\./g, ''); // "1.234.567"
  }
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : NaN;
}

function minutesOf(row) {
  const pick = (...keys) => keys.map((k) => row[k]).find((v) => v !== undefined && v !== null && v !== '');
  const m = pick('playtime_minutes', 'minutes', 'playtime_min', 'time_played_minutes');
  if (m !== undefined) return Math.max(0, Math.round(numberOf(m) || 0));
  const h = pick('playtime_hours', 'hours', 'hours_played', 'playtime', 'time_played');
  if (h !== undefined) {
    const hm = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(String(h)); // h:mm, or a spreadsheet's [h]:mm:ss
    if (hm) return Number(hm[1]) * 60 + Number(hm[2]) + Math.round(Number(hm[3] || 0) / 60);
    return Math.max(0, Math.round((numberOf(h) || 0) * 60));
  }
  return 0;
}

/**
 * Import games + optional session history. Totals not covered by explicit sessions become a
 * 'baseline' (lifetime only), so a mass import never shows up as one giant burst of play.
 * Rows: { title, platform?, playtime_minutes|playtime_hours, last_played?, status?, rating?, notes?, started_on?, beaten_on?, completed_on?, dropped_on? (YYYY[-MM[-DD]] or a timestamp), sessions?: [{date|started_at, minutes, note}] }
 */
export function importRows(db, rows, { settings, now = Date.now(), ownExport = false, warnings = [] } = {}) {
  if (rows.length > MAX_IMPORT_ROWS) throw tooMany(MAX_IMPORT_ROWS);
  const res = {
    games: 0, entries_created: 0, entries_updated: 0, merged_synced: 0, sessions: 0, sessions_restored: 0,
    baseline_minutes: 0, tracked_minutes: 0, skipped: 0, details_filled: 0,
    // synced games the file adds something to; rows that are already here in full
    synced_updated: 0, unchanged: 0,
  };
  // what the file says that Vestigo did not take as written, in plain sentences (the preview shows
  // them before anything changes): left out only when nothing sensible can be read from it
  const warned = new Set();
  const warn = (text) => {
    if (warned.has(text)) return;
    warned.add(text);
    if ((res.warnings ||= []).length < 50) res.warnings.push(text);
    else res.warnings_more = (res.warnings_more || 0) + 1;
  };
  for (const w of warnings) warn(w);
  const st = {
    // imports assist: they fill what is empty and never overwrite what is already set
    game: db.prepare('SELECT status, rating, notes, favorite FROM games WHERE id = ?'),
    setGame: db.prepare('UPDATE games SET status = ?, rating = ?, notes = ?, favorite = ?, updated_at = ? WHERE id = ?'),
    findEntry: db.prepare('SELECT * FROM entries WHERE account_id IS NULL AND platform = ? AND ext_id = ?'),
    findImported: db.prepare('SELECT * FROM entries WHERE account_id IS NULL AND ext_id = ? ORDER BY id'),
    raiseTotal: db.prepare('UPDATE entries SET playtime_min = playtime_min + ?, baseline_min = baseline_min + ? WHERE id = ?'),
    insEntry: db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, last_played_at, first_seen_at, last_synced_at) VALUES (NULL, ?, ?, ?, ?, 0, ?, ?, ?)'),
    getEntry: db.prepare('SELECT * FROM entries WHERE id = ?'),
    // same key the export writes (start, else the window), so re-imports are recognised
    existing: db.prepare("SELECT COALESCE(started_at, window_start, window_end) started_at, minutes FROM sessions WHERE entry_id = ? AND kind = 'play'"),
    overlaps: db.prepare("SELECT 1 FROM sessions WHERE entry_id = ? AND kind = 'play' AND COALESCE(started_at, window_start) < ? AND COALESCE(ended_at, window_end) > ? LIMIT 1"),
    overlapping: db.prepare("SELECT COALESCE(started_at, window_start) s, COALESCE(ended_at, window_end) e FROM sessions WHERE entry_id = ? AND kind = 'play' AND COALESCE(started_at, window_start) < ? AND COALESCE(ended_at, window_end) > ?"),
    insPlay: db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, note, created_at) VALUES (?, 'import', 'play', ?, ?, ?, ?, ?, ?, ?)"),
    addHistory: db.prepare('UPDATE entries SET baseline_min = baseline_min + ? WHERE id = ?'),
    // (no last-played date stays none: a 0 would read as "played, in 1970" and count an untouched game as played)
    updEntry: db.prepare('UPDATE entries SET playtime_min = ?, last_played_at = NULLIF(MAX(COALESCE(last_played_at, 0), COALESCE(?, 0)), 0) WHERE id = ?'),
    exclude: db.prepare('UPDATE entries SET excluded = 1 WHERE id = ?'),
    setHist: db.prepare('UPDATE entries SET hist = ? WHERE id = ?'),
    hasEntries: db.prepare('SELECT 1 FROM entries WHERE game_id = ? LIMIT 1'),
    hide: db.prepare('UPDATE games SET hidden = 1 WHERE id = ?'),
    lock: db.prepare('UPDATE games SET merge_locked = 1 WHERE id = ?'),
  };
  const toInfer = new Set();
  const lock = new Set(); // games to lock against auto-merging once every row has joined them
  // Existing entries, so a file that overlaps what is already here joins it instead of adding a
  // second copy: by platform + account name + title (our own exports; an imported copy also by
  // the account its ext_id names), and synced entries by platform + title / title alone.
  let index = null; let synced = null; let byHand = null;
  const build = () => {
    index = new Map(); synced = new Map(); byHand = new Map();
    for (const e of db.prepare("SELECT e.id, e.platform, e.title, e.account_id, e.ext_id, e.playtime_min, e.excluded, CASE WHEN e.platform = 'manual' THEN e.hist END hist, lower(a.name) acc FROM entries e LEFT JOIN accounts a ON a.id = e.account_id").iterate()) {
      // (a playthrough you typed is never a file's or an account's copy)
      if (e.account_id == null && e.ext_id?.startsWith('playthrough:')) continue;
      const norm = normalizeTitle(e.title);
      if (e.account_id == null && e.platform === 'manual') {
        if (!byHand.has(norm)) byHand.set(norm, []);
        byHand.get(norm).push(e);
        // a row joined before keeps joining, whatever was logged or excluded since
        for (const k of JSON.parse(e.hist || '{}').joined || []) if (!byHand.has(`joined|${k}`)) byHand.set(`joined|${k}`, [e]);
      }
      const keys = [`${e.platform}|${e.acc || ''}|${norm}`];
      if (e.account_id == null && e.ext_id?.startsWith('import:')) keys.push(`${e.platform}|${importedAccount(e.ext_id, e.title)}|${norm}`);
      for (const k of keys) if (!index.has(k)) index.set(k, e);
      if (e.account_id != null) for (const sk of [`${familyOf(e.platform)}|${norm}`, `*|${norm}`]) {
        if (!synced.has(sk)) synced.set(sk, []);
        synced.get(sk).push(e);
      }
    }
  };
  const indexed = () => { if (!index) build(); return index; };
  const usedHere = new Set(); // entries this file already filled: another row is another copy, never the same one
  const wholeGame = new Set(); // titles whose platform-less row stands for every synced copy together
  const syncedFor = (platform, acc, norm, minutes) => {
    if (!synced) build();
    // by platform family: a file's Switch games are the Nintendo account's, its PS4 and PS5 games
    // the PlayStation account's, its Xbox 360 games the Xbox account's
    const same = synced.get(`${familyOf(platform)}|${norm}`) || [];
    // a row that names an account none of yours is (Bob's PS5, beside your PSN account) is a copy
    // of its own: Bob's account takes it when it is linked
    if (same.length) return acc ? (same.find((e) => e.acc === acc) || (same.some((e) => e.acc) ? null : same[0])) : same[0];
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
    if (spans.some(([start, end]) => sameAsLogged(m[0].id, start, end))) return m[0];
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
  // the same session as one already here: they overlap by at least half of the shorter one
  const sameAsLogged = (entryId, start, end) => st.overlapping.all(entryId, end, start)
    .some((o) => Math.min(end, o.e) - Math.max(start, o.s) >= Math.min(end - start, o.e - o.s) / 2);

  /** Status / rating / notes / favourite: only where the library has nothing yet. True if any was filled. */
  const fillGame = (gameId, row) => {
    const g = st.game.get(gameId);
    if (!g) return false;
    const said = str(row.status).toLowerCase();
    // (an imported "Playing" counts only with recent play; your own export is restored as it was)
    const status = ownExport ? said : importedStatus(db, gameId, said, { now, lastPlayed: toTime(row.last_played || row.last_played_at, { span: 'end' }) });
    const said_ = numberOf(row.rating);
    const rating = row.rating != null && row.rating !== '' && Number.isFinite(said_) && said_ > 0 && said_ <= 10 ? said_ : null;
    if (row.rating != null && row.rating !== '' && !(Number.isFinite(said_) && said_ >= 0 && said_ <= 10)) {
      warn(`${str(row.title || row.name || row.game).trim()}: the rating "${str(row.rating)}" is not a number from 0 to 10, so it was left out.`);
    }
    if (said && said !== 'unset' && !STATUSES.has(said)) {
      warn(`${str(row.title || row.name || row.game).trim()}: the status "${str(row.status)}" is not one Vestigo knows (backlog, playing, paused, beaten, completed, dropped or wishlist), so it was left out.`);
    }
    const notes = str(row.notes).trim();
    const next = {
      status: g.status === 'unset' && status && STATUSES.has(status) && status !== 'unset' ? status : g.status,
      rating: g.rating == null && rating != null ? rating : g.rating,
      // notes are added to yours (once), never replace them
      notes: !notes ? g.notes : !g.notes ? notes : String(g.notes).includes(notes) ? g.notes : `${g.notes}\n\n${notes}`,
      favorite: Math.max(g.favorite || 0, flag(row.favorite) ? 1 : 0),
    };
    // when you started, beat, completed or dropped it: only dates the game has none of
    // (started / beaten / completed / dropped are read too: a spreadsheet's own column names)
    const dated = fillDates(db, gameId, {
      started_on: row.started_on ?? row.started, beaten_on: row.beaten_on ?? row.beaten, completed_on: row.completed_on ?? row.completed, dropped_on: row.dropped_on ?? row.dropped,
    }, { now });
    if (next.status !== g.status || next.rating !== g.rating || next.notes !== g.notes || next.favorite !== (g.favorite || 0)) {
      st.setGame.run(next.status, next.rating, next.notes, next.favorite, now, gameId);
      res.details_filled++;
      return true;
    }
    return dated > 0;
  };

  /** Dates from the file, as evidence: fill gaps, keep the earliest first-played. */
  const fillEvidence = (entryId, ev) => {
    const h = JSON.parse(st.getEntry.get(entryId)?.hist || '{}');
    const patch = {};
    if (ev.first_played_at && (!h.first_played_at || ev.first_played_at < h.first_played_at)) patch.first_played_at = ev.first_played_at;
    if (ev.date_added && !h.date_added) patch.date_added = ev.date_added;
    if (ev.last_played_at && !h.last_played_at) patch.last_played_at = ev.last_played_at;
    if (ev.play_count && !(h.play_count >= ev.play_count)) patch.play_count = ev.play_count;
    if (ev.tracking_start) patch.tracking_start = ev.tracking_start; // mergeEvidence keeps an existing one
    if (Object.keys(patch).length) mergeEvidence(db, entryId, patch);
    return Object.keys(patch).length > 0;
  };

  // dates as evidence lie after 1970 and never in the future: a date-only "today" is noon, which can
  // still be ahead
  const past = (v, span = 'start') => { const t = toTime(v, { span }); return t > 0 && t <= now + DAY ? Math.min(t, now) : undefined; };
  const evidenceOf = (row) => ({
    first_played_at: past(row.first_played || row.first_played_at || row.started),
    date_added: past(row.date_added || row.added || row.purchased || row.acquired || row.date_acquired),
    play_count: Math.round(numberOf(row.play_count || row.launches || row.sessions_count)) || undefined,
  });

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
    if (start || end) h.manual = { start, end, ...(exact ? { confirmed: true, chunks, undated: Math.max(0, Math.round(Number(x.undated) || 0)) } : {}) };
    st.setHist.run(JSON.stringify(h), entryId);
    toInfer.add(entryId);
    res.history_choices = (res.history_choices || 0) + 1;
    return true;
  };

  const fileHand = new Set();
  for (const row of rows) {
    if (row && typeof row === 'object' && String(row.platform || row.source || '').toLowerCase() === 'manual') fileHand.add(normalizeTitle(str(row.title || row.name || row.game).trim()));
  }

  return tx(db, () => {
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) { res.skipped++; continue; }
      const title = str(row.title || row.name || row.game).trim();
      if (!title) { res.skipped++; continue; }
      // (one console however the file spells it: "Xbox 360", "X360" and "xbox360" are x360, as a playthrough's)
      const platform = importPlatform(row.platform || row.source || 'import') || 'import';
      const norm = normalizeTitle(title);
      // (an export numbers the second and later entries that share a title, platform and account - two
      // copies the library kept apart - so they arrive as the entries they were, not folded into one)
      const copy = Number.isInteger(Number(row.copy)) && Number(row.copy) >= 2 && Number(row.copy) <= 99 ? Number(row.copy) : 0;
      const acc = `${str(row.account).trim().toLowerCase()}${copy ? ` (copy ${copy})` : ''}`.trim();
      const reported = minutesOf(row);
      // never in the future (a date-only "today" is noon; a later date is no evidence), never before 1970
      const lp = toTime(row.last_played || row.last_played_at, { span: 'end' });
      const lastPlayed = lp > 0 && lp <= now + DAY ? Math.min(lp, now) : null;
      if (lp != null && lastPlayed == null) warn(`${title}: the last played date "${str(row.last_played || row.last_played_at)}" ${lp > 0 ? 'is in the future' : 'is before 1970'}, so it was left out.`);
      const sessions = Array.isArray(row.sessions) ? row.sessions.filter((x) => x && typeof x === 'object') : [];
      // hours no one could have played (999,999 h: a typo, or minutes in the hours column): the row
      // is left out and named, never 114 years added to your lifetime
      const most = Math.max(reported, sessions.reduce((a, x) => a + Math.max(0, Math.round(Number(x.minutes)) || 0), 0));
      if (most > IMPORT_MAX_MIN) {
        warn(`${title}: ${hoursText(most)} hours is more than anyone could have played, so this game was left out. Fix the hours in the file and import it again.`);
        res.skipped++;
        continue;
      }
      if (most > IMPORT_WARN_MIN) warn(`${title}: ${hoursText(most)} hours for one game. Check that this is right.`);
      // "1,234" in an hours column: a thousands comma (as read) or a decimal comma? Said, not guessed silently
      const hoursSaid = ['playtime_hours', 'hours', 'hours_played', 'playtime', 'time_played'].map((k) => row[k]).find((v) => v != null && v !== '');
      const minutesSaid = ['playtime_minutes', 'minutes', 'playtime_min', 'time_played_minutes'].some((k) => row[k] != null && row[k] !== '');
      if (!minutesSaid && typeof hoursSaid === 'string' && /^\d{1,3},\d{3}$/.test(hoursSaid.trim())) {
        warn(`${title}: "${hoursSaid.trim()}" was read as ${hoursText(reported)} hours. If it means ${hoursSaid.trim().replace(',', '.')} hours, fix the file before you import it.`);
      }
      res.games++;

      // a playthrough you typed (Vestigo's own export): a copy of its own again, once
      if (row.kind === 'playthrough') {
        let p;
        // (a CSV export writes the playthrough's dates as history_start / history_end / history_coarse)
        const said = { platform: row.played_on || row.platform, first_played_at: row.history?.start ?? (row.history_start || undefined), last_played_at: row.history?.end ?? (row.history_end || undefined),
          coarse: row.history?.coarse === true || flag(row.history_coarse), minutes: Math.round(reported || 0) };
        try {
          p = readPlaythrough(db, null, said, { now });
        } catch {
          // dates a playthrough cannot have (set in the future, or backwards, after it was added):
          // its hours still came back from the export, undated - a restore never loses play
          try { p = readPlaythrough(db, null, { ...said, first_played_at: null, last_played_at: null, coarse: false }, { now }); } catch { res.skipped++; res.games--; continue; }
        }
        const gid = findOrCreateGame(db, { title, coverUrl: str(row.cover_url) || null }, { autoMerge: settings?.auto_merge_titles !== false, now });
        const had = db.prepare("SELECT id FROM entries WHERE game_id = ? AND account_id IS NULL AND ext_id LIKE 'playthrough:%' AND platform = ? AND playtime_min = ? AND COALESCE(first_played_at, 0) = ?")
          .get(gid, p.platform, p.minutes, p.start || 0);
        if (!had) {
          const id = insertPlaythrough(db, gid, p, { now, settings });
          if (flag(row.excluded)) { st.exclude.run(id); res.excluded = (res.excluded || 0) + 1; }
          res.entries_created++; res.playthroughs = (res.playthroughs || 0) + 1;
          if (p.minutes) res.baseline_minutes += p.minutes;
        } else res.unchanged++;
        if (fillGame(gid, row)) res.details_filled++;
        continue;
      }

      // 1) one of your synced accounts already tracks this game: the platform's total stands; the
      //    file only adds evidence (dates, details) and exact past sessions in place of estimates
      const extId = acc ? `import:${acc}:${norm}` : `import:${norm}`;
      // (the copy an earlier file made of this title on this platform family: "Xbox One" then
      // "xbox", "PS5" then "PlayStation 5" are the same copy, never a second one)
      let entry = st.findEntry.get(platform, extId) ?? (GENERIC.has(platform) || NO_PLATFORM.has(platform) ? null
        : st.findImported.all(extId).find((e) => familyOf(e.platform) === familyOf(platform) && (!usedHere.has(e.id) || samePlatform(e.platform, platform) || (!ownExport && !e.excluded && !flag(row.excluded)))) ?? null);
      // (Vestigo's own export lists each copy once: a Steam row and a PC row there are two copies the
      // library counted apart - "Same play?" answered separate, games merged - and stay two, or a
      // restore loses the smaller one; found by the random-operations test, seed 34)
      // a second row of this title on another platform of the family ("PC" and "Steam", "PS4" and
      // "PS5"): the same play, counted once - the most either row says - until you answer "Same
      // play?" (separate: a copy of its own). A copy you set not to count is left apart above.
      if (entry && usedHere.has(entry.id) && !samePlatform(entry.platform, platform) && reported > 0) {
        markSame(db, entry.id, { importedMin: reported, platformMin: entry.playtime_min, from: platform, at: now });
      }
      const same = entry ? null : indexed().get(`${platform}|${acc}|${norm}`);
      const syncedEntry = !entry && !(same && same.account_id == null) ? (same?.account_id != null ? same : syncedFor(platform, acc, norm, reported)) : null;
      if (syncedEntry) {
        let se = st.getEntry.get(syncedEntry.id);
        // the same play, counted once: the most either says (until you answer "Same play?"). The
        // platform's total stands; hours the file has beyond it are history from before tracking
        const surplus = wholeGame.has(norm) || !beyondRounding(Math.round(reported || 0), se.playtime_min) ? 0 : Math.round(reported) - se.playtime_min;
        if (reported > 0 && !wholeGame.has(norm)) markSame(db, se.id, { importedMin: reported, platformMin: se.playtime_min, from: platform, at: now });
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
        const have = new Set(st.existing.all(se.id).map((x) => `${x.started_at}:${x.minutes}`));
        for (const s of sessions) {
          const minutes = Math.round(Number(s.minutes) || 0);
          const start = toTime(s.started_at || s.date || s.start);
          if (minutes <= 0 || !start || minutes > room) continue;
          const end = endOf(s, start, minutes);
          if (end > trackedFrom || have.has(`${start}:${minutes}`) || st.overlaps.get(se.id, end, start)) continue;
          st.insPlay.run(se.id, minutes, start, end, start, end, str(s.note) || null, now);
          have.add(`${start}:${minutes}`);
          room -= minutes; restored += minutes; res.sessions_restored++;
        }
        if (restored) { st.addHistory.run(-restored, se.id); res.tracked_minutes += restored; }
        if (restored || filled) toInfer.add(se.id);
        const chose = fillChoice(se.id, row);
        res.merged_synced++;
        if (restored || filled || details || chose) res.synced_updated++; else res.unchanged++;
        continue;
      }

      // 2) a manual / imported entry for this game is already here: join it
      let hand = null;
      if (!entry && !same) {
        const spans = sessions.map((s) => { const m = Math.round(Number(s?.minutes)) || 0; const t = toTime(s?.started_at || s?.date || s?.start); return m > 0 && t ? [t, endOf(s, t, m), m] : null; }).filter(Boolean);
        hand = handLoggedFor(platform, acc, norm, reported || spans.reduce((a, x) => a + x[2], 0), lastPlayed, fileHand.has(norm), spans);
      }
      if (hand) { entry = st.getEntry.get(hand.id); rememberJoin(hand.id, norm); }
      let gameId = entry?.game_id ?? same?.game_id ?? (same ? st.getEntry.get(same.id).game_id : null);
      if (gameId == null) {
        gameId = findOrCreateGame(db, { title, coverUrl: str(row.cover_url) || null }, { autoMerge: settings?.auto_merge_titles !== false, now });
        if (!st.hasEntries.get(gameId)) {
          // a game new to the library keeps the choices your export recorded
          if (flag(row.hidden)) st.hide.run(gameId);
          if (flag(row.merge_locked)) lock.add(gameId);
        }
      }
      if (!entry && same) entry = st.getEntry.get(same.id);
      const details = fillGame(gameId, row);
      const existed = !!entry;
      if (entry) usedHere.add(entry.id);
      if (!entry) {
        const r = st.insEntry.run(gameId, platform, extId, title, lastPlayed, now, now);
        entry = st.getEntry.get(r.lastInsertRowid);
        usedHere.add(entry.id);
        index.set(`${platform}|${acc}|${norm}`, { id: entry.id, game_id: gameId, account_id: null });
        res.entries_created++;
        // your exclusions only apply to entries the file creates; existing ones keep yours
        if (flag(row.excluded)) { st.exclude.run(entry.id); res.excluded = (res.excluded || 0) + 1; }
      }

      let sessionMinutes = 0;
      let earliestSession = Infinity;
      // re-imports are idempotent: skip sessions already present (same start + length). Counted, not
      // just seen: a sync can record two sessions alike (two sittings in one window), and an export of
      // them restores both (WEB-21: 14 such sessions were folded into one each, their minutes moved
      // to history)
      const have = new Map();
      if (sessions.length && existed) for (const x of st.existing.all(entry.id)) { const k = `${x.started_at}:${x.minutes}`; have.set(k, (have.get(k) || 0) + 1); }
      for (const s of sessions) {
        const minutes = Math.round(Number(s.minutes) || 0);
        const start = toTime(s.started_at || s.date || s.start);
        if (minutes <= 0 || !start) continue;
        // known only within a window (Vestigo's export: window_start, or no end and a window beyond
        // its minutes): restored as that window, never pinned to the window's first minutes
        const we = toTime(s.window_end);
        const windowed = !toTime(s.ended_at) && we >= start && (s.window_start != null || (s.source === 'sync' && we > start + minutes * MIN));
        const end = windowed ? we : endOf(s, start, minutes);
        // tracked play never lies in the future: its minutes stay in the file's total, as history
        if (end > now + 5 * MIN) { res.skipped_sessions = (res.skipped_sessions || 0) + 1; continue; }
        const k = `${start}:${minutes}`;
        // joined to hand-logged play: a session mostly covering one you logged is that one
        if (have.get(k) > 0) { have.set(k, have.get(k) - 1); continue; }
        if (hand && sameAsLogged(entry.id, start, end)) continue;
        if (windowed) st.insPlay.run(entry.id, minutes, start, end, null, null, str(s.note) || null, now);
        else st.insPlay.run(entry.id, minutes, start, end, start, end, str(s.note) || null, now);
        sessionMinutes += minutes;
        earliestSession = Math.min(earliestSession, start);
        res.sessions++;
        res.tracked_minutes += minutes;
      }
      // Totals never go down: the larger of the file's total and what is already here. Sessions
      // the file's own total covers (an updated file listing one more session) take their
      // minutes from the history; without such a total they add to what is here.
      // what dated the history where the file came from (Vestigo's own export): taken for a copy this
      // file makes, so its history is dated as it was there (ENGINE-1)
      const ev = !existed && row.evidence && typeof row.evidence === 'object' && !Array.isArray(row.evidence) ? row.evidence : null;
      if (ev) {
        const n = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : undefined);
        mergeEvidence(db, entry.id, {
          tracking_start: past(ev.tracking_start), last_played_at: past(ev.last_played), play_count: n(ev.play_count),
          recent_min: n(ev.recent_min), recent_days: ev.recent_min ? n(ev.recent_days) : undefined, release_at: toTime(ev.release_at) > 0 ? toTime(ev.release_at) : undefined,
          account_created_at: past(ev.account_created_at),
          anchors: Array.isArray(ev.anchors) ? ev.anchors.map((t) => past(t)).filter(Boolean) : undefined,
        });
      }
      const tracked = entry.playtime_min - entry.baseline_min + sessionMinutes;
      const newTotal = reported >= tracked ? Math.max(reported, entry.playtime_min) : entry.playtime_min + sessionMinutes;
      const baseline = newTotal - tracked - entry.baseline_min; // change of the history
      let changed = sessionMinutes > 0 || details || newTotal !== entry.playtime_min || (lastPlayed != null && lastPlayed > (entry.last_played_at || 0));
      if (baseline > 0) {
        // Totals not covered by explicit sessions are history: date them from whatever the
        // file tells us (first played / date added / last played / play count).
        st.addHistory.run(baseline, entry.id);
        // (with the export's own evidence, nothing is derived: a last played taken from the tracked
        // sessions would date history that was undated there)
        fillEvidence(entry.id, ev ? evidenceOf(row) : {
          ...evidenceOf(row),
          tracking_start: Number.isFinite(earliestSession) ? earliestSession : now,
          last_played_at: lastPlayed ? Math.min(lastPlayed, Number.isFinite(earliestSession) ? earliestSession : lastPlayed) : undefined,
        });
        toInfer.add(entry.id);
        res.baseline_minutes += baseline;
      } else {
        if (baseline < 0) { st.addHistory.run(baseline, entry.id); toInfer.add(entry.id); }
        if (existed && fillEvidence(entry.id, evidenceOf(row))) { changed = true; if (entry.baseline_min > 0) toInfer.add(entry.id); }
      }
      st.updEntry.run(newTotal, lastPlayed, entry.id);
      // achievements your export listed, for a copy no account here tracks (a TrueAchievements or
      // GameTrack list, or a copy whose account is not linked here): kept as known from a file, until
      // the platform reports them. Matched by id, so the same file again adds nothing (ENGINE-9)
      if (Array.isArray(row.achievements) && row.achievements.length && !entry.account_id) {
        const bySource = new Map();
        for (const a of row.achievements) {
          if (!a || typeof a !== 'object' || Array.isArray(a)) continue;
          const src = ACH_SOURCES.has(a.source) ? a.source : 'import';
          bySource.set(src, [...(bySource.get(src) || []), a]);
        }
        let added = 0;
        for (const [source, items] of bySource) added += importAchievements(db, entry.id, items, { now, source }).added;
        // (unlock times date history: the entry's history is dated again with them)
        if (added) { res.achievements_imported = (res.achievements_imported || 0) + added; changed = true; if (entry.baseline_min > 0 || baseline > 0) toInfer.add(entry.id); }
      }
      if (fillChoice(entry.id, row)) changed = true;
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
  // two copies on one console (a second copy, a playthrough you typed) come back as two (ENGINE-3)
  'copy', 'kind', 'played_on', 'history_coarse'];
const csvEsc = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r\t;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const iso = (t) => (Number.isFinite(t) && t && Math.abs(t) <= 8.64e15 ? new Date(t).toISOString() : null);

/**
 * Stream the whole library as JSON or CSV, one entry at a time, so exports of huge
 * histories never have to be built in memory. Yields string chunks.
 */
export function* exportChunks(db, format = 'json') {
  const rows = db.prepare(`SELECT e.id, e.platform, e.playtime_min, e.last_played_at, e.excluded, e.hist, e.ext_id, e.account_id, e.meta, e.first_seen_at, a.name account_name, a.state account_state,
      g.title, g.status, g.rating, g.notes, g.favorite, g.hidden, g.merge_locked, g.cover_url, g.started_on, g.beaten_on, g.completed_on, g.dropped_on
    FROM entries e JOIN games g ON g.id = e.game_id LEFT JOIN accounts a ON a.id = e.account_id
    WHERE NOT (e.account_id IS NULL AND e.ext_id LIKE 'assumed:%')
    ORDER BY (+g.title) COLLATE NOCASE, e.id`);
  // ((+title): sorted whole before the first row goes out, never walked along games_title as it
  // streams - a game renamed during a slow download would move ahead in that index and come twice;
  // with table statistics SQLite would otherwise pick the index)
  const sessions = db.prepare("SELECT started_at, ended_at, window_start, window_end, minutes, source, note FROM sessions WHERE entry_id = ? AND kind = 'play' ORDER BY sort_time");
  const count = db.prepare("SELECT COUNT(*) n FROM sessions WHERE entry_id = ? AND kind = 'play'");
  // achievements / trophies, compact (empty fields left out).
  // An import restores them on copies no account tracks there (source: where a row known only from a
  // file came from); a linked account lists its own again.
  const achievements = db.prepare('SELECT ach_id, name, unlocked, unlocked_at, rarity, points, grade, source FROM achievements WHERE entry_id = ? ORDER BY sort, id');
  const achievementsOf = (entryId) => achievements.all(entryId).map((a) => Object.fromEntries(Object.entries({
    id: a.ach_id, name: a.name, unlocked: !!a.unlocked, unlocked_at: iso(a.unlocked_at), rarity: a.rarity, points: a.points, grade: a.grade, source: a.source,
  }).filter(([, v]) => v != null)));
  // the dates history is dated from, and your choice for it (Don't chart / window / confirmed)
  const historyOf = (r) => {
    const h = JSON.parse(r.hist || '{}');
    const m = h.manual;
    const win = m && (m.start || m.end) ? { start: iso(m.start), end: iso(m.end) } : {};
    const choice = h.mode === 'undated' ? { mode: 'undated', ...win }
      : win.start || win.end ? { mode: 'auto', ...win, confirmed: !!m.confirmed, ...(m.confirmed && m.chunks?.length ? { chunks: m.chunks.map(([a, b, n, why]) => [iso(a), iso(b), n, why]), undated: m.undated || 0 } : {}) }
        : null;
    return { first_played: iso(h.first_played_at), date_added: iso(h.date_added), history: choice };
  };
  // What dated the history (ENGINE-1): when tracking began, the platform's last played before it,
  // launches, unlock times, release. Not a choice of yours: an import dates the history from it again,
  // as here, instead of from the first session in the file (which re-dated weeks Vestigo was tracking).
  const evidenceOfEntry = (r) => {
    if (playthroughOf(r).kind) return {};
    const h = JSON.parse(r.hist || '{}');
    let st = {};
    try { st = JSON.parse(r.account_state || '{}') || {}; } catch { /* none */ }
    const ev = {
      tracking_start: iso(h.tracking_start || r.first_seen_at), last_played: iso(h.last_played_at), play_count: h.play_count,
      recent_min: h.recent_min, recent_days: h.recent_min ? h.recent_days : undefined, release_at: iso(h.release_at),
      account_created_at: iso(st.account_created_at ?? h.account_created_at),
      anchors: Array.isArray(h.anchors) && h.anchors.length ? h.anchors : undefined,
    };
    const out = Object.fromEntries(Object.entries(ev).filter(([, v]) => v != null));
    return Object.keys(out).length ? { evidence: out } : {};
  };
  // when you started, beat, completed or dropped it (only those it has)
  const datesOf = (r) => Object.fromEntries(['started_on', 'beaten_on', 'completed_on', 'dropped_on'].filter((k) => r[k]).map((k) => [k, r[k]]));
  // a playthrough you typed: where, and its dates as you set them (an import makes it a playthrough again)
  const playthroughOf = (r) => {
    if (r.account_id != null || !String(r.ext_id || '').startsWith('playthrough:')) return {};
    const m = JSON.parse(r.hist || '{}').manual || {};
    return { kind: 'playthrough', played_on: JSON.parse(r.meta || '{}').played_on || r.platform, history: { start: iso(m.start), end: iso(m.end), ...(m.coarse ? { coarse: true } : {}), mode: 'auto', confirmed: !!m.confirmed } };
  };
  // entries that share a title, platform and account (two copies kept apart): the second is copy 2, and
  // an import keeps them apart again. Without it a restore folded them into one and lost the smaller total.
  // (a playthrough you typed is a copy of its own by its kind: never numbered)
  const seen = new Map();
  const copyOf = (r) => {
    if (playthroughOf(r).kind) return 0;
    const key = `${r.platform}|${(r.account_name || '').toLowerCase()}|${normalizeTitle(r.title)}`;
    const copy = (seen.get(key) || 0) + 1;
    seen.set(key, copy);
    return copy;
  };
  if (format === 'csv') {
    yield CSV_COLS.join(',') + '\n';
    let buf = '';
    for (const r of rows.iterate()) {
      const rec = { title: r.title, platform: r.platform, account: r.account_name, playtime_minutes: r.playtime_min, playtime_hours: (r.playtime_min / 60).toFixed(1),
        last_played: iso(r.last_played_at), status: r.status, rating: r.rating, favorite: !!r.favorite, hidden: !!r.hidden, merge_locked: !!r.merge_locked,
        excluded: !!r.excluded, sessions: count.get(r.id).n, cover_url: r.cover_url, notes: r.notes,
        started_on: r.started_on, beaten_on: r.beaten_on, completed_on: r.completed_on, dropped_on: r.dropped_on };
      const hx = historyOf(r);
      Object.assign(rec, { first_played: hx.first_played, date_added: hx.date_added, history_mode: hx.history?.mode, history_start: hx.history?.start, history_end: hx.history?.end });
      const copy = copyOf(r);
      const pt = playthroughOf(r);
      Object.assign(rec, { copy: copy > 1 ? copy : '', kind: pt.kind || '', played_on: pt.played_on || '',
        history_start: pt.history?.start ?? rec.history_start, history_end: pt.history?.end ?? rec.history_end, history_coarse: pt.history?.coarse ? true : '' });
      buf += CSV_COLS.map((c) => csvEsc(rec[c])).join(',') + '\n';
      if (buf.length > 64_000) { yield buf; buf = ''; }
    }
    if (buf) yield buf;
    return;
  }
  // "playtracker-export" is the data format's id: kept, so older versions and scripts still read the file
  yield `{"format":"playtracker-export","version":1,"app":"Vestigo","exported_at":"${new Date().toISOString()}","games":[`;
  let first = true;
  let buf = '';
  for (const r of rows.iterate()) {
    const copy = copyOf(r);
    const rec = {
      title: r.title, platform: r.platform, account: r.account_name || null, ...(copy > 1 ? { copy } : {}), playtime_minutes: r.playtime_min, last_played: iso(r.last_played_at),
      status: r.status, rating: r.rating, notes: r.notes, favorite: !!r.favorite, hidden: !!r.hidden, merge_locked: !!r.merge_locked,
      excluded: !!r.excluded, cover_url: r.cover_url, ...datesOf(r), ...historyOf(r), ...playthroughOf(r), ...evidenceOfEntry(r),
      // (a session known only within a window - a sync's "played sometime between" - says so with
      // window_start; started_at stays its start, as older versions read it)
      sessions: sessions.all(r.id).map((s) => ({
        started_at: iso(s.started_at || s.window_start || s.window_end), ended_at: iso(s.ended_at), window_end: iso(s.window_end),
        ...(s.started_at == null && s.window_start != null ? { window_start: iso(s.window_start) } : {}),
        minutes: s.minutes, source: s.source, note: s.note,
      })),
    };
    const ach = achievementsOf(r.id);
    if (ach.length) rec.achievements = ach;
    buf += (first ? '\n' : ',\n') + JSON.stringify(rec);
    first = false;
    if (buf.length > 64_000) { yield buf; buf = ''; }
  }
  yield `${buf}\n]}\n`;
}
