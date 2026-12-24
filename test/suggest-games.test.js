// "What should I play?" for games, not films: a game is tried, played for weeks, dropped or finished,
// so the picker tells a game never opened from one tried and left, leaves out what is no game to
// start, says another edition of a game you know for what it is, says what starting one asks of you,
// and keeps only what a status cannot say (not for me, a pick taken up and what came of it).
//
// The fixture is written straight into the database. Times are local wall-clock times.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, MIN, DAY } from './suite/helpers/sessions-stats-harness.js';
import { flushRollups } from '../src/services/rollup.js';

// Wednesday 2026-03-18 15:00 local
const NOW = local(2026, 3, 18, 15);
const at = (daysAgo, hour = 20) => { const d = new Date(NOW); d.setDate(d.getDate() - daysAgo); d.setHours(hour, 0, 0, 0); return d.getTime(); };

describe('what should I play? knows a game is not a film', () => {
  let h; let g;
  const pick = (q) => h.get(`/suggest?${new URLSearchParams({ seed: '1', count: '10', ...q })}`);
  const titles = (r) => r.picks.map((p) => p.title);
  const of = (r, title) => r.picks.find((p) => p.title === title);
  const add = (title, { status = 'unset', rating = null, ttb = null, tags = {}, minutes = 0, last = null } = {}) => {
    const id = Number(h.db.prepare('INSERT INTO games(title, norm_title, status, rating, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(title, title.toLowerCase(), status, rating, local(2024, 1, 1), local(2024, 1, 1)).lastInsertRowid);
    const entry = Number(h.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at) VALUES (NULL, ?, 'steam', ?, ?, ?, ?, ?)")
      .run(id, `x${id}`, title, minutes, local(2024, 1, 1), last).lastInsertRowid);
    if (ttb != null) h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, ttb_main, fetched_at) VALUES (?, ?, 'title', ?, ?, 1)").run(id, id, title, ttb);
    for (const [kind, names] of Object.entries(tags)) for (const name of names) h.db.prepare('INSERT INTO game_tags(game_id, kind, name) VALUES (?, ?, ?)').run(id, kind, name);
    return { id, entry };
  };
  /** tracked sessions of `minutes`, one ending at 20:00 on each of the days ago given */
  const play = (game, minutes, daysAgo) => {
    for (const d of daysAgo) {
      const end = at(d);
      h.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, created_at) VALUES (?, 'manual', 'play', ?, ?, ?, ?, ?, ?)").run(game.entry, minutes, end - minutes * MIN, end, end - minutes * MIN, end, end);
      h.db.prepare('UPDATE entries SET playtime_min = playtime_min + ? WHERE id = ?').run(minutes, game.entry);
    }
    flushRollups(h.db);
  };
  before(async () => {
    guardNetwork(); clock.install(NOW);
    h = await startApp();
    g = {
      untouched: add('Never Opened', { ttb: 720, tags: { genre: ['Platform'] } }),
      tried: add('Tried Last Year', { minutes: 14, last: local(2025, 7, 1, 12) }), // 8 months ago
      triedLong: add('Tried Long Ago', { minutes: 40, last: local(2023, 5, 1, 12) }),
      // the steady game: 10 hours a week for the last 60 days, so a week of play is known
      steady: add('Steady', { status: 'playing' }),
      demo: add('Thief Demo - The Lockdown'), beta: add('Destiny Beta'), server: add('Fallout 76 Public Test Server'), demolition: add('Demolition Derby'),
      original: add('BioShock', { status: 'beaten', rating: 9, minutes: 700, last: local(2020, 1, 1) }),
      remaster: add('BioShock Remastered'),
      finished: add('Ethan Carter', { status: 'completed', minutes: 300, last: local(2021, 1, 1) }),
      redux: add('Ethan Carter Redux'),
      root: add('Root', { tags: { genre: ['Strategy', 'Card & Board Game'], theme: ['Fantasy'], franchise: ['Root'] } }),
      rootTwo: add('Root: The Clockwork', { tags: { genre: ['Strategy'], franchise: ['Root'] } }),
      boardish: add('Wingspan', { tags: { genre: ['Strategy', 'Card & Board Game'], theme: ['Fantasy'] } }),
      strategy: add('Into the Breach', { tags: { genre: ['Strategy'], theme: ['Science fiction'] } }),
    };
    // 600 minutes in each of 8 weeks, the last sitting 4 days ago: 4,800 in the 55 days since the first = 611 a usual week
    play(g.steady, 300, [4, 5, 11, 12, 18, 19, 25, 26, 32, 33, 39, 40, 46, 47, 53, 54]);
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('Start something new is for games never opened; Give it a real try for the ones tried and left', async () => {
    const fresh = await pick({ mode: 'new', count: '3' });
    assert.ok(!titles(fresh).some((t) => t.startsWith('Tried')), titles(fresh).join());
    assert.ok(fresh.picks.every((p) => p.minutes === 0 && p.mode_match));
    const tried = await pick({ mode: 'tried' });
    assert.equal(tried.mode_label, 'Give it a real try');
    assert.deepEqual(titles(tried).slice(0, 2).sort(), ['Tried Last Year', 'Tried Long Ago']);
    assert.equal(of(tried, 'Tried Last Year').reasons[0].text, 'Only 14m played, 8 months ago');
    assert.equal(of(tried, 'Tried Long Ago').reasons[0].text, 'Only 40m played, in 2023');
    assert.ok(tried.picks.slice(2).every((p) => !p.mode_match), 'the rest only fill the list');
    // Best match still weighs both
    const any = titles(await pick({ mode: 'auto', count: '10' }));
    assert.ok(any.includes('Tried Last Year') && any.includes('Never Opened'));
  });

  test('a demo, a beta or a test server is no game to start', async () => {
    for (const mode of ['auto', 'new', 'tried', 'surprise', 'quick', 'rediscover']) {
      const r = await pick({ mode, count: '10' });
      assert.equal(r.excluded_counts.not_a_game, 3, mode);
      assert.ok(!titles(r).some((t) => /Demo\b|Beta|Test Server/.test(t)), mode);
    }
    assert.ok(titles(await pick({ mode: 'new' })).includes('Demolition Derby'), 'a word that only starts like one');
    // one you are playing right now is yours to keep going with
    play(g.beta, 45, [2, 3]);
    const keep = await pick({ mode: 'keep' });
    assert.equal(keep.excluded_counts.not_a_game, 2);
    assert.ok(titles(keep).includes('Destiny Beta'));
  });

  test('another edition of a game you know is said as that', async () => {
    const r = await pick({ mode: 'new' });
    const remaster = of(r, 'BioShock Remastered');
    assert.deepEqual(remaster.reasons.find((x) => x.id === 'edition'), { id: 'edition', text: 'You gave BioShock 4.5 of 5: this is another edition of it', value: g.original.id });
    assert.equal(remaster.forecast, null);
    const redux = of(r, 'Ethan Carter Redux');
    assert.equal(redux.reasons.find((x) => x.id === 'edition').text, 'You finished Ethan Carter: this is another edition of it');
    assert.ok(redux.score < of(r, 'Demolition Derby').score, 'played through once: behind a game that is new to you');
    assert.ok(!of(r, 'Root: The Clockwork').reasons.some((x) => x.id === 'edition'), 'a sequel is its own game');
  });

  test('what starting it asks of you: the typical length, in weeks of your own play', async () => {
    const r = await pick({ mode: 'new' });
    const p = of(r, 'Never Opened');
    assert.deepEqual(p.commitment, { minutes: 720, weeks: 1.2 });
    assert.deepEqual(p.reasons.find((x) => x.id === 'length'), { id: 'length', text: 'Around 12h to finish, about a week at your pace', value: 720 });
    assert.equal(of(r, 'Demolition Derby').commitment, null, 'no length known, nothing said');
    assert.equal(of(await pick({ mode: 'keep' }), 'Steady').commitment, null, 'only for a game you have not started');
  });

  test('Not for me leaves the game out and moves games much like it down, and says so', async () => {
    const before_ = new Map((await pick({ mode: 'new', count: '10' })).picks.map((p) => [p.title, p.score]));
    assert.deepEqual(await h.post('/suggest/feedback', { game_id: g.root.id, action: 'less' }), { ok: true, game_id: g.root.id, action: 'less', until: null });
    const r = await pick({ mode: 'new', count: '10' });
    assert.ok(!titles(r).includes('Root'));
    assert.equal(r.excluded_counts.not_for_me, 1);
    assert.equal(r.excluded_counts.never, 0);
    const down = (t) => before_.get(t) - of(r, t).score;
    assert.equal(down('Root: The Clockwork'), 10, 'the same series: the whole of it');
    assert.equal(of(r, 'Root: The Clockwork').reasons.at(-1).text, 'Much like Root, which you said is not for you');
    assert.equal(down('Wingspan'), 10, 'every genre and theme in common');
    assert.equal(down('Into the Breach'), 0, 'one genre in common is no likeness');
    assert.equal(down('Never Opened'), 0);
    const list = await h.get('/suggest/feedback');
    assert.deepEqual(list.items.map((x) => [x.title, x.action]), [['Root', 'less']]);
    assert.equal(list.not_for_me, 1);
    await h.post('/suggest/feedback', { game_id: g.root.id, action: 'reset' });
    const back = await pick({ mode: 'new', count: '10' });
    assert.equal(of(back, 'Wingspan').score, before_.get('Wingspan'));
    assert.ok(titles(back).includes('Root'));
  });

  test('with few ratings, games like the ones you liked and well rated ones come first, and say so', async () => {
    const db = h.db;
    const score = (game, title, rating, votes) => db.prepare("INSERT OR REPLACE INTO game_meta(game_id, igdb_id, matched_by, name, rating, rating_count, fetched_at) VALUES (?, ?, 'title', ?, ?, ?, 1)").run(game.id, 9000 + game.id, title, rating, votes);
    const tags = { genre: ['Role-playing (RPG)', 'Indie'], theme: ['Mystery'] };
    const made = [add('Loved One', { status: 'beaten', rating: 9, minutes: 900, last: local(2022, 1, 1), tags }), add('Near Miss', { tags }), add('Plain One', { tags: { genre: ['Racing'] } }), add('Praised One'), add('Panned One'), add('Barely Rated'),
      add('Hundred Hours', { status: 'completed', minutes: 6000, last: local(2022, 1, 1), tags: { genre: ['Simulator', 'Sandbox'] } }), add('Another Farm', { tags: { genre: ['Simulator', 'Sandbox'] } }),
      add('Low Rated', { status: 'completed', rating: 3, minutes: 6000, last: local(2022, 1, 1), tags: { genre: ['Racing', 'Sport'] } }), add('Another Race', { tags: { genre: ['Racing', 'Sport'] } })];
    const [, , , praised, panned, barely] = made;
    score(praised, 'Praised One', 93, 800); score(panned, 'Panned One', 50, 800); score(barely, 'Barely Rated', 100, 1);
    const all = () => pick({ mode: 'new', count: '10', exclude: Object.values(g).map((x) => x.id).join() });
    try {
      const r = await all();
      assert.equal(r.forecast, null);
      assert.deepEqual([titles(r)[0], titles(r)[1], titles(r).at(-1)], ['Near Miss', 'Praised One', 'Panned One']);
      assert.ok(of(r, 'Near Miss').reasons.some((x) => x.id === 'like_liked' && x.text === 'Much like Loved One, which you rated 4.5 of 5'));
      assert.ok(of(r, 'Praised One').reasons.some((x) => x.text === 'IGDB’s players rate it 93 of 100'));
      assert.ok(of(r, 'Another Farm').reasons.some((x) => x.text === 'Much like Hundred Hours, which you played for 100h'), JSON.stringify(of(r, 'Another Farm').reasons));
      // hours say nothing against your own stars
      for (const t of ['Another Race', 'Plain One', 'Panned One', 'Barely Rated']) assert.ok(!of(r, t).reasons.some((x) => ['like_liked', 'igdb_score'].includes(x.id)), t);
      // enough ratings to test a forecast on: these clues step aside, whatever the test says
      const many = Array.from({ length: 40 }, (_, i) => add('Rated ' + i, { status: 'completed', rating: (i % 5) * 2 + 1 }));
      made.push(...many);
      assert.ok((await all()).picks.every((p) => !p.reasons.some((x) => ['like_liked', 'igdb_score'].includes(x.id))));
    } finally {
      for (const x of made) { db.prepare('DELETE FROM entries WHERE game_id = ?').run(x.id); db.prepare('DELETE FROM games WHERE id = ?').run(x.id); }
    }
  });

  test('the first pick day after day, never taken up, moves down and says so; a closer look starts it over', async () => {
    const seen = (what = 'seen') => h.post('/suggest/seen', { game_id: g.untouched.id, what });
    const score = async () => of(await pick({ mode: 'new' }), 'Never Opened');
    const first = await score();
    try {
      for (let day = 0; day < 4; day++) {
        await seen(); await seen(); // twice a day counts once
        assert.ok(day === 3 || !(await score()).reasons.some((r) => r.id === 'passed'));
        if (day < 3) clock.advance(DAY);
      }
      const down = await score();
      assert.equal(first.score - down.score, 3);
      assert.ok(down.reasons.some((r) => r.id === 'passed' && r.text === 'Suggested first on 4 days and not taken up, so it moved down for now'));
      assert.ok(!('suggest_seen' in await h.get('/settings')));
      await seen('opened');
      assert.equal((await score()).score, first.score);
    } finally { clock.advance(-3 * DAY); h.db.prepare("DELETE FROM settings WHERE key = 'suggest_seen'").run(); }
  });

  test('a pick you took up: what came of it, from play since that day', async () => {
    const took = async (title, opts) => { const x = add(title, opts); await h.post('/suggest/feedback', { game_id: x.id, action: 'wanted' }); return x; };
    const w = { idle: await took('Took Idle'), stuck: await took('Took Stuck', { ttb: 3000 }), short: await took('Took Short', { ttb: 240 }), once: await took('Took Once'), done: await took('Took Done'), bounce: await took('Took Bounce') };
    // taking a pick up leaves nothing out, and is not listed as set aside
    assert.ok(titles(await pick({ mode: 'new', count: '10', seed: '3' })).some((t) => t.startsWith('Took')));
    assert.deepEqual((await h.get('/suggest/feedback')).items, []);
    assert.deepEqual((await h.get('/suggest/feedback')).outcomes, { wanted: 6, started: 0, stuck: 0, finished: 0, liked: 0, bounced: 0 });
    clock.advance(40 * DAY);
    const ago = (d) => d - 40; // days before the new now, as days before NOW
    play(w.stuck, 70, [ago(30), ago(29)]); // 140 minutes on two days
    play(w.short, 45, [ago(30), ago(28)]); // 90 minutes: a third of a 4 hour game
    play(w.once, 200, [ago(30)]); // a long evening, once
    play(w.done, 90, [ago(30), ago(20)]);
    play(w.bounce, 25, [ago(35)]);
    await h.patch(`/games/${w.done.id}`, { status: 'beaten', rating: 9 });
    await h.patch(`/games/${w.once.id}`, { rating: 5 });
    const list = await h.get('/suggest/feedback');
    const by = Object.fromEntries(list.wanted.map((x) => [x.title, x.outcome]));
    assert.deepEqual(by['Took Idle'], { minutes: 0, days: 0, started: false, stuck: false, finished: false, liked: false, bounced: false });
    assert.deepEqual(by['Took Stuck'], { minutes: 140, days: 2, started: true, stuck: true, finished: false, liked: false, bounced: false });
    assert.equal(by['Took Short'].stuck, true, 'a third of a short game');
    assert.deepEqual([by['Took Once'].started, by['Took Once'].stuck, by['Took Once'].liked], [true, false, false], 'one sitting is not sticking with it');
    assert.deepEqual(by['Took Done'], { minutes: 180, days: 2, started: true, stuck: true, finished: true, liked: true, bounced: false });
    assert.deepEqual(by['Took Bounce'], { minutes: 25, days: 1, started: true, stuck: false, finished: false, liked: false, bounced: true });
    assert.deepEqual(list.outcomes, { wanted: 6, started: 5, stuck: 3, finished: 1, liked: 1, bounced: 1 });
    // nothing here is a rating or a status of its own
    assert.equal(h.db.prepare('SELECT status FROM games WHERE id = ?').get(w.idle.id).status, 'unset');
    clock.set(NOW);
  });

  test('documented', async () => {
    const doc = await h.get('/api/openapi.json');
    const text = JSON.stringify(doc.paths['/api/v1/suggest']) + JSON.stringify(doc.paths['/api/v1/suggest/feedback']);
    for (const word of ['tried (Give it a real try)', 'commitment', 'not_a_game', 'not_for_me', 'less', 'wanted', 'outcomes', 'stuck', 'bounced']) assert.ok(text.includes(word), word);
  });
});

test('your pace counts from the first day tracked, not over 60 days most of which were never watched', async () => {
  guardNetwork(); clock.install(NOW);
  const h = await startApp();
  try {
    const add = (title, ttb) => {
      const id = Number(h.db.prepare("INSERT INTO games(title, norm_title, status, created_at, updated_at) VALUES (?, ?, 'unset', 0, 0)").run(title, title.toLowerCase()).lastInsertRowid);
      if (ttb) h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, ttb_main, fetched_at) VALUES (?, ?, 'title', ?, ?, 1)").run(id, id, title, ttb);
      return Number(h.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (NULL, ?, 'steam', ?, ?, 0, 0)").run(id, `n${id}`, title).lastInsertRowid);
    };
    const daily = add('Every Evening'); add('Forty Hours', 2400);
    const day = (n) => {
      const end = at(n);
      h.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, created_at) VALUES (?, 'manual', 'play', 180, ?, ?, ?, ?, ?)").run(daily, end - 180 * MIN, end, end - 180 * MIN, end, end);
      h.db.prepare('UPDATE entries SET playtime_min = playtime_min + 180 WHERE id = ?').run(daily);
      flushRollups(h.db);
    };
    const asks = async () => (await h.get('/suggest?mode=new&count=10&seed=1')).picks.find((p) => p.title === 'Forty Hours').commitment;
    // six days of it, three hours each: too soon to say what a usual week is
    for (let n = 1; n <= 6; n++) day(n);
    assert.deepEqual(await asks(), { minutes: 2400, weeks: null });
    // twenty days of it, 21 hours a week: about two weeks, not six
    for (let n = 7; n <= 20; n++) day(n);
    assert.deepEqual(await asks(), { minutes: 2400, weeks: 2 });
  } finally { await h.close(); clock.uninstall(); restoreNetwork(); }
});
