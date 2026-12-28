// A game with no status that you say you finished or dropped (Your progress) takes that status with the date.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };

async function start(t) {
  const inst = createApp({ dbFile: ':memory:', log: quiet, scheduler: false, password: '' });
  t.after(() => { inst.server.closeAllConnections?.(); inst.close(); });
  await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${inst.server.address().port}/api/v1`;
  const call = async (p, method = 'GET', body) => {
    const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    const data = await r.json();
    assert.ok(r.ok, JSON.stringify(data));
    return data;
  };
  const db = inst.app.db;
  const game = (status = 'unset') => {
    const id = Number(db.prepare('INSERT INTO games(title, norm_title, status, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run('Lantern Keep', 'lantern keep', status).lastInsertRowid);
    db.prepare("INSERT INTO entries(game_id, ext_id, platform, title, playtime_min, baseline_min, first_seen_at) VALUES (?, ?, 'manual', 'Lantern Keep', 600, 600, 1)").run(id, `m:${id}`);
    return id;
  };
  return { call, db, game, status: (id) => db.prepare('SELECT status FROM games WHERE id = ?').get(id).status };
}

test('the date you beat, completed or dropped a game gives it that status when it has none', async (t) => {
  const h = await start(t);
  for (const [body, status, words] of [
    [{ beaten_on: '2017-03-10' }, 'beaten', 'Beaten'],
    [{ completed_on: '2017' }, 'completed', 'Completed (100%)'],
    [{ dropped_on: '2017-03' }, 'dropped', 'Dropped'],
    [{ started_on: '2016', beaten_on: '2017', completed_on: '2018' }, 'completed', 'Completed (100%)'],
  ]) {
    const id = h.game();
    const dry = await h.call(`/games/${id}/dates?dry_run=true`, 'PATCH', body);
    assert.equal(dry.status, status);
    assert.equal(h.status(id), 'unset', 'a preview changes nothing');
    const done = await h.call(`/games/${id}/dates`, 'PATCH', body);
    assert.equal(done.status, status);
    assert.equal(h.status(id), status);
    const change = (await h.call('/changes')).items[0];
    assert.ok(change.label.endsWith(`status ${words}`), change.label);
    await h.call(`/changes/${change.id}/undo`, 'POST', {});
    assert.equal(h.status(id), 'unset', 'Undo takes the status back with the date');
    assert.equal(h.db.prepare('SELECT COALESCE(beaten_on, completed_on, dropped_on) d FROM games WHERE id = ?').get(id).d, null);
  }
});

test('a status you gave stays, and a start or a cleared date says nothing of one', async (t) => {
  const h = await start(t);
  const replay = h.game('playing');
  assert.equal((await h.call(`/games/${replay}/dates`, 'PATCH', { beaten_on: '2017' })).status, undefined);
  assert.equal(h.status(replay), 'playing');
  const begun = h.game();
  await h.call(`/games/${begun}/dates`, 'PATCH', { started_on: '2017' });
  assert.equal(h.status(begun), 'unset');
  const cleared = h.game();
  h.db.prepare("UPDATE games SET beaten_on = '2015', completed_on = '2016' WHERE id = ?").run(cleared);
  await h.call(`/games/${cleared}/dates`, 'PATCH', { completed_on: null });
  assert.equal(h.status(cleared), 'unset');
});

test('What should I play? leaves out a game with a finish or drop date and no status', async (t) => {
  const h = await start(t);
  const [done, open] = [h.game(), h.game()];
  h.db.prepare("UPDATE games SET beaten_on = '2017-03-10', rating = 10 WHERE id = ?").run(done);
  const picks = (await h.call('/suggest?count=5')).picks.map((p) => p.game_id);
  assert.deepEqual(picks, [open]);
});
