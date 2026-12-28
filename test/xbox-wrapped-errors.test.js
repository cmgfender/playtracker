// OpenXBL answers 200 with { content, code } when Xbox behind it failed: the code is what counts.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, FakeXbl, clock, T0, HOUR, DAY } from './suite/helpers/xbox-sync-harness.js';

const wrapped = (code) => ({ status: 200, body: { content: { error: 'Service unavailable' }, code } });

const stored = (h, e) => ({ ...h.db.prepare('SELECT COUNT(*) n, COALESCE(SUM(unlocked), 0) u FROM achievements WHERE entry_id = ?').get(e.id) });

for (const code of [503, 429]) {
  test(`an achievement list that failed inside a 200 (${code}) is read again, not stored as "this game has none"`, async () => {
    const h = await setup();
    try {
      const x = new FakeXbl();
      x.title('100', { name: 'Halo', lastPlayed: T0 - 30 * DAY, minutes: 600, achievements: [null, null] });
      x.failNext('achievements', wrapped(code));
      const acc = await h.link(x);
      await h.sync(acc.id);
      assert.equal(h.entry(acc.id, '100').enriched_at, null, 'not marked as read');
      clock.advance(2 * HOUR);
      await h.sync(acc.id);
      await h.svc.enrich(acc.id);
      const e = h.entry(acc.id, '100');
      assert.ok(e.enriched_at);
      assert.deepEqual(stored(h, e), { n: 2, u: 0 });
    } finally { await h.close(); }
  });
}

test('a second page that failed inside a 200 is not the end of the list', async () => {
  const h = await setup();
  try {
    const x = new FakeXbl();
    const unlock = new Date(T0 - 40 * DAY).toISOString();
    const page = (ids, token) => new Response(JSON.stringify(x.body({ achievements: ids.map((id) => ({ id, name: `A${id}`, titleAssociations: [{ name: 'Halo', id: 100 }], progressState: 'Achieved', progression: { timeUnlocked: unlock }, rewards: [] })), pagingInfo: { continuationToken: token, totalRecords: 4 } })), { headers: { 'content-type': 'application/json' } });
    let down = true;
    x.on.achievements = (u) => {
      if (!u.searchParams.get('continuationToken')) return page(['1', '2'], 'next');
      return down ? new Response(JSON.stringify(wrapped(503).body), { headers: { 'content-type': 'application/json' } }) : page(['3', '4'], null);
    };
    x.title('100', { name: 'Halo', lastPlayed: T0 - 30 * DAY, minutes: 600 });
    const acc = await h.link(x);
    await h.sync(acc.id);
    assert.equal(h.entry(acc.id, '100').enriched_at, null, 'half a list is not the whole');
    down = false;
    clock.advance(2 * HOUR);
    await h.svc.enrich(acc.id);
    assert.ok(h.entry(acc.id, '100').enriched_at);
    assert.deepEqual(stored(h, h.entry(acc.id, '100')), { n: 4, u: 4 });
  } finally { await h.close(); }
});

test('a presence check that failed inside a 200 counts as a failure and backs off', async () => {
  const h = await setup();
  try {
    const x = new FakeXbl();
    x.title('100', { name: 'Halo', lastPlayed: T0 - 30 * DAY, minutes: 600 });
    const acc = await h.link(x);
    x.failNext('presence', wrapped(503), wrapped(502));
    await h.poll(acc.id); await h.poll(acc.id);
    const info = h.svc.presenceInfo(acc.id);
    assert.equal(info.failures, 2);
    assert.doesNotMatch(info.error, /confirm your profile/);
    await h.poll(acc.id);
    assert.equal(h.svc.presenceInfo(acc.id).failures, 0);
    assert.equal(h.svc.presenceInfo(acc.id).error, null);
  } finally { await h.close(); }
});
