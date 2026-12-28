// What Steam's players say of a game (src/services/steamreviews.js), against a stand-in for Valve's service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/server.js';
import { SteamReviews, reviewScore, reviewsFor, reviewsOfApps, reviewsOfIgdb, steamPagesOf, againstSteam } from '../src/services/steamreviews.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-28T12:00:00Z');

/** Valve's service with these games: { appid: { positive, total, label, recent: [positive, total] } | raw answer }. */
async function stand(t, games, { igdb = null } = {}) {
  const s = { asked: [], games, status: 200 };
  const server = http.createServer((req, res) => {
    const input = JSON.parse(new URL(req.url, 'http://x').searchParams.get('input_json'));
    s.asked.push(input);
    s.headers = req.headers;
    const g = s.games[input.appid];
    const status = typeof s.status === 'function' ? s.status(input) : s.status;
    let body;
    if (g?.raw !== undefined) body = g.raw;
    else if (!g) body = { response: { query_summary: { num_reviews: 0, review_score: 0, review_score_desc: 'No user reviews', total_positive: 0, total_negative: 0, total_reviews: 0 }, reviews: [], total_matching: 0 } };
    else if (input.purchase_type === 1 && g.anyone) body = { response: { query_summary: { review_score_desc: 'Mixed', total_positive: g.anyone[0], total_reviews: input.date_range_start ? 50 : g.anyone[1] } } };
    else if (input.date_range_start) body = { response: { query_summary: { total_positive: g.recent?.[0] ?? 0, total_reviews: g.recent?.[1] ?? 0 }, reviews: [], total_matching: g.recent?.[1] ?? 0 } };
    else body = { response: { query_summary: { review_score_desc: g.label, total_positive: g.positive, total_negative: g.total - g.positive, total_reviews: g.total }, reviews: [{}], total_matching: g.total } };
    res.writeHead(status, { 'content-type': 'application/json', ...(status === 429 ? { 'retry-after': '900' } : {}) });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const made = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  await new Promise((r) => { made.server.listen(0, '127.0.0.1', r); });
  t.after(() => { server.close(); made.close(); });
  const { db, settings } = made.app;
  const service = new SteamReviews({ db, settings, log: quiet, igdb, api: `http://127.0.0.1:${server.address().port}/`, spacing: 0 });
  const add = (title, { steam, igdb: match, minutes = 0, rating = null, status = 'unset', released = null, hidden = 0 } = {}) => {
    const id = Number(db.prepare('INSERT INTO games(title, norm_title, rating, status, hidden, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)').run(title, title.toLowerCase(), rating, status, hidden).lastInsertRowid);
    db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (NULL, ?, ?, ?, ?, ?, 0)").run(id, steam ? 'steam' : 'psn', steam || `P${id}`, title, minutes);
    if (match || released) db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, release_date, fetched_at) VALUES (?, ?, 'title', ?, 0)").run(id, match ?? null, released);
    return id;
  };
  const get = async (path) => { const r = await fetch(`http://127.0.0.1:${made.server.address().port}/api/v1${path}`); return r.json(); };
  return { s, db, settings, service, add, get, app: made.app };
}
const reviewRow = (db, appid) => db.prepare('SELECT * FROM steam_reviews WHERE appid = ?').get(appid);

test('few reviews count for less, and a share is never rounded to all or none', () => {
  assert.equal(reviewScore(0, 0), null);
  assert.ok(reviewScore(19, 20) < reviewScore(95_000, 100_000));
  assert.ok(reviewScore(1, 1) < reviewScore(80, 100));
  assert.ok(reviewScore(0, 1) > reviewScore(0, 1000));
  for (const [p, n] of [[0, 1], [1, 1], [5, 10], [1e7, 1e7]]) assert.ok(reviewScore(p, n) >= 0 && reviewScore(p, n) <= 100);
});

test('a game gets its reviews, its last months when it has many, and says so on its page', async (t) => {
  const { s, db, service, add, get } = await stand(t, {
    10: { positive: 9999, total: 10_000, label: 'Overwhelmingly Positive', recent: [40, 100] }, 20: { positive: 9, total: 10, label: 'Positive' },
  });
  const big = add('Big', { steam: '10', minutes: 50 }); const small = add('Small', { steam: '20', minutes: 500 }); const none = add('None', { steam: '30' }); const psn = add('Elsewhere');
  assert.deepEqual(await service.run({ now: NOW }), { looked: 3, found: 2, failed: 0, more: false });
  assert.deepEqual(s.asked.map((a) => a.appid), [20, 20, 10, 10, 10, 30, 30], 'most played first; only the one with many is asked about lately');
  assert.ok(s.asked.every((a) => a.languages[0] === 'all' && !('key' in a) && !('steamid' in a)));
  assert.ok(!/cookie|authorization/i.test(Object.keys(s.headers).join()));
  const said = reviewsFor(db, [big, small, none, psn]);
  assert.deepEqual([...said.keys()], [big, small]);
  const b = said.get(big);
  assert.equal(b.percent, 99, 'one of them did not like it');
  assert.deepEqual([b.positive, b.negative, b.total, b.label, b.fetched_at], [9999, 1, 10_000, 'Overwhelmingly Positive', NOW]);
  assert.deepEqual(b.recent, { positive: 40, total: 100, percent: 40, days: 90 });
  assert.equal(said.get(small).recent, null);
  assert.deepEqual(reviewsOfApps(db, ['10', 30]).get(10), b);
  assert.deepEqual((await get(`/games/${big}`)).steam_reviews, b);
  assert.equal((await get(`/games/${none}`)).steam_reviews, null);
  // asked again only when it is time
  s.asked.length = 0;
  assert.equal((await service.run({ now: NOW + DAY })).looked, 0);
  assert.equal((await service.run({ now: NOW + 31 * DAY })).looked, 2, 'the one without reviews waits longer');
});

test('a free game counts everyone who reviewed it, a bought one its buyers', async (t) => {
  const { db, service, add } = await stand(t, { 10: { positive: 9, total: 10, label: 'Positive', anyone: [40, 1000] }, 20: { positive: 90, total: 100, label: 'Very Positive', anyone: [100, 130] }, 30: { positive: 0, total: 0, anyone: [3, 4] } });
  const free = add('Free', { steam: '10' }); const bought = add('Bought', { steam: '20' }); const never = add('Never sold', { steam: '30' });
  await service.run({ now: NOW });
  const said = reviewsFor(db, [free, bought, never]);
  assert.deepEqual([said.get(free).percent, said.get(free).total, said.get(free).label, said.get(free).recent.total], [4, 1000, 'Mixed', 50]);
  assert.deepEqual([said.get(bought).percent, said.get(bought).total], [90, 100]);
  assert.equal(said.get(never).percent, 75);
});

test('a new game is asked about weekly', async (t) => {
  const { service, add } = await stand(t, { 10: { positive: 9, total: 10 } });
  add('New', { steam: '10', released: NOW - 20 * DAY });
  await service.run({ now: NOW });
  assert.equal((await service.run({ now: NOW + 6 * DAY })).looked, 0);
  assert.equal((await service.run({ now: NOW + 8 * DAY })).looked, 1);
});

test('the library in order of reviews: best first, those without any last', async (t) => {
  const { service, add, get } = await stand(t, { 1: { positive: 5, total: 5 }, 2: { positive: 90_000, total: 100_000 }, 3: { positive: 1, total: 100 } });
  add('Worst', { steam: '3' }); add('Unknown'); add('Handful', { steam: '1' }); add('Loved', { steam: '2' });
  await service.run({ now: NOW });
  const list = await get('/games?sort=reviews');
  assert.deepEqual(list.items.map((g) => g.title), ['Loved', 'Handful', 'Worst', 'Unknown']);
  assert.deepEqual(list.items.map((g) => g.steam_reviews?.percent ?? null), [90, 100, 1, null]);
});

test('answers that make no sense are never kept, and what was known stays', async (t) => {
  const odd = [null, [], '', 'not json', { response: { reviews: [] } }, { response: null }, { response: { query_summary: null } }, { query_summary: { total_positive: -1, total_reviews: 5 } }, { query_summary: { total_positive: 6, total_reviews: 5 } },
    { query_summary: { total_positive: 1.5, total_reviews: 5 } }, { query_summary: { total_positive: 'many', total_reviews: 5 } }, { query_summary: { total_positive: 1 } }, { query_summary: { total_positive: 1e300, total_reviews: 1e300 } }];
  for (const raw of odd) {
    const { s, db, service, add } = await stand(t, { 10: { positive: 8, total: 10, label: 'Positive' } });
    add('Game', { steam: '10' });
    await service.run({ now: NOW });
    s.games[10] = { raw };
    const later = NOW + 31 * DAY;
    assert.equal((await service.run({ now: later })).failed, 1, JSON.stringify(raw));
    assert.deepEqual([reviewRow(db, 10).positive, reviewRow(db, 10).total, reviewRow(db, 10).fetched_at], [8, 10, NOW]);
    assert.equal((await service.run({ now: later + 1000 })).looked, 0, 'tried again a day later, not at once');
    assert.equal((await service.run({ now: later + DAY + 1 })).looked, 1);
  }
  // counts written as text, and an answer without its wrapper, are read
  const { db, service, add } = await stand(t, { 11: { raw: { query_summary: { total_positive: '3', total_reviews: '4', review_score_desc: 7 } } } });
  add('Text', { steam: '11' });
  await service.run({ now: NOW });
  assert.deepEqual([reviewRow(db, 11).positive, reviewRow(db, 11).total, reviewRow(db, 11).label], [3, 4, null]);
});

test('an app Steam has no page for has no reviews; one taken down keeps what it had', async (t) => {
  const { s, db, service, add } = await stand(t, { 10: { positive: 8, total: 10 } });
  for (let i = 1; i <= 6; i++) add(`Gone ${i}`, { steam: String(100 + i) });
  const id = add('Taken down', { steam: '10' });
  for (let i = 1; i <= 6; i++) s.games[100 + i] = { raw: { response: {} } };
  assert.deepEqual(await service.run({ now: NOW }), { looked: 7, found: 1, failed: 0, more: false });
  s.games[10] = { raw: { response: {} } };
  await service.run({ now: NOW + 31 * DAY });
  assert.equal(reviewsFor(db, [id]).get(id).percent, 80);
  assert.equal((await service.run({ now: NOW + 32 * DAY })).looked, 0);
});

test('last months that repeat the whole are not shown as recent', async (t) => {
  const { db, service, add } = await stand(t, { 10: { positive: 800, total: 1000, recent: [800, 1000] } });
  const id = add('Dates ignored', { steam: '10' });
  await service.run({ now: NOW });
  assert.equal(reviewsFor(db, [id]).get(id).recent, null);
});

test('"too many" ends the pass, and the next one goes on from there', async (t) => {
  const { s, db, service, add } = await stand(t, { 1: { positive: 1, total: 2 }, 2: { positive: 1, total: 2 }, 3: { positive: 1, total: 2 } });
  for (const [i, m] of [[1, 30], [2, 20], [3, 10]]) add(`G${i}`, { steam: String(i), minutes: m });
  s.status = (input) => (input.appid === 2 ? 429 : 200);
  assert.equal((await service.run({ now: NOW })).looked, 1);
  assert.equal(reviewRow(db, 2), undefined, 'nothing held against the game');
  s.status = 200;
  assert.equal((await service.run({ now: NOW })).looked, 2);
});

test('Steam out of reach ends the pass after five', async (t) => {
  const { s, service, add } = await stand(t, {});
  for (let i = 1; i <= 9; i++) add(`G${i}`, { steam: String(i) });
  s.status = 404;
  assert.equal((await service.run({ now: NOW })).failed, 5);
});

test('a game owned elsewhere gets its reviews through IGDB; the page most people reviewed counts', async (t) => {
  let asks = 0;
  const rows = [{ game: 500, uid: '10', external_game_source: 1 }, { game: 500, uid: '20', category: 1 }, { game: 500, uid: '99', external_game_source: 5 }, { game: 500, uid: 'x; drop', external_game_source: 1 }, { game: 7777, uid: '30', external_game_source: 1 }, null];
  const igdb = { configured: () => true, query: async () => { asks++; return rows; } };
  const { s, db, service, add } = await stand(t, { 10: { positive: 5, total: 10 }, 20: { positive: 90, total: 100 }, 40: { positive: 4, total: 5 } }, { igdb });
  const id = add('On PlayStation', { igdb: 500 }); add('No page', { igdb: 600 }); add('Hidden', { steam: '70', hidden: 1 });
  await service.run({ now: NOW });
  assert.equal(reviewsFor(db, [id]).get(id).appid, 20);
  assert.equal(reviewsOfIgdb(db, [500, 600]).get(500).percent, 90);
  assert.deepEqual([...steamPagesOf(db, [500, 600, 700])], [[500, [10, 20]], [600, []]]);
  assert.ok(!s.asked.some((a) => a.appid === 70), 'a hidden game is not asked about');
  await service.run({ now: NOW });
  assert.equal(asks, 1, 'which page it has is kept');
  // games outside the library
  service.want({ appids: [40, 'x', -1, 1.5] });
  await service.run({ now: NOW });
  assert.equal(reviewsOfApps(db, [40]).get(40).percent, 80);
  assert.equal(s.asked.at(-1).appid, 40);
});

test('IGDB out of reach leaves the Steam games', async (t) => {
  const { db, service, add } = await stand(t, { 10: { positive: 5, total: 10 } }, { igdb: { configured: () => true, query: async () => { throw new Error('down'); } } });
  add('A', { igdb: 500 }); const b = add('B', { steam: '10' });
  await service.run({ now: NOW });
  assert.equal(reviewsFor(db, [b]).size, 1);
});

test('turned off: nothing is asked and nothing is shown', async (t) => {
  const { s, settings, service, add, get } = await stand(t, { 10: { positive: 5, total: 10 } });
  const id = add('A', { steam: '10' });
  await service.run({ now: NOW });
  s.asked.length = 0;
  settings.set({ steam_reviews: false });
  assert.equal(await service.run({ now: NOW + 99 * DAY }), null);
  assert.equal(s.asked.length, 0);
  assert.equal((await get(`/games/${id}`)).steam_reviews, null);
  assert.deepEqual((await get('/stats/reviews')).unopened, []);
});

test('you and Steam: by rank, from 20 rated games, and the loved ones never opened', async (t) => {
  const games = {};
  for (let i = 1; i <= 24; i++) games[i] = { positive: 400 + i * 20, total: 1000 };
  games[80] = { positive: 100, total: 1000 }; games[90] = { positive: 9800, total: 10_000 }; games[91] = { positive: 9900, total: 10_000 };
  const { db, service, add, get } = await stand(t, games);
  for (let i = 1; i <= 19; i++) add(`G${i}`, { steam: String(i), minutes: 60, rating: Math.max(1, Math.round(i / 2)) });
  const unopened = add('Waiting', { steam: '90', status: 'backlog' }); add('Wished', { steam: '91', status: 'wishlist' });
  await service.run({ now: NOW });
  let r = againstSteam(db);
  assert.deepEqual([r.compared, r.above.length, r.below.length], [19, 0, 0], 'too few to say');
  assert.deepEqual(r.unopened.map((x) => x.game_id), [unopened], 'a wish is not yours yet');
  const loved = add('Mine alone', { steam: '24', minutes: 60, rating: 1 });
  const only = add('Theirs not mine', { steam: '80', minutes: 60, rating: 10 });
  await service.run({ now: NOW });
  r = await get('/stats/reviews');
  assert.equal(r.above[0].game_id, only); assert.equal(r.below[0].game_id, loved);
  assert.ok(r.above.every((x) => x.reviews.total > 0) && r.above.length <= 5);
  // the same rating for everything says nothing about you
  db.prepare('UPDATE games SET rating = 8 WHERE rating IS NOT NULL').run();
  assert.equal(againstSteam(db).above.length, 0);
});
