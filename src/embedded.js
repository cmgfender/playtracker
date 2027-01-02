// Vestigo without a Node process around it: the on-device engine of the iOS app (Vestigo Play
// Tracker, a separate project). The app bundles this file (and everything it imports) for
// JavaScriptCore, with small stand-ins for the node: modules, and its native side calls these
// functions. Keep their names and shapes stable (test/embedded.test.js). The same server code answers the same
// /api/v1 requests: the web UI cannot tell an iPhone from a server, except by `runtime: 'ios'`.
import { createApp } from './server.js';
import { SCHEMA_VERSION } from './db.js';
import { snapshot as snapshotDb } from './services/backup.js';
import { DatabaseSync } from 'node:sqlite';
import { takeSecrets, putSecrets, copyKey } from './services/secrets.js';

let instance = null;

/** The database schema this build reads and writes (a newer one, from iCloud, needs a newer app). */
export const schemaVersion = SCHEMA_VERSION;

let readOnly = false;
let shown = false; // the app is on the screen (setForeground): away from it iOS may end it at any moment

/**
 * Open (migrating when needed) the library at `dbFile` and start the scheduler. readOnly: a viewer
 * of a copy (Vestigo on Apple TV, showing the iCloud library): no scheduler, no syncs, and every
 * request but a GET or HEAD is refused, so the copy is never changed and never uploaded back.
 * answersFile: where the slow answers (milestones, legends, the TV showcase) are kept between
 * launches, for as long as the library holds what they were worked out from (services/answers.js).
 */
export function start({ dbFile, scheduler = true, platforms = null, readOnly: ro = false, answersFile = null } = {}) {
  if (instance) return info();
  readOnly = !!ro;
  const log = { info: (m) => console.info(m), warn: (m) => console.warn(m), error: (m, e) => console.error(m, e || '') };
  instance = createApp({ dbFile, password: '', log, scheduler: readOnly ? false : scheduler, runtime: 'ios', platforms: Array.isArray(platforms) ? platforms.map(String) : null, answersFile: answersFile ? String(answersFile) : null });
  // A stored observation from a previous process isn't live confirmation.
  instance.app.sync.setPresencePaused(readOnly);
  return info();
}

export function info() {
  if (!instance) return { running: false, schemaVersion };
  return { running: true, version: instance.app.version, schemaVersion, dbFile: instance.app.dbFile, readOnly };
}

/** Stop the scheduler and close the database (before the file is replaced from iCloud, say). */
export function stop() {
  if (!instance) return;
  instance.close();
  instance = null;
}

const lower = (h) => Object.fromEntries(Object.entries(h || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));

/**
 * One request from the web UI: { method, url ('/api/v1/...?...'), headers, body (base64, or none) }.
 * Resolves to { status, headers, body: Uint8Array }. No socket, no Host or Origin: the app is the
 * only client, so there is nothing for the host and cross-origin checks to guard against.
 */
export function handle({ method = 'GET', url, headers = {}, body = null }) {
  if (!instance) return Promise.resolve({ status: 503, headers: { 'content-type': 'application/json' }, body: Buffer.from('{"error":"The library is not open"}') });
  if (readOnly && !['GET', 'HEAD'].includes(String(method).toUpperCase())) return Promise.resolve({ status: 403, headers: { 'content-type': 'application/json' }, body: Buffer.from('{"error":"This library is open read-only"}') });
  const h = lower(headers);
  delete h.host;
  delete h.origin;
  delete h['accept-encoding']; // nothing to gain from compressing for the app itself
  const raw = body ? Buffer.from(body, 'base64') : null;
  return new Promise((resolve) => {
    const chunks = [];
    const out = {};
    const listeners = {};
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      res.headersSent = true;
      res.writableEnded = true;
      resolve({ status: res.statusCode, headers: out, body: chunks.length === 1 ? chunks[0] : Buffer.concat(chunks) });
      for (const fn of listeners.close || []) { try { fn(); } catch { /* ignore */ } }
      for (const fn of listeners.finish || []) { try { fn(); } catch { /* ignore */ } }
    };
    const add = (c) => { if (c != null) chunks.push(typeof c === 'string' ? Buffer.from(c, 'utf8') : Buffer.from(c)); };
    const req = {
      method: method.toUpperCase(),
      url,
      headers: h,
      socket: { remoteAddress: '127.0.0.1' },
      async *[Symbol.asyncIterator]() { if (raw?.length) yield raw; },
    };
    const res = {
      statusCode: 200,
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      setHeader(k, v) { out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v); },
      getHeader(k) { return out[k.toLowerCase()]; },
      removeHeader(k) { delete out[k.toLowerCase()]; },
      writeHead(status, hs = {}) {
        res.statusCode = status;
        for (const [k, v] of Object.entries(hs)) res.setHeader(k, v);
        res.headersSent = true;
        return res;
      },
      write(c) { res.headersSent = true; add(c); return true; },
      end(c) { add(c); finish(); return res; },
      destroy() { res.destroyed = true; if (!done) { res.statusCode = res.headersSent ? res.statusCode : 500; finish(); } },
      on(ev, fn) { (listeners[ev] ||= []).push(fn); return res; },
      once(ev, fn) { return res.on(ev, fn); },
      off() { return res; },
      emit() { return true; },
    };
    instance.handler(req, res).catch((err) => {
      console.error('Request failed', err);
      if (!done) { res.statusCode = 500; add(JSON.stringify({ error: err.message || 'Internal error' })); finish(); }
    });
  });
}

/**
 * Run the syncs that are due and wait for them: background refresh (about 30 seconds) and the
 * return to the foreground. Resolves with how many ran. `seconds`: how long the app can wait, so a
 * background refresh saves what it has read before iOS stops it.
 * @param {{ seconds?: number }} [opts]
 */
export async function syncDue(opts) {
  if (!instance || readOnly) return { ran: 0 };
  try { return await instance.app.sync.syncDue(opts || {}); } finally { if (!shown) instance?.putAway(); }
}

/** The app went to the background (no live presence polls: iOS stops them anyway) or came back. */
export function setForeground(foreground) {
  shown = !!foreground;
  instance?.app.sync.setPresencePaused(!foreground);
  if (!shown) instance?.putAway();
}

/** A consistent copy of the library at `dest` (for iCloud). Returns its size in bytes. */
export function snapshot(dest) {
  if (!instance) throw new Error('The library is not open');
  return snapshotDb({ db: instance.app.db, dbFile: instance.app.dbFile, dest });
}

/**
 * Take the sign-ins out of a copy of the library at `file` (made by snapshot or the app's own
 * VACUUM INTO, about to go to iCloud) and return them as JSON text, for the app to keep in the
 * iCloud Keychain. The library itself keeps its own. Throws when the copy cannot be changed: it must
 * not be uploaded then.
 */
export function takeCopySecrets(file) {
  // (uncounted: the copy's writes are no change to the library)
  const copy = new DatabaseSync(String(file), /** @type {any} */ ({ uncounted: true }));
  try {
    return JSON.stringify(takeSecrets(copy));
  } finally { copy.close(); }
}

/**
 * Put the sign-ins from the Keychain (JSON text from takeCopySecrets) back into the open library,
 * only where it has none: after a copy from iCloud is taken, and on every start (the Keychain may
 * arrive later than the library). Returns how many values were put back.
 */
export function restoreSecrets(json) {
  if (!instance || readOnly) return 0;
  const n = putSecrets(instance.app.db, String(json || ''));
  // A matching handoff consumes the marker even if every account
  // was removed or signed in locally before the item arrived.
  instance.app.settings.cache = null;
  return n;
}

export function awaitingSignIns() {
  return !!instance && !readOnly && !!instance.app.settings.get(copyKey);
}

/** Seed a demo library (App Store screenshots, a first look without accounts). */
export async function seedDemo() {
  if (!instance) throw new Error('The library is not open');
  const { seedDemo: seed } = await import('./demo.js');
  seed(instance.app.db);
  instance.app.rebuildRollups();
  return true;
}
