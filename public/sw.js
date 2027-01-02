// Offline shell: static assets revalidated (cached as fallback), API network-first with a cached fallback.
// A new VERSION makes `activate` delete every other cache (e.g. the pre-rename 'pt-v1').
// Every SHELL file must exist: one failed request fails the whole install.
self.importScripts('/offline-edits.js');
const gameRequest = globalThis.vestigoGameRequests();
// A page may issue a PATCH as soon as a GET resolves, even while the worker
// is copying that GET for offline use. Track received responses only. Never
// wait for an outstanding network read or hold up rendering the library.
const savingGames = new Set();
async function finishGameCopies() {
  if (!savingGames.size) return;
  let timer;
  try {
    await Promise.race([
      Promise.allSettled([...savingGames]),
      new Promise(resolve => { timer = setTimeout(resolve, 1000); }),
    ]);
  } finally { clearTimeout(timer); }
}
const VERSION = 'vestigo-v2';
const SHELL = ['/', '/household.css', '/household.js', '/household-qr.js', '/household-access.js', '/brand.css', '/app.css', '/brand.js', '/app.js', '/older.js', '/offline-edits.js', '/find.js', '/charts.js', '/curve-spans.js', '/playtext.js', '/pcline.js', '/show.js', '/gamestats.js', '/pages.js', '/insights.js', '/suggest.js', '/sharecard.js', '/favicon.svg', '/icon.svg', '/icon-180.png', '/icon-192.png', '/manifest.webmanifest',
  '/pages/shared.js', '/pages/dashboard.js', '/pages/library.js', '/pages/librarian.js', '/pages/librarian-home.js', '/pages/remember.js', '/memories.js', '/memory-draft.js', '/memory-periods.js', '/console-art.js', '/pages/game.js', '/pages/sessions.js', '/pages/stats.js', '/pages/wrapped.js', '/pages/duplicates.js', '/pages/accounts.js', '/pages/settings.js', '/pages/homeassistant.js', '/pages/backups.js', '/pages/system.js', '/pages/history.js', '/pages/more.js', '/pages/captures.js', '/pages/capture-thumbs.js', '/pages/milestones.js', '/pages/secret-trophies.js', '/pages/when.js', '/pages/franchises.js', '/pages/legends.js', '/pages/you.js', '/pages/fix.js', '/pages/addplay.js', '/pages/fixes.js', '/pages/tidy.js', '/pages/statusdates.js', '/pages/achievements.js', '/tools/trueachievements.js', '/pages/series.js', '/pages/series-you.js', '/pages/studio.js', '/pages/timer.js', '/pages/month.js', '/device.js', '/nativebars.js', '/nativemenu.js', '/nativeforms.js', '/touch.js', '/pages/gamemenu.js', '/pages/reporting.js', '/addresshint.js', '/chosenfile.js', '/symbols.js', '/appsearch.js', '/letterindex.js', '/ipad.js'];
// at most this many API answers are kept; only what the offline pages need is cached at all
const API_MAX = 60;

/** The API reads worth keeping for offline use: Home, the first page of the library, a game, the default Stats. */
function cacheable(url) {
  const p = url.pathname.replace(/^\/api\/v1/, '');
  const q = url.searchParams;
  if (['/summary', '/summary/brief', '/settings', '/accounts', '/stats/lifetime', '/stats/years'].includes(p)) return !url.search || url.search === '?played=true';
  if (p === '/stats/heatmap') return !q.get('game_id');
  if (p === '/stats/milestones') return q.get('limit') === '1' && !q.get('category') && !q.get('all'); // Home's "Almost there"
  if (/^\/games\/\d+$/.test(p)) return true;
  if (p === '/games') return !q.get('q') && (q.get('offset') || '0') === '0';
  if (p === '/stats') return (q.get('range') || '30d') === '30d' && !q.get('platform') && !q.get('game_id');
  return false;
}

/** Keep the newest API_MAX API answers (the cache lists them oldest first). */
async function trim(cache) {
  const api = (await cache.keys()).filter((r) => new URL(r.url).pathname.startsWith('/api/'));
  await Promise.all(api.slice(0, Math.max(0, api.length - API_MAX)).map((r) => cache.delete(r)));
}

// Only a live sign-in check can start an offline session. Keep a random
// cache label and the two flags needed at startup, never the full auth reply.
const SESSION = '/.vestigo-offline-session';
const LABEL = 'X-Vestigo-Library';
let generation = 0;
let householdLive = false;
let libraryRevision = 0;
let restoring = 0;
let pending = Promise.resolve();

// Serialize storage mutations, not network requests. A late game or status
// reply from before sign-out must not recreate the old offline library.
function updateCache(work) {
  const result = pending.then(() => caches.open(VERSION)).then(work);
  pending = result.catch(() => {}); // disabled/full storage must not break a live request
  return pending;
}

async function savedSession(cache) {
  const hit = await cache.match(SESSION);
  return hit?.json().catch(() => null);
}

async function revoke(cache) {
  try { await cache.delete(SESSION); }
  catch {
    // Some stores can overwrite a record even when removal fails.
    await cache.put(SESSION, Response.json({}));
  }
  const keys = await cache.keys();
  await Promise.all(keys.filter(r => new URL(r.url).pathname.startsWith('/api/')).map(r => cache.delete(r)));
}

function unavailable() {
  return Response.json({ error: 'offline' }, { status: 503 });
}

async function fromCache(req, status, epoch, revision) {
  try {
    await pending;
    const cache = await caches.open(VERSION);
    const session = await savedSession(cache);
    if (!session?.label || epoch !== generation) return unavailable();
    if (status) {
      return Response.json({ authenticated: true, auth_enabled: session.authEnabled },
        { headers: { 'X-Vestigo-Offline': String(session.at) } });
    }
    const hit = await cache.match(req);
    if (!hit || hit.headers.get(LABEL) !== session.label || epoch !== generation || revision !== libraryRevision) return unavailable();
    const headers = new Headers(hit.headers);
    headers.set('X-Vestigo-Offline', headers.get('X-Vestigo-Cached-At'));
    headers.delete(LABEL);
    return new Response(hit.body, { status: hit.status, headers });
  } catch { return unavailable(); }
}

function restoresLibrary(req, url) {
  return req.method === 'POST' && /^\/api\/v1\/backups\/[^/]+\/restore$/.test(url.pathname)
    && !['true','1'].includes(url.searchParams.get('dry_run'));
}

// Mark the old answers inaccessible before sending the request. The live
// tab might disappear between the server commit and the confirmation.
async function fetchRestore(req) {
  restoring++;
  libraryRevision++;
  let previous;
  const label = crypto.randomUUID();
  try {
    await updateCache(async cache => {
      const session = await savedSession(cache);
      if (!session?.label) return;
      previous = session.label;
      try { await cache.put(SESSION, Response.json({ ...session, label })); }
      catch { await revoke(cache); }
    });
    const res = await fetch(req);
    if (previous && res.status >= 400 && res.status < 500 && res.status !== 401) {
      await updateCache(async cache => {
        const session = await savedSession(cache);
        if (session?.label === label) {
          await cache.put(SESSION, Response.json({ ...session, label:previous }));
        }
      });
    }
    return res;
  } finally {
    restoring--;
    libraryRevision++;
  }
}

async function reviseSavedGames(cache, edit) {
  const session = await savedSession(cache);
  if (!session?.label) return;
  const prior = await cache.match('/api/v1' + edit.route);
  const detail = prior?.headers.get(LABEL) === session.label ? await prior.json().catch(() => null) : null;
  await Promise.all((await cache.keys()).map(async req => {
    const url = new URL(req.url);
    const key = url.pathname.replace(/^\/api\/v1/, '') + url.search;
    if (!edit.matches(key)) return;
    const hit = await cache.match(req);
    if (!hit || hit.headers.get(LABEL) !== session.label) return;
    const data = await hit.json().catch(() => null);
    const updated = edit.update(key, data, detail);
    if (!updated) await cache.delete(req);
    else if (updated !== data) {
      const headers = new Headers(hit.headers);
      for (const name of ['Content-Length','Content-Encoding','ETag']) headers.delete(name);
      await cache.put(req, Response.json(updated,{headers}));
    }
  }));
}

async function apiResponse(e, url) {
  const epoch = generation, revision = libraryRevision;
  const req = e.request;
  const game = gameRequest(url.pathname.replace(/^\/api\/v1/, '') + url.search);
  const status = url.pathname === '/api/v1/auth/status' && req.method === 'GET';
  const logout = url.pathname === '/api/v1/auth/logout' && req.method === 'POST';
  const keep = req.method === 'GET' && !restoring && cacheable(url);
  let res;
  try {
    res = restoresLibrary(req, url) ? await fetchRestore(req) : await fetch(req);
    // Another device may have enabled Households. A game or summary response
    // can be the first notice, including a non-JSON error from the server.
    if (res.headers.get('X-Vestigo-Household') === '1') {
      // Failed setup attempts can carry the marker even on a solo server.
      if (res.ok || !url.pathname.startsWith('/api/v1/household/')) householdLive = true;
      generation++;
      await updateCache(revoke);
      return res;
    }
    if (req.method === 'GET' && globalThis.vestigoServerAway(res)) throw new TypeError('Only a proxy answered');
  } catch (err) {
    if (req.method !== 'GET') throw err;
    return !householdLive && (status || keep) ? fromCache(req, status, epoch, revision) : unavailable();
  }
  const auth = (status || logout) && res.ok ? await res.clone().json().catch(() => null) : null;
  if (epoch !== generation) return res;
  const returningSolo = householdLive;
  if (returningSolo) {
    if (!status || typeof auth?.authenticated !== 'boolean' || auth.household) return res;
    householdLive = false;
  }
  const denied = res.status === 401 && (status || !url.pathname.startsWith('/api/v1/auth/'));
  if (denied || (logout && auth?.ok === true) || (status && auth?.authenticated === false)) {
    generation++;
    await updateCache(revoke);
  } else if (status && auth?.authenticated === true) {
    await updateCache(async cache => {
      const old = returningSolo ? null : await savedSession(cache);
      const label = old?.label || crypto.randomUUID();
      await cache.put(SESSION, Response.json({ label, at: Date.now(), authEnabled: auth.auth_enabled === true }));
    });
  } else if (game && (req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE' || res.status === 404)) {
    const data = await res.clone().json().catch(() => null);
    await finishGameCopies();
    if (epoch !== generation || revision !== libraryRevision) return res;
    if (res.redirected || res.headers.has('X-Vestigo-Offline')) return res;
    const edit = game.confirm(req.method, res.status, data);
    if (edit) await updateCache(cache => reviseSavedGames(cache, edit));
  } else if (keep && res.ok) {
    const copy = res.clone();
    const headers = new Headers(res.headers);
    headers.set('X-Vestigo-Cached-At', String(Date.now()));
    // A proxy may return a maintenance page with HTTP 200. Preserve the
    // previous answer unless this response is readable JSON.
    const saving = copy.text().then(body => {
      JSON.parse(body);
      return updateCache(async cache => {
        const session = await savedSession(cache);
        if (!session?.label || generation !== epoch || revision !== libraryRevision || (game && !game.current())) return;
        headers.set(LABEL, session.label);
        await cache.put(req, new Response(body, { status: res.status, headers }));
        await trim(cache);
      });
    }).catch(() => {});
    if (game) {
      savingGames.add(saving);
      saving.then(() => savingGames.delete(saving));
    }
    e.waitUntil(saving);
    // A player can close the browser as soon as the library appears.
    // Give the first page a chance to finish saving before returning it.
    // A stalled cache must not hold a working server response indefinitely.
    if (url.pathname === '/api/v1/games' && url.searchParams.get('offset') === '0') {
      let timer;
      try {
        await Promise.race([saving, new Promise(resolve => { timer = setTimeout(resolve, 250); })]);
      } finally { clearTimeout(timer); }
    }
  }
  return res;
}

self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
// activate also drops API answers an older worker kept that are no longer worth keeping (searches, later pages)
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => caches.open(VERSION)).then(async (c) => {
      // Remove pre-session offline answers on upgrade.
      const session = await savedSession(c);
      for (const r of await c.keys()) {
        const u = new URL(r.url);
        if (u.pathname.startsWith('/api/') && (!session?.label || !cacheable(u)
            || (await c.match(r))?.headers.get(LABEL) !== session.label)) await c.delete(r);
      }
      await trim(c);
    }).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.pathname.startsWith('/api/v1/captures')) return;
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    if (e.request.headers?.get?.('X-Vestigo-Device') && url.pathname !== '/api/v1/auth/status') return;
    if (/\/(export|backup)/.test(url.pathname) && !restoresLibrary(e.request, url)) return;
    e.respondWith(apiResponse(e, url));
    return;
  }
  if (e.request.method !== 'GET') return;
  // A file named by its content (?v=) is the browser's to keep; anything else is revalidated every
  // time (cheap: ETag -> 304), so an update shows up at once. Kept for offline under its plain name,
  // the one the install saved, so that old versions don't pile up.
  const named = url.searchParams.has('v');
  const key = !url.pathname.includes('.') ? '/' : named ? url.pathname : e.request;
  e.respondWith((named ? fetch(e.request) : fetch(e.request, { cache: 'no-cache' })).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(key, copy)); }
    // a proxy's own "502 Bad Gateway": the app as it was last seen, which says what is going on
    else if (globalThis.vestigoServerAway(res)) return caches.match(key).then((hit) => hit || res);
    return res;
  }).catch(() => caches.match(key)));
});
