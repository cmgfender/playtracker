// "What should I play?" by a few plain words ("90s RPGs", services/ask-games.js), and "Not in the mood",
// which holds for tonight only (services/tonight.js).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork } from './suite/helpers/sessions-stats-harness.js';
import { openDb } from '../src/db.js';
import { gameTaste, leanToward, ruledOut, setGameTaste, LEAN_CAP, LEAN_FAR } from '../src/services/gametaste.js';
import { parseAsk } from '../src/services/ask-games.js';

const NOW = local(2026, 3, 18, 21);

test('plain words become a search', () => {
  const chips = (text) => parseAsk(text, 2026).chips.join(', ');
  for (const [text, want] of [
    ['90s RPGs', '1990 to 1999, Role-playing'],
    ['short co-op', 'Up to 10 h to finish, Co-op'],
    ['JRPGs from the late 90s', '1996 to 1999, Role-playing'],
    ['puzzle or strategy games under 5 hours', 'Up to 5 h to finish, Puzzle or Strategy'],
    ['open world but not horror', 'No horror, Open world'],
    ['retro platformers', 'Up to 2006, Platformer'],
    ['first-person shooters since 2015', '2015 or later, Shooter, First person'],
  ]) assert.equal(chips(text), want, text);
  assert.equal(parseAsk('something like Hades but not horror', 2026).like, 'hades');
  assert.deepEqual(parseAsk('2048', 2026).terms, ['2048']);
  assert.throws(() => parseAsk(' ', 2026), /after/);
  assert.throws(() => parseAsk('x'.repeat(161), 2026), /160/);
  for (const s of ['not ', 'a ', '9', 'or ']) { const at = performance.now(); parseAsk('x' + s.repeat(159 / s.length), 2026); assert.ok(performance.now() - at < 300); }
});

describe('picks for words, and for tonight', () => {
  let h; let g;
  const pick = (q = {}) => h.get(`/suggest?${new URLSearchParams({ seed: '1', count: '10', mode: 'new', ...q })}`);
  const titles = (r) => r.picks.map((p) => p.title).sort();
  before(async () => {
    guardNetwork(); clock.install(NOW);
    h = await startApp();
    const add = (title, year, ttb, tags) => {
      const id = Number(h.db.prepare("INSERT INTO games(title, norm_title, status, created_at, updated_at) VALUES (?, ?, 'unset', ?, ?)").run(title, title.toLowerCase(), local(2024, 1, 1), local(2024, 1, 1)).lastInsertRowid);
      h.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (NULL, ?, 'steam', ?, ?, 0, ?)").run(id, `x${id}`, title, local(2024, 1, 1));
      h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, ttb_main, summary, fetched_at) VALUES (?, ?, 'title', ?, ?, ?, 'A game about dragons.', 1)").run(id, id, title, Date.UTC(year, 5, 1), ttb);
      for (const [kind, names] of Object.entries(tags)) for (const name of names) h.db.prepare('INSERT INTO game_tags(game_id, kind, name) VALUES (?, ?, ?)').run(id, kind, name);
      return id;
    };
    g = {
      old: add('Old Quest', 1997, 2400, { genre: ['Role-playing (RPG)'], theme: ['Fantasy'] }),
      newer: add('New Quest', 2020, 2400, { genre: ['Role-playing (RPG)'], theme: ['Fantasy'] }),
      duo: add('Duo', 2018, 300, { genre: ['Puzzle'], mode: ['Co-operative'] }),
      race: add('Race', 1998, 300, { genre: ['Racing'] }),
    };
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('only games that fit, what was understood, and the words nothing matched', async () => {
    const r = await pick({ q: '90s rpgs' });
    assert.deepEqual([titles(r), r.asked], [['Old Quest'], { understood: ['1990 to 1999', 'Role-playing'], ignored: [] }]);
    assert.equal(r.excluded_counts.not_asked, 3);
    assert.deepEqual(titles(await pick({ q: 'short co-op' })), ['Duo']);
    assert.deepEqual(titles(await pick({ q: 'games like Old Quest' })), ['New Quest']);
    const odd = await pick({ q: 'racing zeppelin' });
    assert.deepEqual([titles(odd), odd.asked.ignored], [['Race'], ['zeppelin']]);
    const none = await pick({ q: 'qwerty' });
    assert.deepEqual([none.picks, none.asked], [[], { understood: [], ignored: ['qwerty'] }]);
    assert.equal((await pick()).asked, null);
  });

  test('time for this session is distinct from story length, and exact game names still work', async () => {
    for (const [q, expected] of [['I have 30 minutes', 30], ['I’ve got 45 min to play', 45], ['for half an hour', 30], ['a 20-minute session', 20], ['I have an hour', 60], ['90 mins to play', 90], ['got an hour', 60], ['15m', 15]]) {
      const r = await pick({ q, minutes: 120 });
      assert.equal(r.minutes, expected, q);
      assert.deepEqual(r.asked.ignored, [], q);
      assert.deepEqual(titles(r), titles(await pick({ minutes: expected })), q);
    }
    const r = await pick({ q: 'racing for 15 minutes', minutes: 120 });
    assert.deepEqual([titles(r), r.minutes, r.asked.session.rest], [['Race'], 15, 'racing']);
    assert.deepEqual((await pick({ q: 'racing, 45 minutes' })).asked.session, { minutes: 45, rest: 'racing' });
    assert.deepEqual((await pick({ q: '12 Minutes' })).asked.ignored, ['12', 'minutes']);
    assert.deepEqual(titles(await pick({ q: 'old quest' })), ['Old Quest']);
    assert.deepEqual(titles(await pick({ q: 'new quest' })), ['New Quest']);
    assert.equal((await pick({ q: 'under 5 hours', minutes: 120 })).minutes, 120);
    assert.deepEqual(titles(await pick({ q: 'puzzles or racing but no horror' })), ['Duo', 'Race']);
  });

  test('negated words never become positive search terms', async () => {
    assert.deepEqual(titles(await pick({ q: 'fantasy without dragons' })), []);
    assert.deepEqual(titles(await pick({ q: 'rpg but no dragons' })), []);
    assert.deepEqual(titles(await pick({ q: 'no racing or puzzles' })), ['New Quest', 'Old Quest']);
    assert.deepEqual(titles(await pick({ q: 'puzzles but no combat' })), ['Duo']);
    assert.deepEqual(titles(await pick({ q: 'puzzle or racing' })), ['Duo', 'Race']);
  });

  test('not in the mood: left out, games like it lower, and by 4 in the morning nothing is left of it', async () => {
    const score = async (id) => (await pick()).picks.find((p) => p.game_id === id);
    const before = await score(g.newer);
    const race = await score(g.race);
    await h.post('/suggest/seen', { game_id: g.old, what: 'seen' });
    const { tonight } = await h.post('/suggest/tonight', { game_id: g.old });
    assert.deepEqual(tonight, { until: local(2026, 3, 19, 4), games: [{ id: g.old, title: 'Old Quest' }] });
    const r = await pick();
    assert.ok(!titles(r).includes('Old Quest'));
    assert.equal(r.excluded_counts.tonight, 1);
    const down = await score(g.newer);
    assert.equal(before.score - down.score, 15);
    assert.ok(down.reasons.some((x) => x.id === 'tonight'));
    assert.equal((await score(g.race)).score, race.score);
    // nothing lasting: no feedback, and what is on screen tonight is not held against it
    await h.post('/suggest/seen', { game_id: g.race, what: 'seen' });
    assert.equal(h.db.prepare("SELECT value FROM settings WHERE key = 'suggest_seen'").get()?.value ?? '{}', '{}');
    assert.deepEqual((await h.get('/suggest/feedback')).items, []);
    assert.ok(!('suggest_tonight' in await h.get('/settings')));
    clock.advance(8 * 3_600_000);
    const morning = await pick();
    assert.equal(morning.tonight, null);
    assert.ok(titles(morning).includes('Old Quest'));
    clock.advance(-8 * 3_600_000);
    // undo, and reset
    assert.equal((await h.post('/suggest/tonight', { game_id: g.old, undo: true })).tonight, null);
    await h.post('/suggest/tonight', { game_id: g.old });
    assert.equal((await h.post('/suggest/tonight', { clear: true })).tonight, null);
    assert.equal((await score(g.newer)).score, before.score);
  });

  test('more or less of a genre nudges the picks, within limits, until it is taken back', async () => {
    const all = async () => new Map((await pick()).picks.map((p) => [p.game_id, p]));
    const before = await all();
    const [name] = h.db.prepare("SELECT name FROM game_tags WHERE kind = 'genre' AND game_id = ?").all(g.old).map((x) => x.name);
    const has = new Set(h.db.prepare("SELECT game_id id FROM game_tags WHERE kind = 'genre' AND name = ?").all(name).map((x) => x.id));
    await h.post('/suggest/taste', { kind: 'genre', name, lean: 'less' });
    for (const [id, p] of await all()) {
      const moved = p.score - before.get(id).score;
      if (has.has(id)) { assert.ok(moved < 0 && moved >= -9, `${p.title} ${moved}`); assert.ok(p.reasons.some((r) => r.id === 'taste')); } else assert.equal(moved, 0, p.title);
    }
    assert.equal((await all()).size, before.size); // a nudge leaves nothing out
    const d = await h.get('/suggest/taste');
    assert.deepEqual(d.tuned.genre, { [name]: 'less' });
    assert.ok(!('suggest_taste' in await h.get('/settings')));
    await h.post('/suggest/taste', { clear: true });
    assert.deepEqual([...(await all()).values()].map((p) => p.score), [...before.values()].map((p) => p.score));
    for (const body of [{}, { kind: 'mode', name: 'x', lean: 'more' }, { kind: 'genre', name: '__proto__', lean: 'more' }, { kind: 'genre', name, lean: 'lots' }, { kind: 'dial', name: 'constructor', lean: 'more' }, { kind: 'dial', name: 'praise', lean: 'less' }]) assert.throws(() => setGameTaste(h.db, null, body), { status: 400 });
  });

  test('never: a genre’s games leave the picks, but not one you are playing, Keep going or what you ask for', async () => {
    const ids = async (q = '') => (await h.get(`/suggest?count=50&seed=7${q}`)).picks.map((p) => p.game_id);
    const before = await ids();
    const [name] = h.db.prepare("SELECT name FROM game_tags WHERE kind = 'genre' AND game_id = ?").all(g.old).map((x) => x.name);
    const has = new Set(h.db.prepare("SELECT game_id id FROM game_tags WHERE kind = 'genre' AND name = ?").all(name).map((x) => x.id));
    assert.ok(before.some((id) => has.has(id)) && before.some((id) => !has.has(id)));
    const keep = await ids('&mode=keep');
    await h.post('/suggest/taste', { kind: 'genre', name, lean: 'never' });
    assert.deepEqual([...ruledOut(h.db)].sort(), [...has].sort());
    const after = await h.get('/suggest?count=50&seed=7');
    assert.deepEqual(after.picks.map((p) => p.game_id), before.filter((id) => !has.has(id)), 'only those games go, and nothing else moves');
    assert.equal(after.excluded_counts.ruled_out, before.filter((id) => has.has(id)).length);
    assert.deepEqual(await ids('&mode=keep'), keep);
    // one you are in the middle of stays
    const was = h.db.prepare('SELECT status FROM games WHERE id = ?').get(g.old).status;
    h.db.prepare("UPDATE games SET status = 'playing' WHERE id = ?").run(g.old);
    assert.ok((await ids()).includes(g.old));
    h.db.prepare('UPDATE games SET status = ? WHERE id = ?').run(was, g.old);
    assert.ok(!(await ids()).includes(g.old));
    assert.deepEqual((await h.get('/suggest/taste')).doubts, []);
    // taken back with one tap, or by starting over
    await h.post('/suggest/taste', { kind: 'genre', name, lean: 'same' });
    assert.deepEqual(await ids(), before);
    assert.equal(ruledOut(h.db), null);
    await h.post('/suggest/taste', { kind: 'theme', name: 'No such theme', lean: 'never' });
    assert.deepEqual(await ids(), before);
    await h.post('/suggest/taste', { clear: true });
    for (const body of [{ kind: 'developer', name: 'x', lean: 'never' }, { kind: 'dial', name: 'length', lean: 'never' }, { kind: 'genre', name, lean: 'more', firm: true }, { kind: 'dial', name: 'length', lean: 'less', firm: 'yes' }]) assert.throws(() => setGameTaste(h.db, null, body), { status: 400 }, JSON.stringify(body));
  });

  test('a lot: a dial pulls harder the same way, within its own limit, and goes when the dial does', async () => {
    const all = async () => new Map((await pick()).picks.map((p) => [p.game_id, p.score]));
    const before = await all();
    await h.post('/suggest/taste', { kind: 'dial', name: 'length', lean: 'less' });
    const some = await all();
    assert.deepEqual((await h.post('/suggest/taste', { kind: 'dial', name: 'length', lean: 'less', firm: true })).tuned.firm, { length: true });
    const lot = await all();
    let further = 0;
    for (const [id, was] of before) {
      const a = some.get(id) - was; const b = lot.get(id) - was;
      assert.ok(Math.sign(a) === Math.sign(b) || a === 0 || b === 0, `${id} ${a} ${b}`);
      assert.ok(Math.abs(b) >= Math.abs(a) && Math.abs(b) <= LEAN_FAR * 100 + 1, `${id} ${a} ${b}`);
      if (Math.abs(b) > Math.abs(a)) further++;
    }
    assert.ok(further > 0);
    for (const x of leanToward(h.db, [...before.keys()]).values()) assert.ok(Math.abs(x.by) <= LEAN_FAR && !('far' in x));
    assert.ok(LEAN_FAR > LEAN_CAP);
    assert.deepEqual((await h.post('/suggest/taste', { kind: 'dial', name: 'length', lean: 'less', firm: false })).tuned.firm, {});
    assert.deepEqual([...(await all())], [...some]);
    await h.post('/suggest/taste', { kind: 'dial', name: 'length', lean: 'more', firm: true });
    assert.deepEqual((await h.post('/suggest/taste', { kind: 'dial', name: 'length', lean: 'same' })).tuned.firm, {});
    assert.deepEqual([...(await all())], [...before]);
    // a lot kept for a dial that is not set means nothing
    h.db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES('suggest_taste', ?)").run(JSON.stringify({ firm: { length: true, age: 'yes' }, genre: { X: 'never' }, developer: { Y: 'never' } }));
    const odd = gameTaste(h.db).tuned;
    assert.deepEqual([odd.firm, odd.genre, odd.developer], [{}, { X: 'never' }, {}]);
    await h.post('/suggest/taste', { clear: true });
  });

  test('shorter, newer, well reviewed: a game moves by what is known of it, and says why', async () => {
    const all = async () => new Map((await pick()).picks.map((p) => [p.game_id, p]));
    const before = await all();
    const moved = async (name, lean) => {
      await h.post('/suggest/taste', { kind: 'dial', name, lean });
      const now = await all();
      await h.post('/suggest/taste', { clear: true });
      return { by: (id) => now.get(id).score - before.get(id).score, why: (id) => now.get(id).reasons.find((r) => r.id === 'taste')?.text };
    };
    const short = await moved('length', 'less');
    assert.ok(short.by(g.duo) > 0 && short.by(g.old) < 0 && short.by(g.old) >= -9);
    assert.deepEqual([short.why(g.duo), short.why(g.old)], ['You asked for shorter games', 'You asked for shorter games, so it moved down']);
    const recent = await moved('age', 'more');
    assert.ok(recent.by(g.old) < 0);
    // nobody has reviewed these: nothing to go by, so nothing moves
    const good = await moved('praise', 'more');
    assert.deepEqual([good.by(g.old), good.why(g.old)], [0, undefined]);
  });
});

test('your own ratings push back, and no number of settings passes the limit', () => {
  const db = openDb(':memory:');
  const settings = { set: (o) => { for (const [k, v] of Object.entries(o)) db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, JSON.stringify(v)); } };
  const add = (id, rating, tags) => {
    db.prepare("INSERT INTO games(id, title, norm_title, status, rating, created_at, updated_at) VALUES (?, ?, ?, 'unset', ?, 0, 0)").run(id, `G${id}`, `g${id}`, rating);
    db.prepare("INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, 'manual', ?, 'x', ?, 0)").run(id, `m${id}`, rating == null ? 0 : 120);
    for (const [kind, name] of tags) db.prepare('INSERT INTO game_tags(game_id, kind, name) VALUES (?, ?, ?)').run(id, kind, name);
  };
  for (let i = 1; i <= 4; i++) add(i, 9, [['genre', 'Puzzle']]);
  for (let i = 5; i <= 8; i++) add(i, 4, [['genre', 'Racing'], ['theme', 'Speed']]);
  add(20, null, [['genre', 'Puzzle']]);
  add(21, null, [['genre', 'Racing'], ['theme', 'Speed'], ['developer', 'Fast Co']]);
  const by = (id) => leanToward(db, [20, 21]).get(id)?.by ?? 0;
  setGameTaste(db, settings, { kind: 'genre', name: 'Puzzle', lean: 'less' });
  assert.equal(by(20), -LEAN_CAP / 2);
  assert.deepEqual(gameTaste(db).doubts, [{ kind: 'genre', name: 'Puzzle', lean: 'less' }]);
  setGameTaste(db, settings, { kind: 'genre', name: 'Puzzle', lean: 'more' });
  assert.equal(by(20), LEAN_CAP);
  for (const [kind, name] of [['genre', 'Racing'], ['theme', 'Speed'], ['developer', 'Fast Co']]) setGameTaste(db, settings, { kind, name, lean: 'less' });
  assert.equal(by(21), -LEAN_CAP);
  assert.deepEqual(gameTaste(db).genre.map((x) => [x.name, x.games, x.average]), [['Puzzle', 4, 9], ['Racing', 4, 4]]);
  db.close();
});
