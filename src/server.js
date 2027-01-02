import http from 'node:http';
import { calendarFeed, releasesFeed } from './services/calendar.js';
import { gamesSheet, playsSheet } from './services/sheet.js';
import { serverReleases } from './services/server-releases.js';
import { foldDuplicateAccounts } from './services/accountmerge.js';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { openDb, SCHEMA_VERSION, fullDisk, libraryReplaced } from './db.js';
import { GameStats } from './services/gamestats.js';
import { noteLeft } from './services/filecheck.js';
import { Backups, backupBeforeUpgrade, memberBackupDir } from './services/backup.js';
import { WeeklySummary } from './services/digest.js';
import { Igdb, tidyTimes } from './services/igdb.js';
import { SteamReviews } from './services/steamreviews.js';
import { SteamTags } from './services/steamtags.js';
import { sendSummary } from './services/webhook.js';
import { coversFrom } from './services/chatcards.js';
import { Alerts } from './services/alerts.js';
import { YamtrackSync } from './services/yamtrack.js';
import { GameTrackProfile } from './services/gametrackprofile.js';
import { Reporting } from './services/reporting.js';
import { withFacts } from './services/facts.js';
import { Settings } from './services/settings.js';
import { SyncService } from './services/sync.js';
import { Prepare } from './services/prepare.js';
import { GiveBack } from './services/giveback.js';
import { Answers, trackLibraryState } from './services/answers.js';
import { keepAnswers, roomFor } from './services/stats.js';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { warmGameStory } from './services/gamestory.js';
import { lifetime } from './services/stats.js';
import { timerPlaying } from './services/timer.js';
import { Auth, HELPER_PATH, keyGiven, parseCookies } from './auth.js';
import { Household } from './household.js';
import { Router } from './router.js';
import { registerCaptures } from './api/routes/captures.js';
import { registerRoutes } from './api/routes.js';
import { mcpAnswer, MCP_BODY_LIMIT } from './api/mcp.js';
import { HttpError, JsonText } from './util.js';
import { ensureRollupTimezone, flushRollups, rebuildRollups } from './services/rollup.js';
import { fixOldTimes, OLD_TIMES } from './services/old-times.js';
import { spreadOldMemories, MEMORIES_SPREAD } from './services/memory-spread.js';
import { joinSplitPages, PAGES_JOINED } from './services/join-pages.js';
import { zoneName, unknownZone } from './timezone.js';
import { createLogger, asLogger } from './logger.js';
import { env, envSource, dataDir, resolveDbFile } from './env.js';
import { BRAND } from './brand.js';
import os from 'node:os';
import net from 'node:net';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// What a read-only API token may call: GET requests for stats, the library and what is being played.
// Not settings, accounts, tokens, logs, exports or backups.
const READ_ONLY_PATHS = /^\/api\/v1\/(health|auth\/status|summary|showcase|widget|glance|now-playing|timer|tags|stats(\/[\w:-]+)*|games(\/\d+(\/(achievements|stats|forecast))?)?|entries\/\d+\/snapshots|sessions(\/\d+)?|franchises(\/[^/]+)?|legends(\/[\w-]+\/[^/]+)?)\/?$/;
export const readOnlyAllowed = (method, pathname) => (method === 'GET' || method === 'HEAD') && READ_ONLY_PATHS.test(pathname);
// What Home Assistant's key may call: its own part of the API, and the pictures of Captures. (Not
// /homeassistant itself: the switch that lets it change things is not its own to turn.)
const HOME_PATHS = /^\/api\/v1\/(homeassistant\/[\w/-]+|captures\/(media|thumb)\/\w+)\/?$/;
export const homeAllowed = (method, pathname) => HOME_PATHS.test(pathname) && (method === 'GET' || method === 'HEAD' || !pathname.includes('/captures/'));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PACKED_DIR = path.join(__dirname, '..', 'packed'); // (in the image: scripts/prepare-image.js)
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
// the commit the image was built from (CI sets it), so diagnostics say exactly which build runs
const REVISION = /^[0-9a-f]{7,40}$/i.test(env('REVISION', '')) ? env('REVISION').slice(0, 7) : null;

/**
 * What names this build's code, for answers kept between launches (services/answers.js): the iOS
 * engine's bundle is stamped with it when built (engine/build.mjs); under Node, a hash of src/.
 * null: unknown, and nothing is kept.
 */
let codeName;
function codeId() {
  if (codeName !== undefined) return codeName;
  // eslint-disable-next-line no-undef
  if (typeof __VESTIGO_CODE__ === 'string' && __VESTIGO_CODE__) return (codeName = __VESTIGO_CODE__);
  try {
    const h = crypto.createHash('sha256');
    const walk = (dir) => {
      for (const f of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const p = path.join(dir, f.name);
        if (f.isDirectory()) walk(p);
        else if (f.name.endsWith('.js')) h.update(`${path.relative(__dirname, p)}\0`).update(fs.readFileSync(p)).update('\0');
      }
    };
    walk(__dirname);
    codeName = `node-${h.digest('hex').slice(0, 16)}`;
  } catch {
    codeName = null;
  }
  return codeName;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.ps1': 'text/plain; charset=utf-8', '.py': 'text/plain; charset=utf-8',
};

/** Accept-Encoding allows `coding` (RFC 9110 §12.5.3: q=0 means "not acceptable"; a named coding overrides *). */
function acceptsEncoding(header, coding) {
  let any = false;
  for (const part of String(header || '').toLowerCase().split(',')) {
    const [name, ...params] = part.split(';').map((s) => s.trim());
    const q = params.find((p) => p.startsWith('q='));
    const ok = !q || Number(q.slice(2)) > 0;
    if (name === coding) return ok;
    if (name === '*') any = ok;
  }
  return any;
}

/** If-None-Match matches `etag`: "*" or any entry of the list, W/ ignored (weak comparison, RFC 9110 §13.1.2). */
const etagMatches = (header, etag) => !!header && (header.trim() === '*' || header.split(',').some((t) => t.trim().replace(/^W\//, '') === etag));

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

/**
 * Static files are read once and kept compressed in memory: each encoding the first time a
 * browser asks for it, on the thread pool. Quality 5 keeps cold starts quick on small servers
 * while staying close to the size of the more expensive Brotli presets.
 */
/**
 * The page's Content-Security-Policy: scripts only from this server (and the page's own inline boot
 * script, by its hash), so markup that slipped into a game title or a note can never run as script.
 * Images may come from any platform's CDN; inline style attributes stay allowed (layout uses them).
 */
export function pageCsp(html) {
  const hashes = [...String(html).matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
  return [
    "default-src 'self'",
    `script-src 'self' ${hashes.join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    'img-src * data: blob:',
    "connect-src 'self' data: blob:", // (data: and blob: are the page's own bytes: a picture being made, a test reading one)
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
  ].join('; ');
}

/**
 * The page with each script and style named by its content (`/app.js?v=…`), so a browser keeps them for
 * good and asks for none of them again until one changes: a visit used to ask about all 40, several
 * waits deep, since a script's imports are only known once it has arrived. The import map gives the
 * same name to every `import` of a file, so no module loads twice, and the preloads fetch the opening
 * ones at once. A browser without import maps reads the plain names, which are checked every time as
 * before; so is the page itself. The files on disk stay as they are: the iPhone app serves those.
 */
export function versionedPage(html, files) {
  const versions = Object.fromEntries(Object.entries(files).filter(([p]) => p !== '/sw.js')
    .map(([p, text]) => [p, `${p}?v=${crypto.createHash('sha256').update(text).digest('base64url').slice(0, 10)}`]));
  const script = '<script type="module" src="/app.js"></script>';
  if (!versions['/app.js'] || !html.includes(script)) return { html, versions: {} };
  // what app.js opens with: its imports, and theirs (an `import()` waits until it is wanted)
  const first = ['/app.js'];
  for (const p of first) {
    for (const [, from] of files[p].matchAll(/^\s*(?:import|export)\s*(?:[^'"();]*?\sfrom\s*)?['"](\.[^'"]+)['"]/gm)) {
      const dep = path.posix.join(path.posix.dirname(p), from);
      if (versions[dep] && !first.includes(dep)) first.push(dep);
    }
  }
  const js = Object.fromEntries(Object.entries(versions).filter(([p]) => p.endsWith('.js')));
  const head = [`<script type="importmap">${JSON.stringify({ imports: js })}</script>`, ...first.map((p) => `<link rel="modulepreload" href="${js[p]}">`)].join('\n  ');
  return {
    versions,
    // (the map comes before anything that loads a module; a src is not looked up in it, an import is)
    html: html.replace('</title>', () => `</title>\n  ${head}`).replace(script, '<script type="module">import "/app.js"</script>')
      .replace(/(<link rel="stylesheet" href=")([^"]+)"/g, (all, start, p) => (versions[p] ? `${start}${versions[p]}"` : all)),
  };
}

/** What a file of public/ is called once compressed: by its content, so another version's is never served for it. */
export const packedName = (raw, coding) => `${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32)}.${coding}`;

function staticServer(dir, { dev, packed = PACKED_DIR }) {
  const cache = new Map();
  const read = async (file) => {
    let raw, stat;
    try {
      [raw, stat] = await Promise.all([fs.promises.readFile(file), fs.promises.stat(file)]);
    } catch { return null; }
    const ext = path.extname(file);
    const entry = {
      raw, type: MIME[ext] || 'application/octet-stream',
      compressible: /text|json|svg|javascript|manifest/.test(MIME[ext] || ''),
      etag: `"${raw.length.toString(36)}-${Buffer.from(String(stat.mtimeMs)).toString('base64url').slice(-8)}"`,
      csp: ext === '.html' ? pageCsp(raw.toString('utf8')) : null,
    };
    return entry;
  };
  // Do not block other clients on a cold filesystem. Share in-flight reads,
  // retain successful files, and let a missing or temporarily unreadable file recover.
  const load = (file) => {
    if (dev) return read(file);
    if (!cache.has(file)) {
      cache.set(file, read(file).then(entry => {
        if (!entry) cache.delete(file);
        return entry;
      }));
    }
    return cache.get(file);
  };
  // The page as versionedPage writes it, once per run (never in dev, where files change under it).
  let page = null;
  const versioned = async () => {
    const index = await load(path.join(dir, 'index.html'));
    if (!index) return null;
    const names = (await fs.promises.readdir(dir, { recursive: true })).map((n) => `/${n.split(path.sep).join('/')}`).filter((n) => /\.(js|css)$/.test(n)).sort();
    const files = {};
    // (all asked for at once: one after another, a slow disk held up the first page for as long as they add up to)
    const found = await Promise.all(names.map((n) => load(path.join(dir, n))));
    names.forEach((n, i) => { if (found[i]) files[n] = found[i].raw.toString('utf8'); });
    const { html, versions } = versionedPage(index.raw.toString('utf8'), files);
    const raw = Buffer.from(html);
    return { versions, entry: { ...index, raw, etag: `"${crypto.createHash('sha256').update(raw).digest('base64url').slice(0, 16)}"`, csp: pageCsp(html), br: undefined, gz: undefined } };
  };
  const opening = () => (page ??= versioned().catch(() => null).then((v) => { if (!v) page = null; return v; }));
  const compress = (raw, coding) => (coding === 'br' ? brotli(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }) : gzip(raw, { level: 9 }));
  // (compressed already when the image was built, found by its content: seconds of work on a slow machine)
  const encoded = (f, coding) => (f[coding] ??= dev ? compress(f.raw, coding)
    : fs.promises.readFile(path.join(packed, packedName(f.raw, coding))).catch(() => compress(f.raw, coding)));
  const serve = async (req, res, pathname, version = null) => {
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { return false; } // malformed %-escapes
    const shell = rel === '/' || !path.extname(rel); // SPA fallback
    if (shell) rel = '/index.html';
    const file = path.normalize(path.join(dir, rel));
    if (file !== dir && !file.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep)) return false;
    const f = (shell && !dev && (await opening())?.entry) || await load(file);
    if (!f) return false;
    // named by its content: this answer can never be out of date (another version's name gets today's file, unkept)
    const lasting = !!version && !dev && (await opening())?.versions[rel] === `${rel}?v=${version}`;
    const headers = {
      'Content-Type': f.type, ETag: f.etag, Vary: 'Accept-Encoding',
      // app code revalidates (ETag) so a container update reaches browsers immediately
      'Cache-Control': lasting ? 'public, max-age=31536000, immutable' : /\.(html|js|css|webmanifest)$/.test(rel) ? 'no-cache' : 'public, max-age=3600',
      ...(f.csp ? { 'Content-Security-Policy': f.csp } : {}),
    };
    if (etagMatches(req.headers['if-none-match'], f.etag)) { res.writeHead(304, headers); res.end(); return true; }
    const ae = req.headers['accept-encoding'];
    let body = f.raw;
    const coding = !f.compressible ? null : acceptsEncoding(ae, 'br') ? 'br' : acceptsEncoding(ae, 'gzip') ? 'gzip' : null;
    const packed = coding && await encoded(f, coding === 'br' ? 'br' : 'gz').catch(() => null);
    if (packed) { body = packed; headers['Content-Encoding'] = coding; }
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  };
  // The page and its scripts, read before anyone asks: the first visit after a start doesn't wait for the disk.
  // (a file that can't be read now is tried again when it is asked for)
  serve.warm = async () => {
    const page = !dev && await opening();
    // (as compressed when the image was built; without those, compressing them all now would hold up everything else)
    if (page && fs.existsSync(packed)) for (const f of [page.entry, ...await Promise.all(Object.keys(page.versions).map((n) => load(path.join(dir, n))))]) if (f) await encoded(f, 'br').catch(() => null);
  };
  return serve;
}

export async function readBody(req, limit = 256 * 1024 * 1024) {
  const chunks = [];
  let size = 0, body = null;
  const length = Number(req.headers?.['content-length']);
  // The native HTTP iterator otherwise destroys the socket on an early throw.
  // The embedded engine supplies a plain async iterable.
  const stream = req.iterator ? req.iterator({ destroyOnReturn: false }) : req;
  for await (const c of stream) {
    size += c.length;
    if (size > limit) throw new HttpError(413, 'Request body too large');
    // Never reserve a large upload on the strength of its headers. Once a
    // quarter has arrived, move to the final buffer and let the earlier chunks
    // go. A streamed request with no reliable length still uses the normal path.
    if (body && size > length) {
      chunks.push(body.subarray(0, size - c.length));
      body = null;
    }
    if (body) body.set(c, size - c.length);
    else {
      chunks.push(c);
      if (req.iterator && Number.isSafeInteger(length) && length >= 256 * 1024 &&
          length <= limit && size < length && size >= length / 4) {
        body = Buffer.alloc(length);
        let at = 0;
        for (const chunk of chunks) { body.set(chunk, at); at += chunk.length; }
        chunks.length = 0;
      }
    }
  }
  if (body) return body.subarray(0, size);
  // The on-device engine already supplies one complete Buffer.
  if (chunks.length === 1 && Buffer.isBuffer(chunks[0])) return chunks[0];
  return Buffer.concat(chunks);
}

// Closing with pending writes can reset the connection before clients receive
// a rejection. Discard in-flight bytes without buffering or parsing them. Never
// wait indefinitely for a slow or unfinished upload, or reuse its connection.
function discardRejectedUpload(req, res) {
  if (!req.resume || req.complete || req.destroyed ||
      !(Number(req.headers['content-length']) > 0 || req.headers['transfer-encoding'])) return;
  res.setHeader('Connection', 'close');
  return new Promise((resolve) => {
    const timer = setTimeout(done, 200);
    function done() {
      clearTimeout(timer);
      req.off('end', done);
      req.off('close', done);
      resolve();
    }
    req.once('end', done);
    req.once('close', done);
    req.resume();
  });
}

// bodies past this are compressed on the thread pool: gzip of a few MB (an export, the TV showcase
// of a big library) would otherwise hold every other request for tens of milliseconds
const ASYNC_GZIP_BYTES = 64 * 1024;

function sendJson(req, res, status, data) {
  const body = Buffer.from(data instanceof JsonText ? data.text : JSON.stringify(data));
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  const send = (b) => { headers['Content-Length'] = b.length; res.writeHead(status, headers); res.end(b); };
  if (body.length <= 1024 || !acceptsEncoding(req.headers['accept-encoding'], 'gzip')) return send(body);
  headers['Content-Encoding'] = 'gzip';
  if (body.length < ASYNC_GZIP_BYTES) return send(zlib.gzipSync(body, { level: 5 }));
  return gzip(body, { level: 5 }).then(send, () => { delete headers['Content-Encoding']; send(body); });
}

export const DEFAULT_PORT = BRAND.port;

// Local names nobody outside the network can point at this server: mDNS (.local), what home
// routers hand out (.lan, .home, .localdomain, .fritz.box), and the reserved private-use ones
const LOCAL_SUFFIXES = ['localhost', 'local', 'lan', 'home', 'home.arpa', 'internal', 'localdomain', 'fritz.box'];

/** The name in a Host header, lower case, without port, brackets or a trailing dot ('' when none). */
export function hostName(header) {
  let h = String(header || '').trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(1, h.indexOf(']') > 0 ? h.indexOf(']') : undefined); // [::1]:7720
  if (h.indexOf(':') === h.lastIndexOf(':')) h = h.replace(/:\d*$/, ''); // one colon: a port (more: a bare IPv6 address)
  return h.replace(/\.$/, '');
}

/**
 * DNS rebinding: a site whose name is pointed at this server's address after its page loaded is
 * the same site to the browser, so its script could read and change everything an instance
 * without a password serves. Its requests still carry its own name in Host, so such an instance
 * only answers to names an outsider cannot point here: IP addresses, single-label names (tower,
 * a container's name), localhost and local domains, the host of VESTIGO_CORS_ORIGIN, and the
 * names in VESTIGO_ALLOWED_HOSTS (comma separated; ".example.com" also allows its subdomains,
 * "*" allows any name). A request without a Host header (no browser sends one) is allowed.
 */
export function hostAllowed(header, { allowed = env('ALLOWED_HOSTS', ''), cors = env('CORS_ORIGIN') } = {}) {
  const h = hostName(header);
  if (!h || net.isIP(h) || !h.includes('.')) return true;
  if (LOCAL_SUFFIXES.some((s) => h === s || h.endsWith(`.${s}`))) return true;
  try { if (cors && new URL(cors).hostname.toLowerCase().replace(/^\[|\]$/g, '') === h) return true; } catch { /* not a URL */ }
  for (let a of String(allowed || '').toLowerCase().split(/[\s,]+/)) {
    if (a.includes('://')) { try { a = new URL(a).host; } catch { /* kept as written */ } } // a pasted address
    if (a.startsWith('*.')) a = a.slice(1); // *.example.com reads as .example.com
    if (a === '*') return true;
    if (!a) continue;
    if (a.startsWith('.') ? h === a.slice(1) || h.endsWith(a) : h === hostName(a)) return true;
  }
  return false;
}

/**
 * dbFile: undefined = from the environment and the data folder (resolveDbFile).
 * password: undefined = VESTIGO_PASSWORD / PLAYTRACKER_PASSWORD; passwordEnv names the variable a given one stands for.
 */
export function createApp({ dbFile, password, passwordEnv, log: rawLog, scheduler = true, runtime = 'server', platforms = null, answersFile = null, memberLibrary = false, pairings = new Map(), dev = process.env.NODE_ENV === 'development' } = {}) {
  const log = rawLog ? asLogger(rawLog) : createLogger();
  if (password === undefined) { password = env('PASSWORD'); passwordEnv ??= envSource('PASSWORD'); }
  dbFile ??= resolveDbFile({ log: log.scoped('db') });
  if (!memberLibrary && runtime === 'server' && dbFile !== ':memory:' &&
      fs.existsSync(dbFile+'.household/members.db') && !fs.statSync(dbFile,{throwIfNoEntry:false})?.size) {
    throw new Error('Original household library unavailable. Restore the data folder before starting.');
  }
  const privateBackups = memberLibrary ? memberBackupDir(dbFile) ?? undefined : undefined;
  backupBeforeUpgrade(dbFile, SCHEMA_VERSION, log.scoped('backup'), privateBackups, { required: runtime === 'server', once: runtime === 'server' ? [OLD_TIMES, MEMORIES_SPREAD, PAGES_JOINED] : [] });
  const db = openDb(dbFile, { version: codeId });
  log.attachDb(db);
  // answersFile: keep the slow answers between launches (the iOS engine starts afresh on every open)
  let answers = null;
  if (answersFile && dbFile !== ':memory:' && trackLibraryState(db)) {
    // (on the iPhone, a connection whose writes are not the library's: they never mark it for iCloud)
    answers = new Answers({ db, file: answersFile, code: codeId(), open: (f) => new DatabaseSync(f, runtime === 'ios' ? { uncounted: true } : {}) });
    if (answers.ok) keepAnswers(db, answers); else answers = null;
  }
  // On the iPhone the library is already kept in iCloud: daily copies of it (each with its sign-ins)
  // only took room and held up the engine while they were made. Off unless turned on (IOS-11).
  const settings = new Settings(db, runtime === 'ios' ? { backup_mode: 'off' } : null);
  const sync = new SyncService({ db, settings, log, onDevice: runtime === 'ios' });
  const gameStats = new GameStats({ db, sync, log: log.scoped('game-stats') });
  // accounts linked twice before Connect sent one request at a time (audit WEB-2): folded into one,
  // once, as a fix in Recent fixes (undoable there)
  if (!settings.get('accounts_folded')) {
    try { foldDuplicateAccounts(db, { log: log.scoped('accounts') }); settings.set({ accounts_folded: true }); } catch (e) { log.warn?.(`Folding accounts linked twice failed: ${e.message}`); }
  }
  // times saved under older rules (sessions longer than their times, playthroughs re-dated in one place only), once
  try {
    const old = fixOldTimes(db);
    if (old.sessions || old.plays) log.info?.(`Put right the times of ${old.sessions} older sessions and ${old.plays} playthroughs`);
  } catch (e) { log.warn?.(`Looking through older times failed: ${e.message}`); }
  // plays remembered under the rules before 1.3.0 take the dates the same answer gets now, once
  try { spreadOldMemories(db, settings.all()); } catch (e) { log.warn?.(`Spreading remembered plays again failed: ${e.message}`); }
  // games saved twice, once for each console, before 1.3.2: on one page, once, each with its own Undo
  try {
    const joined = joinSplitPages(db, log);
    if (joined) log.info?.(`Joined ${joined} ${joined === 1 ? 'page' : 'pages'} that held one game on another console`);
  } catch (e) { log.warn?.(`Joining the pages of one game failed: ${e.message}`); }
  const backups = new Backups({ db, dbFile, settings, log: log.scoped('backup'), compress: runtime === 'server' });
  if (privateBackups) backups.dir = privateBackups;
  const weekly = new WeeklySummary({ db, settings, log: log.scoped('webhook'), send: (url, summary, text) => { const f = withFacts(db, summary, text, { weekStartsOn: settings.get('week_starts_on') }); return sendSummary(url, f.summary, f.text, coversFrom(db)); } });
  const alerts = new Alerts({ db, settings, log: log.scoped('webhook') });
  // lengths IGDB gave that cannot be right, stored before the rule that leaves them out
  try { tidyTimes(db); } catch (e) { log.warn?.(`Checking the times to beat failed: ${e.message}`); }
  const igdb = new Igdb({ db, settings, log: log.scoped('igdb') });
  const steamReviews = new SteamReviews({ db, settings, log: log.scoped('steam-reviews'), igdb });
  const steamTags = new SteamTags({ db, settings, log: log.scoped('steam-tags'), reviews: steamReviews });
  const yamtrack = new YamtrackSync({ db, settings, log: log.scoped('yamtrack') });
  const gametrack = new GameTrackProfile({ db, settings, log: log.scoped('gametrack') });
  const reporting = new Reporting({ db, settings, log: log.scoped('reporting'), runtime, playing: () => { const live = sync.nowPlaying(); const timed = timerPlaying(db, live); return timed ? [...live, timed] : live; } });
  sync.onPresence = () => reporting.presence();
  sync.onSynced = (result) => { if (result) { yamtrack.kick(); reporting.kick(); gametrack.kick(); } };
  const auth = new Auth({ db, settings, envPassword: password, envName: passwordEnv });
  const router = new Router();
  const http_ = { requests: 0, errors: 0, client_errors: 0, started_at: Date.now(), slow: 0 };
  // runtime: 'server' (Docker, Unraid, node) or 'ios' (the iOS app's on-device engine, src/embedded.js):
  // the UI hides what only a server has (a password, API tokens, metrics, the backups folder)
  // An optional packaging file must never prevent startup or affect the on-device engine.
  let releases;
  if (runtime === 'server') {
    let template = '';
    try { template = fs.readFileSync(path.join(__dirname, '..', 'unraid', 'vestigo.xml'), 'utf8'); }
    catch { /* A minimal source install can still check GitHub on request. */ }
    releases = serverReleases(pkg.version, template);
  }
  const app = { releases, memberLibrary, pairings, db, dbFile, settings, sync, gameStats, backups, weekly, alerts, igdb, steamReviews, steamTags, yamtrack, gametrack, reporting, auth, log, version: pkg.version, revision: REVISION, router, http: http_, runtime, platforms, rebuildRollups: () => rebuildRollups(db) };
  const apiLog = log.scoped('api');
  const t0 = Date.now();
  const rollupLog = log.scoped('rollup');
  const rolled = ensureRollupTimezone(db, settings, rollupLog);
  if (rolled > 1000) rollupLog.info(`Indexed ${rolled} sessions in ${Date.now() - t0}ms`);
  registerRoutes(router, app);
  registerCaptures(router, app);
  router.get('/api/openapi.json', () => router.openapi({ title: `${BRAND.name} API`, version: pkg.version, description: `${BRAND.fullName} — ${BRAND.about}` }), { summary: 'OpenAPI document', public: true, hidden: true });
  const serveStatic = staticServer(PUBLIC_DIR, { dev });
  const trustProxy = env('SECURE_COOKIE') === 'true';

  // a name refused by hostAllowed (only checked while there is no password: a cookie never
  // reaches a rebound name, so a password already stops the attack); each is logged once
  const refusedHosts = new Set();
  /** An answer the helper on a PC can tell is Vestigo's own. */
  const answerPc = (req, res, pc, status, data) => {
    const text = JSON.stringify(data);
    res.setHeader('X-Vestigo-Signature', auth.signPc(pc, status, text));
    return sendJson(req, res, status, new JsonText(text));
  };
  const refuseHost = (req, res, json) => {
    const host = hostName(req.headers.host);
    const name = envSource('ALLOWED_HOSTS') || `${BRAND.envPrefixes[0]}ALLOWED_HOSTS`;
    if (!refusedHosts.has(host) && refusedHosts.size < 100) {
      refusedHosts.add(host);
      apiLog.warn(`Refused requests for "${host}": with no password set, ${BRAND.name} only answers to IP addresses, localhost and local names (protection against DNS rebinding). If this is how you reach it (a reverse proxy with its own domain), add it to ${name} (${name}=${host}), or set a password.`);
    }
    const msg = `"${host}" is not an allowed address for this ${BRAND.name}: without a password it only answers to IP addresses, localhost and local names. Add it to ${name}, or set a password.`;
    if (json) return sendJson(req, res, 403, { error: msg });
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(msg);
  };

  // the slow reads asked for lately, asked again once a change has settled (see services/prepare.js)
  const prepare = new Prepare({ db, router, log: log.scoped('api'), warm: [(d) => warmGameStory(d)] });
  const giveBack = new GiveBack({ log: log.scoped('api'), idle: () => !prepare.busy && !prepare.running && !sync.running.size, lastRequest: () => prepare.lastRequest });
  app.prepare = prepare;
  let household;
  const handler = async (req, res, grant) => {
    prepare.begin();
    try { return await answer(req, res, grant); } catch (err) {
      // (outside /api/, which answers for itself: a page, a private link, the metrics.) Said as an error, or the
      // app that asked waits for ever; the address is not logged, since a private link's is its key
      http_.errors++;
      apiLog.error(`${req.method} request failed: ${err.message}`, err);
      if (res.headersSent) return res.destroy();
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      return res.end('Internal error');
    } finally { prepare.end(); }
  };
  const answer = async (req, res, grant) => {
    let url;
    // a request target that is not a URL ("//[") is the client's error, not a server one
    try { url = new URL(req.url, 'http://localhost'); } catch { res.writeHead(400, { 'Content-Type': 'text/plain' }); return res.end('Bad request'); }
    const pathname = url.pathname;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    const wrongHost = !auth.enabled() && !hostAllowed(req.headers.host);
    const householdAction = /^\/api\/v1\/household\/[^/]+\/?$/.test(pathname);
    const isMcp = runtime === 'server' && /^\/mcp\/?$/.test(pathname);
    const enabled = !!household?.store;
    if (householdAction) res.setHeader('X-Vestigo-Household','1');
    if (enabled && req.method !== 'OPTIONS' && /^\/(api\/|metrics$|calendar\/|sheet\/|mcp\/?$)/.test(pathname)) {
      res.setHeader('X-Vestigo-Household', '1');
      const name = pathname.replace(/\/$/, '');
      const cookies = parseCookies(req.headers.cookie);
      const token = keyGiven(req, url.searchParams.get('api_key'));
      if (!token && name === '/api/v1/auth/status' && ['GET','HEAD'].includes(req.method)) {
        return sendJson(req, res, 200, household.status(cookies));
      }
      if (name === '/api/v1/auth/login' || name === '/api/v1/auth/password') {
        return sendJson(req, res, 403, { error:'Use your personal household sign-in.' });
      }
      const pairing = name === '/api/v1/pair' || (req.method === 'GET' && /^\/api\/v1\/pair\/[^/]+$/.test(name));
      if (!householdAction && !pairing && name !== '/api/v1/auth/logout' && name !== '/api/v1/health' && name !== '/api/openapi.json') {
        try { grant = household.select(req, url, cookies); }
        catch (err) {
          if (isMcp && err.status === 401) res.setHeader('WWW-Authenticate', `Bearer realm="${BRAND.name}"`);
          await discardRejectedUpload(req, res);
          return sendJson(req, res, err.status || 503, { error:err.status ? err.message : 'Library unavailable.' });
        }
        if (grant.app !== app) return grant.app.dispatch(req, res, grant);
      }
    }

    // Check again immediately before committing headers, including delayed
    // gzip, file and streaming replies. Do not send a partial private answer.
    if (grant || (household && !enabled && !householdAction && (pathname.startsWith('/api/') || isMcp))) {
      const write = res.writeHead;
      res.writeHead = function (...args) {
        if (grant ? !grant.valid() : household.store) { res.destroy(); return res; }
        return write.apply(this, args);
      };
    }

    if (pathname === '/metrics') return metrics(req, res, url, wrongHost, grant);
    if (pathname.startsWith('/calendar/')) return calendar(req, res, pathname);
    if (pathname.startsWith('/sheet/')) return sheet(req, res, pathname);
    if (isMcp) return mcp(req, res, grant);
    // (an MCP app refused its key looks here for a sign-in page: there is none, and the app's own page is no answer)
    if (/^\/\.well-known\/(oauth-|openid-configuration)/.test(pathname)) return sendJson(req, res, 404, { error: 'Not found' });
    if (!pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (wrongHost) return refuseHost(req, res, false);
      if (!(await serveStatic(req, res, pathname, url.searchParams.get('v')))) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); }
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders());
      return res.end();
    }
    for (const [k, v] of Object.entries(corsHeaders())) res.setHeader(k, v);

    let m;
    try { m = router.match(req.method, pathname); } catch { return sendJson(req, res, 400, { error: 'Malformed URL' }); }
    if (!m) return sendJson(req, res, 404, { error: 'Not found' });
    if (m.methodNotAllowed) { res.setHeader('Allow', m.allow.join(', ')); return sendJson(req, res, 405, { error: 'Method not allowed' }); }
    const cookies = parseCookies(req.headers.cookie);
    const who = grant?.who || auth.identify(req, cookies, url);
    if (!who.ok && !m.route.doc.public) {
      await discardRejectedUpload(req, res);
      // (a signed "no": only then does the helper on the PC remove itself)
      if (who.pc && pathname === HELPER_PATH) return answerPc(req, res, who.pc, 410, { error: 'This PC was disconnected in Vestigo', details: { code: 'key_ended' } });
      return sendJson(req, res, 401, { error: 'Unauthorized' });
    }
    // a read-only token (a TV, a dashboard) reads stats and the library, and nothing else
    if (who.via === 'token' && who.scope === 'read' && !readOnlyAllowed(req.method, pathname)) return sendJson(req, res, 403, { error: 'This token can only read stats' });
    if (who.via === 'token' && who.scope === 'home' && !homeAllowed(req.method, pathname)) return sendJson(req, res, 403, { error: 'This key is for Home Assistant only' });
    if (who.via === 'token' && who.scope === 'helper' && pathname !== HELPER_PATH) return sendJson(req, res, 403, { error: 'This key is for Vestigo PC Game Tool only' });
    // an API token is no browser's (a rebound page has none); the health check tells nothing
    if (wrongHost && who.via !== 'token' && pathname !== '/api/v1/health') return refuseHost(req, res, true);
    // CSRF: browser writes (cookie login, or an instance without a password) must come from our
    // own origin or the configured CORS origin. Token requests are not sent by browsers on their own.
    if (who.via !== 'token' && !['GET', 'HEAD'].includes(req.method) && req.headers.origin) {
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      let originHost = null;
      try { originHost = new URL(req.headers.origin).host; } catch { /* "null" or garbage */ }
      const cors = env('CORS_ORIGIN');
      const allowed = cors && req.headers.origin === cors;
      if (originHost !== host && !allowed) return sendJson(req, res, 403, { error: 'Cross-origin request blocked' });
    }
    // SEC-7: a write with no Origin (older browsers) is still refused when the browser says it came
    // from another site
    if (who.via !== 'token' && !['GET', 'HEAD'].includes(req.method) && !req.headers.origin && req.headers['sec-fetch-site'] === 'cross-site' && !env('CORS_ORIGIN')) {
      return sendJson(req, res, 403, { error: 'Cross-origin request blocked' });
    }

    ensureRollupTimezone(db, settings, rollupLog); // no-op unless sessions changed outside a request (cheap queue check), or the time zone did
    let sent = false;
    const ctx = {
      req, res, params: m.params, query: Object.fromEntries(url.searchParams), cookies, auth: who, body: {}, rawBody: '', rawType: null,
      setCookie(name, value, maxAge) {
        const add = householdAction ? 'appendHeader' : 'setHeader';
        const age = maxAge == null ? '' : '; Max-Age=' + maxAge;
        res[add]('Set-Cookie', `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax${age}${trustProxy ? '; Secure' : ''}`);
      },
      stream(status, type, headers = {}) {
        sent = true;
        res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
      },
      sendRaw(status, body, type, headers = {}) {
        sent = true;
        res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
        res.end(body);
      },
      // between the parts of a long answer, others go first (the phone's own engine has only itself to serve)
      pause: runtime === 'server' ? prepare.holdBack() : undefined,
    };
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'DELETE') {
        // big bodies only where they belong (imports), and never before authentication
        const buf = await readBody(req, m.route.doc.bigBody ? 256 * 1024 * 1024 : m.route.doc.public ? 64 * 1024 : 4 * 1024 * 1024);
        if (who.pc && !auth.acceptPc(who.pc, buf)) throw new HttpError(401, 'This message was changed on its way, or came a second time.');
        ctx.rawBuffer = buf; // binary uploads (ZIP exports)
        const raw = m.route.doc.binary ? '' : buf.toString('utf8');
        const type = String(req.headers['content-type'] || '');
        // text bodies (CSV imports, license lists) stay in rawBody; body is always an object, so a
        // route reading c.body.x never meets a string
        if (/csv|text\/plain/.test(type)) { ctx.rawType = 'csv'; ctx.rawBody = raw; }
        else if (raw.trim()) {
          try { ctx.body = JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid JSON body'); }
        }
        if (ctx.body === null || typeof ctx.body !== 'object') ctx.body = {};
        // Import confirmation compares the exact bytes. Ordinary JSON handlers
        // only need the parsed object once authentication has finished.
        if (!m.route.doc.bigBody && !m.route.doc.binary) ctx.rawBuffer = undefined;
      }
      // A switch or revocation can happen while the request body is arriving.
      // Recheck the library before any route preparation or handler runs.
      if (grant && !grant.valid()) throw new HttpError(401, 'Access ended.');
      if (!enabled && household?.store && !householdAction) throw new HttpError(401, 'Unlock your library.');
      if (enabled && m.route.path === '/api/v1/auth/logout') {
        household.logout(ctx);
        return sendJson(req, res, 200, {ok:true});
      }
      const t = Date.now();
      http_.requests++;
      if (req.method === 'GET') roomFor(db, pathname);
      const out = await m.route.handler(ctx);
      if (req.method !== 'GET') flushRollups(db);
      if (!sent && who.pc) answerPc(req, res, who.pc, 200, out);
      else if (!sent) sendJson(req, res, 200, out ?? { ok: true });
      const ms = Date.now() - t;
      if (req.method === 'GET' && !sent) prepare.note(pathname + url.search, ms);
      if (ms > 3000) {
        http_.slow++;
        const q = new URLSearchParams(url.search);
        q.delete('api_key'); // never log credentials
        apiLog.warn(`Slow request ${req.method} ${pathname} took ${ms}ms`, { query: q.toString() || undefined });
      }
      else if (process.env.LOG_REQUESTS === 'true') apiLog.info(`${req.method} ${pathname} ${ms}ms`);
    } catch (error) {
      // a body's { "toString": 1 } where text or a number belongs: JavaScript refuses to read it as either.
      // The sender's slip, like any other value of the wrong kind
      const unreadable = error instanceof TypeError && error.message === 'Cannot convert object to primitive value' && req.method !== 'GET' && Object.keys(ctx.body).length > 0;
      const err = unreadable ? new HttpError(400, 'A value in this request is of the wrong kind.') : fullDisk(error);
      const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
      // an upload its sender gave up on (the tab closed, the network dropped) is no fault of the server's
      if (req.destroyed && !req.complete) {
        http_.client_errors++;
        apiLog.debug(`${req.method} ${pathname}: the upload was cut off`);
      } else if (status >= 500) {
        http_.errors++;
        // 502 = upstream platform failure (already logged by the sync service)
        if (status !== 502) apiLog.error(`${req.method} ${pathname} failed: ${err.message}`, err);
      } else http_.client_errors++;
      if (!sent && !res.headersSent) {
        if (status === 413) {
          res.setHeader('Connection', 'close');
          await discardRejectedUpload(req, res);
        }
        sendJson(req, res, status, { error: err.message || 'Internal error', details: err.details, ...(err.body || {}) });
      } else if (!res.writableEnded) res.destroy(); // a stream cut short must not look complete
    }
  };

  // the private calendar link (Settings › API tokens): the secret in the address is the whole key, so a
  // calendar app needs no sign-in, and a wrong or revoked one learns nothing. Never logged.
  function calendar(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
    const token = /^\/calendar\/([\w-]{32})\.ics$/.exec(pathname)?.[1];
    const shows = token && auth.calendarLink(token);
    if (!shows) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    const feed = shows === 'calendar-releases' ? releasesFeed(db) : calendarFeed(db);
    res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="vestigo.ics"', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
    return res.end(feed);
  }

  // the private spreadsheet link, on the same terms
  function sheet(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
    const token = /^\/sheet\/([\w-]{32})\.csv$/.exec(pathname)?.[1];
    const shows = token && auth.sheetLink(token);
    if (!shows) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    const table = shows === 'sheet-plays' ? playsSheet(db) : gamesSheet(db);
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'inline; filename="vestigo.csv"', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
    return res.end(table);
  }

  // the MCP endpoint (api/mcp.js): an assistant or editor asks this library, with a key made for it
  async function mcp(req, res, grant) {
    const cors = corsHeaders();
    if (cors['Access-Control-Allow-Headers']) cors['Access-Control-Allow-Headers'] += ', MCP-Protocol-Version, Mcp-Method, Mcp-Name';
    for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
    const refuse = async (status, message) => {
      http_.client_errors++;
      await discardRejectedUpload(req, res);
      return sendJson(req, res, status, { error: message });
    };
    // a web page has no business here unless it is this server's own or the one allowed (DNS rebinding)
    if (req.headers.origin && req.headers.origin !== env('CORS_ORIGIN')) {
      let from = null;
      try { from = new URL(req.headers.origin).host; } catch { /* "null" or garbage */ }
      if (!from || from !== (req.headers['x-forwarded-host'] || req.headers.host)) return refuse(403, 'Cross-origin request blocked');
    }
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return refuse(405, `This address is for apps that speak MCP. Make a key for one in ${BRAND.name} under Settings › TV, calendar & API tokens.`); }
    const unknown = () => { res.setHeader('WWW-Authenticate', `Bearer realm="${BRAND.name}"`); return refuse(401, `Send a key made in ${BRAND.name} under Settings › TV, calendar & API tokens › MCP key, as Authorization: Bearer.`); };
    if (!auth.mcpKey(req)) return unknown();
    let text;
    try { text = (await readBody(req, MCP_BODY_LIMIT)).toString('utf8'); } catch (err) {
      if (err.status !== 413) return res.destroy(); // (cut off by its sender)
      res.setHeader('Connection', 'close');
      return refuse(413, err.message);
    }
    // (it can end while the body arrives)
    const key = auth.mcpKey(req);
    if (!key || (grant && !grant.valid()) || (!grant && household?.store)) return unknown();
    ensureRollupTimezone(db, settings, rollupLog);
    http_.requests++;
    const out = await mcpAnswer(text, {
      headers: req.headers, version: pkg.version, tools: { app, router, write: key.scope === 'mcp-write', pause: prepare.holdBack() },
      failed: (err) => { http_.errors++; apiLog.error(`MCP request failed: ${err.message}`, err); },
    });
    if (out.body) return sendJson(req, res, out.status, out.body);
    res.writeHead(out.status, { 'Cache-Control': 'no-store' });
    return res.end();
  }

  function corsHeaders() {
    const origin = env('CORS_ORIGIN');
    if (!origin) return {};
    return { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-API-Key', 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS' };
  }

  function metrics(req, res, url, wrongHost, grant) {
    const who = grant?.who || auth.identify(req, parseCookies(req.headers.cookie), url);
    if (who.via === 'token' && (who.scope === 'helper' || (grant && !['full', 'read'].includes(who.scope)))) { res.writeHead(403); return res.end('Forbidden'); }
    if (!who.ok) { res.writeHead(401); return res.end('Unauthorized'); }
    if (wrongHost && who.via !== 'token') return refuseHost(req, res, false);
    const l = lifetime(db);
    const accounts = db.prepare('SELECT id, platform, name, last_sync_at, last_status FROM accounts').all();
    const series = (p) => [
      `# HELP ${p}_playtime_minutes_total Lifetime playtime in minutes`, `# TYPE ${p}_playtime_minutes_total gauge`,
      `${p}_playtime_minutes_total ${l.total_minutes}`,
      ...l.platforms.map((x) => `${p}_playtime_minutes{platform="${x.platform}"} ${x.minutes}`),
      `# TYPE ${p}_tracked_minutes_total gauge`, `${p}_tracked_minutes_total ${l.tracked_minutes}`,
      `# TYPE ${p}_sessions_total gauge`, `${p}_sessions_total ${l.sessions}`,
      `# TYPE ${p}_games_total gauge`, `${p}_games_total ${l.games}`,
      `# TYPE ${p}_account_last_sync_seconds gauge`,
      ...accounts.map((a) => `${p}_account_last_sync_seconds{id="${a.id}",platform="${a.platform}",status="${a.last_status || 'never'}"} ${Math.floor((a.last_sync_at || 0) / 1000)}`),
    ];
    res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4' });
    // the same series under the old playtracker_ names, so existing dashboards keep working (deprecated, kept until 2.0)
    res.end(BRAND.metricsPrefixes.flatMap((p) => series(p)).join('\n') + '\n');
  }

  const server = http.createServer((req, res) => {
    handler(req, res).catch((err) => {
      apiLog.error('Unhandled request error', err);
      if (!res.headersSent) { res.writeHead(500); res.end(); }
    });
  });
  server.on('clientError', (err, socket) => { socket.destroy(); });
  // Node hangs up on a browser that was quiet for 5 seconds. While a slow machine worked on a long answer, a
  // request could already be waiting on such a connection: it was cut off instead of answered.
  server.keepAliveTimeout = 75_000;
  app.dispatch = handler;
  let running;
  const schedule = on => {
    if (running === on) return;
    if (!on) {
      // The original database stays open after ownership moves. Outstanding
      // work must stay invalid even if the member resumes immediately.
      libraryReplaced(db);
      sync.stop();
      sync.running.clear();
      sync.libraryRestored();
      for (const {id} of db.prepare('SELECT id FROM accounts').all()) {
        sync.generation.set(id,(sync.generation.get(id) || 0)+1);
      }
    } else if (running === false) {
      sync.closed = sync.stopping = false;
      reporting.stopped = igdb.stopped = steamReviews.stopped = steamTags.stopped = false;
    }
    running = on;
    if (!scheduler) return;
    for (const job of [sync, backups, weekly, alerts, igdb, steamReviews, steamTags, prepare, reporting, gametrack, ...(runtime === 'server' ? [yamtrack, giveBack] : [])]) {
      if (on) job.start(); else if (job!==sync) job.stop();
    }
  };
  if (runtime === 'server' && !memberLibrary) {
    try {
      household = new Household(app, file => createApp({
        dbFile:file, password:crypto.randomBytes(32).toString('hex'), memberLibrary:true,
        pairings, scheduler, dev, platforms, log:createLogger({ quiet:true, file:'' }),
      }), schedule);
    } catch (err) {
      log.detachDb();
      if (answers) { keepAnswers(db, null); answers.close(); }
      db.close();
      throw err;
    }
    router.post('/api/v1/household/:action', c => household.manage(c), {
      public:true, hidden:true, summary:'Manage this local household',
    });
  }
  schedule(!household?.originalPaused);
  let closed = false;
  return {
    server, app,
    warm: serveStatic.warm, // reads the page's files ahead of the first visit
    handler, // (req, res) without a socket: the iOS app's engine calls it directly (src/embedded.js)
    close: () => {
      if (closed) return;
      closed = true;
      household?.close();
      sync.stop();
      prepare.stop();
      giveBack.stop();
      backups.stop();
      weekly.stop();
      alerts.stop();
      igdb.stop();
      steamReviews.stop();
      steamTags.stop();
      yamtrack.stop();
      gametrack.stop();
      reporting.stop();
      server.close();
      log.detachDb();
      if (answers) { keepAnswers(db, null); answers.close(); }
      let checkWeekly = false;
      try { checkWeekly = settings.get('library_check') === 'weekly'; } catch { /* already closed */ }
      try { db.close(); } catch { /* already closed */ }
      noteLeft(db, dbFile, codeId, checkWeekly);
    },
    // (the iPhone's app put away: iOS may end it there)
    putAway: () => { if (!closed) noteLeft(db, dbFile, codeId, settings.get('library_check') === 'weekly'); },
  };
}

/**
 * Running as root in a container (Unraid default): make the data dir owned by PUID:PGID,
 * then drop privileges - no external tools (gosu/su-exec) needed.
 */
/** Files already in the data folder (an older version made them 0644) get `mode` (best effort). */
export function tightenModes(dir, mode, log) {
  const walk = (d, depth) => {
    let names; try { names = fs.readdirSync(d); } catch { return; }
    for (const n of names) {
      const p = path.join(d, n);
      let st; try { st = fs.lstatSync(p); } catch { continue; }
      if (st.isDirectory() && depth < 1) { try { fs.chmodSync(p, mode | ((mode >> 2) & 0o111)); } catch { /* */ } walk(p, depth + 1); }
      else if (st.isFile() && /\.(db|db-wal|db-shm|log|log\.1)$/.test(n) && (st.mode & 0o777) !== mode) {
        try { fs.chmodSync(p, mode); } catch (err) { log?.debug?.(`chmod ${p}: ${err.message}`); }
      }
    }
  };
  walk(dir, 0);
}

export function prepareDataDir(dir, log) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch (err) {
    log.error(`Cannot create data directory ${dir}: ${err.message}`);
    process.exit(1);
  }
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  const uid = Number(process.env.PUID);
  const gid = Number(process.env.PGID);
  if (isRoot && Number.isInteger(uid) && Number.isInteger(gid) && process.env.PUID !== '0') {
    // lstat, never following a link: a link in the data folder must not hand its target (or, with a
    // loop, recurse forever); the link itself is re-owned, what it points at is not
    const chownTree = (p) => {
      let st;
      try { st = fs.lstatSync(p); } catch { return; }
      try { fs.lchownSync(p, uid, gid); } catch { /* best effort (e.g. NFS) */ }
      if (st.isDirectory()) for (const f of fs.readdirSync(p)) chownTree(path.join(p, f));
    };
    // (the data folder itself may be a link to where the data lives: that one is followed)
    let root = dir;
    try { root = fs.realpathSync(dir); } catch { /* kept as given */ }
    chownTree(root);
    try {
      // root's supplementary groups (root, disk, wheel, ...) go too: setgid/setuid leave them
      process.setgroups?.([gid]);
      process.setgid(gid);
      process.setuid(uid);
      log.info(`Running as uid ${uid} / gid ${gid}`);
    } catch (err) {
      // (a container started with its capabilities dropped cannot switch, and ran like this before)
      log.warn(`Could not switch to PUID ${uid} / PGID ${gid} (${err.message}); continuing as root. Set PUID=0 to run as root on purpose.`);
    }
  }
  try { fs.accessSync(dir, fs.constants.W_OK); } catch {
    log.error(`Data directory ${dir} is not writable by uid ${process.getuid?.()}. Fix the host folder permissions or set PUID/PGID (Unraid: 99/100).`);
    process.exit(1);
  }
}

/** Listen on the preferred port; when it's taken (host networking) try the next ones. */
export function listen(server, port, log, { attempts = 20, host = '0.0.0.0' } = {}) {
  return new Promise((resolve, reject) => {
    let p = port;
    const tryListen = () => {
      server.once('error', onError);
      server.listen(p, host, () => { server.off('error', onError); resolve(p); });
    };
    const onError = (err) => {
      if (err.code === 'EADDRINUSE' && env('PORT_FALLBACK') !== 'false' && p < port + attempts) {
        log.warn(`Port ${p} is already in use, trying ${p + 1}`);
        p++;
        tryListen();
      } else reject(err);
    };
    tryListen();
  });
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const log = createLogger();
  process.on('uncaughtException', (err) => {
    log.error('Uncaught exception - exiting so the container restarts cleanly', err);
    setTimeout(() => process.exit(1), 200);
  });
  process.on('unhandledRejection', (err) => log.error('Unhandled promise rejection', err instanceof Error ? err : new Error(String(err))));
  process.on('warning', (w) => { if (w.name !== 'ExperimentalWarning') log.warn(`Node warning: ${w.message}`); });

  const port = Number(process.env.PORT || env('PORT') || DEFAULT_PORT);
  // SEC-2: the database, its backups and the log hold platform sign-ins: readable by this user only
  // (VESTIGO_UMASK, e.g. 027, to let a group read backups on a share)
  const mask = /^[0-7]{3,4}$/.test(String(env('UMASK') || '')) ? parseInt(env('UMASK'), 8) : 0o077;
  process.umask(mask);
  prepareDataDir(dataDir(), log);
  tightenModes(dataDir(), 0o666 & ~mask, log);
  let instance;
  try {
    // the slow answers (milestones, legends, the TV showcase) kept beside the library, so the first
    // load after a restart or an update of the image is not seconds on a big library (ENGINE-10).
    // VESTIGO_KEEP_ANSWERS=false turns it off.
    const dbFile = resolveDbFile({ log: log.scoped('db') });
    const keep = String(env('KEEP_ANSWERS', 'true')).toLowerCase() !== 'false';
    instance = createApp({ log, dbFile, answersFile: keep ? `${dbFile}.answers` : null });
  } catch (err) {
    log.error('Failed to start (database could not be opened or migrated)', err);
    process.exit(1);
  }
  listen(instance.server, port, log).then((actual) => {
    const tz = zoneName();
    log.info(`${BRAND.name} ${pkg.version}${REVISION ? ` (${REVISION})` : ''} ready on port ${actual} (TZ=${tz}, db=${instance.app.dbFile})`);
    for (const ip of lanAddresses()) log.info(`  → http://${ip}:${actual}`);
    instance.warm().catch(() => { /* read when it is asked for */ });
    if (tz === 'UTC' && !process.env.TZ) log.warn('TZ is not set - daily stats use UTC. Set the TZ variable (e.g. America/New_York).');
    const unknown = unknownZone();
    if (unknown) log.warn(`TZ "${unknown}" was not applied - daily stats use ${tz}. Use a name such as America/New_York.`);
    // Bonjour, so the iPhone app finds this server on the home network (needs host networking)
    if (env('MDNS') !== 'false') {
      import('./services/mdns.js').then(({ advertise }) => { instance.mdns = advertise({ port: actual, version: pkg.version, log }); })
        .catch((err) => log.warn(`Bonjour advertising is off: ${err.message}`));
    }
  }).catch((err) => {
    log.error(`Could not listen on port ${port}: ${err.message}`);
    process.exit(1);
  });
  const shutdown = (sig) => { log.info(`${sig} received, shutting down`); instance.mdns?.close(); instance.close(); setTimeout(() => process.exit(0), 300); };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
