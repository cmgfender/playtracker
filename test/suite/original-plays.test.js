// A play of the original, on the page of the version you have: Metal Gear Solid 4 on PS3 in 2008,
// added on its 2026 Master Collection's page (one game, many plays, the way Backloggd keeps
// editions). The play says which release it was (meta.release), lands in the original's year,
// can't start before that release, never counts as the same play as an account's hours of the
// version, and leaves hours assumed for the version alone. Cross console and cross era: the
// original's console and year, a later year, a name the remake shares, a game that is no version.
// Plus the console of a play you added.
process.env.TZ = 'America/New_York';

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, guardNetwork, restoreNetwork, local, startApp, assertInvariants, report } from './helpers/sessions-stats-harness.js';
import { consolesFromIgdb, consolesOfYear, LAUNCH, END } from '../../src/services/playoptions.js';
import * as playtext from '../../public/playtext.js';

const NOW = local(2026, 12, 11, 20, 0);
const H = 60;
before(() => { guardNetwork(); clock.install(NOW); });
after(() => { clock.uninstall(); restoreNetwork(); });

const MGS4 = 'METAL GEAR SOLID 4: Guns of the Patriots - Master Collection Version';
const fresh = async () => { clock.set(NOW); return startApp(); };
/** A store account reporting these games ([title, minutes]); returns { title: game id }. */
async function store(h, games) {
  const acc = await h.post('/accounts', { platform: 'custom', name: 'Steam-like', config: {} });
  await report(h, acc.id, games.map(([title, m], i) => ({ id: `g${i}`, title, playtime_minutes: m, last_played_at: NOW - 90 * 86_400_000 })));
  const ids = {};
  for (const [title] of games) ids[title] = h.db.prepare('SELECT game_id FROM entries WHERE title = ? AND account_id = ?').get(title, acc.id).game_id;
  return { ids, account: acc.id };
}
const byYear = (h, gameId) => Object.fromEntries(h.db.prepare('SELECT substr(day, 1, 4) y, ROUND(SUM(minutes)) m FROM play_days WHERE game_id = ? AND excluded = 0 GROUP BY y').all(gameId).map((r) => [r.y, r.m]));
const games = (h) => h.db.prepare('SELECT COUNT(*) n FROM games').get().n;
const play = (g) => g.entries.find((e) => e.kind === 'playthrough');

describe('Metal Gear Solid 4: played on PS3 at release, the remaster on Steam', () => {
  test('"when it came out" on PS3, 40 h, beaten: previewed, then on the same page in 2008, saying which release; one Undo', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [[MGS4, 225]]);
      const v = ids[MGS4];
      assert.deepEqual((await h.get(`/games/${v}/original`)).original, { title: 'Metal Gear Solid 4: Guns of the Patriots', year: 2008, game_id: null });
      const n0 = games(h);
      const body = { platform: 'PS3', release: 'original', at_release: true, minutes: 40 * H, status: 'beaten' };
      const pre = await h.call('POST', `/games/${v}/playthroughs?dry_run=true`, body);
      assert.equal(pre.status, 200, JSON.stringify(pre.body));
      const eff = pre.body.effect.games.find((g) => g.id === v);
      assert.equal(eff.after.minutes, 225 + 40 * H, 'the preview shows the new total');
      assert.equal(eff.after.years['2008'], 40 * H, 'with 40 h in 2008');
      assert.equal(play(await h.get(`/games/${v}`)), undefined, 'the preview added nothing');
      const r = await h.post(`/games/${v}/playthroughs`, body);
      assert.equal(r.game_id, v, 'on the same game');
      assert.equal(games(h), n0, 'no second game');
      const g = await h.get(`/games/${v}`);
      const p = play(g);
      assert.equal(p.platform, 'ps3');
      assert.equal(p.played_on, 'PlayStation 3');
      assert.deepEqual(p.meta.release, { title: 'Metal Gear Solid 4: Guns of the Patriots', year: 2008 });
      assert.equal(g.minutes, 225 + 40 * H);
      assert.equal(byYear(h, v)['2008'], 40 * H);
      assert.equal(g.status, 'beaten');
      assert.equal(g.dates.beaten.on, '2008');
      assert.match(g.franchise.version_of[0].state, /played|finished/, 'the series counts the original as played');
      assertInvariants(h, 'mgs4');
      await h.post(`/changes/${r.change.id}/undo`);
      const back = await h.get(`/games/${v}`);
      assert.equal(play(back), undefined);
      assert.equal(back.minutes, 225);
      assertInvariants(h, 'mgs4 undo');
    } finally { h.close(); }
  });

  test('a year you pick (2012) is kept; a year before 2008 or in the future is refused; "original" only', async () => {
    const h = await fresh();
    try {
      const v = (await store(h, [[MGS4, 225]])).ids[MGS4];
      const r = await h.post(`/games/${v}/playthroughs`, { platform: 'PS3', release: 'original', year: 2012, minutes: 10 * H });
      assert.equal(byYear(h, v)['2012'], 10 * H);
      assert.ok(r.change);
      for (const [b, re] of [[{ year: 2006 }, /came out in 2008/], [{ year: 2031 }, /year/], [{ year: 2010, release: 'remaster' }, /release must be/]]) {
        const x = await h.call('POST', `/games/${v}/playthroughs`, { platform: 'PS3', release: 'original', minutes: 60, ...b });
        assert.equal(x.status, 400, JSON.stringify(b));
        assert.match(x.body.error, re);
      }
    } finally { h.close(); }
  });

  test('"I don’t remember" when, and no hours: a play of the original on no date', async () => {
    const h = await fresh();
    try {
      const v = (await store(h, [[MGS4, 225]])).ids[MGS4];
      await h.post(`/games/${v}/playthroughs`, { platform: 'PS3', release: 'original' });
      const p = play(await h.get(`/games/${v}`));
      assert.equal(p.playtime_min, 0);
      assert.equal(p.first_played_at, null);
      assert.equal(p.meta.release.year, 2008);
      assertInvariants(h, 'no date');
    } finally { h.close(); }
  });

  test('never the same play as the version’s hours from before tracking: no "same play?" refusal', async () => {
    const h = await fresh();
    try {
      // the version's own Steam account, hours from before tracking, and a play typed on PC (same family)
      const acc = Number(h.db.prepare('INSERT INTO accounts(platform, name, created_at, enabled) VALUES (?, ?, ?, 0)').run('steam', 'Steam', NOW - 400 * 86_400_000).lastInsertRowid);
      await report(h, acc, [{ id: '2492670', title: MGS4, playtime_minutes: 30 * H }]);
      const v = h.db.prepare('SELECT game_id FROM entries WHERE account_id = ?').get(acc).game_id;
      const plain = await h.call('POST', `/games/${v}/playthroughs`, { platform: 'PC', year: 2009, minutes: 40 * H, release: 'this' });
      assert.equal(plain.status, 409, 'a play said to be of this version may be those hours: asked');
      const orig = await h.call('POST', `/games/${v}/playthroughs`, { platform: 'PC', release: 'original', year: 2009, minutes: 40 * H });
      assert.equal(orig.status, 200, JSON.stringify(orig.body));
    } finally { h.close(); }
  });
});

describe('cross era, cross console', () => {
  test('Resident Evil 2 (2019 remake): a 1998 PS1 play sits on the remake’s page, in 1998', async () => {
    const h = await fresh();
    try {
      const v = (await store(h, [['Resident Evil 2', 21 * H]])).ids['Resident Evil 2'];
      assert.deepEqual((await h.get(`/games/${v}/original`)).original, { title: 'Resident Evil 2', year: 1998, game_id: null });
      await h.post(`/games/${v}/playthroughs`, { platform: 'PS1', release: 'original', at_release: true, minutes: 15 * H });
      const g = await h.get(`/games/${v}`);
      assert.equal(play(g).platform, 'ps1');
      assert.equal(byYear(h, v)['1998'], 15 * H);
      assert.equal(g.minutes, 36 * H);
      assertInvariants(h, 're2');
    } finally { h.close(); }
  });

  test('Link’s Awakening (2019) on Switch: a 1993 Game Boy play', async () => {
    const h = await fresh();
    try {
      const t = "The Legend of Zelda: Link's Awakening (2019)";
      const v = (await store(h, [[t, 14 * H]])).ids[t];
      await h.post(`/games/${v}/playthroughs`, { platform: 'Game Boy', release: 'original', at_release: true, minutes: 12 * H, status: 'beaten' });
      const p = play(await h.get(`/games/${v}`));
      assert.equal(p.played_on, 'Game Boy');
      assert.equal(p.meta.release.year, 1993);
      assert.equal(byYear(h, v)['1993'], 12 * H);
    } finally { h.close(); }
  });

  test('games that are no one version (an original, a collection, a spin-off, unknown): no original, release refused', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [['Metal Gear Solid 4: Guns of the Patriots', 30 * H], ['Metal Gear Solid HD Collection', 10 * H], ['Metal Gear Rising: Revengeance', 8 * H], ['Some Indie Game Nobody Knows', 5 * H]]);
      for (const [t, id] of Object.entries(ids)) {
        assert.equal((await h.get(`/games/${id}/original`)).original, null, t);
        assert.equal((await h.call('POST', `/games/${id}/playthroughs`, { platform: 'PS3', release: 'original', year: 2010 })).status, 400, t);
      }
    } finally { h.close(); }
  });
});

describe('the console of a play you added', () => {
  test('a playthrough on PS3 that was really PS2: the console changes, hours and dates stay; an account copy is refused; Undo', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [['Metal Gear Solid 3: Snake Eater', 5 * H]]);
      const id = ids['Metal Gear Solid 3: Snake Eater'];
      await h.post(`/games/${id}/playthroughs`, { platform: 'PS3', year: 2005, minutes: 20 * H, separate: true });
      const g = await h.get(`/games/${id}`);
      const pt = g.entries.find((e) => e.kind === 'playthrough');
      const acct = g.entries.find((e) => e.account_id != null);
      const r = await h.patch(`/entries/${pt.id}`, { played_on: 'PS2' });
      const pt2 = r.entries.find((e) => e.id === pt.id);
      assert.equal(pt2.platform, 'ps2');
      assert.equal(pt2.played_on, 'PlayStation 2');
      assert.equal(pt2.playtime_min, 20 * H);
      assert.deepEqual(byYear(h, id)['2005'], 20 * H, 'still in 2005');
      assert.match(r.change.label, /PlayStation 2.*was PlayStation 3/);
      assert.equal((await h.call('PATCH', `/entries/${acct.id}`, { played_on: 'PS2' })).status, 400, 'an account’s copy is on its platform');
      await h.post(`/changes/${r.change.id}/undo`);
      const back = (await h.get(`/games/${id}`)).entries.find((e) => e.id === pt.id);
      assert.equal(back.platform, 'ps3');
      assert.equal(back.played_on, 'PlayStation 3');
      assertInvariants(h, 'console');
    } finally { h.close(); }
  });
});

describe('what "Add a play" offers (play-options): the same on the web and the iPhone', () => {
  test('MGS4 Master Collection, no IGDB: the 2008 release first with the consoles of 2008, then this version; finished asked', async () => {
    const h = await fresh();
    try {
      const v = (await store(h, [[MGS4, 225]])).ids[MGS4];
      const o = await h.get(`/games/${v}/play-options`);
      assert.deepEqual(o.original, { title: 'Metal Gear Solid 4: Guns of the Patriots', year: 2008, game_id: null });
      assert.deepEqual(o.releases.map((r) => [r.release, r.year]), [['original', 2008], ['this', 2026]]);
      const k = o.releases[0].consoles.map((c) => c.platform);
      assert.ok(k.includes('ps3') && k.includes('x360') && k.includes('pc'), String(k));
      assert.ok(!k.includes('ps4') && !k.includes('switch'), 'no console that came later');
      assert.ok(o.releases[1].consoles.some((c) => c.platform === 'ps5'));
      assert.equal(o.ask_finished, true);
      assert.equal((await h.call('GET', '/games/99999/play-options')).status, 404);
    } finally { h.close(); }
  });

  test('an original game (MGS3, 2004): one release, the consoles of 2004; a same-year version is not an "original" question', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [['Metal Gear Solid 3: Snake Eater', 600]]);
      const o = await h.get(`/games/${ids['Metal Gear Solid 3: Snake Eater']}/play-options`);
      assert.equal(o.original, null);
      assert.equal(o.releases.length, 1);
    } finally { h.close(); }
  });

  test('no IGDB and no release year: the systems your own copies are on, not an empty list', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [['Nobody Knows This One', 60]]);
      const id = ids['Nobody Knows This One'];
      const ons = async (platform, meta = '{}') => {
        h.db.prepare('UPDATE entries SET platform = ?, meta = ? WHERE game_id = ?').run(platform, meta, id);
        const o = await h.get(`/games/${id}/play-options`);
        assert.equal(o.releases[0].year, null);
        return o.releases[0].consoles;
      };
      assert.deepEqual(await ons('steam'), [{ platform: 'pc', label: 'PC' }]);
      assert.deepEqual(keys(await ons('psn')), ['ps5', 'ps4'], 'PlayStation did not say which: both');
      assert.deepEqual(keys(await ons('psn', '{"category":"ps4_game"}')), ['ps4']);
      assert.deepEqual(keys(await ons('xbox', '{"devices":["Xbox360"]}')), ['x360']);
      assert.deepEqual(keys(await ons('nintendo')), ['switch']);
      assert.deepEqual(await ons('custom'), [], 'a copy that does not say');
      const { platform } = (await ons('steam'))[0];
      const r = await h.post(`/games/${id}/playthroughs`, { platform, year: 2020, minutes: 5 * H, separate: true });
      assert.equal(r.game_id, id, 'and what is offered can be saved');
    } finally { h.close(); }
  });

  // IGDB answers as a real library got them (Dec 2026): each port is an entry of its own
  const hit = (name, year, platforms) => ({ name, year, platforms });
  const keys = (cs) => cs.map((c) => c.platform);
  test('IGDB: the release’s own consoles, ports of the next year, never a console that came later', () => {
    assert.deepEqual(keys(consolesFromIgdb([hit('Metal Gear Solid 4: Guns of the Patriots', 2008, ['PS3'])], 'Metal Gear Solid 4: Guns of the Patriots', 2008)), ['ps3']);
    // Quake 1996: PC (DOS, Linux), Mac, Saturn; the 2001 Game Boy Advance port and Zeebo are not 1996
    const q = keys(consolesFromIgdb([hit('Quake', 1996, ['DOS', 'PC', 'Mac', 'Linux', 'Amiga']), hit('Quake', 1997, ['Saturn']), hit('Quake', 2001, ['GBA']), hit('Quake', 2009, ['Zeebo'])], 'Quake', 1996));
    assert.deepEqual(q.slice(0, 2), ['saturn', 'pc']);
    assert.ok(!q.includes('gba'));
    // Final Fantasy VII 1997: PS1, then the 1998 PC port
    assert.deepEqual(keys(consolesFromIgdb([hit('Final Fantasy VII', 1997, ['PS1']), hit('Final Fantasy VII', 1998, ['PC'])], 'Final Fantasy VII', 1997)), ['ps1', 'pc']);
    // Resident Evil 2 1998: later PS3/PSP re-releases left out
    const re2 = keys(consolesFromIgdb([hit('Resident Evil 2', 1998, ['PS1', 'PC', 'PS3', 'PSP']), hit('Resident Evil 2', 1999, ['N64', 'DC'])], 'Resident Evil 2 (1998)', 1998));
    assert.ok(re2.includes('ps1') && re2.includes('n64'));
    assert.ok(!re2.includes('ps3') && !re2.includes('psp'));
    // Halo: Combat Evolved 2001: IGDB's "XBOX" is the original Xbox
    assert.deepEqual(keys(consolesFromIgdb([hit('Halo: Combat Evolved', 2001, ['XBOX', 'PC', 'Mac', 'X360'])], 'Halo: Combat Evolved', 2001)), ['xbox_og', 'pc', 'mac']);
    // a phone only when it is all there is; no match: nothing (the consoles of the year are used)
    assert.deepEqual(keys(consolesFromIgdb([hit("Tom Clancy's Splinter Cell: Chaos Theory", 2005, ['Mobile', 'XBOX', 'PC', 'PS2', 'NGC'])], "Tom Clancy's Splinter Cell: Chaos Theory", 2005)), ['xbox_og', 'ps2', 'gamecube', 'pc']);
    assert.deepEqual(consolesFromIgdb([hit('Something Else', 2002, ['PC'])], 'Resident Evil (2002)', 2002), []);
    assert.ok(keys(consolesOfYear(2002)).includes('gamecube'));
  });

  test('the console years are one list: the server’s and the reader’s (public/playtext.js) agree', () => {
    assert.deepEqual(playtext.LAUNCH, LAUNCH);
    assert.deepEqual(playtext.CONSOLE_END, END);
  });
});

describe('one rule wherever a play comes from', () => {
  test('on the Master Collection, a play typed "PS3, 2008" or "PS3, at release" is the 2008 release’s; "PC, 2026" is this version’s; release "this" says so', async () => {
    const h = await fresh();
    try {
      const v = (await store(h, [[MGS4, 225]])).ids[MGS4];
      await h.post(`/games/${v}/playthroughs`, { platform: 'PS3', year: 2008, minutes: 600 });
      await h.post(`/games/${v}/playthroughs`, { platform: 'PS3', at_release: true, minutes: 60 });
      await h.post(`/games/${v}/playthroughs`, { platform: 'PS5', year: 2026, minutes: 60 });
      await h.post(`/games/${v}/playthroughs`, { platform: 'PS4', year: 2012, minutes: 60, release: 'this', separate: true });
      const ps = (await h.get(`/games/${v}`)).entries.filter((e) => e.kind === 'playthrough').sort((a, b) => a.id - b.id);
      assert.deepEqual(ps.map((e) => [e.platform, e.meta.release?.year ?? null]), [['ps3', 2008], ['ps3', 2008], ['ps5', null], ['ps4', null]]);
      assert.equal(byYear(h, v)['2008'], 660, 'at release = the 2008 release, so 2008');
      assertInvariants(h, 'one rule');
    } finally { h.close(); }
  });
});

describe('typed in your own words (public/playtext.js) on a remaster’s page', () => {
  const plats = [{ platform: 'ps3', label: 'PlayStation 3', aliases: ['ps3'] }, { platform: 'pc', label: 'PC', aliases: [] }, { platform: 'n64', label: 'Nintendo 64', aliases: ['n64'] }];
  const ctx = { today: '2026-12-11', release: Date.UTC(2026, 0, 15), original: { year: 2008 }, platforms: plats };
  test('"at release on PS3 for about 40 hours": the 2008 release, all of 2008, nothing asked', () => {
    const r = playtext.readPlayText('at release on PS3 for about 40 hours', ctx);
    assert.deepEqual(r.asks, []);
    assert.equal(r.plays[0].from, '2008-01-01');
    assert.equal(r.plays[0].to, '2008-12-31');
    assert.equal(r.plays[0].minutes, 2400);
  });
  test('"at release on PC": this version’s release (PC has it now); a console that wasn’t out in 2008 still asks', () => {
    assert.equal(playtext.readPlayText('at release on PC', ctx).plays[0].from.slice(0, 4), '2026');
    assert.ok(playtext.readPlayText('at release on N64', ctx).asks.some((a) => a.kind === 'release_year'));
  });
});

// Other series, as they sit in a real library (Dec 11 sweep of 103 versions): what each page asks, and
// where a play of the original goes. The original in your library keeps its own plays.
describe('across series: what a play of the original does', () => {
  const OBL = 'The Elder Scrolls IV: Oblivion'; const OBLR = 'The Elder Scrolls IV: Oblivion Remastered';
  test('Oblivion: the 2006 game is in the library, so a 2006 play from the Remastered page goes on its page, with one Undo', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [[OBL, 600], [OBLR, 300]]);
      const opt = await h.get(`/games/${ids[OBLR]}/play-options`);
      assert.equal(opt.original?.game_id, ids[OBL], 'says the original has its own page');
      const body = { platform: 'Xbox 360', release: 'original', year: 2006, minutes: 50 * H };
      const pre = await h.call('POST', `/games/${ids[OBLR]}/playthroughs?dry_run=true`, body);
      assert.equal(pre.status, 200, JSON.stringify(pre.body));
      const r = await h.post(`/games/${ids[OBLR]}/playthroughs`, body);
      assert.equal(r.game_id, ids[OBL]);
      assert.equal(r.added_to.game_id, ids[OBL]);
      assert.equal(play(await h.get(`/games/${ids[OBLR]}`)), undefined, 'nothing on the Remastered page');
      const p = play(await h.get(`/games/${ids[OBL]}`));
      assert.equal(p.platform, 'x360');
      assert.equal(p.meta.release, undefined, 'it is that game: no release to name');
      assert.equal(byYear(h, ids[OBL])['2006'], 50 * H);
      // typed "2006 on Xbox 360" on the Remastered page reads the same, without release
      await h.post(`/changes/${r.change.id}/undo`, {});
      const r2 = await h.post(`/games/${ids[OBLR]}/playthroughs`, { platform: 'Xbox 360', year: 2006, minutes: 50 * H });
      assert.equal(r2.game_id, ids[OBL]);
      await h.post(`/changes/${r2.change.id}/undo`, {});
      assert.equal(h.db.prepare("SELECT COUNT(*) n FROM entries WHERE ext_id LIKE 'playthrough:%'").get().n, 0, 'Undo takes it back');
      assertInvariants(h, "across series");
    } finally { h.close(); }
  });

  for (const [what, title, release] of [
    ['a remake (Resident Evil 2, 2019, of 1998)', 'Resident Evil 2 (2019)', 1998],
    ['a remaster (Diablo II: Resurrected, 2021, of 2000)', 'Diablo II: Resurrected', 2000],
    ['a re-release (Halo Wars: Definitive Edition, 2016, of 2009)', 'Halo Wars: Definitive Edition', 2009],
    ['a remake that keeps the name (Link’s Awakening 2019, of 1993)', "The Legend of Zelda: Link's Awakening (2019)", 1993],
  ]) {
    test(`${what}: offers the ${release} release, and a play of it lands in ${release} on this page`, async () => {
      const h = await fresh();
      try {
        const { ids } = await store(h, [[title, 120]]);
        const opt = await h.get(`/games/${ids[title]}/play-options`);
        assert.equal(opt.original?.year, release, JSON.stringify(opt.original));
        assert.equal(opt.original.game_id, null);
        const orig = opt.releases.find((x) => x.release === 'original');
        assert.ok(orig.consoles.length, 'some consoles of that year');
        assert.ok(orig.consoles.every((c) => !['ps5', 'switch', 'xsx'].includes(c.platform)), `no later console: ${orig.consoles.map((c) => c.platform)}`);
        const r = await h.post(`/games/${ids[title]}/playthroughs`, { platform: orig.consoles[0].platform, release: 'original', at_release: true, minutes: 20 * H });
        assert.equal(r.game_id, ids[title]);
        assert.equal(byYear(h, ids[title])[String(release)], 20 * H);
        assertInvariants(h, "across series");
      } finally { h.close(); }
    });
  }

  for (const [what, title] of [
    ['part of a remake (Final Fantasy VII Remake: a game of its own)', 'Final Fantasy VII Remake'],
    ['a game that is no version (Hades)', 'Hades'],
  ]) {
    test(`${what}: no "release" to pick, a play is just a play`, async () => {
      const h = await fresh();
      try {
        const { ids } = await store(h, [[title, 120]]);
        const opt = await h.get(`/games/${ids[title]}/play-options`);
        assert.equal(opt.original, null, JSON.stringify(opt.original));
        assert.deepEqual(opt.releases.map((x) => x.release), ['this']);
      } finally { h.close(); }
    });
  }
});
