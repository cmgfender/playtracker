// A game in the Backlog or On hold that you have taken up again (play on 3 days in the last 3 weeks,
// the last this week) is suggested as Playing, in the same list as the other suggested statuses
// (Charles, 2026-12-11: "yes but with other suggestions"). Accepting moves it; nothing else does.
import './helpers/sync-gaps-tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, clock, setup } from './helpers/xbox-sync-harness.js';

const at = (d, h) => new Date(2026, 10, d, h).getTime();

test('Backlog and On hold games played lately are suggested as Playing; accepting moves them', async () => {
  const h = await setup({ now: at(20, 9) });
  try {
    const add = async (title, status, days) => {
      const id = (await h.post('/games', { title, status })).body.id;
      for (const d of days) assert.equal((await h.post('/sessions', { game_id: id, minutes: 45, ended_at: new Date(at(d, 21)).toISOString() })).status, 200);
      // (logging a session never changes a Backlog status by itself)
      assert.equal((await h.get(`/games/${id}`)).status, status);
      return id;
    };
    const taken = await add('Outer Wilds', 'backlog', [12, 15, 18]);
    const resumed = await add('Elden Ring', 'paused', [5, 10, 19]);
    const twice = await add('Celeste', 'backlog', [17, 19]);
    const old = await add('Spiritfarer', 'backlog', [2, 4, 6]);
    const hidden = await add('Hidden one', 'backlog', [15, 17, 19]);
    await h.patch(`/games/${hidden}`, { hidden: true });
    const s = await h.get('/statuses/suggestions');
    const by = Object.fromEntries(s.items.map((i) => [i.game_id, i]));
    assert.equal(by[taken]?.status, 'playing');
    assert.equal(by[taken].from, 'backlog');
    assert.match(by[taken].why, /In your Backlog, but played on 3 days/);
    assert.equal(by[resumed]?.from, 'paused');
    assert.match(by[resumed].why, /^On hold/);
    for (const id of [twice, old, hidden]) assert.equal(by[id], undefined);
    assert.equal(s.counts.playing, 2);
    // what the home page asks: the same counts, and only the games it may name
    const fresh = (await h.post('/games', { title: 'Hades' })).body.id;
    await h.post('/sessions', { game_id: fresh, minutes: 45, ended_at: new Date(at(19, 21)).toISOString() });
    const all = await h.get('/statuses/suggestions'); const brief = await h.get('/statuses/suggestions?summary=true');
    assert.deepEqual({ counts: brief.counts, total: brief.total }, { counts: all.counts, total: all.total });
    assert.deepEqual(brief.items, all.items.filter((i) => i.from));
    assert.equal(brief.items.length, 2);
    assert.ok(all.items.some((i) => i.game_id === fresh), 'the whole list also has games with no status');
    await h.patch(`/games/${fresh}`, { hidden: true });
    // accept one, turn down the other
    const r = await h.post('/statuses/suggestions/apply', { items: [{ game_id: taken, status: 'playing' }], skip: [{ game_id: resumed, status: 'playing' }] });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.count, 1);
    assert.equal((await h.get(`/games/${taken}`)).status, 'playing');
    assert.equal((await h.get(`/games/${resumed}`)).status, 'paused');
    assert.deepEqual((await h.get('/statuses/suggestions')).items.filter((i) => i.status === 'playing'), [], 'turned down: not again');
    // just set Playing: not asked "Still playing?" for 90 days
    clock.set(Date.now() + 60 * DAY);
    assert.ok(!(await h.get('/still-playing')).items.some((i) => i.game_id === taken));
    // and Undo puts it back in the Backlog
    await h.post(`/changes/${r.body.change.id}/undo`, {});
    assert.equal((await h.get(`/games/${taken}`)).status, 'backlog');
  } finally { await h.close(); }
});

test('a Playing suggestion for a Backlog game is not applied once you moved it yourself', async () => {
  const h = await setup({ now: at(20, 9) });
  try {
    const id = (await h.post('/games', { title: 'Hades', status: 'backlog' })).body.id;
    for (const d of [14, 16, 19]) await h.post('/sessions', { game_id: id, minutes: 30, ended_at: new Date(at(d, 21)).toISOString() });
    assert.ok((await h.get('/statuses/suggestions')).items.some((i) => i.game_id === id));
    await h.patch(`/games/${id}`, { status: 'dropped' });
    const r = await h.post('/statuses/suggestions/apply', { items: [{ game_id: id, status: 'playing' }] });
    assert.equal(r.body.count, 0);
    assert.equal((await h.get(`/games/${id}`)).status, 'dropped');
  } finally { await h.close(); }
});
