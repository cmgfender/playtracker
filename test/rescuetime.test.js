// RescueTime as a synced account, against a stand-in for its Analytic Data API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService, applyItems } from '../src/services/sync.js';
import { httpJson } from '../src/providers/http.js';
import { missingSignIn } from '../src/services/secrets.js';
import { rescuetime, partsOf } from '../src/providers/rescuetime.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const NOW = new Date(2026, 10, 20, 12).getTime();
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const pad = (n) => String(n).padStart(2, '0');
const clock = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`; };
const HEADS = ['Date', 'Time Spent (seconds)', 'Number of People', 'Activity', 'Category', 'Productivity'];

function service() {
  const s = { log: [], asked: [], answer: null };
  s.play = (app, start, minutes) => { for (let m = 0; m < minutes; m += 5) s.log.push([clock(start + m * MIN), Math.min(5, minutes - m) * 60, 1, app, 'Games', -2]); };
  s.fetch = async (url, o) => {
    const u = new URL(url); assert.equal(u.origin + u.pathname, 'https://www.rescuetime.com/anapi/data');
    assert.equal(o.headers.Authorization, 'Bearer k'); assert.ok(!url.includes('key='));
    if (s.answer) return s.answer();
    const q = Object.fromEntries(u.searchParams); s.asked.push(q);
    assert.ok(q.restrict_thing); assert.equal(q.resolution_time, 'minute');
    return Response.json({ notes: '', row_headers: HEADS, rows: s.log.filter((r) => r[3].toLowerCase() === q.restrict_thing.toLowerCase() && r[0].slice(0, 10) >= q.restrict_begin && r[0].slice(0, 10) <= q.restrict_end) });
  };
  return s;
}
async function on(s, fn) { const prev = globalThis.fetch; globalThis.fetch = s.fetch; try { return await fn(); } finally { globalThis.fetch = prev; } }
function library(programs) {
  const db = openDb(':memory:'); const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('rescuetime', 'PC', ?, ?, '{}')").run(NOW - 2 * DAY, JSON.stringify({ key: 'k', programs })).lastInsertRowid);
  return { db, svc, id, plays: () => db.prepare("SELECT e.title t, s.started_at s, s.minutes m FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.kind = 'play' ORDER BY s.started_at").all().map((r) => ({ ...r })) };
}

test('five-minute parts become sittings, once each, and one that may go on waits', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = service(); const { svc, id, plays } = library('hades = Hades\nhades-vulkan = Hades');
  const old = NOW - 80 * DAY; const today = NOW - 90 * MIN;
  s.play('hades', old, 40); s.play('hades-vulkan', old + 40 * MIN, 23); s.play('chrome', old, 60); s.play('hades', today, 60);
  await on(s, async () => {
    await svc.sync(id);
    assert.deepEqual(plays(), [{ t: 'Hades', s: old, m: 63 }]);
    assert.ok(s.asked.every((q) => q.restrict_thing.startsWith('hades')));
    assert.equal(s.asked.length, 6);
    s.play('hades', today + HOUR, 20); t.mock.timers.tick(3 * HOUR);
    await svc.sync(id);
    assert.deepEqual(plays().at(-1), { t: 'Hades', s: today, m: 80 });
    s.asked.length = 0; await svc.sync(id); await svc.sync(id);
    assert.equal(plays().length, 2); assert.equal(s.asked.length, 4);
  });
});

test('a computer that was offline for days still has its play read, and a game Steam reads is left to it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = service(); const { db, svc, id, plays } = library('a = Alan Wake 2; h = Hades');
  const steam = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('steam', 'Steam', 1, '{}', '{}')").run().lastInsertRowid);
  applyItems(db, svc.account(steam), [{ extId: '1', title: 'Hades', playtimeMin: 600, lastPlayedAt: NOW - DAY }], { settings: svc.settings.all(), now: NOW, initial: true });
  await on(s, async () => {
    for (let i = 0; i < 5; i++) { await svc.sync(id); t.mock.timers.tick(DAY); }
    s.play('a', NOW + DAY, 30); s.play('h', NOW + DAY, 30); // (sent four days late)
    await svc.sync(id);
    assert.deepEqual(plays().map((p) => [p.t, p.m]), [['Alan Wake 2', 30]]);
  });
});

test('what is typed and what goes wrong', async () => {
  assert.equal(rescuetime.checkConfig({ programs: 'a = B' }), null);
  for (const programs of ['', 'a = B\nnothing', Array.from({ length: 41 }, (_, i) => `p${i} = Game ${i}`).join('\n')]) assert.equal(rescuetime.checkConfig({ programs }).field, 'programs');
  assert.deepEqual(partsOf({ row_headers: HEADS, rows: [['2026-11-20T10:00:00', 200, 1, 'a'], ['2026-11-20T10:00:00', 200, 1, 'A'], ['2026-11-20T10:05:00', 9, 1, 'b'], ['x', 9, 1, 'a'], null] }, 'a').map((p) => p.end - p.start), [300_000]);
  assert.equal(partsOf({}, 'a'), null); assert.equal(partsOf({ row_headers: ['Rank'], rows: [[1]] }, 'a'), null); assert.deepEqual(partsOf({ row_headers: [], rows: [] }, 'a'), []);
  const s = service();
  const read = () => rescuetime.fetchLibrary({ config: { key: 'k', programs: 'a = B' }, state: {} }, { http: (u, o, h) => httpJson(u, o, { ...h, retries: 0 }), getEntry: () => null });
  await on(s, async () => {
    assert.deepEqual((await read()).items, []);
    for (const [answer, field] of [[() => new Response('{"error":"# key not found"}', { status: 400 }), 'key'], [() => Response.json({ error: '# key not found', messages: 'key not found' }), 'key'], [() => Response.json({ rows: 'x' }), undefined], [() => Response.json(null), undefined], [() => new Response('<html>'), undefined]]) {
      s.answer = answer; await assert.rejects(read(), (e) => e.name === 'ProviderError' && e.field === field && !e.message.includes('Bearer'));
    }
  });
});

test('a copy without the key is one that waits for its sign-in', () => {
  assert.equal(missingSignIn({ platform: 'rescuetime', config: {} }), true); assert.equal(missingSignIn({ platform: 'rescuetime', config: { key: 'k' } }), false);
});
