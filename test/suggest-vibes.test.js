// How a game feels in "What should I play?": moods and scenes in the search box (vibes.js), what Steam's
// players call a game (steamtags.js), tuning the picks with a look at them first, and Steam's reviews on a pick.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { clock, local, startApp, guardNetwork, restoreNetwork, DAY } from './suite/helpers/sessions-stats-harness.js';
import { parseAsk } from '../src/services/ask-games.js';
import { VIBES, LEAN_VIBES, STEAM_TAGS, FITS, vibeOf, readVibes } from '../src/services/vibes.js';
import { SteamTags, libraryTags } from '../src/services/steamtags.js';
import { SteamReviews } from '../src/services/steamreviews.js';
import { suggestOutside } from '../src/services/suggest-outside.js';
import { suggest, reviewWhy } from '../src/services/suggest.js';
import { DIALS, LEAN_CAP, leanToward, retuned, tuned } from '../src/services/gametaste.js';
import { forecasts } from '../src/services/enjoyment.js';

const NOW = local(2026, 3, 18, 15);
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

test('moods and scenes are read from plain words, with what they must not be', () => {
  const read = (text) => { const q = parseAsk(text, 2026); return [q.vibes, q.unvibes, q.terms]; };
  for (const [text, vibes, without = []] of [
    ['rainy night', ['Rainy night']], ['something for a rainy Sunday afternoon', ['Rainy afternoon']], ['cozy', ['Cozy']], ['dark and tense', ['Tense', 'Dark']], ['Late at night', ['Late night']],
    ['not too hard', [], ['Hard']], ['cozy but not cute', ['Cozy'], ['Cute']], ['long day at work', ['After work']], ['turn my brain off', ['Easy on the brain']], ['with my wife', ['On the couch together']],
    ['a good story, nothing too sad', ['Story rich'], ['Emotional']], ['one more run', ['One more turn']], ['lazy sunday', ['Lazy Sunday']],
  ]) assert.deepEqual(read(text).map((x) => [...x].sort()), [[...vibes].sort(), without, []], text);
  // beside the words that were understood before
  const q = parseAsk('short cozy RPGs from 2015 to 2020', 2026);
  assert.deepEqual([q.vibes, q.max, q.from, q.to, q.any], [['Cozy'], 600, 2015, 2020, [['Role-playing (RPG)']]]);
  assert.equal(parseAsk('something like Dark Souls but not horror', 2026).like, 'dark souls');
  assert.deepEqual(parseAsk('no horror', 2026).without, ['Horror']);
  for (const s of ['not ', 'no no ', 'dark ', 'rainy ', 'with ', '\uE000']) { const at = performance.now(); readVibes(` ${s.repeat(Math.floor(158 / s.length))} `); assert.ok(performance.now() - at < 100, s); }
});

test('read the whole scene, including time of day and ordinary ways to say it', () => {
  for (const day of ['', 'Monday ', 'Tuesday ', 'Wednesday ', 'Thursday ', 'Friday ', 'Saturday ', 'Sunday ']) {
    for (const time of ['morning', 'afternoon', 'night', 'evening']) {
      const q = parseAsk(`something for a rainy ${day}${time}`, 2027);
      assert.deepEqual([q.chips, q.terms], [[`Rainy ${time === 'evening' ? 'night' : time}`], []], day + time);
    }
  }
  for (const [query, want] of [
    ['rainy-day vibes', 'Rainy day'], ['rain this morning', 'Rainy morning'], ['raining tonight', 'Rainy night'],
    ['quiet Saturday morning', 'Quiet morning'], ['Sunday morning coffee', 'Quiet morning'], ['a slow afternoon', 'Slow afternoon'],
    ['quiet before bed', 'Before bed'], ['a sunny evening', 'Sunny evening'], ['snowy morning', 'Snowed in'],
    ['I’m exhausted', 'Low energy'], ['something to play on my lunch break', 'Short sessions'],
    ['a cozy farming sim', 'Farming, Cozy'], ['something like a movie', 'Story rich'], ['chill vibes', 'Relaxing'],
    ['no violence', 'Not violent'], ['nothing scary or stressful', 'Not tense, No horror'],
    ['no horror or gore', 'Not gory, No horror'], ['couch co-op', 'Couch co-op'], ['online co-op', 'Online co-op'],
    ['co-op on the couch', 'Couch co-op'], ['something like a rainy morning', 'Rainy morning'],
    ['after a long day', 'After work'], ['rainy morning coffee', 'Rainy morning'],
    ['it’s raining outside this morning', 'Rainy morning'], ['sunny Saturday morning', 'Sunny morning'],
    ['just want to switch off', 'Easy on the brain'], ['roguelikes', 'Roguelike'], ['roguelites', 'Roguelite'],
    ['no jump scares', 'Not jump scares'], ['no stress', 'Relaxing'], ['no thinking', 'Easy on the brain'],
    ['nothing too long', 'Up to 10 h to finish'], ['something I can finish in 5 hours', 'Up to 5 h to finish'],
  ]) {
    const q = parseAsk(query, 2027);
    assert.deepEqual([q.chips.join(', '), q.terms, q.like], [want, [], null], query);
  }
  assert.equal(parseAsk('games like Outer Wilds without horror', 2027).like, 'outer wilds');
});

test('a cooperative game needs evidence for how you can play it', () => {
  for (const [name, tag, other] of [['Couch co-op', 'Local Co-Op', 'Online Co-Op'], ['Online co-op', 'Online Co-Op', 'Local Co-Op']]) {
    assert.equal(vibeOf(name, { steam: new Map([[other, 1]]) }).fit, 0);
    assert.equal(vibeOf(name, { kinds: new Set(['Co-operative']) }).fit, 0);
    assert.ok(vibeOf(name, { steam: new Map([[tag, 1]]) }).fit >= FITS);
  }
});

test('every vibe uses tags Steam has, and a game with all of them fits it', () => {
  for (const [name, v] of Object.entries(VIBES)) {
    for (const tag of Object.keys({ ...v.tags, ...v.not })) assert.ok(STEAM_TAGS[tag], `${name}: ${tag}`);
    const all = new Map(Object.keys(v.tags).map((t) => [t, 1]));
    assert.ok(vibeOf(name, { steam: all }).fit >= 0.9, name);
    assert.equal(vibeOf(name, { steam: new Map([['Management', 0.01]]), kinds: new Set(v.igdb) }).fit, 0, `${name}: Steam's players decide where they have spoken`);
    for (const tag of Object.keys(v.not || {})) assert.ok(vibeOf(name, { steam: new Map([...all, [tag, 1]]) }).fit < vibeOf(name, { steam: all }).fit, `${name} against ${tag}`);
  }
  assert.ok(LEAN_VIBES.length > 8);
});

describe('with a library', () => {
  let h; let n = 0; const g = {};
  const add = (title, { steam = null, tags = {}, status = 'unset', rating = null, meta = {}, minutes = 0 } = {}) => {
    const id = Number(h.db.prepare('INSERT INTO games(title, norm_title, status, rating, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(title, title.toLowerCase(), status, rating, local(2024, 1, 1), local(2024, 1, 1)).lastInsertRowid);
    const app = 5000 + ++n;
    h.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at) VALUES (NULL, ?, 'steam', ?, ?, ?, ?, ?)").run(id, String(app), title, minutes, local(2024, 1, 1), minutes ? local(2024, 6, 1) + n * DAY : null);
    h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, rating, rating_count, ttb_main, release_date, summary, fetched_at) VALUES (?, ?, 'title', ?, ?, ?, ?, ?, ?, 1)")
      .run(id, 90_000 + id, title, meta.score ?? null, meta.votes ?? null, meta.ttb ?? null, meta.year ? Date.UTC(meta.year, 5, 1) : null, meta.summary ?? null);
    for (const [kind, names] of Object.entries(tags)) for (const name of names) h.db.prepare('INSERT INTO game_tags(game_id, kind, name) VALUES (?, ?, ?)').run(id, kind, name);
    if (steam) h.db.prepare('INSERT INTO steam_tags(appid, tags, next_at) VALUES (?, ?, ?)').run(app, JSON.stringify(Object.entries(steam).map(([t, w]) => [STEAM_TAGS[t], w])), NOW + 90 * DAY);
    return id;
  };
  const ask = (q, more = {}) => h.get(`/suggest?${new URLSearchParams({ q, count: '10', seed: '7', ...more })}`);
  const ids = (r) => r.picks.map((p) => p.game_id);

  before(async () => {
    guardNetwork(); clock.install(NOW); h = await startApp();
    g.noir = add('Wet Streets', { steam: { Noir: 900, Detective: 800, Atmospheric: 700, 'Story Rich': 600 }, tags: { genre: ['Adventure'], theme: ['Mystery'], developer: ['Lamp'] }, meta: { score: 85, votes: 900, ttb: 480, year: 2022 } });
    g.farm = add('Turnip Days', { steam: { Cozy: 500, 'Farming Sim': 900, Relaxing: 850 }, tags: { genre: ['Simulator'], developer: ['Lamp'] }, meta: { score: 80, votes: 500, ttb: 3000, year: 2017 } });
    g.boom = add('Boom Boom', { steam: { 'Fast-Paced': 900, Gore: 700, Difficult: 500 }, tags: { genre: ['Shooter'], theme: ['Action'] }, meta: { score: 88, votes: 2000, ttb: 600, year: 2020 } });
    g.dread = add('Hollow Ward', { steam: { Dark: 900, 'Survival Horror': 900, Thriller: 500 }, tags: { genre: ['Adventure'], theme: ['Horror'] }, meta: { score: 78, votes: 90, ttb: 900, year: 2012 } });
    g.plain = add('Nothing Known');
    g.told = add('Foghorn', { tags: { genre: ['Adventure'], theme: ['Mystery'] }, meta: { score: 75, votes: 60, ttb: 700, year: 2015, summary: 'A detective walks into the rain.' } });
    g.souls = add('Dark Bells', { steam: { Cute: 900 }, tags: { genre: ['Puzzle'] }, meta: { score: 70, votes: 40, ttb: 300, year: 2010 } });
  });
  beforeEach(() => h.db.prepare("DELETE FROM settings WHERE key IN ('suggest_taste', 'steam_reviews')").run());
  after(async () => { await h.close(); restoreNetwork(); clock.uninstall(); });

  test('rainy daytime prefers relaxing games, preserves exclusions and never invents evidence', async () => {
    for (const time of ['morning', 'day', 'afternoon']) {
      const r = await ask(`Rainy ${time}`);
      assert.deepEqual(r.asked, { understood: [`Rainy ${time}`], ignored: [] });
      assert.equal(r.picks[0].game_id, g.farm);
      assert.ok(!ids(r).some((id) => [g.noir, g.dread, g.plain].includes(id)));
    }
    assert.deepEqual(ids(await ask('rainy morning without farming')), []);
    assert.deepEqual(ids(await ask('a cozy farming sim')), [g.farm]);
    assert.ok(!ids(await ask('no horror or gore')).includes(g.boom));
    assert.deepEqual((await ask('rainy morning zeppelin')).asked.ignored, ['zeppelin']);
    assert.deepEqual(ids(await ask('quiet before bed')), [g.farm]);
  });

  test('a rainy night: the games that feel like it, the best fit first, and who says so', async () => {
    const r = await ask('rainy night');
    assert.deepEqual(r.asked, { understood: ['Rainy night'], ignored: [] });
    assert.deepEqual(ids(r).sort(), [g.noir, g.told].sort());
    assert.equal(r.picks[0].game_id, g.noir);
    assert.deepEqual(r.picks[0].reasons[0], { id: 'vibe', text: 'Steam’s players call it Noir, Detective and Atmospheric', value: r.picks[0].reasons[0].value });
    // found by its genre and summary alone: nobody on Steam is quoted
    assert.ok(!r.picks[1].reasons.some((x) => x.id === 'vibe'));
    assert.deepEqual(ids(await ask('cozy')), [g.farm]);
    assert.deepEqual(ids(await ask('dark and tense')), [g.dread]);
    assert.deepEqual(ids(await ask('cozy and tense')), []);
  });

  test('not dark: those that are leave, and so does a game nothing is known of', async () => {
    const r = ids(await ask('not dark'));
    assert.ok(!r.includes(g.dread) && !r.includes(g.plain) && r.includes(g.farm) && r.includes(g.told));
    // a game’s name is a name
    const named = await ask('dark bells');
    assert.deepEqual([ids(named), named.asked.understood], [[g.souls], ['“dark bells”']]);
  });

  test('with Steam reviews off its players are not asked or quoted', async () => {
    assert.ok(libraryTags(h.db).size > 0);
    h.db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES('steam_reviews', 'false')").run();
    assert.equal(libraryTags(h.db).size, 0);
    const r = await ask('rainy night'); // by genre and summary alone
    assert.deepEqual(ids(r).sort(), [g.noir, g.told].sort());
    assert.ok(!r.picks.some((p) => p.reasons.some((x) => x.id === 'vibe')));
  });

  test('every way to tune moves the games it is about its own way, none too far, and the look ahead is what you get', async () => {
    const count = 50; const all = () => new Map(suggest(h.db, { count: 10, seed: 7, now: NOW }).picks.map((p) => [p.game_id, p.score]));
    const before = all(); const list = [...before.keys()];
    const options = [
      ...Object.entries(DIALS).flatMap(([name, d]) => Object.keys(d).map((lean) => ({ kind: 'dial', name, lean }))),
      ...[['genre', 'Adventure'], ['theme', 'Horror'], ['developer', 'Lamp'], ...LEAN_VIBES.map((v) => ['vibe', v])].flatMap(([kind, name]) => ['less', 'more'].map((lean) => ({ kind, name, lean }))),
    ];
    let moving = 0;
    for (const o of options) {
      const by = leanToward(h.db, list, retuned(h.db, o));
      const other = o.lean === 'more' ? 'less' : 'more';
      const back = o.kind === 'dial' && !DIALS[o.name][other] ? null : leanToward(h.db, list, retuned(h.db, { ...o, lean: other }));
      const look = await h.post('/suggest/taste/preview', { changes: [o], seed: 7 });
      assert.deepEqual(tuned(h.db)[o.kind], {}, 'a look keeps nothing');
      await h.post('/suggest/taste', o);
      const now = all();
      for (const id of list) {
        const x = by.get(id)?.by || 0;
        assert.ok(Math.abs(x) <= LEAN_CAP, `${o.name} ${x}`);
        if (back) assert.ok(Math.abs((back.get(id)?.by || 0) + x) < 1e-9, `${o.name}: less is the opposite of more`);
        assert.ok(Math.abs(now.get(id) - before.get(id) - x * 100) <= 1.01, `${o.name} ${o.lean} moved ${now.get(id) - before.get(id)}, not ${x * 100}`);
        if (x) moving++;
      }
      const got = suggest(h.db, { count: 3, seed: 7, now: NOW }).picks.map((p) => p.game_id);
      assert.deepEqual(look.after.map((p) => p.game_id), got, `${o.name} ${o.lean}`);
      await h.post('/suggest/taste', { ...o, lean: 'same' });
      assert.deepEqual(all(), before, 'taken back');
    }
    assert.ok(moving > 40, `${moving} of ${count}`);
    // the way it says, by game
    const way = (o) => { const m = leanToward(h.db, list, retuned(h.db, o)); return (id) => Math.sign(m.get(id)?.by || 0); };
    const cozy = way({ kind: 'vibe', name: 'Cozy', lean: 'more' });
    assert.deepEqual([cozy(g.farm), cozy(g.boom), cozy(g.plain)], [1, 0, 0]);
    const short = way({ kind: 'dial', name: 'length', lean: 'less' });
    assert.deepEqual([short(g.noir), short(g.farm), short(g.plain)], [1, -1, 0]);
    const newer = way({ kind: 'dial', name: 'age', lean: 'more' });
    assert.deepEqual([newer(g.noir), newer(g.dread)], [1, -1]);
  });

  test('several changes at once, kept or refused together', async () => {
    const changes = [{ kind: 'vibe', name: 'Cozy', lean: 'more' }, { kind: 'genre', name: 'Shooter', lean: 'never' }, { kind: 'dial', name: 'length', lean: 'less' }];
    const look = await h.post('/suggest/taste/preview', { changes });
    assert.ok(!look.after.some((p) => p.game_id === g.boom));
    await h.post('/suggest/taste', { changes });
    const t = await h.get(`/suggest/taste?game_id=${g.farm}`);
    assert.deepEqual([t.tuned.vibe, t.tuned.genre, t.tuned.dial], [{ Cozy: 'more' }, { Shooter: 'never' }, { length: 'less' }]);
    assert.deepEqual([t.traits.genre, t.traits.developer], [['Simulator'], ['Lamp']]);
    assert.ok(t.traits.vibe.includes('Cozy') && t.traits.vibe.includes('Relaxing'));
    const p = suggest(h.db, { count: 10, now: NOW }).picks.find((x) => x.game_id === g.farm);
    assert.ok(p.reasons.some((r) => r.id === 'taste' && /Cozy/.test(r.text)));
    for (const bad of [{ changes: [] }, { changes: [changes[0], { kind: 'vibe', name: 'Sleepy', lean: 'more' }] }, { kind: 'vibe', name: 'Cozy', lean: 'never' }]) assert.throws(() => retuned(h.db, bad), { status: 400 });
    assert.deepEqual(tuned(h.db).vibe, { Cozy: 'more' });
  });

  test('a look at other settings is not a forecast shown', async () => {
    h.db.exec('DELETE FROM game_forecasts');
    await h.post('/suggest/taste/preview', { changes: [{ kind: 'vibe', name: 'Dark', lean: 'more' }], mode: 'new' });
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM game_forecasts').get().n, 0);
  });

  test('Steam’s reviews are a reason, a warning when they turned, and stand in where IGDB has no score', () => {
    const r = (percent, total, recent = null) => ({ percent, total, score: percent, recent });
    assert.equal(reviewWhy(r(94, 12000)).text, '94% of 12,000 Steam reviews recommend it');
    assert.equal(reviewWhy(r(94, 20)), null);
    assert.equal(reviewWhy(r(70, 9000)), null);
    assert.deepEqual([reviewWhy(r(88, 9000, { percent: 40, total: 800 })).id, reviewWhy(r(88, 9000, { percent: 40, total: 10 })).id], ['reviews_worse', 'steam_reviews']);
    // ratings that follow IGDB's score
    const made = Array.from({ length: 60 }, (_, i) => add(`Rated ${i}`, { status: 'beaten', rating: 3 + (i % 7), minutes: 300, meta: { score: 50 + (i % 7) * 7, votes: 500 } }));
    const bare = add('No Score Yet'); const none = add('No Word At All');
    const app = Number(h.db.prepare('SELECT ext_id FROM entries WHERE game_id = ?').get(bare).ext_id);
    h.db.prepare("INSERT INTO steam_reviews(appid, positive, total, score, label, fetched_at, next_at) VALUES (?, 9700, 10000, 95, 'Very Positive', ?, ?)").run(app, NOW, NOW + DAY);
    const f = forecasts(h.db, [bare, none, g.noir]);
    assert.equal(f.of.get(bare).steam, 97);
    assert.ok(f.of.get(bare).value > f.usual);
    assert.ok(!f.of.has(none) && !('steam' in f.of.get(g.noir)));
    const why = suggest(h.db, { mode: 'new', count: 10, now: NOW }).picks.find((p) => p.game_id === bare).reasons.map((x) => x.text).join(' ');
    assert.match(why, /97% of its Steam reviews recommend it/);
    for (const id of [...made, bare, none]) { h.db.prepare('DELETE FROM entries WHERE game_id = ?').run(id); h.db.prepare('DELETE FROM games WHERE id = ?').run(id); }
  });

  describe('Steam’s player tags', () => {
    let server; let api; const asked = []; let answer;
    before(async () => {
      server = http.createServer((req, res) => {
        const input = JSON.parse(new URL(req.url, 'http://x').searchParams.get('input_json'));
        asked.push(input.ids.map((x) => x.appid));
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer(input)));
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r)); api = `http://127.0.0.1:${server.address().port}/`;
    });
    beforeEach(() => { asked.length = 0; answer = ({ ids: list }) => ({ response: { store_items: list.map(({ appid }) => ({ appid, tags: [{ tagid: STEAM_TAGS.Cozy, weight: 40 }, { tagid: 999999, weight: 80 }] })) } }); });
    after(() => server.close());
    const settings = { get: () => undefined, set: (x) => { for (const [k, v] of Object.entries(x)) h.db.prepare('INSERT OR REPLACE INTO settings(key, value) VALUES(?, ?)').run(k, JSON.stringify(v)); } };
    const make = (more = {}) => new SteamTags({ db: h.db, settings, log: quiet, api, spacing: 0, ...more });

    test('the library is read once, 50 at a time, and only what is asked for leaves', async () => {
      const due = h.db.prepare('SELECT CAST(ext_id AS INTEGER) a FROM entries WHERE CAST(ext_id AS INTEGER) NOT IN (SELECT appid FROM steam_tags)').all().map((x) => x.a);
      assert.deepEqual(await make().run(NOW), { read: due.length });
      assert.deepEqual(asked.flat().sort(), due.sort());
      assert.ok(asked.every((x) => x.length <= 50));
      assert.deepEqual([...libraryTags(h.db).get(g.plain)], [['Cozy', 0.5]]);
      assert.deepEqual(await make().run(NOW), { read: 0 });
      // a page taken down keeps its tags
      h.db.exec('UPDATE steam_tags SET next_at = 0');
      answer = ({ ids: list }) => ({ response: { store_items: list.map(({ appid }) => ({ appid, success: 15 })) } });
      await make().run(NOW);
      assert.deepEqual([...libraryTags(h.db).get(g.plain)], [['Cozy', 0.5]]);
      assert.equal(await make({ settings: { get: () => false } }).run(NOW), null);
      answer = () => ({ nope: 1 });
      h.db.exec('UPDATE steam_tags SET next_at = 0');
      await assert.rejects(make().run(NOW), /without a list/);
    });

    test('not in the library: a mood narrows and orders games you do not have, and IGDB without an answer loses nothing else', async () => {
      const rec = (id, name, more = {}) => ({ id, name, total_rating: 85, total_rating_count: 500, first_release_date: Date.UTC(2020, 1, 1) / 1000, game_type: 0, platforms: [{ id: 6, name: 'PC' }], genres: [{ name: 'Adventure' }], ...more });
      const list = [rec(1, 'Alpha Noir'), rec(2, 'Bravo Boom'), rec(3, 'Gamma Unknown', { total_rating: 95 })];
      let down = false;
      const igdb = { configured: () => true, wellKnown: async () => list, mainStories: async () => new Map(), query: async (what, q) => { if (down) throw new Error('no'); assert.equal(what, 'external_games'); return list.filter((x) => new RegExp(`[(,]${x.id}[,)]`).test(q) && x.id < 3).map((x) => ({ game: x.id, uid: String(70 + x.id), external_game_source: 1 })); } };
      const reviews = new SteamReviews({ db: h.db, settings, log: quiet, igdb, spacing: 0 }); reviews.want = () => {};
      answer = ({ ids: l }) => ({ response: { store_items: l.map(({ appid }) => ({ appid, tags: (appid === 71 ? ['Noir', 'Mystery'] : ['Fast-Paced']).map((t) => ({ tagid: STEAM_TAGS[t], weight: 100 })) })) } });
      const look = (opts = {}) => suggestOutside(h.db, igdb, { now: NOW, count: 10, steam: { tags: make({ reviews }), reviews }, ...opts });
      down = true;
      assert.deepEqual((await look({ q: 'rainy night' })).picks, []);
      const every = await look(); assert.equal(every.picks.length, 3, JSON.stringify([every.picks.map((p) => p.title), every.excluded_counts, every.considered]));
      down = false;
      const r = await look({ q: 'rainy night' });
      assert.deepEqual(r.picks.map((p) => [p.title, p.reasons[0].text]), [['Alpha Noir', 'Steam’s players call it Noir and Mystery']]);
      assert.ok(r.picks[0].traits.genre.includes('Adventure'));
      // tuned: it moves, and nothing leaves
      const fast = await look({ taste: retuned(h.db, { kind: 'vibe', name: 'Fast and intense', lean: 'more' }) });
      const plain = await look();
      assert.equal(fast.picks.length, plain.picks.length);
      const at = (x) => x.picks.findIndex((p) => p.title === 'Bravo Boom');
      assert.ok(at(fast) < at(plain) || at(plain) === 0, `${at(fast)} ${at(plain)}`);
      assert.ok(fast.picks[at(fast)].reasons.some((x) => x.id === 'taste'));
      assert.ok(FITS > 0);
    });
  });
});
