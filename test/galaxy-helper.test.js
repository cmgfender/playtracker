// GOG and Epic through the GOG Galaxy helper on a PC: what it sends becomes two accounts that follow along.
import { describe, test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { localPcAddress, windowsSetupCode } from '../public/pcline.js';
import { createApp } from '../src/server.js';
import { galaxyReport } from '../src/services/galaxyhelper.js';
import { nextNumber, sendPc, signature } from './helpers/pc.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const ME = '46989000000000001'; const OTHER = '46989000000000002';
const utc = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
/** games: [key, title, minutes, last (ms)] as the helper reads them out of Galaxy's database. */
const sent = (games, { user = ME, pc = 'DESKTOP-1', extras = [] } = {}) => ({
  pc,
  times: games.filter((g) => g[2]).map(([key, , minutes]) => ({ user, key, minutes: String(minutes) })),
  played: games.filter((g) => g[3]).map(([key, , , at]) => ({ user, key, at: utc(at) })),
  names: games.filter((g) => g[1]).map(([key, title]) => ({ user, key, type: 'title', value: JSON.stringify({ title }) })),
  extras: extras.map((key) => ({ key })),
});

let app; let base; let db;
const start = async (password = '') => {
  app = createApp({ dbFile: ':memory:', password, log: quiet, scheduler: false });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}`; db = app.app.db;
};
const call = async (method, url, body, token) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* a page */ }
  return { status: r.status, body: json, text };
};
const connect = async (platform) => { const r = await call('POST', '/api/v1/accounts', { platform, config: {} }); assert.equal(r.status, 200, r.text); return r.body.id; };
const games = () => db.prepare('SELECT g.title, e.platform, e.playtime_min FROM entries e JOIN games g ON g.id = e.game_id ORDER BY g.title, e.platform').all().map((x) => Object.values(x));
const plays = () => db.prepare("SELECT g.title, s.minutes, s.started_at a, s.ended_at b FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id WHERE s.kind = 'play' AND s.source = 'sync' ORDER BY s.id").all().map((x) => Object.values(x));
const sum = () => games().reduce((a, g) => a + g[2], 0);

describe('what the helper sends', () => {
  beforeEach(() => start());
  afterEach(() => app.close());
  const old = Date.now() - 100 * DAY;
  const LIB = [['gog_1', 'Fez', 600, old], ['gog_2', 'Inside', 90, old], ['epic_a', 'Control', 300, old]];

  test('each store goes to its own account, and a store not connected is only counted', async () => {
    await connect('gog');
    const r = await call('POST', '/api/v1/galaxy/report', sent(LIB));
    assert.deepEqual(r.body, { ok: true, accounts: [{ platform: 'gog', games: 2, new_minutes: 0 }], not_connected: { epic: 1 } }, r.text);
    assert.deepEqual(games(), [['Fez', 'gog', 600], ['Inside', 'gog', 90]]);
    assert.deepEqual((await call('GET', '/api/v1/galaxy')).body.not_connected, { epic: 1 });
    await connect('epic');
    assert.deepEqual((await call('GET', '/api/v1/galaxy')).body.not_connected, {});
    await call('POST', '/api/v1/galaxy/report', sent(LIB));
    assert.deepEqual(games(), [['Control', 'epic', 300], ['Fez', 'gog', 600], ['Inside', 'gog', 90]]);
    assert.deepEqual(plays(), [], 'play from before is history, never a burst today');
  });
  test('other stores, extras and nameless entries stay out, and odd messages are refused or read', async () => {
    await connect('gog');
    await call('POST', '/api/v1/galaxy/report', sent([...LIB, ['steam_620', 'Portal 2', 900, old], ['gog_3', 'dlc_1', 30, old], ['gog_4', null, 30, old]], { extras: ['gog_3'] }));
    assert.deepEqual(games().map((g) => g[0]), ['Fez', 'Inside']);
    for (const bad of [{}, { times: null }, { times: [1, null, [], 'x', { key: 5 }, { key: 'gog_9' }, { key: 'gog_9', minutes: 'many' }, { key: 'gog_9', minutes: -5 }] }, { times: [{ key: 'gog_9', minutes: 5 }], names: [{ key: 'gog_9', type: 'title', value: '{' }] }]) {
      const r = await call('POST', '/api/v1/galaxy/report', bad); assert.ok([200, 409].includes(r.status), r.text);
    }
    for (const bad of [{ times: 'x' }, { names: {} }, { times: Array(60_001).fill({}) }]) assert.equal((await call('POST', '/api/v1/galaxy/report', bad)).status, 400);
    assert.deepEqual(games(), [['Fez', 'gog', 600], ['Inside', 'gog', 90]]);
  });
  test('a list with somebody else’s games changes nothing', async () => {
    await connect('gog');
    await call('POST', '/api/v1/galaxy/report', sent(LIB));
    const r = await call('POST', '/api/v1/galaxy/report', sent([['gog_9', 'Theirs', 5000, old]], { user: OTHER }));
    assert.deepEqual([r.status, r.body.details.code], [409, 'other_person']);
    const both = sent(LIB); const theirs = sent([['gog_9', 'Theirs', 5000, old]], { user: OTHER });
    for (const k of ['times', 'played', 'names']) both[k].push(...theirs[k]);
    assert.equal((await call('POST', '/api/v1/galaxy/report', both)).status, 200);
    assert.deepEqual(games(), [['Fez', 'gog', 600], ['Inside', 'gog', 90]]);
  });
  test('a paused account takes nothing, and resumes', async () => {
    const id = await connect('gog');
    await call('PATCH', `/api/v1/accounts/${id}`, { enabled: false });
    assert.equal((await call('POST', '/api/v1/galaxy/report', sent(LIB))).body.accounts[0].paused, true);
    assert.deepEqual(games(), []);
    await call('PATCH', `/api/v1/accounts/${id}`, { enabled: true });
    await call('POST', '/api/v1/galaxy/report', sent(LIB));
    assert.equal(sum(), 690);
  });
  test('only one account a store', async () => {
    await connect('gog');
    const r = await call('POST', '/api/v1/accounts', { platform: 'gog', config: {} });
    assert.equal(r.status, 409); assert.match(r.body.error, /To add another PC/);
  });
});

describe('nothing is counted twice', () => {
  beforeEach(() => start());
  afterEach(() => app.close());
  const old = Date.now() - 100 * DAY; const day = utc(old);
  const LIB = [['gog_1', 'Fez', 600, old], ['epic_a', 'Control', 300, old]];
  const galaxy = () => call('POST', '/api/v1/galaxy/report', sent(LIB));
  const files = {
    'a list with the stores named': () => call('POST', '/api/v1/import', { games: [{ title: 'Fez', platform: 'gog', playtime_minutes: 600, last_played: day }, { title: 'Control', platform: 'epic', playtime_minutes: 300, last_played: day }] }),
    'Playnite’s CSV': async () => { const r = await fetch(`${base}/api/v1/import`, { method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: 'Name,Sources,Platforms,Time Played,Last Played,Completion Status\nFez,GOG,PC (Windows),36000,1/1/2024,Played\nControl,Epic,PC (Windows),18000,1/1/2024,Played\n' }); return { status: r.status }; },
  };
  for (const [name, load] of Object.entries(files)) {
    test(`${name}: before and after`, async () => {
      assert.equal((await load()).status, 200); assert.equal(sum(), 900);
      await connect('gog'); await connect('epic'); await galaxy();
      assert.equal(sum(), 900, JSON.stringify(games()));
      await load(); await galaxy();
      assert.equal(sum(), 900, JSON.stringify(games()));
      assert.equal(games().length, 2);
    });
  }
  test('the same game on Steam stays a copy of its own', async () => {
    await connect('gog');
    await call('POST', '/api/v1/import', { games: [{ title: 'Fez', platform: 'steam', playtime_minutes: 50 }] });
    await galaxy();
    assert.deepEqual(games(), [['Fez', 'gog', 600], ['Fez', 'steam', 50]]);
  });
  test('sent again and again, from two PCs, one of them behind', async () => {
    await connect('gog'); await connect('epic');
    const keys = [(await call('POST', '/api/v1/galaxy/keys', {})).body.token, (await call('POST', '/api/v1/galaxy/keys', {})).body.token];
    const now = [['gog_1', 'Fez', 660, Date.now() - HOUR], LIB[1]];
    for (let i = 0; i < 4; i++) {
      await sendPc(base, keys[0], sent(now));
      await sendPc(base, keys[1], sent(LIB, { pc: 'LAPTOP' }));
    }
    assert.equal(sum(), 960, JSON.stringify(games()));
    assert.deepEqual((await call('GET', '/api/v1/galaxy')).body.pcs.map((p) => p.name), ['GOG Galaxy on DESKTOP-1', 'GOG Galaxy on LAPTOP']);
  });
});

describe('following along', () => {
  const T0 = Date.UTC(2026, 9, 5, 12);
  beforeEach(async () => { mock.timers.enable({ apis: ['Date'], now: T0 }); await start(); });
  afterEach(async () => { await app.close(); mock.timers.reset(); });
  const at = (t) => mock.timers.setTime(t);
  const look = (list) => galaxyReport(app.app, sent(list), 0);
  const syncs = () => db.prepare('SELECT COUNT(*) n FROM syncs').get().n;
  /** The PC looks every ten minutes from `from` until `to`. */
  const watch = async (from, to, list) => { for (let t = from; t <= to; t += 10 * MIN) { at(t); await look(typeof list === 'function' ? list(t) : list); } };

  for (const means of ['end', 'start']) {
    test(`two evenings land at their own times when “last played” is a game’s ${means}`, async () => {
      await connect('gog');
      const before = T0 - 30 * DAY;
      const list = (t) => {
        let minutes = 600; let last = before;
        for (const [a, m] of [[T0 + 8 * HOUR, 120], [T0 + 32 * HOUR, 90]]) if (t >= a + m * MIN) { minutes += m; last = means === 'end' ? a + m * MIN : a; } else if (means === 'start' && t >= a) last = a;
        return [['gog_1', 'Fez', minutes, last]];
      };
      await watch(T0, T0 + 40 * HOUR, list);
      assert.deepEqual(plays().map(([t, m, a, b]) => [t, m, a - T0, b - T0]), [['Fez', 120, 8 * HOUR, 10 * HOUR], ['Fez', 90, 32 * HOUR, 33.5 * HOUR]]);
      assert.equal(sum(), 810);
      assert.ok(syncs() <= 6, `${syncs()} lines in the history for 240 looks`);
    });
  }
  test('a PC turned off right after playing, and on again days later: the evening keeps its time', async () => {
    await connect('gog');
    await watch(T0, T0 + 2 * DAY - 5 * MIN, [['gog_1', 'Fez', 600, T0 - DAY]]);
    at(T0 + 6 * DAY); await look([['gog_1', 'Fez', 720, T0 + 2 * DAY]]);
    const [p] = plays();
    assert.deepEqual([p[1], p[3] - T0], [120, 2 * DAY]);
  });
  test('a new game started after the accounts were connected is play, not history', async () => {
    await connect('epic');
    await watch(T0, T0 + HOUR, [['epic_a', 'Control', 300, T0 - DAY]]);
    at(T0 + 3 * HOUR); await look([['epic_a', 'Control', 300, T0 - DAY], ['epic_b', 'Inside', 60, T0 + 2.9 * HOUR]]);
    assert.deepEqual(plays().map((p) => [p[0], p[1], p[3] - T0]), [['Inside', 60, 2.9 * HOUR]]);
  });
});

describe('from Heroic and Lutris on Linux', () => {
  const T0 = Date.UTC(2026, 9, 5, 12); const before = T0 - 30 * DAY;
  beforeEach(async () => { mock.timers.enable({ apis: ['Date'], now: T0 }); await start(); await connect('gog'); await connect('epic'); });
  afterEach(async () => { await app.close(); mock.timers.reset(); });
  const iso = (t) => (t ? new Date(t).toISOString() : '');
  /** list: [key, title, minutes, last (when it ended), first] as launchers.py reads them; `pc`: which one sends. */
  const look = (t, list, pc = 1) => { mock.timers.setTime(t); return galaxyReport(app.app, { from: ['Heroic'], games: list.map(([key, title, minutes, last, first = before]) => ({ key, title, minutes, last: iso(last), first: iso(first) })) }, pc); };
  const keys = () => { for (const id of [1, 2]) db.prepare("INSERT INTO api_tokens(id, name, token_hash, prefix, created_at, scope) VALUES (?, 'x', ?, 'x', 0, 'helper')").run(id, `helper:${id}`); };
  const FEZ = ['gog_1', 'Fez', 600, before];

  test('an evening lands at its own time, and odd rows stay out', async () => {
    await look(T0, [FEZ, ['steam_1', 'Portal 2', 50, before], ['gog_5', ' ', 50, before], ['gog_6', 'Late', -5, before], ['gog_7', 'Huge', 1e12, before], null, 7].filter(Array.isArray));
    await look(T0 + HOUR, [FEZ]);
    await look(T0 + 4 * HOUR, [['gog_1', 'Fez', 690, T0 + 3.5 * HOUR]]);
    assert.deepEqual(plays(), [['Fez', 90, T0 + 2 * HOUR, T0 + 3.5 * HOUR]]);
    assert.deepEqual(games(), [['Fez', 'gog', 690]]);
    for (const bad of [[null, 7, 'x', [], {}], [{ key: 'gog_9', title: 5, minutes: 5 }], [{ key: 'gog_9', title: 'No minutes' }]]) assert.equal((await call('POST', '/api/v1/galaxy/report', { games: bad })).status, 200);
    assert.equal((await call('POST', '/api/v1/galaxy/report', { games: Array(60_001).fill({}) })).status, 400);
    assert.equal(sum(), 690);
  });
  test('hours Heroic takes over from the store are history, for a game it had and for a new one', async () => {
    await look(T0, [FEZ]);
    await look(T0 + 10 * MIN, [['gog_1', 'Fez', 605, before], ['gog_2', 'Inside', 8, 0, 0], ['epic_a', 'Control', 3000, T0 + 9 * MIN, T0 + 5 * MIN]]);
    assert.deepEqual(plays(), []);
    assert.deepEqual(games(), [['Control', 'epic', 3000], ['Fez', 'gog', 605], ['Inside', 'gog', 8]]);
  });
  test('a game first played here is play', async () => {
    await look(T0, [FEZ]);
    await look(T0 + 3 * HOUR, [FEZ, ['epic_a', 'Control', 60, T0 + 2 * HOUR, T0 + HOUR]]);
    assert.deepEqual(plays(), [['Control', 60, T0 + HOUR, T0 + 2 * HOUR]]);
  });
  test('a Steam Deck that was offline keeps its evening, though a PC looked every ten minutes', async () => {
    keys();
    await look(T0, [FEZ], 1); await look(T0, [FEZ], 2);
    for (let t = T0 + 10 * MIN; t <= T0 + 20 * HOUR; t += 10 * MIN) await look(t, [FEZ], 1);
    await look(T0 + 20 * HOUR + 5 * MIN, [['gog_1', 'Fez', 720, T0 + 6 * HOUR]], 2);
    assert.deepEqual(plays(), [['Fez', 120, T0 + 4 * HOUR, T0 + 6 * HOUR]]);
    await look(T0 + 20 * HOUR + 10 * MIN, [['gog_1', 'Fez', 720, before]], 1); // (Heroic there took the new total over)
    assert.equal(sum(), 720); assert.equal(plays().length, 1);
  });
  test('GOG Galaxy on Windows beside it: the same games, counted once', async () => {
    await galaxyReport(app.app, sent([['gog_1', 'Fez', 600, before], ['epic_Other', 'Control', 300, before]]), 0);
    for (let i = 1; i < 4; i++) {
      await look(T0 + i * HOUR, [FEZ, ['epic_a', 'Control', 300, before]]);
      await galaxyReport(app.app, sent([['gog_1', 'Fez', 600, before], ['epic_Other', 'Control', 300, before]]), 0);
    }
    assert.deepEqual(games(), [['Control', 'epic', 300], ['Fez', 'gog', 600]]);
    assert.deepEqual(plays(), []);
  });
});

describe('the key on the PC', () => {
  beforeEach(() => start('a good password'));
  afterEach(() => app.close());
  const admin = () => app.app.auth.createToken('me').token;
  const list = sent([['gog_1', 'Fez', 600, Date.now() - DAY]], { pc: '<b>"x' });
  const set = async () => {
    const full = admin(); const ids = {};
    for (const platform of ['gog', 'epic']) ids[platform] = (await call('POST', '/api/v1/accounts', { platform, config: {} }, full)).body.id;
    return { full, ...ids, ...(await call('POST', '/api/v1/galaxy/keys', {}, full)).body };
  };
  test('sends play and opens nothing else; gone with the last account, and the helper is told so', async () => {
    assert.equal((await call('POST', '/api/v1/galaxy/keys', {}, admin())).status, 409, 'nothing to send to yet');
    const { full, gog, epic, token: key } = await set();
    const ok = await sendPc(base, key, list);
    assert.deepEqual([ok.status, ok.genuine, ok.body.ok], [200, true, true]);
    assert.equal(db.prepare("SELECT name FROM api_tokens WHERE scope = 'helper'").get().name, 'GOG Galaxy on bx');
    for (const [m, url] of [['GET', '/api/v1/games'], ['GET', '/api/v1/summary'], ['GET', '/api/v1/galaxy'], ['POST', '/api/v1/galaxy/keys'], ['GET', '/api/v1/accounts'], ['POST', `/api/v1/accounts/${gog}/report`], ['GET', '/api/v1/homeassistant/state'], ['GET', '/metrics'], ['POST', '/mcp'], ['POST', '/api/v1/galaxy/report']]) {
      const plain = await call(m, url, m === 'POST' ? {} : undefined, key);
      assert.ok([401, 403].includes(plain.status), `the key itself opens nothing: ${url} ${plain.status}`);
      if (url.endsWith('/report') && !url.includes('/accounts/')) continue;
      const r = await fetch(base + url, { method: m, headers: { Authorization: signature(key, '{}'), 'Content-Type': 'application/json' }, body: m === 'POST' ? '{}' : undefined });
      assert.ok([401, 403].includes(r.status), `nor a message signed for the report: ${url} ${r.status}`);
    }
    assert.equal((await call('POST', '/api/v1/galaxy/report', list)).status, 401, 'no key');
    await call('DELETE', `/api/v1/accounts/${gog}`, undefined, full);
    assert.equal((await sendPc(base, key, list)).status, 200, 'Epic is still connected');
    await call('DELETE', `/api/v1/accounts/${epic}`, undefined, full);
    const end = await sendPc(base, key, list);
    assert.deepEqual([end.status, end.body.details.code, end.genuine], [410, 'key_ended', true]);
  });
  test('a message copied, changed, sent again or made up is refused and changes nothing', async () => {
    const { token: key } = await set();
    const text = JSON.stringify(list); const n = nextNumber(); const good = signature(key, text, n);
    assert.equal((await sendPc(base, key, text, { auth: good, as: text.replace('600', '900') })).status, 401, 'changed on its way');
    assert.equal((await sendPc(base, key, text, { auth: good })).status, 200, 'the changed one did not use up its number');
    const again = await sendPc(base, key, text, { auth: good });
    assert.deepEqual([again.status, again.genuine], [401, false], 'sent a second time');
    assert.equal((await sendPc(base, key, text, { n: n - 1 })).status, 401, 'an older one that was held back');
    const [, id, num, hash, mac] = /^Vestigo1 (\w+):(\d+):(\w+):(\w+)$/.exec(signature(key, text));
    for (const bad of [`Vestigo1 ${id}:${Number(num) + 5}:${hash}:${mac}`, `Vestigo1 ${'0'.repeat(16)}:${num}:${hash}:${mac}`, `Vestigo1 ${id}:${num}:${hash}:${'0'.repeat(64)}`, `Vestigo1 ${id}:${num}:${hash}`, 'Vestigo1', 'Vestigo1 ', `Vestigo1 __proto__:${num}:${hash}:${mac}`, signature('vg_guess', text)]) {
      const r = await sendPc(base, key, text, { auth: bad }); assert.deepEqual([r.status, r.genuine], [401, false], bad);
    }
    assert.deepEqual(games(), [['Fez', 'gog', 600]]);
    const stored = JSON.stringify([db.prepare('SELECT * FROM settings').all(), db.prepare('SELECT * FROM api_tokens').all()]);
    assert.ok(!stored.includes(key), 'the key itself is not kept');
  });
  test('many at once: each number counts once', async () => {
    const { token: key } = await set();
    const text = JSON.stringify({ ...list, same: true }); const auth = signature(key, text);
    const all = await Promise.all(Array.from({ length: 12 }, () => sendPc(base, key, text, { auth })));
    assert.equal(all.filter((r) => r.status === 200).length, 1);
  });
  test('a Windows PC can get the unpaired file from a password-protected server and report without Galaxy', async () => {
    const full = admin();
    const pc = (await call('POST', '/api/v1/accounts', { platform: 'pcgames', config: {} }, full)).body;
    const { token, sums } = (await call('POST', '/api/v1/galaxy/keys', {}, full)).body;
    const file = await fetch(base + '/helper/windows.ps1?v=' + sums.windows);
    const bytes = Buffer.from(await file.arrayBuffer());
    assert.equal(file.status, 200);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sums.windows);
    assert.ok(!bytes.includes(token) && !bytes.includes(base));
    const folder = "D:\\Charlie's games\\日本語";
    for (const at of ['http://linux-box.home:7720', 'http://192.168.1.32:7720', 'https://games.example.org', 'https://[fd00::12]:8443']) {
      assert.equal(localPcAddress(new URL(at).hostname), false);
      const code = windowsSetupCode({ at, key: token, sums, folder, share: 'pcgames' });
      assert.match(code, /^VestigoPC1\.[a-zA-Z0-9+/]+=*$/);
      const data = JSON.parse(atob(code.split('.')[1]));
      assert.equal(data.server, at);
      assert.equal(data.token, token);
      assert.equal(data.share, 'pcgames');
      assert.equal(data.hash, sums.windows);
      assert.equal(decodeURIComponent(data.folder), folder);
    }
    for (const host of ['localhost', '127.0.0.1', '127.0.1.1', '[::1]', '0.0.0.0', '[::]']) assert.equal(localPcAddress(host), true);
    for (const at of ['file:///tmp/game', 'http://user@host', 'http://host/path', 'http://host?secret']) {
      assert.throws(() => windowsSetupCode({ at, key: token, sums, share: 'pcgames' }));
    }
    const end = Date.now() - MIN;
    const body = { pc: 'Windows PC', share: 'pcgames', watch: { sessions: [{ store: 'riot', title: 'VALORANT', start: end - HOUR, end }] } };
    for (let i = 0; i < 2; i++) {
      const r = await sendPc(base, token, body);
      assert.deepEqual([r.status, r.genuine], [200, true]);
    }
    assert.equal(db.prepare('SELECT playtime_min FROM entries WHERE account_id = ?').get(pc.id).playtime_min, 60);
  });
  test('the scripts are served without signing in, as plain text', async () => {
    for (const name of ['launchers.py', 'windows.ps1']) {
      const r = await fetch(`${base}/helper/${name}`);
      assert.deepEqual([r.status, r.headers.get('content-type')], [200, 'text/plain; charset=utf-8']);
      assert.ok(!/[^\x00-\x7f]/.test(await r.text()), 'plain ASCII: Windows PowerShell reads a file without a mark as its own code page'); // eslint-disable-line no-control-regex
    }
  });
});

describe('without a password', () => {
  beforeEach(() => start());
  afterEach(() => app.close());
  test('a key that was turned off is still refused, and one never given too', async () => {
    await connect('gog');
    const { token, id } = (await call('POST', '/api/v1/galaxy/keys', {})).body;
    await call('DELETE', `/api/v1/tokens/${id}`);
    const never = await sendPc(base, token, sent([])); assert.deepEqual([never.status, never.genuine], [410, true]);
    const made = await sendPc(base, 'vg_made_up', sent([])); assert.deepEqual([made.status, made.genuine], [401, false]);
  });
});
