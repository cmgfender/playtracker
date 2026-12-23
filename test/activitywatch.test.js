// ActivityWatch as a synced account, against a stand-in for its REST API and query language.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService, applyItems } from '../src/services/sync.js';
import { httpJson } from '../src/providers/http.js';
import { activitywatch, programsOf } from '../src/providers/activitywatch.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 10, 20, 12);
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const BUCKET = 'aw-watcher-window_my-pc';

function pc() {
  const s = { events: [], asked: [], down: false, status: 0 };
  s.open = (app, start, minutes) => { s.events.push({ id: s.events.length + 1, timestamp: new Date(start).toISOString(), duration: minutes * 60, data: { app, title: 'secret' } }); };
  s.fetch = async (url, o) => {
    if (s.down) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    const u = new URL(url); assert.equal(u.origin, 'http://pc.lan:5600');
    if (s.status) return new Response('{"message":"no"}', { status: s.status });
    const path = u.pathname.replace('/api/0', '');
    if (path === '/buckets/') return Response.json({ [BUCKET]: { id: BUCKET, type: 'currentwindow', created: new Date(NOW - 400 * DAY).toISOString() }, 'aw-watcher-afk_my-pc': { type: 'afkstatus' } });
    const sorted = [...s.events].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    if (path === `/buckets/${BUCKET}/events`) return Response.json(sorted.slice(0, 1));
    assert.equal(path, '/query/');
    const b = JSON.parse(o.body); s.asked.push(b);
    assert.equal(b.query[0], `events = query_bucket("${BUCKET}");`);
    assert.ok(!b.query[1].includes('\\'), 'its two servers read a backslash differently');
    const re = JSON.parse(/"app", (".*")\);$/.exec(b.query[1])[1]);
    const [from, to] = b.timeperiods[0].split('/').map((x) => Date.parse(x));
    const match = new RegExp(re.replace('(?i)', ''), 'i');
    return Response.json([sorted.filter((e) => match.test(e.data.app) && Date.parse(e.timestamp) >= from && Date.parse(e.timestamp) < to)]);
  };
  return s;
}
async function on(s, fn) { const prev = globalThis.fetch; globalThis.fetch = s.fetch; try { return await fn(); } finally { globalThis.fetch = prev; } }
function service(programs) {
  const db = openDb(':memory:'); const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('activitywatch', 'PC', ?, ?, '{}')").run(Date.now() - 2 * DAY, JSON.stringify({ url: 'pc.lan:5600', programs })).lastInsertRowid);
  return { db, svc, id, plays: () => db.prepare("SELECT e.title t, s.started_at s, s.minutes m FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.kind = 'play' ORDER BY s.started_at").all().map((r) => ({ ...r })) };
}

test('windows in front become sittings, only for the programs named, and one going on waits', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = pc(); const { db, svc, id, plays } = service('hades.exe = Hades\nHadesVulkan.exe = Hades');
  const old = NOW - 380 * DAY; const today = NOW - 30 * MIN;
  s.open('Hades.exe', old, 40); s.open('chrome.exe', old + 40 * MIN, 3); s.open('HadesVulkan.exe', old + 43 * MIN, 20);
  s.open('hades_exe', old, 500); s.open('Alan.exe', NOW - 9 * DAY, 90); s.open('Hades.exe', today, 28);
  await on(s, async () => {
    await svc.sync(id);
    assert.deepEqual(plays(), [{ t: 'Hades', s: old, m: 60 }]);
    assert.ok(s.asked.every((q) => !JSON.stringify(q).includes('chrome')));
    s.events.at(-1).duration = 60 * 60; t.mock.timers.tick(2 * HOUR); s.open('chrome.exe', NOW + 100 * MIN, 5);
    await svc.sync(id);
    assert.deepEqual(plays().at(-1), { t: 'Hades', s: today, m: 60 });
    s.asked.length = 0; await svc.sync(id);
    assert.equal(s.asked.length, 0); assert.equal(plays().length, 2); // (nothing new was recorded, so nothing is asked)
    // a program named later brings its history, and nothing already here comes twice
    db.prepare('UPDATE accounts SET config = ? WHERE id = ?').run(JSON.stringify({ url: 'pc.lan:5600', programs: 'hades.exe = Hades\nHadesVulkan.exe = Hades\nalan.exe = Alan Wake 2' }), id);
    await svc.sync(id);
    assert.deepEqual(plays().map((p) => p.t), ['Hades', 'Alan Wake 2', 'Hades']);
  });
});

test('a PC that is off is no failure, and catches up; a game Steam reads is left to it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = pc(); const { db, svc, id, plays } = service('a.exe = Alan Wake 2; h.exe = Hades');
  const steam = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('steam', 'Steam', 1, '{}', '{}')").run().lastInsertRowid);
  applyItems(db, svc.account(steam), [{ extId: '1', title: 'Hades', playtimeMin: 600, lastPlayedAt: NOW - DAY }], { settings: svc.settings.all(), now: NOW, initial: true });
  s.open('a.exe', NOW - 5 * HOUR, 30); s.open('h.exe', NOW - 3 * HOUR, 30);
  await on(s, async () => {
    s.down = true; await svc.sync(id);
    assert.equal(plays().length, 0);
    assert.equal(db.prepare('SELECT status FROM syncs ORDER BY id DESC LIMIT 1').get().status === 'error', false);
    s.down = false; await svc.sync(id);
    assert.deepEqual(plays().map((p) => [p.t, p.m]), [['Alan Wake 2', 30]]);
  });
});

test('what is typed and what goes wrong', async () => {
  assert.deepEqual(programsOf('Hades.exe = Hades\n\n "x.exe"= A = B ;x.exe = Again\nnothing'), [{ program: 'Hades.exe', title: 'Hades' }, { program: 'x.exe', title: 'A = B' }]);
  assert.equal(activitywatch.checkConfig({ url: 'pc:5600', programs: 'a = B' }), null);
  assert.equal(activitywatch.checkConfig({ url: 'pc:5600', programs: 'a = B\nnothing' }).field, 'programs');
  assert.equal(activitywatch.checkConfig({ url: 'pc:5600', programs: '' }).field, 'programs');
  const s = pc();
  const read = () => activitywatch.fetchLibrary({ config: { url: 'pc.lan:5600', programs: 'a = B' }, state: {} }, { http: (u, o, h) => httpJson(u, o, { ...h, retries: 0 }), getEntry: () => null });
  await on(s, async () => {
    assert.deepEqual((await read()).items, []);
    for (const [status, field, say] of [[401, 'key', /API key/], [400, 'url', /only answers its own PC/], [404, 'url', /not as ActivityWatch/]]) { s.status = status; await assert.rejects(read(), (e) => e.field === field && say.test(e.message)); }
    s.status = 0; s.down = true; await assert.rejects(read());
  });
});
