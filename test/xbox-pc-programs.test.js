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
