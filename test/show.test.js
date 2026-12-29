// Settings › What to show (hide_info): which kinds can be turned off, and what the widgets' and the
// TV's answers leave out. The web pages' part is in test/suite/ui-e2e-show.test.js.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';
import { INFO_KINDS, hiddenKinds, trimGlance, trimShowcase, showsTrophy } from '../src/services/show.js';
import { validateSettings } from '../src/services/settings.js';
import * as page from '../public/show.js';

const hide = (v) => validateSettings({ hide_info: v });

test('the page and the server name the same kinds', () => {
  assert.deepEqual([...page.INFO_KINDS].sort(), [...INFO_KINDS].sort());
});

test('hide_info: known kinds once each, in one order; anything else is refused', () => {
  assert.equal(hide(' notes, achievements,notes ').values.hide_info, 'achievements,notes');
  assert.equal(hide('').values.hide_info, '');
  assert.equal(hide(null).values.hide_info, '');
  for (const bad of ['hours', 'notes,hours', 'constructor', '-notes']) assert.equal(hide(bad).errors.length, 1, bad);
  // (a stored name this version does not know, from a newer one, hides nothing)
  assert.deepEqual([...hiddenKinds('notes,moods')], ['notes']);
  assert.deepEqual([...hiddenKinds('achievements')].sort(), ['achievements', 'rarity']);
});

test('nothing hidden: both answers are passed on untouched', () => {
  const x = { any: 1 };
  assert.equal(trimGlance(x, new Set()), x);
  assert.equal(trimShowcase(x, new Set()), x);
});

test('the pages’ words: chapters and findings without the hidden part', () => {
  const was = globalThis.document;
  const off = (v) => { globalThis.document = { documentElement: { dataset: { hide: v } } }; };
  const left = { id: 'left', parts: [{ b: '5 of 20' }, ' achievements unlocked.', ' The rarest: ', { b: 'First light' }, ', which 3% of players have.'] };
  const reach = { id: 'reach', parts: ['Ten years.', ' ', { b: '22 achievements' }, ' came with it.'] };
  try {
    off('');
    assert.deepEqual(page.shownStories([left, reach]), [left, reach]);
    off('rarity');
    assert.deepEqual(page.shownStories([left])[0].parts, left.parts.slice(0, 2));
    off('achievements');
    assert.equal(page.shows('rarity'), false);
    assert.deepEqual(page.shownStories([left, reach]), [{ id: 'reach', parts: ['Ten years.'] }]);
    const m = { total: 3, grades: {}, categories: {}, coming: [{ kind: 'rare' }, { kind: 'hours' }], reached: [{ kind: 'streak', grade: 'gold', category: 'habits' }, { kind: 'platinums', grade: 'gold', category: 'achievements' }, { kind: 'hours', grade: 'silver', category: 'hours' }] };
    assert.deepEqual(page.shownTrophies(m), { ...m, total: 2, reached: [m.reached[0], m.reached[2]], coming: [{ kind: 'hours' }], grades: { gold: 1, silver: 1 }, categories: { habits: 1, hours: 1 } });
  } finally { globalThis.document = was; }
});

test('a suggestion’s reasons leave out what is hidden, and keep the rest', () => {
  const was = globalThis.document;
  const off = (v) => { globalThis.document = { documentElement: { dataset: { hide: v } } }; };
  const all = ['finish', 'rating', 'forecast', 'length', 'time_to_beat', 'recent', 'fit'].map((id) => ({ id, text: id }));
  const left = () => page.shownReasons(all).map((r) => r.id);
  try {
    off(''); assert.deepEqual(page.shownReasons(all), all);
    off('achievements'); assert.deepEqual(left(), ['rating', 'forecast', 'length', 'time_to_beat', 'recent', 'fit']);
    off('ratings lengths'); assert.deepEqual(left(), ['finish', 'recent', 'fit']);
  } finally { globalThis.document = was; }
});

describe('the widgets and the TV', () => {
  let h; let whole;
  const NOW = local(2026, 3, 18, 15);
  const set = (v) => h.put('/settings', { hide_info: v });
  before(async () => {
    guardNetwork(); clock.install(NOW);
    h = await startApp();
    const a = await addGame(h, 'Astra');
    // six weeks before, so there is a usual week; then three days in a row
    for (let i = 0; i < 6; i++) await logSession(h, a, local(2026, 2, 1 + i * 5, 20), 60);
    for (const d of [16, 17, 18]) await logSession(h, a, local(2026, 3, d, 10), 90);
    whole = { glance: await h.get('/glance'), showcase: await h.get('/showcase') };
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('streaks and comparisons leave both answers, and come back', async () => {
    assert.equal(whole.glance.streak.current, 3);
    assert.match(whole.glance.week.text, /usual/);
    assert.equal(whole.showcase.hide, undefined);
    await set('streaks,comparisons');
    const g = await h.get('/glance');
    assert.equal(g.streak, null);
    assert.equal(g.week.usual_minutes, null);
    assert.equal(g.week.compare, null);
    assert.match(g.week.text, /in the last 7 days\. All of it Astra\.$/);
    assert.equal(g.week.minutes, whole.glance.week.minutes, 'the hours stay');
    assert.ok(g.milestones.every((m) => m.kind !== 'streak'));
    const s = await h.get('/showcase');
    assert.deepEqual(s.hide, ['streaks', 'comparisons']);
    assert.equal(s.week.streaks, null);
    assert.equal(s.year_stats.streaks, null);
    assert.ok([...s.milestones.reached, ...s.milestones.best, ...s.milestones.coming].every((m) => m.kind !== 'streak'));
    assert.ok(s.records.highlights.every((x) => x.id !== 'longest_streak'));
    assert.equal(s.week.total_minutes, whole.showcase.week.total_minutes);
    // the API's own answers stay whole
    assert.match((await h.get('/summary/brief')).text, /usual/);
    await set('');
    assert.deepEqual((await h.get('/glance')).streak, whole.glance.streak);
  });

  test('achievements: the TV’s frames about them have nothing to draw, and the rest is whole', async () => {
    await set('achievements');
    const s = await h.get('/showcase');
    assert.equal(s.achievements, null);
    assert.equal(s.unlocks, null);
    assert.equal(s.rarity, null);
    assert.equal(s.trophy_case.achievements, 0);
    assert.equal(s.trophy_case.rarest, null);
    assert.deepEqual(s.trophy_case.top_game, whole.showcase.trophy_case.top_game);
    assert.deepEqual(s.lifetime, whole.showcase.lifetime);
    await set('');
    assert.deepEqual(Object.keys(await h.get('/showcase')), Object.keys(whole.showcase));
  });
});

test('hiding genres keeps awards out of the TV and widget even with no category field', () => {
  const hide = hiddenKinds('genres');
  const list = ['genres', 'genre_hours', 'genre_games', 'series_games', 'hours'].map(kind => ({kind}));
  assert.deepEqual(list.filter(showsTrophy(hide)), list.slice(3));
  assert.deepEqual(list.filter(showsTrophy(new Set())), list);
});
