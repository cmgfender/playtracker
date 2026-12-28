// @ts-check
// Answers kept between launches. The memo in stats.js keeps the slow answers (milestones, legends,
// the TV showcase) only for as long as the process lives: the iPhone app and the Apple TV start a
// new engine every time they open, so they worked them out afresh each time, seconds on a big
// library. These are the same answers, kept in a file of their own beside the library and used
// again only while the library holds exactly what it held when they were worked out.
//
// How "exactly" is known: the library has a one-row table, answer_state, holding a random token,
// and triggers on every table that give it a new random token whenever a row is inserted, changed
// or deleted - by this engine, an older one, another device or any other program, since triggers
// live in the file. A kept answer carries the token it was worked out under; any change, a file
// put in place from iCloud or a backup, or two devices that each changed their copy, all differ.
// The writes that no answer reads (the ones stats.js calls unmemoized: logs, API call counts, sync
// bookkeeping, presence heartbeats) leave it alone, as they leave the memo alone.
//
// An answer is also kept apart by the code that made it (a new build works it out again), the time
// zone and the day. Only plain JSON is kept: an answer that would not come back the same (a Map, a
// NaN, an undefined field) is never kept. Every failure here only means "not kept".

import fs from 'node:fs';
import { dayKey } from './stats.js';

/** Tables no kept answer reads, or that are this mechanism's own. */
const NOT_READ = new Set(['answer_state', 'logs', 'api_usage', 'syncs', 'api_tokens', 'login_sessions', 'reports_sent', 'game_forecasts', 'game_stats']);
/** Columns of other tables written as bookkeeping only (unmemoized in sync.js). */
const BOOKKEEPING = {
  entries: ['last_synced_at'],
  accounts: ['last_sync_at', 'next_sync_at', 'last_status', 'last_error'],
  presence: ['last_seen_at'],
};
const PREFIX = 'answer_state_';
const q = (name) => `"${String(name).replace(/"/g, '""')}"`;

/** The triggers the library should have, by name: { name: sql } (sql as sqlite_master keeps it). */
function wantedTriggers(db) {
  const out = {};
  const bump = 'UPDATE answer_state SET token = hex(randomblob(8))';
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((t) => t.name);
  for (const t of tables) {
    if (NOT_READ.has(t)) continue;
    out[`${PREFIX}${t}_insert`] = `CREATE TRIGGER ${q(`${PREFIX}${t}_insert`)} AFTER INSERT ON ${q(t)} BEGIN ${bump}; END`;
    out[`${PREFIX}${t}_delete`] = `CREATE TRIGGER ${q(`${PREFIX}${t}_delete`)} AFTER DELETE ON ${q(t)} BEGIN ${bump}; END`;
    const skip = BOOKKEEPING[t];
    let of = '';
    if (skip) {
      const cols = db.prepare('SELECT name FROM pragma_table_info(?)').all(t).map((c) => c.name).filter((c) => !skip.includes(c));
      of = ` OF ${cols.map(q).join(', ')}`;
    }
    out[`${PREFIX}${t}_update`] = `CREATE TRIGGER ${q(`${PREFIX}${t}_update`)} AFTER UPDATE${of} ON ${q(t)} BEGIN ${bump}; END`;
  }
  return out;
}

/**
 * Give the library its state token and the triggers that change it (after migrations, on every
 * open; only what differs is changed). Returns true when the library can say what state it is in.
 */
export function trackLibraryState(db) {
  try {
    const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'answer_state'").get();
    if (!has) {
      db.exec('CREATE TABLE answer_state(id INTEGER PRIMARY KEY CHECK (id = 1), token TEXT NOT NULL)');
      db.exec('INSERT INTO answer_state(id, token) VALUES (1, hex(randomblob(8)))');
    }
    const want = wantedTriggers(db);
    const have = new Map(db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'answer\\_state\\_%' ESCAPE '\\'").all().map((t) => [t.name, t.sql]));
    let changed = false;
    db.exec('BEGIN');
    try {
      for (const [name, sql] of have) if (want[name] !== sql) { db.exec(`DROP TRIGGER ${q(name)}`); changed = true; }
      for (const [name, sql] of Object.entries(want)) if (have.get(name) !== sql) { db.exec(sql); changed = true; }
      // writes made while a trigger was missing or different were not tracked: a new state
      if (changed) db.exec('UPDATE answer_state SET token = hex(randomblob(8))');
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return true;
  } catch {
    // a read-only copy, or a library this build cannot change: one that has the table (an iPhone's
    // copy on the Apple TV) is still tracked, by the iPhone that wrote it
    try { return !!db.prepare('SELECT token FROM answer_state WHERE id = 1').get(); } catch { return false; }
  }
}

/** The library's state now: a token that changes with every write a kept answer may read; null when untracked. */
export function libraryState(db) {
  try { return db.prepare('SELECT token FROM answer_state WHERE id = 1').get()?.token ?? null; } catch { return null; }
}

/** True when JSON gives `v` back exactly (plain objects, arrays, strings, finite numbers, booleans, null). */
export function plainJson(v, depth = 0) {
  if (depth > 64) return false;
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0);
  if (typeof v !== 'object') return false;
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) if (!(i in v) || !plainJson(v[i], depth + 1)) return false;
    return true;
  }
  if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return false;
  if (typeof v.toJSON === 'function') return false;
  for (const k of Object.keys(v)) if (!plainJson(v[k], depth + 1)) return false;
  return true;
}

function zone(now) {
  let name = '';
  try { name = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { /* no Intl */ }
  return `${name}${new Date(now).getTimezoneOffset()}`;
}

/**
 * The kept answers of one library: open(...) them, then get(key) / put(key, value, state).
 * `code` names the build (answers of another one are never used); `DatabaseSync` opens the file.
 */
export class Answers {
  constructor({ db, file, code, DatabaseSync, open }) {
    this.db = db;
    this.code = code;
    this.ok = false;
    if (!file || !code) return;
    const attach = () => {
      this.store = open ? open(file) : new DatabaseSync(file);
      this.store.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF; PRAGMA busy_timeout = 1000');
      this.store.exec('CREATE TABLE IF NOT EXISTS answers(key TEXT PRIMARY KEY, state TEXT NOT NULL, json TEXT NOT NULL)');
      this.read = this.store.prepare('SELECT json FROM answers WHERE key = ? AND state = ?');
      this.find = this.store.prepare('SELECT 1 FROM answers WHERE key = ? AND state = ?');
      this.write = this.store.prepare('INSERT OR REPLACE INTO answers(key, state, json) VALUES (?, ?, ?)');
      // what another state left behind is of no use again (a state token never comes back,
      // except with a copy of the library as it then was - and the answers stay right for it)
      this.prune = this.store.prepare('DELETE FROM answers WHERE state <> ?');
      this.ok = true;
      this.pruned = null;
    };
    try {
      attach();
    } catch {
      // a file that is not a usable database (a crash mid-write, random bytes) would fail the same
      // way at every launch, with nothing kept and everything worked out again each time: it only
      // ever held answers that can be worked out again, so it is started afresh (D-1)
      const s = /** @type {any} */ (this.store);
      try { if (s && typeof s.close === 'function') s.close(); } catch { /* not open */ }
      this.store = null;
      for (const suffix of ['', '-wal', '-shm']) { try { fs.rmSync(file + suffix, { force: true }); } catch { /* best effort */ } }
      try { attach(); this.reset = true; } catch { this.ok = false; }
    }
  }

  /** The library's state now (see libraryState). */
  state() { return libraryState(this.db); }

  fullKey(key, now = Date.now()) { return `${this.code}|${zone(now)}|${dayKey(now)}|${key}`; }

  /** The kept answer for `key` in library state `state`, or undefined. */
  get(key, state) {
    if (!this.ok || state == null) return undefined;
    try {
      const row = this.read.get(this.fullKey(key), state);
      return row ? JSON.parse(row.json) : undefined;
    } catch { return undefined; }
  }

  /** Is there an answer for `key` in library state `state`? */
  has(key, state) {
    if (!this.ok || state == null) return false;
    try { return !!this.find.get(this.fullKey(key), state); } catch { return false; }
  }

  /** Keep `value` (worked out in library state `state`) for `key`, if it is plain JSON. */
  put(key, value, state) {
    if (!this.ok || state == null || !plainJson(value)) return false;
    try {
      if (this.pruned !== state) { this.prune.run(state); this.pruned = state; }
      this.write.run(this.fullKey(key), state, JSON.stringify(value));
      return true;
    } catch { return false; }
  }

  close() { try { this.store?.close(); } catch { /* closed */ } this.ok = false; }
}
