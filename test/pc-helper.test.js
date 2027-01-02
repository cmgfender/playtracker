// PC games: what the helper on a Windows PC saw running becomes sessions and live play, and a GOG or Epic game
// Galaxy counts is never counted a second time.
import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { applyItems, parseAccount, takeRetold } from '../src/services/sync.js';
import { sendPc } from './helpers/pc.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const utc = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
let app; let base; let db; let key;
const api = async (method, url, body) => (await fetch(`${base}/api/v1${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })).json();
const connect = async (...platforms) => { const out = []; for (const platform of platforms) out.push((await api('POST', '/accounts', { platform, config: {} })).id); return out; };
const pcKey = async () => (await api('POST', '/galaxy/keys', {})).token;
const say = async (body, k = key) => { const r = await sendPc(base, k, { pc: 'DESKTOP-7', now: Date.now(), ...body }); assert.deepEqual([r.status, r.genuine], [200, true], r.text); return r.body; };
const watch = (sessions = [], playing = []) => ({ watch: { sessions, playing } });
const g = (store, title, start, end, more = {}) => ({ store, title, start, ...(end ? { end } : {}), ...more });
const games = () => db.prepare('SELECT g.title, e.platform, e.playtime_min FROM entries e JOIN games g ON g.id = e.game_id ORDER BY g.title, e.platform').all().map((x) => Object.values(x));
const plays = () => db.prepare("SELECT g.title, e.platform, s.minutes, s.started_at a, s.ended_at b, s.device FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id WHERE s.kind = 'play' ORDER BY s.started_at").all().map((x) => Object.values(x));
const galaxy = (list) => ({ times: list.map(([k, , m]) => ({ user: '1', key: k, minutes: String(m) })), played: list.map(([k, , , at]) => ({ user: '1', key: k, at: utc(at) })), names: list.map(([k, t]) => ({ user: '1', key: k, type: 'title', value: JSON.stringify({ title: t }) })), extras: [] });
const nowPlaying = async () => { const r = await api('GET', '/now-playing'); return (r.items || r.playing || r).map((x) => [x.title, x.platform, x.started_at]); };

describe('PC games', () => {
  beforeEach(async () => {
    app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${app.server.address().port}`; db = app.app.db;
  });
  afterEach(() => app.close());
  const T = Math.floor((Date.now() - 5 * HOUR) / 1000) * 1000;

  test('a sitting becomes a session at its real times, once, however often it is sent', async () => {
    await connect('pcgames'); key = await pcKey();
    await say(watch());
    const one = g('battlenet', 'Diablo IV', T, T + 90 * MIN, { game: 'fenris' });
    for (let i = 0; i < 3; i++) await say(watch([one]));
    await say(watch([one, g('battlenet', 'Diablo IV', T + 2 * HOUR, T + 2.5 * HOUR, { game: 'fenris' }), g('riot', 'VALORANT', T + 3 * HOUR, T + 3.5 * HOUR)]));
    assert.deepEqual(games(), [['Diablo IV', 'pcgames', 120], ['VALORANT', 'pcgames', 30]]);
    assert.deepEqual(plays(), [['Diablo IV', 'pcgames', 90, T, T + 90 * MIN, 'Battle.net'], ['Diablo IV', 'pcgames', 30, T + 2 * HOUR, T + 2.5 * HOUR, 'Battle.net'], ['VALORANT', 'pcgames', 30, T + 3 * HOUR, T + 3.5 * HOUR, 'Riot']]);
    assert.equal(db.prepare("SELECT name FROM api_tokens WHERE scope = 'helper'").get().name, 'DESKTOP-7');
  });
  test('two PCs, and a clock that is hours off', async () => {
    await connect('pcgames'); key = await pcKey(); const other = await pcKey();
    await say(watch([g('ea', 'Mass Effect', T, T + HOUR)]));
    const off = -7 * HOUR;
    await say({ now: Date.now() + off, ...watch([g('ea', 'Mass Effect', T + off + 2 * HOUR, T + off + 3 * HOUR)]) }, other);
    const p = plays(); assert.equal(p.length, 2); assert.ok(Math.abs(p[1][3] - (T + 2 * HOUR)) < 5000, 'put right by the server’s clock');
    await say({ now: Date.now() + off, ...watch([g('ea', 'Mass Effect', T + off + 2 * HOUR, T + off + 3 * HOUR)]) }, other);
    assert.equal(plays().length, 2);
  });
  test('live: shown while it runs on either PC, with its real start, and gone when it ends', async () => {
    await connect('pcgames'); key = await pcKey(); const other = await pcKey();
    const start = Date.now() - 20 * MIN;
    await say(watch([], [g('ubisoft', 'Anno 1800', start)]));
    assert.deepEqual(await nowPlaying(), [['Anno 1800', 'pcgames', start]]);
    await say(watch(), other);
    assert.equal((await nowPlaying()).length, 1, 'a second PC that plays nothing does not end it');
    await say(watch([g('ubisoft', 'Anno 1800', start, Date.now())]));
    assert.deepEqual(await nowPlaying(), []);
    assert.deepEqual(plays().map((x) => x.slice(0, 4)), [['Anno 1800', 'pcgames', 20, start]]);
  });
  test('a GOG game Galaxy counts: its total counts, what was seen says when', async () => {
    await connect('gog', 'pcgames'); key = await pcKey();
    const old = Date.now() - 90 * DAY;
    await say({ ...galaxy([['gog_1', 'Fez', 600, old]]), ...watch() });
    db.exec(`UPDATE accounts SET state = json_set(state, '$.galaxy.seen."1".at', ${Date.now() - 2 * HOUR}), last_sync_at = ${Date.now() - 2 * HOUR}; UPDATE entries SET last_synced_at = ${Date.now() - 2 * HOUR}; UPDATE snapshots SET taken_at = ${Date.now() - 2 * HOUR}`);
    const a = Date.now() - 50 * MIN; const b = Date.now() - 5 * MIN; const fez = { game: '1', galaxy: true };
    await say({ same: true, ...watch([], [g('gog', 'Fez', a, null, fez)]) });
    assert.deepEqual(await nowPlaying(), [['Fez', 'gog', a]]);
    await say({ same: true, ...watch([g('gog', 'Fez', a, b, fez)]) });
    assert.deepEqual(plays(), [], 'not counted by itself');
    await say({ ...galaxy([['gog_1', 'Fez', 645, b]]), ...watch() });
    assert.deepEqual(games(), [['Fez', 'gog', 645]]);
    assert.deepEqual(plays().map((x) => x.slice(0, 5)), [['Fez', 'gog', 45, a, b]]);
  });
  test('GOG connected after months of PC games: those evenings move to it', async () => {
    await connect('pcgames'); key = await pcKey(); await say(watch());
    db.exec(`UPDATE accounts SET created_at = ${Date.now() - 40 * DAY}`);
    const fez = { game: '1', galaxy: true }; const d = (n) => Date.now() - n * DAY;
    await say(watch([g('gog', 'Fez', d(30), d(30) + HOUR, fez), g('gog', 'Fez', d(20), d(20) + HOUR, fez)]));
    assert.deepEqual(games(), [['Fez', 'pcgames', 120]]);
    await connect('gog');
    assert.equal((await say({ same: true, ...watch() })).send_all, true, 'the PC is asked for the whole list');
    await say({ ...galaxy([['gog_1', 'Fez', 600, d(20) + HOUR]]), ...watch() });
    assert.equal(games().reduce((n, x) => n + x[2], 0), 600, JSON.stringify(games()));
    assert.equal((await say({ same: true, ...watch() })).send_all, undefined);
  });
  // ---------- Steam and Xbox, whose accounts count for themselves ----------
  const ME = '76561198000000001';
  /** An account that was read two hours ago, with these totals: [id, title, minutes]. */
  const store = (platform, list, state = {}) => {
    const ago = Date.now() - 2 * HOUR;
    const id = Number(db.prepare("INSERT INTO accounts(platform, name, config, state, created_at, enabled) VALUES (?, 'me', '{}', ?, ?, 1)").run(platform, JSON.stringify(state), ago - DAY).lastInsertRowid);
    const account = () => parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
    const read = (items, now = Date.now()) => {
      applyItems(db, account(), items.map(([extId, title, playtimeMin, lastPlayedAt = ago - DAY]) => ({ extId, title, playtimeMin, lastPlayedAt })), { settings: app.app.settings.all(), now, initial: !account().last_sync_at });
      db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(now, id);
    };
    read(list, ago);
    return { id, account, read, poll: (playing) => app.app.sync.applyPresence(account(), app.app.sync.withPc(account(), playing), { intervalSec: 120 }) };
  };
  const spans = () => db.prepare('SELECT started_at a, ended_at b FROM presence ORDER BY id').all().map((x) => Object.values(x));

  test('Steam: its own total counts, at the times the PC saw, whatever Steam says is running', async () => {
    const steam = store('steam', [['1145360', 'Hades', 600]], { steamid64: ME }); await connect('pcgames'); key = await pcKey(); await say(watch());
    const a = Date.now() - 50 * MIN; const b = Date.now() - MIN; const hades = { game: '1145360' };
    const seen = (...x) => { const w = watch(...x); w.watch.steam_user = ME; return w; };
    await say(seen([], [g('steam', 'Hades', a, null, hades)]));
    assert.deepEqual(await nowPlaying(), [['Hades', 'steam', a]]);
    steam.poll([]); assert.deepEqual(spans(), [[a, null]], 'a private profile does not end it');
    await say(seen([g('steam', 'Hades', a, b, hades)]));
    steam.poll([{ extId: '1145360', title: 'Hades' }]); assert.deepEqual(spans(), [[a, b]], 'Steam still calling it running for a moment does not bring it back');
    steam.read([['1145360', 'Hades', 649, b]]);
    assert.deepEqual(games(), [['Hades', 'steam', 649]]); assert.deepEqual(plays().map((x) => x.slice(0, 5)), [['Hades', 'steam', 49, a, b]]);
  });
  test('Steam, with Vestigo away while it ran: the sitting still finds its times', async () => {
    const steam = store('steam', [['1145360', 'Hades', 600]], { steamid64: ME }); await connect('pcgames'); key = await pcKey();
    const a = Date.now() - 80 * MIN; const b = Date.now() - 40 * MIN;
    for (let i = 0; i < 2; i++) await say(watch([g('steam', 'Hades', a, b, { game: '1145360' })]));
    assert.deepEqual(spans(), [[a, b]]); steam.read([['1145360', 'Hades', 640, b]]);
    assert.deepEqual(plays().map((x) => x.slice(0, 5)), [['Hades', 'steam', 40, a, b]]);
  });
  test('somebody else’s Steam on this PC is nobody’s play here', async () => {
    store('steam', [['1145360', 'Hades', 600]], { steamid64: ME }); await connect('pcgames'); key = await pcKey();
    const w = watch([g('steam', 'Hades', T, T + HOUR, { game: '1145360' })], [g('steam', 'Portal', T + 2 * HOUR, null, { game: '400' })]); w.watch.steam_user = '76561198000000999';
    await say(w); assert.deepEqual(spans(), []); assert.deepEqual(plays(), []); assert.deepEqual(games(), [['Hades', 'steam', 600]]);
  });
  test('Steam not connected: PC games counts it, and hands it over once Steam is', async () => {
    await connect('pcgames'); key = await pcKey(); await say(watch());
    const d = (n) => Date.now() - n * DAY;
    await say(watch([g('steam', 'Hades', d(3), d(3) + HOUR, { game: '1145360' }), g('battlenet', 'Diablo IV', d(2), d(2) + HOUR)]));
    assert.deepEqual(games(), [['Diablo IV', 'pcgames', 60], ['Hades', 'pcgames', 60]]);
    const steam = store('steam', [], { steamid64: ME });
    await say(watch([g('steam', 'Hades', T, T + HOUR, { game: '1145360' })]));
    assert.deepEqual(games(), [['Diablo IV', 'pcgames', 60], ['Hades', 'pcgames', 60]], 'from now on Steam counts it');
    db.exec('UPDATE accounts SET last_sync_at = NULL WHERE id = ' + steam.id); steam.read([['1145360', 'Hades', 200, d(3) + HOUR], ['2344520', 'Diablo IV', 900, d(2) + HOUR]]); takeRetold(db, steam.account(), 0);
    assert.deepEqual(games().filter((x) => x[2]), [['Diablo IV', 'pcgames', 60], ['Diablo IV', 'steam', 900], ['Hades', 'steam', 200]], 'the evening is in Steam’s total; Battle.net’s is not');
  });
  test('Xbox: a PC game gets its times, and the console goes on', async () => {
    const xbox = store('xbox', [['1777860928', 'Halo Infinite', 600], ['5', 'Forza', 90]]); await connect('pcgames'); key = await pcKey();
    const a = Date.now() - 60 * MIN; const b = Date.now() - 2 * MIN; const halo = { game: '1777860928' };
    await say(watch([], [g('xbox', 'Halo Infinite', a, null, halo)]));
    xbox.poll([{ extId: '5', title: 'Forza', device: 'Scarlett' }]);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM presence WHERE ended_at IS NULL').get().n, 2);
    await say(watch([g('xbox', 'Halo Infinite', a, b, halo)]));
    xbox.poll([{ extId: '5', title: 'Forza', device: 'Scarlett' }, { extId: '1777860928', title: 'Halo Infinite', device: 'Win32' }]);
    assert.deepEqual(spans()[0], [a, b]);
    xbox.read([['1777860928', 'Halo Infinite', 658, b], ['5', 'Forza', 90]]);
    assert.deepEqual(plays().map((x) => x.slice(0, 5)), [['Halo Infinite', 'xbox', 58, a, b]]);
    xbox.poll([{ extId: '1777860928', title: 'Halo Infinite', device: 'Scarlett' }]);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM presence WHERE ended_at IS NULL').get().n, 1, 'the same game on the console is played there');
  });
  test('not connected: counted for the hint, kept nowhere; paused: nothing comes in', async () => {
    await connect('gog'); key = await pcKey();
    await say(watch([g('riot', 'VALORANT', T, T + HOUR)]));
    assert.deepEqual(games(), []); assert.deepEqual((await api('GET', '/galaxy')).not_connected, { pcgames: 1 });
    const [id] = await connect('pcgames'); assert.deepEqual((await api('GET', '/galaxy')).not_connected, {});
    await api('PATCH', `/accounts/${id}`, { enabled: false });
    await say(watch([g('riot', 'VALORANT', T, T + HOUR)], [g('riot', 'VALORANT', T + 2 * HOUR)]));
    assert.deepEqual(games(), []); assert.deepEqual(await nowPlaying(), []);
  });
  test('the same sitting from another tracker counts once', async () => {
    const [pc] = await connect('pcgames'); key = await pcKey(); await say(watch());
    db.exec(`INSERT INTO accounts(platform, name, config, created_at, enabled) VALUES ('activitywatch', 'AW', '{}', ${T - DAY}, 1)`);
    const aw = db.prepare("SELECT id FROM accounts WHERE platform = 'activitywatch'").get().id;
    await app.app.sync.report(aw, [{ extId: 'x', title: 'Hades', sessions: [{ key: 'a', start: T, end: T + HOUR, minutes: 60 }], playtimeMin: 60, lastPlayedAt: T + HOUR }]);
    await say(watch([g('folder', 'Hades', T + 10_000, T + HOUR - 10_000)]));
    assert.equal(games().reduce((n, x) => n + x[2], 0), 60, `${pc} ${JSON.stringify(games())}`);
  });
  test('another Galaxy user in a combined report cannot add PC minutes or change live play', async () => {
    await connect('pcgames','gog'); key = await pcKey();
    await say({ ...galaxy([['gog_1','Fez',100,T]]), ...watch() });
    const fresh = await api('POST','/galaxy/keys',{});
    const second = galaxy([['gog_2','Theirs',200,T]]);
    for (const table of ['times','played','names']) for (const row of second[table]) row.user='2';
    const mixed = { ...second, ...watch([g('ea','Their game',T,T+HOUR)], [g('riot','Still playing',Date.now()-MIN)]) };
    const res = await sendPc(base,fresh.token,mixed);
    assert.equal(res.status,409);
    assert.equal(res.body.details.code,'other_person');
    assert.deepEqual(games(),[['Fez','gog',100]]);
    assert.deepEqual(await nowPlaying(),[]);
    assert.deepEqual(plays(),[]);
    const pcs = (await api('GET','/galaxy')).pcs;
    assert.equal(pcs.find(p=>p.id===fresh.id).last_used_at,null);
  });

  test('a first rejected report cannot show a connected PC because a different PC already synced', async () => {
    await connect('pcgames'); key = await pcKey();
    await say(watch());
    const fresh = await api('POST','/galaxy/keys',{});
    const res = await sendPc(base,fresh.token,{ watch:{ sessions: 'invalid' } });
    assert.equal(res.status,400);
    const pcs = async () => (await api('GET','/galaxy')).pcs.find(p=>p.id===fresh.id);
    assert.equal((await pcs()).last_used_at,null);
    await say(watch(),fresh.token);
    assert.ok((await pcs()).last_used_at);
  });
  test('launcher-only reports leave the other accounts alone and show sharing choices for just this PC', async () => {
    await connect('pcgames','gog','epic'); key = await pcKey();
    await say({ pc:'Linux PC', share:'galaxy', from:['Lutris'], games:[
      {key:'gog_8',title:'Fez',minutes:36}, {key:'pcgames_lutris:other',title:'Other game',minutes:20},
    ] });
    assert.deepEqual(games(),[['Fez','gog',36]]);
    const state = await api('GET','/galaxy');
    assert.deepEqual(state.pcs[0].share,['galaxy']);
    assert.equal(state.accounts.find(a=>a.platform==='pcgames').last_sync_at,null);
    assert.deepEqual(Object.keys(state.pcs[0]).sort(),['created_at','id','last_used_at','name','share']);
    const next = await pcKey();
    await say({ pc:'Windows PC', share:'pcgames', ...watch() },next);
    assert.deepEqual((await api('GET','/galaxy')).pcs.map(p=>p.share),[['galaxy'],['pcgames']]);
  });

  test('pause blocks library, live and session writes only for that PC, including status-only requests', async () => {
    await connect('gog', 'pcgames');
    const a = await api('POST', '/galaxy/keys', {}); key = a.token;
    const other = await pcKey();
    const route = '/galaxy/pcs/' + a.id + '/pause';
    const report = { share: 'galaxy,pcgames,live', ...watch([], [g('riot', 'First', Date.now() - MIN)]) };
    await say(report);
    await say({ ...report, ...watch([], [g('ea', 'Second', Date.now() - MIN)]) }, other);
    assert.equal((await nowPlaying()).length, 2);
    assert.ok((await api('POST', route, { paused: 'false' })).error);
    assert.deepEqual(await api('POST', route, { paused: true }), { ok: true, paused: true });
    const blocked = await api('GET', '/galaxy');
    assert.equal(blocked.pcs[0].paused, true);
    assert.equal(blocked.pcs[1].paused, undefined);
    assert.deepEqual((await nowPlaying()).map(x => x[0]), ['Second']);
    const more = { ...report, ...galaxy([['gog_1', 'Fez', 60, T]]), ...watch([g('ea', 'Private', T, T + HOUR)]) };
    assert.equal((await say(more)).pc_paused, true);
    assert.equal((await say({ check: true })).pc_paused, true);
    assert.equal((await api('GET', '/galaxy')).pcs[0].last_used_at, blocked.pcs[0].last_used_at);
    assert.deepEqual(games(), []);
    await say(watch([g('ea', 'Public', T, T + HOUR)]), other);
    assert.deepEqual(games(), [['Public', 'pcgames', 60]]);
    await api('POST', route, { paused: false });
    assert.equal((await say({ check: true })).pc_paused, false);
    await say(more);
    assert.ok(games().some(x => x[0] === 'Fez'));
    await api('DELETE', '/tokens/' + a.id);
    assert.ok((await api('POST', route, { paused: true })).error);
    assert.equal((await sendPc(base, key, { check: true })).status, 410);
  });

  test('odd messages are read or refused, never a fault', async () => {
    await connect('pcgames'); key = await pcKey();
    const bad = [null, 1, [], 'x', {}, { store: '__proto__', title: 'x', start: T, end: T + HOUR }, { store: 'toString', title: 'x', start: T, end: T + HOUR }, { store: 'ea', title: '  ', start: T, end: T + HOUR }, { store: 'ea', title: {}, start: T, end: T + HOUR },
      g('ea', 'Backwards', T + HOUR, T), g('ea', 'Tomorrow', Date.now() + DAY, Date.now() + DAY + HOUR), g('ea', 'Forever', T - 30 * DAY, T), g('ea', 'Blink', T, T + 5000), { ...g('ea', 'Text', T, 1), end: String(T + HOUR) }];
    await say(watch(bad, bad));
    assert.deepEqual(games(), []);
    for (const w of [{ sessions: {} }, { sessions: 'x' }, { playing: 5 }, { sessions: Array(1001).fill({}) }]) assert.equal((await sendPc(base, key, { watch: w })).status, 400);
    for (const w of [1, 'x', [], null]) assert.ok((await sendPc(base, key, { watch: w })).status < 500);
    await say(watch([g('ea', `<img src=x>\n${'y'.repeat(999)}`, T, T + HOUR)]));
    assert.equal(games()[0][0].length <= 300, true);
  });

  for (const change of ['disconnect', 'switch to Galaxy only', 'turn off live sharing']) {
    test(change + ' removes only this PC from Now Playing and the next heartbeat cannot restore it', async () => {
      await connect('pcgames', 'gog');
      const a = await api('POST', '/galaxy/keys', {});
      key = a.token;
      const other = await pcKey();
      const live = (title) => ({ share: 'pcgames,live', ...watch([], [g('riot', title, Date.now() - MIN)]) });
      const otherGame = live('Other PC');
      await say(live('First PC'));
      await say(otherGame, other);
      assert.equal((await nowPlaying()).length, 2);
      if (change === 'disconnect') assert.ok((await api('DELETE', '/tokens/' + a.id)).ok);
      else if (change === 'switch to Galaxy only') await say({ share: 'galaxy', same: true });
      else await say({ share: 'pcgames', ...watch() });
      assert.deepEqual((await nowPlaying()).map(x => x[0]), ['Other PC']);
      await say(otherGame, other);
      assert.deepEqual((await nowPlaying()).map(x => x[0]), ['Other PC']);
      assert.deepEqual(plays(), []);
    });
  }

  test('a reconnected account never inherits another player’s live game', async () => {
    const [id] = await connect('pcgames', 'gog');
    key = await pcKey();
    const other = await pcKey();
    await say(watch([], [g('ea', 'Earlier player', Date.now() - MIN)]));
    assert.equal((await nowPlaying()).length, 1);
    await api('DELETE', '/accounts/' + id);
    assert.ok(!app.app.sync.account(id));
    const [next] = await connect('pcgames');
    assert.ok(next && next !== id);
    await say(watch(), other);
    assert.deepEqual(await nowPlaying(), []);
  });

  test('a newly paired PC needs its own launcher snapshot even when the database reuses a key number', async () => {
    await connect('gog');
    const first = await api('POST', '/galaxy/keys', {}); key = first.token;
    await say({ share: 'galaxy', ...galaxy([['gog_1', 'Fez', 100, T]]) });
    assert.ok(!(await say({ share: 'galaxy', same: true })).send_all);
    await api('DELETE', '/tokens/' + first.id);
    const second = await api('POST', '/galaxy/keys', {});
    assert.equal((await say({ share: 'galaxy', same: true }, second.token)).send_all, true);
    assert.deepEqual(games(), [['Fez', 'gog', 100]]);
  });

  test('stopping a running session does not count it twice after disconnect and reconnect', async () => {
    await connect('pcgames');
    const first = await api('POST', '/galaxy/keys', {}); key = first.token;
    const session = g('riot', 'One game', T, T + HOUR);
    await say(watch([session]));
    await api('DELETE', '/tokens/' + first.id);
    await say(watch([session]), await pcKey());
    assert.deepEqual(games(), [['One game', 'pcgames', 60]]);
    assert.equal(plays().length, 1);
  });

  test('an Accounts pause is not a successful sync from an offline gaming PC', async () => {
    const [id] = await connect('pcgames');
    const pc = await api('POST', '/galaxy/keys', {});
    await say({ share: 'pcgames,live', ...watch([], [g('riot', 'My game', Date.now() - MIN)]) }, pc.token);
    db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(T, id);
    assert.ok((await api('POST', '/galaxy/pcs/' + pc.id + '/pause', { paused: true })).ok);
    assert.deepEqual(await nowPlaying(), []);
    assert.equal(app.app.sync.account(id).last_sync_at, T);
  });

  test('a sessions-only update keeps finished play but drops live titles and does not refresh Galaxy', async () => {
    const [, gog] = await connect('pcgames', 'gog');
    key = await pcKey();
    await say({ share: 'galaxy', ...galaxy([['gog_1', 'Fez', 100, T]]) });
    db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(T, gog);
    await say({ share: 'pcgames', same: true, ...watch([g('riot', 'Finished', T, T + HOUR)], [g('riot', 'Private', Date.now() - MIN)]) });
    assert.deepEqual(await nowPlaying(), []);
    assert.equal(app.app.sync.account(gog).last_sync_at, T);
    assert.deepEqual(games(), [['Fez', 'gog', 100], ['Finished', 'pcgames', 60]]);
  });

  test('Galaxy-only sharing cannot import an old watch payload', async () => {
    await connect('pcgames', 'gog');
    key = await pcKey();
    await say({ share: 'galaxy', ...galaxy([['gog_1', 'Fez', 100, T]]),
      ...watch([g('riot', 'Old session', T, T + HOUR)], [g('riot', 'Still playing', Date.now() - MIN)]) });
    assert.deepEqual(await nowPlaying(), []);
    assert.deepEqual(games(), [['Fez', 'gog', 100]]);
  });

  test('removing the last helper account stops PC sightings on Steam too', async () => {
    store('steam', [['1145360', 'Hades', 600]]);
    const [id] = await connect('pcgames');
    key = await pcKey();
    await say(watch([], [g('steam', 'Hades', Date.now() - MIN, null, { game: '1145360' })]));
    assert.equal((await nowPlaying()).length, 1);
    assert.ok((await api('DELETE', '/accounts/' + id)).ok);
    assert.deepEqual(await nowPlaying(), []);
    assert.equal((await sendPc(base, key, { check: true })).status, 410);
  });

  test('disconnecting one PC keeps another PC playing the same title until it stops', async () => {
    await connect('pcgames');
    const first = await api('POST', '/galaxy/keys', {});
    key = await pcKey();
    const game = watch([], [g('riot', 'Same title', Date.now() - MIN)]);
    await say(game, first.token);
    await say(game);
    await api('DELETE', '/tokens/' + first.id);
    assert.equal((await nowPlaying()).length, 1);
    await say(watch());
    assert.deepEqual(await nowPlaying(), []);
  });

  test('a switch to unavailable Galaxy withdraws live play without claiming a new library scan', async () => {
    const [pc, gog] = await connect('pcgames', 'gog');
    key = await pcKey();
    await say({ share: 'pcgames,live', ...watch([], [g('riot', 'My game', Date.now() - MIN)]) });
    assert.equal((await nowPlaying()).length, 1);
    db.prepare('UPDATE accounts SET last_sync_at = ?').run(T);
    const state = await say({ share: 'galaxy', unavailable: true });
    assert.deepEqual(state.accounts, []);
    assert.deepEqual(await nowPlaying(), []);
    assert.deepEqual([pc, gog].map(id => app.app.sync.account(id).last_sync_at), [T, T]);
    assert.deepEqual((await api('GET', '/galaxy')).pcs[0].share, ['galaxy']);
  });
});
