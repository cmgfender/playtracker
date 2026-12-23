// An iPhone background refresh has about 20 seconds. A sync iOS stops there saves nothing, so the
// Xbox read has to end, and be saved, while there is still time (nine refreshes in a row lost
// everything they read on a live phone, Dec 21 2026).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as V from '../src/embedded.js';
import { SAVE_MS, SLOW_READ_MS, ZERO_FIX } from '../src/providers/xbox.js';

const realFetch = globalThis.fetch;
let tmp;
afterEach(() => { V.stop(); globalThis.fetch = realFetch; fs.rmSync(tmp, { recursive: true, force: true }); });

const COUNT = 30;
const json = (x) => Response.json(x);

/** A phone library with one Xbox account. `answer(id, n)` is the delay in ms of the nth read (null: never answers). */
async function phone({ answer, list = () => 0, batch = false, count = COUNT }) {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-bg-'));
  const dbFile = path.join(tmp, 'v.db');
  const titles = Array.from({ length: count }, (_, i) => ({
    titleId: String(i + 1), name: `Title ${i + 1}`, devices: ['XboxOne'],
    titleHistory: { lastTimePlayed: new Date(Date.UTC(2024, 0, 1) - 60_000 * i).toISOString() },
  }));
  const reads = [];
  let lists = 0;
  const wait = (ms, signal) => new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })); };
    const timer = ms == null ? null : setTimeout(resolve, ms);
    signal?.addEventListener('abort', abort);
  });
  globalThis.fetch = async (url, opts = {}) => {
    const p = new URL(String(url)).pathname;
    if (p.endsWith('/player/titleHistory')) {
      await wait(list(++lists), opts.signal);
      return json({ ...(batch ? { xuid: '123' } : {}), titles });
    }
    if (p.endsWith('/player/stats')) {
      const ids = JSON.parse(opts.body).stats.map((s) => s.titleId);
      reads.push(ids);
      await wait(answer(ids, reads.length), opts.signal);
      return json({ groups: [], stats: ids.map((id) => ({ titleid: id, name: 'MinutesPlayed', value: 100 + Number(id) })) });
    }
    if (p.includes('/achievements/stats/')) {
      const id = p.split('/').pop();
      reads.push(id);
      await wait(answer(id, reads.length), opts.signal);
      return json({ stats: [{ titleid: id, name: 'MinutesPlayed', value: 100 + Number(id) }] });
    }
    return json({});
  };
  V.start({ dbFile, scheduler: true, platforms: ['xbox'] });
  V.setForeground(false);
  const body = { platform: 'xbox', name: 'Xbox', sync: false, config: { api_key: 'fixture', presence: 'off' }, schedule: { schedule_mode: 'hourly' } };
  const made = await V.handle({ method: 'POST', url: '/api/v1/accounts', headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify(body)).toString('base64') });
  assert.equal(made.status, 200);
  const look = (fn) => { const db = new DatabaseSync(dbFile); try { return fn(db); } finally { db.close(); } };
  return {
    reads,
    saved: () => look((db) => db.prepare('SELECT ext_id, playtime_min FROM entries').all()),
    account: () => look((db) => { const a = db.prepare('SELECT last_status, state FROM accounts').get(); return { ...a, state: JSON.parse(a.state) }; }),
    /** make the next sync due now */
    due: () => look((db) => db.prepare("UPDATE accounts SET last_sync_at = last_sync_at - 180000").run()),
  };
}
const right = (rows) => { for (const r of rows) assert.equal(r.playtime_min, 100 + Number(r.ext_id)); };

test('slow Xbox reads in the background are saved before the time runs out', async () => {
  const p = await phone({ answer: () => 300 });
  const began = Date.now();
  const r = await V.syncDue({ seconds: SAVE_MS / 1000 + 1.5 });
  assert.ok(Date.now() - began < SAVE_MS, `ended with time to spare (${Date.now() - began} ms)`);
  assert.equal(r.failed, undefined);
  const first = p.saved();
  assert.ok(first.length >= 2 && first.length < 12, `${first.length} titles saved`);
  right(first);
  const a = p.account();
  assert.equal(a.state.deferred_titles.length, COUNT - first.length);
  assert.equal(a.state.deferred_by, 'background');
  assert.deepEqual(a.state.stat_failures, {});
  assert.equal(a.state.zero_fix, ZERO_FIX);

  // the next refresh goes on from there and reads nothing twice
  p.due();
  await V.syncDue({ seconds: SAVE_MS / 1000 + 1.5 });
  const second = p.saved();
  assert.ok(second.length > first.length);
  right(second);
  // (only the title cut off by the clock is asked for again)
  assert.ok(p.reads.length - new Set(p.reads).size <= 1);
});

test('a read that never answers does not take the others with it', async () => {
  const p = await phone({ answer: (id) => (id === '4' ? null : 20) });
  const began = Date.now();
  await V.syncDue({ seconds: SAVE_MS / 1000 + 1 });
  assert.ok(Date.now() - began < SAVE_MS);
  assert.deepEqual(p.saved().map((r) => r.ext_id).sort(), ['1', '2', '3']);
  right(p.saved());
  const a = p.account();
  assert.ok(a.state.deferred_titles.includes('4'));
  assert.deepEqual(a.state.stat_failures, {}, 'our own clock is not a failure of Xbox');
  assert.equal(p.reads.filter((id) => id === '4').length, 1, 'not retried past the end');
});

test('a batch that never answers leaves its titles for the next sync', async () => {
  const p = await phone({ batch: true, answer: (_, n) => (n === 2 ? null : 20) });
  await V.syncDue({ seconds: SAVE_MS / 1000 + 1 });
  assert.equal(p.saved().length, 10);
  right(p.saved());
  const a = p.account();
  assert.equal(a.state.deferred_titles.length, COUNT - 10);
  assert.equal(a.state.stats_batch.refused_at, undefined, 'the batch is not given up');
  p.due();
  await V.syncDue({ seconds: SAVE_MS / 1000 + 1 });
  assert.equal(p.saved().length, COUNT);
  right(p.saved());
});

test('no time to read at all: the sync still ends well and keeps every title queued', async () => {
  const p = await phone({ answer: () => 20 });
  const r = await V.syncDue({ seconds: 2 });
  assert.equal(r.failed, undefined);
  assert.equal(p.reads.length, 0);
  assert.equal(p.account().state.deferred_titles.length, COUNT);
});

test('without a limit, or on screen, the read is as before', async () => {
  const p = await phone({ answer: () => 5 });
  await V.syncDue();
  assert.equal(p.saved().length, 12);
  p.due();
  V.setForeground(true);
  await V.syncDue({ seconds: 1 });
  assert.equal(p.saved().length, COUNT);
  right(p.saved());
});

test('a title Xbox never answers for does not hold up the ones behind it, refresh after refresh', async () => {
  const p = await phone({ answer: (id) => (['1', '2'].includes(id) ? null : 10) });
  const refresh = async () => { p.due(); await V.syncDue({ seconds: (SAVE_MS + SLOW_READ_MS) / 1000 + 0.5 }); };
  await refresh();
  assert.equal(p.saved().length, 0, 'the first title in line took the whole refresh');
  await refresh(); // the second one does the same
  assert.equal(p.saved().length, 0);
  await refresh();
  assert.equal(p.saved().length, 12, 'both now wait behind the others');
  right(p.saved());
  const a = p.account();
  assert.ok(['1', '2'].every((id) => a.state.deferred_titles.includes(id)));
  assert.deepEqual(Object.keys(a.state.slow_reads), ['1', '2']);
  assert.deepEqual(a.state.stat_failures, {});
});

test('a title list slower than the refresh ends the sync in time, with nothing held against the account', async () => {
  const p = await phone({ answer: () => 5, list: (n) => (n === 2 ? null : 5) });
  await V.syncDue();
  const before = p.account();
  p.due();
  const began = Date.now();
  await V.syncDue({ seconds: 2.5 });
  assert.ok(Date.now() - began < 2500, 'over before iOS stops the app');
  const db = new DatabaseSync(path.join(tmp, 'v.db'));
  const last = db.prepare('SELECT status, error, finished_at FROM syncs ORDER BY id DESC LIMIT 1').get();
  db.close();
  assert.equal(last.status, 'warning');
  assert.match(last.error, /Out of time/);
  assert.ok(last.finished_at);
  assert.equal(p.account().last_status, before.last_status);
  assert.deepEqual(p.account().state.deferred_titles, before.state.deferred_titles);
  await V.syncDue(); // still due: no back-off
  assert.ok(p.saved().length > 12);
});
