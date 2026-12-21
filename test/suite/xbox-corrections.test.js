import './helpers/xbox-sync-tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, FakeXbl, T0, DAY, HOUR, MIN, device, clock, unbalanced, badRollups, unexpectedHosts } from './helpers/xbox-sync-harness.js';

async function fixture(t, runtime, minutes = 600) {
  const h = await setup({ runtime });
  t.after(() => h.close());
  const x = new FakeXbl();
  const id = '18722';
  x.title(id, { name: 'Corrected title', minutes, lastPlayed: T0 - 5 * DAY });
  const a = await h.link(x);
  const sync = async () => {
    const result = await h.sync(a.id);
    assert.equal(result.status, 200);
    await h.get('/health');
    assert.deepEqual(unbalanced(h.db), []);
    assert.deepEqual(badRollups(h.db), []);
    assert.deepEqual(unexpectedHosts(), []);
  };
  await sync();
  const entry = () => h.entry(a.id, id);
  const set = async minutes => {
    const e = entry();
    const actions = [{ type: 'hours', game: e.game_id, entry: e.id, expected: e.playtime_min, minutes }];
    const preview = await h.post('/librarian/apply?dry_run=true', { actions });
    assert.equal(preview.status, 200);
    assert.equal(entry().playtime_min, e.playtime_min);
    const save = await h.post('/librarian/apply', { actions, version: preview.body.version });
    assert.equal(save.status, 200);
    assert.equal(entry().playtime_min, minutes);
    return save.body.change;
  };
  return { h, x, id, entry, sync, set };
}

for (const runtime of ['server', 'ios']) {
  for (const target of [720, 480, 0]) {
    test(runtime + ' keeps the corrected Xbox total of ' + target + ' through four unchanged syncs and counts only new play', async t => {
      const { h, x, id, entry, sync, set } = await fixture(t, runtime);
      await set(target);
      for (let pass = 1; pass <= 4; pass++) {
        clock.advance(12 * HOUR);
        await sync();
        assert.equal(entry().playtime_min, target, 'unchanged sync ' + pass);
        assert.equal(h.sumKind(entry().id, 'play'), 0);
        assert.equal(JSON.parse(entry().hist).platform_low, undefined);
      }
      clock.advance(3 * HOUR);
      x.play(id, { end: clock.now() - HOUR, minutes: 30 });
      await sync();
      assert.equal(entry().playtime_min, target + 30);
      assert.equal(h.sumKind(entry().id, 'play'), 30);
      const snap = h.db.prepare('SELECT playtime_min FROM snapshots WHERE entry_id=? ORDER BY id DESC LIMIT 1').get(entry().id);
      assert.equal(snap.playtime_min, 630);
    });
  }

  for (const launch of [false, true]) {
    test(runtime + ' keeps an edit made during an empty Xbox read ' + (launch ? 'with a new launch' : 'without a launch'), async t => {
      const { h, x, id, entry, sync, set } = await fixture(t, runtime);
      await set(720);
      clock.advance(3 * HOUR);
      x.title(id, { minutes: 'absent', lastPlayed: launch ? clock.now() - HOUR : null });
      let edited = false;
      x.on.stats = async () => {
        await set(660);
        edited = true;
      };
      await sync();
      assert.ok(edited);
      const play = h.sumKind(entry().id, 'play');
      assert.equal(play > 0, launch);
      assert.equal(entry().baseline_min, 660);
      assert.equal(entry().playtime_min, 660 + play);
      clock.advance(DAY);
      await sync();
      assert.equal(entry().playtime_min, 660 + play);
    });
  }

  test(runtime + ' applies a correction once when a previously reported Xbox total returns after an outage', async t => {
    const { x, id, entry, sync, set } = await fixture(t, runtime);
    await set(720);
    clock.advance(DAY);
    x.title(id, { minutes: 'absent', lastPlayed: null });
    await sync();
    assert.equal(entry().playtime_min, 720);
    clock.advance(8 * DAY);
    x.title(id, { minutes: 630, lastPlayed: null });
    await sync();
    assert.equal(entry().playtime_min, 750);
    clock.advance(DAY);
    await sync();
    assert.equal(entry().playtime_min, 750);
  });

  test(runtime + ' keeps a saved correction reversible after an unchanged Xbox sync', async t => {
    const { h, entry, sync, set } = await fixture(t, runtime);
    const saved = await set(720);
    clock.advance(DAY);
    await sync();
    const undo = await h.post('/changes/' + saved.id + '/undo');
    assert.equal(undo.status, 200);
    assert.equal(entry().playtime_min, 600);
    const redo = await h.post('/changes/' + undo.body.change.id + '/undo');
    assert.equal(redo.status, 200);
    clock.advance(DAY);
    await sync();
    assert.equal(entry().playtime_min, 720);
  });
}

for (const runtime of ['server', 'ios']) {
  for (const target of [480, 600, 720]) {
    test(runtime + ' counts a manual total of ' + target + ' only once when Xbox supplies its first total', async t => {
      const { h, x, id, entry, sync, set } = await fixture(t, runtime, 'absent');
      await set(target);
      clock.advance(8 * DAY);
      x.title(id, { minutes: 600 });
      await sync();
      assert.equal(entry().playtime_min, target);
      assert.equal(entry().baseline_min, target);
      assert.equal(JSON.parse(entry().hist).library_adjustment ?? 0, target - 600);
      clock.advance(3 * HOUR);
      x.play(id, { end: clock.now() - HOUR, minutes: 30 });
      await sync();
      assert.equal(entry().playtime_min, target + 30);
      assert.equal(h.sumKind(entry().id, 'play'), 30);
      clock.advance(DAY);
      await sync();
      assert.equal(entry().playtime_min, target + 30);
    });
  }

  test(runtime + ' Undo before the first Xbox report restores the Xbox total and preserves later play', async t => {
    const { h, x, id, entry, sync, set } = await fixture(t, runtime, 'absent');
    const first = await set(480);
    const second = await set(720);
    clock.advance(8 * DAY);
    x.title(id, { minutes: 600 });
    await sync();
    clock.advance(3 * HOUR);
    x.play(id, { end: clock.now() - HOUR, minutes: 30 });
    await sync();
    const undo = async change => {
      const r = await h.post('/changes/' + change.id + '/undo');
      assert.equal(r.status, 200);
      return r.body.change;
    };
    assert.equal((await h.post('/changes/' + first.id + '/undo')).status, 409);
    await undo(second);
    assert.equal(entry().playtime_min, 510);
    const undone = await undo(first);
    assert.equal(entry().playtime_min, 630);
    assert.equal(h.sumKind(entry().id, 'play'), 30);
    await undo(undone);
    assert.equal(entry().playtime_min, 510);
    clock.advance(3 * HOUR);
    x.play(id, { end: clock.now() - HOUR, minutes: 30 });
    await sync();
    assert.equal(entry().playtime_min, 540);
  });
}

for (const runtime of ['server', 'ios']) {
  for (const [target, after] of [[720, 1], [480, 0], [0, 3]]) {
    test(runtime + ' adjusts to ' + target + ' minutes after ' + after + ' low readings without counting the correction as play', async t => {
      const { h, x, id, entry, sync, set } = await fixture(t, runtime);
      const report = async minutes => {
        clock.advance(18 * HOUR);
        x.title(id, { minutes, lastPlayed: clock.now() - 2 * HOUR });
        await sync();
      };
      let change;
      for (let i = 0; i <= 3; i++) {
        if (i === after) change = await set(target);
        if (i < 3) await report(10);
      }
      assert.equal(entry().playtime_min, target);
      assert.equal(h.sumKind(entry().id, 'play'), 0);
      await report(40);
      assert.equal(entry().playtime_min, target + 30);
      assert.equal(h.db.prepare('SELECT playtime_min FROM snapshots WHERE entry_id=? ORDER BY id DESC LIMIT 1').get(entry().id).playtime_min, 40);
      const undo = await h.post('/changes/' + change.id + '/undo');
      assert.equal(undo.status, 200);
      assert.equal(entry().playtime_min, 630);
      await report(630);
      assert.equal(entry().playtime_min, 630);
      assert.equal((await h.post('/changes/' + undo.body.change.id + '/undo')).status, 200);
      await report(645);
      assert.equal(entry().playtime_min, target + 45);
      assert.equal(h.sumKind(entry().id, 'play'), 45);
    });
  }

  for (const batch of [false, true]) {
    test(runtime + ' rechecks explicit Xbox zeroes over saved hours within the weekly cap, batch=' + batch, async t => {
      const h = await setup({ runtime });
      t.after(() => h.close());
      const x = new FakeXbl({ batch });
      const ids = Array.from({ length: 20 }, (_, i) => String(18200 + i));
      for (const id of ids) x.title(id, { name: 'Example ' + id, minutes: 600, lastPlayed: T0 - 5 * DAY });
      const a = await h.link(x);
      const sync = async () => {
        assert.equal((await h.sync(a.id)).status, 200);
        await h.get('/health');
        assert.deepEqual(unbalanced(h.db), []);
        assert.deepEqual(badRollups(h.db), []);
        return h.entries(a.id).filter(e => e.playtime_min === 630).length;
      };
      await sync();
      clock.advance(DAY);
      for (const id of ids) x.title(id, { lastPlayed: clock.now() - 2 * HOUR, minutes: 0 });
      assert.equal(await sync(), 0);
      assert.ok(h.entries(a.id).every(e => e.playtime_min === 600));
      for (const id of ids) x.title(id, { minutes: 630 });
      clock.advance(DAY);
      assert.equal(await sync(), 0);
      clock.advance(7 * DAY);
      assert.equal(await sync(), 15);
      clock.advance(2 * HOUR);
      assert.equal(await sync(), 20);
      clock.advance(DAY);
      assert.equal(await sync(), 20);
      assert.deepEqual(unexpectedHosts(), []);
    });
  }
}

test('a delayed Xbox credit still belongs to the session seen before the next launch after a correction', async t => {
  const { h, x, id, entry, sync, set } = await fixture(t, 'server');
  await set(720);
  const end = T0 + 6 * HOUR;
  const games = [device('Scarlett', { id, name: 'Corrected title', placement: 'Full' })];
  await h.presenceSpan(x, entry().account_id, games, end - 90 * MIN, end);
  clock.set(end + 15 * MIN);
  x.title(id, { lastPlayed: end });
  await sync();
  clock.set(end + 2 * DAY);
  x.title(id, { lastPlayed: clock.now() - 10 * MIN });
  await sync();
  clock.advance(2 * HOUR);
  x.title(id, { minutes: 690 });
  await sync();
  assert.equal(entry().playtime_min, 810);
  const play = h.sessions(entry().id);
  assert.equal(play.length, 1);
  assert.equal(play[0].confidence, 'exact');
  assert.ok(Math.abs(play[0].ended_at - end) <= 5 * MIN);
});

for (const runtime of ['server', 'ios']) {
  for (const dated of [false, true]) {
    test(runtime + ' keeps an old Xbox total through zeroes and a partial recovery, launch date=' + dated, async t => {
      const { x, id, entry, sync } = await fixture(t, runtime);
      for (const value of [0, 0, 0, 480, 630]) {
        clock.advance(8 * DAY);
        x.title(id, { lastPlayed: dated ? T0 + DAY : null, minutes: value });
        await sync();
        assert.equal(entry().playtime_min, Math.max(600, value));
      }
    });
  }

  test(runtime + ' counts a genuine launch after a reset to zero exactly once', async t => {
    const { x, id, entry, sync } = await fixture(t, runtime);
    for (let i = 0; i < 3; i++) {
      clock.advance(8 * DAY);
      x.title(id, { lastPlayed: T0 + DAY, minutes: 0 });
      await sync();
    }
    clock.advance(DAY);
    x.play(id, { end: clock.now() - 2 * HOUR, minutes: 30 });
    await sync();
    assert.equal(entry().playtime_min, 630);
    clock.advance(DAY);
    x.title(id, { lastPlayed: clock.now() - 2 * HOUR, minutes: 630 });
    await sync();
    assert.equal(entry().playtime_min, 630);
  });
}
