import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xbox, ZERO_FIX } from '../src/providers/xbox.js';

// One on-device snapshot per call. Retain only what a completed pass would commit.
function device({ count = 37, batch = false, echo = false, remaining = 150, dated = false, mobile = true, rejected = new Set() } = {}) {
  const rows = new Map();
  const calls = [];
  const titles = Array.from({ length: count }, (_, i) => ({
    titleId: String(i + 1), name: 'Title ' + (i + 1), devices: ['XboxOne'],
    titleHistory: dated ? { lastTimePlayed: new Date(Date.UTC(2024, 0, 1) - 60000 * i).toISOString() } : null,
  }));
  const account = { config: { api_key: 'fixture' }, state: { zero_fix: ZERO_FIX } };
  const stat = (id) => ({ titleid: id, name: 'MinutesPlayed', value: Number(id) + 100 });
  let locked = false;
  let lockAt = Infinity;
  const ctx = {
    getEntry: (id) => rows.get(id), remainingBudget: () => remaining,
    onDevice: () => mobile, background: () => locked,
    http: async (url, options) => {
      if (url.endsWith('/titleHistory')) return { titles, ...(batch ? { xuid: '123' } : {}) };
      if (calls.length + 1 === lockAt) locked = true;
      if (url.endsWith('/player/stats')) {
        const ids = JSON.parse(options.body).stats.map((s) => s.titleId);
        calls.push(ids);
        return { groups: ids.map((id) => ({ name: 'Hero', titleid: id })), stats: echo ? [] : ids.map(stat) };
      }
      assert.match(url, /achievements\/stats\/\d+$/);
      const id = url.split('/').pop();
      calls.push([id]);
      if (rejected.has(id)) throw Object.assign(new Error('Unavailable'), { status: 403 });
      return { stats: [stat(id)] };
    },
  };
  return { rows, titles, calls, account,
    async run(background = false, lockOn = Infinity) {
      locked = background;
      lockAt = lockOn;
      calls.length = 0;
      const result = await xbox.fetchLibrary(account, ctx);
      for (const i of result.items) rows.set(String(i.extId), { playtime_min: i.playtimeMin, last_played_at: i.lastPlayedAt });
      account.state = JSON.parse(JSON.stringify(result.state));
      account.last_sync_at = Date.now();
      return result;
    },
  };
}

for (const [mode, background, batch, count, echo] of [
  ['background singles', true, false, 37, false],
  ['foreground singles', false, false, 51, false],
  ['background batches', true, true, 151, false],
  ['foreground batches', false, true, 815, false],
  ['batch fallback', false, true, 59, true],
]) {
  test('Xbox phone finishes undated titles via ' + mode, async () => {
    const d = device({ count, batch, echo });
    let pending = count;
    for (let pass = 0; pass < 8 && pending; pass++) {
      const result = await d.run(background);
      assert.ok(result.info.deferred < pending, 'the queue must shrink on each successful pass');
      pending = result.info.deferred;
      assert.equal(d.rows.size + pending, count);
    }
    assert.equal(pending, 0);
    for (const [id, e] of d.rows) assert.equal(e.playtime_min, 100 + Number(id));
    await d.run(background);
    assert.ok(d.calls.length, 'undated titles are still refreshed after catch-up');
  });
}
for (const batch of [true, false]) {
  test('An iPhone lock during ' + (batch ? 'batch' : 'single') + ' reads saves completed titles promptly', async () => {
    const d = device({ count: 47, batch, dated: true });
    const first = await d.run(false, 2);
    assert.equal(d.calls.length, 2);
    assert.equal(d.rows.size, batch ? 20 : 2);
    assert.equal(first.state.deferred_by, 'background');
    for (let n = 0; n < 3 && d.rows.size < 47; n++) await d.run();
    assert.equal(d.rows.size, 47);
  });
}
test('Xbox phone separates the single-read limit from the hourly limit after an echoed batch', async () => {
  const d = device({ count: 31, batch: true, echo: true, remaining: 70, dated: true });
  const first = await d.run();
  assert.equal(d.rows.size, 24);
  assert.equal(first.state.deferred_by, 'device');
  assert.doesNotMatch(first.warning, /hourly limit/);
});
test('An exhausted hour does not get a two-minute retry', async () => {
  const d = device({ count: 31, batch: true, echo: true, remaining: 35, dated: true });
  const first = await d.run();
  assert.equal(first.state.deferred_by, null);
  assert.match(first.warning, /hourly limit/);
});
test('Fresh play on an already read game is still noticed during catch-up', async () => {
  const d = device({ count: 29 });
  await d.run(true);
  d.titles[0].titleHistory = { lastTimePlayed: new Date().toISOString() };
  await d.run(true);
  assert.ok(d.calls.flat().includes('1'));
  assert.ok(d.rows.size > 12);
});
test('Server without a phone time limit still reads all undated titles', async () => {
  const d = device({ count: 38, mobile: false });
  await d.run();
  await d.run();
  assert.equal(d.calls.length, 38);
});

for (const limit of ['single', 'batch', 'wrapped batch']) {
  test('Xbox phone treats a rate limit as quota during ' + limit + ' reads', async () => {
    const titles = Array.from({ length: 40 }, (_, i) => ({ titleId: String(i + 1), name: 'Game ' + i }));
    const out = await xbox.fetchLibrary({ config: { api_key: 'fixture' }, state: {} }, {
      onDevice: () => true, background: () => false, getEntry: () => undefined,
      http: async (url) => {
        if (url.endsWith('/titleHistory')) return { titles, ...(limit === 'single' ? {} : { xuid: '123' }) };
        if (limit === 'wrapped batch') return { code: 429, content: { message: 'Slow down' } };
        throw Object.assign(new Error('Slow down'), { rateLimited: true, status: 429 });
      },
    });
    assert.equal(out.state.deferred_titles.length, titles.length);
    assert.equal(out.state.deferred_by, null);
    assert.match(out.warning, /hourly limit/);
  });
}

for (const mobile of [true, false]) {
  test('A whole window of rejected Xbox stats cannot strand older games on ' + (mobile ? 'iPhone' : 'server'), async () => {
    const rejected = new Set(Array.from({ length: 12 }, (_, i) => String(i + 1)));
    const d = device({ count: 37, dated: true, mobile, rejected, remaining: 35 });
    const first = await d.run(mobile);
    assert.equal(first.info.unresolved, 12);
    assert.equal(first.info.deferred, 25);
    for (let pass = 0; pass < 4; pass++) await d.run(mobile);
    assert.equal(d.rows.size, 25, 'all readable games imported');
    assert.equal(d.account.state.deferred_titles.length, 0);
    assert.equal(Object.keys(d.account.state.unconfirmed_since).length, 12);
    for (const id of rejected) {
      assert.equal(d.rows.has(id), false, 'never invent a zero');
      assert.equal(d.account.state.unconfirmed_since[id], null);
    }
    rejected.clear();
    for (let pass = 0; pass < 4; pass++) await d.run(mobile);
    assert.equal(d.rows.size, 37);
    assert.deepEqual(d.account.state.unconfirmed_since, {});
    assert.deepEqual(d.account.state.stat_failures, {});
  });
}

test('Multiple windows of Xbox refusals rotate without scheduling an endless fast back-fill', async () => {
  const rejected = new Set(Array.from({ length: 30 }, (_, i) => String(i + 1)));
  const d = device({ count: 44, rejected });
  for (let n = 0; n < 4; n++) await d.run(true);
  assert.equal(d.rows.size, 14);
  assert.equal(d.account.state.deferred_titles.length, 0);
  assert.equal(Object.keys(d.account.state.unconfirmed_since).length, 30);
  const seen = new Set();
  for (let n = 0; n < 7; n++) {
    await d.run(true);
    for (const id of d.calls.flat()) if (rejected.has(id)) seen.add(id);
    assert.ok(d.calls.length <= 12);
  }
  assert.deepEqual(seen, rejected);
  rejected.clear();
  for (let n = 0; n < 6; n++) await d.run(true);
  assert.equal(d.rows.size, 44);
  assert.deepEqual(d.account.state.unconfirmed_since, {});
  assert.equal(d.account.state.next_stat_retry, undefined);
});

test('An echoed batch cannot hide older games behind refused singles or zero out a saved total', async () => {
  const rejected = new Set(Array.from({ length: 12 }, (_, i) => String(i + 1)));
  const d = device({ count: 51, batch: true, echo: true, rejected });
  d.rows.set('1', { playtime_min: 742, last_played_at: 123456789 });
  d.titles[0].titleHistory = { lastTimePlayed: new Date().toISOString() };
  for (let n = 0; n < 5; n++) {
    await d.run(true);
    assert.deepEqual(d.rows.get('1'), { playtime_min: 742, last_played_at: 123456789 });
  }
  assert.equal(d.rows.size, 40);
  assert.equal(d.account.state.deferred_titles.length, 0);
  assert.equal(Object.keys(d.account.state.unconfirmed_since).length, 12);
  assert.equal(d.account.state.unconfirmed_since['1'], null);
});
