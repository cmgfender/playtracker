// How far along locked achievements are ("37 of 50"): read from Xbox's own reply, kept with the copy,
// gone once unlocked, and part of an undo and of a restore.
import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { tx } from '../src/db.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { parseXboxAchievements } from '../src/providers/xbox.js';
import { storeAchievements } from '../src/services/achievements.js';

const LOCKED = '0001-01-01T00:00:00.0000000Z';
const row = (id, requirements, progressState = 'InProgress', timeUnlocked = LOCKED) => ({ id, name: `Goal ${id}`, description: `Do ${id}`, progressState, progression: { requirements, timeUnlocked }, isSecret: false, rewards: [{ value: '10', type: 'Gamerscore' }] });
const need = (current, target, id = 'a') => ({ id, current, target, operationType: 'Sum', valueType: 'Integer', ruleParticipationType: 'Individual' });
const read = (...rows) => parseXboxAchievements({ content: { achievements: rows, pagingInfo: { continuationToken: null, totalRecords: rows.length } }, code: 200 }, '1');
const progress = (requirements, ...more) => read(row('1', requirements, ...more))[0].progress;

test('read from the reply: only a locked one that is under way', () => {
  assert.deepEqual(progress([need('37', '50')]), { current: 37, target: 50 });
  assert.deepEqual(progress([need('37.9', '50')]), { current: 38, target: 50 });
  assert.deepEqual(progress([need('5', '5', 'a'), need('2', '9', 'b'), need('0', '1', 'c')]), { current: 1, target: 3 }, 'several conditions: how many are met');
  for (const none of [undefined, null, 'x', {}, [], [null], [need('0', '50')], [need('0', '1')], [need('50', '50')], [need('60', '50')], [need('-3', '50')], [need('3', '0')], [need(null, null)], [need('NaN', '50')], [need('3', 'Infinity')], [need({}, [])], [need('1', '1e40')],
    [need('1', '5', 'a'), need('0', '5', 'b')]]) assert.equal(progress(none), null, JSON.stringify(none));
  assert.equal(progress([need('50', '50')], 'Achieved', '2026-01-02T03:04:05Z'), null);
  assert.equal(parseXboxAchievements({ achievements: [{ id: 1, name: 'Old', unlocked: false, gamerscore: 5 }] }, '1')[0].progress, null, 'Xbox 360 says none');
});

describe('kept with the copy', () => {
  let app; let db; let base; let dir; let gameId; let entryId;
  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-progress-'));
    app = createApp({ dbFile: path.join(dir, 'library.db'), password: '', log: { info() {}, warn() {}, error() {}, debug() {} }, scheduler: false }); db = app.app.db;
    await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
    db.exec("INSERT INTO accounts(platform, name, config, state, enabled, created_at) VALUES ('xbox', 'Me', '{}', '{}', 1, 0)");
    tx(db, () => applyItems(db, parseAccount(db.prepare('SELECT * FROM accounts').get()), [{ extId: '1', title: 'Halo Infinite', playtimeMin: 600, lastPlayedAt: Date.now() - 86_400_000 }], { settings: app.app.settings.all(), now: Date.now(), initial: true }));
    ({ id: entryId, game_id: gameId } = db.prepare('SELECT id, game_id FROM entries').get());
  });
  afterEach(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const call = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); const data = await r.json(); assert.equal(r.status, 200, `${url} ${JSON.stringify(data).slice(0, 200)}`); return data; };
  const backup = async () => { await call('POST', '/backups', {}); return (await call('GET', '/backups')).files[0].name; };
  const storePage = (...rows) => tx(db, () => storeAchievements(db, entryId, read(...rows)));
  const store = (...rows) => tx(db, () => storeAchievements(db, entryId, read(...rows), { complete: true }));
  const shown = async () => Object.fromEntries((await call('GET', `/games/${gameId}/achievements`)).items.map((x) => [x.id, x.progress && `${x.progress.current}/${x.progress.target}`]));

  test('follows the platform, up and down, writes nothing when nothing changed, and goes with the unlock', async () => {
    store(row('1', [need('37', '50')]), row('2', [need('0', '10')], 'NotStarted'), row('3', [need('4', '9')]));
    assert.deepEqual(await shown(), { 1: '37/50', 2: null, 3: '4/9' });
    const writes = () => db.prepare('SELECT total_changes() n').get().n;
    const before = writes();
    store(row('1', [need('37', '50')]), row('2', [need('0', '10')], 'NotStarted'), row('3', [need('4', '9')]));
    assert.equal(writes(), before);
    // one page of a list says nothing of the achievements on the others
    storePage(row('1', [need('41', '50')]));
    assert.deepEqual(await shown(), { 1: '41/50', 2: null, 3: '4/9' });
    storePage(row('1', [need('50', '50')], 'Achieved', '2026-01-02T03:04:05Z'), row('3', [need('0', '9')]));
    assert.deepEqual(await shown(), { 1: null, 2: null, 3: null });
    // a later glitch that calls it locked takes neither the unlock back nor brings a count
    storePage(row('1', [need('3', '50')]));
    assert.deepEqual(await shown(), { 1: null, 2: null, 3: null });
    assert.equal(db.prepare('SELECT COUNT(*) n FROM achievement_progress').get().n, 0);
  });

  test('comes back with an undone delete, and with a restored backup', async () => {
    store(row('1', [need('37', '50')]), row('3', [need('4', '9')]));
    const name = await backup();
    const { delete_version } = await call('GET', `/games/${gameId}`);
    const gone = await call('DELETE', `/games/${gameId}?expected_version=${encodeURIComponent(delete_version ?? '')}&force=true`, { delete_version });
    assert.equal(db.prepare('SELECT COUNT(*) n FROM achievement_progress').get().n, 0);
    await call('POST', `/changes/${gone.change.id}/undo`, {});
    assert.deepEqual(await shown(), { 1: '37/50', 3: '4/9' });
    store(row('1', [need('44', '50')]));
    const preview = await call('POST', `/backups/${name}/restore?dry_run=true`, {});
    await call('POST', `/backups/${name}/restore`, { token: preview.token });
    assert.deepEqual(await shown(), { 1: '37/50', 3: '4/9' });
  });

  test('a backup from before it was kept restores as before', async () => {
    store(row('1', [need('37', '50')]));
    db.exec('ALTER TABLE achievement_progress RENAME TO kept_aside');
    const name = await backup();
    db.exec('ALTER TABLE kept_aside RENAME TO achievement_progress');
    const preview = await call('POST', `/backups/${name}/restore?dry_run=true`, {});
    await call('POST', `/backups/${name}/restore`, { token: preview.token });
    assert.deepEqual(await shown(), { 1: null });
  });
});
