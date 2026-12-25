// What makes a big series itself on its page: its map (how its games really relate) with your play on
// it, its colours, and what to play next with the reason (src/services/franchises/map.js).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { FRANCHISES } from '../src/data/franchises.js';
import { picksOf } from '../src/services/franchises/map.js';
import { launchDays } from '../src/services/franchises/launch.js';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';

const NOW = local(2026, 3, 18, 15);
const by = new Map(FRANCHISES.map((f) => [f.id, f]));

describe('the curated maps', () => {
  test('the best-known series have a map and colours of their own', () => {
    for (const id of ['zelda', 'super-mario', 'halo', 'final-fantasy', 'resident-evil', 'call-of-duty', 'assassins-creed', 'metal-gear', 'grand-theft-auto', 'kingdom-hearts', 'god-of-war', 'persona', 'mario-kart']) {
      assert.ok(by.get(id).map?.rows.length >= 2, `${id} has a map`);
      assert.equal(by.get(id).look?.length, 2, `${id} has its colours`);
    }
  });

  test('a map of a whole series leaves no main game out', () => {
    const titles = (m) => new Set([...m.rows.flatMap((r) => (m.kind === 'numbers' ? [r[1], ...r[2]] : r[2])), ...(m.cols || [])].map((c) => (Array.isArray(c) ? c[0] : c)));
    // (Grand Theft Auto 2 is set in Anywhere City, on no map of its three)
    const LEFT = { 'grand-theft-auto': ['Grand Theft Auto 2'] };
    const mapped = FRANCHISES.filter((f) => f.map);
    assert.ok(mapped.length >= 84, `${mapped.length} maps`);
    for (const { id } of mapped) {
      const f = by.get(id); const on = titles(f.map);
      assert.deepEqual(f.entries.filter((e) => (e[2] || 'main') === 'main' && !on.has(e[1])).map((e) => e[1]), LEFT[id] || [], `${id}: main games not on its map`);
    }
  });

  test('a map told by the story agrees with the story order where the file has one', () => {
    // a grid's columns run in story order; elsewhere each row does, a row being one person, place or
    // branch (Ace Attorney's prosecutor has his own)
    for (const f of FRANCHISES.filter((x) => x.map && x.story)) {
      const name = (c) => (Array.isArray(c) ? c[0] : c);
      for (const row of f.map.cols ? [f.map.cols] : f.map.rows.map((r) => (f.map.kind === 'numbers' ? [r[1], ...r[2]] : r[2]))) {
        const seq = row.map(name).filter((t) => f.story.includes(t));
        assert.deepEqual(seq, f.story.filter((t) => seq.includes(t)), f.id);
      }
    }
  });
});

describe('a map and what to play next, in a library', () => {
  let h; const id = {};
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    const meta = h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, 0)");
    let n = 1;
    const add = async (key, title, year, hours, day) => {
      const g = await addGame(h, title); id[key] = g; meta.run(g, n++, title, Date.UTC(year, 5, 1));
      for (let i = 0; i < hours; i += 5) await logSession(h, g, local(2025, 6, day, 8) + i * 86_400_000, 300);
    };
    await add('oot', 'The Legend of Zelda: Ocarina of Time', 1998, 50, 1);
    await add('totk', 'The Legend of Zelda: Tears of the Kingdom', 2023, 30, 2);
    await add('la', "The Legend of Zelda: Link's Awakening", 1993, 5, 3);
    await add('stars', 'Super Mario 3D All-Stars', 2020, 0, 1);
    await add('re', 'Resident Evil HD Remaster', 2014, 10, 5);
    await add('xvi', 'Final Fantasy XVI', 2023, 20, 6);
    await logSession(h, id.re, local(2026, 3, 10, 20), 60); // lately
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });
  const picks = (f) => f.picks.map((p) => [p.why, p.title]);

  test('Zelda: the timeline that splits, with what you played on each branch', async () => {
    const f = await h.get('/franchises/zelda');
    assert.equal(f.map.kind, 'tree');
    assert.deepEqual(f.map.rows.map((r) => [r.role, r.played, r.total]), [['trunk', 1, 4], ['branch', 1, 9], ['branch', 0, 3], ['branch', 0, 3], ['apart', 1, 2]]);
    const at = (c) => f.items.find((it) => it.key === c.key).title;
    assert.equal(at(f.map.rows[0].cells.at(-1)), 'The Legend of Zelda: Ocarina of Time');
    assert.deepEqual(f.look, by.get('zelda').look);
  });

  test('next: from the line you play most, and the newest', async () => {
    const f = await h.get('/franchises/zelda');
    // 3D by hours; nothing of it comes after Tears of the Kingdom, so the closest before it
    assert.deepEqual(picks(f), [['line', 'The Legend of Zelda: Breath of the Wild'], ['newest', 'The Legend of Zelda: Echoes of Wisdom']]);
    assert.deepEqual([f.picks[0].line, f.picks[0].played, f.picks[0].total], ['3D', 2, 7]);
  });

  test('next: one in a collection you have; an online world is not a game to finish next; one played lately to carry on', async () => {
    const mario = await h.get('/franchises/super-mario');
    const yours = mario.picks.find((p) => p.why === 'yours');
    assert.deepEqual([yours.title, yours.via, yours.game_id], ['Super Mario Galaxy', 'Super Mario 3D All-Stars', id.stars]);
    const ff = await h.get('/franchises/final-fantasy');
    assert.ok(ff.picks.length && !ff.picks.some((p) => /XI$|XIV/.test(p.title)), JSON.stringify(picks(ff)));
    const re = await h.get('/franchises/resident-evil');
    assert.deepEqual(picks(re)[0], ['carry_on', 'Resident Evil HD Remaster']);
    assert.ok(!re.picks.some((p) => p.title === 'Resident Evil (2002)'), 'the 2002 remake was played as its remaster');
    // a remaster on the map: its original's place
    assert.equal(re.map.rows.find((r) => r.name === 'Jill Valentine').played, 1);
  });

  test('nothing of it yours: the first; a series with no map has none', async () => {
    const f = await h.get('/franchises/metal-gear');
    assert.ok(f.picks.some((p) => p.why === 'start' && p.title === 'Metal Gear'));
    assert.ok(f.picks.every((p) => p.game_id === null));
    const o = await h.get('/franchises/madden-nfl');
    assert.equal(o.map, null);
  });
});

test('picks: at most three, never one not out yet, and with everything played the one not marked finished', () => {
  const it = (key, year, state, minutes = 0, more = {}) => ({ key, title: key, year, kind: 'main', state, via: null, of: [], versions: [], game: state === 'missing' ? null : { id: 1, minutes, last_day: '2020-01-01' }, ...more });
  const now = new Date(2026, 5, 1).getTime();
  assert.deepEqual(picksOf([it('a', 2001, 'finished', 60), it('b', 2026, 'missing')], { now }), [], 'this year, not in the library: it may not be out');
  assert.deepEqual(picksOf([it('a', 2001, 'finished', 60), it('b', 2005, 'played', 90), it('c', 2006, 'played', 30)], { now }).map((p) => [p.why, p.key]), [['finish', 'b']]);
  assert.deepEqual(picksOf([it('a', 2001, 'missing'), it('b', 2025, 'missing'), it('c', 2026, 'missing')], { now }).map((p) => [p.why, p.key]), [['recent', 'b']], 'a newer one this year: not called the newest');
  const many = picksOf([1, 2, 3, 4, 5].map((i) => it(`g${i}`, 2000 + i, 'owned')), { lines: [], next: { title: 'g1', year: 2001 }, now });
  assert.ok(many.length <= 3);
  assert.equal(new Set(many.map((p) => p.key)).size, many.length);
});

test('picks: a curated game of this year is out, and one suggestion makes room for what you skipped or have not reached', () => {
  const now = local(2026, 11, 24, 15);
  const it = (key, year, state, more = {}) => ({ key, year, title: key, kind: 'main', state, curated: true, ...more });
  const why = (items, next) => picksOf(items, { next, now }).map((p) => [p.why, p.key]);
  assert.deepEqual(why([it('V', 2013, 'finished'), it('VI', 2026, 'missing')], { title: 'VI', year: 2026 }), [['newest', 'VI']]);
  assert.deepEqual(why([it('V', 2013, 'finished'), it('VI', 2026, 'missing', { curated: false })], { title: 'VI', year: 2026 }), [], 'not known to be out');
  // the next one is the newest too: then what was skipped, the closest first
  const four = [it('One', 1995, 'missing'), it('Two', 2000, 'missing'), it('Three', 2010, 'played'), it('Four', 2021, 'missing')];
  assert.deepEqual(why(four, { title: 'Four', year: 2021 }), [['newest', 'Four'], ['before', 'Two'], ['before', 'One']]);
  const five = [it('One', 1995, 'played'), it('Two', 2000, 'missing'), it('Three', 2010, 'missing'), it('Four', 2021, 'missing')];
  assert.deepEqual(why(five, { title: 'Two', year: 2000 }), [['newest', 'Four'], ['order', 'Two']], 'two are enough');
  const last = [it('One', 1995, 'played'), it('Two', 2000, 'missing', { play: 'mmo' }), it('Three', 2010, 'missing')];
  assert.deepEqual(why(last, { title: 'Three', year: 2010 }), [['newest', 'Three']], 'an online world is no game to finish');
  const mid = [it('One', 1995, 'played'), it('Two', 2000, 'missing'), it('Three', 2010, 'missing')];
  assert.deepEqual(why(mid, { title: 'Three', year: 2010 }), [['newest', 'Three'], ['after', 'Two']]);
});

test('picks: the newest not out yet does not end the suggestions: one after the last you played, else the closest before it', () => {
  const now = local(2026, 3, 18, 15);
  const main = (key, year, state) => ({ key, year, title: key, kind: 'main', state });
  const why = (items, next) => picksOf(items, { next, now }).filter((p) => p.why === 'order').map((p) => p.key);
  const soon = { title: 'Four', year: 2026 };
  // everything after the last played is still to come: back to the closest one skipped
  assert.deepEqual(why([main('One', 2001, 'missing'), main('Two', 2004, 'missing'), main('Three', 2006, 'played'), main('Four', 2026, 'missing')], soon), ['Two']);
  // one left after the last played
  assert.deepEqual(why([main('One', 2001, 'played'), main('Two', 2004, 'missing'), main('Three', 2006, 'missing'), main('Four', 2026, 'missing')], soon), ['Two']);
  // the one named is out: it leads, as before
  assert.deepEqual(why([main('One', 2001, 'played'), main('Two', 2003, 'missing'), main('Three', 2004, 'missing'), main('Four', 2026, 'missing')], { title: 'Two', year: 2003 }), ['Two']);
});

test("a series' standing counts the series the list shows, and its order played has a place for each release", async () => {
  guardNetwork(); clock.install(NOW);
  const h = await startApp();
  try {
    const add = async (title, year, hours, day) => {
      const g = await addGame(h, title);
      h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, 0)").run(g, 9000 + g, title, Date.UTC(year, 5, 1));
      for (let i = 0; i < hours; i += 5) await logSession(h, g, local(2025, 6, day, 8) + i * 86_400_000, 300);
      return g;
    };
    await add('Halo 3', 2007, 10, 1);
    await add('Halo: Reach', 2010, 5, 2);
    await add('Fable II', 2008, 5, 3);
    await add('Metro Exodus Demo', 2019, 20, 4);
    const list = (await h.get('/franchises')).items.filter((f) => f.minutes > 0);
    for (const [i, f] of list.entries()) {
      const l = await h.get(`/legends/series/${f.id}`);
      assert.deepEqual([l.standing.rank, l.standing.of], [i + 1, list.length], f.id);
    }
    const halo = await h.get('/franchises/halo');
    assert.equal(halo.your_order.games.length, 2);
    for (const o of halo.your_order.games) assert.equal(halo.items.find((it) => it.key === o.key).game.id, o.id);
  } finally { await h.close(); clock.uninstall(); restoreNetwork(); }
});

test('a copy played before it came out counts from the game it is a release of', async () => {
  guardNetwork(); clock.install(NOW);
  const h = await startApp();
  try {
    const add = async (title, year, day) => {
      const g = await addGame(h, title);
      h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, 0)").run(g, 9000 + g, title, Date.UTC(year, 5, 1));
      await logSession(h, g, local(...day), 300);
      return g;
    };
    const old = await add('Perfect Dark', 2010, [2000, 6, 1, 8]); // the 2010 release, known from 2000
    const zero = await add('Perfect Dark Zero', 2005, [2005, 12, 1, 8]);
    const f = await h.get('/franchises/perfect-dark');
    const by = new Map(f.your_order.games.map((g) => [g.id, g]));
    assert.deepEqual([by.get(old).year, by.get(old).known_from, by.get(zero).known_from], [2010, 2000, undefined]);
    assert.equal(f.your_order.in_release_order, 1, '2000 then 2005, not 2010 then 2005');
  } finally { await h.close(); clock.uninstall(); restoreNetwork(); }
});

test('titles as stores sell them land on the game they are', async () => {
  const { matchTitle } = await import('../src/services/franchises/match.js');
  for (const [title, year, entry] of [['Castlevania LoS', 2010, 'Castlevania: Lords of Shadow'], ['Monkey Island 2: SE', 2010, "Monkey Island 2 Special Edition: LeChuck's Revenge"],
    ["Sid Meier's Civilization III: Complete", 2004, "Sid Meier's Civilization III"], ['RollerCoaster Tycoon 3: Platinum!', 2008, 'RollerCoaster Tycoon 3'], ['Sonic The Hedgehog (Arcade)', 2007, 'Sonic the Hedgehog'],
    ['Star Wars: Battlefront 2 (Classic, 2005)', 2009, 'Star Wars: Battlefront II'], ['Far Cry Instincts Predator', 2006, 'Far Cry Instincts: Predator'], ['Pokémon Pokopia', 2026, 'Pokémon Pokopia']]) {
    const m = matchTitle(title, { year });
    assert.equal(m?.entry?.title ?? m?.entry, entry, title);
  }
});

test('launch day only with proof: an achievement or tracked play within a day of the release, never an estimate', async () => {
  guardNetwork(); clock.install(NOW);
  const h = await startApp();
  try {
    const OUT = { y: 2015, m: 10, d: 27 };
    const add = async (title, year = OUT.y) => {
      const g = await addGame(h, title);
      h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, 0)").run(g, 9500 + g, title, Date.UTC(year, OUT.m - 1, OUT.d));
      return g;
    };
    const entry = (g) => h.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(g).id;
    const unlock = (g, at) => h.db.prepare("INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, 'a', 'First', 1, ?, 0, 0)").run(entry(g), at);
    const day = (n) => local(OUT.y, OUT.m, OUT.d + n, 20);
    const earned = await add('Earned that night'); unlock(earned, day(0));
    const eve = await add('Opened the evening before'); unlock(eve, day(-1));
    const later = await add('Earned three days on'); unlock(later, day(3));
    const tracked = await add('Tracked'); await logSession(h, tracked, day(0), 60);
    const guessed = await add('Said to be when it came out');
    await logSession(h, guessed, day(0), 60);
    h.db.prepare('UPDATE play_days SET estimated = 1, basis = 4 WHERE game_id = ?').run(guessed);
    const port = await add('Its port', 2019); unlock(port, local(2019, 10, 27, 20));
    const none = await addGame(h, 'No date known');
    const got = launchDays(h.db, [earned, eve, later, tracked, guessed, port, none].map((id) => ({ id, uid: String(id), year: 2015 })));
    assert.deepEqual([earned, eve, later, tracked, guessed].map((id) => got.get(String(id)).launch), [true, true, false, true, false]);
    assert.equal(got.get(String(earned)).released, '2015-10-27');
    assert.equal(got.has(String(port)), false, 'its known date is another release');
    assert.equal(got.has(String(none)), false);
    assert.equal(launchDays(h.db, [{ id: earned, uid: `${earned}:3`, year: 2015 }]).size, 0, 'a game told in parts: which part is not known');
  } finally { await h.close(); clock.uninstall(); restoreNetwork(); }
});

test('the list says what the page says: the same first suggestion, and a step for each main game', async () => {
  guardNetwork(); clock.install(NOW);
  const h = await startApp();
  try {
    const g = await addGame(h, 'Halo 3'); await logSession(h, g, local(2025, 6, 1, 8), 300);
    await addGame(h, 'Halo 4');
    const row = (await h.get('/franchises')).items.find((f) => f.id === 'halo');
    const page = await h.get('/franchises/halo');
    assert.deepEqual([row.pick.title, row.pick.why], [page.picks[0].title, page.picks[0].why]);
    assert.equal(row.steps.length, page.mainline.total);
    assert.deepEqual([row.steps[2], [...row.steps].filter((c) => c === 'p').length, [...row.steps].filter((c) => c === 'o').length], ['p', 1, 1]);
  } finally { await h.close(); clock.uninstall(); restoreNetwork(); }
});

test('launch days are counted once in the list, and the rarest achievements are few, earned and from more than one game', async () => {
  guardNetwork(); clock.install(NOW);
  const h = await startApp();
  try {
    const add = async (title, day, rarities = []) => {
      const g = await addGame(h, title); const [y, m, d] = day;
      h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, 0)").run(g, 9700 + g, title, Date.UTC(y, m - 1, d));
      await logSession(h, g, local(y, m, d, 20), 60);
      const e = h.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(g).id;
      rarities.forEach((r, i) => h.db.prepare("INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, rarity, first_seen_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?, 0, 0)").run(e, `a${i}`, `A${i}`, r === 0.2 ? 0 : 1, r));
      return g;
    };
    const h3 = await add('Halo 3', [2007, 9, 25], [1, 2, 3, null, 60, 0.2]);
    const h4 = await add('Halo 4', [2012, 11, 6], [4, 24.9, 25]);
    const list = await h.get('/franchises');
    assert.deepEqual([list.launch_days, list.items.find((f) => f.id === 'halo').launch_days], [2, 2]);
    const { rarest } = await h.get('/franchises/halo');
    assert.equal(rarest.unlocked, 8, 'one of the nine is not earned');
    assert.deepEqual(rarest.items.map((x) => [x.game_id, x.rarity]), [[h3, 1], [h3, 2], [h4, 4], [h4, 24.9]], 'two a game, under 25%, never a locked one');
    // taken out of the history: neither its day nor its achievements count
    const e = h.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(h3).id;
    await h.patch(`/entries/${e}`, { excluded: true });
    assert.equal((await h.get('/franchises')).launch_days, 1);
    assert.deepEqual((await h.get('/franchises/halo')).rarest.items.map((x) => x.game_id), [h4, h4]);
  } finally { await h.close(); clock.uninstall(); restoreNetwork(); }
});

test('picks: the line you play goes on with its next main game, a spin-off between them only when no main one is left', () => {
  const now = local(2026, 3, 18, 15);
  const it = (key, year, state, kind = 'main') => ({ key, year, title: key, kind, state, via: null, of: [], versions: [], game: state === 'missing' ? null : { id: 1, minutes: 600, last_day: '2020-01-01' } });
  const line = (...items) => picksOf(items, { lines: [{ name: 'L', played: 1, total: items.length, keys: items.map((x) => x.key) }], now }).find((p) => p.why === 'line')?.key;
  assert.equal(line(it('Breath', 2017, 'played'), it('Calamity', 2020, 'missing', 'spinoff'), it('Tears', 2023, 'missing')), 'Tears');
  assert.equal(line(it('Breath', 2017, 'played'), it('Calamity', 2020, 'missing', 'spinoff')), 'Calamity', 'nothing else in it is left');
  assert.equal(line(it('First', 2001, 'missing'), it('Side', 2003, 'missing', 'spinoff'), it('Last', 2005, 'played')), 'First', 'before the last played, the same');
});
