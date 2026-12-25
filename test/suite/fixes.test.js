// Fixes: every correction can be previewed (dry_run changes nothing), is kept, and can be undone
// (and the undo undone). Undo keeps play that arrived after the fix. Black-box through the HTTP API.
process.env.TZ = 'America/New_York';

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN, HOUR, DAY, clock, guardNetwork, restoreNetwork, local, startApp, addGame, logSession, syncedGame, report, assertInvariants,
} from './helpers/sessions-stats-harness.js';

const NOW = local(2026, 3, 18, 15, 0);
before(() => { guardNetwork(); clock.install(NOW); });
after(() => { clock.uninstall(); restoreNetwork(); });

/** Everything a fix could touch, to compare before / after. */
const state = (h) => ({
  games: h.db.prepare('SELECT id, title, cover_url, hidden, merge_locked, status FROM games ORDER BY id').all(),
  entries: h.db.prepare('SELECT id, game_id, excluded, playtime_min, hist FROM entries ORDER BY id').all(),
  sessions: h.db.prepare('SELECT id, entry_id, kind, minutes, started_at, ended_at, note FROM sessions ORDER BY id').all(),
  achievements: h.db.prepare('SELECT COUNT(*) n FROM achievements').get().n,
  days: h.db.prepare('SELECT ROUND(SUM(minutes)) m, COUNT(*) n FROM play_days WHERE excluded = 0').get(),
  dismissed: h.db.prepare('SELECT key FROM dismissed_duplicates ORDER BY key').all(),
});
const undo = (h, change) => h.post(`/changes/${change.id}/undo`);

describe('fixes are previewed, kept and undone', () => {
  let h; let a; let b;
  before(async () => {
    clock.set(NOW);
    h = await startApp();
    a = await addGame(h, 'Hollow Knight');
    await logSession(h, a, NOW - 3 * DAY, 120, { note: 'first' });
    await logSession(h, a, NOW - 2 * DAY, 60);
    // a second copy from an account (two copies added by hand would be folded into one by a merge)
    const acc = await h.post('/accounts', { platform: 'custom', name: 'Xbox', config: {} });
    await report(h, acc.id, [{ id: 'hk', title: 'Hollow Knight: Voidheart Edition', playtime_minutes: 45, last_played_at: NOW - DAY }]);
    b = h.db.prepare("SELECT game_id FROM entries WHERE ext_id = 'hk'").get().game_id;
  });
  after(() => h.close());

  test('a preview tells the hours it moves and changes nothing', async () => {
    const s0 = state(h);
    const p = await h.post(`/games/${a}/merge?dry_run=true`, { source_ids: [b] });
    assert.equal(p.dry_run, true);
    assert.match(p.label, /Merged Hollow Knight: Voidheart Edition into Hollow Knight/);
    const ga = p.effect.games.find((x) => x.id === a); const gb = p.effect.games.find((x) => x.id === b);
    assert.deepEqual([ga.before.minutes, ga.after.minutes], [180, 225]);
    assert.equal(gb.after, null, 'the merged game is gone');
    assert.equal(p.effect.total.before, p.effect.total.after, 'a merge moves time, it never adds or drops any');
    assert.deepEqual(state(h), s0, 'nothing changed');
    const d = await h.call('DELETE', `/games/${a}?dry_run=true`);
    assert.equal(d.status, 200);
    assert.equal(d.body.effect.total.after, d.body.effect.total.before - 180);
    assert.deepEqual(state(h), s0, 'a delete preview deletes nothing');
  });

  test('merge, undo, redo', async () => {
    const s0 = state(h);
    const g = await h.post(`/games/${a}/merge`, { source_ids: [b] });
    assert.ok(g.change?.id && g.change.can_undo);
    assert.equal(g.entries.length, 2);
    const u = await undo(h, g.change);
    assert.equal(u.kept, 0);
    assert.deepEqual(state(h), s0, 'back exactly as it was');
    assertInvariants(h, 'after undoing a merge');
    await undo(h, u.change); // redo
    assert.equal((await h.get(`/games/${a}`)).entries.length, 2);
    assert.equal((await h.call('GET', `/games/${b}`)).status, 404);
    const again = await h.call('POST', `/changes/${g.change.id}/undo`);
    assert.equal(again.status, 409, 'a fix is undone once');
    // back to two games for the rest
    const list = await h.get('/changes');
    await undo(h, list.items[0]);
    assert.deepEqual(state(h), s0);
  });

  test('split, move, not counting a copy: each undone', async () => {
    const s0 = state(h);
    const m = await h.post(`/games/${a}/merge`, { source_ids: [b] });
    const copy = m.entries.find((e) => e.playtime_min === 45);
    const ex = await h.patch(`/entries/${copy.id}`, { excluded: true });
    assert.equal(ex.summary.total_minutes, 180);
    assert.match(ex.change.label, /Stopped counting/);
    assert.deepEqual(ex.change.effect.total, { before: ex.change.effect.total.before, after: ex.change.effect.total.before - 45 });
    await undo(h, ex.change);
    assert.equal((await h.get(`/games/${a}`)).summary.total_minutes, 225);
    const sp = await h.post(`/entries/${copy.id}/split`);
    assert.notEqual(sp.id, a);
    await undo(h, sp.change);
    const back = await h.get(`/games/${a}`);
    assert.equal(back.entries.length, 2, 'the copy is back in its game');
    assert.equal((await h.call('GET', `/games/${sp.id}`)).status, 404, 'the game the split made is gone');
    await undo(h, m.change);
    assert.deepEqual(state(h), s0);
    assertInvariants(h, 'after split / exclude undone');
  });

  test('a deleted game comes back with its sessions and achievements', async () => {
    const en = h.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(b).id;
    h.db.prepare("INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, 'a1', 'Dashmaster', 1, ?, ?, ?)").run(en, NOW - DAY, NOW, NOW);
    const s0 = state(h);
    assert.equal(s0.achievements, 1);
    const d = await h.call('DELETE', `/games/${b}?force=true`);
    assert.equal(d.status, 200);
    assert.equal((await h.call('GET', `/games/${b}`)).status, 404);
    await undo(h, d.body.change);
    assert.deepEqual(state(h), s0);
    assertInvariants(h, 'after a delete undone');
  });

  test('sessions: delete, edit, bulk and log are undone', async () => {
    const s0 = state(h);
    const g = await h.get(`/games/${a}`);
    const first = g.sessions.find((s) => s.note === 'first');
    const del = await h.call('DELETE', `/sessions/${first.id}`);
    assert.equal(del.body.result, 'deleted');
    await undo(h, del.body.change);
    assert.deepEqual(state(h), s0, 'the session is back with its id, times and note');
    const ed = await h.patch(`/sessions/${first.id}`, { minutes: 30, note: 'changed' });
    assert.equal(ed.minutes, 30);
    await undo(h, ed.change);
    assert.deepEqual(state(h), s0);
    const bulk = await h.post('/sessions/bulk', { ids: g.sessions.map((s) => s.id), action: 'baseline' });
    await undo(h, bulk.change);
    assert.deepEqual(state(h), s0);
    const lg = await logSession(h, a, NOW - HOUR * 5, 50);
    await undo(h, lg.change);
    assert.deepEqual(state(h), s0, 'a logged session goes, with its minutes');
    assertInvariants(h, 'after session fixes undone');
  });

  test('title, hidden and "both are real" are undone; notes are not fixes', async () => {
    const s0 = state(h);
    const r = await h.patch(`/games/${a}`, { title: 'HK' });
    assert.match(r.change.label, /Renamed Hollow Knight to HK/);
    await undo(h, r.change);
    const hd = await h.patch(`/games/${a}`, { hidden: true });
    await undo(h, hd.change);
    const n = await h.patch(`/games/${a}`, { notes: 'x' });
    assert.equal(n.change, undefined);
    await h.patch(`/games/${a}`, { notes: null });
    const dm = await h.post('/duplicates/dismiss', { key: `merge:${a}:${b}` });
    assert.match(dm.change.label, /separate games/);
    await undo(h, dm.change);
    assert.deepEqual(state(h).games.map((x) => [x.title, x.hidden]), s0.games.map((x) => [x.title, x.hidden]));
    assert.deepEqual(state(h).dismissed, []);
  });

  test('undo keeps play a sync added after the fix', async () => {
    const { accountId } = await syncedGame(h, { title: 'Outer Wilds', ext: 'ow', history: 600, delta: 60 });
    const gid = h.db.prepare("SELECT game_id FROM entries WHERE ext_id = 'ow'").get().game_id;
    const g = await h.get(`/games/${gid}`);
    const ex = await h.patch(`/entries/${g.entries[0].id}`, { excluded: true });
    clock.advance(DAY);
    await report(h, accountId, [{ id: 'ow', title: 'Outer Wilds', playtime_minutes: 720, last_played_at: clock.now - HOUR }]);
    const u = await undo(h, ex.change);
    const now = await h.get(`/games/${gid}`);
    assert.equal(now.entries[0].excluded, false, 'counted again');
    assert.equal(now.summary.total_minutes, 720, 'the new play stays');
    assert.equal(u.kept, 0);
    assertInvariants(h, 'after undo with play since');
  });

  test('the list of fixes says what each did and whether it can still be undone', async () => {
    const l = await h.get('/changes?limit=5');
    assert.equal(l.items.length, 5);
    assert.ok(l.items.every((x) => x.label && x.effect && Array.isArray(x.games)));
    const undone = (await h.get('/changes?limit=200')).items.filter((x) => x.undone_at);
    assert.ok(undone.length > 0 && undone.every((x) => !x.can_undo));
    assert.ok((await h.get('/changes?limit=200')).items.some((x) => x.kind === 'undo' && x.reverts));
  });
});

describe('history played in stretches', () => {
  let h; let entry;
  before(async () => {
    clock.set(NOW);
    h = await startApp();
    const acc = await h.post('/accounts', { platform: 'custom', name: 'PC', config: {} });
    // 101 hours from before tracking: 100 of them in 2024, 1 in January 2026
    await report(h, acc.id, [{ id: 'p5', title: 'Persona 5 Royal', playtime_minutes: 6060, last_played_at: local(2026, 1, 20, 21, 0) }]);
    entry = h.db.prepare("SELECT id FROM entries WHERE ext_id = 'p5'").get().id;
  });
  after(() => h.close());
  const byYear = () => Object.fromEntries(h.db.prepare('SELECT substr(day, 1, 4) y, ROUND(SUM(minutes)) m FROM play_days WHERE entry_id = ? GROUP BY y').all(entry).map((r) => [r.y, r.m]));
  const body = (a, b) => ({ stretches: [
    { first_played_at: new Date(local(2024, 1, 1, 12, 0)).toISOString(), last_played_at: new Date(local(2024, 12, 31, 20, 0)).toISOString(), minutes: a },
    { first_played_at: new Date(local(2026, 1, 2, 12, 0)).toISOString(), last_played_at: new Date(local(2026, 1, 20, 20, 0)).toISOString(), minutes: b },
  ] });

  test('each stretch keeps its own hours, nothing lands between them, and the preview says which years move', async () => {
    const before0 = byYear();
    const p = await h.call('PATCH', `/entries/${entry}/history?dry_run=true`, body(6000, null));
    assert.equal(p.status, 200);
    const g = p.body.effect.games[0];
    assert.deepEqual(g.after.years, { 2024: 6000, 2026: 60 }, 'the preview: 100h in 2024, the rest (1h) in 2026');
    assert.deepEqual(byYear(), before0, 'a preview changes nothing');
    const r = await h.call('PATCH', `/entries/${entry}/history`, body(6000, null));
    assert.equal(r.status, 200);
    assert.deepEqual(byYear(), { 2024: 6000, 2026: 60 });
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM play_days WHERE entry_id = ? AND day LIKE '2025%'").get(entry).n, 0, 'nothing in the gap');
    assert.equal(h.db.prepare('SELECT playtime_min m FROM entries WHERE id = ?').get(entry).m, 6060, 'the hours stay the same');
    // re-dating (new evidence, a new version of the algorithm) keeps the stretches
    await h.post('/history/reinfer', {});
    assert.deepEqual(byYear(), { 2024: 6000, 2026: 60 });
    await undo(h, r.body.change);
    assert.deepEqual(byYear(), before0, 'undo puts the old dates back');
    assertInvariants(h, 'after stretches undone');
  });

  test('hours corrected later keep the stretches: their dates, their shares, and the gap between them', async () => {
    const set = await h.call('PATCH', `/entries/${entry}/history`, body(6000, null));
    const p = await h.call('PATCH', `/entries/${entry}?dry_run=true`, { playtime_min: 9090 });
    assert.deepEqual(p.body.effect.games[0].after.years, { 2024: 9000, 2026: 90 }, 'the preview says so');
    const up = await h.call('PATCH', `/entries/${entry}`, { playtime_min: 9090 });
    assert.equal(up.status, 200);
    assert.deepEqual(byYear(), { 2024: 9000, 2026: 90 }, 'half as much again, and nothing in 2025');
    const stretches = () => JSON.parse(h.db.prepare('SELECT hist FROM entries WHERE id = ?').get(entry).hist).manual.stretches.map((s) => s[2]);
    assert.deepEqual(stretches(), [9000, 90], 'the page says the hours each stretch has now');
    const down = await h.call('PATCH', `/entries/${entry}`, { playtime_min: 3030 });
    assert.deepEqual(byYear(), { 2024: 3000, 2026: 30 });
    assertInvariants(h, 'after corrected hours');
    await undo(h, down.body.change);
    await undo(h, up.body.change);
    assert.deepEqual(byYear(), { 2024: 6000, 2026: 60 });
    assert.deepEqual(stretches(), [6000, 60]);
    await undo(h, set.body.change);
  });

  test('stretches that overlap, or do not add up to the history, are refused', async () => {
    const bad = await h.call('PATCH', `/entries/${entry}/history`, body(6000, 100));
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /add up to/);
    const two = body(null, null);
    assert.equal((await h.call('PATCH', `/entries/${entry}/history`, two)).status, 400, 'only one stretch takes the rest');
    const over = body(3000, null);
    over.stretches[1].first_played_at = new Date(local(2024, 6, 1, 12, 0)).toISOString();
    assert.equal((await h.call('PATCH', `/entries/${entry}/history`, over)).status, 400, 'overlapping');
  });
});
