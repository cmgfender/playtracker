// @ts-check
// Sign-ins kept out of the library's iCloud copy. On the iPhone the library is uploaded whole to
// iCloud (and the Apple TV reads it from there); the platform sign-ins in it (API keys, PSN and
// Nintendo tokens, the Yamtrack password, the IGDB secret, a webhook address) belong in the
// Keychain instead. Before an upload the app takes them out of the copy it sends (takeSecrets,
// on that copy) and keeps what came out in the iCloud Keychain; after taking a copy from iCloud it
// puts them back (putSecrets, on the library), filling only what is empty, so a newer sign-in made
// on this device is never replaced by an older one.
//
// Only the copy gets a random ID. A delayed Keychain item can fill it once.
// Older unbound items cannot prove which library or destination they belong to.
import { createHash, randomUUID } from 'node:crypto';
import { tx } from '../db.js';
import { providers } from '../providers/index.js';

/** Settings that are sign-ins (never sent to the browser either: settings.js public()). */
export const SECRET_SETTINGS = ['igdb_client_secret', 'igdb_token', 'yamtrack_password', 'webhook_url', 'webhook_token', 'nintendo_sign_ins', 'reporting'];
/** What an account's state holds that signs in (PSN, Nintendo); the rest of it (ids, cursors, a persona) stays. */
export const SECRET_STATE = ['access_token', 'refresh_token', 'id_token', 'session_token', 'parental_session_token', 'npsso'];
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
export const copyKey = 'icloud_sign_in_copy';

// Only use this in a library still waiting for a bound Keychain handoff.
// A rejected or expired sign-in is different from one that hasn't arrived.
/** @param {{platform: string, config?: Record<string, unknown>, state?: Record<string, unknown>}} account */
export function missingSignIn({ platform, config = {}, state = {} }) {
  switch (platform) {
    case 'steam':
    case 'retroachievements':
    case 'guildwars2':
    case 'bungie':
    case 'itch':
    case 'xbox': return !config.api_key;
    case 'drop':
    case 'gamescrobbler':
    case 'homeassistant':
    case 'romm': return !config.token;
    case 'rescuetime': return !config.key;
    case 'gamevault': return !config.password;
    case 'questarr':
    case 'gaseous': return !config.password;
    case 'psn': return !config.npsso && !state.access_token && !state.refresh_token;
    case 'nintendo': return !config.sign_in_link && !config.session_token && !state.session_token;
    default: return false;
  }
}

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// SQLite can reuse the last deleted account ID. Bind to the account and
// its remaining configuration as it was when those values were removed.
function accountBinding(a, config, state) {
  // Remember which empty token fields were already present. A later
  // explicit clear changes the binding just like a new sign-in does.
  const placeholders = SECRET_STATE.filter(key => Object.hasOwn(state, key));
  return digest([a.created_at, config, state.account_id, state.steamid64, state.xuid, state.nsa_id, ...(state.ulid ? [state.ulid] : []), ...(state.romm_user ? [state.romm_user] : []), ...(state.gamevault_user ? [state.gamevault_user] : []), ...(state.gw2_id ? [state.gw2_id] : []), ...(state.questarr_user ? [state.questarr_user] : []), ...(state.gamescrobbler_user ? [state.gamescrobbler_user] : []), ...(state.drop_user ? [state.drop_user] : []), ...(state.gaseous_user ? [state.gaseous_user] : []), ...(state.itch_user ? [state.itch_user] : []), placeholders]);
}

function destinations(db) {
  const get = db.prepare('SELECT value FROM settings WHERE key=?');
  const value = key => get.get(key)?.value ?? null;
  return {
    yamtrack: digest([value('yamtrack_url'), value('yamtrack_username')]),
    igdb: digest(value('igdb_client_id')),
    webhook: digest([value('webhook_kind'), value('webhook_chat')]),
  };
}

// A tolerant parse is fine for display, but would silently ship the
// original secret bytes or overwrite an unreadable account with {}.
function copyValue(raw, requireObject = false) {
  try {
    const value = JSON.parse(raw);
    if (!requireObject || (value && typeof value === 'object' && !Array.isArray(value))) return value;
  } catch { /* never include the input or a parser excerpt in an error */ }
  throw new Error('Could not verify sign-in data. Your library is unchanged. Check your accounts before sharing or saving to iCloud.');
}

/**
 * Take the sign-ins out of `db` (a copy about to be uploaded: never the library itself) and return
 * them. A portable copy also drops private handoff markers.
 */
export function takeSecrets(db, { sharing = false } = {}) {
  const out = { v: 2, copy: randomUUID(), destinations: destinations(db), accounts: {}, settings: {} };
  const accounts = db.prepare('SELECT id, platform, config, state, created_at FROM accounts').all();
  const settings = db.prepare(`SELECT key, value FROM settings WHERE key IN (${SECRET_SETTINGS.map(() => '?').join(', ')})`).all(...SECRET_SETTINGS);
  const writes = [];
  let missing = false;
  for (const a of accounts) {
    const config = copyValue(a.config, true); const state = copyValue(a.state, true);
    missing ||= missingSignIn({ platform: a.platform, config, state });
    const took = { config: {}, state: {} };
    for (const k of Object.keys(config)) if (configSecret(a.platform, k) && !empty(config[k])) { took.config[k] = config[k]; delete config[k]; }
    for (const k of SECRET_STATE) if (!empty(state[k])) { took.state[k] = state[k]; delete state[k]; }
    if (Object.keys(took.config).length || Object.keys(took.state).length) {
      out.accounts[`${a.id}:${a.platform}`] = { ...took, binding: accountBinding(a, config, state) };
      writes.push(['UPDATE accounts SET config = ?, state = ? WHERE id = ?', JSON.stringify(config), JSON.stringify(state), a.id]);
    }
  }
  for (const s of settings) {
    const v = copyValue(s.value);
    if (empty(v) || (typeof v === 'object' && !Object.keys(v).length)) continue;
    out.settings[s.key] = v;
    writes.push(['DELETE FROM settings WHERE key = ?', s.key]);
  }
  if (writes.length || sharing) {
    // A copy without new secrets retains its existing marker. If we
    // rotated it for just one new sign-in, the others would be stranded.
    if (!sharing && missing && db.prepare('SELECT 1 FROM settings WHERE key=?').get(copyKey)) {
      throw new Error('Waiting for iCloud Keychain. Your changes are on this iPhone. Try saving again later or sign in again in Accounts.');
    }
    if (sharing) {
      // A portable copy has no matching Keychain item. Never claim one.
      writes.push(['DELETE FROM settings WHERE key IN (?,?)', copyKey, 'icloud_accounts_revision']);
    } else {
      writes.push(['INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)', copyKey, JSON.stringify(out.copy)]);
    }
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
  if (s.v !== 2 || typeof s.copy !== 'string' || !s.copy) return 0;
  const marker = db.prepare('SELECT value FROM settings WHERE key=?').get(copyKey);
  if (marker?.value !== JSON.stringify(s.copy)) return 0;
  // Claim the copy before checking any destinations. Failure rolls back
  // the claim along with the changes, so the same handoff can be retried.
  return tx(db, () => {
    const result = db.prepare('DELETE FROM settings WHERE key=? AND value=?').run(copyKey, marker.value);
    return result.changes === 1 ? fillMissing(db, s) : 0;
  });
}

function fillMissing(db, s) {
  const destination = destinations(db);
  let n = 0;
  for (const a of db.prepare('SELECT id, platform, config, state, created_at FROM accounts').all()) {
    const took = s.accounts?.[`${a.id}:${a.platform}`];
    if (!took) continue;
    const config = parse(a.config); const state = parse(a.state);
    // Never combine a partial new login with tokens from the old one.
    if (took.binding !== accountBinding(a, config, state) ||
        SECRET_STATE.some(k => !empty(state[k]))) continue;
    let changed = false;
    for (const [k, v] of Object.entries(took.config || {})) if (configSecret(a.platform, k) && empty(config[k]) && !empty(v)) { config[k] = v; changed = true; n++; }
    for (const [k, v] of Object.entries(took.state || {})) if (SECRET_STATE.includes(k) && empty(state[k]) && !empty(v)) { state[k] = v; changed = true; n++; }
    if (changed) db.prepare('UPDATE accounts SET config = ?, state = ? WHERE id = ?').run(JSON.stringify(config), JSON.stringify(state), a.id);
  }
  // Extraction deletes a setting. An explicitly saved empty string or
  // null therefore means the person cleared it after the download.
  const have = new Set(db.prepare('SELECT key FROM settings').all().map(r => r.key));
  for (const [k, v] of Object.entries(s.settings || {})) {
    if (!SECRET_SETTINGS.includes(k) || empty(v) || have.has(k)) continue;
    if (k === 'yamtrack_password' && s.destinations?.yamtrack !== destination.yamtrack) continue;
    // (a token goes only with the address it was saved for)
    if (k === 'webhook_token' && (s.destinations?.webhook !== destination.webhook || have.has('webhook_url'))) continue;
    if (k.startsWith('igdb_') && (s.destinations?.igdb !== destination.igdb || have.has('igdb_client_secret'))) continue;
    db.prepare('INSERT INTO settings(key, value) VALUES (?, ?)').run(k, JSON.stringify(v));
    n++;
  }
  return n;
}
