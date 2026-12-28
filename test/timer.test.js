// The play timer (/timer): one at a time, kept by the server, and its time becomes one session with
// one Undo. Local wall-clock times under a fixed clock, so the file passes in any timezone.
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, MIN, HOUR } from './suite/helpers/sessions-stats-harness.js';
import { dataVersion } from '../src/services/stats.js';
import { countedBy, moveTimer, timerPlaying } from '../src/services/timer.js';

const T0 = local(2026, 3, 18, 20);

describe('play timer', () => {
  let h; let id;
  const ok = async (method, p, body) => { const r = await h.call(method, p, body); assert.equal(r.status, 200, `${method} ${p}: ${JSON.stringify(r.body)}`); return r.body; };
  const refused = async (method, p, body, status, code) => { const r = await h.call(method, p, body); assert.equal(r.status, status, JSON.stringify(r.body)); if (code) assert.equal(r.body.code, code); return r.body; };
  const start = (game_id = id, more = {}) => ok('POST', '/timer/start', { game_id, ...more });
  const sessions = async (game_id = id) => (await ok('GET', `/sessions?game_id=${game_id}`)).items;
  beforeEach(async () => { guardNetwork(); clock.install(T0); h = await startApp(); id = await addGame(h, 'Tetris'); });
  afterEach(async () => { await h.close(); clock.uninstall(); restoreNetwork(); });

  test('start, wait, stop: one session at the real times, and Undo takes it back', async () => {
    assert.deepEqual(await ok('GET', '/timer'), { running: false });
    const t = await start();
    assert.equal(t.game.id, id);
    assert.equal(t.seconds, 0);
    clock.advance(43 * MIN);
    assert.equal((await ok('GET', '/timer')).seconds, 43 * 60);
    const r = await ok('POST', '/timer/stop', { id: t.id, note: 'Level 19' });
    assert.equal(r.saved, true);
    const [s, ...rest] = await sessions();
    assert.equal(rest.length, 0);
    assert.deepEqual([s.minutes, s.started_at, s.ended_at, s.note], [43, T0, T0 + 43 * MIN, 'Level 19']);
    assert.equal(s.id, r.session.id);
    assert.deepEqual(await ok('GET', '/timer'), { running: false });
    assert.equal((await ok('GET', `/games/${id}`)).minutes, 43);
    await ok('POST', `/changes/${r.change.id}/undo`, {});
    assert.equal((await ok('GET', `/games/${id}`)).minutes, 0);
    assert.equal((await sessions()).length, 0);
  });

  test('pauses are left out, twice paused is paused once, and a stop while paused ends at the pause', async () => {
    await start();
    clock.advance(20 * MIN); await ok('POST', '/timer/pause', {});
    clock.advance(10 * MIN); await ok('POST', '/timer/pause', {});
    clock.advance(20 * MIN);
    assert.equal((await ok('GET', '/timer')).seconds, 20 * 60);
    await ok('POST', '/timer/resume', {}); await ok('POST', '/timer/resume', {});
    clock.advance(15 * MIN); await ok('POST', '/timer/pause', {});
    clock.advance(3 * HOUR);
    const r = await ok('POST', '/timer/stop', {});
    assert.deepEqual([r.session.minutes, r.session.started_at, r.session.ended_at], [35, T0, T0 + 65 * MIN]);
  });

  test('under a minute saves nothing; seconds round to the nearest minute', async () => {
    await start(); clock.advance(59_000);
    assert.deepEqual(await ok('POST', '/timer/stop', {}), { saved: false, reason: 'short', session: null });
    assert.equal((await sessions()).length, 0);
    assert.equal((await ok('GET', '/timer')).running, false);
    await start(); clock.advance(100_000);
    assert.equal((await ok('POST', '/timer/stop', {})).session.minutes, 2);
    await start(); clock.advance(80_000);
    assert.equal((await ok('POST', '/timer/stop', {})).session.minutes, 1);
  });

  test('a malformed correction never stops a timer or adds a session', async () => {
    const t = await start();
    clock.advance(90 * MIN);
    for (const minutes of ['1:30', '60 minutes', '3e1', [20], true, { toString: 3 }, 1.9, 1e-7]) {
      for (const path of ['/timer/stop?dry_run=true', '/timer/stop']) {
        await refused('POST', path, { id: t.id, minutes }, 400);
        assert.equal((await h.get('/timer')).id, t.id);
      }
    }
    assert.equal((await sessions()).length, 0);
    assert.equal((await h.post('/timer/stop', { id: t.id, minutes: ' 90 ' })).session.minutes, 90);
  });

  test('the first minute of release day belongs to that day, even after rounding', async () => {
    const game = await h.post('/games', { title: 'A midnight release', played_on: 'N64' });
    const memory = { platform: 'n64', release_on: '2026-03-19' };
    h.db.prepare('UPDATE entries SET meta=? WHERE game_id=?').run(JSON.stringify({ played_on: 'N64', memory }), game.id);
    const midnight = local(2026, 3, 19);
    clock.set(midnight - 1);
    await refused('POST', '/timer/start', { game_id: game.id }, 400);
    assert.equal((await h.get('/timer')).running, false);
    clock.set(midnight);
    const t = await start(game.id);
    clock.advance(90_000);
    const r = await h.post('/timer/stop', { id: t.id });
    assert.equal(r.session.minutes, 2);
    assert.equal(r.session.started_at, midnight);
    assert.equal(r.session.ended_at - r.session.started_at, 2 * MIN);
    assert.equal((await sessions(game.id)).length, 1);
  });

  test('a timer left running asks how long, and keeps the time until it is told', async () => {
    const t = await start(); clock.advance(14 * HOUR);
    assert.equal((await ok('GET', '/timer')).forgotten, true);
    await refused('POST', '/timer/stop', {}, 409, 'timer_forgotten');
    for (const minutes of [0, -5, 'x', 15 * 60]) await refused('POST', '/timer/stop', { minutes }, 400);
    assert.equal((await ok('GET', '/timer')).id, t.id);
    const r = await ok('POST', '/timer/stop', { minutes: 90 });
    assert.deepEqual([r.session.minutes, r.session.started_at, r.session.ended_at], [90, T0, T0 + 90 * MIN]);
  });

  test('one at a time; a stop meant for an earlier timer never ends the next one', async () => {
    const other = await addGame(h, 'Columns');
    const a = await start();
    const x = await refused('POST', '/timer/start', { game_id: other }, 409, 'timer_running');
    assert.equal(x.timer.id, a.id);
    clock.advance(5 * MIN); await ok('POST', '/timer/stop', { id: a.id });
    await refused('POST', '/timer/stop', { id: a.id }, 409, 'no_timer');
    const b = await start(other); clock.advance(5 * MIN);
    for (const p of ['pause', 'resume', 'stop']) await refused('POST', `/timer/${p}`, { id: a.id }, 409, 'timer_changed');
    await refused('DELETE', `/timer?id=${a.id}`, undefined, 409, 'timer_changed');
    assert.equal((await ok('GET', '/timer')).id, b.id);
    await ok('DELETE', `/timer?id=${b.id}`);
    assert.equal((await sessions(other)).length, 0);
    assert.equal((await sessions()).length, 1);
  });

  test('two stops at once save one session', async () => {
    const t = await start(); clock.advance(30 * MIN);
    const rs = await Promise.all([1, 2, 3].map(() => h.call('POST', '/timer/stop', { id: t.id })));
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409]);
    assert.equal((await sessions()).length, 1);
  });

  test('a preview changes nothing', async () => {
    await start(); clock.advance(30 * MIN);
    const p = await ok('POST', '/timer/stop?dry_run=true', {});
    assert.equal(p.dry_run, true);
    assert.equal((await sessions()).length, 0);
    assert.equal((await ok('GET', '/timer')).seconds, 1800);
  });

  test('a game a linked account counts is refused until you say so', async () => {
    const now = Date.now();
    const acc = Number(h.db.prepare("INSERT INTO accounts(platform, name, created_at) VALUES ('steam', 'Me', ?)").run(now).lastInsertRowid);
    h.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, ?, 'steam', '42', 'Tetris', 0, ?)").run(acc, id, now);
    const r = await refused('POST', '/timer/start', { game_id: id }, 409, 'already_counted');
    assert.match(r.error, /Steam already counts your hours in Tetris/);
    assert.deepEqual(r.counted_by, [{ account_id: acc, platform: 'steam', label: 'Steam', name: 'Me' }]);
    assert.equal((await ok('GET', '/timer')).running, false);
    assert.equal((await start(id, { anyway: true })).running, true);
  });

  for (const via of ['merge', 'Librarian']) {
    for (const mode of ['running', 'paused', 'reused number', 'redo', 'new timer', 'discarded', 'stopped']) {
      test(via + ' • Undo moves only the original timer • ' + mode, async () => {
        const source = await addGame(h, 'Tetris (Game Boy)');
        const timer = await start(source);
        clock.advance(10 * MIN);
        const path = via === 'merge' ? '/games/' + id + '/merge' : '/librarian/apply';
        const body = via === 'merge' ? { source_ids: [source] }
          : { actions: [{ type: 'merge', game: id, source }] };
        const preview = await ok('POST', path + '?dry_run=true', body);
        const state = () => ok('GET', '/timer');
        assert.equal((await state()).game.id, source, 'a preview cannot move the timer');
        const { change } = await ok('POST', path, { ...body, version: preview.version });
        assert.equal((await state()).game.id, id);
        if (mode === 'paused') await ok('POST', '/timer/pause', { id: timer.id });
        if (mode === 'reused number') {
          clock.advance(MIN);
          assert.equal(await addGame(h, 'Other game'), source);
        }
        if (mode === 'stopped') await ok('POST', '/timer/stop', { id: timer.id });
        if (mode === 'discarded' || mode === 'new timer') await ok('DELETE', '/timer?id=' + timer.id);
        const next = mode === 'new timer' && await start(id);
        clock.advance(7 * MIN);
        const undo = await ok('POST', '/changes/' + change.id + '/undo', {});
        const current = await state();
        if (mode === 'stopped' || mode === 'discarded') {
          assert.equal(current.running, false);
          return;
        }
        if (next) {
          assert.equal(current.id, next.id);
          assert.equal(current.game.id, id);
          return;
        }
        assert.equal(current.id, timer.id);
        assert.equal(current.game.title, 'Tetris (Game Boy)');
        assert.equal(current.paused, mode === 'paused');
        if (mode === 'reused number') assert.notEqual(current.game.id, source);
        else assert.equal(current.game.id, source);
        if (mode === 'redo') {
          await ok('POST', '/changes/' + undo.change.id + '/undo', {});
          assert.equal((await state()).game.id, id);
        }
        const target = mode === 'redo' ? id : current.game.id;
        const result = await ok('POST', '/timer/stop', { id: timer.id });
        assert.equal(result.session.game_id, target);
        const minutes = mode === 'paused' ? 10 : mode === 'reused number' ? 18 : 17;
        assert.equal(result.session.minutes, minutes);
        assert.equal((await sessions(target))[0].minutes, minutes);
        assert.deepEqual(await sessions(target === id ? source : id), []);
      });
    }
  }

  test('the timer follows a merge, and survives its game being deleted', async () => {
    const other = await addGame(h, 'Tetris (Game Boy)');
    await start(other); clock.advance(10 * MIN);
    await ok('POST', `/games/${id}/merge`, { source_ids: [other] });
    assert.equal((await ok('GET', '/timer')).game.id, id);
    await ok('DELETE', `/games/${id}`);
    const t = await ok('GET', '/timer');
    assert.equal(t.game, null);
    assert.equal(t.title, 'Tetris');
    // the next game may be given the deleted one's number: it is not the timer's game
    const next = await addGame(h, 'Zuma');
    assert.equal((await ok('GET', '/timer')).game, null);
    await refused('POST', '/timer/stop', {}, 409, 'timer_game_gone');
    assert.equal((await ok('POST', '/timer/stop', { game_id: next })).session.minutes, 10);
  });

  test('bad starts: no game, the wrong game, the future, too long ago; a few minutes ago is fine', async () => {
    for (const b of [{}, { game_id: 9999 }, { game_id: 'x' }, { game_id: id, started_at: T0 + HOUR }, { game_id: id, started_at: T0 - 13 * HOUR }]) await refused('POST', '/timer/start', b, 400);
    await refused('POST', '/timer/start', { game_id: id, expected_game: { title: 'Dr. Mario' } }, 409);
    assert.equal((await start(id, { started_at: T0 - 20 * MIN })).seconds, 1200);
  });

  test('playing now, the glance and the showcase show it while it runs, not while paused or forgotten', async () => {
    await start(); clock.advance(12 * MIN);
    const [p] = await ok('GET', '/now-playing');
    assert.deepEqual([p.source, p.game_id, p.minutes, p.title], ['timer', id, 12, 'Tetris']);
    assert.equal((await ok('GET', '/glance')).playing.live, true);
    assert.equal((await ok('GET', '/showcase')).playing_now[0].game_id, id);
    assert.equal((await ok('GET', '/summary')).playing_now.length, 1);
    await ok('POST', '/timer/pause', {});
    assert.deepEqual(await ok('GET', '/now-playing'), []);
    await ok('POST', '/timer/resume', {}); clock.advance(13 * HOUR);
    assert.deepEqual(await ok('GET', '/now-playing'), []);
  });

  test('your own length: the pauses stay in its times, up to when it was stopped', async () => {
    await start(); clock.advance(20 * MIN); await ok('POST', '/timer/pause', {}); clock.advance(10 * MIN); await ok('POST', '/timer/resume', {}); clock.advance(30 * MIN);
    const r = await ok('POST', '/timer/stop', { minutes: 40 });
    assert.deepEqual([r.session.minutes, r.session.ended_at], [40, T0 + 50 * MIN], '20 before the pause, 10 of pause, 20 after');
    clock.advance(24 * HOUR);
    const from = Date.now(); await start(); clock.advance(5 * MIN); await ok('POST', '/timer/pause', {}); clock.advance(25 * MIN);
    const p = await ok('POST', '/timer/stop', { minutes: 25 });
    assert.deepEqual([p.session.minutes, p.session.started_at, p.session.ended_at], [25, from, from + 25 * MIN], 'longer than it ran, within the time since it started');
    await start();
    await refused('POST', '/timer/stop', { minutes: 2 }, 400);
    assert.equal((await ok('POST', '/timer/stop', { minutes: 1 })).session.minutes, 1, 'a minute can always be saved');
  });

  test('two pauses both stay out', async () => {
    await start();
    for (const pause of [7, 11]) { clock.advance(10 * MIN); await ok('POST', '/timer/pause', {}); clock.advance(pause * MIN); await ok('POST', '/timer/resume', {}); }
    clock.advance(10 * MIN);
    assert.equal((await ok('POST', '/timer/stop', {})).session.minutes, 30);
  });

  test('an account that is off, or a copy left out, does not count the game; one a platform shows as played is shown once', async () => {
    const acc = Number(h.db.prepare("INSERT INTO accounts(platform, name, created_at, enabled) VALUES ('steam', 'Me', 1, 0)").run().lastInsertRowid);
    h.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, ?, 'steam', '42', 'Tetris', 900, 1)").run(acc, id);
    assert.deepEqual(countedBy(h.db, id), []);
    h.db.prepare('UPDATE accounts SET enabled = 1').run();
    assert.equal(countedBy(h.db, id).length, 1);
    await start(id, { anyway: true });
    assert.equal(timerPlaying(h.db, []).platform, 'steam', 'where most of it was played');
    assert.equal(timerPlaying(h.db, [{ game_id: id }]), null);
    assert.equal(timerPlaying(h.db, [{ game_id: id + 1 }]).game_id, id);
    h.db.prepare("UPDATE entries SET excluded = 1 WHERE platform = 'steam'").run();
    assert.deepEqual(countedBy(h.db, id), []);
    assert.equal(timerPlaying(h.db, []).platform, 'manual');
  });

  test('a merge of other games leaves the timer alone', async () => {
    const [a, b] = [await addGame(h, 'Alpha'), await addGame(h, 'Beta')];
    await start();
    const game = (g) => h.db.prepare('SELECT * FROM games WHERE id = ?').get(g);
    moveTimer(h.db, game(a), game(b));
    moveTimer(h.db, { ...game(id), created_at: 1 }, game(b)); // the number of a game that is gone
    assert.equal((await ok('GET', '/timer')).game.id, id);
  });

  test('a clock set back never gives negative time', async () => {
    await start(); clock.advance(-30 * MIN);
    assert.equal((await ok('GET', '/timer')).seconds, 0);
    assert.equal((await ok('POST', '/timer/stop', {})).saved, false);
  });

  test('starting and pausing keep every cached answer; settings never show the timer', async () => {
    const v = dataVersion(h.db);
    await start(); await ok('POST', '/timer/pause', {}); await ok('POST', '/timer/resume', {});
    assert.equal(dataVersion(h.db), v);
    assert.equal('play_timer' in await ok('GET', '/settings'), false);
  });
});

test('a timer runs on through a restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'timer-'));
  guardNetwork(); clock.install(T0);
  let h = await startApp({ dbFile: path.join(dir, 'v.db') });
  try {
    const id = await addGame(h, 'Tetris');
    await h.call('POST', '/timer/start', { game_id: id });
    await h.close(); clock.advance(25 * MIN);
    h = await startApp({ dbFile: path.join(dir, 'v.db') });
    assert.equal((await h.call('POST', '/timer/stop', {})).body.session.minutes, 25);
  } finally { await h.close(); clock.uninstall(); restoreNetwork(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the paused timer follows an undone merge after a restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'timer-merge-'));
  const dbFile = path.join(dir, 'v.db');
  guardNetwork(); clock.install(T0);
  let h;
  try {
    h = await startApp({ dbFile });
    const target = await addGame(h, 'Tetris');
    const source = await addGame(h, 'Tetris (Game Boy)');
    const timer = await h.post('/timer/start', { game_id: source });
    clock.advance(20 * MIN);
    const { change } = await h.post('/games/' + target + '/merge', { source_ids: [source] });
    await h.post('/timer/pause', { id: timer.id });
    await h.close();
    clock.advance(45 * MIN);
    h = await startApp({ dbFile });
    await h.post('/changes/' + change.id + '/undo', {});
    const after = await h.get('/timer');
    assert.equal(after.id, timer.id);
    assert.equal(after.game.id, source);
    assert.equal(after.paused, true);
    await h.post('/timer/resume', { id: timer.id });
    clock.advance(5 * MIN);
    const { session } = await h.post('/timer/stop', { id: timer.id });
    assert.deepEqual([session.game_id, session.minutes], [source, 25]);
  } finally {
    await h?.close(); clock.uninstall(); restoreNetwork();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
