// How much you might enjoy a game you have not played (services/enjoyment.js) and its part in
// "What should I play?": it is learned only where it beats the usual rating on ratings held back
// from it, it orders games that are otherwise close and no more, and it never becomes a rating.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, DAY } from './suite/helpers/sessions-stats-harness.js';
import { dataVersion } from '../src/services/stats.js';
import { learn, MIN_RATINGS } from '../src/services/enjoyment.js';

const NOW = local(2026, 3, 18, 15);
const GENRES = ['Puzzle', 'Shooter', 'Racing', 'Sport', 'Adventure', 'Platform', 'Strategy', 'Role-playing (RPG)'];
const random = (s) => () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const bell = (r) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
const whole = (x) => Math.max(1, Math.min(10, Math.round(x)));
/** n rated games, their ratings from how(game, noise) */
function player(seed, n, how) {
  const r = random(seed);
  return Array.from({ length: n }, (_, i) => {
    const g = { id: i + 1, title: `Title ${String.fromCharCode(97 + (i % 26))}${i}q`, score: 77 + 8 * bell(r), votes: Math.round(20 + 900 * r()), at: 1000 + i, tags: { genre: [GENRES[Math.floor(r() * 8)]] } };
    g.rating = whole(how(g, bell(r)));
    return g;
  });
}
const critic = (g, z) => 7 + (g.score - 77) / 6 + 0.8 * z;
const rpgFan = (g, z) => 6 + (g.tags.genre[0].startsWith('Role') ? 3 : 0) - (g.tags.genre[0] === 'Sport' ? 2 : 0) + 0.8 * z;

describe('a forecast is learned only where it proves itself', () => {
  test('ratings that follow the IGDB score: that alone is used, and lands closer than the usual rating', () => {
    const m = learn(player(1, 120, critic));
    assert.equal(m.clues, 'score');
    assert.equal(m.ranks, true);
    assert.ok(m.check.error < 0.8 * m.check.usual_error, JSON.stringify(m.check));
    assert.ok(m.check.later_error < m.check.later_usual_error);
    assert.ok(m.predict({ score: 92, votes: 500 }).value > m.predict({ score: 65, votes: 500 }).value + 2);
  });

  test('few votes count for little, none for nothing', () => {
    const m = learn(player(1, 120, critic));
    const by = (votes) => m.predict({ score: 95, votes }).value;
    assert.ok(by(2) < by(40) && by(40) < by(2000));
    assert.deepEqual(m.predict({ score: null, votes: null }).by, []);
    assert.deepEqual(m.predict({ score: 95, votes: 0 }).by, []);
  });

  test('ratings that follow a genre: the genre is learned', () => {
    const m = learn(player(2, 160, rpgFan));
    assert.match(m.clues, /taste/);
    const at = (genre) => m.predict({ score: 77, votes: 300, tags: { genre: [genre] } }).value;
    assert.ok(at('Role-playing (RPG)') > at('Puzzle') + 1.5);
    assert.ok(at('Sport') < at('Puzzle'));
  });

  test('someone who likes what others do not', () => {
    const m = learn(player(3, 120, (g, z) => 7 - (g.score - 77) / 6 + 0.8 * z));
    assert.ok(m.predict({ score: 60, votes: 500 }).value > m.predict({ score: 92, votes: 500 }).value + 2);
  });

  test('ratings that follow nothing, one rating for everything, or too few: no forecast', () => {
    const passed = Array.from({ length: 40 }, (_, i) => learn(player(100 + i, 120, (g, z) => 7 + 1.5 * z))).filter((m) => m?.ranks).length;
    assert.ok(passed <= 1, `${passed} of 40 players with no pattern were given an order`);
    assert.equal(learn(player(4, 200, () => 8)), null);
    assert.equal(learn(player(1, MIN_RATINGS - 1, critic)), null);
    assert.equal(learn(player(5, 120, critic).map((g) => ({ ...g, score: null, votes: null, tags: undefined }))), null, 'no IGDB details');
  });

  test('a pattern the games played last no longer follow does not pass', () => {
    const rows = player(6, 160, critic).map((g, i) => (i < 80 ? g : { ...g, rating: whole(14 - g.rating) }));
    assert.equal(learn(rows), null);
  });

  test('copies of one game rated alike are no proof', () => {
    // each game six times under a series of its own: a copy left in would give the others away
    const copies = ['', ' Remastered', ' - Windows 10', ' (Xbox One)', ' PS5', ' HD Remaster'];
    const rows = player(7, 31, (g, z) => 6 + 2.5 * z).flatMap((g) => copies.map((c, i) => ({ ...g, id: g.id + i * 1000, at: g.at + i * 1000, title: g.title + c, tags: { franchise: [g.title] } })));
    assert.equal(learn(rows), null);
  });

  test('the same ratings in another order give the same forecast', () => {
    const rows = player(8, 90, critic);
    assert.deepEqual(learn([...rows].reverse()).check, learn(rows).check);
  });
});

describe('in What should I play?', () => {
  let h; let ids;
  const pick = (q) => h.get(`/suggest?${new URLSearchParams({ seed: '1', count: '10', ...q })}`);
  const add = (title, { rating = null, score = null, votes = null, genre = [], status = 'unset', minutes = 0 } = {}) => {
    const id = Number(h.db.prepare('INSERT INTO games(title, norm_title, status, rating, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(title, title.toLowerCase(), status, rating, local(2024, 1, 1), local(2024, 1, 1)).lastInsertRowid);
    h.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at) VALUES (NULL, ?, 'steam', ?, ?, ?, ?, ?)")
      .run(id, `x${id}`, title, minutes, local(2024, 1, 1), minutes ? local(2024, 6, 1) + id * 1000 : null);
    if (score != null) h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, rating, rating_count, fetched_at) VALUES (?, ?, 'title', ?, ?, ?, 1)").run(id, id, title, score, votes);
    for (const name of genre) h.db.prepare("INSERT INTO game_tags(game_id, kind, name) VALUES (?, 'genre', ?)").run(id, name);
    return id;
  };
  before(async () => {
    guardNetwork(); clock.install(NOW);
    h = await startApp();
    for (const g of player(1, 120, critic)) add(g.title, { rating: g.rating, score: g.score, votes: g.votes, genre: g.tags.genre, status: 'beaten', minutes: 600 });
    ids = {
      poor: add('Poor Game', { score: 58, votes: 400 }),
      great: add('Great Game', { score: 93, votes: 800 }),
      hyped: add('Two Votes', { score: 100, votes: 2 }),
      unknown: add('Unknown Game'),
      planned: add('Planned Game', { score: 77, votes: 300, status: 'backlog' }),
      rated: add('Rated Unplayed', { score: 93, votes: 800, rating: 7 }),
    };
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('Start something new puts the likely favorite first, whatever the seed, and says why', async () => {
    for (let seed = 1; seed <= 12; seed++) {
      const r = await pick({ mode: 'new', seed: String(seed) });
      const order = r.picks.map((p) => p.game_id);
      assert.ok(order.indexOf(ids.great) < order.indexOf(ids.unknown), 'before one nothing is known of');
      assert.equal(order.at(-1), ids.poor);
    }
    const r = await pick({ mode: 'new' });
    const great = r.picks.find((p) => p.game_id === ids.great);
    assert.equal(great.reasons[0].id, 'fresh', 'the mode\'s own reason stays first');
    assert.match(great.reasons[1].text, /^You might give it about (4|4\.5|5) of 5: IGDB has it at 93, and you often agree$/);
    assert.ok(great.forecast > r.forecast.usual + 1);
    assert.equal(great.rating, null, 'a forecast is not a rating');
    assert.equal(r.forecast.orders, true);
    assert.ok(r.forecast.error < r.forecast.usual_error);
    // nothing to go by, nothing said; below the usual rating it is no reason to play
    assert.equal(r.picks.find((p) => p.game_id === ids.unknown).forecast, null);
    assert.ok(!r.picks.find((p) => p.game_id === ids.poor).reasons.some((x) => x.id === 'forecast'));
    assert.ok(r.picks.find((p) => p.game_id === ids.hyped).forecast < great.forecast, 'two votes are no 100');
    // your own rating stands: no forecast beside it
    assert.equal(r.picks.find((p) => p.game_id === ids.rated).forecast, null);
  });

  test('capped: the score moves by 12 of 100 at most, and only for games new to you', async () => {
    const now = new Map((await pick({ mode: 'new' })).picks.map((p) => [p.game_id, p.score]));
    const saved = h.db.prepare('SELECT id, rating FROM games WHERE rating IS NOT NULL').all();
    h.db.exec('UPDATE games SET rating = NULL WHERE status = \'beaten\'');
    const plain = await pick({ mode: 'new' });
    assert.equal(plain.forecast, null, 'without ratings there is no forecast');
    assert.ok(plain.picks.every((p) => p.forecast === null && !p.reasons.some((x) => x.id === 'forecast')));
    for (const p of plain.picks) assert.ok(Math.abs(p.score - now.get(p.game_id)) <= 12, `${p.title}: ${p.score} to ${now.get(p.game_id)}`);
    assert.equal(now.get(ids.rated), plain.picks.find((p) => p.game_id === ids.rated).score);
    const put = h.db.prepare('UPDATE games SET rating = ? WHERE id = ?');
    for (const g of saved) put.run(g.rating, g.id);
  });

  test('the other modes are left as they were', async () => {
    for (const mode of ['quick', 'keep', 'finish', 'rediscover']) {
      const r = await pick({ mode });
      assert.equal(r.forecast, null, mode);
      assert.ok(r.picks.every((p) => p.forecast === null), mode);
    }
  });

  test('a new rating is learned from at once, and nothing is ever written', async () => {
    const before_ = h.db.prepare('SELECT id, rating, updated_at FROM games ORDER BY id').all();
    const a = await pick({ mode: 'new' });
    assert.deepEqual(h.db.prepare('SELECT id, rating, updated_at FROM games ORDER BY id').all(), before_);
    await h.patch(`/games/${ids.planned}`, { rating: 10 });
    const b = await pick({ mode: 'new' });
    assert.equal(b.forecast.ratings, a.forecast.ratings + 1);
    assert.equal(b.picks.find((p) => p.game_id === ids.planned).forecast, null);
  });

  test('the forecast first shown for a game is kept, and graded by the stars you give it later', async () => {
    h.db.exec('DELETE FROM game_forecasts'); // (the tests above showed picks too)
    const ver = dataVersion(h.db);
    const r = await pick({ mode: 'new', seed: '5' });
    const shown = r.picks.filter((p) => p.forecast != null);
    assert.ok(shown.length >= 3);
    assert.equal(dataVersion(h.db), ver, 'keeping it does not make every page work its numbers out again');
    const kept = () => new Map(h.db.prepare('SELECT game_id, value, usual, shown_at FROM game_forecasts').all().map((f) => [f.game_id, f]));
    const first = kept();
    assert.deepEqual([...first.keys()].sort(), shown.map((p) => p.game_id).sort());
    assert.equal(Math.round(first.get(ids.great).value * 10) / 10, shown.find((p) => p.game_id === ids.great).forecast);
    assert.deepEqual((await h.get('/suggest/feedback')).forecasts, { saved: shown.length, graded: 0, error: null, usual_error: null });
    // shown again after more ratings: the first one stands
    clock.advance(DAY);
    await h.patch(`/games/${ids.rated}`, { rating: 2 });
    await pick({ mode: 'new', seed: '5' });
    assert.deepEqual(kept().get(ids.great), first.get(ids.great));
    // rated by hand afterwards: graded, against always answering the usual rating of that day
    await h.patch(`/games/${ids.great}`, { rating: 9 });
    await h.patch(`/games/${ids.poor}`, { rating: 5 });
    const f = first.get(ids.great); const p = first.get(ids.poor);
    const mean = (a, b) => Math.round(((a + b) / 2) * 10) / 10;
    assert.deepEqual((await h.get('/suggest/feedback')).forecasts, { saved: shown.length, graded: 2, error: mean(Math.abs(9 - f.value), Math.abs(5 - p.value)), usual_error: mean(Math.abs(9 - f.usual), Math.abs(5 - p.usual)) });
    // a rating that arrives without a day of its own (an import) grades nothing; one taken back no longer counts
    h.db.prepare('UPDATE games SET rating = 8 WHERE id = ?').run(ids.hyped);
    await h.patch(`/games/${ids.poor}`, { rating: null });
    assert.equal((await h.get('/suggest/feedback')).forecasts.graded, 1);
    // rated before it was ever shown: nothing to grade
    const early = add('Rated Before Shown', { score: 90, votes: 500 });
    await h.patch(`/games/${early}`, { rating: 8 });
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM game_forecasts WHERE game_id = ?').get(early).n, 0);
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM rating_dates WHERE game_id = ?').get(early).n, 1);
  });

  test('the wish list: the games you would likely rate highest first', async () => {
    const wish = { low: add('Wish Low', { score: 60, votes: 500, status: 'wishlist' }), none: add('Wish Unknown', { status: 'wishlist' }), high: add('Wish High', { score: 94, votes: 900, status: 'wishlist' }), mid: add('Wish Mid', { score: 72, votes: 500, status: 'wishlist' }) };
    const r = await h.get('/suggest/wishlist');
    assert.deepEqual(r.items.map((x) => x.title), ['Wish High', 'Wish Mid', 'Wish Low', 'Wish Unknown']);
    assert.deepEqual(r.items.map((x) => x.likely), [true, false, false, false]);
    assert.match(r.items[0].reason, /^You might give it about (4\.5|5) of 5: IGDB has it at 94, and you often agree$/);
    assert.equal(r.items[3].forecast, null);
    assert.ok(r.forecast.error < r.forecast.usual_error);
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM game_forecasts f JOIN games g ON g.id = f.game_id WHERE g.status = 'wishlist'").get().n, 0, 'a list is not a pick: nothing kept');
    // a wished game is still never a pick
    assert.ok(!(await pick({ mode: 'new' })).picks.some((p) => p.game_id === wish.high));
    // no forecast to go by: the wishes as they were made, newest first
    h.db.exec("UPDATE games SET rating = NULL WHERE status = 'beaten'");
    const plain = await h.get('/suggest/wishlist');
    assert.equal(plain.forecast, null);
    assert.deepEqual(plain.items.map((x) => [x.title, x.forecast, x.likely]), [['Wish Mid', null, false], ['Wish High', null, false], ['Wish Unknown', null, false], ['Wish Low', null, false]]);
  });
});
