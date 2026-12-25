// Play known only to lie between two syncs has no hour. Vestigo's own export, imported again, must not make one up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { flushRollups } from '../src/services/rollup.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const at = (d, h = 0) => new Date(2025, 4, d, h).getTime();

async function start(t) {
  const app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
  return { db: app.app.db, get: async (p) => (await fetch(base + p)).json(), text: async (p) => (await fetch(base + p)).text(),
    load: async (body) => (await fetch(`${base}/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).json() };
}

const facts = async (s) => {
  const st = await s.get('/stats?range=all'); const p = await s.get('/stats/punchcard?range=all');
  return { minutes: st.tracked_minutes, sessions: st.sessions, days: st.days_played, streak: st.streaks.longest, timed: p.total_minutes, heat: (await s.get('/stats/heatmap?year=2025')).days };
};
const plays = (db) => db.prepare("SELECT minutes, window_start, window_end, started_at, ended_at FROM sessions WHERE kind = 'play' ORDER BY sort_time, minutes").all().map((x) => ({ ...x }));

test('sessions without an hour come back without one, on the same days, and none is lost', async (t) => {
  const s = await start(t); const { db } = s;
  const acc = Number(db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('steam', 'me', 0, 1)").run().lastInsertRowid);
  const game = Number(db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Alpha', 'alpha', 1, 1)").run().lastInsertRowid);
  const entry = Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, ?, 'steam', '1', 'Alpha', 580, ?)").run(acc, game, at(1)).lastInsertRowid);
  const add = db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, basis, confidence, created_at) VALUES (?, 'sync', 'play', ?, ?, ?, ?, ?, ?, ?, ?)");
  add.run(entry, 120, at(3, 10), at(6, 22), null, null, null, 'window', at(6, 22)); // some time in four days
  add.run(entry, 70, at(9), at(10), null, null, null, 'window', at(10)); // two of 70 minutes between
  add.run(entry, 70, at(9), at(10), null, null, null, 'window', at(10)); // the same two syncs
  add.run(entry, 260, at(12), at(16), null, null, 'gap', 'window', at(16)); // spread over days without a sync
  add.run(entry, 60, at(20, 18), at(20, 23), at(20, 20), at(20, 21), null, 'pinned', at(20, 23)); // a real evening
  flushRollups(db);
  const want = await facts(s);
  assert.equal(want.timed, 60, 'only the evening has a time of day');

  const file = await s.text('/export?format=json');
  const to = await start(t);
  await to.load(file);
  assert.deepEqual(await facts(to), want);
  assert.deepEqual(plays(to.db).filter((x) => !x.started_at), plays(db).filter((x) => !x.started_at));
  assert.deepEqual((await to.get('/which-days')).items, [], 'the days spread there are not asked about here');
  // once more, and from there on to a third: nothing is added, nothing changes
  await to.load(file);
  assert.deepEqual(await facts(to), want);
  const third = await start(t);
  await third.load(await to.text('/export?format=json'));
  assert.deepEqual(await facts(third), want);
});
