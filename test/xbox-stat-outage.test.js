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
