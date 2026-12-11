// @ts-check
// Sign-ins kept out of the library's iCloud copy. On the iPhone the library is uploaded whole to
// iCloud (and the Apple TV reads it from there); the platform sign-ins in it (API keys, PSN and
// Nintendo tokens, the Yamtrack password, the IGDB secret, a webhook address) belong in the
// Keychain instead. Before an upload the app takes them out of the copy it sends (takeSecrets,
// on that copy) and keeps what came out in the iCloud Keychain; after taking a copy from iCloud it
// puts them back (putSecrets, on the library), filling only what is empty, so a newer sign-in made
// on this device is never replaced by an older one.
//
// The shape handed to the app: { v: 1, accounts: { '<id>:<platform>': { config: {...}, state: {...} } },
// settings: {...} }: plain JSON, nothing in it but the values taken out.

import { providers } from '../providers/index.js';

/** Settings that are sign-ins (never sent to the browser either: settings.js public()). */
export const SECRET_SETTINGS = ['igdb_client_secret', 'igdb_token', 'yamtrack_password', 'webhook_url', 'nintendo_sign_ins'];
/** What an account's state holds that signs in (PSN, Nintendo); the rest of it (ids, cursors, a persona) stays. */
export const SECRET_STATE = ['access_token', 'refresh_token', 'id_token', 'session_token', 'npsso'];
/** Config fields that sign in whatever the platform says (a platform this build does not know of). */
const SECRET_CONFIG = /(^|_)(api_key|key|token|secret|password|npsso)$|sign_in_link/;

/** The config keys of a platform that are sign-ins: its password fields, and any that look like one. */
function configSecret(platform, key) {
  const p = /** @type {any} */ (providers)[platform];
  if (p?.fields?.some((f) => f.key === key && f.type === 'password')) return true;
  return SECRET_CONFIG.test(key);
}

const parse = (s) => { try { const v = JSON.parse(s || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
const empty = (v) => v == null || v === '';

/**
 * Take the sign-ins out of `db` (a copy about to be uploaded: never the library itself) and return
 * them. Every other value stays as it was. A copy with none is left unwritten.
 */
export function takeSecrets(db) {
  const out = { v: 1, accounts: {}, settings: {} };
  const accounts = db.prepare('SELECT id, platform, config, state FROM accounts').all();
  const settings = db.prepare(`SELECT key, value FROM settings WHERE key IN (${SECRET_SETTINGS.map(() => '?').join(', ')})`).all(...SECRET_SETTINGS);
  const writes = [];
  for (const a of accounts) {
    const config = parse(a.config); const state = parse(a.state);
    const took = { config: {}, state: {} };
    for (const k of Object.keys(config)) if (configSecret(a.platform, k) && !empty(config[k])) { took.config[k] = config[k]; delete config[k]; }
    for (const k of SECRET_STATE) if (!empty(state[k])) { took.state[k] = state[k]; delete state[k]; }
    if (Object.keys(took.config).length || Object.keys(took.state).length) {
      out.accounts[`${a.id}:${a.platform}`] = took;
      writes.push(['UPDATE accounts SET config = ?, state = ? WHERE id = ?', JSON.stringify(config), JSON.stringify(state), a.id]);
    }
  }
  for (const s of settings) {
    const v = parse(`{"v":${s.value}}`).v;
    if (empty(v) || (typeof v === 'object' && !Object.keys(v).length)) continue;
    out.settings[s.key] = v;
    writes.push(['DELETE FROM settings WHERE key = ?', s.key]);
  }
  if (writes.length) {
    // (secure_delete: the old text is overwritten, not left in a free page of the file sent out)
    db.exec('PRAGMA secure_delete = ON');
    db.exec('BEGIN');
    try {
      for (const [sql, ...args] of writes) db.prepare(sql).run(...args);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    // and nothing of it left in a write-ahead log beside the copy
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* not in WAL mode */ }
  }
  return out;
}

/**
 * Put sign-ins taken by takeSecrets back into `db`: only into an account with the same id and
 * platform, and only where the library has none (a sign-in made since on this device stands).
 * Returns how many values were put back.
 */
export function putSecrets(db, secrets) {
  const s = typeof secrets === 'string' ? parse(secrets) : (secrets || {});
  if (s.v !== 1) return 0;
  let n = 0;
  const writes = [];
  for (const a of db.prepare('SELECT id, platform, config, state FROM accounts').all()) {
    const took = s.accounts?.[`${a.id}:${a.platform}`];
    if (!took) continue;
    const config = parse(a.config); const state = parse(a.state);
    let changed = false;
    for (const [k, v] of Object.entries(took.config || {})) if (configSecret(a.platform, k) && empty(config[k]) && !empty(v)) { config[k] = v; changed = true; n++; }
    for (const [k, v] of Object.entries(took.state || {})) if (SECRET_STATE.includes(k) && empty(state[k]) && !empty(v)) { state[k] = v; changed = true; n++; }
    if (changed) writes.push(['UPDATE accounts SET config = ?, state = ? WHERE id = ?', JSON.stringify(config), JSON.stringify(state), a.id]);
  }
  const have = new Map(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, parse(`{"v":${r.value}}`).v]));
  for (const [k, v] of Object.entries(s.settings || {})) {
    if (!SECRET_SETTINGS.includes(k) || empty(v)) continue;
    const cur = have.get(k);
    if (!(empty(cur) || (typeof cur === 'object' && !Object.keys(cur).length))) continue;
    writes.push(['INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v)]);
    n++;
  }
  if (writes.length) {
    db.exec('BEGIN');
    try {
      for (const [sql, ...args] of writes) db.prepare(sql).run(...args);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  return n;
}
