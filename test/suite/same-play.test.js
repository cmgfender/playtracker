// "Same play?": a file and an account gave different hours for one copy. The most counts until you
// answer; each answer is a fix (previewed, undoable), and the question goes away once answered.
process.env.TZ = 'America/New_York';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, clock, guardNetwork, restoreNetwork, local, startApp, assertInvariants } from './helpers/sessions-stats-harness.js';

const NOW = local(2026, 12, 7, 15, 0);
before(() => { guardNetwork(); clock.install(NOW); });
after(() => { clock.uninstall(); restoreNetwork(); });

const account = (h, platform, name = platform) => Number(h.db.prepare('INSERT INTO accounts(platform, name, created_at, enabled) VALUES (?, ?, ?, 0)').run(platform, name, NOW - 400 * DAY).lastInsertRowid);
const counted = (h) => h.db.prepare('SELECT COALESCE(SUM(playtime_min), 0) m FROM entries WHERE excluded = 0').get().m;

async function setup() {
  clock.set(NOW);
  const h = await startApp();
  // GameTrack said 50 h on PS5; the PSN account, linked later, says 20 h
  await h.post('/import', { games: [{ title: 'Bloodborne', platform: 'ps5', playtime_minutes: 3000 }] });
  const psn = account(h, 'psn');
  await h.post(`/accounts/${psn}/report`, { games: [{ id: 'CUSA1', title: 'Bloodborne', playtime_minutes: 1200 }] });
  const e = h.db.prepare('SELECT id FROM entries WHERE account_id = ?').get(psn);
  return { h, psn, entry: e.id };
}

test('the most counts and the question is listed, on the game page too', async () => {
  const { h, entry } = await setup();
  try {
    assert.equal(counted(h), 3000);
    const q = await h.get('/same-play');
    assert.deepEqual(q.items.map((x) => [x.entry_id, x.imported_min, x.platform_min, x.counted_min]), [[entry, 3000, 1200, 3000]]);
    const g = await h.get(`/games/${q.items[0].game_id}`);
    assert.deepEqual(g.entries.find((x) => x.id === entry).same_play, { imported_min: 3000, platform_min: 1200, from: 'ps5' });
    assertInvariants(h, 'counted the most');
  } finally { h.close(); }
});

test('"the account is right": its own hours count; previewed first; undo puts the most back', async () => {
  const { h, entry } = await setup();
  try {
    const p = await h.post('/same-play?dry_run=true', { entry_id: entry, answer: 'account' });
    assert.deepEqual([p.effect.total.before, p.effect.total.after], [3000, 1200]);
    assert.equal(counted(h), 3000, 'a preview changes nothing');
    const r = await h.post('/same-play', { entry_id: entry, answer: 'account' });
    assert.equal(counted(h), 1200);
    assert.deepEqual((await h.get('/same-play')).items, [], 'answered: not asked again');
    assertInvariants(h, 'account');
    await h.post(`/changes/${r.change.id}/undo`);
    assert.equal(counted(h), 3000);
    assert.equal((await h.get('/same-play')).items.length, 1, 'the question is back');
    assertInvariants(h, 'undone');
  } finally { h.close(); }
});

test('"two different plays": both count, the file\'s as a copy of its own', async () => {
  const { h, entry } = await setup();
  try {
    await h.post('/same-play', { entry_id: entry, answer: 'separate' });
    assert.equal(counted(h), 4200);
    assert.deepEqual(h.db.prepare('SELECT platform, playtime_min FROM entries ORDER BY id').all().map((x) => [x.platform, x.playtime_min]), [['psn', 1200], ['ps5', 3000]]);
    assertInvariants(h, 'separate');
  } finally { h.close(); }
});

test('"the file is right": the most keeps counting, and the next report above it is new play', async () => {
  const { h, psn, entry } = await setup();
  try {
    await h.post('/same-play', { entry_id: entry, answer: 'most' });
    assert.equal(counted(h), 3000);
    assert.deepEqual((await h.get('/same-play')).items, []);
    clock.advance(DAY);
    await h.post(`/accounts/${psn}/report`, { games: [{ id: 'CUSA1', title: 'Bloodborne', playtime_minutes: 1300 }] });
    assert.equal(counted(h), 3000, 'the account still below the most: nothing new');
    assertInvariants(h, 'most');
  } finally { h.close(); }
});

test('a file within rounding of the account (15 h for 14 h 40 min) is the account\'s number, and nothing is asked', async () => {
  clock.set(NOW);
  const h = await startApp();
  try {
    const steam = account(h, 'steam');
    await h.post(`/accounts/${steam}/report`, { games: [{ id: '620', title: 'Portal 2', playtime_minutes: 880 }] });
    await h.post('/import', { games: [{ title: 'Portal 2', platform: 'pc', playtime_hours: 15 }] });
    assert.equal(counted(h), 880);
    assert.deepEqual((await h.get('/same-play')).items, []);
  } finally { h.close(); }
});
