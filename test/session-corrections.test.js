import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as engine from '../src/embedded.js';
import { openDb } from '../src/db.js';

function library(t) {
  const dir = mkdtempSync(join(tmpdir(), 'vestigo-memories-'));
  const dbFile = join(dir, 'memory.db');
  engine.start({dbFile, scheduler: false, platforms: []});
  const db = openDb(dbFile);
  t.after(() => { db.close(); engine.stop(); rmSync(dir, {recursive: true, force: true}); });
  return db;
}

async function call(path, body, status = 200, method = body ? 'POST' : 'GET') {
  const response = await engine.handle({
    method, url: '/api/v1' + path,
    headers: { host: 'local', 'content-type': 'application/json' },
    body: body ? Buffer.from(JSON.stringify(body)).toString('base64') : null
  });
  const result = JSON.parse(Buffer.from(response.body).toString() || 'null');
  assert.equal(response.status, status, JSON.stringify(result).slice(0, 210));
  return result;
}

const m = 60000;
const start = new Date(2025, 4, 12, 9).getTime();
const launch = new Date(2001, 11, 3).getTime();
const patch = (id, body, status = 200, preview = false) =>
  call('/sessions/' + id + (preview ? '?dry_run=true' : ''), body, status, 'PATCH');

// Match the stored shape of an estimated session. Dates are local, as in the editor.
async function seed(t, { source = 'sync', confidence = 'pinned', gap = false } = {}) {
  const db = library(t);
  const g = await call('/games', { title: 'Super Smash Bros. Melee', played_on: 'GameCube' });
  const play = await call('/sessions', { game_id: g.id, minutes: 180, started_at: start });
  db.prepare('UPDATE sessions SET source=?,confidence=?,basis=?,window_start=?,window_end=? WHERE id=?')
    .run(source, confidence, gap ? 'gap' : null, start - 5 * 1440 * m, start + 240 * m, play.id);
  if (confidence === 'window') db.prepare('UPDATE sessions SET started_at=NULL, ended_at=NULL WHERE id=?').run(play.id);
  return { db, id: play.id, game: g.id };
}

for (const source of ['sync', 'import', 'api', 'manual']) {
  for (const [label, body] of [
    ['before the copy came out', { started_at: launch - m, ended_at: launch + 179 * m }],
    ['three hours in one minute', { started_at: start, ended_at: start + m }],
    ['only half a clock', { started_at: null, ended_at: start + 180 * m }],
  ]) {
    test(source + ' clock • ' + label, async t => {
      const { db, id } = await seed(t, { source });
      const before = db.prepare('SELECT * FROM sessions WHERE id=?').get(id);
      for (const preview of [true, false]) await patch(id, body, 400, preview);
      assert.deepEqual(db.prepare('SELECT * FROM sessions WHERE id=?').get(id), before);
    });
  }
}

for (const confidence of ['window', 'pinned', null]) {
  test('A correction survives the next day review • ' + String(confidence), async t => {
    const { db, id, game } = await seed(t, { confidence, gap: true });
    const question = async () => (await call('/which-days?all=1')).items;
    const before = await question();
    assert.equal(before.length, 1);
    const body = { started_at: launch, ended_at: launch + 180 * m, note: 'With Dad' };
    await patch(id, body, 200, true);
    assert.deepEqual(await question(), before);
    const saved = await patch(id, body);
    assert.equal(saved.confidence, 'exact');
    assert.deepEqual(await question(), []);
    await call('/which-days', { key: before[0].key, answer: 'keep' }, 404);
    const minutes = () => db.prepare('SELECT sum(minutes) AS n FROM play_days WHERE game_id=? AND day=?').get(game, '2001-12-03').n;
    assert.equal(minutes(), 180);
    const undo = await call('/changes/' + saved.change.id + '/undo', {});
    assert.deepEqual(await question(), before);
    await call('/changes/' + undo.change.id + '/undo', {});
    assert.deepEqual(await question(), []);
    assert.equal(minutes(), 180);
    assert.equal((await call('/sessions/' + id)).note, body.note);
    assert.equal((await call('/games/' + game)).minutes, 180);
  });
}

test('A personal note cannot be overwritten by a stale day review', async t => {
  const { id } = await seed(t, { gap: true });
  const [item] = (await call('/which-days?all=1')).items;
  const r = await patch(id, { note: 'First time we finished it' });
  assert.equal(r.confidence, 'pinned');
  await call('/which-days', { key: item.key, days: { '2025-05-11': 180 } }, 404);
  assert.equal((await call('/sessions/' + id)).note, r.note);
});

test('An older correction without a sync ID cannot dismiss a newer question', async t => {
  const { id, game, db } = await seed(t, { gap: true });
  const sync = db.prepare('INSERT INTO syncs(started_at) VALUES(?)').run(start).lastInsertRowid;
  const other = await call('/sessions', { game_id: game, minutes: 40, started_at: start + 360 * m });
  db.prepare("UPDATE sessions SET source='sync',sync_id=?,basis='gap',confidence='pinned' WHERE id=?").run(sync, other.id);
  const questions = async () => (await call('/which-days?all=1')).items;
  const initial = await questions();
  assert.equal(initial.length, 2);
  const old = initial.find(x => x.sync_id == null);
  await call('/which-days', { key: old.key, answer: 'keep' });
  assert.deepEqual(await questions(), initial.filter(x => x.sync_id === sync));
  assert.equal((await call('/sessions/' + id)).minutes, 180);
});

test('Previously corrected times stay out of unanswered day suggestions', async t => {
  await seed(t, { confidence: 'exact', gap: true });
  assert.deepEqual((await call('/which-days?all=1')).items, []);
});

test('Suggest only dates on or after the release of this copy', async t => {
  const { id, db } = await seed(t, { gap: true });
  db.prepare('UPDATE sessions SET window_start=?, window_end=?, started_at=?, ended_at=? WHERE id=?')
    .run(launch - 1440 * m, launch + 360 * m, launch, launch + 180 * m, id);
  const [item] = (await call('/which-days?all=1')).items;
  assert.deepEqual(item.days.map(x => x.day), ['2001-12-03']);
  await call('/which-days', { key: item.key, days: { '2001-12-02': 180 } }, 400);
  await call('/which-days', { key: item.key, days: { '2001-12-03': 180 } });
  assert.equal(db.prepare('SELECT min(day) d FROM play_days').get().d, '2001-12-03');
});

for (const method of ['PATCH', 'DELETE']) for (const other of ['changed', 'reused']) {
  test(method + ' refuses a stale editor after a session ID was ' + other, async t => {
    const { id } = await seed(t, { source: 'manual' });
    const route = '/sessions/' + id;
    const first = await call(route);
    const previous = route + '?if_version=' + (first.version || 'old');
    if (other === 'reused') {
      await call(route, null, 200, 'DELETE');
      const replacement = await call('/games', { title: 'The second game' });
      const added = await call('/sessions', { game_id: replacement.id, minutes: 30, note: 'New play' });
      assert.equal(added.id, id, 'SQLite reused the previous session number');
    } else {
      await patch(id, { note: 'My other device' });
    }
    const updated = await call(route);
    const body = method === 'PATCH' ? { note: 'Stale change' } : null;
    for (const suffix of ['&dry_run=true', '']) await call(previous + suffix, body, 409, method);
    assert.deepEqual(await call(route), updated);
    assert.match(updated.version, /^[a-f0-9]{64}$/);
    assert.notEqual(updated.version, first.version);
    const fresh = route + '?if_version=' + updated.version;
    await call(fresh + '&dry_run=true', body, 200, method);
    await call(fresh, body, 200, method);
    if (method === 'DELETE') await call(route, null, 404, 'GET');
    else assert.equal((await call(route)).note, body.note);
  });
}

for (const action of ['baseline', 'play', 'delete']) {
  test('Bulk ' + action + ' leaves the whole selection alone after a change on another device', async t => {
    const { id, game, db } = await seed(t, { source: 'manual' });
    const add = await call('/sessions', { game_id: game, minutes: 45, note: 'Other' });
    const selection = async () => {
      const { items } = await call('/sessions?kind=all&versions=1');
      return { ids: [id, add.id], action, versions: Object.fromEntries(items.map(x => [x.id, x.version || 'old'])) };
    };
    if (action === 'play') await call('/sessions/bulk', { ids: [id, add.id], action: 'baseline' });
    const stale = await selection();
    await patch(add.id, { note: 'Another device' });
    const rows = () => db.prepare('SELECT * FROM sessions ORDER BY id').all();
    const before = rows();
    for (const suffix of ['?dry_run=true', '']) await call('/sessions/bulk' + suffix, stale, 409);
    assert.deepEqual(rows(), before);
    const fresh = await selection();
    await call('/sessions/bulk', { ...fresh, versions: {} }, 409);
    const result = await call('/sessions/bulk', fresh);
    assert.equal(result.count, 2);
    assert.deepEqual(rows().map(x => x.kind), action === 'delete' ? [] : [action, action]);
  });
}

for (const note of ['Kitchen couch', 'New game plus • 夕暮れ', 'Earlier sitting with Dad']) {
  test('Review protects a note saved before upgrading • ' + note, async t => {
    const { db, id } = await seed(t, { gap: true });
    const [q] = (await call('/which-days?all=1')).items;
    db.prepare('UPDATE sessions SET note=? WHERE id=?').run(note, id);
    await call('/which-days', { key: q.key, days: { '2025-05-11': 180 } }, 404);
    assert.equal((await call('/sessions/' + id)).note, note);
    assert.deepEqual((await call('/which-days?all=1')).items, []);
  });
}
