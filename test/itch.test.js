// itch.io as a synced account: one total per game, asked about one game at a time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { importRows } from '../src/services/importer.js';
import { itch } from '../src/providers/itch.js';

const HOUR = 3_600_000; const DAY = 24 * HOUR;
const KEY = 'aB3dE5gH7jK9mN1pQ3sT5vW7';
// (the pause between requests, a fifth of a second, is not waited for here)
const later = globalThis.setTimeout; globalThis.setTimeout = /** @type {any} */ ((fn, ms, ...a) => later(fn, ms <= 1000 ? 0 : ms, ...a));
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const iso = (t) => new Date(Math.floor(t / 1000) * 1000).toISOString().replace('.000Z', 'Z');
const game = (id, title, more) => ({ id, title, classification: 'game', cover_url: `https://img.itch.zone/${id}.gif`, still_cover_url: `https://img.itch.zone/${id}.png`, ...more });

function site(owned = [], { per = 50 } = {}) {
  const s = { user: { id: 77, username: 'player', display_name: 'Player' }, owned, collections: {}, runs: {}, asked: [], times: [], down: null, answer: {} };
  s.fetch = async (url, opts) => {
    const u = new URL(url); assert.equal(u.origin, 'https://api.itch.io'); assert.equal(opts.redirect, 'manual');
    if (opts.headers.Authorization !== KEY) return Response.json({ errors: ['authentication required'] }, { status: 401 });
    const at = u.pathname; s.asked.push(at + u.search); s.times.push(performance.now());
    if (s.answer[at]) return s.answer[at]();
    if (s.down?.(at)) return new Response('busy', { status: 503, headers: { 'Retry-After': '900' } });
    const page = Number(u.searchParams.get('page') || 1); const cut = (l) => { const p = l.slice((page - 1) * per, page * per); return p.length ? p : {}; };
    if (at === '/profile') return Response.json({ user: s.user });
    if (at === '/profile/owned-keys') return Response.json({ page, per_page: per, owned_keys: cut(s.owned.map((g, i) => ({ id: 9000 + i, game_id: g.id, game: g }))) });
    if (at === '/profile/collections') return Response.json({ collections: Object.keys(s.collections).length ? Object.keys(s.collections).map((id) => ({ id: Number(id), title: 'Mine' })) : {} });
    const c = /^\/collections\/(\d+)\/collection-games$/.exec(at); if (c) return Response.json({ page, per_page: per, collection_games: cut(s.collections[c[1]].map((g) => ({ game_id: g.id, game: g }))) });
    const m = /^\/profile\/game-sessions\/summaries\/(\d+)$/.exec(at);
    if (m) { const r = s.runs[m[1]]; return Response.json({ summary: r ? { seconds_run: r[0], last_run_at: iso(r[1]) } : { seconds_run: 0 } }); }
    return Response.json({ errors: ['invalid api endpoint'] }, { status: 404 });
  };
  s.summaries = () => s.asked.filter((p) => p.includes('summaries')).map((p) => Number(p.split('/').at(-1)));
  return s;
}
async function on(s, fn) { const prev = globalThis.fetch; globalThis.fetch = s.fetch; try { return await fn(); } finally { globalThis.fetch = prev; } }
function library() {
  const db = openDb(':memory:'); const settings = new Settings(db); const svc = new SyncService({ db, settings, log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('itch', 'itch.io', ?, ?, '{}')").run(Date.now() - 9 * DAY, JSON.stringify({ api_key: KEY })).lastInsertRowid);
  return {
    db, settings, svc, id, sync: () => svc.sync(id), account: () => svc.account(id),
    entry: (title) => db.prepare('SELECT * FROM entries WHERE title = ?').get(title),
    all: () => db.prepare('SELECT title t, playtime_min m FROM entries WHERE excluded = 0 ORDER BY title').all().map((e) => [e.t, e.m]),
    plays: () => db.prepare("SELECT e.title t, s.minutes m, s.started_at a, s.ended_at z FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.kind = 'play' ORDER BY s.id").all(),
    // as if the last sync was that long ago
    back(ms) {
      const state = this.account().state;
      for (const r of Object.values(state.itch_read || {})) { r.at -= ms; for (const k of ['asked', 'tried', 'waiting']) for (const id of Object.keys(r[k])) if (r[k][id]) r[k][id] -= ms; }
      db.prepare('UPDATE accounts SET last_sync_at = last_sync_at - ?, state = ?').run(ms, JSON.stringify(state)); db.prepare('UPDATE entries SET last_synced_at = last_synced_at - ?').run(ms);
      db.prepare('UPDATE snapshots SET taken_at = taken_at - ?').run(ms);
    },
  };
}
const test_ = { http: async (u, o) => { const r = await globalThis.fetch(u, o); return r.json(); }, getEntry: () => null };

test('bought games and games in collections, then later play as sessions that end when itch.io says', async () => {
  const s = site([game(1, 'Celeste Classic'), game(2, 'Never Opened'), game(3, 'Brush Pack', { classification: 'assets' })]); const l = library();
  s.collections = { 5: [game(4, 'Free Find'), game(1, 'Celeste Classic')] };
  s.runs = { 1: [7290, Date.now() - 3 * DAY], 3: [9999, Date.now() - DAY], 4: [600, Date.now() - 5 * DAY] };
  await on(s, async () => {
    await l.sync();
    assert.deepEqual(l.all(), [['Celeste Classic', 121], ['Free Find', 10]]); assert.equal(l.plays().length, 0); // (all from before: history)
    assert.equal(l.entry('Celeste Classic').cover_url, 'https://img.itch.zone/1.png'); assert.equal(l.account().state.persona, 'Player');
    assert.ok(!s.summaries().includes(3)); // (not a game)
    l.back(5 * HOUR);
    const end = Date.now() - 2 * HOUR; s.runs[1] = [7290 + 1800, end]; s.runs[2] = [1200, end + HOUR];
    await l.sync();
    assert.deepEqual(l.all(), [['Celeste Classic', 151], ['Free Find', 10], ['Never Opened', 20]]);
    assert.deepEqual(l.plays().map((p) => [p.t, p.m, p.z]).sort(), [['Celeste Classic', 30, Date.parse(iso(end))], ['Never Opened', 20, Date.parse(iso(end + HOUR))]]);
    l.back(HOUR); await l.sync(); assert.equal(l.plays().length, 2);
    // out of the collection: what was played stays, and is still read
    s.collections = {}; s.runs[4] = [1200, Date.now()]; l.back(HOUR); await l.sync(); assert.equal(l.entry('Free Find').playtime_min, 20); assert.equal(l.entry('Free Find').missing_since, null);
  });
});

test('a big library: read in parts, nothing from before counted as play today, then in turns', async () => {
  const s = site(Array.from({ length: 400 }, (_, i) => game(i + 1, `Game ${i + 1}`))); const l = library();
  s.runs = { 5: [3600, Date.now() - 40 * DAY], 390: [6000, Date.now() - HOUR] };
  await on(s, async () => {
    await l.sync();
    assert.equal(s.summaries().length, 240); assert.deepEqual(l.all(), [['Game 5', 60]]);
    assert.equal(l.account().state.deferred_titles.length, 160); assert.equal(l.account().state.deferred_by, 'device');
    l.back(60_000); s.asked = []; await l.sync();
    assert.deepEqual(l.all(), [['Game 390', 100], ['Game 5', 60]]); assert.equal(l.plays().length, 0); assert.equal(l.account().state.deferred_titles.length, 0);
    assert.equal(new Set(s.summaries()).size, s.summaries().length);
    // every game gets its turn again, the played one every time
    const again = new Set();
    for (let i = 0; i < 7; i++) { l.back(HOUR); s.asked = []; await l.sync(); const ids = s.summaries(); assert.ok(ids.length <= 62, `${ids.length}`); assert.ok(ids.includes(5) && ids.includes(390)); ids.forEach((x) => again.add(x)); }
    assert.equal(again.size, 400);
    // first played hours ago, found on its turn: play then, not today's burst or undated history
    const at = Date.now() - 3 * HOUR; s.runs[200] = [1800, at];
    for (let i = 0; i < 7 && !l.entry('Game 200'); i++) { l.back(60_000); await l.sync(); }
    assert.deepEqual(l.plays().map((p) => [p.t, p.m, p.z]), [['Game 200', 30, Date.parse(iso(at))]]);
  });
});

test('trouble half way keeps what was read, and never lowers or loses a total', async () => {
  const s = site([game(1, 'One'), game(2, 'Two'), game(3, 'Three')]); const l = library(); s.runs = { 1: [6000, Date.now() - 2 * DAY], 2: [1200, Date.now() - 3 * DAY], 3: [600, Date.now() - 4 * DAY] };
  await on(s, async () => {
    await l.sync(); assert.deepEqual(l.all(), [['One', 100], ['Three', 10], ['Two', 20]]);
    s.down = (p) => p.endsWith('/2'); s.runs[1] = [6600, Date.now() - HOUR]; l.back(3 * HOUR); await l.sync();
    assert.deepEqual(l.all(), [['One', 110], ['Three', 10], ['Two', 20]]); assert.match(l.account().last_error ?? l.db.prepare('SELECT error FROM syncs ORDER BY id DESC').get().error, /gave no answer for a few games/);
    s.down = null; const at = Date.now() - 2 * HOUR; s.runs[2] = [2400, at]; l.back(HOUR); await l.sync(); assert.equal(l.entry('Two').playtime_min, 40);
    assert.deepEqual(l.plays().filter((p) => p.t === 'Two').map((p) => [p.m, p.z]), [[20, Date.parse(iso(at))]]); // (when it was played, not when it could be read)
    for (const odd of [{}, { summary: null }, { summary: {} }, { summary: { seconds_run: -5 } }, { summary: { seconds_run: 'x' } }, { summary: { seconds_run: 1e300 } }, [], null, { errors: ['invalid game'] }]) {
      s.answer['/profile/game-sessions/summaries/1'] = () => Response.json(odd); l.back(HOUR); await l.sync(); assert.equal(l.entry('One').playtime_min, 110, JSON.stringify(odd));
    }
    s.answer = { '/profile/owned-keys': () => Response.json({ nothing: 1 }) }; l.back(HOUR); await l.sync().catch(() => {}); assert.match(l.account().last_error, /does not know/); assert.equal(l.all().length, 3);
    s.answer = { '/profile/collections': () => new Response('no', { status: 500, headers: { 'Retry-After': '900' } }) }; l.back(HOUR); await l.sync(); assert.equal(l.all().length, 3);
  });
});

test('a key that is wrong, revoked or may not read play time is said plainly', async () => {
  const s = site([game(1, 'One')]); s.runs = { 1: [600, Date.now() - DAY] };
  const svcCtx = { ...test_, http: async (u, o) => { const { httpJson } = await import('../src/providers/http.js'); return httpJson(u, o, { retries: 0 }); } };
  await on(s, async () => {
    const run = (api_key) => itch.fetchLibrary({ id: 0, config: { api_key }, state: {} }, svcCtx);
    await assert.rejects(run('wrongwrongwrongwrong'), (e) => e.auth && e.field === 'api_key' && /turned down/.test(e.message));
    s.answer['/profile'] = () => Response.json({ errors: ['invalid key'] }); await assert.rejects(run(KEY), (e) => e.auth === true);
    s.answer = { '/profile/game-sessions/summaries/1': () => Response.json({ errors: ['forbidden'] }, { status: 403 }) }; await assert.rejects(run(KEY), /did not let this API key read your play time/);
    s.answer = {}; const r = await run(KEY); assert.deepEqual(r.items.map((i) => [i.title, i.playtimeMin]), [['One', 10]]);
  });
  assert.equal(itch.checkConfig({ api_key: 'my password' }).field, 'api_key'); assert.equal(itch.checkConfig({ api_key: ` ${KEY}\n` }), null); assert.equal(itch.cleanConfig({ api_key: `Bearer ${KEY} ` }).api_key, KEY);
});

test('another person’s key keeps their games apart, and going back finds the first ones again', async () => {
  const s = site([game(1, 'One')]); const l = library(); s.runs = { 1: [6000, Date.now() - 2 * DAY] };
  await on(s, async () => {
    await l.sync(); s.user = { id: 88, username: 'other' }; s.runs[1] = [600, Date.now() - DAY]; l.back(HOUR); await l.sync();
    assert.deepEqual(l.db.prepare('SELECT ext_id x, playtime_min m FROM entries ORDER BY id').all().map((e) => [e.x, e.m]), [['1', 100], ['1-1', 10]]);
    s.user = { id: 77, username: 'player' }; s.runs[1] = [6600, Date.now() - HOUR]; l.back(3 * HOUR); await l.sync();
    assert.equal(l.db.prepare("SELECT playtime_min m FROM entries WHERE ext_id = '1'").get().m, 110);
  });
});

test('a copy Playnite brought in before is taken over, not counted twice', async () => {
  const s = site([game(1, 'One')]); const l = library(); s.runs = { 1: [6000, Date.now() - 2 * DAY] };
  importRows(l.db, [{ title: 'One', platform: 'itch', playtime_min: 90 }], { settings: l.settings.all() });
  await on(s, async () => { await l.sync(); assert.equal(l.db.prepare('SELECT SUM(playtime_min) m FROM entries WHERE excluded = 0').get().m, 100); });
});

test('thousands of twisted answers: no crash, no impossible total', async () => {
  let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const ODD = [null, true, '', 'x', -1, 1e300, [], {}, [null], { a: 1 }, 'https://a', '2026-13-45T99:99:99Z'];
  const twist = (v) => { if (rnd() < 0.12) return ODD[Math.floor(rnd() * ODD.length)]; if (Array.isArray(v)) return v.map(twist); if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, twist(x)])); return v; };
  const s = site([game(1, 'One'), game(2, 'Two')]); s.collections = { 5: [game(4, 'Four')] }; s.runs = { 1: [6000, Date.now() - DAY], 2: [60, Date.now() - DAY], 4: [600, Date.now() - DAY] };
  await on(s, async () => {
    let fine = 0;
    for (let i = 0; i < 3000; i++) {
      let r; let calls = 0;
      const http = async (u, o) => { assert.ok(++calls < 300, 'an endless read'); return twist(await (await s.fetch(u, o)).json()); };
      try { r = await itch.fetchLibrary({ id: 1, config: { api_key: KEY }, state: {} }, { http, getEntry: () => null }); fine++; } catch (e) { assert.equal(e.name, 'ProviderError', e.stack); continue; }
      for (const it of r.items) { assert.equal(typeof it.title, 'string'); assert.ok(it.playtimeMin > 0 && it.playtimeMin <= 100 * 366 * 1440); assert.ok(it.lastPlayedAt === null || Number.isFinite(it.lastPlayedAt)); assert.ok(it.coverUrl === null || typeof it.coverUrl === 'string'); }
    }
    assert.ok(fine > 1000, `${fine}`);
  });
});

test('hours without a break are one session, and a long total listed late is not play today', async () => {
  const s = site([game(1, 'Long')]); const l = library(); s.runs = { 1: [600, Date.now() - DAY] };
  await on(s, async () => {
    await l.sync();
    for (let h = 1; h <= 4; h++) { l.back(HOUR); l.db.prepare('UPDATE sessions SET started_at = started_at - ?, ended_at = ended_at - ?').run(HOUR, HOUR); s.runs[1] = [600 + h * 3600, Date.now() - 30_000]; await l.sync(); }
    assert.deepEqual(l.plays().map((p) => p.m), [240]);
    s.owned.push(game(2, 'Late')); s.runs[2] = [36_000, Date.now() - 20 * 60_000]; l.back(HOUR); await l.sync();
    assert.equal(l.entry('Late').playtime_min, 600); assert.equal(l.plays().filter((p) => p.t === 'Late').reduce((a, p) => a + p.m, 0), 0);
  });
});

test('another person’s hours are history, and a new key for the same person forgets nothing', async () => {
  const s = site(Array.from({ length: 300 }, (_, i) => game(i + 1, `Game ${i + 1}`))); const l = library(); s.runs = { 1: [6000, Date.now() - 3 * DAY], 299: [3600, Date.now() - 9 * DAY] };
  s.collections = { 5: [game(900, 'Free')] }; s.runs[900] = [600, Date.now() - 4 * DAY];
  const newKey = () => { const { itch_user, itch_read, epoch, epochs } = l.account().state; assert.deepEqual(itch.identity, ['itch_user', 'itch_read']); l.db.prepare('UPDATE accounts SET state = ?').run(JSON.stringify({ itch_user, itch_read, epoch, epochs })); };
  await on(s, async () => {
    await l.sync(); newKey(); l.back(HOUR); s.runs[299] = [4200, Date.now() - 60_000]; await l.sync();
    assert.equal(l.entry('Game 299').playtime_min, 70); assert.equal(l.plays().length, 0); // (read for the first time only now: from before)
    s.collections = {}; newKey(); s.runs[900] = [1200, Date.now() - 60_000]; l.back(HOUR); await l.sync(); assert.equal(l.entry('Free').playtime_min, 20);
    const plays = l.plays().length;
    s.user = { id: 88, username: 'other' }; s.owned = [game(1, 'Game 1')]; s.runs[1] = [72_000, Date.now() - HOUR]; l.back(30 * HOUR); await l.sync();
    assert.equal(l.plays().length, plays); assert.equal(l.db.prepare("SELECT playtime_min m FROM entries WHERE ext_id = '1-1'").get().m, 1200);
  });
});

test('a game that never answers is passed over, whichever place it has', async () => {
  for (const broken of [1, 3]) for (const status of [500, 403]) {
    const s = site([1, 2, 3, 4, 5, 6].map((i) => game(i, `Game ${i}`))); const l = library(); s.runs = Object.fromEntries([1, 2, 3, 4, 5, 6].map((i) => [i, [600, Date.now() - DAY]]));
    s.answer[`/profile/game-sessions/summaries/${broken}`] = () => new Response('{"errors":["no"]}', { status, headers: { 'Retry-After': '900', 'Content-Type': 'application/json' } });
    await on(s, async () => {
      await l.sync(); assert.equal(l.all().length, 5, `${broken} ${status}`);
      for (let i = 0; i < 4; i++) { l.back(HOUR); await l.sync(); }
      assert.deepEqual(l.account().state.deferred_titles, []); // (not asked for in a hurry for ever)
      s.answer = {}; l.back(HOUR); await l.sync(); assert.equal(l.all().length, 6); assert.equal(l.plays().length, 0);
    });
  }
});

test('many games that never answer, at the front of the list, do not stop the rest', async () => {
  const s = site(Array.from({ length: 30 }, (_, i) => game(i + 1, `Game ${i + 1}`))); const l = library(); s.runs = Object.fromEntries(s.owned.map((g) => [g.id, [600, Date.now() - DAY]]));
  const breakThem = (...ids) => { s.answer = Object.fromEntries(ids.map((i) => [`/profile/game-sessions/summaries/${i}`, () => new Response('no', { status: 500, headers: { 'Retry-After': '900' } })])); };
  await on(s, async () => {
    breakThem(1, 2, 3, 4, 5);
    for (let i = 0; i < 3; i++) { await l.sync().catch(() => {}); if (l.account().last_sync_at) l.back(HOUR); }
    assert.equal(l.all().length, 25); assert.equal(l.plays().length, 0);
    breakThem(); for (let i = 0; i < 2; i++) { await l.sync(); l.back(HOUR); } assert.equal(l.all().length, 30); assert.equal(l.plays().length, 0);
    // the ones played last stop answering: the others are still read
    for (const i of [6, 7, 8, 9, 10]) s.runs[i] = [1200, Date.now() - 60_000]; await l.sync(); l.back(HOUR);
    breakThem(6, 7, 8, 9, 10); s.runs[20] = [1800, Date.now() - 30_000];
    for (let i = 0; i < 2; i++) { await l.sync().catch(() => {}); l.back(60_000); }
    assert.equal(l.entry('Game 20').playtime_min, 30);
  });
});

test('collections that can’t be read for once change nothing', async () => {
  for (const bad of [() => new Response('no', { status: 500, headers: { 'Retry-After': '900' } }), () => Response.json({ collections: 'x' }), () => Response.json({ errors: ['forbidden'] }, { status: 403 })]) {
    const s = site([game(1, 'One')]); s.collections = { 5: [game(2, 'Two')] }; const l = library();
    await on(s, async () => {
      await l.sync(); s.answer['/profile/collections'] = bad; l.back(HOUR); await l.sync(); s.answer = {}; l.back(HOUR);
      const at = Date.now() - 90 * 60_000; s.runs[2] = [1800, at]; await l.sync();
      assert.deepEqual(l.plays().map((p) => [p.t, p.m, p.z]), [['Two', 30, Date.parse(iso(at))]]);
    });
  }
});

test('play time that is no longer shared is said, numbers sent as text are read, and the key is in no message', async () => {
  const s = site([game(1, 'One'), game(2, 'Two'), game(3, 'Three')]); const l = library(); s.runs = { 1: [600, Date.now() - DAY] };
  await on(s, async () => {
    s.answer['/profile/game-sessions/summaries/1'] = () => Response.json({ summary: { seconds_run: '3600', last_run_at: '2026-01-02 03:04:05' } });
    await l.sync(); assert.equal(l.entry('One').playtime_min, 60); assert.equal(l.entry('One').last_played_at, Date.UTC(2026, 0, 2, 3, 4, 5));
    for (const i of [1, 2, 3]) s.answer[`/profile/game-sessions/summaries/${i}`] = () => Response.json({ errors: ['invalid api endpoint'] }, { status: 404 });
    l.back(HOUR); await l.sync(); assert.match(l.db.prepare('SELECT error FROM syncs ORDER BY id DESC').get().error, /did not say how long you played any game/); assert.equal(l.entry('One').playtime_min, 60);
    s.answer['/profile/owned-keys'] = () => Response.json({ errors: [`bad token ${KEY}`] }); l.back(HOUR); await l.sync().catch(() => {}); assert.match(l.account().last_error, /bad token …/); assert.ok(!l.account().last_error.includes(KEY));
  });
});
