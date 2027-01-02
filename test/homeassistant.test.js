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
import { homeNews, homeState } from '../src/services/homeassistant.js';
import { rebuildRollups } from '../src/services/rollup.js';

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

test('a slow Home Assistant push catches up when other accounts and the timer change together', async t => {
  const h = await home(t);
  const { sync, reporting } = h.app;
  const steam = h.account('steam');
  const xbox = h.account('xbox');
  const manual = h.game('Local Game');
  const observed = [];
  const first = Promise.withResolvers(); const resume = Promise.withResolvers();
  reporting.fetch = async (url, opts) => {
    assert.equal(String(url), WEBHOOK);
    const snapshot = JSON.parse(opts.body);
    observed.push(snapshot.playing.map(p => p.title).sort());
    if (observed.length === 1) { first.resolve(); await resume.promise; }
    return Response.json({ vestigo: true });
  };
  const tell = (id, title) => sync.applyPresence(sync.account(id), title ? [{ extId: String(id), title }] : []);
  tell(steam, 'Steam Game');
  reporting.configure('homeassistant', { on: true, config: { url: WEBHOOK } });
  const sending = reporting.send('homeassistant');
  await first.promise;
  try {
    tell(xbox, 'Xbox Game');
    assert.equal((await h.ha('POST', '/homeassistant/timer/start', { game_id: manual })).status, 200);
    const all = await h.ha('GET', '/homeassistant/state');
    assert.deepEqual(all.body.playing.map(p => p.title).sort(), ['Local Game', 'Steam Game', 'Xbox Game']);
    tell(steam, null);
  } finally { resume.resolve(); }
  await sending;
  const flush = async () => {
    await reporting.tick(Date.now(), { live: true });
    await reporting.sending.get('homeassistant');
  };
  await flush();
  assert.deepEqual(observed, [['Steam Game'], ['Local Game', 'Xbox Game']]);
  assert.equal((await h.ha('POST', '/homeassistant/timer/pause')).status, 200);
  await flush();
  assert.deepEqual(observed.at(-1), ['Xbox Game']);
  tell(xbox, null);
  await flush();
  assert.deepEqual(observed.at(-1), []);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 0);
});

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

test('a late Home Assistant command cannot change the next timer', async (t) => {
  const h = await home(t);
  const one = h.game('First');
  const two = h.game('Second');
  const first = (await h.ha('POST', '/homeassistant/timer/start', { game_id: one })).body;
  const discard = (timer) => h.ha('DELETE', '/homeassistant/timer?id=' + encodeURIComponent(timer.id));
  assert.equal((await discard(first)).status, 200);
  const next = (await h.ha('POST', '/homeassistant/timer/start', { game_id: two })).body;
  assert.ok(next.id && first.id !== next.id);
  assert.equal((await discard(first)).status, 409);
  for (const action of ['pause', 'resume', 'stop']) {
    const path = '/homeassistant/timer/' + action;
    for (const result of [await h.ha('POST', path, { id: first.id }), await h.ha('POST', path + '?id=' + first.id)]) {
      assert.equal(result.status, 409, action);
      assert.equal(result.body.code, 'timer_changed');
    }
  }
  assert.equal((await h.ha('POST', '/homeassistant/timer/stop?id=' + first.id, { id: next.id })).status, 400);
  const current = (await h.call('me', 'GET', '/timer')).body;
  assert.equal(current.id, next.id);
  assert.equal(current.paused, false);
  assert.equal((await h.ha('POST', '/homeassistant/timer/pause?id=' + next.id)).body.paused, true);
  assert.equal((await discard(next)).status, 200);
  assert.equal((await discard(next)).status, 409);
  assert.equal((await h.ha('DELETE', '/homeassistant/timer')).status, 200, 'untargeted cleanup remains idempotent');
});

for (const change of ['hidden', 'removed']) {
  test('a timer whose game was ' + change + ' stays for its owner to review', async (t) => {
    const h = await home(t);
    const game = h.game('Private game');
    const other = h.game('Visible game');
    const timer = (await h.ha('POST', '/homeassistant/timer/start', { game_id: game })).body;
    assert.ok(timer.id);
    if (change === 'hidden') h.db.prepare('UPDATE games SET hidden=1 WHERE id=?').run(game);
    else assert.equal((await h.call('me', 'DELETE', '/games/' + game)).status, 200);
    assert.equal((await h.ha('GET', '/homeassistant/state')).body.timer, null);
    for (const [method, path, body] of [
      ['POST', '/homeassistant/timer/start', { game_id: other }],
      ['POST', '/homeassistant/timer/pause', { id: timer.id }],
      ['POST', '/homeassistant/timer/resume'],
      ['POST', '/homeassistant/timer/stop', { minutes: 1 }],
      ['DELETE', '/homeassistant/timer'],
    ]) {
      const result = await h.ha(method, path, body);
      assert.equal(result.status, 409, path);
      assert.ok(!JSON.stringify(result.body).includes('Private game'));
      assert.ok(!result.body.timer);
    }
    const current = (await h.call('me', 'GET', '/timer')).body;
    assert.equal(current.id, timer.id);
    assert.equal(current.paused, false);
    assert.equal(h.db.prepare('SELECT count(*) AS n FROM sessions').get().n, 0);
  });
}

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

// Keep a webhook reply in flight across changes in Settings. No real requests.
async function slowLink(t) {
  const h = await home(t);
  const started = Promise.withResolvers();
  const reply = Promise.withResolvers();
  const report = h.app.reporting;
  report.fetch = async () => {
    started.resolve();
    return reply.promise;
  };
  const release = (ok = true) => reply.resolve(Response.json({ vestigo: true }, { status: ok ? 200 : 503 }));
  const r = await h.ha('PUT', '/homeassistant/link', { name: 'First', url: WEBHOOK, version: '1.0.0' });
  assert.equal(r.status, 200);
  // Start synchronously so the test does not depend on when the presence timer fires.
  const sent = report.send('homeassistant').catch(() => {});
  await started.promise;
  const id = h.db.prepare("SELECT id FROM api_tokens WHERE scope='home'").get().id;
  return { ...h, id, report, release, sent };
}

test('revoking while a push waits never removes a newly paired device with the same number', async (t) => {
  const h = await slowLink(t);
  const route = h.app.router.match('DELETE', '/api/v1/tokens/' + h.id);
  const removal = route.route.handler({ params: route.params });
  const fresh = h.app.auth.createHomeToken('Replacement');
  h.release();
  await h.sent; await removal;
  assert.equal(fresh.id, h.id, 'the database reused the number');
  assert.equal((await h.call(fresh.token, 'GET', '/homeassistant/state')).status, 200);
  assert.equal((await h.ha('GET', '/homeassistant/state')).status, 401);
  assert.equal((await h.call(fresh.token, 'PUT', '/homeassistant/link', { url: WEBHOOK, name: 'New' })).status, 200);
  assert.equal((await h.call('me', 'GET', '/homeassistant')).body.link.name, 'New');
});

for (const ok of [true, false]) {
  test('disconnect takes effect before a late ' + (ok ? 'success' : 'failure') + ' and stays disconnected', async (t) => {
    const h = await slowLink(t);
    const route = h.app.router.match('DELETE', '/api/v1/homeassistant');
    const disconnect = route.route.handler({});
    const linked = h.report.saved('homeassistant');
    const keys = h.db.prepare("SELECT count(*) AS n FROM api_tokens WHERE scope='home'").get().n;
    h.release(ok);
    await h.sent; await disconnect;
    assert.equal(keys, 0);
    assert.equal(linked, null);
    assert.equal(h.report.status('homeassistant').last, null);
    assert.equal(h.report.retry.has('homeassistant'), false);
    assert.equal(h.db.prepare("SELECT count(*) AS n FROM reports_sent WHERE target LIKE 'homeassistant%'").get().n, 0);
  });
}

test('a pending reconnect cannot restore the webhook after disconnect', async (t) => {
  const h = await slowLink(t);
  const link = h.app.router.match('PUT', '/api/v1/homeassistant/link');
  const req = { method: 'PUT', url: '/api/v1/homeassistant/link', headers: { authorization: 'Bearer ' + h.key.token } };
  const auth = h.app.auth.identify(req, {}, new URL(req.url, 'http://localhost'));
  const result = Promise.resolve(link.route.handler({ auth, req, cookies: {}, body: { url: WEBHOOK, name: 'Delayed' } }))
    .then(() => 200, (e) => e.status);
  const removing = h.app.router.match('DELETE', '/api/v1/homeassistant').route.handler({});
  h.release();
  await h.sent; await removing;
  assert.equal(await result, 401);
  assert.equal(h.report.saved('homeassistant'), null);
});

test('removing the final connection clears change permission even before a webhook is set', async (t) => {
  const h = await home(t);
  assert.equal((await h.ha('GET', '/homeassistant/state')).body.changes, true);
  assert.equal((await h.ha('DELETE', '/homeassistant/link')).status, 200);
  const p = (await h.call(null, 'POST', '/pair', { name: 'Replacement', for: 'homeassistant' })).body;
  await h.call('me', 'POST', '/pair/approve', { code: p.code });
  const next = (await h.call(null, 'GET', '/pair/' + p.id)).body;
  assert.equal((await h.call(next.token, 'GET', '/homeassistant/state')).body.changes, false);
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

test('Home Assistant keeps the minutes in a session split across midnight', async (t) => {
  const h = await home(t);
  const game_id = h.game('Night game', { minutes: 0 });
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  for (const ago of [1, 3, 5]) {
    const boundary = new Date(start);
    boundary.setDate(start.getDate() - ago);
    const r = await h.ha('POST', '/homeassistant/sessions', {
      game_id, minutes: 1, ended_at: new Date(boundary.getTime() + 30_000).toISOString(),
    });
    assert.equal(r.status, 200);
  }
  const state = (await h.ha('GET', '/homeassistant/state')).body;
  const days = (await h.ha('GET', '/homeassistant/days')).body;
  const sum = (rows) => rows.reduce((n, r) => n + r.minutes, 0);
  assert.equal(state.total_minutes, 3);
  assert.equal(sum(days), 3);
  assert.ok(days.every(r => Number.isInteger(r.minutes) && r.minutes >= 0));
  for (const { day } of days) {
    const after = await h.ha('GET', '/homeassistant/days?since=' + day);
    assert.deepEqual(after.body, days.filter(r => r.day >= day));
  }
  assert.equal(state.week_minutes, 3);
  assert.equal(state.platforms[0].week_minutes, 3);
  const brief = (await h.call('me', 'GET', '/summary/brief')).body;
  assert.equal(sum(brief.days), 3);
  assert.equal(brief.minutes, 3);
});

test('Home Assistant calendar and day filters accept only real calendar dates', async (t) => {
  const h = await home(t);
  for (const query of ['days?since=2026-02-29', 'calendar', 'calendar?from=2026-02-30&to=2026-03-04',
    'calendar?from=2026-03-05&to=2026-03-04', 'calendar?from=2026-01-01&to=2026-13-01']) {
    assert.equal((await h.ha('GET', '/homeassistant/' + query)).status, 400, query);
  }
  for (const query of ['days?since=2024-02-29', 'calendar?from=2024-02-29&to=2024-02-29&sessions=true']) {
    assert.equal((await h.ha('GET', '/homeassistant/' + query)).status, 200, query);
  }
});

test('an empty or nonnumeric rating leaves the previous rating and status alone', async (t) => {
  const h = await home(t);
  const game_id = h.game('Example Quest');
  const rate = (rating, status = 'playing') => h.ha('PATCH', '/homeassistant/games', { game_id, rating, status });
  assert.equal((await rate(8.5)).status, 200);
  for (const rating of ['', ' ', false, true, [], [9], '0x9', { toString: 1 }]) {
    assert.equal((await rate(rating, 'beaten')).status, 400, JSON.stringify(rating));
  }
  const g = (await h.ha('GET', '/homeassistant/games?q=example')).body[0];
  assert.equal(g.rating, 8.5);
  assert.equal(g.status, 'playing');
  assert.equal((await rate('0')).body.rating, 0);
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

test('a delayed off event leaves the newer console play intact', async (t) => {
  const h = await home(t);
  const at = Date.now() - 2 * HOUR;
  const send = (state, minutes) => h.ha('POST', '/homeassistant/device', { device: 'n64', state, at: at + minutes * MIN });
  await send('on', 0);
  await send('off', -2);
  assert.equal((await send('off', 60)).body.play?.minutes, 60);
});

test('a missing power-off yesterday cannot swallow the next console session', async (t) => {
  const h = await home(t);
  const now = Date.now();
  const send = (state, at) => h.ha('POST', '/homeassistant/device', { device: 'n64', state, at });
  await send('on', now - 24 * HOUR);
  await send('on', now - HOUR);
  const end = await send('off', now);
  assert.equal(end.body.play?.minutes, 60);
});

test('replaying a console notification leaves just one unanswered play', async (t) => {
  const h = await home(t);
  const at = Date.now() - 2 * HOUR;
  for (let i = 0; i < 2; i++) {
    await h.ha('POST', '/homeassistant/device', { device: 'n64', state: 'on', at });
    await h.ha('POST', '/homeassistant/device', { device: 'n64', state: 'off', at: at + HOUR });
  }
  assert.equal((await h.ha('GET', '/homeassistant/state')).body.plays.length, 1);
});

test('a fast device clock cannot turn a short power check into a play', async (t) => {
  const h = await home(t);
  const now = Date.now();
  await h.ha('POST', '/homeassistant/device', { device: 'n64', state: 'on', at: now - MIN });
  const off = await h.ha('POST', '/homeassistant/device', { device: 'n64', state: 'off', at: now + 5 * MIN });
  assert.equal(off.body.dropped, 'short');
  assert.equal((await h.ha('GET', '/homeassistant/state')).body.plays.length, 0);
});

test('overlapping logs and long pauses do not hide the rest of a console play', async (t) => {
  const h = await home(t);
  const game_id = h.game('Example Kart');
  const at = Date.now() - 6 * HOUR;
  const log = async (start, end, minutes) => {
    const r = await h.call('me', 'POST', '/sessions', { game_id, started_at: start, ended_at: end, minutes });
    assert.equal(r.status, 200);
  };
  const consolePlay = async (start) => {
    await h.ha('POST', '/homeassistant/device', { device: 'n64', state: 'on', at: start });
    return (await h.ha('POST', '/homeassistant/device', { device: 'n64', state: 'off', at: start + HOUR })).body;
  };
  await log(at, at + 20 * MIN, 20);
  await log(at + 5 * MIN, at + 25 * MIN, 20);
  assert.equal((await consolePlay(at)).play?.minutes, 60, 'only 25 distinct minutes');
  await log(at + 2 * HOUR, at + 3 * HOUR, 10);
  assert.equal((await consolePlay(at + 2 * HOUR)).play?.minutes, 60, '50 minutes paused');
  await log(at + 4 * HOUR, at + 4 * HOUR + 15 * MIN, 15);
  await log(at + 4 * HOUR + 30 * MIN, at + 4 * HOUR + 45 * MIN, 15);
  assert.equal((await consolePlay(at + 4 * HOUR)).dropped, 'logged', 'half covered by separate sessions');
});

test('play recorded while a console question is open needs confirmation before counting it again', async (t) => {
  const h = await home(t);
  const game_id = h.game('Example Kart');
  const at = Date.now() - 2 * HOUR;
  await h.ha('POST', '/homeassistant/device', { device: 'n64', state: 'on', at });
  const { play } = (await h.ha('POST', '/homeassistant/device', { device: 'n64', state: 'off', at: at + HOUR })).body;
  const saved = await h.call('me', 'POST', '/sessions', { game_id, minutes: 60, started_at: at });
  assert.equal(saved.status, 200);
  const path = '/homeassistant/plays/' + play.id;
  const answer = await h.ha('POST', path, { game_id });
  assert.equal(answer.status, 409);
  assert.equal(answer.body.details.code, 'already_counted');
  assert.equal(h.db.prepare('SELECT sum(minutes) AS total FROM sessions').get().total, 60);
  assert.equal((await h.ha('POST', path, { game_id, anyway: true })).status, 200);
  assert.equal((await h.ha('GET', '/homeassistant/state')).body.plays.length, 0);
});

test('a console an account counts is only a reason to look', async (t) => {
  const h = await home(t); h.account('nintendo'); const looked = [];
  h.app.sync.lookNow = (id) => { looked.push(id); return true; };
  for (const state of ['on', 'off']) assert.equal((await h.ha('POST', '/homeassistant/device', { device: 'switch.dock', name: 'Dock', console: 'switch', state })).body.play, null);
  assert.equal(looked.length, 2);
  assert.equal((await h.ha('GET', '/homeassistant/state')).body.plays.length, 0);
  assert.equal((await h.ha('POST', '/homeassistant/device', { device: 'x', name: 'Dock', console: 'switch', state: 'maybe' })).status, 400);
});

test('Home Assistant follows each account schedule when manual and automatic sync are mixed', async (t) => {
  const h = await home(t);
  const now = Date.now();
  const set = (id, mode) => h.db.prepare('UPDATE accounts SET schedule=? WHERE id=?').run(JSON.stringify({ schedule_mode: mode }), id);
  const add = (name, mode) => {
    const id = h.account('steam');
    set(id, mode);
    h.db.prepare('INSERT INTO presence(account_id,ext_id,title,started_at,last_seen_at) VALUES (?,?,?,?,?)').run(id, name, name, now - MIN, now);
    return id;
  };
  const paused = add('Manual', 'off');
  const live = add('Automatic', 'daily');
  const titles = async () => (await h.ha('GET', '/homeassistant/state')).body.playing.map(p => p.title);
  assert.deepEqual(await titles(), ['Automatic']);
  h.app.settings.set({ schedule_mode: 'off' });
  assert.deepEqual(await titles(), ['Automatic']);
  set(live, 'off');
  assert.deepEqual(await titles(), []);
  set(paused, 'daily');
  assert.deepEqual(await titles(), ['Manual']);
  assert.equal('schedule' in h.app.sync.nowPlaying()[0], false);
});

test('a busy household stays within the integration limit of 20 playing items', async (t) => {
  const h = await home(t);
  const now = Date.now();
  for (let i = 0; i < 21; i++) {
    const id = h.account('steam');
    h.db.prepare('INSERT INTO presence(account_id,ext_id,title,started_at,last_seen_at) VALUES (?,?,?,?,?)').run(id, String(i), 'Game ' + i, now - MIN, now);
  }
  const state = await h.ha('GET', '/homeassistant/state');
  assert.equal(state.status, 200);
  assert.equal(state.body.playing.length, 20);
  assert.equal(h.app.sync.nowPlaying().length, 21, 'the server still has the full list');
  assert.equal(state.body.accounts.length, 21);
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

for (const late of ['offline', 'start', 'error', 'unverified']) {
  test('a later Home Assistant push survives a slow platform poll • ' + late, async t => {
    const h = await home(t);
    const { sync } = h.app;
    const a = h.account('steam');
    const other = h.account('custom');
    const push = (id, playing) => h.call('me', 'POST', '/accounts/' + id + '/presence', { playing });
    const pending = Promise.withResolvers();
    t.mock.method(providers.steam, 'presence', () => pending.promise);
    const old = { extId: '7', title: 'Earlier' };
    const now = [{ id: '8', title: 'Current' }];
    sync.setPresencePaused(false);
    const poll = sync.pollPresence(sync.account(a));
    assert.equal((await push(other, [{ id: '8', title: 'Independent' }])).status, 200);
    assert.equal((await push(a, late === 'start' ? [] : now)).status, 200);
    if (late === 'error') pending.reject(new Error('old reply'));
    else pending.resolve(late === 'unverified' ? { unverified: true } : { playing: late === 'start' ? [old] : [] });
    await poll;
    const titles = async () => (await h.ha('GET', '/homeassistant/state')).body.playing.map(p => p.title).sort();
    assert.deepEqual(await titles(), late === 'start' ? ['Independent'] : ['Current', 'Independent']);
    await sync.pollPresence(sync.account(a));
    assert.deepEqual(await titles(), late === 'start' ? ['Earlier', 'Independent'] : ['Independent'], 'the next poll is still authoritative');
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 0);
  });
}

test('a malformed push cannot stop the current game or start a phantom title', async t => {
  const h = await home(t);
  const id = h.account('custom');
  const push = body => h.call('me', 'POST', '/accounts/' + id + '/presence', body);
  assert.equal((await push({ playing: [{ id: 0, title: 'Current' }], interval_sec: '60' })).status, 200);
  const rows = () => h.db.prepare('SELECT * FROM presence').all();
  const before = rows();
  for (const body of [
    { playing: null }, { playing: [null, 99, {}] }, { playing: [{ id: {} }] },
    { playing: [{ id: [] }] }, { playing: [{ id: false }] }, { playing: [{ title: '   ' }] },
    ...[-600, 0, '120sec', 1.25, true, [1], 86401, '9007199254740993'].map(interval_sec => ({ playing: [], interval_sec })),
  ]) {
    assert.equal((await push(body)).status, 400, JSON.stringify(body));
    assert.deepEqual(rows(), before);
  }
  assert.deepEqual((await push({ playing: [] })).body, { open: 0, closed: 1 });
});

test('a bad automation update leaves a pending platform answer usable', async t => {
  const h = await home(t);
  const { sync } = h.app;
  const a = h.account('steam');
  const pending = Promise.withResolvers();
  t.mock.method(providers.steam, 'presence', () => pending.promise);
  const poll = sync.pollPresence(sync.account(a));
  assert.equal((await h.call('me', 'POST', '/accounts/' + a + '/presence', { playing: [{ id: {} }] })).status, 400);
  pending.resolve({ playing: [{ extId: '9', title: 'Verified' }] });
  await poll;
  assert.deepEqual(sync.nowPlaying().map(p => p.title), ['Verified']);
});

test('two custom tracker automations can stop separately and pin their own totals', async t => {
  const h = await home(t);
  const a = h.account('custom'); const b = h.account('custom');
  const push = async (id, path, body) => {
    const result = await h.call('me', 'POST', '/accounts/' + id + '/' + path, body);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body;
  };
  const play = (id, on) => push(id, 'presence', { playing: on ? [{ id: 'shared' }] : [], interval_sec: 120 });
  const report = (id, mins) => push(id, 'report', { games: [{ id: 'shared', title: id === a ? 'Local A' : 'Local B', playtime_minutes: mins }] });
  const start = Date.now() + HOUR;
  t.mock.timers.enable({ apis: ['Date'], now: start });
  await report(a, 0); await report(b, 0);
  t.mock.timers.tick(10 * MIN);
  await Promise.all([play(a, true), play(b, true)]);
  t.mock.timers.tick(29 * MIN);
  await play(a, true); await play(b, true);
  t.mock.timers.tick(MIN);
  await play(a, false);
  assert.deepEqual(h.app.sync.nowPlaying().map(p => p.title), ['Local B']);
  t.mock.timers.tick(14 * MIN);
  await play(b, true);
  t.mock.timers.tick(MIN);
  await play(b, false);
  for (let i = 0; i < 2; i++) { await report(b, 45); await report(a, 30); }
  const rows = h.db.prepare(`SELECT e.account_id, e.playtime_min, s.minutes, s.confidence
    FROM sessions s JOIN entries e ON e.id=s.entry_id WHERE s.kind='play' ORDER BY e.account_id`).all();
  assert.deepEqual(rows.map(r => [r.account_id, r.playtime_min, r.minutes, r.confidence]), [[a, 30, 30, 'exact'], [b, 45, 45, 'exact']]);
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

test('a code for a TV stays pending in Home Assistant and the reverse works too', async t => {
  const h = await home(t, { changes: true });
  for (const kind of ['tv', 'homeassistant']) {
    const other = kind === 'tv' ? 'homeassistant' : 'tv';
    const pairing = (await h.call(null, 'POST', '/pair', { for: kind })).body;
    const before = h.db.prepare('SELECT COUNT(*) n FROM api_tokens').get().n;
    const mistaken = await h.call('me', 'POST', '/pair/approve', { code: pairing.code, for: other, changes: false });
    assert.equal(mistaken.status, 400);
    assert.match(JSON.stringify(mistaken.body), kind === 'tv' ? /Pair a TV/ : /Settings.*Home Assistant/);
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM api_tokens').get().n, before);
    assert.equal((await h.call(null, 'GET', '/pair/' + pairing.id)).body.status, 'pending');
    const paired = await h.call('me', 'POST', '/pair/approve', { code: pairing.code, for: kind });
    assert.equal(paired.status, 200);
    assert.equal(paired.body.for, kind);
    if (kind === 'homeassistant') assert.equal(paired.body.name, 'Home Assistant');
    assert.equal((await h.ha('GET', '/homeassistant/state')).body.changes, true);
  }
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

test('the game played last: the latest tracked day not of a hidden game, and of two that day the one played longest', () => {
  const db = openDb(':memory:');
  try {
    const now = new Date(2026, 5, 10, 12).getTime();
    const play = (id, day, minutes, kind = 'play') => {
      const at = new Date(2026, 5, day, 9).getTime();
      db.prepare("INSERT INTO sessions(entry_id, kind, source, minutes, window_start, window_end, started_at, ended_at, created_at) VALUES (?, ?, 'manual', ?, ?, ?, ?, ?, ?)").run(id, kind, minutes, at, at + minutes * MIN, at, at + minutes * MIN, at);
      rebuildRollups(db);
    };
    const last = () => homeState(db, { now }).last_played?.title ?? null;
    ['Aster', 'Briar', 'Cedar'].forEach((title, i) => {
      db.prepare('INSERT INTO games(id, title, norm_title, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(i + 1, title, title.toLowerCase());
      db.prepare("INSERT INTO entries(id, game_id, title, platform, ext_id, first_seen_at) VALUES (?, ?, ?, 'manual', ?, 1)").run(i + 1, i + 1, title, title);
    });
    assert.equal(last(), null);
    play(1, 4, 300);
    play(2, 4, 90);
    assert.equal(last(), 'Aster');
    play(2, 6, 20);
    assert.equal(last(), 'Briar');
    play(1, 6, 10);
    assert.equal(last(), 'Aster', 'less of it that day, more of it over all');
    play(3, 8, 30);
    assert.equal(last(), 'Cedar');
    db.exec('UPDATE games SET hidden = 1 WHERE id = 3');
    assert.equal(last(), 'Aster');
    db.exec('UPDATE entries SET excluded = 1 WHERE id = 1');
    rebuildRollups(db);
    assert.equal(last(), 'Briar');
  } finally { db.close(); }
});

test('Home Assistant shows the other accounts even if one sign-in or sync date is out of range', t => {
  const db = openDb(':memory:'); t.after(() => db.close());
  const now = new Date(2026, 5, 10, 12).getTime();
  const add = db.prepare("INSERT INTO accounts(platform, name, created_at, config, state, last_sync_at) VALUES ('psn', ?, 1, '{}', ?, ?)");
  const state = end => JSON.stringify({ refresh_token: 'private test value', refresh_expires_at: end });
  add.run('Expired metadata', state(1e20), now);
  add.run('New pairing', state(now + HOUR), 1e20);
  add.run('No refresh', JSON.stringify({ refresh_expires_at: now + HOUR }), null);
  const first = homeState(db, { now }).accounts;
  assert.equal(first.length, 3);
  assert.equal(first[0].sign_in_ends, null);
  assert.equal(first[1].last_sync, null);
  assert.equal(first[1].sign_in_ends, new Date(now + HOUR).toISOString());
  assert.equal(first[2].sign_in_ends, null);
  assert.ok(!JSON.stringify(first).includes('private test value'));
  db.prepare("UPDATE accounts SET last_status='error', state=? WHERE name='New pairing'").run(state(now + 2 * HOUR));
  const second = homeState(db, { now }).accounts;
  assert.equal(second[1].ok, false);
  assert.equal(second[1].sign_in_ends, new Date(now + 2 * HOUR).toISOString());
});

test('weekly trophies include exactly seven local dates and never tomorrow', t => {
  const db = openDb(':memory:'); t.after(() => db.close());
  const now = new Date(2026, 5, 10, 12).getTime();
  db.exec("INSERT INTO games(id,title,norm_title,created_at,updated_at) VALUES (1,'Fez','fez',1,1); INSERT INTO entries(id,game_id,platform,ext_id,title,first_seen_at) VALUES (1,1,'manual','Fez','Fez',1)");
  const add = db.prepare("INSERT INTO achievements(entry_id,ach_id,name,unlocked,unlocked_at,first_seen_at,updated_at) VALUES (1,?,'First',1,?,1,1)");
  for (const day of [3, 4, 10, 11]) add.run('day' + day, new Date(2026, 5, day).getTime());
  assert.equal(homeState(db, { now }).trophies_week, 2);
  assert.equal(homeState(db, { now: new Date(2026, 5, 11, 1).getTime() }).trophies_week, 2);
});
