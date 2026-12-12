// "I played the original": a remake, remaster or re-release in your library whose original you
// played back then (Metal Gear Solid 4 on PS3 in 2008; the 2026 Master Collection version on Steam).
// The original becomes a game of its own with a time you played it: one fix, one Undo. Cross
// console and cross era: the original's console and year, a later year on another console, a name
// the remake shares ("Resident Evil 2"), an original you have already, one you have through a
// collection, a game that is no version at all. Plus the console of a play you added, and the
// reading on Add play that says a play is the original's (playtext.js originalPlayOf).
process.env.TZ = 'America/New_York';

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, guardNetwork, restoreNetwork, local, startApp, assertInvariants, report } from './helpers/sessions-stats-harness.js';
import { originalPlayOf, readPlayText } from '../../public/playtext.js';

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
const listed = async (h) => (await h.get('/originals')).items.map((x) => x.game_id);

describe('Metal Gear Solid 4: played on PS3 at release, the remaster on Steam', () => {
  test('the remaster knows its original; the preview changes nothing; saving adds the 2008 original with 40 h in 2008, beaten', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [[MGS4, 225]]);
      const v = ids[MGS4];
      assert.deepEqual((await h.get(`/games/${v}/original`)).original, { title: 'Metal Gear Solid 4: Guns of the Patriots', year: 2008, game_id: null });
      const item = (await h.get('/originals')).items.find((x) => x.game_id === v);
      assert.ok(item, 'listed on Fix my library');
      assert.equal(item.original.year, 2008);
      assert.equal(item.kind, 'rerelease');
      const n0 = games(h);
      const pre = await h.call('POST', `/games/${v}/original?dry_run=true`, { platform: 'PS3', minutes: 40 * H, status: 'beaten' });
      assert.equal(pre.status, 200, JSON.stringify(pre.body));
      const made = pre.body.effect.games.find((g) => !g.before);
      assert.equal(made.after.minutes, 40 * H, 'the preview shows the new game with its 40 h');
      assert.deepEqual(made.after.years, { 2008: 40 * H }, 'in 2008');
      assert.equal(pre.body.effect.games.find((g) => g.id === v).after.minutes, 225, 'the remaster keeps its own hours');
      assert.equal(games(h), n0, 'the preview made nothing');
      const r = await h.post(`/games/${v}/original`, { platform: 'PS3', minutes: 40 * H, status: 'beaten' });
      assert.equal(r.new_game, true);
      assert.equal(r.title, 'Metal Gear Solid 4: Guns of the Patriots', 'named as the series knows it, no year: the remaster has another name');
      const o = await h.get(`/games/${r.game_id}`);
      const pt = o.entries.find((e) => e.kind === 'playthrough');
      assert.equal(pt.platform, 'ps3');
      assert.equal(pt.played_on, 'PlayStation 3');
      assert.equal(o.status, 'beaten');
      assert.equal(o.dates.beaten.on, '2008', 'beaten in 2008, as precisely as it was given');
      assert.deepEqual(byYear(h, r.game_id), { 2008: 40 * H });
      assert.equal(o.franchise?.kind, 'main', 'placed in the series as the original');
      assert.equal(o.franchise?.year, 2008);
      const after = await h.get(`/games/${v}`);
      assert.equal(after.minutes, 225, 'the remaster is untouched');
      assert.equal(after.franchise.version_of[0].game_id, r.game_id, 'the remaster now links to it');
      assert.ok(!(await listed(h)).includes(v), 'no longer asked on Fix my library');
      assertInvariants(h, 'mgs4');
      // one Undo takes it all back: the game, its play, and the question comes back
      await h.post(`/changes/${r.change.id}/undo`);
      assert.equal((await h.call('GET', `/games/${r.game_id}`)).status, 404, 'the original is gone');
      assert.equal(games(h), n0);
      assert.ok((await listed(h)).includes(v), 'asked again');
      assert.equal((await h.get(`/games/${v}/original`)).original.game_id, null);
      assertInvariants(h, 'mgs4 undo');
    } finally { h.close(); }
  });

  test('played years later on another console: "another year" dates it then; a year before 2008 or in the future is refused', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [[MGS4, 225]]);
      const v = ids[MGS4];
      const early = await h.call('POST', `/games/${v}/original`, { platform: 'PS3', when: 'year', year: 2006 });
      assert.equal(early.status, 400);
      assert.match(early.body.error, /came out in 2008/);
      const future = await h.call('POST', `/games/${v}/original`, { platform: 'PS3', when: 'year', year: 2031 });
      assert.equal(future.status, 400);
      const bad = await h.call('POST', `/games/${v}/original`, { platform: 'PS3', when: 'soon' });
      assert.equal(bad.status, 400);
      const r = await h.post(`/games/${v}/original`, { platform: 'PlayStation 3', when: 'year', year: 2012, minutes: 30 * H });
      assert.deepEqual(byYear(h, r.game_id), { 2012: 30 * H }, 'the PS3 play in 2012, not at release');
      // the same again (a second playthrough of the original): the game is reused, not made twice
      const again = await h.post(`/games/${v}/original`, { platform: 'PS3', minutes: 25 * H });
      assert.equal(again.game_id, r.game_id);
      assert.equal(again.new_game, false);
      assert.deepEqual(byYear(h, r.game_id), { 2008: 25 * H, 2012: 30 * H });
      assertInvariants(h, 'later');
    } finally { h.close(); }
  });

  test('"beat it on PS3, summer 2008" typed on Add play: the days you said are kept (June to August 2008)', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [[MGS4, 225]]);
      const r = await h.post(`/games/${ids[MGS4]}/original`, { platform: 'PS3', when: 'dates', first_played_at: new Date(2008, 5, 21, 12).toISOString(), last_played_at: new Date(2008, 8, 22, 20).toISOString(), minutes: 30 * H, status: 'beaten' });
      const d = h.db.prepare('SELECT MIN(day) a, MAX(day) z, ROUND(SUM(minutes)) m FROM play_days WHERE game_id = ?').get(r.game_id);
      assert.deepEqual([d.a, d.z, d.m], ['2008-06-21', '2008-09-22', 30 * H]);
      assert.equal((await h.get(`/games/${r.game_id}`)).dates.beaten.on, '2008-09');
      const early = await h.call('POST', `/games/${ids[MGS4]}/original`, { platform: 'PS3', first_played_at: new Date(2007, 5, 1).toISOString() });
      assert.equal(early.status, 400, 'before the original came out');
    } finally { h.close(); }
  });

  test('"I don’t remember" when, and no hours: the original is played, with nothing on any date', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [[MGS4, 225]]);
      const r = await h.post(`/games/${ids[MGS4]}/original`, { platform: 'PS3', when: 'none' });
      const o = await h.get(`/games/${r.game_id}`);
      assert.equal(o.entries.length, 1);
      assert.equal(o.entries[0].kind, 'playthrough');
      assert.deepEqual(byYear(h, r.game_id), {});
      assert.equal(o.franchise.version_of?.length || 0, 0);
      assertInvariants(h, 'none');
    } finally { h.close(); }
  });

  test('"No, I didn’t play it": not asked again, still undoable; resetting duplicate answers keeps it', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [[MGS4, 225]]);
      const v = ids[MGS4];
      const r = await h.post(`/games/${v}/original`, { answer: 'no' });
      assert.equal(r.answer, 'no');
      assert.ok(!(await listed(h)).includes(v));
      assert.equal((await h.get(`/games/${v}/original`)).original.title, 'Metal Gear Solid 4: Guns of the Patriots', 'the game page can still add it');
      const reset = await h.call('DELETE', '/duplicates/dismissed');
      if (reset.status < 400) assert.ok(!(await listed(h)).includes(v), 'a reset of duplicate answers is not this answer');
      await h.post(`/changes/${r.change.id}/undo`);
      assert.ok((await listed(h)).includes(v), 'undo asks again');
      assert.equal((await h.call('POST', `/games/${v}/original`, { answer: 'maybe' })).status, 400);
    } finally { h.close(); }
  });
});

describe('cross era, cross console, real libraries', () => {
  test('Resident Evil 2: the 2019 remake shares the name, so the 1998 original is "Resident Evil 2 (1998)", placed in 1998, never merged into the remake', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [['Resident Evil 2', 21 * H]]);
      const v = ids['Resident Evil 2'];
      assert.deepEqual((await h.get(`/games/${v}/original`)).original, { title: 'Resident Evil 2', year: 1998, game_id: null });
      const r = await h.post(`/games/${v}/original`, { platform: 'PS1', minutes: 15 * H });
      assert.notEqual(r.game_id, v);
      assert.equal(r.title, 'Resident Evil 2 (1998)');
      const o = await h.get(`/games/${r.game_id}`);
      assert.equal(o.entries[0].platform, 'ps1');
      assert.equal(o.franchise.year, 1998);
      assert.equal(o.franchise.kind, 'main');
      assert.equal((await h.get(`/games/${v}`)).minutes, 21 * H, 'the remake keeps its hours');
      assert.deepEqual(byYear(h, r.game_id), { 1998: 15 * H });
      assertInvariants(h, 're2');
    } finally { h.close(); }
  });

  test('Link’s Awakening (2019) on Switch: the 1993 Game Boy original', async () => {
    const h = await fresh();
    try {
      const t = "The Legend of Zelda: Link's Awakening (2019)";
      const { ids } = await store(h, [[t, 14 * H]]);
      const o = (await h.get(`/games/${ids[t]}/original`)).original;
      assert.equal(o.year, 1993);
      const r = await h.post(`/games/${ids[t]}/original`, { platform: 'Game Boy', minutes: 12 * H, status: 'beaten' });
      assert.equal(r.title, "The Legend of Zelda: Link's Awakening (1993)");
      assert.equal((await h.get(`/games/${r.game_id}`)).entries[0].played_on, 'Game Boy');
    } finally { h.close(); }
  });

  test('an original you already have: no question on Fix my library, and the play goes to your game (no second one)', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [['Resident Evil 2', 21 * H]]);
      const mine = (await h.post('/games', { title: 'Resident Evil 2 (1998)', merge: false })).id;
      const v = ids['Resident Evil 2'];
      assert.equal((await h.get(`/games/${v}/original`)).original.game_id, mine);
      assert.ok(!(await listed(h)).includes(v), 'yours already: not asked');
      const n0 = games(h);
      const r = await h.post(`/games/${v}/original`, { platform: 'PS1', minutes: 600 });
      assert.equal(r.game_id, mine);
      assert.equal(r.new_game, false);
      assert.equal(games(h), n0);
    } finally { h.close(); }
  });

  test('Halo: Combat Evolved Anniversary beside The Master Chief Collection: the collection holds the Anniversary, not the 2001 Xbox original, so the original is still asked for (once)', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [['Halo: The Master Chief Collection', 200 * H], ['Halo: Combat Evolved Anniversary', 3 * H]]);
      const a = ids['Halo: Combat Evolved Anniversary'];
      const items = (await h.get('/originals')).items.filter((x) => x.original.title === 'Halo: Combat Evolved');
      assert.deepEqual(items.map((x) => x.game_id), [a], 'asked once, on the Anniversary');
      assert.ok(!(await listed(h)).includes(ids['Halo: The Master Chief Collection']), 'a collection is never asked about');
      const r = await h.post(`/games/${a}/original`, { platform: 'Xbox', minutes: 30 * H });
      assert.equal(r.title, 'Halo: Combat Evolved');
      assert.equal((await h.get(`/games/${r.game_id}`)).entries[0].played_on, 'Xbox');
      assert.ok(!(await h.get('/originals')).items.some((x) => x.original.title === 'Halo: Combat Evolved'));
    } finally { h.close(); }
  });

  test('games that are no one version: an original, a collection, a spin-off say so, and the POST is refused', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [['Metal Gear Solid 4: Guns of the Patriots', 30 * H], ['Metal Gear Solid HD Collection', 10 * H], ['Metal Gear Rising: Revengeance', 8 * H], ['Some Indie Game Nobody Knows', 5 * H]]);
      for (const [t, id] of Object.entries(ids)) {
        assert.equal((await h.get(`/games/${id}/original`)).original, null, t);
        const r = await h.call('POST', `/games/${id}/original`, { platform: 'PS3' });
        assert.equal(r.status, 400, t);
        assert.ok(!(await listed(h)).includes(id), t);
      }
      assert.equal((await h.call('POST', '/games/99999/original', { platform: 'PS3' })).status, 404);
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

describe('Add play on a remaster’s page: is it the original’s play?', () => {
  const fr = { year: 2026, kind: 'rerelease', version_of: [{ title: 'Metal Gear Solid 4: Guns of the Patriots', year: 2008, game_id: null, via: null }] };
  const platforms = [{ platform: 'ps3', label: 'PlayStation 3', aliases: ['ps3'] }, { platform: 'ps2', label: 'PlayStation 2', aliases: ['ps2'] }, { platform: 'pc', label: 'PC', aliases: ['pc'] }, { platform: 'steam', label: 'Steam', aliases: ['steam'] }];
  const read = (text, release = null) => readPlayText(text, { today: '2026-12-11', release, platforms, eras: [] });
  test('"at release on PS3, about 40 hours": the original, at release (no year given), on PS3, 40 h', () => {
    for (const rel of [null, Date.UTC(2026, 2, 12)]) {
      const x = originalPlayOf(fr, read('played it at release on PS3, about 40 hours', rel));
      assert.ok(x, `release ${rel}`);
      assert.equal(x.on, 'PlayStation 3');
      assert.equal(x.minutes, 40 * H);
      assert.equal(x.year, null, 'at release: the original’s own year');
      assert.equal(x.all, true);
    }
  });
  test('"beat it on PS3, summer 2008": the summer is kept for the sheet', () => {
    const x = originalPlayOf(fr, read('beat it on PS3, summer 2008'));
    assert.equal(x.status, 'beaten');
    assert.ok(x.from?.startsWith('2008-06') && x.to?.startsWith('2008-08'), JSON.stringify(x));
  });
  test('"on PS3 in 2010": the original, in 2010', () => {
    const x = originalPlayOf(fr, read('on PS3 in 2010, 30 hours'));
    assert.equal(x.year, 2010);
  });
  test('"on PC last month, 3 hours": this version, nothing offered', () => {
    assert.equal(originalPlayOf(fr, read('on PC last month, 3 hours')), null);
    assert.equal(originalPlayOf(fr, read('2 hours last night')), null);
  });
  test('"on PS3 in 2008 and again on PC in 2026": only the PS3 play is the original’s', () => {
    const x = originalPlayOf(fr, read('on PS3 in 2008, 40 hours, and again on PC in 2026, 4 hours'));
    if (x) { assert.equal(x.all, false); assert.equal(x.on, 'PlayStation 3'); }
  });
  test('no offer when the original is yours, the game is an original, or one of several originals', () => {
    const r = read('on PS3 in 2008');
    assert.equal(originalPlayOf({ ...fr, version_of: [{ ...fr.version_of[0], game_id: 5 }] }, r), null);
    assert.equal(originalPlayOf({ year: 2008, kind: 'main', version_of: [] }, r), null);
    assert.equal(originalPlayOf({ ...fr, version_of: [fr.version_of[0], { title: 'Peace Walker', year: 2010 }] }, r), null);
    assert.equal(originalPlayOf(null, r), null);
  });
});
