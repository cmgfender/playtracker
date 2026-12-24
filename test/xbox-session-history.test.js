// Xbox's activity history (OpenXBL): sessions it kept from before tracking date the history; they
// never add to a total, and an empty or refused list is not asked for again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, FakeXbl, clock, T0, HOUR, DAY } from './suite/helpers/xbox-sync-harness.js';
import { playedSessions } from '../src/providers/xbox-activity.js';

const MIN = 60_000;
const at = (t) => new Date(t).toISOString();
const item = (titleId, start, minutes, more = {}) => ({ activityItemType: 'Played', titleId, startTime: at(start), endTime: at(start + minutes * MIN), sessionDurationInMinutes: minutes, ...more });

test('a session needs a title, a start and an end; other people\'s and odd ones are none', () => {
  const now = T0;
  const read = (x) => playedSessions({ activityItems: [x] }, '7', now);
  assert.deepEqual(read(item('91', T0 - DAY, 60)).map((s) => [s.extId, s.minutes, s.end - s.start]), [['91', 60, HOUR]]);
  assert.equal(read(item('91', T0 - DAY, 60, { sessionDurationInMinutes: 45 }))[0].minutes, 45, 'paused time is not play');
  assert.equal(read(item('91', T0 - DAY, 60, { sessionDurationInMinutes: 900 }))[0].minutes, 60, 'never longer than its times');
  assert.equal(read(item('91', T0 - DAY, 60, { userXuid: '7' })).length, 1);
  for (const x of [item('91', T0 - DAY, 60, { userXuid: '8' }), item('0', T0 - DAY, 60), item('91', T0 + DAY, 60), item('91', T0 - 90 * DAY, 60 * 24 * 30), { titleId: '91', date: at(T0) }, null]) assert.equal(read(x).length, 0);
  for (const body of [null, {}, [], { activityItems: 'x' }]) assert.deepEqual(playedSessions(body), []);
});

async function world(body, pages) {
  const h = await setup({ runtime: 'server' });
  try {
    const x = new FakeXbl();
    x.title('91', { name: 'Old favorite', minutes: 1200, lastPlayed: T0 - 5 * DAY });
    const asked = [];
    const real = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      if (!String(url).includes('/activity/history')) return real(url, opts);
      asked.push(new URL(String(url)).searchParams.get('continuationToken'));
      const r = pages(asked.at(-1), asked.length);
      return typeof r === 'number' ? Response.json({}, { status: r }) : Response.json({ content: r, code: 200 });
    };
    try {
      const { id } = await h.link(x);
      await h.sync(id);
      const again = async (ms = 2 * HOUR) => { clock.advance(ms); await h.sync(id); };
      const plays = () => h.db.prepare("SELECT started_at s, ended_at e, minutes m, confidence c FROM sessions WHERE kind = 'play' ORDER BY started_at").all();
      await body({ h, x, id, asked, again, plays, entry: () => h.entry(id, '91'), state: () => h.svc.account(id).state.activity });
    } finally { globalThis.fetch = real; }
  } finally { await h.close(); }
}

test('sessions from every page replace history at their own times; the total is Xbox\'s; the list is read once', () => {
  const p1 = [item('91', T0 - 5 * DAY, 90), item('555', T0 - 6 * DAY, 60), { activityItemType: 'Achievement', titleId: '91', date: at(T0 - 5 * DAY) }];
  const p2 = [item('91', T0 - 5 * DAY, 90), item('91', T0 - 40 * DAY, 60)];
  return world(async ({ again, asked, plays, entry, state }) => {
    await again();
    assert.deepEqual(plays().map((s) => [s.s, s.e - s.s, s.m, s.c]), [[T0 - 40 * DAY, HOUR, 60, 'exact'], [T0 - 5 * DAY, 90 * MIN, 90, 'exact']]);
    assert.deepEqual([entry().playtime_min, entry().baseline_min], [1200, 1050]);
    assert.deepEqual([state().done, state().pages, state().sessions], ['end', 2, 4]);
    const n = asked.length;
    await again();
    assert.equal(asked.length, n);
    assert.equal(plays().length, 2);
  }, (token) => (token ? { activityItems: p2 } : { activityItems: p1, continuationToken: 'next' }));
});

test('an empty list, one with no times, or a refusal is asked for once; a failure again the next day', async () => {
  await world(async ({ again, asked, state, entry }) => {
    await again(); await again();
    assert.equal(asked.length, 1);
    assert.equal(state().done, 'none');
    assert.equal(entry().baseline_min, 1200);
  }, () => ({ activityItems: [] }));
  await world(async ({ again, asked, state }) => {
    await again(); await again();
    assert.equal(asked.length, 3, 'a few pages, no more');
    assert.deepEqual([state().done, state().keys], ['none', ['titleId', 'date', 'description']]);
  }, (token, n) => ({ activityItems: [{ titleId: '91', date: at(T0), description: 'secret' }], continuationToken: `t${n}` }));
  await world(async ({ again, asked, state, h, id }) => {
    await again(); await again();
    assert.equal(asked.length, 1);
    assert.equal(state().done, 'refused');
    assert.equal(h.svc.account(id).last_status, 'ok');
  }, () => 404);
  await world(async ({ again, asked, plays }) => {
    await again(); await again();
    assert.equal(asked.length, 1);
    await again(DAY);
    assert.equal(asked.length, 2);
    assert.equal(plays().length, 1);
  }, (token, n) => (n === 1 ? 500 : { activityItems: [item('91', T0 - 5 * DAY, 90)] }));
});
