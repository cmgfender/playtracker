// Adversarial ground-truth simulation of the history engine. Like simulation.test.js, a known play
// history is reported by simulated Steam, PlayStation and Xbox accounts, but the platforms misbehave
// the way real ones do: a total that reads 0 for one sync and comes back, a title missing from one
// report, a stale report arriving after a newer one, the same report applied twice, syncs that never
// happen for days, a platform clock a few minutes ahead - while the player plays across midnight, over
// DST changes, for 14 hours at a stretch or launches a game and quits at once. After every sync the
// engine's own invariants must hold, and at the end every true minute is counted exactly once.
// Replay one case: STRESS_SEED=3 STRESS_TZ=Australia/Lord_Howe node --test test/stress-history.test.js
// (STRESS_SEEDS=1,2,3,4,5,6 for more lives, STRESS_OFF=stale,zero,missing,skip,skew to turn misbehaviour off,
// STRESS_REPORT=1 for per-day accuracy, STRESS_DUMP=2026-03-31 for the truth and sessions around a day)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, tx } from '../src/db.js';
import { steamDays, answerWhichDays } from '../src/services/gaps.js';
import { flushRollups } from '../src/services/rollup.js';
import { Settings } from '../src/services/settings.js';
import { applyItems, parseAccount, SyncService } from '../src/services/sync.js';
import { providers } from '../src/providers/index.js';
import { nextRun } from '../src/services/schedule.js';
import { totalsMismatch, rollupMismatch } from './suite/helpers/sessions-stats-harness.js';
import { computeStats, computeStreaks, dayKey, lifetime } from '../src/services/stats.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const OFF = new Set((process.env.STRESS_OFF || '').split(','));
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const rng = (seed) => { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };

/** True play: evenings and late nights (often across midnight), some 14-hour marathons, some launch-and-quit. */
function makeTruth(r, start, days, games) {
  const out = [];
  for (let d = 0; d < days; d++) {
    if (r() < 0.2) continue;
    const midnight = new Date(start); midnight.setDate(midnight.getDate() + d);
    // A pair of 14-hour sessions can run into the next evening. This
    // fixture models one player with one active title at a time.
    const first = midnight.getTime() + (16 + r() * 7.5) * HOUR;
    let t = Math.max(first, (out.at(-1)?.end ?? 0) + 20 * MIN);
    for (let i = 0, n = 1 + (r() < 0.4 ? 1 : 0); i < n; i++) {
      const roll = r();
      const dur = roll < 0.08 ? 0 : roll < 0.16 ? Math.round(600 + r() * 240) : Math.round(10 + r() * 240);
      const game = Math.floor(r() * games);
      out.push({ game, start: Math.round(t), end: Math.round(t) + dur * MIN, minutes: dur });
      t += dur * MIN + (20 + r() * 90) * MIN;
    }
  }
  return out;
}

const PLATFORMS = {
  steam: (truth, t, games) => Array.from({ length: games }, (_, g) => {
    const done = truth.filter((s) => s.game === g && s.end <= t);
    const started = truth.filter((s) => s.game === g && s.start <= t);
    const total = done.reduce((a, s) => a + s.minutes, 0);
    const recent = done.filter((s) => s.end > t - 14 * DAY).reduce((a, s) => a + s.minutes, 0);
    return { extId: `s${g}`, title: `Steam Game ${g}`, playtimeMin: total, recentMin: recent, lastPlayedAt: started.at(-1)?.start ?? null, devices: { windows: total, deck: 0, offline: 0 } };
  }),
  psn: (truth, t, games) => Array.from({ length: games }, (_, g) => {
    const done = truth.filter((s) => s.game === g && s.end <= t - 15 * MIN);
    return { extId: `PPSA0${g}_00`, title: `PS Game ${g}`, playtimeMin: done.reduce((a, s) => a + s.minutes, 0),
      lastPlayedAt: done.at(-1)?.end ?? null, firstPlayedAt: done[0]?.start ?? null, playCount: done.length, groupKey: `psn-concept:${g}` };
  }),
  xbox: (truth, t, games) => Array.from({ length: games }, (_, g) => {
    const seenBy = t - 10 * MIN;
    let total = 0; let last = null;
    for (const s of truth.filter((x) => x.game === g && x.start <= t)) {
      total += s.end <= seenBy ? s.minutes : Math.min(s.minutes, Math.max(0, Math.floor((seenBy - s.start) / (5 * MIN)) * 5));
      last = Math.min(t, s.end);
    }
    return { extId: `${1000 + g}`, title: `Xbox Game ${g}`, playtimeMin: total, lastPlayedAt: last };
  }),
};

function check(db, now, accId, where) {
  assert.deepEqual(totalsMismatch(db), [], `entry totals = sum of sessions ${where}`);
  assert.deepEqual(rollupMismatch(db), { bad: [], orphans: 0, stale: 0, pending: 0 }, `rollups = sessions ${where}`);
  const future = db.prepare("SELECT * FROM sessions WHERE kind = 'play' AND (COALESCE(ended_at, window_end) > ? OR COALESCE(started_at, window_start) > ?)").all(now + MIN, now);
  assert.deepEqual(future, [], `no play after now ${where}`);
  const backwards = db.prepare("SELECT * FROM sessions WHERE (ended_at < started_at) OR (window_end < window_start) OR minutes < 0").all();
  assert.deepEqual(backwards, [], `no session ends before it starts ${where}`);
  const full = db.prepare(`SELECT p.day, SUM(p.minutes) m FROM play_days p JOIN sessions s ON s.id = p.session_id JOIN entries e ON e.id = s.entry_id
    WHERE e.account_id = ? AND s.kind = 'play' GROUP BY p.day HAVING SUM(p.minutes) > 1440.5`).all(accId);
  assert.deepEqual(full, [], `no day holds more than 24 h of tracked play ${where}`);
}

function run({ platform, seed, presence, tz }) {
  const r = rng(seed);
  const start = new Date(2026, 2, 1).getTime(); // March: US/EU DST starts; Lord Howe / NZ end in April
  const days = 45; const games = 3;
  const truth = makeTruth(r, start, days, games);
  for (let i = 1; i < truth.length; i++) {
    assert.ok(truth[i].start >= truth[i - 1].end, 'the simulated player cannot be in two games at once');
  }
  const db = openDb(':memory:');
  const settings = new Settings(db);
  settings.set({ min_session_minutes: 1 });
  const svc = new SyncService({ db, settings, log: quiet });
  const accId = Number(db.prepare('INSERT INTO accounts(platform, name, created_at, enabled) VALUES (?, ?, 0, 0)').run(platform, platform).lastInsertRowid);
  const acct = () => parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(accId));
  const profile = providers[platform].profile;
  const log = [];
  let lastItems = null;

  const apply = (t, items, why) => {
    const a = acct();
    tx(db, () => {
      const s = applyItems(db, a, items, { settings: settings.all(), now: t, initial: !a.last_sync_at });
      const state = { ...a.state };
      if (s.calibration.start || s.calibration.end) {
        const p = state.calibration?.last_played || { start: 0, end: 0 };
        state.calibration = { last_played: { start: p.start + s.calibration.start, end: p.end + s.calibration.end } };
      }
      db.prepare('UPDATE accounts SET last_sync_at = ?, state = ? WHERE id = ?').run(t, JSON.stringify(state), accId);
    });
    log.push(`${new Date(t).toISOString()} ${why} ${JSON.stringify(items.map((i) => [i.extId, i.playtimeMin, i.lastPlayedAt && new Date(i.lastPlayedAt).toISOString().slice(5, 16)]))}`);
    if (process.env.STRESS_DEBUG) log.push(JSON.stringify(db.prepare("SELECT id, entry_id e, minutes m, confidence c, started_at, ended_at, window_start ws, window_end we FROM sessions WHERE kind='play' ORDER BY id DESC LIMIT 3").all().map((x) => ({ ...x, started_at: x.started_at && new Date(x.started_at).toISOString().slice(5, 16), ended_at: x.ended_at && new Date(x.ended_at).toISOString().slice(5, 16), ws: new Date(x.ws).toISOString().slice(5, 16), we: new Date(x.we).toISOString().slice(5, 16) }))));
    check(db, t, accId, `after ${why} at ${new Date(t).toISOString()} (${tz} seed ${seed})\n${log.slice(-14).join('\n')}`);
  };
  const snapshot = () => JSON.stringify(db.prepare('SELECT entry_id, kind, minutes, started_at, ended_at, window_start, window_end FROM sessions ORDER BY id').all());

  const sync = (t) => {
    const roll = r();
    if (roll < 0.06 && !OFF.has('skip')) { log.push(`${new Date(t).toISOString()} skipped`); return; } // a sync that never happened
    let items = PLATFORMS[platform](truth, t, games);
    if (roll < 0.1 && lastItems && !OFF.has('stale')) { apply(t, lastItems, 'stale report'); return; } // an older answer served from a cache
    lastItems = items.map((i) => ({ ...i }));
    items = items.map((i) => {
      const x = r();
      if (x < 0.04 && !OFF.has('zero')) return { ...i, playtimeMin: 0 }; // an empty stat for one sync
      if (x < 0.06 && !OFF.has('missing')) return null; // missing from this report
      if (x < 0.1 && i.lastPlayedAt && !OFF.has('skew')) return { ...i, lastPlayedAt: i.lastPlayedAt + Math.round(r() * 5 * MIN) }; // the platform's clock ahead
      return i;
    }).filter(Boolean);
    apply(t, items, 'sync');
    if (r() < 0.1) {
      // the same sync applied twice (a retry): nothing changes
      const before = snapshot();
      apply(t, items, 'repeat');
      assert.equal(snapshot(), before, `a repeated sync changes nothing (${tz} seed ${seed})`);
    }
  };

  sync.first = () => apply(start, PLATFORMS[platform](truth, start, games), 'first');
  sync.first();
  const events = [];
  const schedule = { schedule_mode: 'hours', schedule_every: platform === 'xbox' ? 1 : 6 };
  let next = nextRun(schedule, start, start);
  while (next < start + (days + 1) * DAY) { events.push({ t: next, kind: 'sync' }); next = nextRun(schedule, next, next); }
  if (presence) for (let t = start + profile.presence.interval_sec * 1000; t < start + (days + 1) * DAY; t += profile.presence.interval_sec * 1000) events.push({ t, kind: 'poll' });
  events.sort((a, b) => a.t - b.t);
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.kind === 'sync') { sync(e.t); continue; }
    if (r() < 0.03) continue; // a poll that failed
    const playing = truth.filter((s) => s.start <= e.t && s.end > e.t).map((s) => ({ extId: PLATFORMS[platform](truth, e.t, games)[s.game].extId }));
    const res = svc.applyPresence(acct(), playing, { intervalSec: profile.presence.interval_sec, now: e.t });
    svc.presenceState.set(accId, { lastPoll: e.t });
    if (res.closed) {
      const t = e.t + profile.presence.sync_after_sec * 1000;
      let j = i + 1;
      while (j < events.length && events[j].t < t) j++;
      events.splice(j, 0, { t, kind: 'sync' });
    }
  }
  // final catch-up: two clean reports
  lastItems = null;
  const end = start + (days + 2) * DAY;
  apply(end, PLATFORMS[platform](truth, end, games), 'final');
  apply(end + HOUR, PLATFORMS[platform](truth, end + HOUR, games), 'final+1h');
  const trueTotal = truth.reduce((a, s) => a + s.minutes, 0);
  const play = db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE kind = 'play'").get().m;
  const other = db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE kind != 'play'").get().m;
  // what the stats pages say agrees with the sessions, and with the truth day by day
  const all = computeStats(db, { range: 'all', now: end + HOUR });
  const trueDays = new Map();
  for (const x of truth) for (let t = x.start; t < x.end; t += MIN) trueDays.set(dayKey(t), (trueDays.get(dayKey(t)) || 0) + 1);
  const recDays = new Map(db.prepare("SELECT day, SUM(minutes) m FROM play_days WHERE estimated = 0 GROUP BY day").all().map((x) => [x.day, x.m]));
  if (process.env.STRESS_DUMP) {
    const lo = new Date(`${process.env.STRESS_DUMP}T00:00:00`).getTime() - DAY; const hi = lo + 3 * DAY;
    const f = (t) => t && new Date(t).toLocaleString('sv-SE').slice(5, 16);
    for (const x of truth.filter((x) => x.end > lo && x.start < hi)) console.log('TRUTH', x.game, f(x.start), '->', f(x.end), x.minutes);
    for (const x of db.prepare("SELECT s.*, e.ext_id FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE COALESCE(ended_at, window_end) > ? AND COALESCE(started_at, window_start) < ? ORDER BY sort_time").all(lo, hi)) console.log('SES', x.ext_id, x.kind, x.minutes, x.confidence, f(x.started_at), '->', f(x.ended_at), 'win', f(x.window_start), '->', f(x.window_end), x.note || '');
    for (const l of log.filter((l) => { const t = Date.parse(l.slice(0, 24)); return t > lo && t < hi; })) console.log(l.slice(0, 300));
  }
  const stats = { all, life: lifetime(db), trueStreak: computeStreaks(trueDays, end + HOUR), trueDays, recDays };
  return { db, truth, trueTotal, play, other, log, stats };
}

const SEEDS = process.env.STRESS_SEED ? [Number(process.env.STRESS_SEED)] : (process.env.STRESS_SEEDS || '1,2').split(',').map(Number);
const ZONES = process.env.STRESS_TZ ? [process.env.STRESS_TZ] : ['America/New_York', 'Australia/Lord_Howe', 'Asia/Kathmandu'];
// Include the cached Steam and midnight PSN regressions in ordinary CI.
// Explicit seed and zone selections stay exact for reproductions.
function historySeeds(tz,platform,presence) {
  if (process.env.STRESS_SEED || process.env.STRESS_SEEDS || process.env.STRESS_TZ || tz !== 'America/New_York') return SEEDS;
  if (platform==='steam') return presence ? [...SEEDS,2155] : [...SEEDS,2103,2115];
  if (platform==='psn') return presence ? [...SEEDS,2119,2141] : [...SEEDS,2138];
  return SEEDS;
}
for (const tz of ZONES) for (const platform of ['steam', 'psn', 'xbox']) for (const presence of [true, false]) for (const seed of historySeeds(tz,platform,presence)) {
  test(`stress: ${platform} · ${presence ? 'presence' : 'no presence'} · ${tz} · seed ${seed}`, () => {
    const prev = process.env.TZ; process.env.TZ = tz;
    try {
      const { trueTotal, play, other, stats } = run({ platform, seed, presence, tz });
      assert.equal(play + other, trueTotal, `every true minute counted once (play ${play} + undated ${other} vs ${trueTotal})`);
      assert.equal(stats.all.tracked_minutes, Math.round(play), 'all-time stats = tracked play');
      assert.equal(stats.life.tracked_minutes, play, 'lifetime = tracked play');
      assert.equal(stats.all.series.reduce((a, x) => a + x.minutes, 0) >= play - stats.all.series.length, true, 'series adds up');
      // The two overnight visits in PSN 2138 have enough timing evidence
      // to recover both dates even with no presence checks.
      if (presence || (platform === 'psn' && seed === 2138 && tz === 'America/New_York' && !process.env.STRESS_OFF)) {
        assert.deepEqual(stats.all.streaks, stats.trueStreak, 'streaks match the truth');
        assert.equal(stats.all.days_played, [...stats.trueDays.values()].filter((m) => m >= 1).length, 'days played match the truth');
      }
      if (process.env.STRESS_REPORT) {
        const bad = [...new Set([...stats.trueDays.keys(), ...stats.recDays.keys()])].sort().filter((k) => Math.abs((stats.trueDays.get(k) || 0) - (stats.recDays.get(k) || 0)) > 30);
        console.log(`STATS ${platform} ${presence} ${tz} ${seed}: streak true ${JSON.stringify(stats.trueStreak)} rec ${JSON.stringify(stats.all.streaks)} days true ${[...stats.trueDays.values()].filter((m) => m >= 1).length} rec ${stats.all.days_played} off>30: ${bad.length} ${bad.slice(0, 4).map((k) => `${k}:${stats.trueDays.get(k) || 0}/${Math.round(stats.recDays.get(k) || 0)}`).join(' ')}`);
      }
      if (process.env.STRESS_REPORT) console.log(`REPORT ${platform} ${presence} ${tz} ${seed}: true ${trueTotal} play ${play} other ${other}`);
    } finally { if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev; }
  });
}

test('Steam overnight • correct a reopen without guessing a clock time', t=>{
  const prev = process.env.TZ;
  process.env.TZ = 'America/New_York';
  t.after(()=>{ if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev; });
  const {db, stats, trueTotal} = run({platform:'steam',seed:2176,presence:false,tz:process.env.TZ});
  t.after(()=>db.close());
  const from = new Date(2026,2,14,22).getTime();
  const row = db.prepare("SELECT * FROM sessions WHERE started_at >= ? AND started_at < ? AND minutes=137").get(from, from+HOUR);
  assert.ok(row);
  const {lump}=steamDays(db,row.id);
  assert.deepEqual(lump.days.map(d=>d.day),['2026-03-14','2026-03-15']);
  tx(db,()=>answerWhichDays(db,lump.key,{days:{'2026-03-14':137}}));
  flushRollups(db);
  const result=computeStats(db,{range:'all',now:new Date(2026,3,17,1).getTime()});
  assert.equal(result.tracked_minutes,trueTotal);
  assert.deepEqual(result.streaks,stats.trueStreak);
  assert.equal(result.days_played,36);
  assert.deepEqual(rollupMismatch(db),{bad:[],orphans:0,stale:0,pending:0});
});
