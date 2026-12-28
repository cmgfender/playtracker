// A day of estimated history you delete from a copy no account reads takes its hours with it, and its
// date stays empty when the rest is dated again. It used to come back a minute or so smaller, made of
// the hours of the days beside it.
process.env.TZ = process.env.TZ || 'America/New_York';
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, totalsMismatch, rollupMismatch, DAY } from './suite/helpers/sessions-stats-harness.js';

const q = (h, sql, ...a) => h.db.prepare(sql).all(...a);
const adds = (h) => { assert.deepEqual(totalsMismatch(h.db), [], 'every copy adds up'); assert.deepEqual(rollupMismatch(h.db), { bad: [], orphans: 0, stale: 0, pending: 0 }); };
const rows = (h, entry) => q(h, "SELECT id, kind, minutes, window_start a, window_end z FROM sessions WHERE source = 'inferred' AND entry_id = ? ORDER BY window_start", entry);
const plain = (list) => list.map(({ kind, minutes, a, z }) => ({ kind, minutes, a, z }));
const entryOf = (h, id) => q(h, 'SELECT * FROM entries WHERE id = ?', id)[0];
const touching = (h, entry, days) => rows(h, entry).filter((r) => r.a != null && days.some((d) => r.a <= d.z && r.z >= d.a));
const lastChange = (h) => q(h, 'SELECT MAX(id) m FROM changes')[0].m;

describe('a deleted day of estimated history stays deleted', () => {
  let h;
  beforeEach(async () => { guardNetwork(); clock.install(local(2026, 3, 4, 12)); h = await startApp(); });
  afterEach(async () => { await h.close(); clock.uninstall(); restoreNetwork(); });

  /** A game added by hand with its hours and dates; its copy's id. */
  const add = async (title = 'Outer Wilds', minutes = 2400, last = local(2024, 7, 20)) => {
    const g = (await h.post('/games', { title, merge: false })).id;
    await h.post(`/games/${g}/playthroughs`, { platform: 'PC', first_played_at: local(2024, 5, 3), last_played_at: last, minutes, separate: true });
    return q(h, "SELECT id FROM entries WHERE game_id = ? AND ext_id LIKE 'playthrough:%'", g)[0].id;
  };
  const again = () => h.post('/history/reinfer', {});

  test('however often it is dated again, with several days gone, and the others keep the rest', async () => {
    const id = await add();
    const gone = [];
    for (const at of [0, 2, 3]) {
      const day = rows(h, id)[at];
      await h.del(`/sessions/${day.id}`);
      gone.push(day);
      for (let i = 0; i < 2; i++) {
        await again();
        assert.deepEqual(touching(h, id, gone), [], 'nothing on the deleted days');
        const left = 2400 - gone.reduce((a, d) => a + d.minutes, 0);
        assert.equal(entryOf(h, id).playtime_min, left);
        assert.equal(rows(h, id).filter((r) => r.kind === 'estimate').reduce((a, r) => a + r.minutes, 0), left, 'the rest is all still on days');
        adds(h);
      }
    }
  });

  test('the other days stand as they stood, also where the play is a little every week', async () => {
    for (const [title, minutes, last] of [['Tetris', 900, local(2025, 5, 1)], ['Hades', 2400, local(2024, 7, 20)]]) {
      const id = await add(title, minutes, last);
      await again();
      const before = rows(h, id);
      assert.ok(before.length > 8);
      const gone = [before[3], before[4], before.at(-1)];
      for (const r of gone) await h.del(`/sessions/${r.id}`);
      await again();
      assert.deepEqual(plain(rows(h, id)), plain(before.filter((r) => !gone.includes(r))), title);
      // more hours since: the rows grow or multiply, and still none is on those days
      await h.patch(`/entries/${id}`, { playtime_min: entryOf(h, id).playtime_min + 700 });
      assert.deepEqual(touching(h, id, gone), [], title);
      adds(h);
    }
  });

  test('Undo gives the day back, and Undo of that takes it away for good again', async () => {
    const id = await add();
    await again();
    const before = plain(rows(h, id));
    const [, day] = rows(h, id);
    await h.del(`/sessions/${day.id}`);
    await again();
    const after = plain(rows(h, id));
    await h.post(`/changes/${lastChange(h)}/undo`, {});
    await again();
    assert.deepEqual(plain(rows(h, id)), before);
    assert.equal(JSON.parse(entryOf(h, id).hist).removed_rows, undefined);
    await h.post(`/changes/${lastChange(h)}/undo`, {});
    await again();
    assert.deepEqual(plain(rows(h, id)), after);
    assert.deepEqual(touching(h, id, [day]), []);
    adds(h);
  });

  test('an estimate you confirmed keeps its other days to the minute', async () => {
    for (const saved of [true, false]) {
      const id = await add(saved ? 'Hades' : 'Celeste');
      await h.patch(`/entries/${id}/history`, { confirm: true });
      if (saved) await again();
      const before = plain(rows(h, id));
      const day = rows(h, id)[1];
      await h.del(`/sessions/${day.id}`);
      await again();
      assert.deepEqual(plain(rows(h, id)), before.filter((r) => r.a !== day.a), `confirmed rows saved before: ${saved}`);
      await h.post(`/changes/${lastChange(h)}/undo`, {});
      await again();
      assert.deepEqual(plain(rows(h, id)), before);
      adds(h);
    }
  });

  test('a stretch you set and deleted leaves the hours of the other one alone', async () => {
    const id = await add();
    await h.patch(`/entries/${id}/history`, { stretches: [{ first_played_at: '2022-04-01', last_played_at: '2022-05-31', minutes: 2000 }, { first_played_at: '2023-11-01', last_played_at: '2023-11-30' }] });
    const [first, second] = rows(h, id);
    await h.del(`/sessions/${first.id}`);
    await again();
    assert.deepEqual(plain(rows(h, id)), plain([second]));
    const said = (await h.get(`/entries/${id}/history/context`)).manual;
    assert.deepEqual([said.start, said.end, said.stretches.length], [second.a, second.z, 1]);
    // hours corrected since go to the stretch that is left, and an Undo of both gives the first its own
    const cut = lastChange(h);
    await h.patch(`/entries/${id}`, { playtime_min: 500 });
    assert.deepEqual(rows(h, id).map((r) => [r.a, r.minutes]), [[second.a, 500]]);
    await h.post(`/changes/${lastChange(h)}/undo`, {});
    await h.post(`/changes/${cut}/undo`, {});
    await again();
    assert.deepEqual(plain(rows(h, id)), plain([first, second]));
    adds(h);
  });

  test('new dates start afresh, and hours given to a play with every day deleted go on its days', async () => {
    const id = await add();
    const day = rows(h, id)[0];
    await h.del(`/sessions/${day.id}`);
    await h.patch(`/entries/${id}/history`, { first_played_at: day.a, last_played_at: day.a + 3 * DAY });
    assert.equal(JSON.parse(entryOf(h, id).hist).removed_rows, undefined);
    assert.ok(touching(h, id, [day]).length, 'you said it was played then');
    for (const r of rows(h, id)) await h.del(`/sessions/${r.id}`);
    assert.equal(entryOf(h, id).playtime_min, 0);
    await h.patch(`/entries/${id}`, { playtime_min: 90 });
    assert.ok(rows(h, id).length && rows(h, id).every((r) => r.kind === 'estimate'), 'dated, not left without a day');
    adds(h);
  });

  test('an export brings the deleted days along', async () => {
    await h.post('/import', [{ title: 'Portal 2', platform: 'steam', playtime_minutes: 1800, first_played: '2021-02-01', last_played: '2022-08-01' }]);
    const { id } = q(h, 'SELECT id FROM entries')[0];
    const day = rows(h, id)[1];
    await h.del(`/sessions/${day.id}`);
    await again();
    for (const format of ['json', 'csv']) {
      const file = format === 'csv' ? await (await fetch(`${h.base}/api/v1/export?format=csv`)).text() : await h.get('/export');
      const fresh = await startApp();
      try {
        await fresh.post('/import', file);
        const e = q(fresh, 'SELECT id, playtime_min FROM entries')[0];
        assert.equal(e.playtime_min, 1800 - day.minutes, format);
        await fresh.post('/history/reinfer', {});
        assert.deepEqual(touching(fresh, e.id, [day]), [], format);
        assert.deepEqual(plain(rows(fresh, e.id)), plain(rows(h, id)), format);
        adds(fresh);
      } finally { await fresh.close(); }
    }
  });
});
