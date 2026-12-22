// What makes a big series itself on its page: its map (how its games really relate) with your play on
// it, its colours, and what to play next with the reason (src/services/franchises/map.js).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { FRANCHISES } from '../src/data/franchises.js';
import { picksOf } from '../src/services/franchises/map.js';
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
