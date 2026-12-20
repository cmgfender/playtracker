// Launch check, Dec 2026 (DIAG-5): Xbox's title history lists every program the Xbox app or Game Bar
// saw launched on a PC - Steam games included. Proved on a real library: 88 of the 114 most recent
// titles answered the playtime stat request with no stat (a request each out of the hour's 150), and
// Steam games such as Half-Life: Alyx had an Xbox copy of 0 minutes beside their Steam copy.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, FakeXbl, clock, T0, DAY } from './suite/helpers/xbox-sync-harness.js';
import { pcProgram } from '../src/providers/xbox.js';
import { findOrCreateGame } from '../src/services/library.js';

const program = (name, lastPlayed) => ({ name, lastPlayed, minutes: null, pfn: null, devices: ['Win32'], achievements: [] });

test('pcProgram: Win32 only, no Store package, no achievements', () => {
  assert.equal(pcProgram({ pfn: null, devices: ['Win32'], achievement: { currentAchievements: 0, totalAchievements: 0, totalGamerscore: 0 } }), true);
  assert.equal(pcProgram({ pfn: null, devices: ['Win32'] }), true, 'no achievement block at all');
  assert.equal(pcProgram({ pfn: 'Microsoft.Halo_8wekyb3d8bbwe', devices: ['Win32'] }), false, 'a Store package is a title');
  assert.equal(pcProgram({ pfn: null, devices: ['PC', 'XboxOne', 'XboxSeries'] }), false, 'a console title');
  assert.equal(pcProgram({ pfn: null, devices: ['Win32'], achievement: { totalAchievements: 31, totalGamerscore: 1000 } }), false, 'achievements make it a title');
  assert.equal(pcProgram({ pfn: null, devices: [] }), false, 'no devices says nothing');
});

test('Xbox: PC programs cost no stat request; one the library has on Steam is not an Xbox copy', async () => {
  const h = await setup();
  try {
    const x = new FakeXbl();
    x.title('100', { name: 'Halo Infinite', lastPlayed: T0 - 30 * DAY, minutes: 600 });
    x.title('200', program('Balatro', T0 - 2 * DAY));
    x.title('300', program('Dolphin', T0 - 3 * DAY));
    x.title('400', { name: 'Pentiment', lastPlayed: T0 - 4 * DAY, minutes: 50, devices: ['PC'] }); // a Store title on PC (pfn set)
    const acc = await h.link(x);
    const statCalls = () => x.calls.filter((c) => c.ep === 'stats').map((c) => c.titleId).sort();

    // no Steam copy yet: the programs become Xbox entries without playtime (tracked from presence), no stat asked
    await h.sync(acc.id);
    assert.deepEqual(statCalls(), ['100', '400'], 'a stat is asked only for titles that can have one');
    assert.equal(h.entry(acc.id, '100').playtime_min, 600);
    assert.equal(h.entry(acc.id, '400').playtime_min, 50);
    assert.equal(h.entry(acc.id, '200').playtime_min, 0);
    assert.ok(h.entry(acc.id, '300'), 'a PC game not on Steam is kept (presence tracks it)');
    let info = JSON.parse(h.lastSync(acc.id).details).info;
    assert.equal(info.pc_programs, 2);
    assert.equal(info.missing_minutes, 0, 'programs are not "titles without a stat"');
    assert.equal(info.steam_echoes, undefined);

    // the library gets Steam's own Balatro
    const r = await h.post('/accounts', { platform: 'steam', name: 'Steam', config: { api_key: 'k'.repeat(32), steam_id: '76561198000000000' }, sync: false });
    assert.equal(r.status, 200, r.text);
    const steamId = r.body.id;
    const gameId = findOrCreateGame(h.db, { title: 'Balatro' }, { now: clock.now() });
    h.db.prepare(`INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, last_played_at, first_seen_at, last_synced_at, meta)
      VALUES (?, ?, 'steam', '2379780', 'Balatro', 391, ?, ?, ?, '{}')`).run(steamId, gameId, T0 - 2 * DAY, T0, T0);

    clock.advance(DAY);
    x.calls.length = 0;
    await h.sync(acc.id);
    assert.deepEqual(statCalls(), [], 'nothing changed: no stat asked');
    info = JSON.parse(h.lastSync(acc.id).details).info;
    assert.equal(info.steam_echoes, 1);
    assert.equal(info.pc_programs, 1);
    assert.equal(h.entry(acc.id, '200'), undefined, "Steam's Balatro: the Xbox copy from the first import held nothing of its own and is removed");
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM entries WHERE game_id = ?').get(gameId).n, 1, 'the Steam copy stays');
    assert.equal(info.steam_echoes_removed, 1);
    assert.equal(h.entry(acc.id, '300').missing_since, null, 'Dolphin stays');
    assert.equal(h.entry(acc.id, '100').missing_since, null);
    const sync = h.lastSync(acc.id);
    assert.equal(sync.status, 'ok');

    // an echo copy with a play of its own (logged by hand, or seen live) is kept and listed as gone
    x.title('600', program('Timberborn', clock.now() - DAY));
    clock.advance(DAY);
    await h.sync(acc.id);
    const tb = h.entry(acc.id, '600');
    assert.ok(tb, 'no Steam copy yet: an Xbox entry');
    h.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, created_at, confidence) VALUES (?, 'manual', 'play', 30, ?, ?, ?, ?, ?, 'exact')").run(tb.id, clock.now() - DAY, clock.now() - DAY + 1_800_000, clock.now() - DAY, clock.now() - DAY + 1_800_000, clock.now());
    const g3 = findOrCreateGame(h.db, { title: 'Timberborn' }, { now: clock.now() });
    h.db.prepare(`INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, last_played_at, first_seen_at, last_synced_at, meta)
      VALUES (?, ?, 'steam', '1062090', 'Timberborn', 120, ?, ?, ?, '{}')`).run(steamId, g3, clock.now() - DAY, T0, T0);
    clock.advance(DAY);
    await h.sync(acc.id);
    assert.ok(h.entry(acc.id, '600'), 'a copy with a play of its own is not removed');
    assert.ok(h.entry(acc.id, '600').missing_since, 'it is listed as gone for the Librarian');
    info = JSON.parse(h.lastSync(acc.id).details).info;
    assert.equal(info.steam_echoes_removed, undefined);

    // a program first seen while Steam already has the game never becomes an Xbox entry
    x.title('500', program('Half-Life: Alyx', clock.now() - DAY));
    const g2 = findOrCreateGame(h.db, { title: 'Half-Life: Alyx' }, { now: clock.now() });
    h.db.prepare(`INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, last_played_at, first_seen_at, last_synced_at, meta)
      VALUES (?, ?, 'steam', '546560', 'Half-Life: Alyx', 23, ?, ?, ?, '{}')`).run(steamId, g2, clock.now() - DAY, T0, T0);
    clock.advance(DAY);
    await h.sync(acc.id);
    assert.equal(h.entry(acc.id, '500'), undefined, 'no Xbox copy of a Steam game');
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM entries WHERE game_id = ?').get(g2).n, 1);
    info = JSON.parse(h.lastSync(acc.id).details).info;
    assert.equal(info.steam_echoes, 3);
  } finally { await h.close(); }
});

async function addSteam(h, title, minutes = 90) {
  const r = await h.post('/accounts', { platform: 'steam', name: 'Steam', sync: false, config: { api_key: 's'.repeat(32), steam_id: '76561198000000000' } });
  assert.equal(r.status, 200, r.text);
  const report = await h.post('/accounts/' + r.body.id + '/report', { games: [{ id: '888', title, playtime_minutes: minutes }] });
  assert.equal(report.status, 200, report.text);
  return h.entry(r.body.id, '888');
}

for (const [title, steam, separate] of [
  ['Risk of Rain', 'Risk of Rain 2', false],
  ['Red Dead Redemption 2', 'Red Dead Redemption', false],
  ['Tetris Effect', 'Tetris Effect: Connected', false],
  ['Prey', 'Prey', true],
]) {
  test(`Xbox PC sync keeps a separate ${title} and its edits when Steam adds ${steam}`, async () => {
    const h = await setup();
    try {
      const x = new FakeXbl();
      x.title('444', program(title, T0 - DAY));
      const a = await h.link(x);
      await h.sync(a.id);
      const { id, game_id } = h.entry(a.id, '444');
      const path = '/games/' + game_id;
      const edits = { notes: 'First playthrough', favorite: true, rating: 9, status: 'completed', completed_on: '2025-01' };
      assert.equal((await h.patch(path, edits)).status, 200);
      const before = await h.get(path);
      assert.equal(before.notes, edits.notes);
      if (separate) assert.equal((await h.call('PUT', '/settings', { auto_merge_titles: false })).status, 200);
      const other = await addSteam(h, steam);
      assert.notEqual(other.game_id, game_id);
      for (let pass = 0; pass < 2; pass++) {
        clock.advance(DAY);
        assert.equal((await h.sync(a.id)).status, 200);
        const after = await h.call('GET', path);
        assert.equal(after.status, 200, 'sync must never delete the separate game');
        for (const key of Object.keys(edits)) assert.deepEqual(after.body[key], before[key], key);
        const entry = h.entry(a.id, '444');
        assert.equal(entry.id, id);
        assert.equal(entry.game_id, game_id);
        assert.equal(entry.missing_since, null);
      }
    } finally { await h.close(); }
  });
}

test('Xbox first import keeps a PC game even if Steam already has its sequel', async () => {
  const h = await setup();
  try {
    const other = await addSteam(h, 'Risk of Rain 2');
    const x = new FakeXbl();
    x.title('444', program('Risk of Rain', T0 - DAY));
    const a = await h.link(x);
    assert.equal((await h.sync(a.id)).status, 200);
    const entry = h.entry(a.id, '444');
    assert.ok(entry, 'the original is not a Steam echo');
    assert.notEqual(entry.game_id, other.game_id);
  } finally { await h.close(); }
});

for (const [description, steamDate, nextXboxDate] of [
  ['Steam never reported a launch', null, T0 - DAY],
  ['Steam has an older launch', T0 - 2 * DAY, T0 - DAY],
  ['Xbox replies with an older time', T0 - 2 * DAY, T0 - 3 * DAY],
  ['Xbox omits its time', T0 - 2 * DAY, null],
]) {
  test(`Xbox PC keeps the latest launch without adding time when ${description}`, async () => {
    const h = await setup();
    try {
      const x = new FakeXbl();
      x.title('444', program('Glass Harbor', T0 - DAY));
      const a = await h.link(x);
      await h.sync(a.id);
      const original = h.entry(a.id, '444');
      const steam = await addSteam(h, 'Glass Harbor', 0);
      assert.equal(steam.game_id, original.game_id);
      h.db.prepare('UPDATE entries SET last_played_at = ? WHERE id = ?').run(steamDate, steam.id);
      x.title('444', { lastPlayed: nextXboxDate });
      for (let pass = 0; pass < 2; pass++) {
        clock.advance(DAY);
        assert.equal((await h.sync(a.id)).status, 200);
        const kept = h.entry(a.id, '444');
        assert.equal(kept?.id, original.id, 'the Xbox launch is the only evidence of the last play');
        assert.equal(kept.last_played_at, T0 - DAY);
        assert.equal(kept.missing_since, null);
        assert.equal(kept.playtime_min, 0);
        assert.equal(h.entry(steam.account_id, '888').last_played_at, steamDate);
      }
      assert.equal(h.db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 0);
    } finally { await h.close(); }
  });
}

test('Xbox PC recovers a missing launch, never estimates Steam minutes and retires the copy only after Steam catches up', async () => {
  const h = await setup();
  try {
    const steam = await addSteam(h, 'Glass Harbor', 0);
    const x = new FakeXbl();
    x.title('444', program('Glass Harbor', T0 - DAY));
    const a = await h.link(x);
    for (const lastPlayed of [T0 - DAY, T0 + DAY, T0 + DAY]) {
      clock.advance(DAY);
      x.title('444', { lastPlayed });
      assert.equal((await h.sync(a.id)).status, 200);
      const entry = h.entry(a.id, '444');
      assert.equal(entry?.game_id, steam.game_id);
      assert.equal(entry.last_played_at, lastPlayed);
      assert.equal(entry.playtime_min, 0);
      assert.equal(entry.missing_since, null);
      assert.equal(h.db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 0);
    }
    h.db.prepare('UPDATE entries SET last_played_at = ? WHERE id = ?').run(T0 + DAY, steam.id);
    clock.advance(DAY);
    await h.sync(a.id);
    assert.equal(h.entry(a.id, '444'), undefined);
    assert.equal(h.entry(steam.account_id, '888').last_played_at, T0 + DAY);
    assert.equal(x.calls.filter(c => c.ep === 'stats').length, 0);
  } finally { await h.close(); }
});

for (const update of ['Steam date cleared', 'later Xbox launch recorded']) {
  test(`Xbox PC keeps the freshest timestamp when a request is in flight: ${update}`, async () => {
    const h = await setup();
    try {
      const x = new FakeXbl();
      x.title('444', program('Glass Harbor', T0 - 2 * DAY));
      const a = await h.link(x);
      await h.sync(a.id);
      const entry = h.entry(a.id, '444');
      const steam = await addSteam(h, 'Glass Harbor', 0);
      const cleared = update === 'Steam date cleared';
      const stamp = h.db.prepare('UPDATE entries SET last_played_at = ? WHERE id = ?');
      stamp.run(cleared ? T0 - DAY : null, steam.id);
      x.title('444', { lastPlayed: T0 - DAY });
      x.title('555', { name: 'Second title', lastPlayed: T0 - 10 * DAY, minutes: 50 });
      x.on.stats = () => { stamp.run(cleared ? null : T0, cleared ? steam.id : entry.id); };
      clock.advance(DAY);
      assert.equal((await h.sync(a.id)).status, 200);
      const kept = h.entry(a.id, '444');
      assert.equal(kept?.last_played_at, cleared ? T0 - DAY : T0);
      assert.equal(kept.missing_since, null);
      assert.equal(kept.playtime_min, 0);
    } finally { await h.close(); }
  });
}

for (const scenario of ['Steam copy removed mid-sync', 'Steam date cleared mid-sync', 'Xbox achievement saved']) {
  test(`Xbox PC cleanup rechecks before deleting a shared copy: ${scenario}`, async () => {
    const h = await setup();
    try {
      const x = new FakeXbl();
      x.title('444', program('Balatro', T0 - DAY));
      const a = await h.link(x);
      await h.sync(a.id);
      const entry = h.entry(a.id, '444');
      const steam = await addSteam(h, 'Balatro');
      assert.equal(steam.game_id, entry.game_id);
      h.db.prepare('UPDATE entries SET last_played_at = ? WHERE id = ?').run(T0 - DAY, steam.id);
      if (scenario !== 'Xbox achievement saved') {
        // The next title's stat read yields after Balatro was identified as a duplicate.
        x.title('555', { name: 'Pentiment', lastPlayed: T0 - 10 * DAY, minutes: 50 });
        x.on.stats = () => {
          const sql = scenario === 'Steam copy removed mid-sync' ? 'DELETE FROM entries WHERE id = ?' : 'UPDATE entries SET last_played_at = NULL WHERE id = ?';
          h.db.prepare(sql).run(steam.id);
        };
      } else {
        h.db.prepare(`INSERT INTO achievements (entry_id, ach_id, unlocked, first_seen_at, updated_at)
          VALUES (?, 'a1', 1, ?, ?)`).run(entry.id, T0, T0);
      }
      clock.advance(DAY);
      assert.equal((await h.sync(a.id)).status, 200);
      const info = JSON.parse(h.lastSync(a.id).details).info;
      assert.equal(info.steam_echoes, 1, 'the provider identified a duplicate');
      assert.equal(info.steam_echoes_removed, undefined);
      assert.equal(h.entry(a.id, '444').id, entry.id);
      if (scenario === 'Steam copy removed mid-sync') {
        assert.equal(h.entry(steam.account_id, steam.ext_id), undefined);
      } else if (scenario === 'Steam date cleared mid-sync') {
        assert.equal(h.entry(steam.account_id, steam.ext_id).last_played_at, null);
        assert.equal(h.entry(a.id, '444').last_played_at, T0 - DAY);
      } else {
        assert.equal(h.db.prepare('SELECT unlocked FROM achievements WHERE entry_id = ?').get(entry.id).unlocked, 1);
      }
    } finally { await h.close(); }
  });
}

for (const [name, change, value] of [
  ['a known first play', 'first_played_at', T0 - 10 * DAY],
  ['a play count', 'play_count', 1],
  ['a session date', 'last_session_at', T0 - DAY],
  ['a Librarian correction to zero', 'hist', JSON.stringify({ library_adjustment: -60 })],
  ['a previous nonzero reading', 'snapshots', 60],
]) {
  test(`Xbox PC cleanup protects ${name} even when Steam covers the latest launch`, async () => {
    const h = await setup();
    try {
      const x = new FakeXbl();
      x.title('444', program('Glass Harbor', T0 - DAY));
      const a = await h.link(x);
      await h.sync(a.id);
      const original = h.entry(a.id, '444');
      const steam = await addSteam(h, 'Glass Harbor');
      h.db.prepare('UPDATE entries SET last_played_at = ? WHERE id = ?').run(T0, steam.id);
      const snapshot = change === 'snapshots';
      const sql = snapshot ? 'UPDATE snapshots SET playtime_min = ? WHERE entry_id = ?' : `UPDATE entries SET ${change} = ? WHERE id = ?`;
      assert.equal(h.db.prepare(sql).run(value, original.id).changes, 1);
      clock.advance(DAY);
      assert.equal((await h.sync(a.id)).status, 200);
      const kept = h.entry(a.id, '444');
      assert.equal(kept?.id, original.id);
      if (snapshot) {
        assert.equal(h.db.prepare('SELECT MAX(playtime_min) n FROM snapshots WHERE entry_id = ?').get(kept.id).n, value);
      } else {
        assert.equal(kept[change], value);
      }
    } finally { await h.close(); }
  });
}
