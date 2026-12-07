// Adversarial review of history dating, corrections and Undo (A-H*). Black-box through the HTTP API,
// checked against the database. Tests marked todo fail today for the bug they name.
process.env.TZ = 'America/New_York';

import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUR, DAY, clock, guardNetwork, restoreNetwork, local, startApp, report, assertInvariants,
} from './helpers/sessions-stats-harness.js';

const NOW = local(2026, 3, 18, 15, 0);
before(() => { guardNetwork(); clock.install(NOW); });
after(() => { clock.uninstall(); restoreNetwork(); });

const iso = (t) => new Date(t).toISOString();
const undo = (h, change) => h.post(`/changes/${change.id}/undo`);
/** A synced copy with `minutes` of pre-tracking history (one report: all of it is history). */
async function historyCopy(h, { title = 'Celeste', ext = 'cel', minutes = 1200, extra = {} } = {}) {
  const acc = await h.post('/accounts', { platform: 'custom', name: `acct-${ext}`, config: {} });
  await report(h, acc.id, [{ id: ext, title, playtime_minutes: minutes, last_played_at: NOW - 30 * DAY, ...extra }]);
  const e = h.db.prepare('SELECT * FROM entries WHERE ext_id = ?').get(ext);
  return { acc, entry: e, gameId: e.game_id };
}
const inferred = (h, id) => h.db.prepare("SELECT id, kind, minutes, window_start, window_end, basis, confidence FROM sessions WHERE entry_id = ? AND source = 'inferred' ORDER BY id").all(id);
const sumMin = (rows) => rows.reduce((a, r) => a + r.minutes, 0);
const histOf = (h, id) => JSON.parse(h.db.prepare('SELECT hist FROM entries WHERE id = ?').get(id).hist);

describe('A-H', () => {
  let h;
  beforeEach(async () => { clock.set(NOW); h = await startApp(); });
  afterEach(() => h.close());

  const W2019 = { first_played_at: iso(local(2019, 1, 1, 12)), last_played_at: iso(local(2019, 6, 30, 20)) };
  const basisOf = (b) => (b === 'assumed' ? 5 : b === 'confirmed' ? 3 : b === 'anchored' ? 2 : 4);

  test('A-H1 undoing an older date fix after a newer one on the same copy double-counts its history', { todo: 'bug' }, async () => {
    const { entry } = await historyCopy(h, { ext: 'h1' });
    const f1 = await h.patch(`/entries/${entry.id}/history`, { first_played_at: iso(local(2020, 1, 1, 12)), last_played_at: iso(local(2020, 3, 1, 20)) });
    await h.patch(`/entries/${entry.id}/history`, { first_played_at: iso(local(2022, 1, 1, 12)), last_played_at: iso(local(2022, 3, 1, 20)) });
    await undo(h, f1.change);
    // expected: 1200 minutes of history (the copy's total); actual: f1's removed rows come back beside f2's rows (1378)
    assert.equal(sumMin(inferred(h, entry.id)), 1200);
    assertInvariants(h, 'after undoing the older of two date fixes');
  });

  test('A-H2 after history is re-dated (algorithm update / new evidence), Undo of a date fix keeps your dates but moves the rows', { todo: 'bug' }, async () => {
    const { entry } = await historyCopy(h, { ext: 'h2' });
    const f = await h.patch(`/entries/${entry.id}/history`, W2019);
    clock.advance(HOUR);
    await h.post('/history/reinfer'); // what an algorithm update, a re-learned style or new achievement times do
    const u = await undo(h, f.change);
    const hist = histOf(h, entry.id);
    const firstRow = new Date(inferred(h, entry.id)[0].window_start).getFullYear();
    // the rows went back to the automatic dates (2026) but the dates you typed (2019) stay: the next re-dating moves them back
    assert.equal(hist.manual ?? null, null, `dates still set after Undo (kept ${u.kept}); rows dated ${firstRow}, window ${new Date(hist.inference.window[0]).getFullYear()}`);
  });

  test('A-H3 after history is re-dated, Undo of "looks right" leaves it confirmed', { todo: 'bug' }, async () => {
    const { entry } = await historyCopy(h, { ext: 'h3' });
    const c = await h.patch(`/entries/${entry.id}/history`, { confirm: true });
    clock.advance(HOUR);
    await h.post('/history/reinfer'); // re-dating writes manual.chunks into hist (the same column the confirm wrote)
    const u = await undo(h, c.change);
    assert.equal(histOf(h, entry.id).manual ?? null, null, `still confirmed after Undo (kept ${u.kept})`);
  });

  test('A-H4 Undo of "looks right" leaves the charts saying confirmed (play_days.basis not re-rolled)', { todo: 'bug' }, async () => {
    const { entry } = await historyCopy(h, { ext: 'h4' });
    const before = h.db.prepare('SELECT DISTINCT basis FROM play_days WHERE entry_id = ?').all(entry.id).map((r) => r.basis);
    const c = await h.patch(`/entries/${entry.id}/history`, { confirm: true });
    await undo(h, c.change);
    const sess = [...new Set(inferred(h, entry.id).map((r) => basisOf(r.basis)))];
    const days = h.db.prepare('SELECT DISTINCT basis FROM play_days WHERE entry_id = ?').all(entry.id).map((r) => r.basis);
    // expected [4] (estimated, as before and as the sessions say); actual [3] (confirmed)
    assert.deepEqual(sess, before);
    assert.deepEqual(days, sess);
  });

  test('A-H5 Undo of deleting a synced game after a sync brought the copy back puts the old sessions on the new copy', { todo: 'bug' }, async () => {
    const { gameId, acc } = await historyCopy(h, { ext: 'h5', title: 'Fez' });
    const d = await h.call('DELETE', `/games/${gameId}?force=true`);
    assert.equal(d.status, 200);
    clock.advance(DAY);
    await report(h, acc.id, [{ id: 'h5', title: 'Fez', playtime_minutes: 1260, last_played_at: clock.now - HOUR }]);
    await undo(h, d.body.change);
    // expected: the copy's sessions add up to its 1260 minutes; actual 2122 (the deleted copy's 1200 of history joined the new copy, which reused its id)
    assertInvariants(h, 'after undoing a delete the sync had undone');
  });

  test('A-H6 only a last played date before 1995 crams the history into that one day (the rest undated)', { todo: 'bug' }, async () => {
    const g = await h.post('/games', { title: 'Super Metroid', merge: false, history: { minutes: 1200, last_played_at: iso(local(1994, 6, 30, 20)) } });
    const e = h.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(g.id);
    const rows = inferred(h, e.id);
    const days = h.db.prepare('SELECT COUNT(DISTINCT day) n FROM play_days WHERE entry_id = ?').get(e.id).n;
    // the same game last played in 1996 is spread over weeks; in 1994 the earliest bound becomes the end day itself
    // expected: all 1200 minutes dated over several days; actual: 600 on 1994-06-30, 600 undated
    assert.deepEqual(rows.filter((r) => r.kind === 'baseline').map((r) => r.minutes), [], `undated: ${JSON.stringify(rows.map((r) => [r.kind, r.minutes]))}`);
    assert.ok(days > 1, `charted on ${days} day(s)`);
  });

  test('A-H7 a period you typed that starts in 1970 loses its start: all of it lands on the last day', { todo: 'bug' }, async () => {
    const g = await h.post('/games', { title: 'Pong', merge: false, history: { minutes: 600, first_played_at: iso(local(1970, 3, 1, 12)), last_played_at: iso(local(1974, 12, 31, 20)), coarse: true } });
    const e = h.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(g.id);
    const years = h.db.prepare('SELECT DISTINCT substr(day, 1, 4) y FROM play_days WHERE entry_id = ? ORDER BY y').all(e.id).map((r) => r.y);
    // expected: spread evenly over 1970-1974; actual: ['1974'] (one day, 1974-12-31): realTime() drops your 1970 start as a placeholder
    assert.ok(years.length > 1, `charted in ${years}`);
  });
});
