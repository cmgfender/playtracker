// Time every read endpoint on a big, realistic library:  node scripts/bench-api.js [games] [sessions] [--json out.json]
// Seeds a database file (reused when BENCH_DB already holds one), then asks each endpoint for
// the first time since it opened (first), after play is recorded (cold: as after a sync that found some),
// after another kind of write (saved: a status, a note, a cover) and once more (warm).
import fs from 'node:fs';
import http from 'node:http';
import { createApp } from '../src/server.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { Settings } from '../src/services/settings.js';
import { storeAchievements, ACH_VERSION } from '../src/services/achievements.js';
import { tx } from '../src/db.js';

const args = process.argv.slice(2);
const jsonAt = args.indexOf('--json');
const jsonOut = jsonAt >= 0 ? args.splice(jsonAt, 2)[1] : null;
const GAMES = Number(args[0] || 2500);
const SESSIONS = Number(args[1] || 60000);
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const DAY = 86_400_000;
const dbFile = process.env.BENCH_DB || `/tmp/vestigo-bench-${GAMES}-${SESSIONS}.db`;
const fresh = !fs.existsSync(dbFile);

let s = 7;
const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
const words = ['Star', 'Dark', 'Legend', 'Space', 'Hollow', 'Final', 'Super', 'Iron', 'Shadow', 'Neon', 'Lost', 'Crystal', 'Dragon', 'Cyber', 'Silent', 'Wild'];
const nouns = ['Knight', 'Quest', 'Saga', 'Odyssey', 'Tactics', 'Racer', 'Souls', 'Frontier', 'Chronicles', 'Arena', 'Empire', 'Drift', 'Protocol', 'Hunter'];
const title = (i) => `${words[i % words.length]} ${nouns[(i * 7) % nouns.length]} ${['', 'II', '3', 'Origins', 'Remastered'][i % 5]} ${i}`.replace(/\s+/g, ' ').trim();

// --direct: no sockets, the way the iPhone's engine is asked (src/embedded.js); with node --jitless it
// comes near an iPhone's JavaScriptCore, which runs without a JIT inside an app
const direct = args.includes('--direct');
if (direct) args.splice(args.indexOf('--direct'), 1);
const { server, app, close, handler } = createApp({ dbFile, password: '', log: quiet, scheduler: false });
const { db } = app;
const now = Date.now();
const t0 = performance.now();
if (fresh) {
  const settings = new Settings(db);
  // Steam, Xbox and PSN libraries that overlap (the same title on two platforms is one game)
  const plan = [['steam', 0, 0.6], ['xbox', 0.35, 0.35], ['psn', 0.65, 0.35]];
  for (const [platform, from, share] of plan) {
    const id = Number(db.prepare('INSERT INTO accounts(platform, name, enabled, created_at) VALUES (?, ?, 0, 0)').run(platform, platform).lastInsertRowid);
    const start = Math.floor(from * GAMES);
    const items = Array.from({ length: Math.floor(share * GAMES) }, (_, k) => {
      const g = start + k;
      return { extId: `${platform}-${g}`, title: title(g), playtimeMin: rand() < 0.3 ? 0 : Math.floor(rand() ** 3 * 9000), lastPlayedAt: now - Math.floor(rand() * 8 * 365) * DAY };
    });
    tx(db, () => applyItems(db, parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id)), items, { settings: settings.all(), now: now - 8 * 365 * DAY, syncId: null, initial: true }));
    db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(now - DAY, id);
  }
  tx(db, () => {
    const entries = db.prepare('SELECT id FROM entries WHERE playtime_min > 0').all().map((e) => e.id);
    const ins = db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, created_at) VALUES (?, 'sync', 'play', ?, ?, ?, ?, ?, ?)");
    const bump = db.prepare('UPDATE entries SET playtime_min = playtime_min + ? WHERE id = ?');
    for (let i = 0; i < SESSIONS; i++) {
      const end = now - Math.floor(rand() ** 1.5 * 6 * 365 * DAY);
      const m = 15 + Math.floor(rand() * 180);
      const precise = i % 3 !== 0;
      const e = entries[Math.floor(rand() ** 3 * entries.length)];
      ins.run(e, m, end - DAY, end, precise ? end - m * 60000 : null, precise ? end : null, end);
      bump.run(m, e);
    }
  });
  tx(db, () => {
    for (const e of db.prepare('SELECT id, platform FROM entries WHERE playtime_min > 0').all()) {
      const n = 15 + Math.floor(rand() * 45);
      const items = Array.from({ length: n }, (_, i) => {
        const unlocked = rand() < 0.5;
        return { id: `${e.platform}-${e.id}-${i}`, name: `Achievement ${i}`, description: `Do thing ${i}`, unlocked, unlocked_at: unlocked ? now - Math.floor(rand() * 6 * 365 * DAY) : null,
          rarity: Math.round(rand() * 900) / 10, points: e.platform === 'xbox' ? 10 : null, grade: e.platform === 'psn' ? 'bronze' : null,
          icon_url: `https://example.com/a/${e.id}/${i}.png` };
      });
      storeAchievements(db, e.id, items, { now });
      db.prepare('UPDATE entries SET ach_v = ?, ach_at = ? WHERE id = ?').run(ACH_VERSION, now, e.id);
    }
  });
  app.rebuildRollups?.();
}
const counts = db.prepare('SELECT (SELECT COUNT(*) FROM games) g, (SELECT COUNT(*) FROM entries) e, (SELECT COUNT(*) FROM sessions) s, (SELECT COUNT(*) FROM achievements) a').get();
console.log(`${fresh ? 'seeded' : 'reused'} ${dbFile}: ${counts.g} games, ${counts.e} entries, ${counts.s} sessions, ${counts.a} achievements (${((performance.now() - t0) / 1000).toFixed(1)} s)`);

// Seed outside the memory-limited process so the scan measures serving
// a library after a restart, independently of initial import.
if (args.includes('--seed-only')) {
  close();
  process.exit(0);
}
if (!direct) await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = direct ? '/api/v1' : `http://127.0.0.1:${server.address().port}/api/v1`;
const top = db.prepare('SELECT g.id FROM games g JOIN entries e ON e.game_id = g.id GROUP BY g.id ORDER BY SUM(e.playtime_min) DESC LIMIT 1').get().id;
const entry = db.prepare('SELECT id FROM entries WHERE game_id = ? LIMIT 1').get(top).id;
const sess = db.prepare('SELECT id FROM sessions WHERE entry_id = ? LIMIT 1').get(entry)?.id ?? 1;
const year = new Date().getFullYear();
const paths = ['/summary', '/summary/brief', '/summary/week', '/now-playing', '/still-playing', '/widget', '/showcase', '/games/names',
  '/games?limit=60', '/games?limit=60&sort=playtime', '/games?q=dragon&limit=60', '/changes',
  `/games/${top}`, `/games/${top}/achievements`, `/games/${top}/stats`, `/games/${top}/forecast`, `/entries/${entry}/snapshots`, `/entries/${entry}/history/context`, `/sessions/${sess}`,
  '/sessions?limit=50', '/stats?range=30d', '/stats?range=365d', '/stats?range=all', '/stats/lifetime', '/stats/heatmap', `/stats/year/${year}`, `/stats/year/${year - 1}`, '/stats/years',
  '/stats/achievements', '/stats/punchcard', '/stats/session-lengths', '/stats/platforms', '/stats/timeline', '/stats/library', '/stats/year-over-year', '/stats/style',
  '/stats/tags', '/tags', '/stats/pace', '/stats/facts', '/stats/backlog', '/stats/trophy-case', '/stats/milestones', '/stats/records', '/stats/findings',
  '/franchises', '/legends', '/legends/eras', '/suggest', '/duplicates', '/accounts', '/syncs', '/settings', '/history/assumed', '/history/review', '/history/summary',
  '/same-play', '/playthroughs/platforms', '/which-days', '/system'];

let bump = 0;
async function hit(path) {
  const t = performance.now();
  if (direct) {
    const { status, bytes } = await new Promise((resolve) => {
      let n = 0; const res = { statusCode: 200, headersSent: false, writableEnded: false, setHeader() {}, getHeader() {}, removeHeader() {}, on() { return res; }, once() { return res; }, off() { return res; }, emit() { return true; },
        writeHead(st) { res.statusCode = st; res.headersSent = true; return res; }, write(c) { n += c?.length || 0; return true; }, end(c) { n += c?.length || 0; resolve({ status: res.statusCode, bytes: n }); return res; }, destroy() {} };
      handler({ method: 'GET', url: base + path, headers: {}, socket: { remoteAddress: '127.0.0.1' }, async *[Symbol.asyncIterator]() {} }, res);
    });
    return { ms: performance.now() - t, kb: bytes / 1024, status };
  }
  // (node:http, not fetch: fetch needs WebAssembly, which --jitless turns off)
  const { status, bytes } = await new Promise((resolve, reject) => http.get(base + path, (res) => {
    let n = 0; res.on('data', (c) => { n += c.length; }); res.on('end', () => resolve({ status: res.statusCode, bytes: n }));
  }).on('error', reject));
  return { ms: performance.now() - t, kb: bytes / 1024, status };
}
// --browse: revisit all pages after each play update. Writing a setting before each
// route in the timing benchmark evicts answers that normally coexist.
if (args.includes('--browse')) {
  const rounds = [];
  for (let round = 1; round <= 10; round++) {
    db.exec('UPDATE play_days SET minutes = minutes WHERE rowid = (SELECT rowid FROM play_days ORDER BY day DESC LIMIT 1)');
    for (const p of paths) {
      const result = await hit(p);
      if (result.status !== 200) {
        close();
        throw new Error(`Round ${round}: ${p} returned ${result.status}`);
      }
    }
    const { rss, heapUsed } = process.memoryUsage();
    const row = { round, reads: paths.length, rss, heapUsed };
    console.log(row);
    rounds.push(row);
  }
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ counts, rounds }, null, 1));
  close();
  process.exit(0);
}
const rows = [];
for (const p of paths) {
  const write = () => db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('bench_bump', ?)").run(String(++bump));
  write();
  const first = await hit(p);
  // (the newest day: what a sync brings)
  db.exec('UPDATE play_days SET minutes = minutes WHERE rowid = (SELECT rowid FROM play_days ORDER BY day DESC LIMIT 1)');
  const cold = await hit(p);
  write();
  const saved = await hit(p);
  const warm = await hit(p);
  if (args.includes('--strict') && [first, cold, saved, warm].some((r) => r.status !== 200)) {
    close();
    throw new Error(`${p} returned ${first.status}, ${cold.status}, ${saved.status}, ${warm.status}`);
  }
  rows.push({ path: p, first: Math.round(first.ms), cold: Math.round(cold.ms), saved: Math.round(saved.ms), warm: Math.round(warm.ms), kb: Math.round(cold.kb), status: cold.status });
  console.log(`${p.padEnd(42)} first ${String(Math.round(first.ms)).padStart(5)} ms   cold ${String(Math.round(cold.ms)).padStart(5)} ms   saved ${String(Math.round(saved.ms)).padStart(5)} ms   warm ${String(Math.round(warm.ms)).padStart(4)} ms ${String(Math.round(cold.kb)).padStart(6)} KB  ${cold.status}`);
}
const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
console.log(`--- total first ${sum('first')} ms, cold ${sum('cold')} ms, saved ${sum('saved')} ms over ${rows.length} endpoints`);
if (args.includes('--strict')) console.log('Peak RSS', Math.ceil(process.resourceUsage().maxRSS / 1024), 'MiB');
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ counts: { ...counts }, rows }, null, 1));
close();
