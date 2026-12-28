// Reporting to other services: what is kept, what goes, and what Ryot gets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/server.js';
import { SyncService } from '../src/services/sync.js';
import { Settings } from '../src/services/settings.js';
import { Reporting } from '../src/services/reporting.js';
import { startTimer, discardTimer, timerPlaying } from '../src/services/timer.js';
import { takeSecrets } from '../src/services/secrets.js';
import { ReportError, each } from '../src/reporting/common.js';
import { homeassistant, snapshot } from '../src/reporting/homeassistant.js';
import { ryot } from '../src/reporting/ryot.js';
import { targets } from '../src/reporting/index.js';
import { dataVersion } from '../src/services/stats.js';
import { createLogger } from '../src/logger.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {}, scoped() { return quiet; } };
const LINK = 'https://ryot.test/_i/int_secret';

function library() {
  const db = openDb(':memory:');
  const account = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('manual', 'Mine', 1, '{}', '{}')").run().lastInsertRowid);
  const add = (title, { status = 'playing', igdb = null, minutes = 60, last = null, hidden = 0, ...rest } = {}) => {
    const id = Number(db.prepare('INSERT INTO games(title, norm_title, status, hidden, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)').run(title, title.toLowerCase(), status, hidden).lastInsertRowid);
    for (const [k, v] of Object.entries(rest)) db.prepare(`UPDATE games SET ${k} = ? WHERE id = ?`).run(v, id);
    db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, last_played_at, first_seen_at) VALUES (?, ?, 'manual', ?, ?, ?, ?, 1)").run(account, id, `x${id}`, title, minutes, last);
    if (igdb) db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, fetched_at) VALUES (?, ?, 'title', 1)").run(id, igdb);
    return id;
  };
  return { db, add, settings: new Settings(db) };
}
/** A made-up service that keeps what it gets. */
function shelf(over = {}) {
  const t = {
    id: 'shelf', label: 'Shelf', about: '', site: 'https://shelf.test', onPhone: true, batch: 2, got: [], fail: null,
    fields: [{ key: 'url', label: 'Address' }, { key: 'token', label: 'Token', secret: true }],
    check: (c) => ({ url: c.url.replace(/\/+$/, ''), token: c.token }), where: (c) => new URL(c.url).host,
    rows: ({ db }) => ({ rows: db.prepare('SELECT id, title, status FROM games ORDER BY id').all().map((g) => ({ key: String(g.id), sig: g.status, title: g.title, once: g.status === 'beaten' })) }),
    async send(rows, { config }) { if (t.fail) throw t.fail; t.got.push(...rows.map((r) => `${r.title}:${r.sig}@${config.token}`)); return rows.map((r) => r.key); },
    test: async () => 'fine', ...over,
  };
  return t;
}
const setUp = (r, more = {}) => r.configure('shelf', { config: { url: 'https://shelf.test/', token: 'T' }, on: true, ...more });

test('only what changed goes, and a "once" row never goes twice', async () => {
  const { db, add, settings } = library(); const t = shelf();
  const a = add('A'); add('B', { status: 'beaten' }); add('C');
  const r = new Reporting({ db, settings, targets: [t] });
  assert.equal(setUp(r).pending, 3);
  const version = dataVersion(db);
  assert.equal((await r.send('shelf')).sent, 3, 'in batches of two');
  assert.equal(dataVersion(db), version, 'answers kept in memory stay: sending changes nothing they read');
  assert.equal((await r.send('shelf')).sent, 0);
  db.prepare("UPDATE games SET status = 'paused' WHERE id = ?").run(a);
  assert.equal(r.status('shelf').pending, 1);
  t.got = []; await r.tick();
  assert.deepEqual(t.got, ['A:paused@T']);
  t.got = []; await r.send('shelf', { all: true });
  assert.deepEqual(t.got, ['A:paused@T', 'C:playing@T'], 'everything again, without the row it would add twice');
});

test('starting from now leaves out everything so far', async () => {
  const { db, add, settings } = library(); const t = shelf(); add('A'); add('B');
  const r = new Reporting({ db, settings, targets: [t] });
  assert.equal(setUp(r, { start: 'now' }).pending, 0);
  add('C'); await r.tick();
  assert.deepEqual(t.got, ['C:playing@T']);
});

test('a failed try names the box it is about', async () => {
  const { db, settings } = library(); let error;
  const r = new Reporting({ db, settings, targets: [shelf({ test: async () => { throw error; } })] });
  const at = async (e) => { error = e; return r.test('shelf', { url: 'https://shelf.test', token: 'T' }).then(() => null, (err) => err.field); };
  assert.equal(await at(new ReportError('Shelf turned down the sign-in')), 'token');
  assert.equal(await at(new ReportError('Could not reach Shelf at shelf.test')), 'url');
  assert.equal(await at(new ReportError('shelf.test answered with a web page, not Shelf. A sign-in page may be in front of it')), 'url');
  assert.equal(await at(new ReportError('Wrong folder', { field: 'folder' })), 'folder');
  assert.equal(await at(new ReportError('Shelf answered with an error (500)')), undefined, 'no box is wrong');
  await assert.rejects(r.test('shelf', { url: 'https://shelf.test' }), (err) => err.field === 'token');
});

test('what is wrong with the details of a real service is said at its own box', async () => {
  const { db, settings } = library(); let answer = () => Response.json({});
  const r = new Reporting({ db, settings, fetch: async (url) => answer(new URL(url)) });
  const at = (id, config) => r.test(id, config).then(() => assert.fail(`${id} passed`), (err) => err.field);
  assert.equal(await at('homeassistant', { url: 'http://ha.test:8123' }), 'url');
  assert.equal(await at('homeassistant', { url: 'http://ha.test:8123/api/webhook/gone' }), 'url');
  assert.equal(await at('airtable', { base: 'https://airtable.com/', token: 'T' }), 'base');
  assert.equal(await at('discord', { link: 'https://example.test/x' }), 'link');
  assert.equal(await at('slack', { link: 'https://example.test/x' }), 'link');
  assert.equal(await at('romm', { url: 'http://romm.test', token: 'two words' }), 'token');
  const matrix = { url: 'http://m.test', room: '#games:m.test', token: 'T' };
  assert.equal(await at('matrix', { ...matrix, room: 'games' }), 'room');
  answer = (u) => (u.pathname.endsWith('/whoami') ? Response.json({ user_id: '@me:m.test' }) : Response.json({ errcode: 'M_NOT_FOUND' }, { status: 404 }));
  assert.equal(await at('matrix', matrix), 'room');
  const grist = { link: 'https://docs.getgrist.com/abcdefghijkl/Games', token: 'T' };
  assert.equal(await at('grist', { ...grist, link: 'https://docs.getgrist.com' }), 'link');
  for (const [status, box] of [[401, 'token'], [403, 'token'], [404, 'link']]) { answer = () => Response.json({}, { status }); assert.equal(await at('grist', grist), box); }
});

test('a saved token is kept, hidden, and never goes to another address', async () => {
  const { db, add, settings } = library(); add('A'); const t = shelf();
  const r = new Reporting({ db, settings, targets: [t] });
  setUp(r); await r.send('shelf');
  assert.ok(!JSON.stringify(r.list()).includes('"T"'));
  assert.equal(settings.public().reporting, undefined);
  assert.equal(settings.public().reporting_last, undefined);
  assert.equal(r.configure('shelf', { config: { url: 'https://shelf.test' } }).pending, 0, 'the same place: still sent');
  assert.throws(() => r.configure('shelf', { config: { url: 'https://other.test' } }), /Type the token again/);
  await assert.rejects(r.test('shelf', { url: 'https://other.test' }), /Type the token again/);
  assert.equal(r.configure('shelf', { config: { url: 'https://other.test', token: 'U' } }).pending, 1, 'another place has nothing yet');
  r.remove('shelf');
  assert.equal(r.status('shelf').configured, false);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM reports_sent').get().n, 0);
  assert.throws(() => r.configure('shelf', { config: { url: 'https://shelf.test' } }), /Add the token/);
});

test('another hashtag, folder or room keeps the saved token; another server never gets it', async () => {
  const { db, settings } = library();
  const r = new Reporting({ db, settings, targets });
  const saved = (id) => settings.get('reporting')[id].config;
  r.configure('mastodon', { config: { url: 'https://masto.test', token: 'TOK', tags: '#gaming' } });
  r.configure('mastodon', { config: { url: 'https://masto.test', tags: '#games', visibility: 'unlisted' } });
  assert.deepEqual([saved('mastodon').token, saved('mastodon').tags, saved('mastodon').visibility], ['TOK', 'games', 'unlisted']);
  assert.throws(() => r.configure('mastodon', { config: { url: 'https://other.test', tags: '#games' } }), /Type the access token again/);
  r.configure('obsidian', { config: { url: 'http://192.168.1.20:27123', key: 'KEY', folder: 'Games' } });
  r.configure('obsidian', { config: { url: 'http://192.168.1.20:27123', folder: 'Played' } });
  assert.deepEqual([saved('obsidian').key, saved('obsidian').folder], ['KEY', 'Played']);
});

test('a failure keeps its place, waits longer each time and says nothing private', async () => {
  const { db, add, settings } = library(); add('A'); const t = shelf({ fail: new Error('https://shelf.test?token=T blew up') });
  const r = new Reporting({ db, settings, targets: [t] });
  setUp(r); const now = Date.now();
  await r.tick(now);
  const last = r.status('shelf').last;
  assert.equal(last.ok, false); assert.ok(!last.error.includes('token'));
  const first = r.retry.get('shelf').at - now;
  t.fail = new ReportError('Shelf is closed'); await r.tick(now + 60_000);
  assert.equal(r.status('shelf').last.error, last.error, 'not tried again yet');
  await r.tick(now + first + 1000);
  assert.equal(r.status('shelf').last.error, 'Shelf is closed');
  assert.ok(r.retry.get('shelf').at - Date.now() > first);
  t.fail = null; await r.send('shelf');
  assert.equal(r.status('shelf').last.sent, 1); assert.equal(r.retry.size, 0);
});

test('two sends at once are one, and a send cut off by closing writes nothing', async () => {
  const { db, add, settings } = library(); add('A'); let open;
  const t = shelf({ send: (rows) => new Promise((ok) => { open = () => ok(rows.map((x) => x.key)); }) });
  const r = new Reporting({ db, settings, targets: [t] }); setUp(r);
  const one = r.send('shelf'); assert.equal(r.send('shelf'), one);
  await new Promise((ok) => setImmediate(ok));
  assert.equal(r.busy, true);
  assert.throws(() => r.remove('shelf'), /Wait/);
  assert.throws(() => setUp(r), /Wait/);
  r.stop(); db.close(); open();
  assert.equal(await one, null);
  assert.equal(r.busy, false);
});

test('sign-ins leave the copy that goes to iCloud', () => {
  const { db, settings } = library(); const r = new Reporting({ db, settings, targets: [shelf()] }); setUp(r);
  assert.equal(takeSecrets(db).settings.reporting.shelf.config.token, 'T');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM settings WHERE value LIKE '%shelf.test%'").get().n, 0);
});

test('Ryot: finished games once with their time, games in play on a list without it', () => {
  const { db, add } = library(); const last = new Date(2025, 4, 20, 21).getTime();
  add('Beaten', { status: 'beaten', igdb: 11, minutes: 90, last, beaten_on: '2025-05-02', started_on: '2025-04-01', rating: 9 });
  add('Month only', { status: 'completed', igdb: 12, minutes: 30, last, completed_on: '2025-05' });
  add('Another year', { status: 'beaten', igdb: 13, minutes: 30, last, beaten_on: '2004' });
  add('No dates', { status: 'beaten', igdb: 14 });
  add('Playing', { igdb: 15, last }); add('Wished', { status: 'wishlist', igdb: 16, minutes: 0 });
  add('Paused', { status: 'paused', igdb: 17 }); add('No match', { status: 'beaten', last }); add('Hidden', { igdb: 18, hidden: 1 });
  const { rows, unmatched } = ryot.rows({ db }); const by = Object.fromEntries(rows.map((x) => [x.title, x]));
  assert.equal(unmatched, 1);
  assert.deepEqual(Object.keys(by).sort(), ['Another year', 'Beaten', 'Month only', 'No dates', 'Playing', 'Wished']);
  const b = by.Beaten; const seen = b.item.seen_history[0];
  assert.equal(b.once, true);
  assert.deepEqual([b.item.lot, b.item.source, b.item.identifier], ['video_game', 'igdb', '11']);
  assert.deepEqual(seen, { state: 'completed', progress: '100', ended_on: new Date(2025, 4, 2, 12).toISOString(), started_on: new Date(2025, 3, 1, 12).toISOString(), manual_time_spent: '5400' });
  assert.equal(b.item.reviews[0].rating, '90');
  assert.equal(by['Month only'].item.seen_history[0].ended_on, new Date(last).toISOString());
  for (const [title, list] of [['Another year', 'Completed'], ['No dates', 'Completed'], ['Playing', 'In Progress'], ['Wished', 'Watchlist']]) {
    assert.equal(by[title].item.seen_history.length, 0, `${title}: no made-up date`);
    assert.equal(by[title].item.collections[0].collection_name, list);
  }
});

test('Ryot over the API: tested, saved, sent, and its link never shown', async () => {
  const prev = globalThis.fetch; const got = []; let answer = () => new Response('Webhook queued for processing', { status: 202 });
  const { server, app, close } = createApp({ dbFile: ':memory:', password: '', log: createLogger({ quiet: true, file: '' }), scheduler: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  globalThis.fetch = async (url, o) => { if (!String(url).startsWith('https://ryot.test')) return prev(url, o); assert.equal(url, LINK); assert.equal(o.redirect, 'manual'); got.push(JSON.parse(o.body)); return answer(); };
  const call = async (method, path, body) => { const res = await prev(`http://127.0.0.1:${server.address().port}/api/v1/reporting${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); const text = await res.text(); assert.ok(!text.includes('int_secret'), 'the link is a password'); return { status: res.status, body: JSON.parse(text) }; };
  try {
    app.db.prepare("INSERT INTO accounts(id, platform, name, created_at, config, state) VALUES (1, 'manual', 'Mine', 1, '{}', '{}')").run();
    app.db.prepare("INSERT INTO games(id, title, norm_title, status, beaten_on, created_at, updated_at) VALUES (1, 'Example Quest', 'example quest', 'beaten', '2025-05-02', 1, 1)").run();
    app.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (1, 1, 'manual', 'x', 'Example Quest', 60, 1)").run();
    app.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, fetched_at) VALUES (1, 77, 'title', 1)").run();
    assert.equal((await call('GET', '')).body.find((t) => t.id === 'ryot').configured, false);
    assert.equal((await call('POST', '/ryot/test', { config: { url: 'https://ryot.test/' } })).status, 400);
    assert.equal((await call('POST', '/ryot/test', { config: { url: LINK } })).body.ok, true);
    assert.equal((await call('GET', '')).body.find((t) => t.id === 'ryot').configured, false, 'a test saves nothing');
    assert.deepEqual(got.pop(), { metadata: [] });
    const st = (await call('PUT', '/ryot', { config: { url: LINK } })).body;
    assert.deepEqual([st.on, st.pending, st.where, st.fields[0].value, st.fields[0].set], [false, 1, 'ryot.test', '', true]);
    for (const [res, say] of [[new Response('', { status: 302, headers: { location: 'https://x.test' } }), /somewhere else/], [new Response('<html>', { headers: { 'content-type': 'text/html' } }), /web page/], [new Response('', { status: 500 }), /500/]]) {
      answer = () => res; const bad = await call('POST', '/ryot/send'); assert.equal(bad.status, 502); assert.match(bad.body.error, say);
    }
    answer = () => new Response('', { status: 202 }); got.length = 0;
    assert.equal((await call('POST', '/ryot/send')).body.last.sent, 1);
    assert.deepEqual(got[0], { metadata: [] }, 'asked for an answer before a game that may go once');
    assert.equal(got[1].metadata[0].identifier, '77');
    await call('POST', '/ryot/send?all=true'); assert.equal(got.length, 2);
    assert.equal((await call('PUT', '/nowhere', {})).status, 404);
    assert.equal((await call('DELETE', '/ryot')).body.configured, false);
  } finally { globalThis.fetch = prev; close(); }
});

test('Home Assistant private link stays live for a long timer with no platform polls', async (t) => {
  const minute = 60_000, start = new Date(2026, 11, 15, 12).getTime();
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: start });
  const { db, add, settings } = library();
  const id = add('Long game'), other = shelf(), got = [];
  startTimer(db, db.prepare('SELECT * FROM games WHERE id = ?').get(id));
  const r = new Reporting({ db, settings, targets: [homeassistant, other],
    playing: () => [timerPlaying(db, [])].filter(Boolean),
    fetch: async (_, options) => {
      got.push({ minute: (Date.now() - start) / minute, ...JSON.parse(options.body) });
      return Response.json({ vestigo: true });
    } });
  t.after(() => { r.stop(); db.close(); });
  r.configure('homeassistant', { config: { url: 'http://ha.test:8123/api/webhook/abc' }, on: true });
  await r.tick();
  setUp(r);
  r.start();
  const advance = async () => {
    t.mock.timers.tick(5 * minute);
    await new Promise((resolve) => setImmediate(resolve));
    await r.sending.get('homeassistant');
  };
  for (let i = 5; i <= 65; i += 5) {
    await advance();
    const last = got.at(-1);
    assert.equal(last.playing[0].title, 'Long game');
    assert.ok((i - last.minute) * 60 < last.playing_seconds, 'the game must still be live at minute ' + i);
    assert.equal(other.got.length, i < 30 ? 0 : 1, 'other destinations keep their schedule');
  }
  assert.deepEqual(got.map((p) => p.minute), [0, 10, 20, 30, 40, 50, 60]);
  discardTimer(db);
  await advance();
  assert.deepEqual(got.at(-1).playing, []);
  const n = got.length;
  for (let i = 0; i < 6; i++) await advance();
  assert.equal(got.length, n, 'no repeated idle reports');
  r.stop();
  startTimer(db, db.prepare('SELECT * FROM games WHERE id = ?').get(id));
  await advance();
  assert.equal(got.length, n, 'shutdown stops refreshes');
});

test('Home Assistant retries a lost update with the latest game even on a quiet server', async (t) => {
  const start = new Date(2026, 11, 15, 12).getTime();
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: start });
  const { db, settings } = library();
  const got = [];
  let title = 'First game';
  const r = new Reporting({ db, settings, targets: [homeassistant],
    playing: () => [{ title, platform: 'xbox', started_at: start }],
    fetch: async (_, options) => {
      got.push(JSON.parse(options.body).playing[0].title);
      return Response.json({ vestigo: true }, { status: got.length === 1 ? 503 : 200 });
    } });
  t.after(() => { r.stop(); db.close(); });
  r.configure('homeassistant', { config: { url: 'http://ha.test:8123/api/webhook/abc' }, on: true });
  await r.tick();
  r.start();
  title = 'Second game';
  t.mock.timers.tick(4 * 60_000);
  await r.tick();
  assert.deepEqual(got, ['First game'], 'backoff respected');
  t.mock.timers.tick(60_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(got, ['First game', 'Second game']);
  r.remove('homeassistant');
  t.mock.timers.tick(30 * 60_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(got.length, 2, 'unlink stops refreshes');
});

test('Home Assistant: what is on now, without hidden games, and again while it lasts', async () => {
  const { db, add, settings } = library(); const now = Date.now(); const HA = 'http://ha.test:8123/api/webhook/abc';
  const id = add('Example Quest', { minutes: 120 }); add('Private', { hidden: 1 });
  const account = db.prepare('SELECT id FROM accounts').get().id;
  const sync = new SyncService({ db, settings, log: quiet }); const a = sync.account(account);
  const got = []; let answer = { vestigo: true };
  const r = new Reporting({ db, settings, targets: [homeassistant], playing: () => sync.nowPlaying(), fetch: async (url, o) => { assert.equal(url, HA); got.push(JSON.parse(o.body)); return Response.json(answer); } });
  sync.onPresence = () => r.presence();
  const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((ok) => setTimeout(ok, 5)); };
  assert.throws(() => r.configure('homeassistant', { config: { url: 'http://ha.test:8123' } }), /api.webhook/);
  answer = null; await assert.rejects(r.test('homeassistant', { url: HA }), /not the Vestigo integration/);
  answer = { vestigo: true }; await r.test('homeassistant', { url: HA });
  assert.equal(got.pop().test, true); got.length = 0;
  r.configure('homeassistant', { config: { url: HA }, on: true });
  await r.tick(); await r.tick();
  assert.equal(got.length, 1, 'the same state goes once');
  assert.deepEqual(got[0].playing, []); assert.equal(got[0].total_minutes, 180);
  sync.applyPresence(a, [{ extId: `x${id}`, title: 'Example Quest' }, { extId: `x${id + 1}`, title: 'Private' }]); await settle();
  assert.deepEqual(got.at(-1).playing.map((p) => p.title), ['Example Quest']);
  assert.ok(!JSON.stringify(got).includes('Private'));
  const n = got.length; sync.applyPresence(a, [{ extId: `x${id}`, title: 'Example Quest' }]); await settle();
  assert.ok(got.length <= n + 1, 'a poll that finds the same says nothing new');
  assert.notEqual(homeassistant.rows({ db, playing: () => sync.nowPlaying(), now }).rows[0].sig, homeassistant.rows({ db, playing: () => sync.nowPlaying(), now: now + 11 * 60_000 }).rows[0].sig, 'repeated while it lasts');
  sync.applyPresence(a, []); await settle();
  assert.deepEqual(got.at(-1).playing, []);
  assert.deepEqual(snapshot(openDb(':memory:')).last_played, null, 'an empty library');
});

test('Ryot: a finished game whose answer is lost is never added twice', async () => {
  const { db, add, settings } = library();
  add('Done', { status: 'beaten', igdb: 7, beaten_on: '2025-03-09' });
  const there = { seen: 0, listed: 0 }; let fault = null;
  const fetch = async (_url, { body }) => {
    const { metadata } = JSON.parse(body);
    const f = metadata.length || fault === 'off' ? fault : null;
    if (f === 'off') throw new TypeError('fetch failed');
    if (f === 'refused') return new Response('no', { status: 400 });
    for (const m of metadata) { there.seen += m.seen_history.length; there.listed += m.collections.filter((c) => c.collection_name === 'Completed').length; }
    if (f === 'lost') throw new TypeError('fetch failed');
    return f === 'gateway' ? new Response('', { status: 502 }) : Response.json('ok');
  };
  const r = new Reporting({ db, settings, targets: [ryot], fetch });
  const again = () => { r.remove('ryot'); r.configure('ryot', { config: { url: LINK }, on: true }); Object.assign(there, { seen: 0, listed: 0 }); };
  for (const [how, sent] of [['off', { seen: 1, listed: 0 }], ['refused', { seen: 1, listed: 0 }], ['lost', { seen: 1, listed: 1 }], ['gateway', { seen: 1, listed: 1 }]]) {
    again();
    fault = how; await assert.rejects(r.send('ryot'));
    fault = null; await r.send('ryot'); await r.send('ryot', { all: true });
    assert.equal(there.seen, sent.seen, `${how}: added once`);
    assert.equal(there.listed > 0, sent.listed > 0, how);
  }
});

test('one game a service will not take holds up no other, and says why', async () => {
  const { db, add, settings } = library(); for (const x of 'ABCDEFG') add(x);
  const asked = []; let no = new Set(['A', 'E']);
  const t = shelf({ batch: 3, async send(rows) { return each(rows, async (r) => { asked.push(r.title); if (no.has(r.title)) throw new ReportError(`Shelf won’t hold ${r.title}`); }); } });
  const r = new Reporting({ db, settings, targets: [t] }); setUp(r);
  const last = await r.send('shelf');
  assert.deepEqual([last.ok, last.sent, last.refused, last.why], [true, 5, 2, 'Shelf won’t hold A']);
  assert.equal(r.status('shelf').pending, 2);
  add('H'); asked.length = 0; await r.send('shelf');
  assert.deepEqual(asked, ['A', 'E', 'H'], 'the same batch, in its own order');
  assert.equal(r.status('shelf').last.sent, 1);
  // nothing but refusals is a failure, looked at again within half an hour however often it fails
  for (let i = 0; i < 6; i++) await assert.rejects(r.send('shelf'), /won’t hold A/);
  assert.ok(r.retry.get('shelf').at - Date.now() <= 30 * 60_000);
  no = new Set(); assert.equal((await r.send('shelf')).sent, 2);
  assert.equal(r.status('shelf').last.refused, undefined);
});

test('a batch turned down whole goes last next time; a service that is away is left alone at once', async () => {
  const { db, add, settings } = library(); for (const x of 'ABCDEF') add(x);
  let calls = []; let err = null;
  const t = shelf({ async send(rows) { calls.push(rows.map((r) => r.title).join('')); if (err) throw err; if (rows.some((r) => 'AC'.includes(r.title))) throw new ReportError('Shelf did not accept that'); return rows.map((r) => r.key); } });
  const r = new Reporting({ db, settings, targets: [t] }); setUp(r);
  await assert.rejects(r.send('shelf')); assert.deepEqual(calls, ['AB', 'CD'], 'two in a row: it stops');
  calls = []; assert.equal((await r.send('shelf')).sent, 2); assert.deepEqual(calls.slice(0, 1), ['EF']);
  calls = []; err = new ReportError('Could not reach Shelf', { whole: true }); await assert.rejects(r.send('shelf')); assert.equal(calls.length, 1);
});

test('a service that is slow to answer keeps no other one waiting', async () => {
  const { db, add, settings } = library(); add('A'); let open;
  const slow = shelf({ id: 'slow', send: (rows) => new Promise((ok) => { open = () => ok(rows.map((r) => r.key)); }) }); const quick = shelf();
  const r = new Reporting({ db, settings, targets: [slow, quick] });
  for (const id of ['slow', 'shelf']) r.configure(id, { config: { url: 'https://shelf.test/', token: 'T' }, on: true });
  const round = r.tick(); await new Promise((ok) => setTimeout(ok, 20));
  assert.equal(quick.got.length, 1); open(); await round;
  assert.equal(r.status('slow').last.sent, 1);
});
