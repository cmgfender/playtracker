// Wild timing scenarios: one seeded player with a Steam, a PlayStation, an Xbox and a Nintendo
// account, playing at any hour for any length (a minute to a 40-hour marathon), each platform
// reporting that play the way the real one does, read on any schedule (every hour, 4 AM, a phone
// opened whenever, bursts), in whatever time zone the process runs in. Achievements arrive with
// every kind of unlock time a platform has been seen to send. After every read the database must
// still be sound; at the end the pages must still answer.
//
// As a script: TZ=Pacific/Chatham node test/suite/helpers/timing-wild.js   (WILD_SEEDS=3,5 or WILD_FROM + WILD_N,
// WILD_CHAOS=1 for bad platform replies and wrong clocks, WILD_CADENCE, WILD_REPORT=1 for how well play landed)
// prints one JSON line. test/suite/timing-wild.test.js runs it in a spread of time zones.
import { fileURLToPath } from 'node:url';
import { clock, RealDate, startApp, guardNetwork, restoreNetwork, totalsMismatch, rollupMismatch, MIN, HOUR, DAY } from './sessions-stats-harness.js';
import { providers } from '../../../src/providers/index.js';
import { parsePlayHistory } from '../../../src/providers/nintendo.js';

export const PLATFORMS = ['steam', 'psn', 'xbox', 'nintendo'];
export const CADENCES = ['hourly', 'daily', 'phone', 'burst', 'rare', 'presence'];

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const D = (...a) => new RealDate(...a);
const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (t) => { const d = D(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const startOfDay = (t) => { const d = D(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const nextDay = (t) => { const d = D(t); d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** Minutes of [a, b) on each local day, whole minutes that add up to `minutes`. */
export function byDay(a, b, minutes, into = new Map()) {
  let left = minutes; let lenLeft = b - a;
  for (let d = startOfDay(a); d < b && left > 0;) {
    const n = nextDay(d);
    const lo = Math.max(a, d); const hi = Math.min(b, n);
    if (hi > lo) {
      const m = hi >= b ? left : Math.round(left * (hi - lo) / lenLeft);
      if (m) into.set(dayKey(lo), (into.get(dayKey(lo)) || 0) + m);
      left -= m; lenLeft -= hi - lo;
    }
    d = n;
  }
  return into;
}

// ------------------------------------------------------------------ the player
// Dates the worlds start on: ordinary weeks, both clock changes of both hemispheres, a leap day,
// New Year.
const STARTS = [[2026, 2, 20], [2026, 10, 20], [2026, 9, 20], [2026, 3, 25], [2024, 2, 20], [2025, 12, 22], [2026, 6, 1], [2026, 3, 1], [2026, 10, 28], [2025, 4, 1]];

export function makeWorld(seed, { cadence = CADENCES[seed % CADENCES.length], chaos = false } = {}) {
  const r = mulberry32(seed * 7919 + 13);
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const [y, mo, d] = STARTS[Math.floor(seed / CADENCES.length) % STARTS.length];
  const T0 = D(y, mo - 1, d, int(0, 23), int(0, 59), int(0, 59)).getTime();
  const days = { hourly: int(6, 12), daily: int(30, 70), phone: int(30, 90), burst: int(20, 50), rare: int(90, 200), presence: int(3, 6) }[cadence];
  const END = T0 + days * DAY + int(0, 23) * HOUR;
  const w = { seed, cadence, chaos, T0, END, r, int, pick, games: {}, truth: {}, uploads: [], syncs: [], flags: {} };

  for (const p of PLATFORMS) {
    const n = int(2, 5);
    w.games[p] = Array.from({ length: n }, (_, g) => {
      const old = r() < 0.6; // played before the account was linked
      const initial = old ? pick([1, 7, 59, 60, 61, 600, 3000, 12000, 60000, int(1, 5000)]) : 0;
      const last = old ? T0 - pick([3 * MIN, 50 * MIN, 5 * HOUR, 2 * DAY, 13 * DAY, 15 * DAY, 100 * DAY, 3000 * DAY]) - int(0, 3600) * 1000 : null;
      return {
        g, title: `Wild ${p} ${seed}-${g}`, initial, initialLast: last,
        initialFirst: old ? last - pick([0, DAY, 40 * DAY, 900 * DAY]) - int(0, 100) * MIN : null,
        initialCount: old ? int(1, 60) : 0, device: pick(['windows', 'deck', 'linux', 'mac']),
        // a game bought (first listed) partway through
        ownedFrom: !old && r() < 0.4 ? T0 + r() * (END - T0) * 0.7 : -Infinity,
      };
    });
    // play: any hour, any length, one game at a time per platform
    const list = [];
    let t = T0 + int(1, 600) * MIN; let sticky = pick(w.games[p]);
    const busy = cadence === 'hourly' || cadence === 'presence';
    while (t < END) {
      const roll = r();
      const len = roll < 0.5 ? int(10, 180) : roll < 0.7 ? int(1, 9) : roll < 0.9 ? int(180, 600) : roll < 0.97 ? int(600, 900) : int(900, 2400);
      if (r() < 0.6) sticky = pick(w.games[p]);
      const start = t + int(0, 59) * 1000; const end = start + len * MIN;
      if (end < END && start > sticky.ownedFrom) list.push({ g: sticky.g, start, end, minutes: len, device: r() < 0.3 ? 'deck' : sticky.device });
      const gap = r();
      t = end + (gap < 0.15 ? int(1, 5) * MIN : gap < 0.55 ? int(5, 180) * MIN : gap < 0.85 ? int(6, 30) * HOUR
        : busy ? int(6, 40) * HOUR : gap < 0.95 ? int(2, 8) * DAY : int(10, 25) * DAY);
    }
    w.truth[p] = list;
  }
  // Steam: some play offline on the Deck, uploaded later (sometimes weeks later)
  for (const s of w.truth.steam) if (r() < 0.06) { s.uploadAt = s.end + pick([HOUR, DAY, 9 * DAY, 20 * DAY]); s.device = 'deck'; }
  // Nintendo: the console uploads its history now and then
  { let t = T0; const ups = []; while (t < END + 3 * DAY) { t += pick([20 * MIN, 2 * HOUR, 9 * HOUR, DAY, 3 * DAY]) + int(0, 3600) * 1000; ups.push(t); } w.nintendoUploads = ups; }

  // when the library is read
  const reads = [T0];
  if (cadence === 'hourly') for (let t = T0 + HOUR; t <= END; t += HOUR) reads.push(t + int(-120, 120) * 1000);
  else if (cadence === 'daily') for (let t = nextDay(T0) + 4 * HOUR; t <= END; t = nextDay(t) + 4 * HOUR) reads.push(t + int(0, 240) * 1000);
  else if (cadence === 'presence') {
    // a server: reads a few minutes after each sitting and at 4 AM
    for (let t = nextDay(T0) + 4 * HOUR; t <= END; t = nextDay(t) + 4 * HOUR) reads.push(t);
    for (const p of PLATFORMS) for (const s of w.truth[p]) reads.push(s.end + int(2, 25) * MIN);
  } else {
    let t = T0;
    while (t < END) {
      const g = r();
      t += cadence === 'rare' ? pick([2 * DAY, 9 * DAY, 20 * DAY, 45 * DAY]) + int(0, 86399) * 1000
        : g < 0.3 ? int(1, 90) * MIN : g < 0.75 ? int(2, 40) * HOUR : g < 0.93 ? int(2, 6) * DAY : int(7, 30) * DAY;
      if (t >= END) break;
      reads.push(t);
      if (cadence === 'burst' && r() < 0.5) for (let k = int(1, 4); k > 0; k--) { t += int(1, 90) * 1000; reads.push(t); }
    }
  }
  reads.push(END + 2 * HOUR, END + 3 * DAY);
  w.syncs = [...new Set(reads)].sort((a, b) => a - b);
  return w;
}

// ------------------------------------------------------------------ what each platform says at time t
const steamId = (g) => String(10000 + g);
const psnId = (g) => `PPSA${String(g).padStart(5, '0')}_00`;
const xboxId = (g) => String(50000 + g);
const ninId = (g) => `0100${String(g).padStart(4, '0')}00ABC000`;
export const extIdOf = { steam: steamId, psn: psnId, xbox: xboxId, nintendo: ninId };
const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);

export const reporters = {
  // Steam: the total is written when a game exits, last played is stamped at launch (whole
  // seconds), a rolling 14-day counter, per-device counters, offline play uploaded late.
  steam(w, t) {
    const out = [];
    for (const game of w.games.steam) {
      if (t < game.ownedFrom) continue;
      const mine = w.truth.steam.filter((s) => s.g === game.g);
      const vis = mine.filter((s) => (s.uploadAt ? s.uploadAt <= t : s.end <= t));
      const total = game.initial + sum(vis, (s) => s.minutes);
      const offline = sum(vis.filter((s) => s.uploadAt), (s) => s.minutes);
      const recent = sum(vis.filter((s) => s.end > t - 14 * DAY), (s) => s.minutes) + (game.initialLast > t - 14 * DAY ? Math.min(game.initial, 300) : 0);
      const launches = mine.filter((s) => s.start <= t && (!s.uploadAt || s.uploadAt <= t));
      const last = Math.max(game.initialLast || 0, launches.length ? launches.at(-1).start : 0);
      const devices = { windows: 0, mac: 0, linux: 0, deck: 0, offline };
      devices[game.device] += game.initial;
      for (const s of vis) devices[s.device] += s.minutes;
      out.push({ extId: steamId(game.g), title: game.title, playtimeMin: total, recentMin: recent, lastPlayedAt: last ? Math.floor(last / 1000) * 1000 : null, devices, meta: { has_stats: true } });
    }
    return out;
  },
  // PlayStation: playDuration lands about 15 minutes after a session; last played = its end;
  // first played and a launch counter.
  psn(w, t) {
    const out = [];
    for (const game of w.games.psn) {
      if (t < game.ownedFrom) continue;
      const done = w.truth.psn.filter((s) => s.g === game.g && s.end <= t - 15 * MIN);
      const total = game.initial + sum(done, (s) => s.minutes);
      const count = game.initialCount + done.length;
      if (!total && !count) continue;
      out.push({
        extId: psnId(game.g), title: game.title, playtimeMin: total, playCount: count, groupKey: `psn-concept:${w.seed}-${game.g}`,
        lastPlayedAt: done.length ? done.at(-1).end : game.initialLast, firstPlayedAt: game.initialFirst ?? done[0]?.start ?? null,
      });
    }
    return out;
  },
  // Xbox: MinutesPlayed is flushed every few minutes during play (about 10 minutes behind); last
  // played = the latest activity.
  xbox(w, t) {
    const out = [];
    for (const game of w.games.xbox) {
      if (t < game.ownedFrom) continue;
      let total = game.initial; let last = game.initialLast;
      for (const s of w.truth.xbox) {
        if (s.g !== game.g || s.start > t) continue;
        total += s.end <= t - 10 * MIN ? s.minutes : Math.min(s.minutes, Math.max(0, Math.floor((t - 10 * MIN - s.start) / (5 * MIN)) * 5));
        last = Math.min(t, s.end);
      }
      if (total > 0 || last) out.push({ extId: xboxId(game.g), title: game.title, playtimeMin: total, lastPlayedAt: last });
    }
    return out;
  },
  // Nintendo: what the console had uploaded by t, in the store app's own reply shape (totals,
  // first and last played, and the last 7 days day by day as bare dates), through the real parser.
  nintendo(w, t) {
    const up = w.nintendoUploads.filter((u) => u <= t).at(-1) ?? -Infinity;
    const playHistories = []; const perDay = new Map();
    for (const game of w.games.nintendo) {
      if (t < game.ownedFrom) continue;
      const done = w.truth.nintendo.filter((s) => s.g === game.g && s.end <= up);
      const total = game.initial + sum(done, (s) => s.minutes);
      if (!total) continue;
      const daysPlayed = new Set(done.map((s) => dayKey(s.start)));
      playHistories.push({
        titleId: ninId(game.g), titleName: game.title, totalPlayedMinutes: total, totalPlayedDays: daysPlayed.size + (game.initial ? 1 : 0),
        firstPlayedAt: D(game.initialFirst ?? done[0].start).toISOString(), lastPlayedAt: D(done.length ? done.at(-1).end : game.initialLast).toISOString(),
        platform: 'HAC',
      });
      for (const s of done) {
        for (const [day, m] of byDay(s.start, s.end, s.minutes)) {
          if (day < dayKey(t - 7 * DAY)) continue;
          if (!perDay.has(day)) perDay.set(day, new Map());
          perDay.get(day).set(game.g, (perDay.get(day).get(game.g) || 0) + m);
        }
      }
    }
    // the app lists each of the last 7 days, played or not
    const recentPlayHistories = [];
    for (let i = 0, d = startOfDay(t); i < 7; i++) {
      const key = dayKey(d + 12 * HOUR);
      const games = perDay.get(key) || new Map();
      recentPlayHistories.push({ playedDate: w.seed % 2 ? key : `${key}T00:00:00+09:00`, dailyPlayHistories: [...games].map(([g, m]) => ({ titleId: ninId(g), totalPlayedMinutes: m })) });
      const prev = D(d); prev.setDate(prev.getDate() - 1); d = prev.getTime();
    }
    return parsePlayHistory({ playHistories, recentPlayHistories, hiddenTitleList: [] }, t);
  },
};

/** What a presence poll would see (Steam, PlayStation, Xbox show the game running now). */
function playingAt(w, p, t) {
  const s = w.truth[p].find((x) => x.start <= t && t < x.end && !x.uploadAt);
  if (!s) return [];
  const game = w.games[p][s.g];
  return t < game.ownedFrom ? [] : [{ extId: extIdOf[p](s.g), title: game.title, device: p === 'steam' ? s.device : null }];
}

// ------------------------------------------------------------------ chaos: what platforms really do on bad days
function chaosItems(w, p, items, t) {
  const { r, pick } = w;
  if (r() < 0.75) return items;
  return items.map((it) => {
    const roll = r();
    const x = { ...it };
    if (roll < 0.12) x.playtimeMin = 0; // the stat came back empty
    else if (roll < 0.2) x.playtimeMin = Math.max(0, x.playtimeMin - pick([1, 5, 60, 600])); // corrected down
    else if (roll < 0.3) x.lastPlayedAt = pick([null, 0, -1, t + 3 * MIN, t + 2 * DAY, t + 4000 * DAY, 1, 86_400_000, NaN, (x.lastPlayedAt || t) - 400 * DAY]);
    else if (roll < 0.36) x.firstPlayedAt = pick([t + DAY, 0, NaN, (x.lastPlayedAt || t) + HOUR]);
    else if (roll < 0.42) x.recentMin = pick([0, 999999, null, x.playtimeMin * 3]);
    else if (roll < 0.47 && x.playCount != null) x.playCount = pick([0, x.playCount - 3, x.playCount + 500, null]);
    else if (roll < 0.5) x.title = pick([`${x.title} (Renamed)`, '', x.title.toUpperCase()]);
    return x;
  }).filter(() => r() > 0.04); // and now and then a title is missing from a reply
}

// ------------------------------------------------------------------ achievements with every kind of unlock time
/** Unlock times as each platform writes them, the plausible and the absurd. */
export function wildUnlocks(w, p, game, t) {
  const { r, int, pick } = w;
  const mine = w.truth[p].filter((s) => s.g === game.g && s.end <= t);
  const iso7 = (ms) => D(ms).toISOString().replace('Z', '0000Z'); // Xbox: seven decimals
  const fmt = (ms) => (p === 'steam' ? Math.floor(ms / 1000) * 1000 : p === 'xbox' ? iso7(ms) : D(ms).toISOString());
  const out = [];
  const add = (unlocked_at, unlocked = true) => out.push({ id: `a${out.length}`, name: `Unlock ${out.length}`, unlocked, unlocked_at, points: pick([5, 10, 100, 0, null]), rarity: pick([0, 0.01, 50, 100, 250, null]), grade: p === 'psn' ? pick(['bronze', 'silver', 'gold', 'platinum']) : undefined });
  // inside real sittings: at the first second, the last, and anywhere between
  for (const s of mine.slice(-6)) { add(fmt(s.start)); add(fmt(s.end)); add(fmt(s.start + r() * (s.end - s.start))); }
  // twenty at the very same instant (a save imported on another console pops them together)
  if (mine.length) { const at = fmt(mine.at(-1).end - 1000); for (let i = 0; i < 20; i++) add(at); }
  // between sittings, when nothing was played (unlocked offline, stamped when the console got online)
  if (mine.length > 1) add(fmt((mine[0].end + mine[1].start) / 2));
  // long before the account was linked, before the game was first played, before it existed
  for (const back of [DAY, 40 * DAY, 400 * DAY, 4000 * DAY, 9000 * DAY]) add(fmt((game.initialFirst ?? w.T0) - back - int(0, 86399) * 1000));
  // a spread over the years it was played before linking
  if (game.initial) for (let i = 0; i < 12; i++) add(fmt(game.initialFirst + r() * (game.initialLast - game.initialFirst)));
  // just ahead of the clock, tomorrow, next year, the year 2262, the far side of what a Date holds
  for (const ahead of [30 * 1000, 5 * MIN, 23 * HOUR, 25 * HOUR, 400 * DAY]) add(fmt(t + ahead));
  add(p === 'steam' ? 9_214_646_400_000 : '2262-04-11T23:47:16.8547758Z');
  add(p === 'steam' ? 8.64e15 : '+275760-09-13T00:00:00.000Z');
  // placeholders and nonsense: Xbox's year 1, the Unix epoch, seconds where milliseconds belong and
  // the other way round, negative, text, an object, a date that does not exist
  for (const v of ['0001-01-01T00:00:00.0000000Z', '0001-01-01T00:00:00', '1970-01-01T00:00:00Z', 0, 1, -1, 1_700_000_000, 1.7e18, -62135596800000, NaN, Infinity, '', ' ', 'never', 'null', null, undefined, {}, [], true,
    '2026-02-30T10:00:00Z', '2026-13-01T00:00:00Z', '2026-06-15', '2026-06-15T25:61:61Z', '2026-06-15T10:00:00', '2026-06-15 10:00:00', '2026-06-15T10:00:00+14:00', '2026-06-15T10:00:00-12:00', '2026-06-15T10:00:00.123456789123456789Z', '/Date(1750000000000)/', '1750000000000', '1750000000']) add(v);
  // locked ones that still carry a time, and unlocked ones without
  add(fmt(t - HOUR), false); add(null, true); add('0001-01-01T00:00:00.0000000Z', false);
  return out;
}

// ------------------------------------------------------------------ what must hold
const EARLIEST_UNLOCK = Date.UTC(1990, 0, 1);
export function violations(db, { now, accounts, chaos = false }) {
  const out = [];
  for (const r of totalsMismatch(db)) out.push(`entry ${r.id}: sessions ${r.sessions} != total ${r.total}`);
  const roll = rollupMismatch(db);
  if (roll.bad.length || roll.orphans || roll.stale || roll.pending) out.push(`rollups: ${JSON.stringify({ ...roll, bad: roll.bad.slice(0, 3) })}`);
  const q = (sql, ...a) => db.prepare(sql).all(...a);
  for (const s of q('SELECT id, minutes FROM sessions WHERE minutes <= 0 OR minutes != CAST(minutes AS INTEGER)')) out.push(`session ${s.id}: minutes ${s.minutes}`);
  for (const e of q('SELECT id, playtime_min, baseline_min FROM entries WHERE playtime_min < 0 OR baseline_min < 0 OR baseline_min > playtime_min')) out.push(`entry ${e.id}: playtime ${e.playtime_min}, baseline ${e.baseline_min}`);
  // every stored time is a whole number of milliseconds in a believable year
  for (const col of ['started_at', 'ended_at', 'window_start', 'window_end', 'sort_time', 'created_at']) {
    for (const s of q(`SELECT id, kind, ${col} v FROM sessions WHERE ${col} IS NOT NULL AND (typeof(${col}) != 'integer' OR ${col} < 0 OR ${col} > ?)`, now + 1000)) {
      if (s.kind === 'play' || s.kind === 'estimate' || typeof s.v !== 'number' || !Number.isInteger(s.v)) out.push(`session ${s.id} (${s.kind}): ${col} = ${s.v}${typeof s.v === 'number' && s.v > now ? ` (${Math.round((s.v - now) / MIN)} min in the future)` : ''}`);
    }
  }
  for (const col of ['last_played_at', 'first_played_at', 'last_session_at']) {
    for (const e of q(`SELECT id, ${col} v FROM entries WHERE ${col} IS NOT NULL AND (typeof(${col}) != 'integer' OR ${col} <= 0 OR ${col} > ?)`, now + 1000)) out.push(`entry ${e.id}: ${col} = ${e.v}`);
  }
  for (const s of q('SELECT id, started_at, ended_at, window_start, window_end FROM sessions WHERE started_at > ended_at OR window_start > window_end OR (started_at IS NULL) != (ended_at IS NULL)')) out.push(`session ${s.id}: runs backwards or has half its times ${JSON.stringify(s)}`);
  // tracked play fits the span it is placed in (a session presence watched keeps the times it saw)
  for (const s of q(`SELECT id, minutes, started_at, ended_at, window_start, window_end FROM sessions WHERE kind = 'play' AND (
      (started_at IS NOT NULL AND ended_at IS NOT NULL AND confidence IS NOT 'exact' AND minutes > (ended_at - started_at) / 60000.0 + 3)
      OR (started_at IS NULL AND window_start IS NOT NULL AND window_end IS NOT NULL AND minutes > (window_end - window_start) / 60000.0 + 1))`)) out.push(`session ${s.id}: ${s.minutes} min do not fit ${JSON.stringify(s)}`);
  // one game at a time per account: timed sessions never overlap
  for (const id of accounts) {
    const rows = q(`SELECT s.id, s.started_at, s.ended_at FROM sessions s JOIN entries e ON e.id = s.entry_id
      WHERE e.account_id = ? AND s.kind = 'play' AND s.started_at IS NOT NULL AND s.ended_at IS NOT NULL ORDER BY s.started_at, s.id`, id);
    for (let i = 0; i + 1 < rows.length; i++) if (rows[i].ended_at > rows[i + 1].started_at + MIN) out.push(`account ${id}: sessions ${rows[i].id} and ${rows[i + 1].id} overlap by ${Math.round((rows[i].ended_at - rows[i + 1].started_at) / MIN)} min`);
  }
  // a day holds 24 hours (25 when the clocks go back) of one account's tracked play
  for (const d of q(`SELECT e.account_id a, p.day, ROUND(SUM(p.minutes)) m FROM play_days p JOIN sessions s ON s.id = p.session_id JOIN entries e ON e.id = s.entry_id
      WHERE s.kind = 'play' GROUP BY e.account_id, p.day HAVING SUM(p.minutes) > 1380`)) {
    const [y, mo, dd] = d.day.split('-').map(Number);
    const len = (D(y, mo - 1, dd + 1).getTime() - D(y, mo - 1, dd).getTime()) / MIN;
    if (d.m > len + 2) out.push(`account ${d.a}: ${d.m} tracked minutes on ${d.day} (a day of ${len})`);
  }
  for (const d of q("SELECT day FROM play_days WHERE day NOT GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]' LIMIT 3")) out.push(`play day ${JSON.stringify(d.day)}`);
  for (const a of q('SELECT id, entry_id, unlocked, unlocked_at v FROM achievements WHERE unlocked_at IS NOT NULL AND (typeof(unlocked_at) != \'integer\' OR unlocked_at < ? OR unlocked_at > ? OR unlocked = 0)', EARLIEST_UNLOCK, now + DAY + 1000)) out.push(`achievement ${a.id}: unlocked_at = ${a.v} (unlocked ${a.unlocked})`);
  if (!chaos) for (const e of q('SELECT id, title FROM entries WHERE missing_since IS NOT NULL')) out.push(`entry ${e.id} (${e.title}) marked as gone from the library`);
  return out;
}

const PAGES = ['/summary', '/summary/brief', '/summary/week', '/games', '/sessions?limit=200', '/stats?range=all&group=day', '/stats?range=30d&group=day', '/stats?range=year&group=month', '/stats?range=all&group=year&estimates=include',
  '/stats/lifetime', '/stats/years', '/stats/records', '/stats/punchcard', '/stats/session-lengths', '/stats/platforms', '/stats/timeline', '/stats/library', '/stats/year-over-year', '/stats/style', '/stats/pace', '/stats/facts',
  '/stats/backlog', '/stats/trophy-case', '/stats/milestones', '/stats/findings?range=all', '/stats/achievements?range=all', '/achievements/overview', '/history/review?limit=50', '/history/summary', '/history/assumed', '/which-days?all=1',
  '/still-playing', '/same-play', '/duplicates', '/suggest', '/statuses/suggestions', '/legends', '/legends/eras', '/franchises', '/showcase', '/glance', '/widget', '/now-playing', '/syncs', '/accounts', '/librarian', '/librarian/checkup', '/health'];

/** Every page answers, and nothing in an answer is a broken number or date. */
async function sweep(h, w, out, where) {
  const years = new Set([D(w.T0).getFullYear(), D(w.END).getFullYear()]);
  const paths = [...PAGES, ...[...years].flatMap((y) => [`/stats/year/${y}`, `/stats/heatmap?year=${y}`, `/stats/heatmap?year=${y}&estimates=exclude`])];
  for (const g of h.db.prepare('SELECT id FROM games').all()) paths.push(`/games/${g.id}`, `/games/${g.id}/achievements`, `/games/${g.id}/stats`, `/games/${g.id}/forecast`, `/games/${g.id}/checkup`);
  for (const p of paths) {
    const res = await h.call('GET', p);
    if (res.status >= 500 || (res.status >= 400 && !/widget|glance|forecast|checkup|librarian/.test(p))) { out.push(`${where}: GET ${p} -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`); continue; }
    const text = JSON.stringify(res.body);
    const bad = text.match(/.{0,60}(Invalid Date|NaN|Infinity|undefined|\[object Object\]|-?\d{1,3}:\d{2}:\d{2}:\d{2}).{0,40}/);
    if (bad) out.push(`${where}: GET ${p} holds ${bad[0]}`);
  }
}

// ------------------------------------------------------------------ one world, start to finish
export async function runWorld(seed, opts = {}) {
  const w = makeWorld(seed, opts);
  const out = []; // violations
  const saved = Object.fromEntries(PLATFORMS.map((p) => [p, { fetchLibrary: providers[p].fetchLibrary, presence: providers[p].presence, enrich: providers[p].enrich }]));
  guardNetwork();
  clock.install(w.T0);
  const h = await startApp();
  const svc = h.inst.app.sync;
  svc.stopping = true; // background enrichment and cover lookups stay out; achievements are fed below
  const db = h.db;
  const ids = {};
  const fail = (m) => { if (out.length < 40) out.push(m); };
  let highest = clock.now;
  try {
    for (const p of PLATFORMS) {
      ids[p] = Number(db.prepare('INSERT INTO accounts(platform, name, config, created_at, enabled) VALUES (?, ?, ?, ?, 1)').run(p, `Wild ${p}`, '{}', w.T0 - 5 * DAY).lastInsertRowid);
      providers[p].fetchLibrary = async () => {
        const items = reporters[p](w, clock.now);
        return { items: w.chaos ? chaosItems(w, p, items, clock.now) : items };
      };
      if (providers[p].presence) providers[p].presence = async () => ({ playing: playingAt(w, p, clock.now) });
    }
    // presence polls of a server: every 2 minutes around each sitting (PlayStation 3, Xbox 5)
    const polls = [];
    if (w.cadence === 'presence') {
      for (const p of PLATFORMS) {
        if (!saved[p].presence) continue;
        const step = { steam: 2, psn: 3, xbox: 5 }[p] * MIN;
        for (const s of w.truth[p]) {
          if (w.r() < 0.2) continue; // the server was down for this one
          for (let t = s.start - (s.start % step) - step + 37_000; t <= s.end + 2 * step; t += step) polls.push([t, p]);
        }
      }
      polls.sort((a, b) => a[0] - b[0]);
    }
    let pi = 0; let n = 0;
    const reported = new Map(); // account:ext -> the highest total the platform has said
    for (const at of w.syncs) {
      for (; pi < polls.length && polls[pi][0] < at; pi++) {
        if (polls[pi][0] <= clock.now) continue;
        clock.set(polls[pi][0]);
        highest = Math.max(highest, polls[pi][0]);
        await svc.pollPresence(svc.account(ids[polls[pi][1]]));
      }
      // chaos: the device's own clock is wrong for a read (set back, or ahead)
      let now = at;
      if (w.chaos && w.r() < 0.04) now = at + w.pick([-3 * HOUR, -2 * DAY, 20 * MIN, -40 * DAY]);
      clock.set(now); highest = Math.max(highest, now);
      for (const p of PLATFORMS) {
        if (w.cadence === 'phone' && w.r() < 0.1) continue; // this account's read failed
        let res;
        try { res = await svc.sync(ids[p], 'manual'); } catch (err) { fail(`seed ${seed} ${p} read ${n} at ${D(now).toISOString()}: threw ${err.stack?.split('\n').slice(0, 3).join(' | ')}`); continue; }
        if (res?.error) fail(`seed ${seed} ${p} read ${n}: ${res.error}`);
        if (!w.chaos) {
          for (const it of reporters[p](w, now)) {
            const e = db.prepare('SELECT playtime_min FROM entries WHERE account_id = ? AND ext_id = ?').get(ids[p], it.extId);
            // (a minute not yet counted waits for the next sitting: min_session_minutes, 2 by default)
            if (!e || e.playtime_min > it.playtimeMin || e.playtime_min < it.playtimeMin - 1) fail(`seed ${seed} ${p} read ${n}: ${it.title} holds ${e?.playtime_min} min, the platform says ${it.playtimeMin}`);
            reported.set(`${p}:${it.extId}`, it.playtimeMin);
          }
        }
      }
      for (const v of violations(db, { now: highest, accounts: Object.values(ids), chaos: w.chaos })) fail(`seed ${seed} (${w.cadence}, ${process.env.TZ}) after read ${n} at ${D(now).toISOString()}: ${v}`);
      if (opts.onRead) await opts.onRead({ n, now, db, ids, w, svc });
      if (out.length && !opts.keepGoing) break;
      // achievements: read through each platform's enrichment partway and near the end
      if (n === 3 || n === w.syncs.length - 2) {
        for (const p of ['steam', 'psn', 'xbox']) {
          providers[p].enrich = async (account, entries) => ({
            updates: entries.map((e) => {
              const game = w.games[p].find((g) => extIdOf[p](g.g) === e.ext_id);
              if (!game) return { entryId: e.id, done: true };
              const list = wildUnlocks(w, p, game, clock.now);
              // anchors as the providers gather them: Steam takes any unlock time above 0
              const anchors = list.filter((a) => a.unlocked).map((a) => (typeof a.unlocked_at === 'number' ? a.unlocked_at : Date.parse(a.unlocked_at))).filter((x) => x > 0);
              return { entryId: e.id, anchors, done: true, achievements: list, whole: true };
            }),
          });
          db.prepare('UPDATE entries SET enriched_at = NULL WHERE account_id = ?').run(ids[p]);
          svc.stopping = false;
          try { await svc.enrich(ids[p]); } catch (err) { fail(`seed ${seed} ${p} achievements: threw ${err.stack?.split('\n').slice(0, 3).join(' | ')}`); }
          svc.stopping = true;
          // titles without history are not enriched: their achievements are stored the same way a read does
          for (const e of db.prepare('SELECT * FROM entries WHERE account_id = ? AND ach_at IS NULL').all(ids[p])) {
            const game = w.games[p].find((g) => extIdOf[p](g.g) === e.ext_id);
            if (game) { try { svc.readAchievements({ entryId: e.id, achievements: wildUnlocks(w, p, game, clock.now), done: true, whole: true }, clock.now); } catch (err) { fail(`seed ${seed} ${p} storing achievements: ${err.message}`); } }
          }
        }
        for (const v of violations(db, { now: highest, accounts: Object.values(ids), chaos: w.chaos })) fail(`seed ${seed} (${w.cadence}, ${process.env.TZ}) after achievements at read ${n}: ${v}`);
        if (n === 3) await sweep(h, w, out, `seed ${seed} (${w.cadence}, ${process.env.TZ}) mid-way`);
      }
      n++;
    }
    if (!out.length) await sweep(h, w, out, `seed ${seed} (${w.cadence}, ${process.env.TZ}) at the end`);

    // how well the play landed (not asserted here: reported)
    const stats = { seed, cadence: w.cadence, reads: w.syncs.length, platforms: {} };
    for (const p of PLATFORMS) {
      const want = new Map(); let truthMin = 0;
      for (const s of w.truth[p]) { byDay(s.start, s.end, s.minutes, want); truthMin += s.minutes; }
      const got = new Map(db.prepare(`SELECT p.day, SUM(p.minutes) m FROM play_days p JOIN sessions s ON s.id = p.session_id JOIN entries e ON e.id = s.entry_id
        WHERE e.account_id = ? AND s.kind = 'play' GROUP BY p.day`).all(ids[p]).map((x) => [x.day, x.m]));
      let wrong = 0; let tracked = 0;
      for (const v of got.values()) tracked += v;
      for (const d of new Set([...want.keys(), ...got.keys()])) wrong += Math.abs((want.get(d) || 0) - (got.get(d) || 0));
      const before = db.prepare(`SELECT COALESCE(SUM(s.minutes), 0) m FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.account_id = ? AND s.kind = 'play' AND COALESCE(s.ended_at, s.window_end) < ?`).get(ids[p], w.T0 - 2 * HOUR).m;
      stats.platforms[p] = { sessions: w.truth[p].length, truth: truthMin, tracked: Math.round(tracked), wrong_day: Math.round(wrong / 2), before_link: before };
    }
    return { seed, cadence: w.cadence, violations: out, stats };
  } finally {
    for (const p of PLATFORMS) Object.assign(providers[p], saved[p]);
    await h.close();
    clock.uninstall();
    restoreNetwork();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const from = Number(process.env.WILD_FROM || 1); const count = Number(process.env.WILD_N || 6);
  const chaos = !!process.env.WILD_CHAOS;
  const all = []; const stats = [];
  const seeds = process.env.WILD_SEEDS ? process.env.WILD_SEEDS.split(',').map(Number) : Array.from({ length: count }, (_, i) => from + i);
  for (const seed of seeds) {
    const res = await runWorld(seed, { chaos, ...(process.env.WILD_CADENCE ? { cadence: process.env.WILD_CADENCE } : {}) });
    all.push(...res.violations); stats.push(res.stats);
  }
  console.log(JSON.stringify({ tz: process.env.TZ || null, from, count, chaos, violations: all, ...(process.env.WILD_REPORT ? { stats } : {}) }));
  process.exit(all.length ? 1 : 0);
}
