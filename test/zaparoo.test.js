// Zaparoo as a synced account: the play its own history lists, newest first, written once at its real times.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { copyConsoles } from '../src/services/legends/consoles.js';
import { zaparoo, zaparooBase } from '../src/providers/zaparoo.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const NOW = Date.UTC(2026, 10, 20, 12);
const iso = (t) => new Date(t).toISOString().replace('.000', '');

/** Zaparoo Core as its API pages describe it: allowed_ips, then the key, then the method. */
function device() {
  const s = { asked: [], list: [], key: null, allowed: true, legacy: true, off: false, answer: null };
  s.play = (start, minutes, name = 'Super Mario World', more = {}) => s.list.push({ systemId: 'SNES', systemName: 'Super Nintendo Entertainment System', mediaName: name, mediaPath: `/roms/snes/${name}.sfc`, launcherId: 'SNES', hasCover: false, startedAt: iso(start), endedAt: iso(start + minutes * MIN), playTime: minutes * 60, sessionSource: 'active_media', sessionConfidence: 'exact', ...more });
  s.fetch = async (url, opts) => {
    if (s.off) throw new TypeError('fetch failed');
    assert.equal(url, 'http://mister.local:7497/api/v0.1'); assert.equal(opts.method, 'POST'); assert.equal(opts.headers['Content-Type'], 'application/json'); assert.equal(opts.redirect, 'manual');
    if (!s.allowed) return new Response('remote access denied', { status: 403 });
    const sent = opts.headers.Authorization?.replace('Bearer ', '');
    if (s.key && sent !== s.key) return new Response(`Unauthorized: ${sent ? 'Invalid API key' : 'API key required'}`, { status: 401 });
    const q = JSON.parse(opts.body); assert.equal(q.method, 'media.history'); assert.equal(q.params.limit, 100);
    if (s.answer) return Response.json({ jsonrpc: '2.0', id: q.id, ...s.answer });
    if (!s.key && !s.legacy) return Response.json({ jsonrpc: '2.0', id: q.id, error: { code: 1, message: 'forbidden', data: { category: 'forbidden', reason: 'role' } } });
    s.asked.push(q.params.cursor ?? null);
    const at = Number(q.params.cursor ?? 0); const all = [...s.list].reverse(); // (newest first)
    const more = at + 100 < all.length;
    return Response.json({ jsonrpc: '2.0', id: q.id, result: { entries: all.slice(at, at + 100), ...(all.length ? { pagination: { hasNextPage: more, pageSize: 100, ...(more ? { nextCursor: String(at + 100) } : {}) } } : {}) } });
  };
  return s;
}
async function on(s, fn) { const prev = globalThis.fetch; globalThis.fetch = s.fetch; try { return await fn(); } finally { globalThis.fetch = prev; } }
function service(config = {}) {
  const db = openDb(':memory:'); const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('zaparoo', 'MiSTer', ?, ?, '{}')").run(Date.now() - 2 * DAY, JSON.stringify({ url: 'mister.local', ...config })).lastInsertRowid);
  return { db, svc, id, entries: () => db.prepare('SELECT * FROM entries WHERE account_id = ? ORDER BY id').all(id), plays: () => db.prepare("SELECT started_at s, minutes m, confidence c, device d FROM sessions WHERE kind = 'play' ORDER BY started_at").all().map((r) => ({ ...r })) };
}

test('sessions are written once, at their real times and on their console', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = device(); const { svc, id, entries, plays } = service();
  const old = Date.UTC(2024, 1, 3, 20);
  s.play(old, 60, 'Super Mario World (USA)', { playTime: 45 * 60 }); s.play(NOW - 5 * HOUR, 30, 'Super Mario World');
  s.play(NOW - 4 * HOUR, 20, 'Guess', { sessionConfidence: 'approximate' }); s.play(Date.UTC(1970, 0, 1, 1), 20, 'No clock');
  s.play(NOW - 3 * HOUR, 20, 'Metroid Fusion', { systemId: 'GBA', systemName: 'Game Boy Advance' });
  await on(s, async () => {
    await svc.sync(id);
    assert.deepEqual(entries().map((e) => [e.title, e.playtime_min]).sort(), [['Metroid Fusion', 20], ['Super Mario World', 75]]);
    assert.deepEqual(plays().map((p) => [p.s, p.m, p.c, p.d]), [[old, 45, 'exact', 'SNES'], [NOW - 5 * HOUR, 30, 'exact', 'SNES'], [NOW - 3 * HOUR, 20, 'exact', 'Game Boy Advance']]);
    assert.deepEqual(copyConsoles('zaparoo', entries().find((e) => /Metroid/.test(e.title)).meta).keys, ['gba']);
    await svc.sync(id); assert.equal(plays().length, 3);

    // one being played now waits, and so does one that began after it
    s.play(NOW - HOUR, 0, 'Super Mario World', { endedAt: undefined, playTime: 3600 });
    t.mock.timers.tick(30 * MIN); await svc.sync(id); assert.equal(plays().length, 3);
    s.list.at(-1).endedAt = iso(NOW + 20 * MIN); s.list.at(-1).playTime = 80 * 60;
    t.mock.timers.tick(HOUR); await svc.sync(id);
    assert.equal(plays().length, 4); assert.equal(entries().find((e) => /Mario/.test(e.title)).playtime_min, 155);
    // one cut off without an end does not hold up the rest for good
    s.play(NOW + 2 * HOUR, 0, 'Super Mario World', { endedAt: undefined, playTime: 0 }); s.play(NOW + 3 * HOUR, 10);
    t.mock.timers.tick(3 * HOUR); await svc.sync(id); assert.equal(plays().length, 4);
    t.mock.timers.tick(DAY); await svc.sync(id); assert.equal(plays().length, 5);
  });
});

test('a long history is read whole, then only its newest page', async () => {
  const s = device(); for (let i = 0; i < 250; i++) s.play(Date.UTC(2024, 0, 1) + i * DAY, 30);
  const { svc, id, entries } = service();
  await on(s, async () => {
    await svc.sync(id); assert.equal(entries()[0].playtime_min, 7500); assert.deepEqual(s.asked, [null, '100', '200']);
    s.asked = []; await svc.sync(id); assert.deepEqual(s.asked, [null]);
    s.list = s.list.slice(-1); s.play(Date.now() - 2 * HOUR, 30); // (its history was cleared: the hours here stay)
    await svc.sync(id); assert.equal(entries()[0].playtime_min, 7530);
  });
});

test('a device that is off, or does not let the server in', async () => {
  const s = device(); s.play(Date.now() - DAY, 30); const { svc, id, entries } = service();
  const said = async (config = {}) => zaparoo.fetchLibrary({ config: { url: 'mister.local', ...config }, state: {} }, { http: (await import('../src/providers/http.js')).httpJson, getEntry: () => null }).then(() => 'ok', (e) => `${e.field}: ${e.message}`);
  await on(s, async () => {
    await svc.sync(id); s.off = true; await svc.sync(id);
    assert.equal(svc.account(id).last_status === 'error', false); assert.equal(entries()[0].playtime_min, 30);
    s.off = false; s.allowed = false; assert.match(await said(), /^url: .*allowed_ips/);
    s.allowed = true; s.legacy = false; assert.match(await said(), /^key: Zaparoo asks for an API key/);
    s.key = 'a-long-password'; assert.match(await said(), /^key: Zaparoo asks/); assert.match(await said({ key: 'wrong' }), /^key: .*turned down/); assert.equal(await said({ key: ' a-long-password ' }), 'ok');
    s.answer = { result: { entries: 'x' } }; assert.match(await said({ key: s.key }), /does not know/);
    s.answer = { error: { code: -32601, message: 'Method not found' } }; assert.match(await said({ key: s.key }), /too old/);
    s.answer = { jsonrpc: null }; assert.match(await said({ key: s.key }), /not as Zaparoo does/);
  });
});

test('a game RetroAchievements reads is left to it, and only that one', async () => {
  const s = device(); s.play(Date.now() - DAY, 30); s.play(Date.now() - 5 * HOUR, 30, 'Chrono Trigger'); const { db, svc, id, entries } = service();
  const other = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state, enabled) VALUES ('retroachievements', 'RA', 1, '{}', '{}', 0)").run().lastInsertRowid);
  const game = Number(db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Chrono Trigger', 'chrono trigger', 1, 1)").run().lastInsertRowid);
  db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, first_seen_at, last_synced_at) VALUES (?, ?, 'retroachievements', '1', 'Chrono Trigger', 1, 1)").run(other, game);
  await on(s, async () => { await svc.sync(id); assert.deepEqual(entries().map((e) => e.title), ['Super Mario World']); });
});

test('addresses', () => {
  for (const [typed, want] of [['mister.local', 'http://mister.local:7497'], ['192.168.1.30:7500/', 'http://192.168.1.30:7500'], ['http://10.0.0.2:80', 'http://10.0.0.2'], ['https://z.example.com/zap/', 'https://z.example.com/zap'], ['http://[fd00::1]', 'http://[fd00::1]:7497']]) assert.equal(zaparooBase(typed), want);
  assert.equal(zaparoo.checkConfig({ url: 'a b' }).field, 'url');
});
