// The totals kept of the months before (gameTotals, the first sittings, the stories of past play) and the plays
// SQLite writes out itself must say exactly what the plain way of working them out says.
process.env.TZ = 'America/New_York';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openDb } from '../src/db.js';
import { grouped, JsonText } from '../src/util.js';
import { captureCatalog, captureCatalogText } from '../src/services/capture-match.js';
import { gameTotals } from '../src/services/play-months.js';
import { computeStats, dayKey } from '../src/services/stats.js';
import { secretTrophies } from '../src/services/secret-trophies.js';
import { roundChartMinutes } from '../src/services/chart-minutes.js';

const MIN = 60_000, DAY = 86_400_000;
function seeded(seed) {
  let s = seed >>> 0;
  const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  return { next, int: (n) => Math.floor(next() * n), pick: (l) => l[Math.floor(next() * l.length)] };
}
/** 12 games on three platforms, with days of play over two years up to today, some of it estimated. */
function library(t, seed = 1) {
  const db = openDb(':memory:'); t.after(() => db.close());
  const r = seeded(seed);
  for (let i = 1; i <= 12; i++) {
    db.prepare('INSERT INTO games(id,title,norm_title,created_at,updated_at) VALUES(?,?,?,1,1)').run(i, `Game ${i}`, `game ${i}`);
    for (const [n, platform] of ['steam', 'psn', 'xbox'].entries()) {
      db.prepare('INSERT INTO entries(id,game_id,title,platform,ext_id,first_seen_at,excluded) VALUES(?,?,?,?,?,1,?)').run(i * 10 + n, i, `Game ${i}`, platform, String(i), i === 12 ? 1 : 0);
    }
  }
  const add = (ago, minutes = 5 + r.int(90), estimated = r.next() < 0.3 ? 1 : 0) => {
    const entry = (1 + r.int(12)) * 10 + r.int(3); const b = Date.now() - ago * DAY; const a = b - minutes * MIN;
    const id = Number(db.prepare(`INSERT INTO sessions(entry_id,kind,source,minutes,window_start,window_end,started_at,ended_at,confidence,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(entry, estimated ? 'estimate' : 'play', 'manual', minutes, a, b, a, b, 'exact', b).lastInsertRowid);
    const e = db.prepare('SELECT game_id, platform, excluded FROM entries WHERE id=?').get(entry);
    db.prepare('INSERT INTO play_days(session_id,entry_id,game_id,platform,excluded,day,minutes,ends,estimated) VALUES(?,?,?,?,?,?,?,1,?)')
      .run(id, entry, e.game_id, e.platform, e.excluded, dayKey(a), minutes, estimated);
    return id;
  };
  for (let i = 0; i < 400; i++) add(1 + r.int(730));
  return { db, add, r };
}

test('numbers are written as toLocaleString writes them', () => {
  for (const x of [0, 7, 999, 1000, 12500, 1234567, -5, -1200, 0.5, 1234.5678, 999.9999, NaN]) assert.equal(grouped(x), x.toLocaleString('en-US'));
});

test('what each game adds up to is what the days of play say, after play old and new', (t) => {
  const { db, add, r } = library(t);
  const plain = () => db.prepare(`SELECT game_id, platform, SUM(minutes*(1-estimated)) m, SUM(minutes*estimated) e, SUM(ends*(1-estimated)) n, SUM(ends*estimated) x,
    MIN(CASE WHEN estimated=0 THEN day END) f, MAX(CASE WHEN estimated=0 THEN day END) l, MIN(CASE WHEN estimated=1 THEN day END) ef, MAX(CASE WHEN estimated=1 THEN day END) el
    FROM play_days WHERE excluded=0 GROUP BY game_id, platform ORDER BY 1, 2`).all().map((x) => ({ ...x }));
  const kept = () => [...gameTotals(db)].flatMap(([game_id, list]) => list.map((a) => ({ ...a, game_id })))
    .map(({ game_id, platform, m, e, n, x, f, l, ef, el }) => ({ game_id, platform, m, e, n, x, f, l, ef, el }))
    .sort((a, b) => a.game_id - b.game_id || (a.platform < b.platform ? -1 : 1));
  assert.deepEqual(kept(), plain());
  for (let i = 0; i < 12; i++) {
    const id = add(i % 2 ? 2 : 500);
    assert.deepEqual(kept(), plain());
    if (r.next() < 0.5) { db.prepare('DELETE FROM play_days WHERE session_id=?').run(id); assert.deepEqual(kept(), plain()); }
  }
});

test('all-time stats: every game’s minutes and sittings, by platform and with or without estimates', (t) => {
  const { db, add } = library(t, 2);
  for (let i = 0; i < 3; i++) {
    for (const platform of [undefined, 'psn']) for (const estimates of ['include', 'exclude', 'only']) {
      const want = db.prepare(`SELECT game_id, SUM(minutes) minutes, SUM(ends) sessions FROM play_days WHERE excluded=0
        ${platform ? "AND platform='psn'" : ''} ${{ include: '', exclude: 'AND estimated=0', only: 'AND estimated=1' }[estimates]} GROUP BY game_id ORDER BY minutes DESC, game_id`).all();
      const got = computeStats(db, { range: 'all', platform, estimates });
      assert.deepEqual(got.top_games.map((g) => [g.game_id ?? g.id, g.minutes]), want.slice(0, got.top_games.length).map((g) => [g.game_id, g.minutes]), `${platform} ${estimates}`);
      assert.equal(got.total_minutes, want.reduce((n, g) => n + g.minutes, 0));
    }
    add(i ? 1 : 600);
  }
});

test('a past sitting that comes, goes or turns out not to be exact changes the stories told of it, its days untouched', (t) => {
  const { db } = library(t, 3);
  const has = () => secretTrophies(db, Date.now()).found.some((x) => x.id === 'answer' && x.day === '2015-03-04');
  assert.equal(has(), false);
  const a = new Date('2015-03-04T13:10:00').getTime(), b = a + 42 * MIN;
  const id = Number(db.prepare(`INSERT INTO sessions(entry_id,kind,source,minutes,window_start,window_end,started_at,ended_at,confidence,created_at)
    VALUES(10,'play','manual',42,?,?,?,?,'exact',?)`).run(a, b, a, b, b).lastInsertRowid);
  assert.equal(has(), true);
  db.prepare("UPDATE sessions SET confidence='window' WHERE id=?").run(id);
  assert.equal(has(), false);
  db.prepare("UPDATE sessions SET confidence='exact' WHERE id=?").run(id);
  assert.equal(has(), true);
  db.prepare('DELETE FROM sessions WHERE id=?').run(id);
  assert.equal(has(), false);
});

test('the plays SQLite writes out for Captures read as the objects do', (t) => {
  const { db } = library(t, 4);
  const same = (options) => assert.equal(JSON.stringify(JSON.parse(JSON.stringify(captureCatalogText(db, options)))), JSON.stringify(captureCatalog(db, options)));
  for (const options of [{}, { manualLabels: true }, { identitiesOnly: true }]) same(options);
  assert.ok(captureCatalogText(db) instanceof JsonText);
  // a time with a part of a millisecond is written by JavaScript, digit for digit
  db.prepare('UPDATE sessions SET started_at=started_at+? WHERE id=(SELECT MIN(id) FROM sessions WHERE kind=?)').run(1 / 3, 'play');
  same({});
  assert.equal(captureCatalogText(db) instanceof JsonText, false);
  db.prepare('UPDATE sessions SET started_at=CAST(started_at AS INTEGER)').run();
  // more plays than are sent: the same ones, and told so
  db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<50001)
    INSERT INTO sessions(entry_id,kind,source,minutes,window_start,window_end,started_at,ended_at,confidence,created_at)
    SELECT 10,'play','manual',5,i*600000,i*600000+300000,i*600000,i*600000+300000,'exact',i FROM n`);
  same({});
  assert.equal(JSON.parse(captureCatalogText(db).text).partial, true);
});

test('chart minutes round as they always have', () => {
  const r = seeded(9); const hash = createHash('sha256');
  for (let k = 0; k < 60; k++) {
    const rows = [];
    for (const estimated of [0, 1]) for (const basis of estimated ? [2, 3] : [0, 1]) for (const platform of ['steam', 'xbox', 'psn']) for (let d = 0; d < 40; d++) {
      if (r.next() < 0.5) rows.push({ day: dayKey(Date.UTC(2019, 0, 1, 17) + d * (1 + (k % 4)) * DAY), platform, estimated, basis, m: r.int(2) ? r.int(300) / 4 : r.int(99) / 3 });
    }
    roundChartMinutes(rows);
    hash.update(JSON.stringify(rows.map((x) => x.m)));
  }
  assert.equal(hash.digest('hex').slice(0, 16), '0d63cfbf8fde6ea8');
});
