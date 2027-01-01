// @ts-check
import crypto from 'node:crypto';
import { BRAND } from './brand.js';
import { unmemoized } from './services/stats.js';

const SESSION_DAYS = 30;
export const TOKEN_SCOPES = ['full', 'read'];
/** What a private calendar link can show, by its scope, and the name it is listed under. */
export const CALENDARS = { calendar: 'Calendar link', 'calendar-releases': 'Upcoming releases link' };
/** The same for a private spreadsheet link. */
export const SHEETS = { 'sheet-games': 'Spreadsheet link: games', 'sheet-plays': 'Spreadsheet link: play' };
const MCP_GUIDE = 'https://github.com/cmgfender/playtracker#connect-an-assistant-mcp';
/** What an MCP key may do, by its scope (api/mcp.js). */
export const MCP_SCOPES = { mcp: 'read', 'mcp-write': 'read and change' };
/** The one address the key of a PC's helper opens. */
export const HELPER_PATH = '/api/v1/galaxy/report';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const mac = (key, ...parts) => crypto.createHmac('sha256', key).update(['v1', ...parts].join('\n')).digest('hex');
/** Where the PCs' signing keys are kept, as { id: { k, n, at } }: k the key, n the last message's number. */
const PC_KEYS = 'pc_helpers';
const PC_KEEP = 180 * 86_400_000;

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 32).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(pw, stored) {
  const [, salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const got = crypto.scryptSync(pw, salt, 32);
  const want = Buffer.from(hash, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export class Auth {
  /** envName: the variable envPassword came from (VESTIGO_PASSWORD, or PLAYTRACKER_PASSWORD on older installs). */
  constructor({ db, settings, envPassword, envName }) {
    this.db = db;
    this.settings = settings;
    this.envPassword = envPassword || null;
    this.envName = this.envPassword ? envName || `${BRAND.envPrefixes[0]}PASSWORD` : null;
  }

  enabled() {
    return !!(this.envPassword || this.settings.get('password_hash'));
  }

  passwordSource() {
    return this.envPassword ? 'env' : this.settings.get('password_hash') ? 'settings' : null;
  }

  /** The environment variable that sets the password, or null. */
  passwordEnv() {
    return this.envName;
  }

  checkPassword(pw) {
    if (this.envPassword) return safeEqual(pw, this.envPassword);
    const h = this.settings.get('password_hash');
    return h ? verifyPassword(String(pw), h) : true;
  }

  setPassword(pw) {
    const had = !!this.settings.get('password_hash');
    if (this.envPassword) throw Object.assign(new Error(`Password is set via the ${this.envName} environment variable`), { status: 400 });
    if (!pw) {
      this.settings.set({ password_hash: '' });
    } else {
      if (String(pw).length < 6) throw Object.assign(new Error('Password must be at least 6 characters'), { status: 400 });
      // (signing in takes no more than this)
      if (String(pw).length > 1024) throw Object.assign(new Error('Password must be at most 1024 characters'), { status: 400 });
      this.settings.set({ password_hash: hashPassword(String(pw)) });
    }
    this.db.prepare('DELETE FROM login_sessions').run();
    // SEC-4: a password changed (or removed): a token that can change things made by whoever knew the old one
    // goes with it; read-only tokens (a paired TV, a dashboard) keep working. Setting the first
    // password keeps the tokens made before it (the scripts you set up)
    return had ? Number(this.db.prepare("DELETE FROM api_tokens WHERE scope IN ('full', 'mcp-write')").run().changes) : 0;
  }

  createLoginSession() {
    const token = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    this.db.prepare('INSERT INTO login_sessions(token_hash, created_at, expires_at) VALUES (?, ?, ?)').run(sha(token), now, now + SESSION_DAYS * 86_400_000);
    this.db.prepare('DELETE FROM login_sessions WHERE expires_at < ?').run(now);
    return { token, maxAge: SESSION_DAYS * 86_400 };
  }

  destroyLoginSession(token) {
    if (token) this.db.prepare('DELETE FROM login_sessions WHERE token_hash = ?').run(sha(token));
  }

  // tokens are looked up by the hash of the whole token, so pt_ tokens from PlayTracker keep working
  // scope: 'full' (the whole API) or 'read' (reading stats only: server.js READ_ONLY_PATHS)
  createToken(name, scope = 'full') {
    if (!TOKEN_SCOPES.includes(scope)) throw Object.assign(new Error(`scope must be ${TOKEN_SCOPES.join(' or ')}`), { status: 400 });
    const token = `${BRAND.tokenPrefix}${crypto.randomBytes(24).toString('base64url')}`;
    const r = this.db.prepare('INSERT INTO api_tokens(name, token_hash, prefix, created_at, scope) VALUES (?, ?, ?, ?, ?)').run(String(name || 'API token').slice(0, 80), sha(token), token.slice(0, 7), Date.now(), scope);
    return { id: Number(r.lastInsertRowid), token, scope };
  }

  // Home Assistant's key (api/routes/homeassistant.js) opens that part of the API and nothing else. Kept
  // under a word of its own like the links below: a version that doesn't know it must not take it for a full one.
  createHomeToken(name) {
    const token = `${BRAND.tokenPrefix}${crypto.randomBytes(24).toString('base64url')}`;
    const r = this.db.prepare('INSERT INTO api_tokens(name, token_hash, prefix, created_at, scope) VALUES (?, ?, ?, ?, ?)').run(String(name || 'Home Assistant').slice(0, 80), `home:${sha(token)}`, token.slice(0, 7), Date.now(), 'home');
    return { id: Number(r.lastInsertRowid), token, scope: 'home' };
  }

  // The key of the helper on a PC (api/routes/galaxy.js): it sends play time and can do and read nothing else.
  // It never travels after it was pasted there. The PC signs each message with the key's hash and numbers it, and
  // the answer comes signed the same way, so on a network without https nobody can read the key, change a
  // message, send one again or answer in Vestigo's place:
  //   Authorization: Vestigo1 <id>:<number>:<sha256 of the body>:<HMAC-SHA256 of "v1\nPOST\n<path>\n<number>\n<sha256 of the body>">
  // A key that was ended is remembered for a while, so the helper can be told so in a signed answer too.
  pcKeys() {
    try { return JSON.parse(String(this.db.prepare('SELECT value FROM settings WHERE key = ?').get(PC_KEYS)?.value || '{}')) || {}; } catch { return {}; }
  }

  savePcKeys(keys) {
    unmemoized(this.db, this.db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(PC_KEYS, JSON.stringify(keys)));
  }

  identifyPc(header) {
    const [, id, n, body, given] = /^Vestigo1\s+([0-9a-f]{16}):(\d{1,15}):([0-9a-f]{64}):([0-9a-f]{64})$/.exec(header) || [];
    const key = id && Object.hasOwn(this.pcKeys(), id) ? this.pcKeys()[id].k : null;
    if (!key || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(mac(key, 'POST', HELPER_PATH, n, body)))) return { ok: false, via: 'token' };
    const pc = { id, key, n: Number(n), body };
    const row = this.db.prepare('SELECT id FROM api_tokens WHERE token_hash = ?').get(`helper:${key}`);
    return row ? { ok: true, via: 'token', scope: 'helper', token_id: row.id, pc } : { ok: false, via: 'token', pc };
  }

  /** Is this the body that was signed, in a message not seen before? Counts it when so. */
  acceptPc(pc, body) {
    const keys = this.pcKeys();
    if (sha(body) !== pc.body || !(pc.n > (keys[pc.id]?.n ?? Infinity))) return false;
    this.savePcKeys({ ...keys, [pc.id]: { ...keys[pc.id], n: pc.n, at: Date.now() } });
    unmemoized(this.db, this.db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE token_hash = ?').run(Date.now(), `helper:${pc.key}`));
    return true;
  }

  /** The signature of an answer to one message. */
  signPc(pc, status, text) {
    return mac(pc.key, 'answer', pc.n, status, sha(text));
  }

  createHelperToken(name) {
    const token = `${BRAND.tokenPrefix}${crypto.randomBytes(24).toString('base64url')}`;
    const r = this.db.prepare('INSERT INTO api_tokens(name, token_hash, prefix, created_at, scope) VALUES (?, ?, ?, ?, ?)').run(String(name || 'Helper on a PC').slice(0, 80), `helper:${sha(token)}`, token.slice(0, 7), Date.now(), 'helper');
    const live = new Set(this.db.prepare("SELECT token_hash FROM api_tokens WHERE scope = 'helper'").all().map((t) => t.token_hash));
    const kept = Object.entries(this.pcKeys()).filter(([, x]) => live.has(`helper:${x.k}`) || (x.n && x.at > Date.now() - PC_KEEP));
    this.savePcKeys({ ...Object.fromEntries(kept), [sha(`id:${sha(token)}`).slice(0, 16)]: { k: sha(token), n: 0, at: Date.now() } });
    return { id: Number(r.lastInsertRowid), token, scope: 'helper' };
  }

  // A calendar link's secret is no API token: its hash is kept with a word in front, which no hash
  // identify() looks up can equal, so it opens the calendar and nothing else, in this version or an older one.
  // Each link shows one thing (CALENDARS), so upcoming releases can be shared without your play times.
  createCalendarLink(scope = 'calendar') {
    const token = crypto.randomBytes(24).toString('base64url');
    const r = this.db.prepare("INSERT INTO api_tokens(name, token_hash, prefix, created_at, scope) VALUES (?, ?, ?, ?, ?)").run(CALENDARS[scope], `calendar:${sha(token)}`, token.slice(0, 4), Date.now(), scope);
    return { id: Number(r.lastInsertRowid), token, scope, path: `/calendar/${token}.ics` };
  }

  /** What the calendar link with this secret shows ('calendar' | 'calendar-releases'), or null: unknown or revoked. */
  calendarLink(token) {
    const row = this.db.prepare('SELECT id, scope FROM api_tokens WHERE token_hash = ?').get(`calendar:${sha(token)}`);
    if (!row || !Object.hasOwn(CALENDARS, row.scope)) return null;
    unmemoized(this.db, this.db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').run(Date.now(), row.id));
    return row.scope;
  }

  // A spreadsheet link works the same way, under a word of its own: neither opens what the other shows.
  createSheetLink(scope) {
    const token = crypto.randomBytes(24).toString('base64url');
    const r = this.db.prepare('INSERT INTO api_tokens(name, token_hash, prefix, created_at, scope) VALUES (?, ?, ?, ?, ?)').run(SHEETS[scope], `sheet:${sha(token)}`, token.slice(0, 4), Date.now(), scope);
    return { id: Number(r.lastInsertRowid), token, scope, path: `/sheet/${token}.csv` };
  }

  /** What the spreadsheet link with this secret shows ('sheet-games' | 'sheet-plays'), or null: unknown or revoked. */
  sheetLink(token) {
    const row = this.db.prepare('SELECT id, scope FROM api_tokens WHERE token_hash = ?').get(`sheet:${sha(token)}`);
    if (!row || !Object.hasOwn(SHEETS, row.scope)) return null;
    unmemoized(this.db, this.db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').run(Date.now(), row.id));
    return row.scope;
  }

  // A key for MCP (api/mcp.js) opens that endpoint and nothing else, and no other key opens it: kept
  // under a word of its own too. It goes to an app that talks to someone else's model, so what it
  // can reach is said by its scope alone.
  createMcpToken(name, scope = 'mcp') {
    const token = `${BRAND.tokenPrefix}${crypto.randomBytes(24).toString('base64url')}`;
    const r = this.db.prepare('INSERT INTO api_tokens(name, token_hash, prefix, created_at, scope) VALUES (?, ?, ?, ?, ?)').run(String(name || 'MCP').slice(0, 80), `mcp:${sha(token)}`, token.slice(0, 7), Date.now(), scope);
    return { id: Number(r.lastInsertRowid), token, scope, path: '/mcp', guide: MCP_GUIDE };
  }

  /** The MCP key a request carries in its Authorization header: { id, scope }, or null. Never from the address, which ends up in logs. */
  mcpKey(req) {
    const token = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1];
    const row = token && this.db.prepare('SELECT id, scope FROM api_tokens WHERE token_hash = ?').get(`mcp:${sha(token)}`);
    if (!row || !Object.hasOwn(MCP_SCOPES, row.scope)) return null;
    unmemoized(this.db, this.db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').run(Date.now(), row.id));
    return row;
  }

  /** Returns { ok, via } for a request. */
  identify(req, cookies, url) {
    const header = req.headers.authorization || '';
    if (/^Vestigo1\b/.test(header)) return this.identifyPc(header);
    const bearer = /^Bearer\s+(.+)$/i.exec(header)?.[1] || req.headers['x-api-key'] || url.searchParams.get('api_key');
    if (bearer) {
      const hash = sha(String(bearer).trim());
      const row = this.db.prepare('SELECT id, scope FROM api_tokens WHERE token_hash IN (?, ?)').get(hash, `home:${hash}`);
      if (row) {
        // (a dashboard widget polling with a token must not void the cached stats on every call)
        unmemoized(this.db, this.db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').run(Date.now(), row.id));
        return { ok: true, via: 'token', scope: row.scope || 'full', token_id: row.id };
      }
      // Home Assistant's key that you ended is refused without a password too: it then asks to be let in again.
      if (this.enabled() || url.pathname.includes('/api/v1/homeassistant/')) return { ok: false, via: 'token' };
    }
    if (!this.enabled()) return { ok: true, via: 'open' };
    const c = cookies[BRAND.cookie];
    if (c) {
      const row = this.db.prepare('SELECT expires_at FROM login_sessions WHERE token_hash = ?').get(sha(c));
      if (row && row.expires_at > Date.now()) return { ok: true, via: 'cookie' };
    }
    return { ok: false, via: null };
  }
}

/**
 * The key a request asks to be judged by, or ''. A password for the proxy in front (Basic), which
 * the browser repeats on every request, is no key of ours. query: the address's api_key.
 */
export function keyGiven(req, query) {
  const header = req.headers.authorization || '';
  return (/^Basic\s/i.test(header) ? '' : header) || req.headers['x-api-key'] || query || '';
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    let v = part.slice(i + 1).trim();
    // a cookie we cannot decode (set by another app on this host) is kept as it is
    try { v = decodeURIComponent(v); } catch { /* malformed %-escape */ }
    out[part.slice(0, i).trim()] = v;
  }
  return out;
}
