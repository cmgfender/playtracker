// Connections to the game services for every user, not only one setup (service connections scan,
// 2026-12-11): a rejected Steam key reads as a key problem, a Steam account with no games is an
// empty library, a PlayStation refresh that fails for a moment is not a sign-in problem, a pasted
// NPSSO page works, a Nintendo sign-in survives a restart, the iOS app in the background reads a few
// Xbox titles and saves them, and the accounts API says when a sign-in needs renewing.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { httpError, httpJson } from '../src/providers/http.js';
import { steam } from '../src/providers/steam.js';
import { psn, readNpsso } from '../src/providers/psn.js';
import { nintendo, signInUrl, _forgetPending } from '../src/providers/nintendo.js';
import { xbox, BACKGROUND_READS, DEVICE_READS } from '../src/providers/xbox.js';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const quiet = { info() {}, warn() {}, error() {}, debug() {}, scoped() { return quiet; } };
const json = (body, status = 200, type = 'application/json') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } });
/** A provider ctx on the real httpJson (fetch is faked per test), no retries. */
const ctxWith = (more = {}) => ({ http: (url, opts, cfg = {}) => httpJson(url, opts, { ...cfg, retries: 0 }), warn: () => {}, getEntry: () => null, ...more });

// Steam's own page for a bad key (https://partner.steamgames.com/doc/webapi_overview/responses)
const STEAM_BAD_KEY = (code, word) => `<html><head><title>${word}</title></head><body><h1>${word}</h1>Access is denied. Retrying will not help. Please verify your <pre>key=</pre> parameter.</body></html>`;

test('a Steam key Steam refuses (its 401 or 403 page) is a credentials problem, not a temporary block', () => {
  for (const [code, word] of [[403, 'Forbidden'], [401, 'Unauthorized']]) {
    const err = httpError('api.steampowered.com', code, STEAM_BAD_KEY(code, word), 'text/html');
    assert.equal(err.auth, true, `${code} is the key`);
    assert.equal(err.badKey, true);
    assert.ok(!err.blocked, 'not a network block');
    assert.match(err.message, /^Steam did not accept this Web API key/);
  }
  // a 403 page that is not about the key stays a temporary block (Akamai / Cloudflare in front of a platform)
  const edge = httpError('api.steampowered.com', 403, '<html><head><title>Access Denied</title></head><body>Reference #18.6c</body></html>', 'text/html');
  assert.equal(edge.blocked, true);
  assert.ok(!edge.auth);
  const sony = httpError('m.np.playstation.com', 403, '<HTML><HEAD><TITLE>Access Denied</TITLE></HEAD><BODY>verify your key</BODY></HTML>', 'text/html');
  assert.equal(sony.blocked, true, 'the key wording only counts on Steam');
});

test('Steam: a bad key at Connect and in a sync says to check the key; enrichment stops instead of marking every game as having no achievements', async () => {
  globalThis.fetch = async () => json(STEAM_BAD_KEY(403, 'Forbidden'), 403, 'text/html; charset=UTF-8');
  const account = { id: 1, platform: 'steam', config: { api_key: 'wrong', steam_id: 'someone' }, state: {} };
  await assert.rejects(steam.fetchLibrary(account, ctxWith()), (err) => err.auth === true && /Web API key/.test(err.message));
  const entries = [1, 2, 3].map((i) => ({ id: i, ext_id: String(i), title: `Game ${i}`, meta: '{"has_stats":true}' }));
  const { updates } = await steam.enrich({ ...account, state: { steamid64: '76561198000000000' } }, entries, ctxWith());
  assert.ok(updates.every((u) => !u.done && u.achievements === undefined), 'nothing marked read, nothing marked "no achievements"');
  assert.ok(updates.length <= 1, 'stops at the first refusal');
  const again = await steam.achievements({ ...account, state: { steamid64: '76561198000000000' } }, entries, ctxWith());
  assert.deepEqual(again.updates, [], 'reading achievements again stops too');
});

test('Steam: an account with no games is an empty library; an empty reply for a public profile is not called a privacy problem', async () => {
  const state = { steamid64: '76561198000000000', steam_id_input: '76561198000000000', profile_at: Date.now() };
  const account = (st) => ({ id: 1, platform: 'steam', config: { api_key: 'k', steam_id: '76561198000000000' }, state: { ...state, ...st } });
  globalThis.fetch = async () => json({ response: { game_count: 0 } });
  const r = await steam.fetchLibrary(account({ public: true }), ctxWith());
  assert.deepEqual(r.items, []);
  globalThis.fetch = async () => json({ response: {} });
  await assert.rejects(steam.fetchLibrary(account({ public: true }), ctxWith()), /listed no games this time, though your profile is public/);
  await assert.rejects(steam.fetchLibrary(account({ public: false }), ctxWith()), /Make sure your profile and "Game details" privacy are set to Public/);
});

test('PlayStation: the NPSSO can be pasted as the whole ssocookie page', () => {
  const t = 'a'.repeat(32) + 'B9_-'.repeat(8);
  for (const v of [t, ` ${t}\n`, `{"npsso":"${t}"}`, `"${t}"`, `npsso: ${t}`]) assert.equal(readNpsso(v), t, JSON.stringify(v));
  assert.equal(readNpsso(''), '');
});

/** A fake Sony: the refresh answers `refresh`, the NPSSO sign-in is rejected (an expired NPSSO). */
function sony(refresh) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(String(url));
    calls.push(u.pathname + (opts.body && /grant_type=refresh_token/.test(String(opts.body)) ? ' refresh' : ''));
    if (u.pathname.endsWith('/token')) return refresh();
    if (u.pathname.endsWith('/authorize')) return new Response('', { status: 302, headers: { location: 'https://my.account.sony.com/sonyacct/signin/?error=login_required' } });
    return json({ titles: [] });
  };
  return calls;
}
const psnAccount = () => ({ id: 3, platform: 'psn', config: { npsso: 'x'.repeat(64) }, state: { access_token: 'old', access_expires_at: Date.now() - 1000, refresh_token: 'r', refresh_expires_at: Date.now() + 30 * 86_400_000 } });

test('PlayStation: a refresh that fails for a moment (Sony 5xx, network) is tried again next time, never swapped for "PSN rejected the NPSSO token"', async () => {
  const calls = sony(() => json({ error: 'server_error' }, 503));
  await assert.rejects(psn.fetchLibrary(psnAccount(), ctxWith()), (err) => !err.auth && /503/.test(err.message));
  assert.ok(!calls.some((c) => c.endsWith('/authorize')), 'the pasted NPSSO was not used');
});

test('PlayStation: a refused refresh falls back to the pasted NPSSO, and an expired one asks for a new token', async () => {
  const calls = sony(() => json({ error: 'invalid_grant', error_description: 'Invalid refresh token' }, 400));
  await assert.rejects(psn.fetchLibrary(psnAccount(), ctxWith()), (err) => err.auth === true && /NPSSO/.test(err.message));
  assert.ok(calls.some((c) => c.endsWith('/authorize')), 'fell back to the NPSSO');
});

test('Nintendo: a sign-in link still works after a restart (or iOS closing the app) while you sign in', async () => {
  const kept = {};
  const store = { get: () => kept.v || {}, set: (v) => { kept.v = v; } };
  const { url } = signInUrl(Date.now(), store);
  const state = new URL(url).searchParams.get('state');
  assert.ok(kept.v[state]?.verifier, 'the verifier is kept in the store');
  _forgetPending(); // the restart: memory is gone, the store is not
  let sent = null;
  globalThis.fetch = async (u, opts = {}) => {
    const p = new URL(String(u)).pathname;
    if (p.endsWith('/api/session_token')) { sent = new URLSearchParams(String(opts.body)); return json({ session_token: 'st' }); }
    if (p.endsWith('/api/token')) return json({ access_token: 'at', id_token: 'it' });
    if (p.endsWith('/play_histories')) return json({ playHistories: [], recentPlayHistories: [] });
    return json({});
  };
  const account = { id: 4, platform: 'nintendo', config: { sign_in_link: `npf5c38e31cd085304b://auth#session_token_code=code123&state=${state}` }, state: {} };
  const r = await nintendo.fetchLibrary(account, ctxWith({ signIns: store }));
  assert.equal(sent.get('session_token_code_verifier'), kept.v[state].verifier);
  assert.equal(r.state.session_token, 'st');
  // an hour later the link is too old
  _forgetPending();
  const old = { [state]: { ...kept.v[state], at: Date.now() - 2 * 3_600_000, token: undefined } };
  await assert.rejects(nintendo.fetchLibrary(account, ctxWith({ signIns: { get: () => old, set() {} } })), /more than an hour old/);
});

test('Xbox in the iOS background: a few playtime reads per sync, the rest deferred and due again in minutes, not an hour', async () => {
  const titles = Array.from({ length: 60 }, (_, i) => ({ titleId: String(1000 + i), name: `Game ${i}`, type: 'Game', titleHistory: { lastTimePlayed: new Date(Date.now() - i * 3_600_000).toISOString() } }));
  let stats = 0;
  globalThis.fetch = async (u) => {
    const p = new URL(String(u)).pathname;
    if (p.endsWith('/player/titleHistory')) return json({ xuid: '2533', titles });
    if (p.includes('/achievements/stats/')) { stats++; return json({ statlistscollection: [{ stats: [{ name: 'MinutesPlayed', value: '90' }] }] }); }
    return json({});
  };
  // (per-title reads: an OpenXBL that refused the batch endpoint this week)
  const account = { id: 2, platform: 'xbox', config: { api_key: 'k' }, state: { stats_batch: { refused_at: Date.now() } } };
  const bg = await xbox.fetchLibrary(account, ctxWith({ background: () => true, remainingBudget: (l) => l }));
  assert.equal(stats, BACKGROUND_READS);
  assert.equal(bg.state.deferred_titles.length, titles.length - BACKGROUND_READS);
  assert.equal(bg.state.deferred_by, 'background');
  stats = 0;
  const fg = await xbox.fetchLibrary(account, ctxWith({ background: () => false, remainingBudget: (l) => l }));
  assert.equal(stats, titles.length, 'in the foreground the hour\'s budget decides');
  assert.equal(fg.state.deferred_by, null);
  // the iOS app in the foreground (DIAG-4): a minute's worth per sync, saved, the rest due again in minutes
  stats = 0;
  const dev = await xbox.fetchLibrary({ ...account, state: { stats_batch: { refused_at: Date.now() } } }, ctxWith({ background: () => false, onDevice: () => true, remainingBudget: (l) => l }));
  assert.equal(stats, DEVICE_READS, 'on the phone a sync reads a short batch');
  assert.equal(dev.state.deferred_titles.length, titles.length - DEVICE_READS);
  assert.equal(dev.state.deferred_by, 'device');
  assert.equal(dev.complete, false);

  // the scheduler: held back by the background, due 2 minutes after the sync; by the budget, an hour
  const db = openDb(':memory:');
  // Keep automatic sync enabled with the next ordinary run after both retry windows.
  const settings = new Settings(db);
  settings.set({ schedule_mode: 'hours', schedule_every: 6 });
  const svc = new SyncService({ db, settings, log: quiet });
  const at = Date.now() - 5 * 60_000;
  const next = (st) => svc.computeNext({ id: 9, platform: 'xbox', enabled: 1, last_sync_at: at, state: { deferred_titles: ['1'], ...st } });
  assert.ok(next({ deferred_by: 'background' }) <= at + 2 * 60_000 + 1000);
  assert.equal(next({ deferred_by: null }), at + 62 * 60_000);
  settings.set({ schedule_mode: 'off' });
  assert.equal(next({ deferred_by: null }), null);
  assert.equal(next({ deferred_by: 'background' }), null);
  db.close();
});

test('Xbox in the iOS background with batched playtime: six requests of ten read 60 titles, nothing deferred', async () => {
  const titles = Array.from({ length: 60 }, (_, i) => ({ titleId: String(1000 + i), name: `Game ${i}`, type: 'Game', titleHistory: { lastTimePlayed: new Date(Date.now() - i * 3_600_000).toISOString() } }));
  let stats = 0;
  const batches = [];
  globalThis.fetch = async (u, o = {}) => {
    const p = new URL(String(u)).pathname;
    if (p.endsWith('/player/titleHistory')) return json({ xuid: '2533', titles });
    if (p.endsWith('/player/stats')) {
      const body = JSON.parse(o.body);
      batches.push(body);
      return json({ statlistscollection: [{ stats: body.stats.map((x) => ({ titleid: x.titleId, name: 'MinutesPlayed', value: '90' })) }] });
    }
    if (p.includes('/achievements/stats/')) { stats++; return json({}); }
    return json({});
  };
  const r = await xbox.fetchLibrary({ id: 2, platform: 'xbox', config: { api_key: 'k' }, state: {} }, ctxWith({ background: () => true, remainingBudget: (l) => l }));
  assert.equal(batches.length, 6, 'ten titles a request, within the background allowance of 12');
  assert.ok(batches.every((b) => b.arrangebyfield === 'xuid' && b.xuids.length === 1 && b.xuids[0] === '2533'));
  assert.ok(batches.every((b) => b.stats.length <= 10 && b.groups.length === b.stats.length));
  assert.equal(batches.reduce((n, b) => n + b.stats.length, 0), 60);
  assert.ok(batches.every((b) => b.stats.every((x) => x.name === 'MinutesPlayed') && b.groups.every((g) => g.name === 'Hero')));
  assert.equal(stats, 0);
  assert.equal(r.items.length, 60);
  assert.ok(r.items.every((i) => i.playtimeMin === 90));
  assert.equal(r.state.deferred_titles.length, 0);
  assert.equal(r.complete, true);
});

test('the accounts API says when a sign-in was turned down and when a PlayStation sign-in runs out; Nintendo sign-in links survive and stay private', async () => {
  const { createApp } = await import('../src/server.js');
  const made = createApp({ dbFile: ':memory:', password: '', log: { info() {}, warn() {}, error() {} }, scheduler: false });
  const app = { ...made.app, close: made.close };
  await new Promise((r) => made.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${made.server.address().port}/api/v1`;
  const call = async (path, opts = {}) => (await realFetch(base + path, opts)).json();
  try {
    const db = app.db;
    const ends = Date.now() + 5 * 86_400_000;
    const steamId = Number(db.prepare(`INSERT INTO accounts(platform, name, created_at, enabled, config, state) VALUES ('steam', 'S', 0, 1, '{"api_key":"k","steam_id":"76561198000000000"}', '{"steamid64":"76561198000000000","steam_id_input":"76561198000000000","profile_at":${Date.now()}}')`).run().lastInsertRowid);
    db.prepare(`INSERT INTO accounts(platform, name, created_at, enabled, config, state) VALUES ('psn', 'P', 0, 1, '{"npsso":"x"}', ?)`).run(JSON.stringify({ refresh_token: 'r', refresh_expires_at: ends }));
    globalThis.fetch = async (u, o) => (String(u).startsWith(base) ? realFetch(u, o) : json(STEAM_BAD_KEY(403, 'Forbidden'), 403, 'text/html'));
    await app.sync.sync(steamId).catch(() => {});
    const accs = await call('/accounts');
    const s = accs.find((a) => a.platform === 'steam');
    const p = accs.find((a) => a.platform === 'psn');
    assert.deepEqual(s.sign_in, { problem: true, expires_at: null });
    assert.match(s.last_error, /Steam did not accept this Web API key/);
    assert.deepEqual(p.sign_in, { problem: false, expires_at: ends });
    // a sync that works again clears the problem
    globalThis.fetch = async (u, o) => (String(u).startsWith(base) ? realFetch(u, o) : json({ response: { game_count: 1, games: [{ appid: 10, name: 'CS', playtime_forever: 5 }] } }));
    await app.sync.sync(steamId);
    assert.equal((await call('/accounts')).find((a) => a.platform === 'steam').sign_in.problem, false);
    // Nintendo: the link handed out is kept in settings, never sent to the browser
    const link = await call('/platforms/nintendo/sign-in');
    const state = new URL(link.url).searchParams.get('state');
    assert.ok(app.settings.get('nintendo_sign_ins')[state]?.verifier);
    const pub = await call('/settings');
    assert.ok(!('nintendo_sign_ins' in pub) && !JSON.stringify(pub).includes(app.settings.get('nintendo_sign_ins')[state].verifier));
  } finally { app.close(); }
});

test('a sign-in that is turned down says which box to correct, in words about that box', async () => {
  const bad = httpError('xbl.io', 401, '{"error":"Unauthorized"}', 'application/json');
  assert.equal(bad.field, 'api_key');
  assert.match(bad.message, /^OpenXBL did not accept this key/);
  assert.equal(httpError('api.steampowered.com', 403, STEAM_BAD_KEY(403, 'Forbidden'), 'text/html').field, 'api_key');
  assert.equal(httpError('api.steampowered.com', 503, 'busy', 'text/plain').field, undefined, 'an outage is nobody\'s typing');
  globalThis.fetch = async () => json({ response: { success: 42, message: 'No match' } });
  await assert.rejects(steam.fetchLibrary({ id: 1, platform: 'steam', config: { api_key: 'k', steam_id: 'nobodyhere' }, state: {} }, ctxWith()), (e) => e.field === 'steam_id' && /no profile called “nobodyhere”/.test(e.message) && !/vanity/i.test(e.message));
});

test('a Steam key pasted with its label is read as the key; anything unclear is left as typed', () => {
  const key = '0123456789ABCDEF0123456789abcdef';
  const clean = (api_key) => steam.cleanConfig({ api_key, steam_id: 'me' });
  assert.deepEqual(clean(`Key: ${key}`), { api_key: key, steam_id: 'me' });
  assert.deepEqual(clean(` ${key}\nDomain Name: localhost`), { api_key: key, steam_id: 'me' });
  for (const t of ['wrong', '', `${key} ${key}`, `${key}00`]) assert.equal(clean(t).api_key, t);
});

test('the accounts API: a missing or refused field comes back with its name, and nothing is saved', async () => {
  const { createApp } = await import('../src/server.js');
  const { server, close, app } = createApp({ dbFile: ':memory:', password: '', scheduler: false, log: { info() {}, warn() {}, error() {} } });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (config, path = '/accounts', platform = 'steam') => { const r = await realFetch(`${base}/api/v1${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ platform, config }) }); return { status: r.status, body: await r.json() }; };
  globalThis.fetch = async (u, o) => (String(u).startsWith(base) ? realFetch(u, o) : json(STEAM_BAD_KEY(403, 'Forbidden'), 403, 'text/html'));
  try {
    const none = await post({ steam_id: 'me' });
    assert.equal(none.status, 400);
    assert.equal(none.body.details.field, 'api_key');
    const nin = await post({ sign_in_link: 'hello' }, '/accounts', 'nintendo');
    assert.equal(nin.status, 400);
    assert.equal(nin.body.details.field, 'sign_in_link');
    const refused = await post({ api_key: 'wrong', steam_id: '76561198000000000' }, '/accounts/test');
    assert.equal(refused.status, 422);
    assert.equal(refused.body.details.field, 'api_key');
    assert.equal(app.db.prepare('SELECT COUNT(*) n FROM accounts').get().n, 0);
  } finally { close(); }
});
