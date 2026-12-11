// Steam and a status switched on the iPhone (iCloud mode): presence only while the app is open, a
// sync as it opens, the game left running when the app goes away. Steam stamps "last played" at
// launch, so a finish marked right after the play is dated by that launch once the sync knows it.
// The rules: test/suite/status-switch.test.js.
import './helpers/steam-sync-tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, HOUR, local, clock, installFetch, restoreFetch, useExternal, FakeSteam, startApp, totalsMismatch } from './helpers/steam-sync-harness.js';
import { statusDisagreements, minutesOf } from './helpers/status-checks.js';

before(() => { clock.install(); installFetch(); });
after(() => { restoreFetch(); clock.restore(); });
const PORTAL = 620;

async function steam() {
  clock.set(local(2026, 11, 2, 9));
  const s = new FakeSteam(); useExternal(s);
  s.game(PORTAL, { name: 'Portal 2', playtime_forever: 600, rtime_last_played: Math.floor((Date.now() - 9 * DAY) / 1000) });
  const h = await startApp();
  const acc = await h.link();
  const gid = h.db.prepare('SELECT game_id FROM entries WHERE ext_id = ?').get(String(PORTAL)).game_id;
  const get = async (p) => { const r = await h.api.get(p); assert.equal(r.status, 200, `${p}: ${r.text}`); return r.body; };
  const status = async (st, extra = {}) => { const r = await h.api.patch(`/games/${gid}`, { status: st, ...extra }); assert.equal(r.status, 200, r.text); return r.body; };
  const beaten = async () => (await get(`/games/${gid}`)).dates;
  const check = async (label) => {
    await get('/health');
    assert.deepEqual(totalsMismatch(h.db), [], `${label}: totals`);
    assert.deepEqual(await statusDisagreements(h.db, get, { years: [2026] }), [], label);
  };
  return { s, h, acc, gid, get, status, beaten, check };
}

test('Steam: played 8-10 PM, marked Beaten at 10:05 before the app\'s sync - dated that evening once the sync runs', async () => {
  const { s, h, acc, gid, status, beaten, check } = await steam();
  try {
    s.play(PORTAL, { start: local(2026, 11, 12, 20), minutes: 120 });
    clock.set(local(2026, 11, 12, 22, 5));
    const r = await status('beaten');
    assert.equal(r.stamped, 'beaten_on');
    assert.equal((await beaten()).beaten.on, '2026-10-24', 'what was known then: the last play Steam had reported');
    await h.syncNow(acc.id);
    assert.equal((await beaten()).beaten.on, '2026-11-12');
    await check('restamped');
  } finally { await h.close(); }
});

test('Steam: the app open while you play (presence), marked Beaten mid-game, app closed, back two days later', async () => {
  const { s, h, acc, gid, status, beaten, check } = await steam();
  try {
    // app open from 8 PM: presence sees Portal 2 running
    for (let t = local(2026, 11, 3, 20); t <= local(2026, 11, 3, 21); t += 5 * 60_000) {
      clock.set(t); s.setPlaying(PORTAL, 'Portal 2'); await h.poll(acc.id);
    }
    await status('beaten');
    assert.equal((await beaten()).beaten.on, '2026-11-03', 'dated to the play the app is watching');
    // app closed (iOS suspends it): the game keeps running, nobody polls; Steam credits it later
    s.play(PORTAL, { start: local(2026, 11, 3, 20), minutes: 150 });
    s.setPlaying(null);
    s.play(PORTAL, { start: local(2026, 11, 4, 19), minutes: 60 });
    clock.set(local(2026, 11, 5, 9));
    const mins = minutesOf(h.db)[gid];
    await h.syncNow(acc.id); await h.poll(acc.id);
    assert.equal(minutesOf(h.db)[gid], mins + 210, 'every minute counted');
    assert.equal((await beaten()).beaten.on, '2026-11-03', 'the post-game on the 4th does not move it');
    // a replay, then 100%
    await status('playing');
    s.play(PORTAL, { start: local(2026, 11, 6, 20), minutes: 90 });
    clock.set(local(2026, 11, 7, 9)); await h.syncNow(acc.id);
    const c = await status('completed');
    assert.equal(c.stamped, 'completed_on');
    assert.equal((await beaten()).completed.on, '2026-11-06');
    await check('completed after replay');
  } finally { await h.close(); }
});
