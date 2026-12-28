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

test('a larger Switch file adds 66 minutes beyond the first file without replacing the account figure', async () => {
  clock.set(NOW);
  const h = await startApp();
  try {
    const id = account(h, 'nintendo');
    const report = playtime_minutes => h.post('/accounts/' + id + '/report', { games: [{ id: 'A', title: 'Roads', playtime_minutes }] });
    const load = playtime_minutes => h.post('/import', { games: [{ title: 'Roads', platform: 'Nintendo Switch', playtime_minutes }] });
    await report(556);
    await load(3350);
    await load(3416);
    await load(1000);
    await load(556);
    assert.equal(counted(h), 3416);
    const [q] = (await h.get('/same-play')).items;
    assert.deepEqual([q.imported_min, q.platform_min], [3416, 556]);
    clock.advance(DAY);
    await report(606);
    const game = await h.get('/games/' + q.game_id);
    assert.equal(game.entries.find(e => e.id === q.entry_id).same_play.platform_min, 606);
    assert.equal((await h.get('/same-play')).items[0].platform_min, 606);
    const changed = await h.post('/same-play', { entry_id: q.entry_id, answer: 'account' });
    assert.equal(counted(h), 606);
    await load(3416);
    assert.equal(counted(h), 606, 're-reading the file honors the answer');
    assert.deepEqual((await h.get('/same-play')).items, []);
    await h.post('/changes/' + changed.change.id + '/undo');
    assert.equal(counted(h), 3416);
    assertInvariants(h, 'after Undo');
  } finally { await h.close(); }
});

for (const answer of [null, 'most']) {
  test('catching up to accepted file hours preserves them without adding them twice, choice=' + answer, async () => {
    const { h, psn, entry } = await setup();
    try {
      if (answer) await h.post('/same-play', { entry_id: entry, answer });
      for (const minutes of [1200, 1200, 1200, 1300, 2940, 3030]) {
        clock.advance(DAY);
        await h.post('/accounts/' + psn + '/report', { games: [{ id: 'CUSA1', title: 'Bloodborne', playtime_minutes: minutes }] });
        assert.equal(counted(h), Math.max(3000, minutes));
        assertInvariants(h, 'reported ' + minutes);
      }
    } finally { await h.close(); }
  });
}

for (const first of ['most', 'separate', 'account']) {
  test('a stale Same play answer cannot change the saved ' + first + ' decision or add another copy', async () => {
    const { h, entry } = await setup();
    try {
      const saved = await h.post('/same-play', { entry_id: entry, answer: first });
      const total = counted(h);
      const rows = () => h.db.prepare('SELECT * FROM entries ORDER BY id').all();
      const before = rows();
      for (const answer of [first, 'separate', 'account', 'most']) {
        clock.advance(1000);
        const retry = await h.call('POST', '/same-play', { entry_id: entry, answer });
        assert.equal(counted(h), total, 'a repeat or second device changed the total');
        assert.equal(retry.status, 409, 'the user needs to refresh this question');
        assert.deepEqual(rows(), before);
      }
      await h.post('/changes/' + saved.change.id + '/undo');
      assert.equal(counted(h), 3000);
      assert.equal((await h.get('/same-play')).items.length, 1);
      await h.post('/same-play', { entry_id: entry, answer: 'separate' });
      assert.equal(counted(h), 4200);
      assertInvariants(h, 'after undo and a fresh choice');
    } finally { h.close(); }
  });
}

test('a larger file after keeping the most hours keeps the new floor across several reports', async () => {
  const { h, entry, psn } = await setup();
  try {
    await h.post('/same-play', { entry_id: entry, answer: 'most' });
    const load = playtime_minutes => h.post('/import', { games: [{ title: 'Bloodborne', platform: 'ps5', playtime_minutes }] });
    await load(3066);
    assert.equal(counted(h), 3066, 'the account still reports 1200');
    await load(4000);
    await load(3000);
    for (const minutes of [1200, 1200, 1200, 1300, 1800, 3920, 4100]) {
      clock.advance(DAY);
      await h.post('/accounts/' + psn + '/report', { games: [{ id: 'CUSA1', title: 'Bloodborne', playtime_minutes: minutes }] });
      assert.equal(counted(h), Math.max(4000, minutes), 'report of ' + minutes);
      assert.deepEqual((await h.get('/same-play')).items, []);
      assertInvariants(h, 'kept higher file');
    }
  } finally { h.close(); }
});

async function adjust(h, entry, minutes) {
  const row = h.db.prepare('SELECT * FROM entries WHERE id=?').get(entry);
  const actions = [{ type: 'hours', game: row.game_id, entry, expected: row.playtime_min, minutes }];
  const preview = await h.post('/librarian/apply?dry_run=true', { actions });
  await h.post('/librarian/apply', { actions, version: preview.version });
}

for (const delta of [-600, 600]) {
  test('after keeping the most a corrected total survives a repeat and a larger file, edit ' + delta, async () => {
    const { h, entry, psn } = await setup();
    try {
      await h.post('/same-play', { entry_id: entry, answer: 'most' });
      await adjust(h, entry, 3000 + delta);
      const load = playtime_minutes => h.post('/import', { games: [{ title: 'Bloodborne', platform: 'ps5', playtime_minutes }] });
      await load(3000);
      assert.equal(counted(h), 3000 + delta, 'same file');
      await load(3600);
      assert.equal(counted(h), 3600 + delta, 'larger file');
      for (const minutes of [1200, 1200, 1200, 3300, 3700]) {
        clock.advance(DAY);
        await h.post('/accounts/' + psn + '/report', { games: [{ id: 'CUSA1', title: 'Bloodborne', playtime_minutes: minutes }] });
        assert.equal(counted(h), Math.max(3600, minutes) + delta);
        assertInvariants(h, 'later play');
      }
    } finally { h.close(); }
  });

  for (const choice of ['most', 'account', 'separate']) {
    test('import into a corrected account counts the edit once, choice ' + choice + ', edit ' + delta, async () => {
      clock.set(NOW);
      const h = await startApp();
      try {
        const id = account(h, 'nintendo');
        const report = playtime_minutes => h.post('/accounts/' + id + '/report', { games: [{ id: 'A', title: 'Roads', playtime_minutes }] });
        const load = playtime_minutes => h.post('/import', { games: [{ title: 'Roads', platform: 'Nintendo Switch', playtime_minutes }] });
        await report(1200);
        const entry = h.db.prepare('SELECT id FROM entries WHERE account_id=?').get(id).id;
        await adjust(h, entry, 1200 + delta);
        await load(1200);
        assert.equal(counted(h), 1200 + delta, 'file repeats original account');
        assert.deepEqual((await h.get('/same-play')).items, [], 'no false overlap');
        await load(3000);
        assert.equal(counted(h), 3000 + delta, 'higher file');
        clock.advance(DAY);
        await report(1260);
        const [q] = (await h.get('/same-play')).items;
        assert.deepEqual([q.platform_min, q.imported_min], [1260, 3000]);
        const saved = await h.post('/same-play', { entry_id: entry, answer: choice });
        const expected = choice === 'most' ? 3000 : choice === 'account' ? 1260 : 4260;
        assert.equal(counted(h), expected + delta);
        assertInvariants(h, choice);
        await h.post('/changes/' + saved.change.id + '/undo');
        assert.equal(counted(h), 3000 + delta);
        assertInvariants(h, 'undo');
      } finally { h.close(); }
    });
  }
}

for (const delta of [-600, 600]) {
  for (const choice of ['matching', 'account', 'most', 'separate']) {
    test('linking after a corrected file preserves the right copy, ' + choice + ', edit ' + delta, async () => {
      clock.set(NOW);
      const h = await startApp();
      try {
        const load = () => h.post('/import', { games: [{ title: 'Roads', platform: 'Nintendo Switch', playtime_minutes: 3000 }] });
        await load();
        await adjust(h, h.db.prepare('SELECT id FROM entries').get().id, 3000 + delta);
        const id = account(h, 'nintendo');
        const report = playtime_minutes => h.post('/accounts/' + id + '/report', { games: [{ id: 'A', title: 'Roads', playtime_minutes }] });
        const reported = choice === 'matching' ? 3000 : 1200;
        await report(reported);
        assert.equal(counted(h), 3000 + delta);
        const questions = (await h.get('/same-play')).items;
        if (choice === 'matching') assert.deepEqual(questions, []);
        else {
          assert.equal(questions.length, 1);
          await h.post('/same-play', { entry_id: questions[0].entry_id, answer: choice });
        }
        const expected = choice === 'account' ? 1200 : (choice === 'separate' ? 4200 : 3000) + delta;
        assert.equal(counted(h), expected);
        await load();
        assert.equal(counted(h), expected, 'replaying the original');
        clock.advance(DAY);
        await report(reported + 90);
        assert.equal(counted(h), expected + (choice === 'most' ? 0 : 90), 'fresh play');
        assertInvariants(h, 'after linking');
      } finally { h.close(); }
    });
  }
}

for (const change of ['account', 'file']) {
  test('a Same play preview must be reviewed again when the ' + change + ' changes', async () => {
    const { h, entry, psn } = await setup();
    try {
      const [first] = (await h.get('/same-play')).items;
      const game = await h.get('/games/' + first.game_id);
      const version = game.entries.find(e => e.id === entry).same_play_review?.version;
      const body = { entry_id: entry, answer: 'separate', expected: version };
      const preview = await h.post('/same-play?dry_run=true', body);
      assert.equal(preview.effect.games[0].after.minutes, 4200);
      clock.advance(DAY);
      if (change === 'file') await h.post('/import', { games: [{ title: 'Bloodborne', platform: 'ps5', playtime_minutes: 3900 }] });
      else await h.post('/accounts/' + psn + '/report', { games: [{ id: 'CUSA1', title: 'Bloodborne', playtime_minutes: 1800 }] });
      const before = counted(h);
      const stale = await h.call('POST', '/same-play', body);
      assert.equal(stale.status, 409, 'preview promised 4200 but stale answer yielded ' + counted(h));
      assert.equal(counted(h), before);
      assert.equal((await h.call('POST', '/same-play?dry_run=true', body)).status, 409);
      const [fresh] = (await h.get('/same-play')).items;
      assert.notEqual(version, fresh.review.version);
      await h.post('/same-play', { ...body, expected: fresh.review.version });
      assert.equal(counted(h), change === 'file' ? 5100 : 4800);
      assertInvariants(h, 'refreshed answer');
    } finally { h.close(); }
  });
}

test('an excluded copy cannot put hours back through an old overlap question', async () => {
  const { h, entry } = await setup();
  try {
    const [q] = (await h.get('/same-play')).items;
    const exclude = excluded => h.ok('PATCH', '/entries/' + entry, { excluded });
    await exclude(true);
    assert.equal(counted(h), 0);
    const stale = await h.call('POST', '/same-play', { entry_id: entry, answer: 'separate' });
    assert.equal(counted(h), 0, 'an excluded copy must stay out of the total');
    assert.equal(stale.status, 409);
    assert.deepEqual((await h.get('/same-play')).items, []);
    assert.equal((await h.get('/games/' + q.game_id)).entries[0].same_play, null);
    await exclude(false);
    assert.equal(counted(h), 3000);
    assert.equal((await h.get('/same-play')).items.length, 1);
    assertInvariants(h, 'included again');
  } finally { h.close(); }
});

for (const edited of ['account', 'file']) {
  for (const delta of [-617, 617]) {
    test('the totals offered for a correction on the ' + edited + ' match all three previews, ' + delta, async () => {
      clock.set(NOW);
      const h = await startApp();
      try {
        const id = account(h, 'nintendo');
        const report = () => h.post('/accounts/' + id + '/report', { games: [{ id: 'A', title: 'Roads', playtime_minutes: 1200 }] });
        const load = () => h.post('/import', { games: [{ title: 'Roads', platform: 'Nintendo Switch', playtime_minutes: 3000 }] });
        await (edited === 'account' ? report() : load());
        const row = h.db.prepare('SELECT * FROM entries').get();
        await adjust(h, row.id, row.playtime_min + delta);
        await (edited === 'account' ? load() : report());
        const [q] = (await h.get('/same-play')).items;
        const review = (await h.get('/games/' + q.game_id)).entries[0].same_play_review;
        assert.deepEqual(review, q.review);
        assert.equal(review.account_min, 1200 + (edited === 'account' ? delta : 0));
        assert.equal(review.file_min, 3000 + (edited === 'file' ? delta : 0));
        assert.equal(review.keep_min, 3000 + delta);
        for (const [answer, minutes] of [['most', review.keep_min], ['account', review.account_min], ['separate', review.account_min + review.file_min]]) {
          const result = await h.post('/same-play?dry_run=true', { entry_id: q.entry_id, expected: review.version, answer });
          assert.equal(result.effect.games[0]?.after?.minutes ?? counted(h), minutes);
          assert.equal(counted(h), 3000 + delta);
        }
      } finally { h.close(); }
    });
  }
}

// An account that lists a game with no time has no figure of its own, so a file's time for it stands,
// whichever of the two arrived first (found by the play-history rules, seed 20).
for (const minutes of [12, 40, 300]) {
  test(`a file's ${minutes} minutes of a game the account lists with no time count, whichever came first`, async () => {
    const totals = [];
    for (const order of ['file first', 'account first']) {
      clock.set(NOW);
      const h = await startApp();
      try {
        const steam = account(h, 'steam');
        const file = () => h.post('/import', { games: [{ title: 'Celeste', platform: 'PC', playtime_minutes: minutes }] });
        const report = (m) => h.post(`/accounts/${steam}/report`, { games: [{ id: '504230', title: 'Celeste', playtime_minutes: m }] });
        if (order === 'file first') { await file(); await report(0); } else { await report(0); await file(); }
        assert.deepEqual(h.db.prepare('SELECT account_id, playtime_min, excluded FROM entries').all().map((e) => ({ ...e })), [{ account_id: steam, playtime_min: minutes, excluded: 0 }], order);
        assertInvariants(h, order);
        // the same file again adds nothing, and the account's own play later counts on from it
        await file();
        assert.equal(counted(h), minutes, `${order}: the file again`);
        clock.advance(DAY);
        await report(minutes + 90);
        assert.equal(counted(h), minutes + 90, `${order}: the account played on`);
        assertInvariants(h, `${order}, played on`);
        totals.push(counted(h));
      } finally { h.close(); }
    }
    assert.equal(totals[0], totals[1]);
  });
}

test('a file within rounding of what the account reports still adds nothing', async () => {
  clock.set(NOW);
  const h = await startApp();
  try {
    const steam = account(h, 'steam');
    await h.post(`/accounts/${steam}/report`, { games: [{ id: '504230', title: 'Celeste', playtime_minutes: 5 }] });
    await h.post('/import', { games: [{ title: 'Celeste', platform: 'PC', playtime_minutes: 12 }] });
    assert.equal(counted(h), 5);
  } finally { h.close(); }
});
