// @ts-check

// Some node:sqlite versions can finalize a temporary StatementSync while its
// iterator is still active. Keep it alive only as long as the iterator, without
// materializing an entire library or keeping abandoned readers alive.
const scanStatements = new WeakMap();
export function scanRows(db, sql, ...args) {
  return statementRows(db.prepare(sql), ...args);
}
export function statementRows(statement, ...args) {
  const rows = statement.iterate(...args);
  scanStatements.set(rows, statement);
  return rows;
}

// A statement run for every game of an import, or every copy dated again, is compiled once for each
// library rather than once a game: compiling took a quarter of a big import.
const statements = new WeakMap();
/** db.prepare(sql), compiled once per open library. For fixed SQL run many times over, never for one built from values. */
export function prepared(db, sql) {
  let known = statements.get(db);
  if (!known) statements.set(db, known = new Map());
  let st = known.get(sql);
  if (!st) known.set(sql, st = db.prepare(sql));
  return st;
}

let grouping = null;
/** A number as English writes it ("12,500"), as toLocaleString('en-US') does: that sets the locale up again each time, and the milestones say thousands of numbers. */
export function grouped(x) {
  if (Number.isInteger(x) && x >= 0 && x < 1000) return String(x);
  return (grouping ??= new Intl.NumberFormat('en-US')).format(x);
}

/** An answer that is JSON text already, written by SQLite: sent as it is, not read into objects to be written out again (server.js sendJson). */
export class JsonText {
  constructor(text) { this.text = text; }
  toJSON() { return JSON.parse(this.text); }
}

export function fmtMinutes(min) {
  const m = Math.round(Number(min) || 0);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

// Route and form identifiers must name a whole record. parseInt truncates
// fractions and trailing text. Number also accepts booleans and arrays.
function validId(value) {
  const id = typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// Keep the existing not-found response for malformed resource URLs.
export function routeId(value) {
  const id = validId(value);
  if (!id) throw new HttpError(404, 'Record not found.');
  return id;
}

export function recordId(value) {
  const id = validId(value);
  if (!id) throw new HttpError(400, 'Invalid record ID. Refresh the list and select again.');
  return id;
}

// For user-entered durations, accept the entire field or refuse the write.
// A missing/blank value is distinct from an explicit zero that clears history.
// Each caller applies its own upper limit before storing the result.
export function wholeMinutes(value, field = 'minutes') {
  const n = typeof value === 'string' && /^\d+(?:\.0+)?$/.test(value.trim()) ? Number(value) : value;
  if (!Number.isInteger(n) || n < 0) throw new HttpError(400, `${field} must be a whole number of minutes, 0 or more`);
  return n;
}

export const toInt = (v, def = null) => {
  if (v === undefined || v === null || v === '') return def;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : def;
};

const MAX_TIME = 8.64e15; // the largest time a Date can hold
/** A number of seconds or ms before this is a count, not a time (and no platform has stamps from then). */
export const EARLIEST = Date.UTC(1971, 0, 1);
/**
 * A written date before this is none: programs write 0001-01-01, 1601, 1899-12-30 or 1970-01-01 (in
 * any time zone) for "never". Taken at their word, one session ran from the year 1 to today, a row
 * for each of its 740,000 days.
 */
export const FIRST_DATE = Date.UTC(1970, 0, 3);

/**
 * A year ("2009") or a month ("2009-03") said instead of a date: the time it stands for. `span`
 * picks where in it: 'start', 'end' (never past now) or 'mid' (the default).
 */
function spanTime(y, m, span) {
  const from = new Date(y, m ? m - 1 : 0, 1, 12);
  // (on the morning of its first day it is a few hours old: it began at midnight)
  if (from.getTime() > Date.now()) { const first = new Date(y, m ? m - 1 : 0, 1); if (first.getTime() <= Date.now()) from.setTime(first.getTime()); }
  const to = m ? new Date(y, m, 0, 20) : new Date(y, 11, 31, 20);
  const t = span === 'start' ? from.getTime() : span === 'end' ? to.getTime() : (m ? new Date(y, m - 1, 15, 12) : new Date(y, 6, 1, 12)).getTime();
  // (this year, or this month: it ends now at the latest)
  return from.getTime() <= Date.now() ? Math.min(t, Math.max(from.getTime(), Date.now())) : t;
}

/**
 * Accepts epoch ms/seconds, ISO strings, YYYY-MM-DD, a year (YYYY) or a month (YYYY-MM) and returns
 * epoch ms (or null). Text that only looks like a number ("1.5", " 60 ") or names a day that does not
 * exist (2025-02-30) is no time: the browser's lenient parser would make it 2001, 1960 or March 2.
 * Neither is a number before EARLIEST or a date before FIRST_DATE (a bare 0 is kept: it is falsy, as "no time" should be).
 * opts.span: where in a year or a month the time falls ('start' | 'end' | 'mid').
 */
export function toTime(v, opts) {
  const t = readTime(v, opts);
  return t != null && (t >= FIRST_DATE || Number(v) === 0) ? Math.round(t) : null;
}

function readTime(v, { span = 'mid' } = {}) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'boolean' || typeof v === 'object') return null;
  const s = String(v).trim();
  if (!s) return null;
  if (typeof v === 'number' || /^\d+$/.test(s)) {
    const n = Number(s);
    // a bare year in a spreadsheet column ("Last played: 2009"), never 2009 seconds after 1970
    if (Number.isInteger(n) && n >= 1950 && n <= 2999) return spanTime(n, 0, span);
    const t = n < 1e11 ? n * 1000 : n;
    // (a small count - "60", "12" - is no time either: seconds after 1970 nobody played in)
    if (t > 0 && t < EARLIEST) return null;
    return Math.abs(t) <= MAX_TIME ? t : null;
  }
  const ym = /^(\d{4})-(\d{2})$/.exec(s);
  if (ym) return Number(ym[2]) >= 1 && Number(ym[2]) <= 12 ? spanTime(Number(ym[1]), Number(ym[2]), span) : null;
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (ymd) {
    // a day that exists: February 30 is no day (it would roll over to March 2)
    const [y, m, d] = [Number(ymd[1]), Number(ymd[2]), Number(ymd[3])];
    if (m < 1 || m > 12 || d < 1 || d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return null;
    if (s.length === 10) {
      const local=new Date(`${s}T12:00:00`);
      return local.getDate()===d ? local.getTime() : null;
    }
  } else if (!/\d{4}/.test(s) && !/\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/.test(s)) return null; // no year in it: not a date
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

/**
 * Let a promise run on its own, its failure logged instead of lost. An error marked `logged`
 * (the sync logs its own failures, with the account) is not logged a second time.
 */
export function background(promise, log, what) {
  promise?.catch?.((err) => {
    if (err?.logged) return;
    log?.warn?.(`${what} failed: ${err?.message || err}`, err instanceof Error ? err : undefined);
  });
  return promise;
}

// Missing totals, invalid replies and explicit zeroes have different meanings
// for retries and for detecting resets. Never coerce a list or flag to minutes.
export function minutesValue(raw) {
  if (raw == null || (typeof raw === 'string' && !raw.trim())) return null;
  if (typeof raw !== 'number' && !(typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw.trim()))) return NaN;
  const value = Number(raw);
  return value >= 0 && value <= 100 * 366 * 1440 ? Math.floor(value) : NaN;
}

/** How many times a game was started: a whole number up to a million, else unknown (null). */
export function launchCount(v) {
  const n = v == null || v === '' || typeof v === 'object' ? NaN : Math.round(Number(v));
  return n >= 0 && n <= 1_000_000 ? n : null;
}

export function safeJson(s, fallback) {
  try { return JSON.parse(s); } catch { return fallback; }
}
