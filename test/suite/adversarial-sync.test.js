// Adversarial review of how play time gets counted (sync.report, imports, titles). Each test is a
// minimal reproduction of one suspected bug, named "A-S<n> <bug>". A test marked { todo: 'bug' }
// fails today for the reason in its name (so the suite stays green until the bug is fixed).
// Black box through the HTTP API; accounts of real platforms are inserted directly and reports pushed.
process.env.TZ = 'America/New_York';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MIN, HOUR, DAY, clock, guardNetwork, restoreNetwork, local, startApp } from './helpers/sessions-stats-harness.js';

const NOW = local(2026, 12, 7, 15, 0);
before(() => { guardNetwork(); clock.install(NOW); });
after(() => { clock.uninstall(); restoreNetwork(); });

const fresh = async () => { clock.set(NOW); return startApp(); };
const account = (h, platform, name = platform) => Number(h.db.prepare('INSERT INTO accounts(platform, name, created_at, enabled) VALUES (?, ?, ?, 0)').run(platform, name, NOW - 400 * DAY).lastInsertRowid);
const report = (h, acc, games) => h.post(`/accounts/${acc}/report`, { games });
const iso = (t) => new Date(t).toISOString();
/** A game's counted total (sum of its non-excluded copies). */
const total = (h, title) => h.db.prepare(`SELECT COALESCE(SUM(e.playtime_min), 0) m FROM entries e JOIN games g ON g.id = e.game_id
  WHERE g.norm_title = (SELECT norm_title FROM games WHERE title = ?) AND e.excluded = 0`).get(title).m;
const gamesNamed = (h, ...titles) => h.db.prepare(`SELECT DISTINCT game_id FROM entries WHERE title IN (${titles.map(() => '?').join(',')})`).all(...titles).map((r) => r.game_id);
const playMin = (h, extId) => h.db.prepare("SELECT COALESCE(SUM(s.minutes), 0) m FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.ext_id = ? AND s.kind = 'play'").get(extId).m;
const doubles = async (h) => (await h.get('/duplicates')).double_counted;

test('A-S1 a first report of 0 minutes (an empty stat) makes the whole lifetime count as tracked play on the next sync', { todo: 'bug' }, async () => {
  const h = await fresh();
  try {
    const psn = account(h, 'psn');
    await report(h, psn, [{ id: 'A', title: 'Alpha', playtime_minutes: 600 }, { id: 'B', title: 'Bravo', playtime_minutes: 0 }]);
    clock.advance(DAY);
    // Bravo's stat comes back: 50 h it had all along; nothing says it was played since yesterday
    await report(h, psn, [{ id: 'A', title: 'Alpha', playtime_minutes: 600 }, { id: 'B', title: 'Bravo', playtime_minutes: 3000, last_played_at: iso(NOW - 200 * DAY) }]);
    assert.equal(playMin(h, 'B'), 0, 'pre-tracking time is history, never tracked play today');
  } finally { h.close(); }
});

test('A-S2 adopting an imported copy lowers the game total (the platform total replaces a larger imported one)', { todo: 'bug' }, async () => {
  const h = await fresh();
  try {
    await h.post('/import', { games: [{ title: 'Bloodborne', platform: 'psn', playtime_minutes: 3000 }] });
    assert.equal(total(h, 'Bloodborne'), 3000);
    const psn = account(h, 'psn');
    await report(h, psn, [{ id: 'CUSA1', title: 'Bloodborne', playtime_minutes: 1200 }]);
    assert.ok(total(h, 'Bloodborne') >= 3000, `reported totals never go down: was 3000, now ${total(h, 'Bloodborne')}`);
  } finally { h.close(); }
});

test('A-S3 an imported Switch copy is never adopted by the Nintendo account: the same play is counted twice, unasked', { todo: 'bug' }, async () => {
  const h = await fresh();
  try {
    await h.post('/import', { games: [{ title: 'Zelda: Tears of the Kingdom', platform: 'switch', playtime_minutes: 6000 }] });
    const nin = account(h, 'nintendo');
    await report(h, nin, [{ id: '0100F2C0115B6000', title: 'Zelda: Tears of the Kingdom', playtime_minutes: 6600 }]);
    const t = total(h, 'Zelda: Tears of the Kingdom');
    const d = await doubles(h);
    assert.ok(t <= 6600 || d.length > 0, `counted ${t} min (6000 imported + 6600 synced) and no double count was raised (${d.length})`);
  } finally { h.close(); }
});

test('A-S4 a Vestigo -> Yamtrack -> Vestigo round trip doubles a game played on two platforms', { todo: 'bug' }, async () => {
  const h = await fresh();
  try {
    const steam = account(h, 'steam');
    const psn = account(h, 'psn');
    await report(h, steam, [{ id: '1145360', title: 'Hades', playtime_minutes: 600 }]);
    await report(h, psn, [{ id: 'CUSA2', title: 'Hades', playtime_minutes: 400 }]);
    assert.equal(total(h, 'Hades'), 1000);
    const res = await fetch(`${h.base}/api/v1/export/yamtrack`);
    const csv = await res.text();
    await h.ok('POST', '/import/yamtrack', { csv });
    const t = total(h, 'Hades');
    const d = await doubles(h);
    assert.ok(t === 1000 || d.length > 0, `counted ${t} min after importing back what Vestigo sent (1000), no double count raised (${d.length})`);
  } finally { h.close(); }
});

test('A-S5 an import row for another PSN account is swallowed by the synced account that has the title: its hours vanish', { todo: 'bug' }, async () => {
  const h = await fresh();
  try {
    const alice = account(h, 'psn', 'Alice');
    await report(h, alice, [{ id: 'CUSA3', title: 'Ghost of Tsushima', playtime_minutes: 600 }]);
    await h.post('/import', { games: [{ title: 'Ghost of Tsushima', platform: 'psn', account: 'Bob', playtime_minutes: 3000 }] });
    assert.equal(total(h, 'Ghost of Tsushima'), 3600, "Bob's 50 h are a copy of their own");
  } finally { h.close(); }
});

test('A-S6 "Mega Man X" and "Mega Man 10" are made one game (roman X read as 10)', { todo: 'bug' }, async () => {
  const h = await fresh();
  try {
    const steam = account(h, 'steam');
    await report(h, steam, [{ id: '1', title: 'Mega Man X', playtime_minutes: 300 }, { id: '2', title: 'Mega Man 10', playtime_minutes: 200 }]);
    const ids = gamesNamed(h, 'Mega Man X', 'Mega Man 10');
    assert.equal(ids.length, 2, `two different games, got game ids ${JSON.stringify(ids)}`);
  } finally { h.close(); }
});

test('A-S7 the 2007 remake "Tomb Raider: Anniversary" folds into "Tomb Raider" ("Anniversary" stripped as an edition)', { todo: 'bug' }, async () => {
  const h = await fresh();
  try {
    const steam = account(h, 'steam');
    await report(h, steam, [{ id: '8000', title: 'Tomb Raider: Anniversary', playtime_minutes: 300 }, { id: '203160', title: 'Tomb Raider', playtime_minutes: 900 }]);
    const ids = gamesNamed(h, 'Tomb Raider: Anniversary', 'Tomb Raider');
    assert.equal(ids.length, 2, `a remake is a game of its own, got game ids ${JSON.stringify(ids)}`);
  } finally { h.close(); }
});

test('A-S8 an unplayed (0 min) copy on the platform adopts the imported copy and wipes its hours', { todo: 'bug' }, async () => {
  const h = await fresh();
  try {
    await h.post('/import', { games: [{ title: 'Halo 3', platform: 'xbox', playtime_minutes: 2400, last_played: iso(NOW - 3000 * DAY) }] });
    assert.equal(total(h, 'Halo 3'), 2400);
    const xbox = account(h, 'xbox');
    // Xbox lists the 360 title with no time (it reports none for 360 games)
    await report(h, xbox, [{ id: '4D5307E6', title: 'Halo 3', playtime_minutes: 0 }]);
    assert.equal(total(h, 'Halo 3'), 2400, 'the imported 40 h are still counted');
  } finally { h.close(); }
});

test('A-S9 the first PSN account linked takes the copies a restore filed under another PSN account (not linked yet)', { todo: 'bug' }, async () => {
  const h = await fresh();
  try {
    const t0 = NOW - 30 * DAY;
    await h.post('/import', { games: [{ title: 'Returnal', platform: 'psn', account: 'Bob', playtime_minutes: 1000, sessions: [{ started_at: iso(t0), minutes: 300 }] }] });
    const alice = account(h, 'psn', 'Alice');
    await report(h, alice, [{ id: 'PPSA1', title: 'Returnal', playtime_minutes: 2000 }]);
    const bob = account(h, 'psn', 'Bob');
    await report(h, bob, [{ id: 'PPSA1', title: 'Returnal', playtime_minutes: 1000 }]);
    const onAlice = h.db.prepare("SELECT COALESCE(SUM(s.minutes), 0) m FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.account_id = ? AND s.kind = 'play'").get(alice).m;
    const onBob = h.db.prepare("SELECT COALESCE(SUM(s.minutes), 0) m FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.account_id = ? AND s.kind = 'play'").get(bob).m;
    assert.deepEqual({ onAlice, onBob }, { onAlice: 0, onBob: 300 }, "Bob's tracked session belongs to Bob's copy");
  } finally { h.close(); }
});

test('A-S10 an existing title whose delta was last played 200 days ago becomes tracked play in today\'s window', { todo: 'bug' }, async () => {
  const h = await fresh();
  try {
    const psn = account(h, 'psn');
    await report(h, psn, [{ id: 'C', title: 'Charlie', playtime_minutes: 600, last_played_at: iso(NOW - 300 * DAY) }]);
    clock.advance(DAY);
    // the platform adds 40 h of old play (offline play uploaded late) and says it was last played 200 days ago
    await report(h, psn, [{ id: 'C', title: 'Charlie', playtime_minutes: 3000, last_played_at: iso(NOW - 200 * DAY) }]);
    const recent = h.db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE kind = 'play' AND COALESCE(started_at, window_start) >= ?").get(NOW - 2 * DAY).m;
    assert.equal(recent, 0, 'nothing was played since the last sync');
  } finally { h.close(); }
});

test('A-S11 a platform-less import joins a synced copy when imported after it, but is counted again when the account is linked after it', { todo: 'bug' }, async () => {
  const h = await fresh();
  try {
    // sync, then import: the file's row joins the synced copy
    const a = await fresh();
    try {
      const s = account(a, 'steam');
      await report(a, s, [{ id: '413150', title: 'Stardew Valley', playtime_minutes: 1100 }]);
      await a.post('/import', { games: [{ title: 'Stardew Valley', playtime_minutes: 1000 }] });
      assert.equal(total(a, 'Stardew Valley'), 1100);
    } finally { a.close(); }
    // import, then sync: the same two facts in the other order
    await h.post('/import', { games: [{ title: 'Stardew Valley', playtime_minutes: 1000 }] });
    const steam = account(h, 'steam');
    await report(h, steam, [{ id: '413150', title: 'Stardew Valley', playtime_minutes: 1100 }]);
    const t = total(h, 'Stardew Valley');
    const d = await doubles(h);
    assert.ok(t === 1100 || d.length > 0, `counted ${t} min (1000 imported + 1100 synced), no double count raised (${d.length})`);
  } finally { h.close(); }
});

test('A-S12 after you split a wrongly merged copy into its own game, the next copy of it synced lands back in the wrong game', { todo: 'bug' }, async () => {
  const h = await fresh();
  try {
    const steam = account(h, 'steam');
    await report(h, steam, [{ id: '203160', title: 'Tomb Raider', playtime_minutes: 900 }, { id: '8000', title: 'Tomb Raider: Anniversary', playtime_minutes: 300 }]);
    const anniv = h.db.prepare("SELECT id FROM entries WHERE ext_id = '8000'").get().id;
    const split = await h.post(`/entries/${anniv}/split`);
    const annivGame = split.id ?? h.db.prepare('SELECT game_id FROM entries WHERE id = ?').get(anniv).game_id;
    const psn = account(h, 'psn');
    await report(h, psn, [{ id: 'NPUB1', title: 'Tomb Raider: Anniversary', playtime_minutes: 200 }]);
    const g = h.db.prepare("SELECT game_id FROM entries WHERE ext_id = 'NPUB1'").get().game_id;
    const tr2013 = h.db.prepare("SELECT game_id FROM entries WHERE ext_id = '203160'").get().game_id;
    assert.notEqual(g, tr2013, 'the PSN copy of the remake must not join Tomb Raider (2013), which you split it from');
    assert.equal(g, annivGame);
  } finally { h.close(); }
});
