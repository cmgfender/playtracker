import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xbox } from '../src/providers/xbox.js';
import { ProviderError } from '../src/providers/http.js';

const played = Date.UTC(2024, 0, 3);
const older = { titleId: '4101', name: 'Older game', earnedAchievements: 2, lastUnlock: '2009-05-01T12:00:00Z', platform: 'Xbox360' };
const recent = { titleId: '100', name: 'Recent game', titleHistory: { lastTimePlayed: new Date(played).toISOString() } };

// Leave the real 1,000-title limit in place. Every recent game already
// has a confirmed total. Only the history and achievement lists are due.
async function read({ first, second = { titles: [older] }, state = {}, budget = 20, size = 1000, player = true }) {
  const calls = [];
  const account = { config: { api_key: 'test' }, state, last_sync_at: played + 86400000 };
  const page = Array.from({ length: size }, (_, i) => ({ ...recent, titleId: String(100 + i) }));
  const result = await xbox.fetchLibrary(account, {
    remainingBudget: limit => Math.ceil(limit * 0.15) + budget,
    getEntry: id => Number(id) < 1100 ? { playtime_min: 12, last_played_at: played, meta: '{}' } : null,
    async http(url, opts, options) {
      const u = new URL(url);
      if (u.pathname.endsWith('/player/titleHistory')) return { titles: page, ...(player ? { xuid: '1234' } : {}) };
      const key = u.pathname.endsWith('/achievements') ? 'first' : u.pathname.endsWith('/achievements/player/1234') ? 'second' : 'unexpected';
      const token = u.searchParams.get('continuationToken');
      calls.push([key, token]);
      const response = key === 'first' ? first : second;
      const value = typeof response === 'function' ? response(token) : response;
      if (value instanceof Error) throw value;
      const status = options?.bodyStatus?.(value);
      if (status >= 400) throw new ProviderError('Service refused the request', { status, rateLimited: status === 429 });
      return value;
    },
  });
  assert.equal(result.items.filter(i => i.playtimeMin === 12).length, size);
  return { calls, result };
}

for (const [reason, ignored] of [
  ['an app', { ...older, titleId: '4102', type: 'App' }],
  ['the dashboard', { ...older, titleId: '750323071' }],
  ['a game with no unlocks or score', { ...older, titleId: '4103', earnedAchievements: 0 }],
  ['an already recovered game', { ...older, titleId: '4123' }],
]) {
  test('Xbox still looks for older games when the first list only offers ' + reason, async () => {
    const state = ignored.titleId === '4123' ? { beyond_cap: { 4123: { name: 'Known', earned: 2 } } } : {};
    const { calls, result } = await read({ first: { titles: [recent, ignored] }, state });
    assert.deepEqual(calls, [['first', null], ['second', null]]);
    const game = result.items.filter(i => i.extId === older.titleId);
    assert.equal(game.length, 1);
    assert.equal(game[0].playtimeMin, 0);
    assert.equal(game[0].lastPlayedAt, Date.parse(older.lastUnlock));
    assert.equal(result.info.achievement_titles.added, 1);
  });
}

for (const [description, reply] of [
  ['an HTTP rate limit', new ProviderError('Too many requests', { status: 429, rateLimited: true })],
  ['a rate limit inside a successful response', { code: 429, content: { message: 'Try later' } }],
]) {
  test('Xbox stops requesting older games after ' + description, async () => {
    const { calls, result } = await read({ first: reply });
    assert.deepEqual(calls, [['first', null]]);
    assert.ok(result.info.achievement_titles.sources.achievements.error);
    assert.equal(result.state.deferred_titles.length, 0);
  });
}

test('Xbox uses one list when it recovers a new game and never spends a missing request', async () => {
  for (const options of [{ first: { titles: [older] } }, { first: { titles: [] }, budget: 1 }, { first: { titles: [] }, player: false }]) {
    const { calls } = await read(options);
    assert.deepEqual(calls, [['first', null]]);
  }
  for (const options of [{ budget: 0 }, { size: 999 }]) {
    const { calls } = await read({ first: { titles: [] }, ...options });
    assert.deepEqual(calls, []);
  }
});

test('Xbox resumes the player list after a rate limit on a later page and keeps both games', async () => {
  const first = { titles: [recent] };
  const partial = await read({ first, second: token => token
    ? new ProviderError('Slow down', { status: 429, rateLimited: true })
    : { titles: [older], pagingInfo: { continuationToken: 'part+two' } } });
  const { state } = partial.result;
  assert.ok(state.beyond_cap['4101']);
  assert.equal(state.beyond_cap_tokens.player, 'part+two');
  const later = await read({ first, state });
  assert.deepEqual(later.calls, [], 'no immediate retry');
  const next = await read({ first, state: { ...state, beyond_cap_at: state.beyond_cap_at - 65 * 60000 },
    second: { titles: [{ ...older, titleId: '4102', name: 'Second game' }] } });
  assert.deepEqual(next.calls, [['first', null], ['second', 'part+two']]);
  assert.deepEqual(Object.keys(next.result.state.beyond_cap), ['4101', '4102']);
  assert.equal(next.result.state.beyond_cap_tokens.player, null);
});

test('Xbox keeps the first list’s current game details when the second also returns an older record', async () => {
  const state = { beyond_cap: { 4101: { name: older.name, earned: 2 } } };
  const first = { titles: [{ ...older, earnedAchievements: 12 }] };
  const second = { titles: [older, { ...older, titleId: '4200', name: 'Another old game' }] };
  const { result } = await read({ state, first, second });
  assert.equal(result.state.beyond_cap['4101'].earned, 12);
  assert.ok(result.state.beyond_cap['4200']);
  assert.equal(result.items.filter(i => i.extId === '4101').length, 1);
});

test('Xbox resumes the saved older page after a clock correction without repeating a recent read', async () => {
  const first = { titles: [recent] };
  const future = Date.now() + 90 * 86400000;
  const state = { beyond_cap_at: future, beyond_cap_tokens: { player: 'resume' } };
  const next = await read({ first, state });
  assert.deepEqual(next.calls, [['first', null], ['second', 'resume']]);
  assert.ok(next.result.state.beyond_cap['4101']);
  assert.deepEqual((await read({ first, state: next.result.state })).calls, []);
  assert.deepEqual((await read({ first, state: { ...state, beyond_cap_at: Date.now() + 60000 } })).calls, []);
});
