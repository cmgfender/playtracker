// "Not in my library" in "What should I play?" (services/suggest-outside.js), against a fake IGDB on
// 127.0.0.1: games you do not have, the highest forecast first and only where the forecast has earned it,
// nothing you own in another edition, and the wish list and "Not for me" that go with a pick.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { clock, local, startApp, guardNetwork, restoreNetwork, DAY } from './suite/helpers/sessions-stats-harness.js';
import { Igdb } from '../src/services/igdb.js';

const NOW = local(2026, 3, 18, 15);
const secs = (y, m = 5, d = 1) => Date.UTC(y, m - 1, d) / 1000;
const PC = { id: 6, name: 'PC (Microsoft Windows)', abbreviation: 'PC' };
const PS5 = { id: 167, name: 'PlayStation 5', abbreviation: 'PS5' };
const SNES = { id: 19, name: 'Super Nintendo Entertainment System', abbreviation: 'SNES' };
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

/** Answers the picker's queries as IGDB would: by platform, type and votes, sorted, 500 at a time. */
function fakeIgdb() {
  const f = { catalog: [], bodies: [], down: false, times: {} };
  f.server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
      if (req.url.startsWith('/token')) return send(200, { access_token: 't', expires_in: 5_000_000 });
      f.bodies.push(body);
      if (f.down) return send(400, { message: 'no' });
      const list = (name) => body.match(new RegExp(`${name} = \\(([^)]*)\\)`))?.[1].split(',').map(Number);
      if (req.url.endsWith('/game_time_to_beats')) return send(200, list('game_id').filter((id) => f.times[id]).map((id) => ({ game_id: id, hastily: f.times[id] * 3600 })));
      const ids = list('where id');
      if (ids) return send(200, f.catalog.filter((g) => ids.includes(g.id)));
      const on = list('platforms'); const types = list('game_type');
      const [, sort] = body.match(/sort (\w+) desc/); const offset = Number(body.match(/offset (\d+)/)?.[1] || 0);
      send(200, f.catalog.filter((g) => g.platforms.some((p) => on.includes(p.id)) && types.includes(g.game_type) && !g.version_parent && g.total_rating && g.total_rating_count >= 20 && g.first_release_date)
        .sort((a, b) => b[sort] - a[sort]).slice(offset, offset + 500));
    });
  });
  return f;
}

describe('not in my library', () => {
  let h; let fake; let igdb;
  let next = 1000;
  /** A game at IGDB. */
  const known = (name, score, more = {}) => {
    const g = { id: next++, name, url: `https://www.igdb.com/games/g${next}`, total_rating: score, total_rating_count: 800, first_release_date: secs(2020), game_type: 0, platforms: [PC], genres: [{ id: 1, name: 'Adventure' }], cover: { id: 1, image_id: `co${next}` }, ...more };
    fake.catalog.push(g);
    return g;
  };
  /** A game in the library. */
  const add = (title, { status = 'unset', rating = null, score = null, released = null, igdb_id = null, tags = {}, platform = 'steam', hidden = 0, meta = null } = {}) => {
    const id = Number(h.db.prepare('INSERT INTO games(title, norm_title, status, rating, hidden, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(title, title.toLowerCase(), status, rating, hidden, local(2024, 1, 1), local(2024, 1, 1)).lastInsertRowid);
    h.db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at, meta) VALUES (NULL, ?, ?, ?, ?, 0, ?, ?, ?)').run(id, platform, `x${id}`, title, local(2024, 1, 1), local(2024, 1, 1) + id * DAY / 100, JSON.stringify(meta || {}));
    if (score != null || igdb_id) h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, rating, rating_count, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, ?, ?, 1)").run(id, igdb_id ?? 500_000 + id, title, score, score == null ? null : 500, released);
    for (const [kind, names] of Object.entries(tags)) for (const name of names) h.db.prepare('INSERT INTO game_tags(game_id, kind, name) VALUES (?, ?, ?)').run(id, kind, name);
    return id;
  };
  // enough ratings, following the critics, for a forecast that may order picks
  const rated = (n = 60, how = (i) => 3 + (i % 7)) => { for (let i = 0; i < n; i++) add(`Rated ${String.fromCharCode(97 + (i % 26))}${i}q`, { status: 'completed', rating: how(i), score: 50 + (i % 7) * 7 }); };
  const get = (q = {}) => h.get(`/suggest?${new URLSearchParams({ mode: 'outside', count: '10', ...q })}`);
  const titles = (r) => r.picks.map((p) => p.title);
  const say = (igdb_id, action) => h.post('/suggest/outside', { igdb_id, action });

  before(async () => {
    guardNetwork(); clock.install(NOW);
    h = await startApp();
    fake = fakeIgdb();
    await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
  });
  beforeEach(() => {
    clock.set(NOW);
    h.db.exec("DELETE FROM entries; DELETE FROM games; DELETE FROM changes; DELETE FROM settings WHERE key LIKE 'suggest_%'");
    Object.assign(fake, { catalog: [], bodies: [], down: false, times: {} });
    const base = `http://127.0.0.1:${fake.server.address().port}`;
    h.inst.app.settings.set({ igdb_client_id: 'cid', igdb_client_secret: 'shh' });
    igdb = new Igdb({ db: h.db, settings: h.inst.app.settings, log: quiet, api: `${base}/v4`, tokenUrl: `${base}/token`, spacing: 0 });
    h.inst.app.igdb = igdb; // (a new one: its lists start empty)
  });
  after(async () => { fake.server.close(); await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('the highest forecast first, each with its reasons, and nothing about the library is sent', async () => {
    rated();
    add('Loved One', { status: 'completed', rating: 10, score: 92, tags: { developer: ['North'] } });
    known('Middling', 74); known('Fine', 82);
    const best = known('Wonder', 95, { platforms: [PC, PS5], involved_companies: [{ developer: true, company: { name: 'North' } }] });
    known('Few Votes', 97, { total_rating_count: 21 });
    fake.times[best.id] = 12;
    const r = await get();
    assert.deepEqual(titles(r), ['Wonder', 'Few Votes', 'Fine', 'Middling'], 'few votes count for less');
    assert.equal(r.forecast.orders, true);
    assert.equal(r.no_forecast, null);
    const p = r.picks[0];
    assert.ok(p.forecast > r.picks[2].forecast && r.picks[2].forecast > r.picks[3].forecast);
    assert.deepEqual([p.igdb_id, p.year, p.played_on, p.genres, p.game_id], [best.id, 2020, ['PC'], ['Adventure'], undefined]);
    assert.match(p.reasons[0].text, /^You might give it about [\d.]+ of 5: IGDB has it at 95, and you often agree$/);
    assert.ok(p.reasons.some((x) => x.text === 'By North, who made Loved One, which you rated 5 of 5'), JSON.stringify(p.reasons));
    assert.ok(p.reasons.some((x) => x.text === 'Around 12h to finish'));
    assert.match(r.picks[3].reasons[0].text, /of 5, (near|below) your usual rating$/);
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM game_forecasts').get().n, 0, 'nothing is kept of a game that is not here');
    assert.ok(!fake.bodies.some((b) => /Rated|Loved/.test(b)), 'platforms and IGDB ids only');
    // asked once for half a day
    const asked = fake.bodies.length;
    assert.deepEqual(titles(await get()), titles(r));
    assert.equal(fake.bodies.length, asked);
    // pick again
    const more = await get({ exclude: [best.id, r.picks[1].igdb_id].join(',') });
    assert.deepEqual([titles(more), more.excluded_counts.shown], [['Fine', 'Middling'], 2]);
  });

  test('a few plain words narrow the games; IGDB is asked for them, and never for a game of yours', async () => {
    const RPG = [{ id: 12, name: 'Role-playing (RPG)' }]; const co = [{ id: 3, name: 'Co-operative' }];
    known('Old Quest', 90, { genres: RPG, first_release_date: secs(1997) });
    const short = known('New Quest', 85, { genres: RPG, game_modes: co, summary: 'A small quest about owls. And more.' });
    const long = known('Endless Quest', 88, { genres: RPG });
    known('Racer', 95, { genres: [{ id: 10, name: 'Racing' }] });
    fake.times = { [short.id]: 8, [long.id]: 90 };
    add('My Quest', { tags: { genre: ['Role-playing (RPG)'] } });
    let r = await get({ q: '90s RPGs' });
    assert.deepEqual([titles(r), r.asked, r.excluded_counts.not_asked], [['Old Quest'], { understood: ['1990 to 1999', 'Role-playing'], ignored: [] }, 3]);
    assert.deepEqual(titles(await get({ q: 'short rpg' })), ['New Quest'], 'how long it takes is asked for all of them');
    assert.deepEqual(titles(await get({ q: 'co-op' })), ['New Quest']);
    r = await get({ q: 'owls' });
    assert.deepEqual([titles(r), r.picks[0].about], [['New Quest'], 'A small quest about owls.']);
    assert.deepEqual(titles(await get({ q: 'like My Quest' })).sort(), ['Endless Quest', 'New Quest', 'Old Quest'], 'a game of yours');
    assert.deepEqual(titles(await get({ q: 'like Old Quest' })).sort(), ['Endless Quest', 'New Quest'], 'one you do not have');
    r = await get({ q: 'zzyzx' });
    assert.deepEqual([r.picks, r.asked.ignored], [[], ['zzyzx']]);
    assert.ok(fake.bodies.some((b) => b.includes('summary ~ *"owls"*')));
    assert.ok(!fake.bodies.some((b) => /My Quest/i.test(b)), 'its genres are, its name is not');
  });

  test('the next in a series you finished says so', async () => {
    add('Dead Space', { status: 'beaten', rating: 9 });
    known('Dead Space 2', 90, { first_release_date: secs(2011, 1, 25) });
    assert.ok((await get()).picks[0].reasons.some((x) => x.id === 'series_next' && x.text === 'Next after Dead Space, which you rated 4.5 of 5'));
  });

  test('the ranking follows your own ratings, also against the critics', async () => {
    rated(80, (i) => 9 - (i % 7));
    known('Praised', 95); known('Panned', 55);
    assert.deepEqual(titles(await get()), ['Panned', 'Praised']);
  });

  test('no forecast where it has not earned one: said so, and IGDB’s order instead', async () => {
    rated(39);
    known('Fine', 82); known('Wonder', 95); known('Few Votes', 97, { total_rating_count: 20 });
    let r = await get();
    assert.deepEqual([r.forecast, r.no_forecast], [null, { why: 'few', rated: 39, needs: 40 }]);
    assert.deepEqual(titles(r), ['Wonder', 'Few Votes', 'Fine']);
    assert.ok(r.picks.every((p) => p.forecast === null && !p.reasons.some((x) => x.id === 'forecast')));
    assert.equal(r.picks[0].reasons[0].text, 'IGDB’s players rate it 95 of 100');
    // plenty of ratings, all the same: no better than the usual rating
    h.db.exec('UPDATE games SET rating = 8');
    rated(40, () => 8);
    r = await get();
    assert.deepEqual([r.forecast, r.no_forecast], [null, { why: 'no_better', rated: 79, needs: 40 }]);
  });

  test('what you have in any edition is left out; another game of the name is not', async () => {
    const own = known('Matched', 90); add('Matched on Steam as something else', { igdb_id: own.id });
    known('Lantern', 90); add('Lantern Remastered');
    known('Quarry - Definitive Edition', 90); add('Quarry');
    known('Hidden Thing', 90); add('Hidden Thing', { hidden: 1 });
    known('Wished', 90); add('Wished', { status: 'wishlist' });
    const box = known('The Box', 90, { game_type: 3 }); add('The Box', { igdb_id: box.id }); known('In The Box', 90, { bundles: [box.id] });
    const old = known('Oldie', 90); add('Zz', { igdb_id: old.id }); known('Oldie Again', 90, { game_type: 9, parent_game: old.id });
    known('Other Name', 90, { alternative_names: [{ name: 'Store Name' }] }); add('Store Name');
    known('Prey', 88, { first_release_date: secs(2017) }); add('Prey', { score: 80, released: secs(2006) * 1000 });
    const r = await get();
    assert.deepEqual(titles(r), ['Prey']);
    assert.equal(r.excluded_counts.in_library, 9);
  });

  test('add-ons, editions, demos, what is not out here yet and what is gone are no picks; one edition of each', async () => {
    add('Mine');
    known('Pack', 99, { game_type: 1 }); known('Season', 99, { game_type: 7 }); known('Gold', 99, { version_parent: 5 }); known('Thing Demo', 99);
    known('Soon', 99, { first_release_date: secs(2027) });
    known('Later On PC', 99, { platforms: [PC, PS5], release_dates: [{ platform: 167, date: secs(2020) }, { platform: 6, date: secs(2027) }] });
    known('Some Day On PC', 99, { platforms: [PC, PS5], release_dates: [{ platform: 167, date: secs(2020) }, { platform: 6 }] });
    known('Shut Down', 99, { game_status: { id: 5, status: 'Offline' } }); known('Adults', 99, { themes: [{ name: 'Erotic' }] });
    known('Twice', 90); known('Twice Remastered', 89, { game_type: 9, first_release_date: secs(2024) });
    known('On PS5', 99, { platforms: [PS5] });
    assert.deepEqual(titles(await get()), ['Twice']);
  });

  test('on what you play on: accounts first, an old console when it is asked for', async () => {
    add('Mine'); add('Old', { platform: 'manual', meta: { played_on: 'SNES' } }); add('Unknown', { platform: 'manual' });
    known('Modern', 90); known('Classic', 95, { platforms: [SNES], first_release_date: secs(1995) });
    assert.deepEqual(titles(await get()), ['Modern']);
    assert.deepEqual(titles(await get({ platform: 'manual' })), ['Classic']);
    assert.deepEqual(titles(await get({ platform: 'steam' })), ['Modern']);
    assert.equal((await get({ platform: 'lichess' })).needs, 'platform');
    h.db.exec("UPDATE entries SET excluded = 1 WHERE platform = 'steam'");
    assert.deepEqual(titles(await get()), ['Classic'], 'nothing else is played on');
  });

  test('a genre you never want stays out', async () => {
    add('Mine');
    known('Scary', 95, { themes: [{ name: 'Horror' }] }); known('Calm', 80);
    await h.post('/suggest/taste', { kind: 'theme', name: 'Horror', lean: 'never' });
    const r = await get();
    assert.deepEqual([titles(r), r.excluded_counts.ruled_out], [['Calm'], 1]);
  });

  test('no keys: it says what it needs; IGDB down: this morning’s list, else an error', async () => {
    add('Mine'); known('Wonder', 95);
    h.inst.app.settings.set({ igdb_client_secret: null });
    let r = await get();
    assert.deepEqual([r.needs, r.picks], ['igdb', []]);
    assert.equal(fake.bodies.length, 0);
    h.inst.app.settings.set({ igdb_client_secret: 'shh' });
    fake.down = true;
    assert.equal((await h.call('GET', '/suggest?mode=outside')).status, 502);
    fake.down = false;
    assert.deepEqual(titles(await get()), ['Wonder']);
    fake.down = true;
    clock.advance(DAY);
    r = await get();
    assert.deepEqual(titles(r), ['Wonder']);
  });

  test('Not for me leaves it out with its other editions, is listed, and can be taken back', async () => {
    add('Mine');
    const g = known('Lantern', 95); known('Lantern Remastered', 94, { game_type: 9 }); known('Quarry', 80);
    assert.deepEqual(titles(await get()), ['Lantern', 'Quarry']);
    await say(g.id, 'less'); await say(g.id, 'less');
    let r = await get();
    assert.deepEqual([titles(r), r.excluded_counts.not_for_me], [['Quarry'], 2]);
    const list = await h.get('/suggest/feedback');
    assert.deepEqual(list.outside.map((x) => [x.igdb_id, x.title, x.action, x.created_at]), [[g.id, 'Lantern', 'less', NOW]]);
    assert.deepEqual(list.items, []);
    assert.ok(!('suggest_outside' in await h.get('/settings')));
    await say(g.id, 'reset');
    r = await get();
    assert.deepEqual(titles(r), ['Lantern', 'Quarry']);
    assert.equal((await h.call('POST', '/suggest/outside', { igdb_id: 77, action: 'less' })).status, 404);
    assert.equal((await h.call('POST', '/suggest/outside', { igdb_id: g.id, action: 'never' })).status, 400);
    assert.equal((await h.call('POST', '/suggest/outside', { igdb_id: 'x', action: 'less' })).status, 400);
    h.db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('suggest_outside', '{\"5\": 3, \"x\": [\"A\"], \"6\": [null]}')").run();
    assert.deepEqual(titles(await get()), ['Lantern', 'Quarry'], 'a damaged setting');
  });

  test('Add to wishlist: a wished game with its details, its forecast kept, one Undo', async () => {
    rated();
    add('Prey', { score: 80, released: secs(2006) * 1000 });
    const g = known('Prey', 95, { first_release_date: secs(2017) });
    const guess = (await get()).picks[0].forecast;
    const r = await say(g.id, 'wishlist');
    const row = h.db.prepare('SELECT g.title, g.status, g.rating, m.igdb_id, m.locked, m.rating score, f.value FROM games g JOIN game_meta m ON m.game_id = g.id JOIN game_forecasts f ON f.game_id = g.id WHERE g.id = ?').get(r.game_id);
    assert.deepEqual({ ...row, value: Math.round(row.value * 10) / 10 }, { title: 'Prey', status: 'wishlist', rating: null, igdb_id: g.id, locked: 1, score: 95, value: guess });
    assert.deepEqual(titles(await get()), []);
    assert.equal((await h.call('POST', '/suggest/outside', { igdb_id: g.id, action: 'wishlist' })).status, 409);
    assert.equal((await h.get('/suggest/wishlist')).items[0].game_id, r.game_id);
    await h.post(`/changes/${r.change.id}/undo`, {});
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM games WHERE id = ?').get(r.game_id).n, 0);
    assert.deepEqual(titles(await get()), ['Prey']);
    // (nothing is written for a game IGDB does not have)
    assert.equal((await h.call('POST', '/suggest/outside', { igdb_id: 5, action: 'wishlist' })).status, 404);
  });
});
