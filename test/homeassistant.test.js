// Home Assistant's part of the API: its key, what it sees, what it may do, and console play.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { openDb } from '../src/db.js';
import { createLogger } from '../src/logger.js';
import { SyncService } from '../src/services/sync.js';
import { Settings } from '../src/services/settings.js';
import { providers } from '../src/providers/index.js';
import { dayKey } from '../src/services/stats.js';
import { homeNews } from '../src/services/homeassistant.js';

const MIN = 60_000; const HOUR = 60 * MIN;
const WEBHOOK = 'http://ha.test:8123/api/webhook/abc';
const quiet = { info() {}, warn() {}, error() {}, debug() {}, scoped() { return quiet; } };

/** A server with a password, someone signed in, and Home Assistant paired. */
async function home(t, { changes = true, password = 'correct horse' } = {}) {
  const prev = globalThis.fetch; const pushed = [];
  const { server, app, close } = createApp({ dbFile: ':memory:', password, log: createLogger({ quiet: true, file: '' }), scheduler: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  globalThis.fetch = async (url, o) => { if (String(url) !== WEBHOOK) throw new Error(`unexpected ${url}`); pushed.push(JSON.parse(o.body)); return Response.json({ vestigo: true, version: '1.0.0' }); };
  t.after(() => { globalThis.fetch = prev; close(); });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  let cookie = '';
  const call = async (as, method, path, body) => {
    const headers = { 'content-type': 'application/json', ...(as === 'me' ? { cookie } : as ? { authorization: `Bearer ${as}` } : {}) };
    const res = await prev(base + path, { method, headers, body: body && JSON.stringify(body) });
    if (as === null && path === '/auth/login') cookie = res.headers.get('set-cookie').split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  if (password) assert.equal((await call(null, 'POST', '/auth/login', { password })).status, 200);
  const p = (await call(null, 'POST', '/pair', { name: 'Home Assistant', for: 'homeassistant' })).body;
  assert.equal((await call(null, 'GET', `/pair/${p.id}`)).body.status, 'pending');
  const ok = await call('me', 'POST', '/pair/approve', { code: p.code, changes });
  assert.equal(ok.body.for, 'homeassistant');
  const key = (await call(null, 'GET', `/pair/${p.id}`)).body;
  assert.equal(key.scope, 'home');
  const { db } = app; let n = 0;
  const game = (title, { platform = 'manual', account = null, minutes = 60, hidden = 0, status = 'playing', last = Date.now() - 48 * HOUR, on = null } = {}) => {
    const id = Number(db.prepare('INSERT INTO games(title, norm_title, status, hidden, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)').run(title, title.toLowerCase(), status, hidden).lastInsertRowid);
    db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, last_played_at, first_seen_at, meta) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)').run(account, id, platform, `x${++n}`, title, minutes, last, JSON.stringify(on ? { played_on: on } : {}));
    return id;
  };
  const account = (platform) => Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state, last_sync_at, enabled) VALUES (?, 'Mine', 1, '{}', '{}', ?, 1)").run(platform, Date.now()).lastInsertRowid);
  return { call, ha: (...a) => call(key.token, ...a), key, db, app, game, account, pushed };
}
const settle = () => new Promise((ok) => setTimeout(ok, 40));

test('its key opens its own part of the API and nothing else', async (t) => {
  const h = await home(t, { changes: false }); const id = h.game('Example Quest');
  const first = await h.ha('GET', '/homeassistant/state');
  assert.equal(first.status, 200); assert.match(first.body.id, /^[0-9a-f]{6}$/, 'known from the moment the code is entered');
  for (const [m, p, b] of [['GET', '/games'], ['GET', '/settings'], ['GET', '/tokens'], ['GET', '/accounts'], ['PATCH', `/games/${id}`, { status: 'dropped' }], ['POST', '/timer/start', { game_id: id }],
    ['GET', '/homeassistant'], ['PUT', '/homeassistant', { changes: true }], ['DELETE', '/homeassistant'], ['GET', '/captures'], ['POST', '/captures/assign', {}], ['POST', '/pair/approve', { code: 'AAAAAA' }]]) {
    assert.equal((await h.ha(m, p, b)).status, 403, `${m} ${p}`);
  }
  // an older version looks a key up by its plain hash, and must not find this one: it would take it for a full one
  assert.match(h.db.prepare("SELECT token_hash FROM api_tokens WHERE scope = 'home'").get().token_hash, /^home:/);
  assert.ok(!JSON.stringify((await h.call('me', 'GET', '/tokens')).body).includes(h.key.token));
});

for (const password of ['correct horse', '']) {
  test(`a key that ended is refused ${password ? 'with a password' : 'without one'}`, async (t) => {
    const h = await home(t, { password });
    assert.equal((await h.call('me', 'DELETE', '/homeassistant')).status, 200);
    assert.equal((await h.ha('GET', '/homeassistant/state')).status, 401);
    assert.equal((await h.ha('PUT', '/homeassistant/link', { url: WEBHOOK, name: 'Home', version: '1.0.0' })).status, 401);
  });
}

test('Home Assistant keeps two players on the same game apart in reads and live reports', async t => {
  const h = await home(t);
  const { sync, reporting } = h.app;
  const first = h.account('steam'), second = h.account('steam');
  const game = h.game('Example Quest', { platform: 'steam', account: first });
  h.db.prepare(`INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at)
    VALUES (?, ?, 'steam', 'x1', 'Example Quest', 0, 1)`).run(second, game);
  const now = Date.now();
  for (const id of [first, second]) sync.applyPresence(sync.account(id), [{ extId: 'x1', title: 'Example Quest' }], { now });
  const read = async () => (await h.ha('GET', '/homeassistant/state')).body.playing;
  const both = await read();
  assert.equal(both.length, 2);
  assert.deepEqual(both.map(p => p.account_id).sort(), [first, second].sort());
  assert.ok(both.every(p => p.game_id === game && typeof p.session_key === 'string'));
  assert.notEqual(both[0].session_key, both[1].session_key);
  reporting.configure('homeassistant', { on: true, config: { url: WEBHOOK } });
  await reporting.send('homeassistant');
  assert.deepEqual(h.pushed.at(-1).playing, both);
  sync.applyPresence(sync.account(first), []);
  assert.deepEqual(await read(), [both.find(p => p.account_id === second)]);
  h.db.prepare('UPDATE games SET hidden=1 WHERE id=?').run(game);
  assert.deepEqual(await read(), []);
});

test('Home Assistant keeps an unrecognized game in one session as its library match arrives', async t => {
  const h = await home(t);
  const id = h.account('steam');
  const external = 'platform-private-321';
  h.app.sync.applyPresence(h.app.sync.account(id), [{ extId: external, title: 'Quest' }]);
  const read = async () => (await h.ha('GET', '/homeassistant/state')).body.playing[0];
  const first = await read();
  assert.equal(first.game_id, null);
  assert.ok(first.session_key);
  assert.ok(!JSON.stringify(first).includes(external));
  const game = h.game('Example Quest', { platform: 'steam', account: id });
  h.db.prepare('UPDATE entries SET ext_id=? WHERE game_id=?').run(external, game);
  const matched = await read();
  assert.equal(matched.game_id, game);
  assert.equal(matched.session_key, first.session_key);
});

test('the guarded Home Assistant discard route always requires the original timer ID', async t => {
  const h = await home(t);
  const game = h.game('Example Quest');
  const start = async () => (await h.ha('POST', '/homeassistant/timer/start', { game_id: game })).body;
  const discard = body => h.ha('POST', '/homeassistant/timer/discard', body);
  const first = await start();
  assert.ok(first.id);
  for (const id of [null, undefined, '', ' ', 1, [], {}]) assert.equal((await discard({ id })).status, 400);
  assert.equal((await discard({ id: first.id })).status, 200);
  const second = await start();
  assert.notEqual(first.id, second.id);
  assert.equal((await discard({ id: first.id })).status, 409);
  assert.equal((await h.ha('GET', '/homeassistant/state')).body.timer.id, second.id);
  assert.equal((await discard({ id: second.id })).status, 200);
  assert.equal((await discard({ id: second.id })).status, 409);
});

test('a read-only Home Assistant connection cannot discard even with the exact timer ID', async t => {
  const h = await home(t, { changes: false });
  const game = h.game('Quest');
  const timer = (await h.call('me', 'POST', '/timer/start', { game_id: game })).body;
  assert.ok(timer.id);
  assert.equal((await h.ha('POST', '/homeassistant/timer/discard', { id: timer.id })).status, 403);
  assert.equal((await h.ha('GET', '/homeassistant/state')).body.timer.id, timer.id);
});

test('Home Assistant cannot discard a timer once the game becomes private', async t => {
  const h = await home(t);
  const game = h.game('Private Quest');
  const timer = (await h.ha('POST', '/homeassistant/timer/start', { game_id: game })).body;
  h.db.prepare('UPDATE games SET hidden=1 WHERE id=?').run(game);
  const result = await h.ha('POST', '/homeassistant/timer/discard', { id: timer.id });
  assert.equal(result.status, 409);
  assert.ok(!JSON.stringify(result.body).includes('Private Quest'));
  assert.equal((await h.call('me', 'GET', '/timer')).body.id, timer.id);
});

test('changes wait for the switch', async (t) => {
  const h = await home(t, { changes: false }); const id = h.game('Example Quest');
  const all = [['POST', '/homeassistant/timer/start', { game_id: id }], ['POST', '/homeassistant/timer/stop'], ['DELETE', '/homeassistant/timer'], ['POST', '/homeassistant/sessions', { game_id: id, minutes: 5 }], ['PATCH', '/homeassistant/games', { game_id: id, status: 'beaten' }]];
  for (const [m, p, b] of all) { const r = await h.ha(m, p, b); assert.equal(r.status, 403, p); assert.equal(r.body.details.code, 'changes_off'); }
  assert.equal((await h.ha('GET', '/homeassistant/state')).body.changes, false);
  assert.equal((await h.call('me', 'PUT', '/homeassistant', { changes: true })).body.changes, true);
  assert.equal((await h.ha('GET', '/homeassistant/state')).body.changes, true);
  assert.equal((await h.ha('POST', '/homeassistant/timer/start', { game_id: id })).status, 200);
});

test('the timer is shown and pushed as it changes', async (t) => {
  const h = await home(t); h.game('Example Quest'); h.game('Private', { hidden: 1 });
  const st = await h.ha('PUT', '/homeassistant/link', { url: WEBHOOK, name: 'Home', version: '1.0.0' });
  assert.equal(st.status, 200); assert.equal(st.body.timer, null); await settle();
  assert.equal((await h.ha('POST', '/homeassistant/timer/start', { game: 'private' })).status, 404, 'a hidden game is not there');
  assert.equal((await h.ha('POST', '/homeassistant/timer/start', { game: 'Example Quest' })).status, 200);
  await settle();
  const on = h.pushed.at(-1);
  assert.equal(on.playing[0].title, 'Example Quest'); assert.equal(on.playing[0].timer, true); assert.equal(on.timer.paused, false);
  const same = (await h.ha('GET', '/homeassistant/state')).body; assert.equal(same.timer.since, on.timer.since, 'the picture stands still while it runs');
  await h.ha('POST', '/homeassistant/timer/pause'); await settle();
  assert.deepEqual(h.pushed.at(-1).playing, []); assert.equal(h.pushed.at(-1).timer.paused, true);
  assert.equal((await h.ha('POST', '/homeassistant/timer/stop')).body.reason, 'short'); await settle();
  assert.equal(h.pushed.at(-1).timer, null);
  assert.ok(!JSON.stringify(h.pushed).includes('Private'));
  // removed there: nothing more is sent and the key is dead
  assert.equal((await h.ha('DELETE', '/homeassistant/link')).status, 200);
  assert.equal((await h.ha('GET', '/homeassistant/state')).status, 401);
  assert.equal((await h.call('me', 'GET', '/homeassistant')).body.keys.length, 0);
});

test('a key revoked under API tokens ends what is sent, and only for its own Home Assistant', async (t) => {
  const h = await home(t); const id = h.game('Example Quest');
  const link = (as, name) => h.call(as, 'PUT', '/homeassistant/link', { url: WEBHOOK, name, version: '1.0.0' });
  const p = (await h.call(null, 'POST', '/pair', { name: 'Home Assistant', for: 'homeassistant' })).body;
  await h.call('me', 'POST', '/pair/approve', { code: p.code, changes: true });
  const second = (await h.call(null, 'GET', `/pair/${p.id}`)).body.token;
  await link(h.key.token, 'Old'); await link(second, 'New'); await settle();
  // the first one is taken away after the second has linked: the second keeps getting what changes
  assert.equal((await h.ha('DELETE', '/homeassistant/link')).status, 200); assert.equal((await h.ha('GET', '/homeassistant/state')).status, 401);
  const now = (await h.call('me', 'GET', '/homeassistant')).body;
  assert.deepEqual(Object.keys(now.link), ['at', 'name', 'version']); assert.equal(now.link.name, 'New'); assert.equal(now.report.on, true);
  h.pushed.length = 0; await h.call('me', 'POST', '/timer/start', { game_id: id }); await settle(); assert.ok(h.pushed.length);
  assert.equal((await h.call('me', 'DELETE', `/tokens/${now.keys[0].id}`)).status, 200);
  const after = (await h.call('me', 'GET', '/homeassistant')).body; assert.equal(after.link, null); assert.equal(after.keys.length, 0); assert.ok(!after.report?.on);
  h.pushed.length = 0; await h.call('me', 'POST', '/timer/pause'); await settle(); assert.equal(h.pushed.length, 0);
});

test('a name that fits several games asks, and the exact one wins', async (t) => {
  const h = await home(t); h.game('Quest Saga'); const two = h.game('Quest Saga II'); h.game('Quest Tales');
  const r = await h.ha('PATCH', '/homeassistant/games', { game: 'quest', rating: 8 });
  assert.equal(r.status, 409); assert.equal(r.body.details.games.length, 3);
  assert.equal((await h.ha('PATCH', '/homeassistant/games', { game: 'quest saga', rating: 8 })).body.title, 'Quest Saga');
  assert.equal((await h.ha('PATCH', '/homeassistant/games', { game_id: two, status: 'nonsense' })).status, 400);
  assert.equal((await h.ha('PATCH', '/homeassistant/games', { game_id: two, status: 'beaten' })).body.status, 'beaten');
  const news = (await h.ha('GET', '/homeassistant/state')).body.news.filter((n) => n.type === 'finished');
  assert.deepEqual(news.map((n) => n.title), ['Quest Saga II']);
  assert.equal((await h.ha('GET', '/homeassistant/games?q=saga')).body.length, 2);
});

test('play an account already counts is not logged on top', async (t) => {
  const h = await home(t); const a = h.account('steam'); const id = h.game('Counted', { platform: 'steam', account: a });
  assert.equal((await h.ha('POST', '/homeassistant/sessions', { game_id: id, minutes: 30 })).status, 409);
  const free = h.game('Board Night');
  assert.equal((await h.ha('POST', '/homeassistant/sessions', { game_id: free, minutes: 30 })).status, 200);
  const days = (await h.ha('GET', '/homeassistant/days')).body;
  assert.equal(days.reduce((n, d) => n + d.minutes, 0), 30);
  assert.ok(days.at(-1).day <= dayKey(Date.now()));
});

test('an old console leaves a question, and counts nothing until it is answered', async (t) => {
  const h = await home(t); const id = h.game('Example Kart', { on: 'Nintendo 64' }); h.game('Other', { on: 'PlayStation 2' }); const now = Date.now();
  const device = (state, at, more = {}) => h.ha('POST', '/homeassistant/device', { device: 'switch.n64', name: 'Nintendo 64', state, at: new Date(at).toISOString(), ...more });
  await device('on', now - 3 * HOUR); assert.equal((await device('off', now - 3 * HOUR + 2 * MIN)).body.dropped, 'short');
  await device('on', now - 2 * HOUR); await device('on', now - 90 * MIN);
  const { play } = (await device('off', now - HOUR)).body;
  assert.equal(play.minutes, 60); assert.equal(play.console, 'Nintendo 64');
  assert.deepEqual(play.games, [{ game_id: id, title: 'Example Kart' }], 'the games of that console');
  const before = h.db.prepare('SELECT COUNT(*) n FROM sessions').get().n;
  assert.equal(before, 0);
  assert.equal((await h.ha('GET', '/homeassistant/state')).body.plays.length, 1);
  const said = await h.ha('POST', `/homeassistant/plays/${play.id}`, { game: 'example kart' });
  assert.equal(said.status, 200, JSON.stringify(said.body)); assert.equal(said.body.session.minutes, 60);
  assert.equal((await h.ha('POST', `/homeassistant/plays/${play.id}`, { game_id: id })).status, 404, 'answered once');
  // the same hours seen again: already logged
  await device('on', now - 2 * HOUR + MIN); assert.equal((await device('off', now - HOUR)).body.dropped, 'logged');
});

test('a console an account counts is only a reason to look', async (t) => {
  const h = await home(t); h.account('nintendo'); const looked = [];
  h.app.sync.lookNow = (id) => { looked.push(id); return true; };
  for (const state of ['on', 'off']) assert.equal((await h.ha('POST', '/homeassistant/device', { device: 'switch.dock', name: 'Dock', console: 'switch', state })).body.play, null);
  assert.equal(looked.length, 2);
  assert.equal((await h.ha('GET', '/homeassistant/state')).body.plays.length, 0);
  assert.equal((await h.ha('POST', '/homeassistant/device', { device: 'x', name: 'Dock', console: 'switch', state: 'maybe' })).status, 400);
});

test('looking now: once at a time, not too often, never at a paused account', async (t) => {
  const db = openDb(':memory:'); const sync = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state, last_sync_at, enabled) VALUES ('steam', 'Mine', 1, '{}', '{}', 1, 1)").run().lastInsertRowid);
  const polls = []; sync.pollPresence = async (a) => { polls.push(a.id); };
  t.after(() => db.close());
  assert.ok(providers.steam.presence);
  assert.equal(sync.lookNow(id), true); sync.lookNow(id);
  await settle(); assert.equal(polls.length, 1);
  sync.presenceState.set(id, { lastPoll: Date.now() });
  assert.equal(sync.lookNow(id), true); await settle(); assert.equal(polls.length, 1, 'it waits its turn');
  for (const x of sync.looks.values()) clearTimeout(x);
  sync.looks.clear();
  db.prepare("UPDATE accounts SET config = '{\"presence\":\"off\"}' WHERE id = ?").run(id);
  assert.equal(sync.lookNow(id), false);
});

test('disconnecting from Settings ends the key', async (t) => {
  const h = await home(t); await h.ha('PUT', '/homeassistant/link', { url: WEBHOOK, name: 'Home' }); await settle();
  const st = (await h.call('me', 'GET', '/homeassistant')).body;
  assert.equal(st.keys.length, 1); assert.equal(st.link.name, 'Home'); assert.equal(st.report.on, true);
  const off = (await h.call('me', 'DELETE', '/homeassistant')).body;
  assert.deepEqual([off.keys, off.link, off.changes, off.report.configured], [[], null, false, false]);
  assert.equal((await h.ha('GET', '/homeassistant/state')).status, 401);
  assert.equal((await h.call('me', 'GET', '/settings')).body.homeassistant, undefined);
});

test('the same trophy earned by two accounts is news twice', () => {
  const db = openDb(':memory:'); const now = Date.now();
  const game = Number(db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Hades', 'hades', 1, 1)").run().lastInsertRowid);
  for (const name of ['Ann', 'Ben']) {
    const account = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('psn', ?, 1, '{}', '{}')").run(name).lastInsertRowid);
    const entry = Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, ?, 'psn', 'PPSA1', 'Hades', 60, 1)").run(account, game).lastInsertRowid);
    db.prepare("INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, 'A:0', 'First', 1, ?, 1, 1)").run(entry, now - HOUR);
  }
  const ids = homeNews(db, now).filter((n) => n.type === 'trophy').map((n) => n.id);
  assert.equal(ids.length, 2);
  assert.equal(new Set(ids).size, 2);
});
