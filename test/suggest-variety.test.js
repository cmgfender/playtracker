// "What should I play?" beyond the score: one objection counts once and covers the game's other
// editions, a snooze leaves nothing behind, reset puts the list back, and near-ties go to another
// series or studio (playtracker issue 616).
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, DAY } from './suite/helpers/sessions-stats-harness.js';

const NOW = local(2026, 3, 18, 15);

describe('what should I play? repeated feedback and variety', () => {
  let h;
  const add = (title, { status = 'unset', rating = null, favorite = 0, score = null, released = null, tags = {}, minutes = 0, last = null } = {}) => {
    const id = Number(h.db.prepare('INSERT INTO games(title, norm_title, status, rating, favorite, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(title, title.toLowerCase(), status, rating, favorite, local(2024, 1, 1), local(2024, 1, 1)).lastInsertRowid);
    h.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at) VALUES (NULL, ?, 'steam', ?, ?, ?, ?, ?)").run(id, `x${id}`, title, minutes, local(2024, 1, 1), last);
    h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, rating, rating_count, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, ?, ?, 1)").run(id, id, title, score, score == null ? null : 500, released);
    for (const [kind, names] of Object.entries(tags)) for (const name of names) h.db.prepare('INSERT INTO game_tags(game_id, kind, name) VALUES (?, ?, ?)').run(id, kind, name);
    return id;
  };
  const get = (q) => h.get(`/suggest?${new URLSearchParams({ mode: 'new', minutes: '45', seed: '1', count: '5', ...q })}`);
  const titles = (r) => r.picks.map((p) => p.title);
  const say = (game_id, action, more = {}) => h.post('/suggest/feedback', { game_id, action, ...more });
  // the list as it reads: ids, scores and reasons
  const list = async (q) => (await get(q)).picks.map((p) => [p.game_id, p.score, p.reasons.map((x) => x.text)]);

  before(async () => { guardNetwork(); clock.install(NOW); h = await startApp(); });
  beforeEach(() => { clock.set(NOW); h.db.exec("DELETE FROM entries; DELETE FROM games; DELETE FROM settings WHERE key LIKE 'suggest_%'"); });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  // enough ratings, following the critics, for a forecast that may order picks
  const rated = (n = 60) => { for (let i = 0; i < n; i++) add(`Rated ${i}`, { status: 'completed', rating: 3 + (i % 7), score: 50 + (i % 7) * 7, minutes: 300, last: local(2024, 1, 1) + i * DAY }); };

  const SERIES = { genre: ['Adventure', 'Puzzle'], theme: ['Mystery'], franchise: ['Lantern'], developer: ['North'] };
  const small = () => ({
    game: add('Lantern', { score: 80, tags: SERIES }), edition: add('Lantern Remastered', { score: 80, tags: SERIES }),
    sequel: add('Lantern 2', { score: 80, tags: SERIES }), studio: add('Harbor', { score: 80, tags: { genre: ['Racing'], developer: ['North'] } }),
    other: add('Quarry', { score: 80, tags: { genre: ['Strategy'], developer: ['South'] } }),
  });

  test('a snooze, its end, "Not for me" said twice and reset', async () => {
    const g = small();
    const start = await list();
    const score = (l, id) => l.find((x) => x[0] === id)?.[1];
    assert.equal(start.length, 5);

    await say(g.game, 'snooze');
    let r = await get();
    assert.deepEqual([r.excluded_counts.snoozed, titles(r).sort()], [2, ['Harbor', 'Lantern 2', 'Quarry']], 'both editions');
    assert.equal(r.picks.find((p) => p.game_id === g.sequel).score, score(start, g.sequel), 'not now is no dislike');
    clock.advance(8 * DAY);
    const after = await list();
    clock.set(NOW);
    assert.deepEqual(new Set(after.map((x) => x[0])), new Set(start.map((x) => x[0])));
    assert.ok(!JSON.stringify(after).includes('not for you'));

    await say(g.game, 'less');
    const once = await list();
    assert.deepEqual(new Set(once.map((x) => x[0])), new Set([g.sequel, g.studio, g.other]));
    assert.equal(score(start, g.sequel) - score(once, g.sequel), 10);
    assert.equal(score(once, g.studio), score(start, g.studio), 'one studio makes very different games');
    await say(g.game, 'less');
    assert.deepEqual(await list(), once, 'the same objection again');
    await say(g.edition, 'less');
    assert.deepEqual((await list()).map((x) => x.slice(0, 2)), once.map((x) => x.slice(0, 2)), 'and about its other edition');

    await say(g.game, 'reset'); await say(g.edition, 'reset');
    assert.deepEqual(await list(), start);
  });

  test('an edition you play, rated or took up stays, and so does another game of the same name', async () => {
    const no = add('Prey', { released: local(2006, 7, 11) });
    add('Prey ', { released: local(2017, 5, 5) });
    add('Prey Remastered', { released: local(2024, 5, 5) });
    const fav = add('Prey HD', { favorite: 1 });
    const took = add('Prey Complete Edition');
    await say(took, 'wanted'); await say(no, 'never');
    const r = await get();
    assert.deepEqual(r.picks.map((p) => p.title).sort(), ['Prey ', 'Prey Complete Edition', 'Prey HD']);
    assert.equal(r.excluded_counts.never, 2);
    assert.ok(r.picks.some((p) => p.game_id === fav));
    // asked for in words: only the copy it was said of
    assert.ok(titles(await get({ q: 'prey' })).includes('Prey Remastered'));
  });

  test('a near-tie goes to another series or studio, and the first pick stays', async () => {
    rated();
    const lantern = Array.from({ length: 6 }, (_, i) => add(`Lantern ${i + 1}`, { score: 82, tags: { franchise: ['Lantern'], developer: ['North'] } }));
    const others = ['Quarry', 'Harbor'].map((t) => add(t, { score: 81, tags: { developer: [`${t} Team`] } }));
    for (let seed = 1; seed <= 12; seed++) {
      const all = (await get({ seed, count: '8' })).picks.map((p) => p.game_id);
      assert.equal(new Set(all).size, 8, 'nobody is lost or shown twice');
      const three = (await get({ seed, count: '3' })).picks.map((p) => p.game_id);
      assert.ok(others.every((x) => three.includes(x)), `seed ${seed}`);
      assert.equal((await get({ seed, count: '1' })).picks[0].game_id, three[0]);
      assert.deepEqual((await get({ seed, count: '3' })).picks.map((p) => p.game_id), three);
    }
    // asked for the series: all of it
    const words = await get({ q: 'Lantern', count: '3' });
    assert.ok(words.picks.every((p) => lantern.includes(p.game_id)), titles(words).join());
  });

  test('variety takes no clearly weaker game, and none you spoke against', async () => {
    rated();
    for (let i = 1; i <= 4; i++) add(`Lantern ${i}`, { score: 90, tags: { franchise: ['Lantern'] } });
    add('Weaker', { score: 74, tags: { developer: ['South'] } });
    for (let seed = 1; seed <= 6; seed++) assert.ok(titles(await get({ seed, count: '3' })).every((t) => t.startsWith('Lantern')), `seed ${seed}`);
  });

  test('without a forecast the order is left alone', async () => {
    rated(10);
    for (let i = 1; i <= 6; i++) add(`Lantern ${i}`, { score: 82, tags: { franchise: ['Lantern'] } });
    add('Quarry', { score: 82, tags: { developer: ['South'] } });
    let without = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const all = titles(await get({ seed, count: '7' })); const three = titles(await get({ seed, count: '3' }));
      assert.deepEqual(three, all.slice(0, 3));
      if (!three.includes('Quarry')) without++;
    }
    assert.ok(without > 0);
  });

  test('documented', async () => {
    const text = JSON.stringify((await h.get('/api/openapi.json')).paths['/api/v1/suggest']);
    for (const word of ['other editions', 'the first pick never changes']) assert.ok(text.includes(word), word);
  });
});
