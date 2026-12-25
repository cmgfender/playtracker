// Home's brief (GET /summary/brief): the last 7 days against the usual week, in words.
//
// Sessions are logged through the API at local wall-clock times, so the file passes in any timezone.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';
import { compareWord, hoursText } from '../src/services/brief.js';

// Wednesday 2026-03-18 15:00 local
const NOW = local(2026, 3, 18, 15);

describe('the brief', () => {
  let h; let g;
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    g = { a: await addGame(h, 'Astra'), b: await addGame(h, 'Borealis'), c: await addGame(h, 'Cinder') };
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('words: hours from two on, compare bands', () => {
    assert.equal(hoursText(45), '45m');
    assert.equal(hoursText(119), '1h 59m');
    assert.equal(hoursText(1257), '21 hours');
    assert.equal(compareWord(100, null), null);
    assert.deepEqual([50, 80, 100, 130, 200].map((m) => compareWord(m, 100)), ['far_below', 'below', 'usual', 'above', 'far_above']);
  });

  test('nothing tracked: no text', async () => {
    const b = await h.get('/summary/brief');
    assert.equal(b.text, null);
  });

  test('a short record: the last 7 days in words with no "usual" yet; most of it one game', async () => {
    await logSession(h, g.a, local(2026, 3, 16, 20), 150);
    await logSession(h, g.b, local(2026, 3, 17, 20), 30);
    const b = await h.get('/summary/brief');
    assert.equal(b.minutes, 180);
    assert.equal(b.usual_week_minutes, null);
    assert.equal(b.days.length, 7);
    assert.equal(b.days.at(-1).day, '2026-03-18');
    assert.equal(b.text, '3 hours in the last 7 days. Astra took most of it.');
    assert.deepEqual(b.parts[3], { g: g.a, t: 'Astra' });
  });

  test('with weeks of play before: set against the usual week; play today is counted', async () => {
    // four weeks before the last 7 days, 10 hours a week of Cinder
    for (let w = 0; w < 4; w++) await logSession(h, g.c, local(2026, 2, 16 + w * 7, 20), 600);
    await logSession(h, g.b, local(2026, 3, 18, 10), 150);
    const b = await h.get('/summary/brief');
    assert.equal(b.minutes, 330);
    assert.ok(b.usual_week_minutes > 0);
    assert.equal(b.today.minutes, 150);
    assert.equal(b.today.title, 'Borealis');
    assert.match(b.text, /^6 hours in the last 7 days, well under your usual 10 hours\. Borealis took most of it\.$/);
  });

  test('a quiet week: says when you last played', async () => {
    clock.set(local(2026, 4, 1, 15));
    try {
      const b = await h.get('/summary/brief');
      assert.equal(b.minutes, 0);
      assert.equal(b.text, 'Nothing played in the last 7 days. The last time was Borealis, 14 days ago.');
    } finally { clock.set(NOW); }
  });

  test('years later: months and years, not 1905 days', async () => {
    try {
      for (const [y, said] of [[2026, '3 months ago'], [2027, '15 months ago'], [2031, 'about 5 years ago']]) {
        clock.set(local(y, 6, 20, 15));
        assert.equal((await h.get('/summary/brief')).text, `Nothing played in the last 7 days. The last time was Borealis, ${said}.`);
      }
      // the first day of each: one month, one year
      for (const [days, said] of [[59, '59 days ago'], [60, '1 month ago'], [61, '2 months ago'], [729, '23 months ago'], [730, 'about 1 year ago'], [731, 'about 2 years ago']]) {
        clock.set(local(2026, 3, 18 + days, 15));
        assert.equal((await h.get('/summary/brief')).text, `Nothing played in the last 7 days. The last time was Borealis, ${said}.`);
      }
    } finally { clock.set(NOW); }
  });

  test('two games on the last day: the one played last, as Sessions and /widget say', async () => {
    clock.set(local(2026, 4, 1, 15));
    try {
      await logSession(h, g.c, local(2026, 3, 20, 21), 30);
      await logSession(h, g.a, local(2026, 3, 20, 9), 30);
      assert.equal((await h.get('/summary/brief')).last_played.title, 'Cinder');
      assert.equal((await h.get('/widget')).last_played, 'Cinder');
      await logSession(h, g.b, local(2026, 3, 20, 23), 20);
      assert.equal((await h.get('/summary/brief')).last_played.title, 'Borealis');
      assert.equal((await h.get('/widget')).last_played, 'Borealis');
      clock.set(local(2026, 6, 1, 15));
      await logSession(h, g.c, local(2026, 5, 20, 8), 20);
      await logSession(h, g.a, local(2026, 5, 20, 10), 20);
      await logSession(h, g.b, local(2026, 5, 20, 7), 90);
      assert.equal((await h.get('/widget')).last_played, 'Astra');
      assert.equal((await h.get('/summary/brief')).last_played.title, 'Astra');
    } finally { clock.set(NOW); }
  });
});
