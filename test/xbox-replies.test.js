process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { batchMinutes, findMinutesPlayed } from '../src/providers/xbox.js';
import { setup, FakeXbl, clock, T0, DAY, HOUR } from './suite/helpers/xbox-sync-harness.js';

const stat = (xuid, value, titleid = '444') => ({ name: 'MinutesPlayed', titleid, xuid, value });
const group = (id, stats) => ({ arrangebyfield: 'xuid', arrangebyfieldid: id, stats });
const outage = { code: 503, content: { Description: 'Temporarily unavailable' } };

test('Xbox batch ignores conflicting player groups and individual stats, in either order', () => {
  const own = group('111', [stat('111', 90)]);
  const wrongGroup = group('222', [stat(undefined, 700)]);
  const wrongStat = group('111', [stat('222', 800)]);
  assert.equal(batchMinutes([wrongGroup], ['444'], '111'), null);
  for (const reply of [[own, wrongStat, wrongGroup], [wrongStat, wrongGroup, own]]) {
    assert.equal(batchMinutes({ content: reply, code: 200 }, ['444'], '111').get('444'), 90);
  }
});

for (const [name, response] of [
  ['wrapped service error', outage],
  ['missing title list', { code: 200, content: {} }],
  ['wrapped quota error', { code: 429, content: {} }],
  ['wrapped sign-in error', { code: 401, content: {} }],
]) {
  test(`Xbox history: ${name} leaves the pending queue and repair marker untouched`, async () => {
    const h = await setup();
    try {
      const x = new FakeXbl();
      const a = await h.link(x);
      const state = { deferred_titles: ['444'], deferred_since: { '444': null }, zero_fix: 1 };
      h.db.prepare('UPDATE accounts SET state = ? WHERE id = ?').run(JSON.stringify(state), a.id);
      x.on.titleHistory = () => Response.json(response);
      const r = await h.sync(a.id);
      assert.ok(r.status >= 400);
      if (response.code === 429) {
        assert.equal(r.status, 429);
        assert.ok(h.svc.blockedUntil(a.id) > clock.now());
      }
      if (response.code === 401) assert.ok(h.svc.signInProblem(a.id));
      assert.equal(h.lastSync(a.id).status, response.code === 429 ? 'warning' : 'error');
      const saved = JSON.parse(h.db.prepare('SELECT state FROM accounts WHERE id = ?').get(a.id).state);
      for (const key of Object.keys(state)) assert.deepEqual(saved[key], state[key]);
    } finally { await h.close(); }
  });
}

for (const [name, response] of [
  ['wrapped service error', outage],
  ['wrapped quota error', { code: 429, content: {} }],
  ['stat for another player', { stats: [stat('222', 777)] }],
  ['stats grouped by another player', group('222', [stat(undefined, 777)])],
  ['stat for a different title', { stats: [stat(undefined, 777, '999')] }],
]) {
  test(`Xbox single title: ${name} defers the read and recovers on the next sync`, async () => {
    const h = await setup();
    try {
      const x = new FakeXbl({ includeXuid: true });
      x.title('444', { name: 'Pentiment', minutes: 970, lastPlayed: T0 - DAY });
      const a = await h.link(x);
      x.on.stats = () => Response.json(response);
      await h.sync(a.id);
      assert.equal(h.entry(a.id, '444'), undefined);
      const saved = JSON.parse(h.db.prepare('SELECT state FROM accounts WHERE id = ?').get(a.id).state);
      assert.deepEqual(saved.deferred_titles, ['444']);
      assert.ok(!saved.unmetered?.['444']);
      delete x.on.stats;
      clock.advance(2 * HOUR);
      assert.equal((await h.sync(a.id)).status, 200);
      assert.equal(h.entry(a.id, '444').playtime_min, 970);
      assert.equal(h.playSessions(a.id).length, 0);
    } finally { await h.close(); }
  });
}

test('Xbox single title accepts the right player after a mismatched group, including zero', () => {
  const mixed = [group('222', [stat('222', 777)]), group('111', [stat('111', 0)])];
  assert.equal(findMinutesPlayed(mixed, '111', '444'), 0);
  assert.equal(findMinutesPlayed({ name: 'MinutesPlayed', value: '90' }, '111', '444'), 90);
  assert.equal(findMinutesPlayed({ stats: [] }, '111', '444'), null);
});

test('Xbox accepts an empty title list when the service reports success', async () => {
  const h = await setup();
  try {
    const a = await h.link(new FakeXbl());
    assert.equal((await h.sync(a.id)).status, 200);
    assert.equal(h.lastSync(a.id).status, 'ok');
    assert.deepEqual(h.entries(a.id), []);
  } finally { await h.close(); }
});

test('Xbox wrapped batch quota stops per-title calls and resumes after reset', async () => {
  const h = await setup();
  try {
    const x = new FakeXbl({ batch: true });
    for (let id = 10; id < 20; id++) x.title(String(id), { name: 'Title ' + id, minutes: id, lastPlayed: T0 - DAY });
    const a = await h.link(x);
    x.on.batch = () => Response.json({ code: 429, content: { resetAt: T0 + HOUR } });
    await h.sync(a.id);
    assert.equal(x.count('stats'), 0);
    assert.equal(h.entries(a.id).length, 0);
    assert.equal(h.svc.usage(a.id).rate_limited, 1);
    assert.ok(h.svc.blockedUntil(a.id) >= T0 + HOUR);
    delete x.on.batch;
    clock.advance(2 * HOUR);
    assert.equal((await h.sync(a.id)).status, 200);
    assert.equal(h.entries(a.id).length, 10);
    assert.equal(h.entry(a.id, '19').playtime_min, 19);
  } finally { await h.close(); }
});
