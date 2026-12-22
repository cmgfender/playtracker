// Synthetic account reports exercise both the server and the embedded engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, invariantViolations } from './helpers/ui-e2e-harness.js';
import { exportChunks } from '../../src/services/importer.js';

const title = 'Tall Pines';
async function library(t, platform, runtime = 'server', dbFile = ':memory:') {
  const app = await startApp({ runtime, dbFile });
  const { db, ok } = app;
  let closed = false;
  const close = () => { if (!closed) { closed = true; app.close(); } };
  t.after(close);
  const post = (path, body = {}) => ok(path, { method: 'POST', body });
  const link = (name = 'First') => Number(db.prepare('INSERT INTO accounts(platform,name,created_at,enabled) VALUES (?,?,?,0)')
    .run(platform, name, Date.now() - 200 * 86400000).lastInsertRowid);
  const report = (id, playtime_minutes = 1200, key = '101') =>
    post('/accounts/' + id + '/report', { games: [{ id: key, title, playtime_minutes }] });
  const load = (label, playtime_minutes = 3000) => post('/import', { games: [{ title, platform: label, playtime_minutes }] });
  const check = async minutes => {
    assert.equal(db.prepare('SELECT SUM(playtime_min) m FROM entries WHERE excluded=0').get().m, minutes);
    assert.deepEqual((await ok('/same-play')).items, []);
    assert.deepEqual(invariantViolations(db), []);
  };
  const choose = async label => {
    const id = link();
    await report(id);
    await load(label);
    const [item] = (await ok('/same-play')).items;
    const result = await post('/same-play', { entry_id: item.entry_id, answer: 'separate' });
    await check(4200);
    return { id, copy: result.new_entry_id, change: result.change.id };
  };
  const file = format => {
    const text = [...exportChunks(db, format)].join('');
    return format === 'csv' ? text : JSON.parse(text);
  };
  const correct = async action => {
    const actions = [action];
    const { version } = await post('/librarian/apply?dry_run=true', { actions });
    return post('/librarian/apply', { actions, version });
  };
  return { db, request: ok, post, close, link, report, load, check, choose, file, correct,
    unlink: id => ok('/accounts/' + id, { method: 'DELETE' }), undo: id => post('/changes/' + id + '/undo') };
}

for (const [platform, label] of [['steam','PC'], ['xbox','Xbox One'], ['psn','PS5'], ['nintendo','Nintendo Switch']]) {
  for (const runtime of ['server', 'ios']) {
    for (const next of ['reconnect', 'second account', 'second title']) {
      test([runtime, platform, 'two different plays survive', next].join(' · '), async t => {
        const h = await library(t, platform, runtime);
        const { id, copy } = await h.choose(label);
        h.db.exec('DELETE FROM changes'); // Recent fixes expired.
        if (next === 'reconnect') { await h.unlink(id); await h.check(3000); }
        const account = next === 'second title' ? id : h.link(next === 'reconnect' ? 'First' : 'Second');
        const key = next === 'second title' ? '102' : '101';
        await h.report(account, 1200, key);
        const expected = next === 'reconnect' ? 4200 : 5400;
        await h.check(expected);
        assert.equal(h.db.prepare('SELECT playtime_min FROM entries WHERE id=? AND account_id IS NULL').get(copy)?.playtime_min, 3000);
        await h.report(account, 1230, key);
        await h.load(label);
        await h.check(expected + 30);
      });
    }
  }
  for (const format of ['json','csv']) {
    for (const first of ['link','import']) {
      test([platform, format, 'only the separate copy remains', first + ' first'].join(' · '), async t => {
        const a = await library(t, platform);
        const { id } = await a.choose(label);
        await a.unlink(id);
        const file = a.file(format);
        const b = await library(t, platform);
        if (first === 'link') await b.report(b.link());
        await b.post('/import', file);
        if (first === 'import') await b.report(b.link());
        await b.post('/import', file);
        await b.check(4200);
      });
    }
    for (const delta of [-617, 617]) {
      test([platform, format, 'replay a corrected account, then transfer and play 20 hours', delta].join(' · '), async t => {
        const a = await library(t, platform);
        await a.report(a.link(), 3000);
        const row = a.db.prepare('SELECT id,game_id FROM entries').get();
        await a.correct({ type: 'hours', game: row.game_id, entry: row.id, expected: 3000, minutes: 3000 + delta });
        const file = a.file(format);
        await a.post('/import', file);
        await a.check(3000 + delta);
        const b = await library(t, platform);
        await b.post('/import', file);
        const id = b.link();
        await b.report(id, 3000);
        await b.check(3000 + delta);
        await b.report(id, 4200);
        await b.post('/import', file);
        await b.check(4200 + delta);
      });

      test([platform, format, 'review an incoming correction on an existing copy', delta].join(' · '), async t => {
        const a = await library(t, platform);
        await a.load(label);
        const row = a.db.prepare('SELECT id,game_id FROM entries').get();
        await a.correct({ type: 'hours', game: row.game_id, entry: row.id, expected: 3000, minutes: 3000 + delta });
        const file = a.file(format);
        await a.post('/import', file);
        await a.check(3000 + delta);
        const b = await library(t, platform);
        await b.load(label);
        const preview = await b.post('/import?dry_run=true', file);
        const receipt = await b.post('/import', file);
        await b.check(3000);
        assert.deepEqual(receipt.file_corrections, preview.file_corrections);
        const [item] = receipt.file_corrections;
        assert.deepEqual([item.before, item.after], [3000, 3000 + delta]);
        const saved = await b.correct(item.action);
        await b.check(3000 + delta);
        const undone = await b.undo(saved.change.id);
        await b.check(3000);
        await b.undo(undone.change.id);
        await b.load(label, 3120);
        await b.check(3120 + delta);
      });
    }
  }
}

for (const scenario of ['restart', 'undo and redo', 'backup', 'reused ID', 'broken record', 'missing record']) {
  test('older library · ' + scenario, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'vestigo-file-'));
    t.after(() => rmSync(dir, { force: true, recursive: true }));
    const file = join(dir, 'library.db');
    const a = await library(t, 'steam', 'server', file);
    const { id, copy, change } = await a.choose('PC');
    // Recreate the older format in both the live entry and the saved change.
    const saved = JSON.parse(a.db.prepare('SELECT data FROM changes WHERE id=?').get(change).data);
    const row = saved.entries.after.find(e => e.id === copy);
    const hist = JSON.parse(row.hist);
    delete hist.separate_play;
    row.hist = JSON.stringify(hist);
    a.db.prepare('UPDATE entries SET hist=? WHERE id=?').run(row.hist, copy);
    a.db.prepare('UPDATE changes SET data=? WHERE id=?').run(
      scenario === 'broken record' ? '{"entries":{"after":["gone"],"before":[]}}' : JSON.stringify(saved), change);
    if (scenario === 'reused ID') a.db.prepare('UPDATE entries SET first_seen_at=first_seen_at+1000 WHERE id=?').run(copy);
    const backup = scenario === 'backup' && (await a.post('/backups')).name;
    const bytes = backup && readFileSync(join(dir, 'backups', backup));
    if (backup || scenario === 'missing record') a.db.exec('DELETE FROM changes');
    a.close();
    const b = await library(t, 'steam', 'server', file);
    const marked = () => JSON.parse(b.db.prepare('SELECT hist FROM entries WHERE id=?').get(copy).hist).separate_play;
    if (backup) {
      const path = '/backups/' + backup + '/restore';
      const preview = await b.post(path + '?dry_run=true');
      assert.equal(marked(), undefined);
      await b.post(path, { token: preview.token });
      assert.deepEqual(readFileSync(join(dir, 'backups', backup)), bytes);
    }
    if (['reused ID', 'broken record', 'missing record'].includes(scenario)) {
      assert.equal(marked(), undefined);
      await b.check(4200);
      return;
    }
    if (scenario === 'undo and redo') {
      const undone = await b.undo(change);
      await b.undo(undone.change.id);
    }
    assert.equal(marked(), true);
    b.db.exec('DELETE FROM changes');
    await b.unlink(id);
    await b.report(b.link());
    await b.check(4200);
  });
}

for (const change of ['report', 'replacement', 'exclude', 'local edit']) {
  test('a file correction must still match the destination · ' + change, async t => {
    const h = await library(t, 'steam');
    const id = h.link();
    await h.report(id);
    const body = { games: [{ title, platform: 'steam', account: 'First', playtime_minutes: 600, vestigo_source_minutes: 1200 }] };
    const { file_corrections: [item] } = await h.post('/import', body);
    const actions = [item.action];
    const preview = await h.post('/librarian/apply?dry_run=true', { actions });
    if (change === 'report') await h.report(id, 1260);
    if (change === 'replacement') h.db.exec('UPDATE entries SET first_seen_at=first_seen_at+999');
    if (change === 'exclude') h.db.exec('UPDATE entries SET excluded=1');
    if (change === 'local edit') await h.correct({ ...item.action, minutes: 1100 });
    await assert.rejects(h.post('/librarian/apply', { actions, version: preview.version }), /409/);
    await assert.rejects(h.post('/librarian/apply?dry_run=true', { actions }), /409/);
    if (change === 'local edit') {
      const again = await h.post('/import', body);
      assert.equal(again.kept_hours, 1);
      assert.equal(again.file_corrections, undefined);
      await h.check(1100);
    }
  });
}

test('edited exports and raw reports with equal hours have different meanings', async t => {
  const h = await library(t, 'steam');
  await h.load('PC');
  const e = h.db.prepare('SELECT * FROM entries').get();
  await h.correct({ type: 'hours', game: e.game_id, entry: e.id, expected: 3000, minutes: 3600 });
  const old = h.file('json');
  delete old.games[0].vestigo_source_minutes;
  await h.post('/import', old);
  await h.check(3600);
  await h.load('PC', 3600);
  await h.check(4200);
});

test('a separated copy does not stop another imported title joining its account', async t => {
  const h = await library(t, 'xbox');
  const { id } = await h.choose('Xbox One');
  await h.unlink(id);
  await h.post('/import', { games: [{ title: 'Tall Pines 2', platform: 'Xbox One', playtime_minutes: 600 }] });
  const second = h.link();
  await h.post('/accounts/' + second + '/report', { games: [
    { id: 'A', title, playtime_minutes: 1200 }, { id: 'B', title: 'Tall Pines 2', playtime_minutes: 600 },
  ] });
  await h.check(4800);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM entries').get().n, 3);
});

async function importedSession(t, minutes = 90, separate = false) {
  const h = await library(t, 'steam');
  const data = { games: [
    { title, platform: 'PC', playtime_minutes: 600, sessions: [
      { started_at: '2022-03-12T14:00:00Z', minutes, note: 'Before tracking' },
    ] },
    ...(separate ? [{ title, platform: 'NES', playtime_minutes: 90 }] : []),
  ] };
  await h.post('/import', data);
  const session = () => h.db.prepare("SELECT id, entry_id, minutes, started_at, note FROM sessions WHERE source='import'").get();
  const path = '/sessions/' + session().id;
  const edit = body => h.request(path, { method: 'PATCH', body });
  return { ...h, session, edit, path, data };
}

for (const [from, to] of [[113,268], [268,113]]) {
  for (const split of [false,true]) {
    test('undo a session edit after linking · ' + from + ' to ' + to + (split ? ' · split copy' : ''), async t => {
      const h = await importedSession(t, from, split);
      const before = h.session();
      const saved = await h.edit({ minutes: to });
      const account = h.link();
      await h.report(account, 900);
      const linked = h.session().entry_id;
      assert.notEqual(linked, before.entry_id);
      if (split) await h.post('/entries/' + linked + '/split');
      const check = async (expected, total) => {
        assert.equal(h.session().minutes, expected);
        assert.equal(h.session().entry_id, linked);
        await h.check(total + (split ? 90 : 0));
      };
      // The account can differ from the file. The overlap question is
      // separate from changing the dates within its total.
      const [question] = (await h.request('/same-play')).items;
      if (question) await h.post('/same-play', { entry_id: question.entry_id, answer: 'account' });
      const undone = await h.undo(saved.change.id);
      await check(from, 900);
      const redone = await h.undo(undone.change.id);
      await check(to, 900);
      await h.report(account, 960);
      await h.undo(redone.change.id);
      await check(from, 960);
    });
  }
}

for (const when of ['before', 'after']) {
  for (const action of ['delete','bulk delete','move','shorten','lengthen']) {
    test('replaying a file preserves a session change · ' + action + ' ' + when + ' linking', async t => {
      const h = await importedSession(t);
      const account = h.link();
      const link = () => h.report(account, 600);
      if (when === 'after') await link();
      const original = h.session();
      let saved;
      if (action === 'delete') saved = await h.request(h.path, { method: 'DELETE' });
      else if (action === 'bulk delete') saved = await h.post('/sessions/bulk', { ids: [original.id], action: 'delete' });
      else if (action === 'move') saved = await h.edit({ started_at: '2022-03-13T14:00:00Z', ended_at: '2022-03-13T15:30:00Z', note: 'Corrected' });
      else saved = await h.edit({ minutes: action === 'shorten' ? 60 : 120 });
      if (when === 'before') await link();
      const wanted = h.session();
      if (when === 'after') {
        await h.check(600);
        const undone = await h.undo(saved.change.id);
        assert.deepEqual(h.session(), original, 'restore the recording even if an estimate has its old number');
        await h.check(600);
        await h.undo(undone.change.id);
        assert.deepEqual(h.session(), wanted);
      }
      const counted = h.db.prepare('SELECT playtime_min FROM entries').get().playtime_min;
      // Removing 90 minutes before linking leaves a real disagreement
      // between the 510-minute file and the 600-minute account. Replaying
      // the file should neither answer that question nor undo the deletion.
      const questions = (await h.request('/same-play')).items;
      const overlap = when === 'before' && action.endsWith('delete');
      assert.deepEqual(questions.map(q => [q.imported_min, q.platform_min]), overlap ? [[510, 600]] : []);
      await h.post('/import', h.data);
      assert.deepEqual(h.session(), wanted);
      assert.equal(h.db.prepare('SELECT playtime_min FROM entries').get().playtime_min, counted);
      assert.deepEqual((await h.request('/same-play')).items, questions);
      assert.deepEqual(invariantViolations(h.db), []);
    });
  }
}

test('a linked session cannot exceed the remaining minutes and cannot partially save', async t => {
  const h = await importedSession(t);
  await h.report(h.link(), 600);
  const original = h.session();
  await assert.rejects(h.edit({ minutes: 601, note: 'Should not stick' }), /409/);
  assert.deepEqual(h.session(), original);
  await h.check(600);
  await h.edit({ minutes: 600 });
  await h.check(600);
});
