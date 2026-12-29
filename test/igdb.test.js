// IGDB metadata against a fake IGDB (and Twitch token endpoint) on 127.0.0.1: matching by Steam
// app id, by title (alternative names, main games before DLC), no match, details and tags,
// covers only where missing, the token kept and renewed, matches by hand, merges, and the
// endpoints built on it (stats by tag, pace, library filter and sort). Secrets never reach the
// browser.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/server.js';
import { Igdb, gameMeta, pickMatch, tagsOf, fits, xboxCopy, offMachine, ruledOut, knownTitle } from '../src/services/igdb.js';
import { flushRollups } from '../src/services/rollup.js';
import { mergeGames } from '../src/services/library.js';

const MIN = 60_000;
const DAY = 86_400_000;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

// ---------------------------------------------------------------- the fake IGDB
const MAIN_CATALOG = [
  {
    id: 1942, name: 'The Witcher 3: Wild Hunt', slug: 'the-witcher-3-wild-hunt', url: 'https://www.igdb.com/games/the-witcher-3-wild-hunt', category: 0, platforms: [6, 48, 49],
    first_release_date: 1431993600, total_rating: 92.34, total_rating_count: 2100, summary: 'A monster hunter.', cover: { id: 1, image_id: 'cow3' }, artworks: [{ id: 7, image_id: 'arw3' }], screenshots: [{ id: 8, image_id: 'scw3' }],
    genres: [{ id: 12, name: 'Role-playing (RPG)' }, { id: 31, name: 'Adventure' }], themes: [{ id: 1, name: 'Action' }, { id: 17, name: 'Fantasy' }],
    game_modes: [{ id: 1, name: 'Single player' }], player_perspectives: [{ id: 2, name: 'Third person' }], franchises: [{ id: 5, name: 'The Witcher' }],
    involved_companies: [{ id: 1, developer: true, publisher: false, company: { id: 908, name: 'CD Projekt RED' } }, { id: 2, developer: false, publisher: true, company: { id: 99, name: 'CD Projekt' } }],
  },
  {
    id: 113112, name: 'Hades', category: 0, platforms: [6, 130, 48], first_release_date: 1600300800, total_rating: 93, total_rating_count: 900, cover: { id: 2, image_id: 'cohades' }, screenshots: [{ id: 9, image_id: 'schades' }],
    genres: [{ id: 25, name: "Hack and slash/Beat 'em up" }, { id: 32, name: 'Indie' }], game_modes: [{ id: 1, name: 'Single player' }],
  },
  { id: 999001, name: 'Hades', category: 1, platforms: [6], total_rating_count: 3 }, // a DLC of the same name
  { id: 113113, name: 'Hades II', category: 0, platforms: [6], total_rating_count: 100 },
  {
    id: 25076, name: 'Wolfenstein II: The New Colossus', category: 0, platforms: [6, 48], alternative_names: [{ id: 1, name: 'Wolfenstein 2' }], first_release_date: 1508803200,
    genres: [{ id: 5, name: 'Shooter' }], game_modes: [{ id: 1, name: 'Single player' }], player_perspectives: [{ id: 1, name: 'First person' }],
  },
  { id: 777, name: 'My Thing', category: 0 },
  // a 1988 Amiga shooter that shares its name with a Steam app
  { id: 12931, name: 'Whirligig', category: 0, platforms: [{ id: 16, name: 'Amiga' }, { id: 63, name: 'Atari ST/STE' }], first_release_date: 599529600 },
];
const STEAM = { 292030: 1942 };
const TTB = { 1942: { id: 1, game_id: 1942, hastily: 51 * 3600, normally: 104 * 3600, completely: 173 * 3600, count: 400 } };

const CATALOG = MAIN_CATALOG;
function fakeIgdb(catalog = MAIN_CATALOG) {
  const calls = { token: 0, games: 0, search: 0, deep: 0, multiquery: 0, external_games: 0, ttb: 0, unauthorized: 0 };
  let refuseWhere = false; // an IGDB that takes no filter beside a search
  let token = 'tok-1';
  let reject = 0; // reject this many API calls with 401 (an expired token)
  let lifetime = 5_000_000;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/oauth2/token') {
        calls.token++;
        if (u.searchParams.get('client_secret') !== 'shh') return send(400, { status: 400, message: 'invalid client secret' });
        token = `tok-${calls.token}`;
        return send(200, { access_token: token, expires_in: lifetime, token_type: 'bearer' });
      }
      if (req.headers['client-id'] !== 'cid' || req.headers.authorization !== `Bearer ${token}` || reject > 0) { reject = Math.max(0, reject - 1); calls.unauthorized++; return send(401, { message: 'Authorization Failure' }); }
      const ids = (re) => [...(body.match(re)?.[1] || '').matchAll(/"?([^",()\s]+)"?/g)].map((m) => m[1]);
      if (u.pathname === '/v4/external_games') {
        calls.external_games++;
        const uids = ids(/uid = \(([^)]*)\)/);
        return send(200, uids.flatMap((x) => (STEAM[x] ? [{ id: Number(x) + 5, uid: x, game: STEAM[x], category: 1 }, { id: 1, uid: x, game: 5, category: 5 }] : [])));
      }
      if (u.pathname === '/v4/games' && /search "/.test(body)) {
        const where = body.match(/where ([^;]*);/)?.[1] || null;
        calls[where ? 'deep' : 'search']++;
        if (where && refuseWhere) return send(400, [{ title: 'Syntax Error', status: 400 }]);
        const q = body.match(/search "((?:[^"\\]|\\.)*)";/)[1];
        const words = q.toLowerCase().split(/\W+/).filter(Boolean);
        const list = (name) => (where?.match(new RegExp(`${name} = \\(([^)]*)\\)`))?.[1] || '').split(',').filter(Boolean).map(Number);
        const types = list('game_type'); const on = list('platforms');
        const limit = Number(body.match(/limit (\d+);/)?.[1] || 10);
        // (like IGDB's: every game with a word of the search, in its own order, cut at the limit)
        return send(200, catalog.filter((g) => words.some((w) => g.name.toLowerCase().includes(w)) || (g.alternative_names || []).some((a) => a.name.toLowerCase() === q.toLowerCase()))
          .filter((g) => !where || ((!types.length || types.includes(g.category ?? 0)) && (!/version_parent = null/.test(where) || !g.version_parent)
            && (!on.length || (g.platforms || []).some((x) => on.includes(typeof x === 'object' ? x.id : x)))))
          .slice(0, limit));
      }
      if (u.pathname === '/v4/games') {
        calls.games++;
        const want = ids(/id = \(([^)]*)\)/).map(Number);
        return send(200, catalog.filter((g) => want.includes(g.id)));
      }
      if (u.pathname === '/v4/game_time_to_beats') {
        calls.ttb++;
        const want = ids(/game_id = \(([^)]*)\)/).map(Number);
        return send(200, want.map((id) => TTB[id]).filter(Boolean));
      }
      if (u.pathname === '/v4/multiquery') {
        calls.multiquery++;
        const out = [...body.matchAll(/query games "(q\d+)" \{[^}]*search "((?:[^"\\]|\\.)*)";[^}]*\};/g)].map(([, name, q]) => {
          const words = q.toLowerCase().split(/\W+/).filter(Boolean);
          return { name, result: catalog.filter((g) => words.some((w) => g.name.toLowerCase().includes(w)) || (g.alternative_names || []).some((a) => a.name.toLowerCase() === q.toLowerCase())) };
        });
        return send(200, out);
      }
      send(404, { message: 'no such endpoint' });
    });
  });
  return { server, calls, expire: (n = 1) => { reject = n; }, lifetime: (s) => { lifetime = s; }, refuseWhere: (on = true) => { refuseWhere = on; } };
}

import { storeTitle, searchFor, matchTitle, shortFor, matchShort, unrun, withoutLabels, shortSearches, onlyNamed } from '../src/services/igdb.js';

describe('a store\'s title, as IGDB would call the game', () => {
  test('the console it is sold for, a preview or edition tag and a bracketed year are the store\'s words', () => {
    const t = (x) => storeTitle(x).title;
    assert.equal(t("Marvel's Midnight Suns for Xbox Series X|S"), "Marvel's Midnight Suns");
    assert.equal(t('MLB The Show 21 Xbox Series X | S'), 'MLB The Show 21');
    assert.equal(t('Call of Duty: Black Ops Cold War - Xbox Series X|S'), 'Call of Duty: Black Ops Cold War');
    assert.equal(t('Mafia: Definitive Edition for XBOX One'), 'Mafia: Definitive Edition');
    assert.equal(t('Grounded 2 (Game Preview)'), 'Grounded 2');
    assert.equal(t('Cities: Skylines - Windows 10 Edition'), 'Cities: Skylines');
    assert.equal(t('S.T.A.L.K.E.R. 2: Heart of Chornobyl - Windows Edition'), 'S.T.A.L.K.E.R. 2: Heart of Chornobyl');
    assert.equal(t('Sid Meier’s Civilization VI (Windows PC)'), 'Sid Meier’s Civilization VI');
    assert.equal(t('Metroid Prime 4: Beyond – Nintendo Switch 2 Edition'), 'Metroid Prime 4: Beyond');
    assert.equal(t('Remnant II - Standard Edition'), 'Remnant II');
    assert.equal(t('Gears Tactics - Base Game'), 'Gears Tactics');
    assert.equal(t('Sea of Thieves: 2026 Edition'), 'Sea of Thieves');
    assert.equal(t('Full Game - Psychonauts'), 'Psychonauts');
    assert.deepEqual(storeTitle('Microsoft Flight Simulator (2020)'), { title: 'Microsoft Flight Simulator', year: 2020 });
    // a game's own name stays: an edition that is a release of its own, a number, a subtitle
    for (const own of ['Mass Effect Legendary Edition', 'Halo 5: Guardians', 'Xbox Live Arcade Unplugged', 'PC Building Simulator', 'Forza Horizon 4', 'Persona 5 Royal', '2048']) assert.equal(t(own), own);
    assert.deepEqual(storeTitle('Xbox One'), { title: 'Xbox One', year: null }, 'nothing left: its own name');
  });
  test('what is searched: a number set apart from a long word, short codes left alone', () => {
    assert.equal(searchFor('Borderlands4'), 'Borderlands 4');
    assert.equal(searchFor("D4: Dark Dreams Don't Die"), "D4: Dark Dreams Don't Die");
    assert.equal(searchFor('DR2: CASE ZERO'), 'DR2: CASE ZERO');
    assert.equal(searchFor('The Quarry for Xbox Series X|S'), 'The Quarry');
  });
  test('the match: the title as it is first, else without the store\'s words; a bracketed year picks between two games of one name', () => {
    const re4 = [{ id: 1, name: 'Resident Evil 4', category: 0, first_release_date: Date.UTC(2005, 0, 11) / 1000, total_rating_count: 900 }, { id: 2, name: 'Resident Evil 4', category: 0, first_release_date: Date.UTC(2023, 2, 24) / 1000, total_rating_count: 2000 }];
    assert.equal(matchTitle('Resident Evil 4 (2005)', re4).id, 1);
    assert.equal(matchTitle('Resident Evil 4 (2023)', re4).id, 2);
    assert.equal(matchTitle('The Quarry for Xbox Series X|S', [{ id: 5, name: 'The Quarry', category: 0 }]).id, 5);
    assert.equal(matchTitle('Borderlands4', [{ id: 6, name: 'Borderlands 4', category: 0 }]).id, 6);
    assert.equal(matchTitle('Grounded 2 (Game Preview)', [{ id: 7, name: 'Grounded', category: 0 }, { id: 8, name: 'Grounded 2', category: 0 }]).id, 8);
    // an edition IGDB lists by its own name is that edition
    assert.equal(matchTitle('Minecraft: Xbox 360 Edition', [{ id: 9, name: 'Minecraft: Xbox 360 Edition', category: 0 }, { id: 10, name: 'Minecraft', category: 0 }]).id, 9);
    assert.equal(matchTitle('Halo Wars', [{ id: 11, name: 'Halo Wars 2', category: 0 }]), null);
  });
});

describe('IGDB metadata', () => {
  let fake; let base; let app; let close; let igdb; let srv; let api;
  const ids = {};
  before(async () => {
    fake = fakeIgdb();
    await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${fake.server.address().port}`;
    ({ app, close, server: srv } = createApp({ dbFile: ':memory:', password: '', scheduler: false, log: quiet }));
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${srv.address().port}/api/v1`;
    api = async (p, opts = {}) => { const r = await fetch(origin + p, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined }); return { status: r.status, body: await r.json() }; };
    igdb = new Igdb({ db: app.db, settings: app.settings, log: quiet, api: `${base}/v4`, tokenUrl: `${base}/oauth2/token`, spacing: 0 });
    app.igdb = igdb;
    const db = app.db;
    const game = (title, cover = null) => Number(db.prepare('INSERT INTO games(title, norm_title, cover_url, created_at, updated_at) VALUES (?, ?, ?, 0, 0)').run(title, title.toLowerCase(), cover).lastInsertRowid);
    const entry = (g, platform, ext) => Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (NULL, ?, ?, ?, 'x', 0, 0)").run(g, platform, ext).lastInsertRowid);
    const ins = db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, created_at) VALUES (?, 'manual', 'play', ?, ?, ?, ?, ?, ?)");
    const play = (e, start, minutes) => { ins.run(e, minutes, start, start + minutes * MIN, start, start + minutes * MIN, start + minutes * MIN); db.prepare('UPDATE entries SET playtime_min = playtime_min + ? WHERE id = ?').run(minutes, e); };
    const t0 = new Date(); t0.setHours(12, 0, 0, 0);
    ids.witcher = game('The Witcher 3: Wild Hunt', 'https://cdn.example/w3.jpg');
    play(entry(ids.witcher, 'steam', '292030'), t0.getTime() - 3 * DAY, 300);
    ids.hades = game('Hades');
    play(entry(ids.hades, 'psn', 'CUSA12345_00'), t0.getTime() - 2 * DAY, 120);
    ids.wolf = game('Wolfenstein 2');
    play(entry(ids.wolf, 'xbox', '1234'), t0.getTime() - DAY, 60);
    ids.home = game('My Homebrew Thing');
    play(entry(ids.home, 'manual', 'm1'), t0.getTime() - DAY, 30);
    db.prepare("UPDATE games SET status = 'completed' WHERE id = ?").run(ids.witcher);
    flushRollups(db);
  });
  after(() => { close(); fake.server.close(); });

  test('without credentials nothing runs, and IGDB shows as not set up', async () => {
    assert.equal(igdb.configured(), false);
    assert.equal(await igdb.run(), null);
    const s = (await api('/igdb/status')).body;
    assert.equal(s.configured, false);
    assert.equal(s.coverage.pending, 4);
    assert.equal((await api('/igdb/run', { method: 'POST' })).status, 409);
    assert.equal((await api('/games/1')).body.meta, null);
  });

  test('a wrong secret is reported plainly; the settings never send the secret back', async () => {
    // details sent with the test are tried as they are: neither a wrong nor a right one is saved by it
    const tried = async (body) => (await api('/igdb/test', { method: 'POST', body })).status;
    assert.equal(await tried({ igdb_client_id: 'cid', igdb_client_secret: 'wrong' }), 422);
    assert.equal(await tried({ igdb_client_id: 'cid' }), 422, 'no secret to try');
    assert.equal(await tried({ igdb_client_id: 'cid', igdb_client_secret: 'shh' }), 200);
    assert.equal(igdb.configured(), false);
    assert.equal(app.settings.get('igdb_token') ?? null, null);
    let r = await api('/settings', { method: 'PUT', body: { igdb_client_id: 'cid', igdb_client_secret: 'wrong' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.igdb_client_secret, undefined);
    assert.equal(r.body.igdb_secret_set, true);
    r = await api('/igdb/test', { method: 'POST' });
    assert.equal(r.status, 422);
    assert.match(r.body.error, /Twitch refused the IGDB client id \/ secret/);
    await api('/settings', { method: 'PUT', body: { igdb_client_secret: 'shh' } });
    assert.equal((await api('/igdb/test', { method: 'POST' })).status, 200);
    assert.equal(await tried({ igdb_client_id: 'cid' }), 200, 'the saved secret, for the saved id');
    assert.equal(await tried({ igdb_client_id: 'other' }), 422, 'and never for another');
    assert.equal(app.settings.public().igdb_token, undefined);
  });

  test('a pass matches by Steam id and by title, takes the main game, leaves a non-match alone', async () => {
    const c = await igdb.run();
    assert.deepEqual([c.looked, c.matched, c.by_steam, c.by_title, c.none], [4, 3, 1, 2, 1]);
    const meta = (id) => app.db.prepare('SELECT igdb_id, matched_by FROM game_meta WHERE game_id = ?').get(id);
    assert.deepEqual({ ...meta(ids.witcher) }, { igdb_id: 1942, matched_by: 'steam' });
    assert.deepEqual({ ...meta(ids.hades) }, { igdb_id: 113112, matched_by: 'title' }, 'the main game, not the DLC or the sequel');
    assert.deepEqual({ ...meta(ids.wolf) }, { igdb_id: 25076, matched_by: 'title' }, 'by its alternative name');
    assert.deepEqual({ ...meta(ids.home) }, { igdb_id: null, matched_by: 'none' });
    assert.equal(fake.calls.external_games, 1);
    assert.equal(fake.calls.search, 3, 'one title search per request');
    assert.equal(fake.calls.deep, 2, 'and a second, among main games, for the title with no match and the one matched by another name');
    assert.equal(fake.calls.multiquery, 0);
    assert.ok(igdb.state.samples.some((x) => x.title === 'Wolfenstein 2' && x.matched === 'Wolfenstein II: The New Colossus'), 'samples for the diagnostics');

    const g = (await api(`/games/${ids.witcher}`)).body;
    assert.deepEqual(g.meta.genres, ['Adventure', 'Role-playing (RPG)']);
    assert.deepEqual(g.meta.developers, ['CD Projekt RED']);
    assert.deepEqual(g.meta.publishers, ['CD Projekt']);
    assert.deepEqual(g.meta.franchises, ['The Witcher']);
    assert.deepEqual(g.meta.time_to_beat, { main: 51 * 60, extra: 104 * 60, complete: 173 * 60 });
    assert.equal(g.meta.release_date, 1431993600 * 1000);
    assert.equal(g.meta.rating, 92.3);
    assert.equal(g.cover_url, 'https://cdn.example/w3.jpg', 'its own cover stays');
    assert.equal((await api(`/games/${ids.hades}`)).body.cover_url, 'https://images.igdb.com/igdb/image/upload/t_cover_big/cohades.jpg', 'a cover where there was none');
    // a wide picture for the Apple TV: the first artwork, else a screenshot
    const art = (id) => app.db.prepare('SELECT art_image FROM game_meta WHERE game_id = ?').get(id).art_image;
    assert.equal(art(ids.witcher), 'arw3');
    assert.equal(art(ids.hades), 'schades');
  });

  test('games the old matcher found nothing for are looked up again once', async () => {
    app.db.prepare("UPDATE game_meta SET igdb_id = NULL, matched_by = 'none', tries = 1, fetched_at = ? WHERE game_id = ?").run(Date.now(), ids.wolf);
    app.settings.set({ igdb_match_v: 1 });
    const c = await igdb.run();
    assert.equal(c.matched, 1);
    assert.equal(app.db.prepare('SELECT igdb_id FROM game_meta WHERE game_id = ?').get(ids.wolf).igdb_id, 25076);
    assert.equal(app.settings.get('igdb_match_v'), 9);
    assert.equal(app.db.prepare("SELECT matched_by FROM game_meta WHERE game_id = ?").get(ids.home).matched_by, 'none', 'nothing to find there');
  });

  test('the next pass has nothing to do; a non-match is tried again two weeks later; details refresh after 30 days', async () => {
    assert.equal((await igdb.run()).looked, 0);
    const later = Date.now() + 15 * DAY;
    assert.deepEqual(igdb.candidates(10, later).map((x) => x.id), [ids.home]);
    assert.equal(igdb.candidates(10, Date.now() + 31 * DAY).length, 4);
  });

  test('the token is kept between requests and renewed when IGDB rejects it', async () => {
    const before = fake.calls.token;
    await igdb.query('games', 'fields name; limit 1;');
    assert.equal(fake.calls.token, before, 'kept');
    fake.expire(1);
    const r = await igdb.query('games', 'fields name; where id = (1942); limit 1;');
    assert.equal(r[0].id, 1942);
    assert.equal(fake.calls.token, before + 1, 'renewed once');
  });

  test('stats by genre, pace, the library filtered by tag and sorted by release', async () => {
    const t = (await api('/stats/tags?kind=genre&range=30d')).body;
    assert.deepEqual(t.items.map((x) => [x.name, x.minutes, x.games]), [['Adventure', 300, 1], ['Role-playing (RPG)', 300, 1], ["Hack and slash/Beat 'em up", 120, 1], ['Indie', 120, 1], ['Shooter', 60, 1]]);
    assert.deepEqual(t.coverage, { games: 4, matched_games: 3, minutes: 510, matched_minutes: 480, untagged_minutes: 0 });
    assert.equal(t.items[0].finished, 1);
    assert.equal(t.series.length, 5);
    assert.equal(t.series[0].values.reduce((a, b) => a + b, 0), 300);
    assert.equal((await api('/stats/tags?kind=nope')).status, 400);
    const pace = (await api('/stats/pace')).body;
    assert.equal(pace.games, 1);
    assert.equal(pace.items[0].ratio, Math.round((300 / (51 * 60)) * 100) / 100);
    const shooters = (await api('/games?tag=genre:Shooter')).body;
    assert.deepEqual(shooters.items.map((x) => x.id), [ids.wolf]);
    assert.equal((await api('/games?tag=genre:Shooter|mode:Single%20player')).body.total, 1);
    assert.equal((await api('/games?tag=genre:Shooter|genre:Indie')).body.total, 2, 'any genre of the list');
    assert.equal((await api('/games?tag=genre:Shooter|perspective:Third%20person')).body.total, 0, 'every kind');
    // a | inside a name is written \| (names are free text)
    app.db.prepare("INSERT INTO game_tags(game_id, kind, name) VALUES (?, 'franchise', 'Pipe|Name')").run(ids.wolf);
    assert.deepEqual((await api(`/games?tag=${encodeURIComponent('franchise:Pipe\\|Name')}`)).body.items.map((x) => x.id), [ids.wolf]);
    app.db.prepare("DELETE FROM game_tags WHERE name = 'Pipe|Name'").run();
    const tags = (await api('/tags?kind=genre')).body;
    assert.deepEqual(tags.find((x) => x.name === 'Shooter'), { kind: 'genre', name: 'Shooter', games: 1 });
    assert.equal((await api('/games?tag=bad')).status, 400);
    const released = (await api('/games?sort=released')).body.items.map((x) => x.id);
    assert.deepEqual(released, [ids.hades, ids.wolf, ids.witcher, ids.home], 'newest release first, games without a date last');
  });

  test('a match by hand is kept; forgetting one matches it again', async () => {
    let r = await api(`/games/${ids.home}/meta`, { method: 'PUT', body: { igdb_id: 777 } });
    assert.equal(r.status, 200);
    assert.equal(r.body.name, 'My Thing');
    assert.equal(r.body.matched_by, 'manual');
    assert.equal(r.body.locked, true);
    assert.equal(igdb.candidates(10, Date.now() + 15 * DAY).some((x) => x.id === ids.home), false, 'never re-matched on its own');
    r = await api(`/games/${ids.hades}/meta`, { method: 'PUT', body: { igdb_id: null } });
    assert.equal(r.body.igdb_id, null);
    assert.equal((await api(`/games/${ids.hades}`)).body.meta.genres.length, 0);
    assert.equal((await api(`/games/${ids.hades}/meta`, { method: 'PUT', body: { igdb_id: 'x' } })).status, 400);
    await api(`/games/${ids.hades}/meta`, { method: 'DELETE' });
    await igdb.run();
    assert.equal((await api(`/games/${ids.hades}`)).body.meta.igdb_id, 113112, 'matched again');
    const found = (await api('/igdb/search?q=Hades')).body;
    assert.ok(found.some((x) => x.id === 113112 && x.year === 2020 && x.main));
    assert.ok(found.some((x) => x.id === 999001 && !x.main));
  });

  test('Finish something: a game without achievements, by how much of the main story is left', async () => {
    app.db.prepare('UPDATE game_meta SET ttb_main = 600 WHERE game_id = ?').run(ids.wolf);
    const r = (await api('/suggest?mode=finish&count=5')).body;
    const w = r.picks.find((p) => p.game_id === ids.wolf) || r.alternates?.find?.((p) => p.game_id === ids.wolf);
    assert.ok(w, `Wolfenstein is suggested: ${JSON.stringify(r.picks.map((p) => p.title))}`);
    assert.ok(w.reasons.some((x) => x.id === 'time_to_beat' && x.text === 'About 9h left of a typical main story (10h)'), JSON.stringify(w.reasons));
  });

  test('a short-lived token is reused, not fetched again before every request', async () => {
    fake.lifetime(12 * 3600);
    await igdb.token(true);
    const before = fake.calls.token;
    for (let i = 0; i < 4; i++) await igdb.query('games', 'fields name; limit 1;');
    assert.equal(fake.calls.token, before);
    fake.lifetime(5_000_000);
  });

  test('a refresh IGDB does not answer keeps a match chosen by hand; a game gone mid-pass is skipped', async () => {
    const db = app.db;
    assert.equal(db.prepare('SELECT igdb_id, locked FROM game_meta WHERE game_id = ?').get(ids.home).igdb_id, 777);
    const i = CATALOG.findIndex((g) => g.id === 777);
    const [gone] = CATALOG.splice(i, 1);
    try {
      await igdb.run({ now: Date.now() + 31 * DAY });
      const m = db.prepare('SELECT igdb_id, matched_by, locked FROM game_meta WHERE game_id = ?').get(ids.home);
      assert.deepEqual({ ...m }, { igdb_id: 777, matched_by: 'manual', locked: 1 });
    } finally { CATALOG.splice(i, 0, gone); }
    assert.doesNotThrow(() => igdb.store(987654, CATALOG[0], 'title'));
    assert.equal(db.prepare('SELECT 1 FROM game_meta WHERE game_id = 987654').get(), undefined);
  });

  test('an id an import brought that IGDB does not know is asked for once, then left for the usual 30 days', async () => {
    const db = app.db;
    const id = Number(db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Imported Oddity', 'imported oddity', 0, 0)").run().lastInsertRowid);
    try {
      await igdb.run(); // whatever the tests before left to do
      db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, locked, fetched_at, tries) VALUES (?, 999999, 'import', 0, 0, 0) ON CONFLICT(game_id) DO UPDATE SET igdb_id = 999999, matched_by = 'import', fetched_at = 0, tries = 0, name = NULL, art_image = NULL").run(id);
      assert.equal((await igdb.run()).looked, 1);
      assert.equal((await igdb.run()).looked, 0);
      assert.equal(db.prepare('SELECT igdb_id FROM game_meta WHERE game_id = ?').get(id).igdb_id, 999999, 'the id is kept');
      assert.equal(gameMeta(db, id), null, 'no details came: nothing to show');
      assert.ok(igdb.candidates(100, Date.now() + 31 * DAY).some((g) => g.id === id), 'asked again when details are refreshed');
    } finally { db.prepare('DELETE FROM games WHERE id = ?').run(id); }
  });

  test('merging keeps the metadata when the target has none', () => {
    const db = app.db;
    const extra = Number(db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Witcher copy', 'witcher copy', 0, 0)").run().lastInsertRowid);
    db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (NULL, ?, 'manual', 'm9', 'x', 0, 0)").run(extra);
    mergeGames(db, extra, [ids.witcher]);
    assert.equal(db.prepare('SELECT igdb_id FROM game_meta WHERE game_id = ?').get(extra).igdb_id, 1942);
    assert.ok(db.prepare("SELECT COUNT(*) n FROM game_tags WHERE game_id = ? AND kind = 'genre'").get(extra).n >= 2);
    ids.witcher = extra;
  });

  test('diagnostics show IGDB without its secrets', async () => {
    const sys = (await api('/system')).body;
    assert.equal(sys.igdb.configured, true);
    assert.equal(sys.igdb.coverage.matched, 4);
    assert.doesNotMatch(JSON.stringify(sys), /shh|tok-/);
  });

  test('a stored title match that cannot be the copy owned here is forgotten and looked up afresh (matcher 3)', async () => {
    const db = app.db;
    const id = Number(db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Whirligig', 'whirligig', 0, 0)").run().lastInsertRowid);
    db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_synced_at) VALUES (NULL, ?, 'steam', '451650', 'Whirligig', 5, 0, 0)").run(id);
    db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, locked, name, release_date, fetched_at, tries) VALUES (?, 12931, 'title', 0, 'Whirligig', 599529600000, ?, 0)").run(id, Date.now());
    db.prepare("INSERT INTO game_tags(game_id, kind, name) VALUES (?, 'platform', 'Amiga')").run(id);
    const kept = db.prepare("SELECT COUNT(*) n FROM game_meta WHERE igdb_id IS NOT NULL AND game_id <> ?").get(id).n;
    app.settings.set({ igdb_match_v: 2 });
    const c = await igdb.run();
    assert.equal(c.dropped, 1);
    assert.equal(db.prepare('SELECT 1 FROM game_meta WHERE game_id = ?').get(id), undefined, 'forgotten');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM game_tags WHERE game_id = ?').get(id).n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM game_meta WHERE igdb_id IS NOT NULL AND game_id <> ?").get(id).n, kept, 'the matches that fit were read again and kept');
    // the next pass searches the title afresh: the Amiga game is the only one by that name, so it has no match
    await igdb.run();
    assert.deepEqual({ ...db.prepare('SELECT igdb_id, matched_by FROM game_meta WHERE game_id = ?').get(id) }, { igdb_id: null, matched_by: 'none' });
  });
});

describe('a title match must be a game the platform can hold', () => {
  const at = (y) => Date.UTC(y, 5, 1) / 1000;
  const amiga = { id: 1, name: 'Whirligig', platforms: [{ id: 16, name: 'Amiga' }, { id: 63, name: 'Atari ST/STE' }], first_release_date: at(1988) };
  const pc = { id: 2, name: 'Whirligig', platforms: [{ id: 6, name: 'PC (Microsoft Windows)' }], first_release_date: at(2016) };

  test('a 1988 Amiga game is not a Steam app of the same name; the PC one is', () => {
    assert.equal(fits(amiga, ['steam']), false);
    assert.equal(pickMatch('Whirligig', [amiga], ['steam']), null);
    assert.equal(pickMatch('Whirligig', [amiga, pc], ['steam']).id, 2);
    assert.equal(fits({ platforms: [{ name: 'DOS' }], first_release_date: at(1993) }, ['steam']), true, 'old PC games are sold on Steam');
  });

  test('a copy logged by hand, or on a platform not known here, can be any machine', () => {
    assert.equal(fits(amiga, ['steam', 'manual']), true);
    assert.equal(fits(amiga, ['import']), true);
    assert.equal(fits(amiga, []), true);
  });

  test('Xbox: its own consoles, and PC or phone games from the years Xbox reached them', () => {
    assert.equal(fits({ platforms: [{ name: 'Web browser' }], first_release_date: at(1997) }, ['xbox']), false, 'a 1997 browser game called Battlefield');
    assert.equal(fits({ platforms: [{ name: 'PC (Microsoft Windows)' }], first_release_date: at(1999) }, ['xbox']), false);
    assert.equal(fits({ platforms: [{ name: 'PC (Microsoft Windows)' }], first_release_date: at(2022) }, ['xbox']), true, 'PC Game Pass');
    assert.equal(fits({ platforms: [{ name: 'Xbox 360' }, { name: 'Arcade' }], first_release_date: at(1982) }, ['xbox']), true, 'an arcade game re-released on Xbox');
    assert.equal(fits({ platforms: [{ name: 'PlayStation 2' }], release_date: Date.UTC(2001, 0, 1) }, ['xbox']), false, 'a stored record (milliseconds)');
    assert.equal(fits({ platforms: [{ name: 'Atari 2600' }], first_release_date: at(1983) }, ['xbox', 'steam']), false);
  });

  test('PlayStation and Switch', () => {
    assert.equal(fits({ platforms: [{ name: 'PlayStation' }], first_release_date: at(1997) }, ['psn']), true, 'a PS1 classic');
    assert.equal(fits({ platforms: [{ name: 'Wii U' }], first_release_date: at(2014) }, ['nintendo']), false);
    assert.equal(fits({ platforms: [{ name: 'Wii U' }, { name: 'Nintendo Switch' }], first_release_date: at(2014) }, ['nintendo']), true);
  });

  test('a candidate that lists no platform is only held to the year; ids without names decide nothing', () => {
    assert.equal(fits({ platforms: [], first_release_date: at(1983) }, ['xbox']), false);
    assert.equal(fits({ first_release_date: at(2015) }, ['xbox']), true);
    assert.equal(fits({}, ['xbox']), true);
    assert.equal(fits({ platforms: [16, 63], first_release_date: at(1988) }, ['steam']), true);
  });
});

describe('pickMatch and tagsOf', () => {
  test('the same title once normalized, or an alternative name; never a different game', () => {
    const c = [{ id: 1, name: 'Hades II', category: 0 }, { id: 2, name: 'HADES', category: 0, platforms: [6] }, { id: 3, name: 'Hades', category: 1 }];
    assert.equal(pickMatch('Hades', c, ['steam']).id, 2);
    assert.equal(pickMatch('Hades™', c).id, 2);
    assert.equal(pickMatch('Hades: Battle Out of Hell', c), null);
    assert.equal(pickMatch('Doom', [{ id: 9, name: 'DOOM Eternal' }]), null);
    assert.equal(pickMatch('', c), null);
    // a newer IGDB names the field game_type
    assert.equal(pickMatch('Hades', [{ id: 3, name: 'Hades', game_type: 1 }, { id: 4, name: 'Hades', game_type: { id: 0 } }]).id, 4);
    // a re-release named like the game wins over the original (and the other way round)
    const me = [{ id: 20, name: 'Mass Effect', category: 0, total_rating_count: 900 }, { id: 21, name: 'Mass Effect Legendary Edition', category: 9, total_rating_count: 300 }];
    assert.equal(pickMatch('Mass Effect Legendary Edition', me).id, 21);
    assert.equal(pickMatch('Mass Effect', me).id, 20);
    assert.equal(pickMatch('Mafia', [{ id: 30, name: 'Mafia: Definitive Edition', category: 8, total_rating_count: 500 }, { id: 31, name: 'Mafia', category: 0, total_rating_count: 200 }]).id, 31);
    // platforms owned here break a tie between two main games of the same name
    assert.equal(pickMatch('Prey', [{ id: 10, name: 'Prey', category: 0, platforms: [6] }, { id: 11, name: 'Prey', category: 0, platforms: [48] }], ['psn']).id, 11);
  });
  test('tags from a record, missing parts empty', () => {
    const t = tagsOf(CATALOG[0]);
    assert.deepEqual(t.developer, ['CD Projekt RED']);
    assert.deepEqual(t.perspective, ['Third person']);
    assert.deepEqual(tagsOf({ id: 1 }), { genre: [], theme: [], mode: [], perspective: [], franchise: [], developer: [], publisher: [], engine: [], platform: [] });
    // the engine and the platforms it was released on, by name
    assert.deepEqual(tagsOf({ id: 2, game_engines: [{ id: 6, name: 'Unreal Engine 4' }], platforms: [{ id: 48, name: 'PlayStation 4' }, 49] }), { genre: [], theme: [], mode: [], perspective: [], franchise: [], developer: [], publisher: [], engine: ['Unreal Engine 4'], platform: ['PlayStation 4'] });
  });
});

describe('times to beat that cannot be right', () => {
  test('a main story over 200 hours or past the time with extras, and a runaway completion time, are left out', async () => {
    const { saneTimes } = await import('../src/services/igdb.js');
    const h = (x) => x * 60;
    // Fortnite: main 3,839h against 298h with extras, 12,524h completed
    assert.deepEqual(saneTimes({ main: h(3839), extra: h(298), complete: h(12524) }), { main: null, extra: h(298), complete: null });
    // Baldur's Gate 3: only the completion time is wrong
    assert.deepEqual(saneTimes({ main: h(128), extra: h(132), complete: h(5649) }), { main: h(128), extra: h(132), complete: null });
    // an ordinary long game is kept whole, ten times its longer time included
    assert.deepEqual(saneTimes({ main: h(60), extra: h(100), complete: h(1000) }), { main: h(60), extra: h(100), complete: h(1000) });
    assert.deepEqual(saneTimes({ main: h(11), extra: h(53), complete: h(511) }), { main: h(11), extra: h(53), complete: h(511) });
    // a main story a little past the time with extras is players disagreeing, not nonsense
    assert.deepEqual(saneTimes({ main: h(20), extra: h(15), complete: null }), { main: h(20), extra: h(15), complete: null });
    assert.deepEqual(saneTimes({ main: h(201) }), { main: null, extra: null, complete: null });
    assert.deepEqual(saneTimes({ complete: h(900) }), { main: null, extra: null, complete: h(900) });
    assert.deepEqual(saneTimes({ complete: h(1001) }), { main: null, extra: null, complete: null });
    assert.deepEqual(saneTimes({ main: 0, extra: undefined, complete: -5 }), { main: null, extra: null, complete: null });
    assert.deepEqual(saneTimes(), { main: null, extra: null, complete: null });
  });

  test('the same hour or less for the story and with extras is a stand-in, unless a completion time backs it', async () => {
    const { saneTimes } = await import('../src/services/igdb.js');
    // Forza Horizon 5
    assert.deepEqual(saneTimes({ main: 60, extra: 60 }), { main: null, extra: null, complete: null });
    // the completion time is not thrown away for being far from the stand-in
    assert.deepEqual(saneTimes({ main: 60, extra: 60, complete: 6000 }), { main: null, extra: null, complete: 6000 });
    // games that are that short
    assert.deepEqual(saneTimes({ main: 60, extra: 60, complete: 60 }), { main: 60, extra: 60, complete: 60 });
    assert.deepEqual(saneTimes({ main: 60, extra: 60, complete: 90 }), { main: 60, extra: 60, complete: 90 });
    assert.deepEqual(saneTimes({ main: 60 }), { main: 60, extra: null, complete: null });
    assert.deepEqual(saneTimes({ extra: 60 }), { main: null, extra: 60, complete: null });
    assert.deepEqual(saneTimes({ main: 45, extra: 60 }), { main: 45, extra: 60, complete: null });
    // a longer game whose two times agree
    assert.deepEqual(saneTimes({ main: 240, extra: 240 }), { main: 240, extra: 240, complete: null });
  });

  test('a story game with no main story time is not over 100 hours with extras', async () => {
    const { saneTimes, storyOnly } = await import('../src/services/igdb.js');
    const none = { main: null, extra: null, complete: null };
    // Sonic the Hedgehog 4: Episode I, and Grand Theft Auto: Vice City
    assert.deepEqual(saneTimes({ extra: 9000, complete: 13200, story: true }), none);
    assert.deepEqual(saneTimes({ extra: 7464, complete: 9634, story: true }), none);
    assert.deepEqual(saneTimes({ extra: 6000, story: true }).extra, 6000);
    assert.deepEqual(saneTimes({ main: 3000, extra: 9000, story: true }), { main: 3000, extra: 9000, complete: null });
    assert.deepEqual(saneTimes({ extra: 17880 }).extra, 17880, 'Fortnite keeps its hours');
    assert.equal(storyOnly({ genre: ['Platform', 'Arcade'], mode: ['Single player'] }), true);
    assert.equal(storyOnly({ genre: ['Role-playing (RPG)', 'Adventure'], mode: ['Single player'] }), false);
    assert.equal(storyOnly({ genre: ['Shooter'], mode: ['Single player', 'Multiplayer'] }), false);
    assert.equal(storyOnly({ genre: ['Shooter'] }), false, 'not known to be');
    assert.equal(storyOnly(), false);
  });

  test('times stored before are held to the rules once, and right ones are left alone', async () => {
    const { openDb } = await import('../src/db.js');
    const { saneTimes, tidyTimes } = await import('../src/services/igdb.js');
    const db = openDb(':memory:');
    try {
      const g = db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)');
      const m = db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, ttb_main, ttb_extra, ttb_complete, fetched_at) VALUES (?, 1, 'title', ?, ?, ?, 7)");
      // the third: a completion time measured against an extras time migration 22 then dropped
      const rows = [[60, 60, null], [1200, 1800, 3000], [6000, null, 304500], [null, null, null], [null, 9000, 13200], [null, 9000, 13200]];
      rows.forEach((r, i) => m.run(Number(g.run(`G${i}`, `g${i}`).lastInsertRowid), ...r));
      const tag = db.prepare("INSERT INTO game_tags(game_id, kind, name) VALUES ((SELECT id FROM games WHERE title = ?), ?, ?)");
      for (const [t, genre] of [['G4', 'Platform'], ['G5', 'Role-playing (RPG)']]) { tag.run(t, 'genre', genre); tag.run(t, 'mode', 'Single player'); }
      assert.equal(tidyTimes(db), 3);
      const got = db.prepare('SELECT ttb_main main, ttb_extra extra, ttb_complete complete FROM game_meta ORDER BY game_id').all().map((r) => ({ ...r }));
      assert.deepEqual(got, rows.map(([main, extra, complete], i) => saneTimes({ main, extra, complete, story: i === 4 })));
      assert.deepEqual(got[4], { main: null, extra: null, complete: null });
      assert.deepEqual(got[2], { main: 6000, extra: null, complete: null });
      assert.equal(tidyTimes(db), 0, 'nothing left to change');
    } finally { db.close(); }
  });

  test('migration 14 cleans what was stored by the same rules', async () => {
    const { openDb, SCHEMA_VERSION } = await import('../src/db.js');
    const { saneTimes } = await import('../src/services/igdb.js');
    const os = await import('node:os'); const path = await import('node:path'); const fs = await import('node:fs');
    const { DatabaseSync } = await import('node:sqlite');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-ttb-'));
    const file = path.join(dir, 'v.db');
    try {
      openDb(file).close();
      const raw = new DatabaseSync(file);
      const rows = [[230340, 17880, 751440], [7680, 7920, 338940], [3600, 6000, 60000], [1200, 900, null], [12060, null, null], [null, null, 54000], [null, null, 60060], [1200, 540, 119160], [null, 600, 6001]];
      raw.exec('PRAGMA user_version = 13');
      const g = raw.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)");
      const m = raw.prepare("INSERT INTO game_meta(game_id, matched_by, ttb_main, ttb_extra, ttb_complete, fetched_at) VALUES (?, 'title', ?, ?, ?, 0)");
      rows.forEach((r, i) => { const id = Number(g.run(`G${i}`, `g${i}`).lastInsertRowid); m.run(id, ...r); });
      raw.close();
      const db = openDb(file);
      assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
      const got = db.prepare('SELECT ttb_main main, ttb_extra extra, ttb_complete complete FROM game_meta ORDER BY game_id').all().map((r) => ({ ...r }));
      assert.deepEqual(got, rows.map(([main, extra, complete]) => saneTimes({ main, extra, complete })));
      db.close();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

// IGDB's search ranks a game's seasons, bundles and add-ons above it, and its ten answers held none
// of the game: on a real library "For Honor" came back as ten of its seasons, "Assassin's Creed" as
// ten other games of the series, and 108 of 1,687 games had no match. An Xbox 360 title's name is
// often short for the game's ("Enslaved", "Castlevania LoS", "SplinterCellConviction").
describe('a title the search buries, and an Xbox 360 title\'s short name', () => {
  const X360 = { id: 12, name: 'Xbox 360' }; const XONE = { id: 49, name: 'Xbox One' }; const PC = { id: 6, name: 'PC (Microsoft Windows)' };
  const g = (id, name, platforms, more = {}) => ({ id, name, category: 0, platforms, first_release_date: Date.UTC(2010, 0, 1) / 1000, ...more });
  const BURIED = [
    g(22, 'Sid Meier\'s Civilization VI', [XONE, PC]),
    g(23, 'Civilization VI: Gathering Storm', [XONE, PC], { category: 2 }),
    ...Array.from({ length: 12 }, (_, i) => g(500 + i, `For Honor: Season ${i + 1}`, [XONE, PC], { category: 7 })),
    g(1, 'For Honor', [XONE, PC], { first_release_date: Date.UTC(2017, 1, 14) / 1000 }),
    g(2, 'Castlevania: Lords of Shadow 2', [X360, PC]),
    g(3, 'Castlevania: Harmony of Despair', [X360]),
    g(4, 'Castlevania: Lords of Shadow', [X360, PC]),
    g(5, 'Castlevania: Lords of Shadow - Mirror of Fate HD', [X360, PC]),
    g(6, 'Enslaved: Odyssey to the West', [X360, PC]),
    g(7, 'Enslaved: Odyssey to the West - Pigsy\'s Perfect 10', [X360], { category: 1 }),
    g(8, 'The Bureau: XCOM Declassified', [X360, PC]),
    g(9, 'Battlefield: Bad Company', [X360]),
    g(10, 'Battlefield: Bad Company 2', [X360, PC]),
    g(11, "Tom Clancy's Splinter Cell: Conviction", [X360, PC]),
    g(12, 'Call of Duty: Modern Warfare 2', [X360, PC]),
    g(13, 'Call of Duty: Modern Warfare II', [XONE, PC], { first_release_date: Date.UTC(2022, 9, 28) / 1000 }),
    g(14, 'Call of Duty: Black Ops II', [X360, PC]),
    g(15, 'Dead Rising 2: Case Zero', [X360]),
    g(16, 'Dead Rising 2: Case West', [X360]),
    g(17, 'Viva Piñata', [X360]),
    g(18, 'Viva Piñata: Trouble in Paradise', [X360]),
    g(19, 'Rainbow Six Siege', [XONE, PC]),
    ...Array.from({ length: 12 }, (_, i) => g(600 + i, `Tom Clancy's Rainbow Six Siege: Operation ${i + 1}`, [XONE, PC], { category: 7 })),
    g(20, 'FIFA 16', [XONE, X360, PC]),
    g(21, 'Crackdown 3', [XONE, PC]),
    g(24, 'Chernobylite', [XONE, PC]),
    g(25, 'Fibbage', [XONE, PC]),
    g(26, 'Forza Horizon 4', [XONE, PC]),
  ];

  test('a short name: the name without its subtitle or its series, words run together, initials', () => {
    for (const [title, name, how] of [
      ['Enslaved', 'Enslaved: Odyssey to the West', 'part'],
      ['The Bureau', 'The Bureau: XCOM Declassified', 'part'],
      ['Modern Warfare 2', 'Call of Duty: Modern Warfare 2', 'part'],
      ['The Stick of Truth', 'South Park: The Stick of Truth', 'part'],
      ['Ghost Recon: Future Soldier', "Tom Clancy's Ghost Recon: Future Soldier", 'part'],
      ['SplinterCellConviction', "Tom Clancy's Splinter Cell: Conviction", 'part'],
      ['Monkey Island 2: SE', "Monkey Island 2 Special Edition: LeChuck's Revenge", 'part'],
      ['Turtles In Time RS', 'Teenage Mutant Ninja Turtles: Turtles in Time Re-Shelled', 'part'],
      ['Castlevania LoS', 'Castlevania: Lords of Shadow', 'whole'],
      ['Viva Piñata: TIP', 'Viva Piñata: Trouble in Paradise', 'whole'],
      ['Scene It? BOS!', 'Scene It? Box Office Smash', 'whole'],
      ['Call of Duty: WaW', 'Call of Duty: World at War', 'whole'],
      ['COD: Black Ops II', 'Call of Duty: Black Ops II', 'whole'],
      ['DR2: CASE ZERO', 'Dead Rising 2: Case Zero', 'whole'],
      ['Marvel Ult. Alliance 2', 'Marvel: Ultimate Alliance 2', 'whole'],
      ['STAR WARS KOTOR', 'Star Wars: Knights of the Old Republic', 'whole'],
      ['Fable 2', 'Fable II', 'whole'],
      // another game: a number or a word the title does not have, with no break before it
      ['Castlevania LoS', 'Castlevania: Lords of Shadow 2', null],
      ['Modern Warfare 2', 'Call of Duty: Modern Warfare 3', null],
      ['DR2: CASE ZERO', 'Dead Rising 2: Case West', null],
      ['Viva Piñata: TIP', 'Viva Piñata', null],
      ['Prince of Persia', 'Prince of Persia Classic', null],
      ['Halo Wars', 'Halo Wars 2', null], ['Portal', 'Portal 2', null], ['Fable II', 'Fable III', null],
      ['Bassmaster Fishing', 'Bassmaster Fishing 2022', null],
      ['Geometry Wars Evolved', 'Geometry Wars: Retro Evolved', null],
      // too little to go by: four letters, or initials alone
      ['Game', 'Game: The Game', null], ['COD', 'Call of Duty', null],
      // a letter is not a number, a word is not initials, and one possessive is not a maker's name
      ['Mega Man X', 'Mega Man 10', null], ['Kinect Me', 'Kinect: Mighty Elephants', null], ['Scene It', 'Scene: Idle Tycoon', null],
      ['Creed', "Assassin's Creed", null], ['Fable II', 'Fable: Inner Island', null],
    ]) assert.equal(shortFor(title, name), how, `${title} for ${name}`);
    assert.equal(unrun('SplinterCellConviction'), 'Splinter Cell Conviction');
    for (const own of ['BioShock', 'PlayStation All-Stars', 'DmC Devil May Cry', 'LittleBigPlanet 2']) assert.equal(unrun(own), own);
  });

  test('a store\'s label around the name is left off only as a second try; what is searched for a short name', () => {
    assert.deepEqual(withoutLabels('EA SPORTS FIFA 16'), ['FIFA 16']);
    assert.deepEqual(withoutLabels("Tom Clancy's Rainbow Six Siege"), ['Rainbow Six Siege']);
    assert.deepEqual(withoutLabels('Crackdown 3: Campaign'), ['Crackdown 3']);
    assert.deepEqual(withoutLabels("Tom Clancy's Ghost Recon Wildlands - Campaign"), ['Ghost Recon Wildlands - Campaign', "Tom Clancy's Ghost Recon Wildlands"]);
    assert.deepEqual(withoutLabels('Chernobylite Complete Edition'), ['Chernobylite']);
    assert.deepEqual(withoutLabels('Besiege Console'), ['Besiege']);
    assert.deepEqual(withoutLabels('Resident Evil Revelations 2 (Episode One)'), ['Resident Evil Revelations 2']);
    assert.deepEqual(withoutLabels('Fibbage: The Hilarious Bluffing Party Game'), ['Fibbage']);
    assert.deepEqual(withoutLabels('Crackdown 3: Wrecking Zone'), ['Crackdown 3']);
    // a Cyrillic letter that looks like a Latin one, in a Latin title
    assert.deepEqual(withoutLabels('Raji: An Ancient Epi\u0441'), ['Raji: An Ancient Epic', 'Raji']);
    assert.deepEqual(withoutLabels('\u0421\u0442\u0430\u043b\u043a\u0435\u0440'), [], 'a title in that alphabet is left alone');
    // a demo, a beta or a test build is never read as the game
    for (const trial of ['Anthem Demo', "TOM CLANCY'S RAINBOW SIX SIEGE: Beta", 'Forza Horizon 4: Demo', 'Metaphor: ReFantazio - Prologue Demo', 'Sea of Thieves Insider', 'Halo 5: Guardians (Beta)', 'Titanfall 2 Open Multiplayer Tech Test']) assert.deepEqual(withoutLabels(trial), [], trial);
    // only when one game has the name
    const sonic = [{ id: 1, name: 'Sonic the Hedgehog', category: 0, platforms: [{ id: 12, name: 'Xbox 360' }] }, { id: 2, name: 'Sonic The Hedgehog', category: 0, platforms: [{ id: 12, name: 'Xbox 360' }] }];
    assert.equal(onlyNamed('Sonic The Hedgehog', sonic, ['xbox']), null, 'the 2006 game or the arcade one: no telling');
    assert.equal(onlyNamed('Sonic The Hedgehog', sonic.slice(0, 1), ['xbox']).id, 1);
    assert.equal(onlyNamed('Sonic The Hedgehog', [{ ...sonic[0], platforms: [{ id: 29, name: 'Sega Mega Drive/Genesis' }] }], ['xbox']), null, 'not a game the copy can be');
    assert.equal(onlyNamed('Sonic The Hedgehog', [{ ...sonic[0], category: 1 }], ['xbox']), null, 'not an add-on');
    // a name of its own, a single-word possessive, and nothing left: no second try
    for (const own of ["Marvel's Spider-Man", "Assassin's Creed", 'Campaign', 'EA SPORTS', 'EA Sports FC', "Tom Clancy's EX", 'Forza Horizon 4']) assert.deepEqual(withoutLabels(own), [], own);
    // a name with a subtitle of its own gives one too, but is only reached when IGDB has no such game
    assert.deepEqual(withoutLabels('Halo 5: Guardians'), ['Halo 5']);
    assert.deepEqual(shortSearches('Marvel Ult. Alliance 2'), ['Marvel Alliance 2', 'Marvel Ult. Alliance', 'Ult. Alliance 2']);
    assert.deepEqual(shortSearches('Castlevania LoS'), ['Castlevania']);
    assert.deepEqual(shortSearches('COD: Black Ops II'), ['COD: Black Ops', 'Black Ops II']);
    assert.deepEqual(shortSearches('Enslaved'), []);
    assert.deepEqual(shortSearches('Halo HD'), ['Halo'], 'four letters are enough to search for, two are not');
  });

  // Where each rule begins and ends. With one number or comparison of the rules changed at a time,
  // 44 of 117 changes went unnoticed by the cases above.
  test('where the rules for a short name begin and end', () => {
    for (const [title, name, how] of [
      // a word written with a full stop is two letters or more
      ['Marvel Ul. Alliance 2', 'Marvel: Ultimate Alliance 2', 'whole'], ['Marvel U. Alliance 2', 'Marvel: Ultimate Alliance 2', null],
      // initials are two to six capitals, and their number is the name's
      ['ABCDEF Game', 'Alpha Beta Charlie Delta Echo Foxtrot Game', 'whole'], ['ABCDEFG Game', 'Alpha Beta Charlie Delta Echo Foxtrot Golf Game', null],
      ['DR3: CASE ZERO', 'Dead Rising 2: Case Zero', null], ['DR2: CASE ZERO', 'Dead Rising: Case Zero', null],
      ['Castlevania XoS', 'Castlevania: Lords of Shadow', null], ['', 'Enslaved', null], ['Enslaved', '', null], ['...', '...', null],
      // one whole word of three letters or more must stand for itself
      ['Saw II', 'Saw 2', 'whole'], ['It II', 'It 2', null],
      // part of a name takes five letters; the series a name opens with can be left off from its first word on
      ['Braid', 'Braid: The Game', 'part'], ['Halo', 'Halo: Combat Evolved', null], ['Reach', 'Halo: Reach', 'part'],
      ['Rainbow Six Vegas', "Tom Clancy's Rainbow Six Vegas", 'part'],
    ]) assert.equal(shortFor(title, name), how, `${title} for ${name}`);
    // up to 12 words in a title and 24 in a name
    const words = (n, w = 'word') => Array.from({ length: n }, (_, i) => `${w}${String.fromCharCode(97 + i)}`).join(' ');
    assert.deepEqual([shortFor(words(12), words(12)), shortFor(words(13), words(13))], ['whole', null]);
    assert.deepEqual([shortFor(words(3), `${words(3)}: ${words(21, 'more')}`), shortFor(words(3), `${words(3)}: ${words(22, 'more')}`)], ['part', null]);
    // words run together: one word of ten letters or more
    assert.deepEqual([unrun('DeadRising'), unrun('MaxPayne3')], ['Dead Rising', 'MaxPayne3']);
    // a look-alike letter or two among four Latin letters each, no more
    assert.deepEqual(withoutLabels('Epi\u0441s'), ['Epics']);
    assert.deepEqual(withoutLabels('Epi\u0441'), []);
    assert.deepEqual(withoutLabels('R\u0430ji Epi\u0441 Game'), ['Raji Epic Game']);
    assert.deepEqual(withoutLabels('R\u0430ji Epi\u0441 G'), []);
    assert.deepEqual(withoutLabels('R\u0430ji \u0410n Epi\u0441 Ancient Game'), []);
  });

  test('the only Xbox 360 main game the short name can be: the whole name before a part of one, and none when two fit', () => {
    assert.equal(matchShort('Castlevania LoS', BURIED).id, 4, 'not its sequel, nor the game it is only the start of');
    assert.equal(matchShort('Enslaved', BURIED).id, 6, 'the game, not its add-on');
    assert.equal(matchShort('SplinterCellConviction', BURIED).id, 11);
    assert.equal(matchShort('Modern Warfare 2', BURIED).id, 12, 'the one on the Xbox 360, not the 2022 game');
    assert.equal(matchShort('COD: Black Ops II', BURIED).id, 14);
    assert.equal(matchShort('DR2: CASE ZERO', BURIED).id, 15);
    assert.equal(matchShort('Viva Piñata: TIP', BURIED).id, 18);
    assert.equal(matchShort('Battlefield', BURIED), null, 'Bad Company or Bad Company 2: no telling');
    assert.equal(matchShort('For Honor', BURIED), null, 'not an Xbox 360 game');
    // two records of one game (an edition IGDB lists apart) are one game
    assert.equal(matchShort('Enslaved', [...BURIED, g(60, 'Enslaved: Odyssey to the West', [X360], { total_rating_count: 500 })]).id, 60);
    // ... the one more people rated, whichever comes first, by either count IGDB gives
    const twice = [g(1, 'Alpha Protocol', [X360]), g(2, 'Alpha Protocol', [X360], { total_rating_count: 50 })];
    assert.deepEqual([matchShort('Alpha Protocol', twice).id, matchShort('Alpha Protocol', [...twice].reverse()).id], [2, 2]);
    const counted = [g(1, 'Alpha Protocol', [X360], { rating_count: 9 }), g(2, 'Alpha Protocol', [X360], { rating_count: 3 })];
    assert.deepEqual([matchShort('Alpha Protocol', counted).id, matchShort('Alpha Protocol', [...counted].reverse()).id], [1, 1]);
    // two games the whole name fits are no match, also when a third fits in part
    const los = [g(4, 'Castlevania: Lords of Shadow', [X360]), g(70, 'Castlevania: Lament of Sorrow', [X360])];
    assert.equal(matchShort('Castlevania LoS', los), null);
    assert.equal(matchShort('Castlevania LoS', [...los, g(5, 'Castlevania: Lords of Shadow - Mirror of Fate HD', [X360])]), null);
    assert.equal(matchShort('Castlevania LoS', [los[0], g(5, 'Castlevania: Lords of Shadow - Mirror of Fate HD', [X360])]).id, 4, 'the whole name before a part of one');
    // a name IGDB also lists the game under counts as its name: whole there beats part elsewhere
    assert.equal(matchShort('Enslaved', [g(6, 'Enslaved: Odyssey to the West', [X360], { alternative_names: [{ name: 'Enslaved' }] }), g(71, 'Enslaved: Another Game', [X360])]).id, 6);
    assert.equal(matchShort('Enslaved', [g(6, 'Enslaved: Odyssey to the West', [X360]), g(71, 'Enslaved: Another Game', [X360])]), null);
    // the Xbox 360 however IGDB writes a platform: its id, bare or in a record, its name, its short name
    for (const platform of [12, { id: 12 }, { name: 'Xbox 360' }, { abbreviation: 'X360' }]) assert.equal(matchShort('Enslaved', [g(6, 'Enslaved: Odyssey to the West', [platform])])?.id, 6, JSON.stringify(platform));
    for (const platform of [49, { id: 49 }, { name: 'Xbox One' }, { abbreviation: 'XONE' }]) assert.equal(matchShort('Enslaved', [g(6, 'Enslaved: Odyssey to the West', [platform])]), null, JSON.stringify(platform));
    assert.equal(matchShort('Enslaved', [{ ...g(6, 'Enslaved: Odyssey to the West', [X360]), id: 0 }]), null);
  });

  describe('in a library', () => {
    let fake; let app; let close; let igdb; const ids = {};
    before(async () => {
      fake = fakeIgdb(BURIED);
      await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
      const base = `http://127.0.0.1:${fake.server.address().port}`;
      ({ app, close } = createApp({ dbFile: ':memory:', password: '', scheduler: false, log: quiet }));
      app.settings.set({ igdb_client_id: 'cid', igdb_client_secret: 'shh' });
      igdb = new Igdb({ db: app.db, settings: app.settings, log: quiet, api: `${base}/v4`, tokenUrl: `${base}/oauth2/token`, spacing: 0 });
      const db = app.db;
      const add = (key, title, devices, platform = 'xbox', ext = key) => {
        ids[key] = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)').run(title, title.toLowerCase()).lastInsertRowid);
        db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, meta) VALUES (NULL, ?, ?, ?, ?, 0, 0, ?)').run(ids[key], platform, ext, title, JSON.stringify(devices ? { devices } : {}));
      };
      add('honor', 'FOR HONOR', ['XboxOne']);
      add('los', 'Castlevania LoS', ['Xbox360']);
      add('enslaved', 'Enslaved', ['Xbox360', 'XboxOne']);
      add('conviction', 'SplinterCellConviction', ['Xbox360']);
      add('blops', 'COD: Black Ops II', null, 'xbox', 'import:trueachievements 360:blops');
      add('battlefield', 'Battlefield', ['Xbox360']);
      add('bureau', 'The Bureau', ['XboxOne']);   // a short name, but not an Xbox 360 title's: left alone
      add('odd', 'Nothing Like It', ['Xbox360']);
      add('siege', "Tom Clancy's Rainbow Six Siege", ['XboxOne']);
      add('fifa', 'EA SPORTS FIFA 16', ['XboxOne']);
      add('crackdown', 'Crackdown 3: Campaign', ['XboxOne']);
      add('civ', "Sid Meier's Civilization VI", ['XboxOne']);
      add('chernobylite', 'Chernobylite Complete Edition', ['XboxOne']);
      add('fibbage', 'Fibbage: The Hilarious Bluffing Party Game', ['XboxOne']);
      add('demo', 'Forza Horizon 4: Demo', ['XboxOne']);   // a demo is not the game
    });
    after(() => { close(); fake.server.close(); });
    const meta = (key) => ({ ...app.db.prepare('SELECT igdb_id, matched_by FROM game_meta WHERE game_id = ?').get(ids[key]) });

    test('an IGDB that takes no filter beside a search leaves them unmatched, as before', async () => {
      fake.refuseWhere();
      const c = await igdb.run();
      assert.deepEqual([c.looked, c.matched, c.none], [15, 2, 13]);
      assert.equal(app.db.prepare('SELECT igdb_id FROM game_meta WHERE game_id = ?').get(ids.chernobylite).igdb_id, 24, 'an edition IGDB does not list apart is the game, as before');
      assert.equal(app.db.prepare('SELECT igdb_id FROM game_meta WHERE game_id = ?').get(ids.civ).igdb_id, 22, 'a name IGDB has as it is needs no second try');
      assert.equal(igdb.state.last_error, null);
      fake.refuseWhere(false);
    });

    test('a better matcher looks again: the buried game is found among main games, the short names are read', async () => {
      // (what the pass above stored is what an older version left: no match, not due again for two weeks)
      app.settings.set({ igdb_match_v: 4 });
      assert.equal(igdb.candidates(300).length, 0);
      const c = await igdb.run();
      assert.deepEqual([c.looked, c.matched, c.by_title, c.by_second_search, c.none], [13, 9, 9, 9, 4]);
      assert.deepEqual(meta('fibbage'), { igdb_id: 25, matched_by: 'title' }, 'a subtitle only the store has');
      assert.deepEqual(meta('siege'), { igdb_id: 19, matched_by: 'title' }, 'IGDB dropped the maker\'s name, and the search gave ten of its seasons');
      assert.deepEqual(meta('fifa'), { igdb_id: 20, matched_by: 'title' });
      assert.deepEqual(meta('crackdown'), { igdb_id: 21, matched_by: 'title' });
      assert.deepEqual(meta('honor'), { igdb_id: 1, matched_by: 'title' }, 'the search alone gave ten of its seasons');
      assert.deepEqual(meta('los'), { igdb_id: 4, matched_by: 'title' });
      assert.deepEqual(meta('enslaved'), { igdb_id: 6, matched_by: 'title' });
      assert.deepEqual(meta('conviction'), { igdb_id: 11, matched_by: 'title' });
      assert.deepEqual(meta('blops'), { igdb_id: 14, matched_by: 'title' }, 'a TrueAchievements copy of an Xbox 360 game');
      for (const none of ['battlefield', 'bureau', 'odd', 'demo']) assert.deepEqual(meta(none), { igdb_id: null, matched_by: 'none' }, none);
      assert.equal(app.db.prepare('SELECT name FROM game_meta WHERE game_id = ?').get(ids.los).name, 'Castlevania: Lords of Shadow');
      // the refresh that checks a title match against its platform keeps them
      app.db.prepare('UPDATE game_meta SET fetched_at = 0 WHERE igdb_id IS NOT NULL').run();
      const again = await igdb.run();
      assert.deepEqual([again.refreshed, again.dropped ?? 0], [11, 0]);
    });

    test('a short name is searched for again in the order its searches are given, from the first, until one game fits', async () => {
      const asked = [];
      const real = igdb.searchMain;
      // (an IGDB whose search knows only whole names: the game comes back for "Marvel Alliance 2" alone)
      igdb.searchMain = async (text) => { asked.push(text); return text === 'Marvel Alliance 2' ? [g(80, 'Marvel: Ultimate Alliance 2', [X360])] : []; };
      try {
        const found = await igdb.matchDeeper({ title: 'Marvel Ult. Alliance 2', platforms: ['xbox'], x360: true });
        assert.equal(found.match?.id, 80);
        assert.deepEqual(asked.slice(-1), ['Marvel Alliance 2'], 'and no search after the one that found it');
        asked.length = 0;
        const none = await igdb.matchDeeper({ title: 'Marvel Ult. Alliance 2', platforms: ['xbox'], x360: false });
        assert.equal(none.match, null, 'not an Xbox 360 title: its name is not read as a short one');
        assert.ok(!asked.includes('Marvel Alliance 2'), asked.join(' | '));
      } finally { igdb.searchMain = real; }
    });

    test('an Xbox 360 short name is read before any of it is dropped: "Viva Piñata: TIP" is Trouble in Paradise, not the first game', async () => {
      const real = igdb.searchMain;
      // (the search answers both games of the series, whatever is asked)
      igdb.searchMain = async () => [g(90, 'Viva Piñata', [X360]), g(91, 'Viva Piñata: Trouble in Paradise', [X360])];
      try {
        assert.equal((await igdb.matchDeeper({ title: 'Viva Piñata: TIP', platforms: ['xbox'], x360: true })).match?.id, 91);
        // a subtitle that is a store's own words still goes, when no short name is read in it
        igdb.searchMain = async () => [g(92, 'Fibbage', [X360])];
        assert.equal((await igdb.matchDeeper({ title: 'Fibbage: The Hilarious Bluffing Party Game', platforms: ['xbox'], x360: true })).match?.id, 92);
      } finally { igdb.searchMain = real; }
    });

    test('one matched that way before is looked up again, and only that one', async () => {
      const db = app.db;
      const add = (key, title, igdbId, name) => {
        ids[key] = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)').run(title, title.toLowerCase()).lastInsertRowid);
        db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, meta) VALUES (NULL, ?, 'xbox', ?, ?, 0, 0, ?)").run(ids[key], key, title, JSON.stringify({ devices: ['Xbox360'] }));
        db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, fetched_at) VALUES (?, ?, 'title', ?, ?)").run(ids[key], igdbId, name, Date.now());
      };
      add('viva', 'Viva Piñata: TIP', 17, 'Viva Piñata');
      add('viva1', 'Viva Piñata', 17, 'Viva Piñata');
      const before = meta('los');
      app.settings.set({ igdb_match_v: 6 });
      await igdb.run();
      assert.deepEqual(meta('viva'), { igdb_id: 18, matched_by: 'title' }, 'Trouble in Paradise');
      assert.deepEqual(meta('viva1'), { igdb_id: 17, matched_by: 'title' }, 'the first game stays the first game');
      assert.deepEqual(meta('los'), before, 'a short name read whole is left as it was');
      assert.equal(app.settings.get('igdb_match_v'), 9);
    });
  });
});

describe('an Xbox copy says which of the games of a name it is', () => {
  const on = (...names) => names.map((name) => ({ id: { 'Xbox 360': 12, Xbox: 11, 'Xbox One': 49, 'Xbox Series X|S': 169, 'PC (Microsoft Windows)': 6, 'PlayStation 2': 8 }[name], name }));
  const PC = 'PC (Microsoft Windows)';
  const rec = (id, name, year, platforms, more = {}) => ({ id, name, category: 0, first_release_date: Date.UTC(year, 5, 1) / 1000, platforms: on(...platforms), ...more });
  const TWICE = [
    rec(1, 'Destroy All Humans!', 2005, ['Xbox', 'PlayStation 2'], { total_rating_count: 900 }),
    rec(2, 'Destroy All Humans!', 2020, ['Xbox One', PC]),
    rec(3, 'Uno', 2016, ['Xbox One', PC], { total_rating_count: 900 }),
    rec(4, 'Uno', 2006, ['Xbox 360']),
    rec(5, 'Call of Duty', 2003, [PC], { total_rating_count: 900 }),
    rec(6, 'Game', 2026, [PC]),
    rec(7, 'Brothers', 2022, [PC]),
    rec(8, 'Brothers: A Tale of Two Sons', 2013, ['Xbox 360', 'Xbox One', PC]),
    rec(9, 'Phoenix Point', 2019, [PC]),
    rec(10, 'Valheim', 2026, [PC, 'Xbox One']),
    rec(11, 'FIFA 16', 2015, ['Xbox 360']), rec(12, 'FIFA 16', 2015, ['Xbox One', PC]),
    rec(13, 'Arkham Knight - Special Edition Steelbook', 2015, ['Xbox One'], { alternative_names: [{ id: 1, name: 'Arkham Knight' }] }),
    rec(14, 'Arkham Knight', 2015, ['Xbox One', PC], { total_rating_count: 900 }),
    rec(15756, 'Geometry Wars: Retro Evolved', 2005, ['Xbox 360', PC]),
    rec(16, 'Pac-Man Championship Edition', 2007, ['Xbox 360']),
  ];

  test('the machines a copy runs on, and when it was last played', () => {
    const c = (id) => TWICE.find((x) => x.id === id);
    const one = xboxCopy({ devices: ['XboxOne', 'XboxSeries'], platforms: ['xbox'] });
    const old = xboxCopy({ devices: ['Xbox360'], platforms: ['xbox'] });
    assert.deepEqual([offMachine(c(1), one), offMachine(c(2), one), offMachine(c(1), old)], [true, false, false], 'an original Xbox game plays on a 360');
    assert.deepEqual([ruledOut(c(5), xboxCopy({ devices: ['PC', 'XboxOne'], platforms: ['xbox', 'steam'] })), ruledOut(c(9), xboxCopy({ devices: ['PC', 'XboxOne'], platforms: ['xbox'] }))], [true, false], 'a game of 2003 is ruled out; one IGDB only knows on PC is not');
    assert.equal(ruledOut(c(7), old), true);
    assert.equal(ruledOut(c(7), xboxCopy({ devices: ['Xbox360'], platforms: ['xbox', 'steam'] })), false, 'the other copy can be the PC game');
    assert.equal(ruledOut(c(6), xboxCopy({ platforms: ['xbox'], playedBy: Date.UTC(2014, 5, 8) })), true, 'out twelve years after it was last played');
    assert.equal(ruledOut(c(10), xboxCopy({ devices: ['XboxOne'], platforms: ['xbox'], playedBy: Date.UTC(2023, 2, 15) })), false, 'a preview is played years before the game is out');
    // nothing known on either side decides nothing
    assert.deepEqual([offMachine(c(1), xboxCopy()), offMachine({ platforms: [] }, one), offMachine(c(1), null), ruledOut(c(5), null)], [false, false, false, false]);
    // a stored match: its platforms by name, its date in milliseconds
    assert.equal(ruledOut({ platforms: ['Mac', PC], release_date: Date.UTC(2003, 9, 29) }, one), true);
    assert.equal(offMachine({ platforms: ['Xbox Series X|S'] }, one), false);
  });

  test('a store title no rule reads is known by itself, on that store alone', () => {
    assert.equal(knownTitle('Geometry Wars Evolved', ['xbox']), 15756);
    assert.equal(knownTitle('Geometry Wars Evolved', ['xbox', 'steam']), null);
    assert.equal(knownTitle('Geometry Wars Evolved', ['manual']), null);
    assert.equal(knownTitle('Geometry Wars: Retro Evolved 2', ['xbox']), null);
    assert.equal(knownTitle('Moss VR', ['psn']), 37095);
    assert.equal(knownTitle('constructor', ['constructor']), null);
  });

  test('a colon run into the next word is set apart in the search', () => {
    assert.equal(searchFor('NieR:Automata BECOME AS GODS Edition'), 'NieR: Automata BECOME AS GODS Edition');
    assert.equal(searchFor('Resident Evil Re:Verse'), 'Resident Evil Re:Verse');
  });

  describe('in a library', () => {
    let fake; let app; let close; let igdb; const ids = {};
    before(async () => {
      fake = fakeIgdb(TWICE);
      await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
      const base = `http://127.0.0.1:${fake.server.address().port}`;
      ({ app, close } = createApp({ dbFile: ':memory:', password: '', scheduler: false, log: quiet }));
      app.settings.set({ igdb_client_id: 'cid', igdb_client_secret: 'shh' });
      igdb = new Igdb({ db: app.db, settings: app.settings, log: quiet, api: `${base}/v4`, tokenUrl: `${base}/oauth2/token`, spacing: 0 });
      const add = (key, title, devices, { played = null, ext = key } = {}) => {
        ids[key] = Number(app.db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)').run(title, title.toLowerCase()).lastInsertRowid);
        app.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at, meta) VALUES (NULL, ?, 'xbox', ?, ?, 0, 0, ?, ?)").run(ids[key], ext, title, played, JSON.stringify(devices ? { devices } : {}));
      };
      add('humans', 'Destroy All Humans!', ['XboxOne', 'XboxSeries']);
      add('uno', 'UNO', null, { ext: 'import:trueachievements 360:uno' });
      add('cod', 'Call of Duty', ['PC', 'XboxOne', 'XboxSeries']);
      add('game', 'Game', null, { played: Date.UTC(2014, 5, 8) });
      add('brothers', 'Brothers', ['Xbox360']);
      add('phoenix', 'Phoenix Point', ['PC', 'XboxOne']);
      add('fifa', 'EA SPORTS FIFA 16', ['XboxOne']);
      add('knight', 'Arkham Knight', ['XboxOne']);
      add('wars', 'Geometry Wars Evolved', ['Xbox360']);
    });
    after(() => { close(); fake.server.close(); });
    const matched = () => Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, app.db.prepare('SELECT igdb_id FROM game_meta WHERE game_id = ?').get(id)?.igdb_id ?? null]));
    const RIGHT = { humans: 2, uno: 4, cod: null, game: null, brothers: 8, phoenix: 9, fifa: 12, knight: 14, wars: 15756 };

    test('each is matched to the game that came out on its machine, or to none', async () => {
      await igdb.run();
      assert.deepEqual(matched(), RIGHT);
      // read again when due: they stay
      app.db.prepare('UPDATE game_meta SET fetched_at = 0 WHERE igdb_id IS NOT NULL').run();
      assert.equal((await igdb.run()).dropped ?? 0, 0);
      assert.deepEqual(matched(), RIGHT);
    });

    test('what an older version matched wrongly is looked up again once; a match by hand is left', async () => {
      const wrong = { humans: 1, uno: 3, cod: 5, game: 6, brothers: 7, knight: 13 };
      const put = app.db.prepare("INSERT OR REPLACE INTO game_meta(game_id, igdb_id, matched_by, locked, name, release_date, cover_image, art_image, fetched_at) VALUES (?, ?, ?, ?, ?, ?, 'old', '', ?)");
      for (const [key, id] of Object.entries(wrong)) {
        const c = TWICE.find((x) => x.id === id);
        put.run(ids[key], id, 'title', 0, c.name, c.first_release_date * 1000, Date.now());
        app.db.prepare('DELETE FROM game_tags WHERE game_id = ?').run(ids[key]);
        for (const p of c.platforms) app.db.prepare("INSERT INTO game_tags(game_id, kind, name) VALUES (?, 'platform', ?)").run(ids[key], p.name);
      }
      app.db.prepare("UPDATE games SET cover_url = 'https://images.igdb.com/igdb/image/upload/t_cover_big/old.jpg' WHERE id = ?").run(ids.game);
      app.db.prepare("UPDATE games SET cover_url = 'https://example.com/mine.jpg' WHERE id = ?").run(ids.cod);
      app.db.prepare("UPDATE game_meta SET matched_by = 'manual', locked = 1 WHERE game_id = ?").run(ids.uno);
      app.settings.set({ igdb_match_v: 7 });
      await igdb.run();
      assert.deepEqual(matched(), { ...RIGHT, uno: 3 });
      const cover = (key) => app.db.prepare('SELECT cover_url FROM games WHERE id = ?').get(ids[key]).cover_url;
      assert.equal(cover('game'), null, 'the wrong game\'s cover goes with it');
      assert.equal(cover('cod'), 'https://example.com/mine.jpg', 'a cover of your own stays');
      assert.equal(app.settings.get('igdb_match_v'), 9);
      assert.equal((await igdb.run()).looked, 0, 'once');
    });

    test('a first episode the others are added to is the whole season; an episode sold alone, or with no season listed, stays', async () => {
      const ep = (id, name) => ({ ...rec(id, name, 2014, ['Xbox One', PC]), category: 6 });
      const first = ep(51, 'Tales from the Borderlands: Episode 1 - Zer0 Sum');
      const second = ep(52, 'Tales from the Borderlands: Episode 2 - Atlas Mugged');
      const season = rec(50, 'Tales from the Borderlands', 2014, ['Xbox One', PC]);
      const other = rec(53, 'New Tales from the Borderlands', 2022, ['Xbox One', PC]);
      const real = igdb.query;
      let listed = [season, other];
      igdb.query = async () => listed;
      try {
        const g = (title) => ({ title, platforms: ['xbox'], copy: xboxCopy({ devices: ['XboxOne'], platforms: ['xbox'] }) });
        assert.equal((await igdb.matchSurer(g('Tales from the Borderlands - Episode 1: Zer0 Sum'), first, [first, second])).id, 50);
        assert.equal((await igdb.matchSurer(g('Tales from the Borderlands - Episode 2: Atlas Mugged'), second, [first, second])).id, 52);
        listed = [other];
        assert.equal((await igdb.matchSurer(g('Tales from the Borderlands - Episode 1: Zer0 Sum'), first, [first, second])).id, 51);
      } finally { igdb.query = real; }
    });

    test('a first episode an older version matched is looked up again; a second one and a match by hand are not', async () => {
      const put = (title, name, by, locked) => {
        const id = Number(app.db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)').run(title, title.toLowerCase()).lastInsertRowid);
        app.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, locked, name, art_image, fetched_at) VALUES (?, 900, ?, ?, ?, '', ?)").run(id, by, locked, name, Date.now());
        return id;
      };
      const one = put('Saga - Episode 1: Dawn', 'Saga: Episode 1 - Dawn', 'title', 0);
      const two = put('Saga - Episode 2: Dusk', 'Saga: Episode 2 - Dusk', 'title', 0);
      const mine = put('Saga - Episode 1: Dawn (mine)', 'Saga: Episode 1 - Dawn', 'manual', 1);
      app.settings.set({ igdb_match_v: 8 });
      await igdb.run();
      const id = (g) => app.db.prepare('SELECT igdb_id FROM game_meta WHERE game_id = ?').get(g)?.igdb_id ?? null;
      assert.deepEqual([id(one), id(two), id(mine)], [null, 900, 900]);
    });

    test('a name the search knows nothing of is asked for as it is', async () => {
      const asked = [];
      const real = igdb.query;
      igdb.query = async (endpoint, body) => { asked.push(body); return /where name ~ "BELOW"/.test(body) ? [rec(40, 'Below', 2018, ['Xbox One', PC])] : []; };
      try {
        const g = { title: 'BELOW', platforms: ['xbox'], copy: xboxCopy({ devices: ['XboxOne'], platforms: ['xbox'] }) };
        assert.equal((await igdb.matchDeeper(g)).match?.id, 40);
        assert.equal(asked.length, 2);
      } finally { igdb.query = real; }
    });
  });
});
