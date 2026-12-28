// Home Assistant as a synced account: its sensors' history as play, against a stand-in for its REST API.
import { test } from 'node:test';
import { startApp } from './suite/helpers/sessions-stats-harness.js';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService, applyItems } from '../src/services/sync.js';
import { httpJson } from '../src/providers/http.js';
import { missingSignIn } from '../src/services/secrets.js';
import { homeassistant, sensorsOf, spellsOf } from '../src/providers/homeassistant.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 10, 20, 12);
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

function house() {
  const s = { states: {}, asked: [], gone: new Set(), status: 0 };
  s.says = (entity, at, state) => { (s.states[entity] ??= []).push({ at, state }); s.states[entity].sort((a, b) => a.at - b.at); };
  s.play = (entity, at, minutes, game) => { s.says(entity, at, game); s.says(entity, at + minutes * MIN, game === 'on' ? 'off' : 'unknown'); };
  s.fetch = async (url, o) => {
    const u = new URL(url); assert.equal(u.origin, 'http://ha.lan:8123'); assert.equal(o.headers.Authorization, 'Bearer tok');
    if (s.status) return new Response('401: Unauthorized', { status: s.status });
    const path = u.pathname.replace('/api', '');
    if (path === '/') return Response.json({ message: 'API running.' });
    if (path.startsWith('/states/')) { const e = path.slice(8); return s.states[e] && !s.gone.has(e) ? Response.json({ entity_id: e, state: 'x' }) : Response.json({ message: 'Entity not found.' }, { status: 404 }); }
    assert.ok(path.startsWith('/history/period/'), path);
    const e = u.searchParams.get('filter_entity_id'); const from = Date.parse(path.slice(16)); const to = Date.parse(u.searchParams.get('end_time'));
    assert.ok(to - from <= 30 * DAY); assert.ok(u.searchParams.has('minimal_response') && u.searchParams.has('no_attributes'));
    s.asked.push(e);
    const all = s.states[e] || []; const before = all.filter((x) => x.at <= from).pop();
    const rows = [...(before ? [{ at: from, state: before.state }] : []), ...all.filter((x) => x.at > from && x.at < to)];
    return Response.json(rows.length ? [rows.map((x, i) => ({ state: x.state, last_changed: new Date(x.at).toISOString(), ...(i ? {} : { entity_id: e, last_updated: new Date(x.at).toISOString() }) }))] : []);
  };
  return s;
}
async function on(s, fn) { const prev = globalThis.fetch; globalThis.fetch = s.fetch; try { return await fn(); } finally { globalThis.fetch = prev; } }
function service(sensors) {
  const db = openDb(':memory:'); const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('homeassistant', 'Home', ?, ?, '{}')").run(Date.now() - 2 * DAY, JSON.stringify({ url: 'ha.lan:8123', token: 'tok', sensors })).lastInsertRowid);
  return { db, svc, id, plays: () => db.prepare("SELECT e.title t, s.started_at s, s.minutes m FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.kind = 'play' ORDER BY s.started_at").all().map((r) => ({ ...r })) };
}

test('states become sittings, once, across months, and one going on waits', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = house(); const { db, svc, id, plays } = service('sensor.pc\nbinary_sensor.hades = Hades');
  const edge = NOW - MIN - 366 * DAY + 60 * DAY; // (play across the join of two questions)
  s.play('sensor.pc', edge - 20 * MIN, 50, 'Alan Wake 2');
  s.play('sensor.pc', NOW - 9 * DAY, 30, 'Control'); s.says('sensor.pc', NOW - 9 * DAY + 10 * MIN, 'unavailable'); s.says('sensor.pc', NOW - 9 * DAY + 12 * MIN, 'Control');
  s.play('binary_sensor.hades', NOW - 5 * HOUR, 60, 'on'); s.says('sensor.pc', NOW - 30 * MIN, 'Control');
  await on(s, async () => {
    await svc.sync(id);
    assert.deepEqual(plays(), [{ t: 'Alan Wake 2', s: edge - 20 * MIN, m: 50 }, { t: 'Control', s: NOW - 9 * DAY, m: 28 }, { t: 'Hades', s: NOW - 5 * HOUR, m: 60 }]);
    t.mock.timers.tick(HOUR); await svc.sync(id);
    assert.equal(plays().length, 3, 'still being played');
    s.says('sensor.pc', NOW + 70 * MIN, 'off'); t.mock.timers.tick(HOUR); s.asked.length = 0; await svc.sync(id);
    assert.deepEqual(plays().at(-1), { t: 'Control', s: NOW - 30 * MIN, m: 100 });
    assert.equal(s.asked.length, 2, 'only what is new is asked for');
    await svc.sync(id); assert.equal(plays().length, 4);
    // a sensor named later brings its history
    s.play('sensor.deck', NOW - 3 * DAY, 45, 'Celeste');
    db.prepare("UPDATE accounts SET config = json_set(config, '$.sensors', ?) WHERE id = ?").run('sensor.pc\nbinary_sensor.hades = Hades\nsensor.deck', id);
    await svc.sync(id); assert.equal(plays().length, 5);
    assert.equal(plays().find((p) => p.t === 'Celeste').m, 45);
  });
});

test('two sensors that see the same play count it once, and other accounts keep their games', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = house(); const { db, svc, id, plays } = service('sensor.pc; sensor.tv; sensor.psn');
  const psn = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('psn', 'PSN', 1, '{}', '{}')").run().lastInsertRowid);
  applyItems(db, svc.account(psn), [{ extId: '1', title: 'Astro Bot', playtimeMin: 600, lastPlayedAt: NOW - DAY }], { settings: svc.settings.all(), now: NOW, initial: true });
  s.play('sensor.pc', NOW - 6 * HOUR, 60, 'Control'); s.play('sensor.tv', NOW - 6 * HOUR + 5 * MIN, 70, 'Control'); s.play('sensor.psn', NOW - 4 * HOUR, 60, 'ASTRO BOT');
  await on(s, async () => {
    await svc.sync(id);
    assert.deepEqual(plays().filter((p) => p.t !== 'Astro Bot'), [{ t: 'Control', s: NOW - 6 * HOUR, m: 75 }]);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM entries WHERE account_id = ?').get(id).n, 1);
    s.gone.add('sensor.tv'); t.mock.timers.tick(HOUR); s.play('sensor.pc', NOW + 5 * MIN, 30, 'Control');
    await svc.sync(id); assert.equal(plays().at(-1).s, NOW + 5 * MIN, 'a sensor that is gone holds up no other');
    assert.match(db.prepare('SELECT error FROM syncs ORDER BY id DESC LIMIT 1').get().error, /no sensor called sensor\.tv right now/);
  });
});

test('a sensor that sticks for days never comes back as a shorter play', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = house(); const { svc, id, plays } = service('sensor.pc'); s.says('sensor.pc', NOW - HOUR, 'Control');
  await on(s, async () => {
    for (let i = 0; i < 8; i++) { await svc.sync(id); t.mock.timers.tick(6 * HOUR); }
    s.says('sensor.pc', NOW + 47 * HOUR, 'off'); s.play('sensor.pc', NOW + 47.2 * HOUR, 30, 'Hades'); await svc.sync(id);
    assert.deepEqual(plays().map((p) => [p.t, p.m]), [['Hades', 30]]);
  });
});

test('play is not lost when Home Assistant has no history to give for a while', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = house(); const { svc, id, plays } = service('sensor.pc'); s.play('sensor.pc', NOW - 5 * HOUR, 60, 'Control'); const whole = s.fetch;
  await on(s, async () => {
    await svc.sync(id); assert.equal(plays().length, 1); s.play('sensor.pc', NOW + HOUR, 60, 'Hades'); t.mock.timers.tick(4 * HOUR);
    for (const nothing of [[], [[null]]]) { globalThis.fetch = async (u, o) => (String(u).includes('/history/') ? Response.json(nothing) : whole(u, o)); await svc.sync(id).catch(() => {}); assert.equal(plays().length, 1); }
    globalThis.fetch = whole; await svc.sync(id); assert.deepEqual(plays().map((p) => p.t), ['Control', 'Hades']);
  });
});

test('a copy without the token is one that waits for its sign-in', () => {
  assert.equal(missingSignIn({ platform: 'homeassistant', config: { url: 'ha.lan' } }), true); assert.equal(missingSignIn({ platform: 'homeassistant', config: { token: 't' } }), false);
});

test('an empty first history is checked again when recording returns, including older play', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = house(); const { db, svc, id, plays } = service('sensor.pc; sensor.tv');
  t.after(() => db.close());
  s.states['sensor.pc'] = [];
  s.play('sensor.tv', NOW - 4 * HOUR, 35, 'Hades');
  await on(s, async () => {
    await svc.sync(id);
    assert.deepEqual(plays().map((p) => p.t), ['Hades']);
    s.asked.length = 0;
    t.mock.timers.tick(HOUR);
    await svc.sync(id);
    assert.equal(s.asked.filter((e) => e === 'sensor.pc').length, 1, 'an empty sensor needs just one recent check');
    s.play('sensor.pc', NOW - 50 * DAY, 45, 'Celeste');
    s.play('sensor.pc', NOW - 4 * HOUR, 35, 'Hades');
    s.play('sensor.pc', NOW + HOUR + 10 * MIN, 22, 'Control');
    t.mock.timers.tick(HOUR);
    await svc.sync(id);
    assert.deepEqual(plays().map((p) => [p.t, p.m]), [['Celeste', 45], ['Hades', 35], ['Control', 22]]);
    s.asked.length = 0;
    t.mock.timers.tick(HOUR);
    await svc.sync(id);
    assert.equal(s.asked.length, 2, 'caught up and reading only new play again');
    assert.equal(plays().length, 3);
  });
});

// One account watches one screen from two sensors. History from the second
// can reappear after the first pass has already saved the shorter sitting.
for (const [offset, duration] of [[0, 20], [0, 60], [-10, 55], [15, 45], [25, 25], [-4, 10], [4, 10]]) {
  test(`late sensor on the same account, starts ${offset} minutes later and runs ${duration} minutes`, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: NOW });
    const s = house();
    const { db, svc, id, plays } = service('sensor.pc; sensor.tv');
    t.after(() => db.close());
    const at = NOW - 3 * HOUR;
    s.play('sensor.pc', at, 30, 'Hades');
    s.play('sensor.tv', at + offset * MIN, duration, 'Hades');
    const good = s.fetch;
    s.fetch = async (url, o) => new URL(url).searchParams.get('filter_entity_id') === 'sensor.tv' ? Response.json([]) : good(url, o);
    await on(s, async () => {
      await svc.sync(id);
      assert.deepEqual(plays().map(p => p.m), [30]);
      const old = db.prepare("SELECT id FROM sessions WHERE kind = 'play'").get();
      db.prepare("UPDATE sessions SET note = 'With Sam' WHERE id = ?").run(old.id);
      globalThis.fetch = good;
      t.mock.timers.tick(HOUR);
      const result = await svc.sync(id);
      const begin = at + Math.min(0, offset) * MIN;
      const end = at + Math.max(30, offset + duration) * MIN;
      const total = (end - begin) / MIN;
      assert.equal(result.minutes_added, total - 30);
      for (const retry of [false, true]) {
        if (retry) {
          db.prepare("UPDATE accounts SET state = '{}' WHERE id = ?").run(id);
          t.mock.timers.tick(HOUR);
          assert.equal((await svc.sync(id)).minutes_added, 0);
        }
        assert.deepEqual(plays(), [{ t: 'Hades', s: begin, m: total }]);
        const row = db.prepare("SELECT id, note, ended_at FROM sessions WHERE kind = 'play'").get();
        assert.deepEqual({ ...row }, { id: old.id, note: 'With Sam', ended_at: end });
        assert.equal(db.prepare('SELECT playtime_min m FROM entries').get().m, total);
        assert.equal(db.prepare('SELECT playtime_min m FROM snapshots ORDER BY id DESC LIMIT 1').get().m, total);
      }
    });
  });
}

for (const change of ['move', 'delete', 'pause']) {
  test(`a delayed reading respects an earlier ${change}`, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: NOW });
    const s = house();
    const { db, svc, id, plays } = service('sensor.pc; sensor.tv');
    t.after(() => db.close());
    const at = NOW - 3 * HOUR;
    s.play('sensor.pc', at, 30, 'Hades');
    if (change === 'pause') {
      s.says('sensor.pc', at + 10 * MIN, 'idle');
      s.says('sensor.pc', at + 13 * MIN, 'Hades');
    }
    s.play('sensor.tv', at, 60, 'Hades');
    const good = s.fetch;
    s.fetch = async (url, o) => new URL(url).searchParams.get('filter_entity_id') === 'sensor.tv' ? Response.json([]) : good(url, o);
    await on(s, async () => {
      await svc.sync(id);
      if (change === 'move') db.prepare('UPDATE sessions SET started_at = started_at - ?, ended_at = ended_at - ?').run(DAY, DAY);
      if (change === 'delete') db.exec('DELETE FROM sessions; UPDATE entries SET playtime_min = 0');
      const before = plays();
      globalThis.fetch = good;
      t.mock.timers.tick(HOUR);
      await svc.sync(id);
      assert.deepEqual(plays(), before);
    });
  });
}

test('a late sensor extends only its own player when someone else is playing too', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = house();
  const { db, svc, id } = service('sensor.pc; sensor.tv');
  t.after(() => db.close());
  const other = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('homeassistant', 'Other', ?, ?, '{}')")
    .run(NOW - 2 * DAY, JSON.stringify({ url: 'ha.lan:8123', token: 'tok', sensors: 'sensor.den' })).lastInsertRowid);
  const at = NOW - 3 * HOUR;
  s.play('sensor.pc', at, 30, 'Hades');
  s.play('sensor.tv', at, 60, 'Hades');
  s.play('sensor.den', at + 5 * MIN, 45, 'Hades');
  const good = s.fetch;
  s.fetch = async (url, o) => new URL(url).searchParams.get('filter_entity_id') === 'sensor.tv' ? Response.json([]) : good(url, o);
  await on(s, async () => {
    await svc.sync(id);
    await svc.sync(other);
    globalThis.fetch = good;
    t.mock.timers.tick(HOUR);
    await svc.sync(id);
    const rows = db.prepare('SELECT account_id, playtime_min FROM entries ORDER BY account_id').all();
    assert.deepEqual(rows.map(x => [x.account_id, x.playtime_min]), [[id, 60], [other, 45]]);
  });
});

for (const order of [['early', 'late'], ['late', 'early']]) {
  test('late sensor edges round once across syncs, first ' + order[0], async t => {
    t.mock.timers.enable({ apis: ['Date'], now: NOW });
    const s = house();
    const { db, svc, id, plays } = service('sensor.pc; sensor.early; sensor.late');
    t.after(() => db.close());
    const at = NOW - 3 * HOUR;
    s.play('sensor.pc', at, 30, 'Hades');
    s.play('sensor.early', at - 20_000, 30, 'Hades');
    s.play('sensor.late', at + 20_000, 30, 'Hades');
    const good = s.fetch;
    const wait = new Set(['sensor.early', 'sensor.late']);
    s.fetch = async (url, o) => wait.has(new URL(url).searchParams.get('filter_entity_id')) ? Response.json([]) : good(url, o);
    await on(s, async () => {
      await svc.sync(id);
      for (const name of order) {
        wait.delete('sensor.' + name);
        t.mock.timers.tick(HOUR);
        await svc.sync(id);
      }
      assert.deepEqual(plays(), [{ t: 'Hades', s: at - 20_000, m: 31 }]);
      assert.equal(db.prepare('SELECT ended_at z FROM sessions').get().z, at + 30 * MIN + 20_000);
    });
  });
}

for (const action of ['move', 'remove', 'baseline', 'bulk']) for (const offset of [-5, 0, 5]) {
  test(`a second sensor ${offset} minutes out respects a session after ${action}`, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: NOW });
    const h = await startApp();
    t.after(() => h.close());
    const { db } = h;
    const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('homeassistant', 'Home', ?, ?, '{}')")
      .run(NOW - 2 * DAY, JSON.stringify({ url: 'ha.lan:8123', token: 'tok', sensors: 'sensor.pc; sensor.tv' })).lastInsertRowid);
    const s = house();
    const at = NOW - 3 * HOUR;
    s.play('sensor.pc', at, 30, 'Hades');
    s.play('sensor.tv', at + offset * MIN, 60, 'Hades');
    const sync = () => on(s, () => h.inst.app.sync.sync(id));
    const good = s.fetch;
    s.fetch = async (url, o) => new URL(url).searchParams.get('filter_entity_id') === 'sensor.tv' ? Response.json([]) : good(url, o);
    await sync();
    const list = () => db.prepare('SELECT id, kind, started_at, ended_at, minutes, note FROM sessions ORDER BY id').all();
    const [play] = list();
    assert.equal(play.minutes, 30);
    const path = '/sessions/' + play.id;
    if (action === 'move') await h.patch(path, { started_at: at - DAY, ended_at: at - DAY + 30 * MIN, note: 'Actually yesterday' });
    if (action === 'remove') await h.del(path);
    if (action === 'bulk') await h.post('/sessions/bulk', { ids: [play.id], action: 'delete' });
    if (action === 'baseline') await h.patch(path, { kind: 'baseline' });
    const edited = list();
    s.fetch = good;
    t.mock.timers.tick(HOUR);
    await sync();
    assert.deepEqual(list(), edited, 'respect the original clock window');
    assert.equal(db.prepare('SELECT playtime_min m FROM entries').get().m, 30);
    const [change] = (await h.get('/changes')).items;
    const undone = await h.post('/changes/' + change.id + '/undo');
    assert.deepEqual(list(), [play], 'undo after a delayed report');
    await h.post('/changes/' + undone.change.id + '/undo');
    assert.deepEqual(list(), edited, 'redo after a delayed report');
    db.prepare("UPDATE accounts SET state = '{}' WHERE id = ?").run(id);
    t.mock.timers.tick(HOUR);
    await sync();
    assert.deepEqual(list(), edited, 're-reading the entire history keeps the correction');
    s.play('sensor.pc', NOW + 2 * HOUR, 20, 'Hades');
    t.mock.timers.tick(2 * HOUR);
    await sync();
    assert.equal(list().length, 2, 'a separate evening still counts');
    assert.equal(db.prepare('SELECT playtime_min m FROM entries').get().m, 50);
  });
}

test('a missing history page cannot turn a few minutes into hours or lose the end of a game', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = house(); const { db, svc, id, plays } = service('sensor.pc');
  t.after(() => db.close());
  const edge = NOW - MIN - 6 * DAY;
  s.play('sensor.pc', edge - 15 * MIN, 30, 'Celeste');
  s.play('sensor.pc', NOW - 2 * HOUR, 40, 'Hades');
  const good = s.fetch;
  s.fetch = async (url, o) => new URL(url).pathname.endsWith('/' + new Date(edge).toISOString()) ? Response.json([]) : good(url, o);
  await on(s, async () => {
    await svc.sync(id);
    assert.deepEqual(plays(), []);
    globalThis.fetch = good;
    t.mock.timers.tick(HOUR);
    await svc.sync(id);
    assert.deepEqual(plays().map((p) => [p.t, p.m]), [['Celeste', 30], ['Hades', 40]]);
  });
});

test('a blank page after an earlier complete game does not advance past unseen play', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = house(); const { db, svc, id, plays } = service('sensor.pc; sensor.tv');
  t.after(() => db.close());
  const edge = NOW - MIN - 6 * DAY;
  s.play('sensor.tv', NOW - 5 * HOUR, 40, 'Control');
  s.play('sensor.pc', NOW - 8 * DAY, 20, 'Hades');
  s.play('sensor.pc', NOW - 2 * HOUR, 55, 'Celeste');
  const good = s.fetch;
  s.fetch = async (url, o) => {
    const u = new URL(url);
    return u.searchParams.get('filter_entity_id') === 'sensor.pc' && u.pathname.endsWith('/' + new Date(edge).toISOString()) ? Response.json([]) : good(url, o);
  };
  await on(s, async () => {
    await svc.sync(id);
    assert.deepEqual(plays().map((p) => p.t), ['Control'], 'the unaffected sensor keeps syncing');
    assert.match(svc.account(id).last_error, /incomplete history for sensor\.pc/);
    globalThis.fetch = good;
    t.mock.timers.tick(HOUR);
    await svc.sync(id);
    assert.deepEqual(plays().map((p) => [p.t, p.m]), [['Hades', 20], ['Control', 40], ['Celeste', 55]]);
    assert.equal(svc.account(id).last_status, 'ok');
  });
});

test('history for a different entity cannot be saved as play on the requested sensor', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = house(); const { db, svc, id, plays } = service('sensor.pc');
  t.after(() => db.close());
  s.play('sensor.pc', NOW - 2 * HOUR, 35, 'Control');
  const good = s.fetch;
  s.fetch = async (url, o) => {
    const result = await good(url, o);
    if (!new URL(url).pathname.includes('/history/')) return result;
    const rows = await result.json();
    if (rows.length) rows[0][0].entity_id = 'sensor.unrelated';
    return Response.json(rows);
  };
  await on(s, async () => {
    await assert.rejects(svc.sync(id), /does not know/);
    assert.deepEqual(plays(), []);
    globalThis.fetch = good;
    await svc.sync(id);
    assert.deepEqual(plays().map((p) => p.t), ['Control']);
  });
});

test('what a sensor can say, and what is asked before it is saved', async () => {
  const at = (m, state) => ({ last_changed: new Date(NOW + m * MIN).toISOString(), state });
  assert.deepEqual(spellsOf([at(0, 'Hades'), at(10, 'Hades'), at(20, 'Idle'), at(30, 'Control')], { title: null }, NOW + 40 * MIN).map((p) => [(p.start - NOW) / MIN, (p.end - NOW) / MIN, p.title]), [[0, 20, 'Hades'], [30, 40, 'Control']]);
  for (const no of ['', 'unknown', 'Unavailable', 'off', 'none', 'Not Playing', '-']) assert.deepEqual(spellsOf([at(0, no)], { title: null }, NOW + HOUR), [], no);
  assert.equal(spellsOf([at(0, 'off'), at(1, 'on')], { title: 'X' }, NOW + HOUR).length, 1);
  assert.deepEqual(sensorsOf('Sensor.PC\nbinary_sensor.a = A = B\nnot a sensor\nsensor.pc'), [{ entity: 'sensor.pc', title: null }, { entity: 'binary_sensor.a', title: 'A = B' }]);
  const check = (sensors, url = 'ha.lan:8123') => homeassistant.checkConfig({ url, token: 't', sensors });
  assert.equal(check('sensor.pc\nbinary_sensor.hades = Hades'), null);
  assert.equal(check('sensor.pc', '').field, 'url');
  for (const bad of ['', 'pc', 'sensor.pc\nsensor.pc', 'binary_sensor.hades', 'media_player.ps5', 'sensor.vestigo_now_playing', 'sensor.my_vestigo', 'sensor.pc =']) assert.equal(check(bad)?.field, 'sensors', bad);
  const s = house(); s.says('sensor.pc', NOW, 'x');
  const read = (sensors, state) => homeassistant.fetchLibrary({ ...(state ? { id: 1, state } : {}), config: { url: 'ha.lan:8123', token: 'tok', sensors } }, { http: (u, o, h) => httpJson(u, o, { ...h, retries: 0 }), getEntry: () => null });
  await on(s, async () => {
    await assert.rejects(read('sensor.nope'), (e) => e.field === 'sensors' && /no sensor called sensor\.nope/.test(e.message));
    s.status = 401; await assert.rejects(read('sensor.pc'), (e) => e.field === 'token' && e.auth);
    s.status = 404; await assert.rejects(read('sensor.pc'), (e) => e.field === 'url');
  });
  const page = { fetch: async () => new Response('<html>sign in</html>', { headers: { 'content-type': 'text/html' } }) };
  await on(page, () => assert.rejects(read('sensor.pc'), (e) => e.field === 'url' && !/tok/.test(e.message)));
});
