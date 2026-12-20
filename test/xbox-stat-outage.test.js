// Bug scan 4 (Dec 2026): proved first, kept fixed here.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, FakeXbl, clock, T0, HOUR, MIN, DAY, unbalanced } from './suite/helpers/xbox-sync-harness.js';

test('Xbox: a played title whose stat read fails 3 syncs in a row loses that play until the next time it is played', async () => {
  const h = await setup();
  try {
    const x = new FakeXbl();
    x.title('100', { name: 'Halo', lastPlayed: T0 - 30 * DAY, minutes: 600 });
    const acc = await h.link(x);
    await h.sync(acc.id);
    const e0 = h.entry(acc.id, '100');
    assert.equal(e0.playtime_min, 600);
    // play 120 min, ending now
    clock.advance(2 * HOUR);
    x.play('100', { end: clock.now(), minutes: 120 });
    // the stat endpoint answers 503 for three syncs (retries 1 => 2 calls each)
    for (let i = 0; i < 3; i++) {
      clock.advance(HOUR);
      x.failNext('stats', { status: 503 }, { status: 503 });
      await h.sync(acc.id);
    }
    // now Xbox works again; many syncs over a week, no new play
    for (let i = 0; i < 7; i++) { clock.advance(DAY); await h.sync(acc.id); }
    const e = h.entry(acc.id, '100');
    assert.equal(e.playtime_min, 720, 'the 120 minutes played are recorded once Xbox answers again');
  } finally { await h.close(); }
});

for (const runtime of ['server', 'ios']) {
  test(`Xbox on ${runtime}: a queued read takes precedence over a recent zero or missing-stat cache`, async () => {
    const h = await setup({ runtime });
    try {
      const x = new FakeXbl({ batch: true });
      const ids = Array.from({ length: 16 }, (_, i) => String(60000 + i));
      for (const [i, id] of ids.entries()) x.title(id, { lastPlayed: T0 - 12 * DAY, minutes: i % 2 ? 0 : 'absent' });
      const acc = await h.link(x);
      await h.sync(acc.id);
      const state = h.svc.account(acc.id).state;
      assert.ok(ids.every(id => state.zero_checked[id]), 'all cache entries are fresh');
      // Exercise both requests the batch can answer and those queued for an
      // individual read after the batch echoed the title without a value.
      const echoed = Object.fromEntries(ids.slice(0, 4).map(id => [id, clock.now()]));
      h.db.prepare("UPDATE accounts SET state = json_set(state, '$.deferred_titles', json(?), '$.echoed', json(?)) WHERE id = ?")
        .run(JSON.stringify(ids), JSON.stringify(echoed), acc.id);
      for (const [i, id] of ids.entries()) x.title(id, { minutes: 60 + i });
      const before = x.calls.length;
      clock.advance(2 * HOUR);
      assert.equal((await h.sync(acc.id)).status, 200);
      assert.deepEqual(h.svc.account(acc.id).state.deferred_titles, []);
      for (const [i, id] of ids.entries()) assert.equal(h.entry(acc.id, id).playtime_min, 60 + i, id);
      assert.equal(x.callsSince(before).filter(c => c.ep === 'stats').length, 4);
      assert.ok(x.callsSince(before).some(c => c.ep === 'batch'));
      clock.advance(2 * HOUR);
      await h.sync(acc.id);
      for (const [i, id] of ids.entries()) assert.equal(h.entry(acc.id, id).playtime_min, 60 + i, id);
      assert.deepEqual(unbalanced(h.db), []);
    } finally { await h.close(); }
  });
}
