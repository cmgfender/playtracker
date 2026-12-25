import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, invariantViolations } from './helpers/ui-e2e-harness.js';

async function fixture(t, runtime) {
  const h = await startApp({ runtime });
  t.after(() => h.close());
  async function play(title) {
    const game = await h.ok('/games', { method: 'POST', body: { title, played_on: 'N64' } });
    return h.ok('/sessions', { method: 'POST', body: {
      game_id: game.id, minutes: 30, ended_at: '2024-05-10T12:00:00Z', note: 'Keep ' + title
    } });
  }
  const other = await play('Wave Race 64');
  const saved = await play('GoldenEye 007');
  const path = '/sessions/' + saved.id;
  const list = async () => (await h.ok('/sessions?versions=1&include_excluded=true&kind=all')).items;
  const selection = async () => Object.fromEntries((await list()).map(s => [s.id, s.version]));
  const versions = await selection();
  assert.equal(versions[saved.id], saved.version);
  return { h, path, saved, other, versions, list, selection };
}

for (const runtime of ['server', 'ios']) {
  for (const [why, change] of [
    ['a console correction', { played_on: 'Xbox' }],
    ['excluding the copy', { excluded: true }],
  ]) {
    for (const action of ['PATCH', 'DELETE', 'delete', 'baseline', 'play']) {
      test(runtime + ' • ' + action + ' cannot follow ' + why + ' from another device', async t => {
        const { h, path, saved, other, selection } = await fixture(t, runtime);
        if (action === 'play') await h.ok('/sessions/bulk', {
          method: 'POST', body: { ids: [other.id, saved.id], action: 'baseline' }
        });
        const versions = await selection();
        const copy = '/entries/' + saved.entry_id;
        await h.ok(copy, { method: 'PATCH', body: change });
        const snapshot = () => ({
          plays: h.db.prepare('SELECT * FROM sessions ORDER BY id').all(),
          entries: h.db.prepare('SELECT * FROM entries ORDER BY id').all(),
          journal: h.db.prepare('SELECT COUNT(*) n FROM changes').get().n,
        });
        const after = snapshot();
        const single = action === 'PATCH' || action === 'DELETE';
        const send = (v, preview) => {
          if (single) return h.api(path + '?if_version=' + v[saved.id] + (preview ? '&dry_run=true' : ''), {
            method: action, body: action === 'PATCH' ? { note: 'A correction' } : undefined,
          });
          // The first row is still valid. The second must stop the entire batch.
          return h.api('/sessions/bulk' + (preview ? '?dry_run=true' : ''), {
            method: 'POST', body: { ids: [other.id, saved.id], action, versions: v },
          });
        };
        for (const preview of [true, false]) {
          assert.equal((await send(versions, preview)).status, 409);
          assert.deepEqual(snapshot(), after);
        }
        const fresh = await selection();
        assert.equal(fresh[other.id], versions[other.id]);
        assert.notEqual(fresh[saved.id], versions[saved.id]);
        assert.equal(fresh[saved.id], (await h.ok(path)).version);
        assert.equal((await send(fresh, true)).status, 200);
        assert.deepEqual(snapshot(), after);
        assert.equal((await send(fresh, false)).status, 200);
        assert.deepEqual(invariantViolations(h.db), []);
      });
    }
  }

  test(runtime + ' • refreshing artwork or unrelated metadata keeps an editor valid', async t => {
    const { h, path, saved, versions, list, selection } = await fixture(t, runtime);
    h.db.prepare("UPDATE games SET cover_url = 'cover.png', updated_at = updated_at + 1 WHERE id = ?").run(saved.game_id);
    h.db.prepare("UPDATE entries SET meta = json_set(meta, '$.extra', 'private'), last_synced_at = 17 WHERE id = ?").run(saved.entry_id);
    assert.deepEqual(await selection(), versions);
    const detail = await h.ok(path);
    const row = (await list()).find(x => x.id === saved.id);
    for (const record of [detail, row]) {
      for (const field of ['ext_id', 'played_on', 'excluded', 'meta', 'first_seen_at', 'game_created_at', 'account_created_at']) {
        assert.equal(Object.hasOwn(record, field), false);
      }
    }
    await h.ok(path + '?if_version=' + saved.version, { method: 'PATCH', body: { note: 'Kept' } });
    assert.equal((await h.ok(path)).note, 'Kept');
  });

  test(runtime + ' • a replacement copy or recording device invalidates both reads', async t => {
    const { h, path, saved, selection } = await fixture(t, runtime);
    let version = saved.version;
    // Restore-shaped rows can have the same numeric ids and look identical on the timeline.
    for (const [sql, id] of [
      ["UPDATE sessions SET device = 'Living room' WHERE id = ?", saved.id],
      ["UPDATE entries SET platform = 'psn' WHERE id = ?", saved.entry_id],
      ["UPDATE entries SET ext_id = 'other-copy' WHERE id = ?", saved.entry_id],
      ['UPDATE entries SET first_seen_at = first_seen_at + 1 WHERE id = ?', saved.entry_id],
      ['UPDATE games SET created_at = created_at + 1 WHERE id = ?', saved.game_id],
    ]) {
      h.db.prepare(sql).run(id);
      const r = await h.api(path + '?if_version=' + version, { method: 'DELETE' });
      assert.equal(r.status, 409, sql);
      version = (await h.ok(path)).version;
      assert.equal((await selection())[saved.id], version);
    }
  });
}
