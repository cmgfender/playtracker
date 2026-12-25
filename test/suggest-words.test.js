// "What should I play?" by a few plain words ("90s RPGs", services/ask-games.js), and "Not in the mood",
// which holds for tonight only (services/tonight.js).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork } from './suite/helpers/sessions-stats-harness.js';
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
});
