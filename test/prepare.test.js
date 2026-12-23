// Speed without changed answers: slow reads prepared again once a change settles (services/prepare.js),
// the planner's table statistics (db.js plannerStats), and the library rows read once per data version.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';
import { openDb, plannerStats } from '../src/db.js';
import { memo, libraryMemo, dayKey, dataVersion } from '../src/services/stats.js';
import { libraryGames } from '../src/services/franchises/library.js';
import { historyContext } from '../src/services/histcontext.js';

const MIN = 60_000;
const DAY = 86_400_000;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

async function fixture() {
  const { app, server, close } = createApp({ dbFile: ':memory:', password: '', scheduler: false, log: quiet });
  const { db } = app;
  const acc = Number(db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('steam', 'Me', 0, 0)").run().lastInsertRowid);
  const game = (title) => Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)').run(title, title.toLowerCase()).lastInsertRowid);
  const entry = (g, ext) => Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, ?, 'steam', ?, 'x', 0, 0)").run(acc, g, ext).lastInsertRowid);
  const play = (e, end, m) => {
    db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, created_at) VALUES (?, 'manual', 'play', ?, ?, ?, ?)").run(e, m, end - m * MIN, end, end);
    db.prepare('UPDATE entries SET playtime_min = playtime_min + ? WHERE id = ?').run(m, e);
  };
  const hades = entry(game('Hades'), '1');
  for (let d = 20; d >= 1; d--) play(hades, Date.now() - d * DAY, 90);
  app.rebuildRollups();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (p) => { const res = await fetch(base + p); return { status: res.status, body: await res.json() }; };
  return { app, db, close, get, play, hades, game, entry };
}

describe('slow reads are prepared again after a change', () => {
  test('a read asked for is answered from the cache after a write, once prepared', async () => {
    const f = await fixture();
    try {
      f.app.prepare.minMs = 0; // every read counts as slow in a small library
      const first = await f.get('/api/v1/stats/milestones?limit=1');
      assert.equal(first.status, 200);
      assert.ok(f.app.prepare.reads.has('/api/v1/stats/milestones?limit=1'), 'kept');
      const before = dataVersion(f.db);
      f.play(f.hades, Date.now() - 2 * 3600_000, 30); // a sync's new session
      f.app.rebuildRollups();
      assert.notEqual(dataVersion(f.db), before, 'the write dropped every cached answer');
      const today = dayKey(Date.now());
      assert.equal(await f.app.prepare.run(), true);
      let computed = false;
      const kept = memo(f.db, `milestones2:${today}`, () => { computed = true; return null; });
      assert.equal(computed, false, 'prepared: the next visit finds it ready');
      assert.ok(kept.reached.length > 0);
      // the prepared answer is the one a client gets
      const again = await f.get('/api/v1/stats/milestones?limit=1');
      assert.deepEqual(again.body.coming, (await f.get('/api/v1/stats/milestones?limit=1')).body.coming);
      assert.equal(f.app.prepare.stats.answers, 1);
    } finally { f.close(); }
  });

  test('only plain reads are kept: no exports, backups, sign-ins, accounts or outside lookups', async () => {
    const f = await fixture();
    try {
      const p = f.app.prepare;
      p.minMs = 40;
      for (const u of ['/api/v1/export', '/api/v1/backups', '/api/v1/logs', '/api/v1/system', '/api/v1/igdb/search?q=x', '/api/v1/platforms/psn/sign-in', '/api/v1/accounts', '/api/v1/syncs', '/api/v1/settings', '/metrics', '/app.js']) p.note(u, 5000);
      assert.equal(p.reads.size, 0);
      p.note('/api/v1/showcase', 5000);
      p.note('/api/v1/summary', 1); // fast: not worth it
      assert.deepEqual([...p.reads.keys()], ['/api/v1/showcase']);
    } finally { f.close(); }
  });

  test('a fast read is kept only once it has been slow; the list keeps the newest few', async () => {
    const f = await fixture();
    try {
      const p = f.app.prepare;
      p.minMs = 100; p.keep = 3;
      p.note('/api/v1/a', 10);
      assert.equal(p.reads.size, 0);
      p.note('/api/v1/a', 500);
      p.note('/api/v1/a', 2); // asked again, answered from the cache: stays
      for (const x of ['b', 'c', 'd']) p.note(`/api/v1/${x}`, 500);
      assert.deepEqual([...p.reads.keys()], ['/api/v1/b', '/api/v1/c', '/api/v1/d']);
    } finally { f.close(); }
  });

  test('waits until the data holds still and nobody is waiting; gives way to a request', async () => {
    const f = await fixture();
    try {
      const p = f.app.prepare;
      p.minMs = 0;
      await f.get('/api/v1/stats/milestones?limit=1');
      p.prepared = 'old';
      const now = Date.now() + 10_000;
      assert.equal(await p.tick(now), false, 'a change just seen: not yet');
      p.lastRequest = 0;
      assert.equal(await p.tick(now + 1000), false, 'still settling');
      assert.equal(await p.tick(now + 2500), true, 'settled and idle: prepared');
      assert.equal(await p.tick(now + 6000), false, 'nothing changed since');
      p.prepared = 'old';
      p.begin();
      assert.equal(await p.run(), false, 'a request is being answered: preparing waits');
      p.end();
    } finally { f.close(); }
  });

  test('the quickest reads are prepared first, and a long one gives way between its parts and is finished later', async () => {
    const f = await fixture();
    try {
      const p = f.app.prepare;
      p.minMs = 0;
      await f.get('/api/v1/showcase');
      await f.get('/api/v1/stats?range=30d');
      p.note('/api/v1/showcase', 3000);
      p.note('/api/v1/stats?range=30d', 50);
      p.note('/api/v1/showcase', 1); // asked last, and answered from the cache: still known as a long one
      f.play(f.hades, Date.now() - 2 * 3600_000, 30);
      f.app.rebuildRollups();
      const asked = [];
      const ask = p.ask.bind(p);
      let interrupt = true;
      p.ask = (url, pause) => {
        asked.push(url);
        let parts = 0;
        // someone opens a page once the showcase's third part is done
        return ask(url, async () => {
          if (url.endsWith('/showcase') && ++parts === 3 && interrupt) p.begin();
          await pause();
        });
      };
      assert.equal(await p.run(), false, 'stopped partway');
      assert.deepEqual(asked, ['/api/v1/stats?range=30d', '/api/v1/showcase']);
      assert.ok(p.reads.has('/api/v1/showcase'), 'stopping is no failure: it is still kept');
      assert.equal(p.running, false);
      p.end();
      interrupt = false;
      assert.equal(await p.run(), true, 'finished once nobody is waiting');
    } finally { f.close(); }
  });

  test('others are answered while the showcase is worked out, and its answer is the same', async () => {
    const f = await fixture();
    try {
      const before = (await f.get('/api/v1/showcase')).body;
      f.app.rebuildRollups();
      const { route } = f.app.router.match('GET', '/api/v1/showcase');
      let done = false;
      let turns = 0;
      const answer = Promise.resolve(route.handler({ query: {}, params: {} })).then((v) => { done = true; return v; });
      while (!done) { await new Promise((r) => { setImmediate(r); }); if (!done) turns++; }
      assert.ok(turns >= 10, `the server had ${turns} turns for others`);
      const after = JSON.parse(JSON.stringify(await answer));
      const still = ({ lifetime, today, week_days, milestones, trophy_case, series, eras, legends, chapters }) => ({ lifetime, today, week_days, milestones, trophy_case, series, eras, legends, chapters });
      assert.deepEqual(still(after), still(before));
    } finally { f.close(); }
  });

  test('a long answer holds back while a page is being opened, but not for ever, and a ready one never waits', async () => {
    const f = await fixture();
    try {
      const p = f.app.prepare;
      const timed = async (fn) => { const t = performance.now(); await fn(); return performance.now() - t; };
      p.begin(); p.end(); // a request just came in
      assert.ok(await timed(() => p.holdBack({ quiet: 60_000, most: 30_000 })(100)) < 1500, 'an answer that takes little in all is not held');
      assert.ok(await timed(() => p.holdBack({ quiet: 200, most: 2000 })(500)) >= 150, 'waits until the page has what it asked for');
      p.begin(); p.end();
      assert.ok(await timed(() => p.holdBack({ quiet: 60_000, most: 100 })(500)) < 1500, 'a busy server still answers it');
      p.begin(); p.end();
      assert.ok(await timed(() => p.holdBack({ quiet: 60_000, most: 30_000 })(1)) < 1500, 'a part that was ready');
      // preparing stops for a request that came and went between two parts
      p.note('/api/v1/showcase', 3000);
      const ask = p.ask.bind(p);
      let n = 0;
      p.ask = (url, pause) => ask(url, async () => { if (++n === 2) { p.begin(); p.end(); } await pause(); });
      assert.equal(await p.run(), false);
      assert.equal(n, 2);
    } finally { f.close(); }
  });

  test('a read that now fails is dropped, and stops nothing else', async () => {
    const f = await fixture();
    try {
      const p = f.app.prepare;
      p.minMs = 0;
      await f.get(`/api/v1/games/${f.db.prepare('SELECT game_id FROM entries').get().game_id}`);
      await f.get('/api/v1/stats?range=30d');
      p.note('/api/v1/games/999999', 500); // a game since deleted (404)
      assert.equal(p.reads.size, 3);
      assert.equal(await p.run(), true);
      assert.equal(p.reads.has('/api/v1/games/999999'), false);
      assert.equal(p.reads.size, 2);
    } finally { f.close(); }
  });

  test('a game page not asked for lately still finds every game\'s place ready after a change', async () => {
    const f = await fixture();
    try {
      const p = f.app.prepare;
      assert.equal(p.reads.size, 0, 'no page asked for yet');
      f.play(f.hades, Date.now() - 2 * 3600_000, 30);
      f.app.rebuildRollups();
      assert.equal(await p.run(), true);
      let computed = false;
      libraryMemo(f.db, `gamestory:places:${dayKey(Date.now())}`, () => { computed = true; return null; });
      assert.equal(computed, false, 'warmed: the places every game page shares are ready');
      // and a game page answers the same as it would have
      const id = f.db.prepare('SELECT game_id FROM entries').get().game_id;
      const g = await f.get(`/api/v1/games/${id}`);
      assert.equal(g.status, 200);
      assert.equal(g.body.story.standing.rank, 1);
    } finally { f.close(); }
  });

  test('with work to warm, the first quiet moment after starting prepares it', async () => {
    const { app, close } = createApp({ dbFile: ':memory:', password: '', scheduler: true, log: quiet });
    try { assert.equal(app.prepare.prepared, null, 'not yet prepared for the data it started with'); } finally { close(); }
  });

  test('the server prepares on its own when the scheduler runs, and stops with it', async () => {
    const { app, close } = createApp({ dbFile: ':memory:', password: '', scheduler: true, log: quiet });
    try { assert.ok(app.prepare.timer, 'running'); } finally { close(); }
    assert.equal(app.prepare.timer, null);
  });
});

describe('planner statistics', () => {
  test('a library gets table statistics when opened, and a read-only copy opens without them', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-stat-'));
    const file = path.join(dir, 'v.db');
    try {
      const db = openDb(file);
      assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_stat1'").get(), 'ANALYZE ran');
      db.close();
      const ro = new DatabaseSync(file, { readOnly: true });
      assert.doesNotThrow(() => plannerStats(ro));
      ro.close();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test("a game's first tracked session is found through its entries, with or without statistics", async () => {
    const f = await fixture();
    try {
      f.db.exec('DROP TABLE IF EXISTS sqlite_stat1');
      const plan = f.db.prepare(`EXPLAIN QUERY PLAN SELECT MIN(COALESCE(s.started_at, s.window_start, s.window_end)) first, COUNT(*) n FROM sessions s
        WHERE s.entry_id IN (SELECT id FROM entries WHERE game_id = ?) AND s.kind = 'play'`).all(1).map((r) => r.detail).join(' | ');
      assert.match(plan, /sessions_entry/, plan);
      f.db.prepare("UPDATE entries SET baseline_min = 600, hist = '{}' WHERE id = ?").run(f.hades);
      const ctx = historyContext(f.db, f.hades);
      assert.ok(ctx.marks.some((m) => m.key === 'first_tracked'), 'the first tracked session is still a mark');
    } finally { f.close(); }
  });
});

describe('library rows read once per data version', () => {
  test('every caller gets its own objects, and a write is seen at once', async () => {
    const f = await fixture();
    try {
      const a = libraryGames(f.db, Date.now());
      a[0].title = 'Changed'; a[0].ids.push('x'); a[0].franchises.push('y');
      const b = libraryGames(f.db, Date.now());
      assert.equal(b[0].title, 'Hades');
      assert.deepEqual(b[0].ids, ['steam:1']);
      assert.deepEqual(b[0].franchises, []);
      const g2 = f.game('Celeste');
      f.entry(g2, '2');
      assert.equal(libraryGames(f.db, Date.now()).length, 2, 'a new game is seen');
    } finally { f.close(); }
  });
});
