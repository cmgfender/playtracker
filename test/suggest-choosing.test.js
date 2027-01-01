// "What should I play?" for someone who is choosing: what an unfamiliar game is, where it stands in its
// series, a story that could be finished in the time there is, and the time usually had at this hour.
import { test, describe, beforeEach, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, MIN, DAY } from './suite/helpers/sessions-stats-harness.js';
import { flushRollups } from '../src/services/rollup.js';
import { firstSentence } from '../src/services/suggest.js';

const NOW = local(2026, 3, 18, 20); // a Wednesday evening

describe('what should I play? for someone choosing', () => {
  let h;
  const pick = (q) => h.get(`/suggest?${new URLSearchParams({ seed: '1', count: '10', ...q })}`);
  const of = (r, title) => r.picks.find((p) => p.title === title);
  const add = (title, { status = 'unset', rating = null, ttb = null, summary = null, minutes = 0, last = null } = {}) => {
    const id = Number(h.db.prepare('INSERT INTO games(title, norm_title, status, rating, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(title, title.toLowerCase(), status, rating, local(2024, 1, 1), local(2024, 1, 1)).lastInsertRowid);
    const entry = Number(h.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at) VALUES (NULL, ?, 'steam', ?, ?, ?, ?, ?)").run(id, `x${id}`, title, minutes, local(2024, 1, 1), last).lastInsertRowid);
    if (ttb != null || summary) h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, ttb_main, summary, fetched_at) VALUES (?, ?, 'title', ?, ?, ?, 1)").run(id, id, title, ttb, summary);
    return { id, entry };
  };
  const sit = (game, end, minutes) => h.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, created_at) VALUES (?, 'manual', 'play', ?, ?, ?, ?, ?, ?)").run(game.entry, minutes, end - minutes * MIN, end, end - minutes * MIN, end, end);
  before(async () => { guardNetwork(); clock.install(NOW); h = await startApp(); });
  beforeEach(() => { clock.set(NOW); h.db.exec('DELETE FROM play_days; DELETE FROM sessions; DELETE FROM entries; DELETE FROM games; DELETE FROM suggest_feedback'); });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('a game you barely know says what it is; one you have played does not', async () => {
    add('Outer Wilds', { summary: 'Explore a solar system stuck in a time loop. It ends in 22 minutes.' });
    add('Old Friend', { summary: 'A game you know.', minutes: 900, last: NOW - 300 * DAY });
    add('Nameless');
    const r = await pick({});
    assert.equal(of(r, 'Outer Wilds').about, 'Explore a solar system stuck in a time loop.');
    assert.equal(of(r, 'Old Friend').about, null);
    assert.equal(of(r, 'Nameless').about, null);
  });

  test('a sentence ends where it ends, and a long one at a word', () => {
    assert.equal(firstSentence('You are Dr. Freeman. Run.'), 'You are Dr. Freeman.');
    assert.equal(firstSentence('Made by J. Smith for one. Then more.'), 'Made by J. Smith for one.');
    assert.equal(firstSentence('Ready?  \n “Go!” he said.'), 'Ready?');
    assert.equal(firstSentence('Version 2.0 of the game'), 'Version 2.0 of the game');
    const long = firstSentence('word '.repeat(80));
    assert.ok(long.length <= 171 && long.endsWith('word…'), long);
    assert.deepEqual([firstSentence(null), firstSentence('  ')], [null, null]);
  });

  test('the next in a series follows one you finished and liked; an unplayed one before it is said, and moves nothing', async () => {
    const one = add('Dead Space', { status: 'beaten', rating: 9, minutes: 700, last: NOW - 400 * DAY });
    add('Dead Space 2');
    const me1 = add('Mass Effect');
    add('Mass Effect 2');
    add('Plain Game');
    const r = await pick({ mode: 'new' });
    const next = of(r, 'Dead Space 2');
    assert.deepEqual(next.reasons[0].id === 'fresh' ? next.reasons[1] : next.reasons[0], { id: 'series_next', text: 'Next after Dead Space, which you rated 4.5 of 5', value: one.id });
    assert.ok(next.score >= of(r, 'Plain Game').score + 5, `${next.score}`);
    const second = of(r, 'Mass Effect 2');
    assert.deepEqual(second.reasons.find((x) => x.id === 'series_before'), { id: 'series_before', text: 'Mass Effect came before it, and you have that one too', value: me1.id });
    assert.equal(second.score, of(r, 'Plain Game').score);
    // finished and not enjoyed: no reason to go on
    h.db.prepare('UPDATE games SET rating = 4 WHERE id = ?').run(one.id);
    await h.post('/suggest/feedback', { game_id: one.id, action: 'reset' });
    assert.ok(!of(await pick({ mode: 'new' }), 'Dead Space 2').reasons.some((x) => x.id === 'series_next'));
  });

  test('a story with less left than the time you have is one to finish', async () => {
    const near = add('Nearly There', { minutes: 520, ttb: 600, last: NOW - 20 * DAY });
    add('Half Way', { minutes: 300, ttb: 600, last: NOW - 20 * DAY });
    const r = await pick({ mode: 'finish', minutes: '120' });
    assert.equal(r.picks[0].game_id, near.id);
    assert.equal(r.picks[0].reasons[0].id, 'last_sitting');
    assert.equal(r.picks[0].reasons[0].text, 'About 1h 20m left of a typical main story: you could finish it this time');
    assert.equal(of(r, 'Half Way').reasons[0].id, 'time_to_beat');
    assert.equal((await pick({ mode: 'finish', minutes: '60' })).picks[0].reasons[0].id, 'time_to_beat', 'not in an hour');
  });

  test('the time comes from what you usually play at this hour on this kind of day', async () => {
    const g = add('Steady');
    // weekday evenings: two games back to back are one sitting of about 30 minutes; weekend evenings are long
    for (let i = 1; i <= 40; i++) {
      const d = new Date(NOW); d.setDate(d.getDate() - i); d.setHours(20, 30, 0, 0);
      const day = d.getDay();
      if (day >= 1 && day <= 4) { sit(g, d.getTime(), 18); sit(g, d.getTime() + 15 * MIN, 12); }
      if (day === 6) sit(g, d.getTime() + 200 * MIN, 240);
    }
    flushRollups(h.db);
    const r = await pick({ usual: 'true', minutes: '120' });
    assert.deepEqual([r.minutes, r.usual.minutes, r.usual.typical, r.usual.when], [30, 30, 30, 'weekday evenings']);
    assert.equal((await pick({ minutes: '120' })).usual, null, 'only when asked');
    // a morning nobody plays on: the time given stands
    clock.set(local(2026, 3, 18, 8));
    const m = await pick({ usual: 'true', minutes: '120' });
    assert.deepEqual([m.minutes, m.usual], [120, null]);
    // five Saturdays are too few to go by; with more, a long session
    clock.set(local(2026, 3, 21, 20));
    assert.equal((await pick({ usual: 'true', minutes: '60' })).usual, null);
    // Keep 23:00 local across the spring clock change. Subtracting fixed
    // 24-hour days can put the start just outside the two-hour window.
    for (let w = 7; w < 12; w++) sit(g, local(2026, 3, 21 - w * 7, 23), 240);
    clock.set(local(2026, 3, 21, 20, 1));
    await h.post('/suggest/feedback', { game_id: g.id, action: 'reset' });
    const s = await pick({ usual: 'true', minutes: '60' });
    assert.deepEqual([s.long, s.minutes, s.usual?.when], [true, 240, 'weekend evenings']);
  });
});
