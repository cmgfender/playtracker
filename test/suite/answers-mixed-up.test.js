import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../src/server.js';

let app; let base;
const quiet = { info() {}, warn() {}, error() {}, debug() {}, scoped() { return quiet; }, attachDb() {}, detachDb() {} };
const get = async (p) => (await fetch(`${base}${p}`)).json();
const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());

before(async () => {
  app = createApp({ dbFile: ':memory:', log: quiet, scheduler: false });
  await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
  await post('/import', { games: ['Alpha', 'Beta', 'Gamma'].map((title) => ({ title, platform: 'pc', playtime_minutes: 60, sessions: [{ date: '2025-03-04', minutes: 60 }] })) });
});
after(() => app.close());

test('the word "null" or "undefined" for a platform does not empty the answer for every platform', async () => {
  for (const path of ['/stats/records?range=all', '/stats?range=all', '/stats/heatmap?year=2025', '/stats/timeline?range=all', '/stats/style?range=all', '/stats/tags?range=all', '/stats/findings?range=all', '/stats/achievements?range=all', '/history/review?limit=5']) {
    for (const word of ['null', 'undefined']) {
      app.app.db.prepare("UPDATE games SET notes = COALESCE(notes, '') || 'x' WHERE id = 1").run(); // (every answer kept so far is dropped)
      const asked = await get(`${path}&platform=${word}`);
      const all = await get(path);
      delete asked.generated_at; delete all.generated_at;
      assert.deepEqual(asked, all, `${path} platform=${word}`);
    }
  }
  assert.equal((await get('/stats/records?range=all')).sessions, 3);
  assert.equal((await get('/stats/records?range=all&platform=steam')).sessions, 0, 'a platform with no play is still its own answer');
});

test('of sessions at the same time, the newest entered is the last played everywhere', async () => {
  const [first] = (await get('/summary')).recent_sessions;
  assert.equal(first.title, 'Gamma');
  assert.equal((await get('/widget')).last_played, 'Gamma');
});

test('platforms with equal totals are listed in one order', async () => {
  await post('/import', { games: [{ title: 'Delta', platform: 'switch', playtime_minutes: 0 }, { title: 'Epsilon', platform: 'ps5', playtime_minutes: 0 }] });
  const none = (await get('/stats/lifetime')).platforms.filter((p) => !p.minutes).map((p) => p.platform);
  assert.ok(none.length >= 2);
  assert.deepEqual(none, [...none].sort());
});
