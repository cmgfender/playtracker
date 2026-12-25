// Assumed hours stay in step with the library as you change it, not only when a sync next runs:
// a copy left out, moved, split off or merged, a fix taken back, an account unlinked. Found by
// running made-up libraries through thousands of random changes and asking, after each, what a
// sync would still have to put right.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, assertInvariants } from './suite/helpers/sessions-stats-harness.js';
import { assumedSql, reconcileAssumed } from '../src/services/assumed.js';

const NOW = local(2026, 3, 18, 15);
const HOUR = 3_600_000;

describe('assumed hours follow the fixes you make', () => {
  let h; let acct; let other;
  const entry = (ext) => h.db.prepare('SELECT * FROM entries WHERE ext_id = ? AND account_id IS NOT NULL').get(ext);
  const estimates = () => h.db.prepare(`SELECT e.id, e.game_id, e.ext_id, e.playtime_min, e.excluded FROM entries e WHERE ${assumedSql('e')} ORDER BY e.id`).all();
  const of = (ext) => estimates().find((x) => x.ext_id === `assumed:${entry(ext)?.id}`);
  // nothing is left for a sync to put right
  const settled = (msg) => { assert.deepEqual(reconcileAssumed(h.db, h.inst.app.settings), { created: 0, updated: 0, removed: 0 }, msg); assertInvariants(h, msg); };
  async function copy(account, ext, title, { minutes = 0, evenings = 6 } = {}) {
    await h.post(`/accounts/${account}/report`, { games: [{ id: ext, title, playtime_minutes: minutes }] });
    const e = entry(ext);
    for (let i = 0; i < evenings * 2; i++) h.db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, rarity, first_seen_at, updated_at) VALUES (?, ?, ?, 1, ?, 20, 0, 0)')
      .run(e.id, `a${i}`, `A${i}`, local(2012, 5, 1 + Math.floor(i / 2) * 3, 20, (i % 2) * 40));
    return e;
  }
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    acct = (await h.post('/accounts', { platform: 'custom', name: 'one', config: {} })).id;
    other = (await h.post('/accounts', { platform: 'custom', name: 'two', config: {} })).id;
    for (const t of ['Alder', 'Birch', 'Cedar', 'Dogwood', 'Elm']) await copy(acct, t.toLowerCase(), t);
    await copy(other, 'fir', 'Fir');
    await copy(other, 'ginkgo', 'Ginkgo');
    await h.put('/settings', { assumed_hours: true });
    assert.equal(estimates().length, 7);
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('a copy you leave out takes its estimate with it at once, and brings it back when counted again', async () => {
    const e = entry('alder'); const was = of('alder').playtime_min;
    assert.ok(was >= 240, `${was} minutes assumed`);
    const dry = await h.patch(`/entries/${e.id}?dry_run=true`, { excluded: true });
    assert.equal(dry.effect.total.before - dry.effect.total.after, was, 'the preview says the hours that go');
    assert.ok(of('alder'), 'and changes nothing');
    const g = await h.patch(`/entries/${e.id}`, { excluded: true });
    assert.equal(of('alder'), undefined);
    assert.equal(g.minutes, 0, 'the answer is the game as it now is');
    settled('left out');
    await h.post(`/changes/${g.change.id}/undo`);
    assert.equal(of('alder')?.playtime_min, was, 'taking the fix back brings the estimate back');
    settled('taken back');
    await h.patch(`/entries/${e.id}`, { excluded: true });
    const back = await h.patch(`/entries/${e.id}`, { excluded: false });
    assert.equal(of('alder')?.playtime_min, was);
    assert.equal(back.minutes, was);
    settled('counted again');
  });

  test('a copy moved, split off or merged keeps its estimate beside it', async () => {
    const b = entry('birch'); const c = entry('cedar');
    const moved = await h.post(`/entries/${b.id}/move`, { game_id: c.game_id });
    assert.equal(of('birch').game_id, c.game_id, 'moved with its copy');
    assert.equal(moved.minutes, of('birch').playtime_min + of('cedar').playtime_min);
    settled('moved');
    const split = await h.post(`/entries/${b.id}/split`, {});
    assert.equal(of('birch').game_id, entry('birch').game_id);
    assert.notEqual(of('birch').game_id, c.game_id, 'split off with its copy');
    assert.equal(split.minutes, of('birch').playtime_min);
    settled('split');
    const d = entry('dogwood');
    await h.post(`/games/${c.game_id}/merge`, { source_ids: [d.game_id] });
    assert.equal(of('dogwood').game_id, c.game_id);
    settled('merged');
  });

  test('unlinking an account takes its estimates with it; a game you marked stays, by hand, with no hours', async () => {
    const f = entry('fir');
    await h.patch(`/games/${f.game_id}`, { status: 'beaten' });
    const before = estimates().length;
    const out = await h.del(`/accounts/${other}`);
    assert.equal(out.kept_games, 1, 'the game you marked beaten is kept');
    assert.equal(estimates().length, before - 2, 'no estimate is left of a copy that is gone');
    const kept = await h.get(`/games/${f.game_id}`);
    assert.deepEqual([kept.status, kept.minutes, kept.entries.map((x) => x.platform)], ['beaten', 0, ['manual']]);
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM games WHERE title = 'Ginkgo'").get().n, 0, 'a game only that account held goes with it');
    settled('unlinked');
  });

  test('play you log by hand does not take away the hours assumed for the years before it', async () => {
    const e = entry('elm'); const was = of('elm').playtime_min;
    const s = await h.post('/sessions', { game_id: e.game_id, minutes: 45, started_at: NOW - 3 * HOUR });
    assert.ok(s.id || s.session?.id || s.change, 'logged');
    assert.equal(of('elm')?.playtime_min, was, '45 minutes this afternoon say nothing of 2012');
    assert.equal((await h.get(`/games/${e.game_id}`)).minutes, was + 45);
    settled('a session logged');
    // hours you give for the game as a whole still say how long it took
    await h.post(`/games/${e.game_id}/playthroughs`, { platform: 'PS2', year: 2012, minutes: 600 });
    assert.equal(of('elm'), undefined);
    settled('hours given');
  });

  test('a game you mark finished, or no longer finished, has its estimate follow at once', async () => {
    const e = await copy(acct, 'juniper', 'Juniper');
    // (a main story of 40 hours: a finished game took a good part of it)
    h.db.prepare('INSERT INTO game_meta(game_id, igdb_id, name, matched_by, ttb_main, fetched_at) VALUES (?, 77, ?, ?, 2400, ?) ON CONFLICT(game_id) DO UPDATE SET igdb_id = 77, ttb_main = 2400').run(e.game_id, 'Juniper', 'title', NOW);
    for (let i = 0; i < 90; i++) h.db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, rarity, first_seen_at, updated_at) VALUES (?, ?, ?, 0, 20, 0, 0)').run(e.id, `locked${i}`, `L${i}`);
    reconcileAssumed(h.db, h.inst.app.settings);
    const open = of('juniper').playtime_min;
    const g = await h.patch(`/games/${e.game_id}`, { status: 'beaten' });
    const done = of('juniper').playtime_min;
    assert.ok(done > open, `${open} minutes, then ${done} once beaten`);
    assert.equal(g.minutes, done, 'the answer is the game with its new hours');
    settled('marked beaten');
    const rated = await h.patch(`/games/${e.game_id}`, { status: 'completed', rating: 8 });
    assert.equal(rated.minutes, done, 'finished either way');
    settled('completed');
    const back = await h.patch(`/games/${e.game_id}`, { status: 'unset', beaten_on: null, completed_on: null });
    assert.equal(back.minutes, open, 'and taken back');
    settled('not finished');
  });

  test('an estimate takes no corrected total: it is worked out, and would be put back', async () => {
    const a = of('alder');
    const r = await h.call('PATCH', `/entries/${a.id}`, { playtime_min: 60 });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /guess/);
    assert.equal(of('alder').playtime_min, a.playtime_min);
  });
});
