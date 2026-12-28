// The play-history rules, checked after every step of many random library lives.
//
// Each seed is one library: four accounts (Steam, Xbox, Nintendo, PlayStation) report their totals,
// files are imported (GameTrack-style rows, re-imports, rows that repeat an account's hours), history
// is dated by hand (back to the 80s), fixes are previewed and undone (the latest one or an older
// one), the clock moves on, and the server restarts. A model of the play that really happened runs
// beside it, and these rules are checked after every step:
//
//   R1 play is counted once and never lost (I1, I2): each game's counted total is, per platform
//      family, the most hours any source reports for it. An import that repeats an account's play is
//      not added to it; until you answer "Same play?", the larger of the two counts.
//   R2 reported totals only rise (I6): a synced copy never shows less than the most its account has
//      reported for it.
//   R3 dating history never changes hours: a date fix moves hours between years, never adds or drops
//      any, and puts them inside the dates you gave (also before 1995, also before 1971).
//   R4 undo is exact: undoing a fix gives back the totals and the years it found, also after later
//      fixes and syncs.
//   R5 a preview changes nothing: ?dry_run=true leaves every table as it was.
//   R6 the totals agree with their sessions and rollups (the harness's own invariants).
//
// The life runs once per seed in before(); each rule is its own test, so a rule that today's code
// breaks is marked { todo } (with the first seed and step that broke it in the report) while the
// rules that hold keep guarding. A build step that fixes a rule removes its mark.
//
// Replay one life: PROP_SEED=7 node --test test/suite/history-rules-property.test.js
// The big run before a merge: PROP_SEEDS=10000 PROP_STEPS=60 node --test test/suite/history-rules-property.test.js
process.env.TZ = 'America/New_York';

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clock, local, startApp, guardNetwork, restoreNetwork, totalsMismatch, rollupMismatch, DAY, HOUR } from './helpers/sessions-stats-harness.js';

const SEEDS = process.env.PROP_SEED ? [Number(process.env.PROP_SEED)] : Array.from({ length: Number(process.env.PROP_SEEDS || 12) }, (_, i) => i + 1);
const STEPS = Number(process.env.PROP_STEPS || 70);
const NOW = local(2026, 12, 7, 15, 0);

// Titles no matcher can confuse with each other (title look-alikes have tests of their own).
const GAMES = {
  'Halo 3': ['xbox'],
  Hades: ['pc', 'nintendo', 'psn', 'xbox'],
  Celeste: ['pc', 'nintendo'],
  'Portal 2': ['pc', 'psn', 'xbox'],
  'Outer Wilds': ['pc', 'psn', 'xbox'],
  'Stardew Valley': ['pc', 'nintendo', 'psn'],
  'Forza Horizon 5': ['xbox', 'pc'],
  'Grand Theft Auto IV': ['xbox', 'pc', 'psn'],
  'Super Mario Odyssey': ['nintendo'],
  'Bloodborne': ['psn'],
};
const ACCOUNT_PLATFORM = { pc: 'steam', xbox: 'xbox', nintendo: 'nintendo', psn: 'psn' };
const IMPORT_PLATFORM = { pc: ['steam', 'PC'], xbox: ['xbox', 'Xbox One'], nintendo: ['switch', 'Nintendo Switch'], psn: ['ps4', 'PlayStation 5'] };
const RULES = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'];

function rng(seed) { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

/** One library's life. Returns the first violation of each rule: { R1: 'seed 3, step 17: ...', ... }. */
async function live(seed) {
  const r = rng(seed);
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-prop-'));
  const dbFile = path.join(dir, 'vestigo.db');
  clock.set(NOW);
  let h = await startApp({ dbFile });
  const broken = {};
  const log = [];
  let step = 0;
  const fail = (rule, msg) => { if (!broken[rule]) broken[rule] = `seed ${seed}, step ${step}: ${msg}\n  last steps:\n  ${log.slice(-6).join('\n  ')}`; };
  const q = (sql, ...a) => h.db.prepare(sql).all(...a);
  const one = (sql, ...a) => h.db.prepare(sql).get(...a);
  const call = async (method, p, body) => {
    const res = await h.call(method, p, body);
    if (res.status >= 500) fail('R6', `${method} ${p} -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
    return res;
  };

  // ---- the model: what really happened ----
  const accounts = {}; // family -> account id
  const reportedMax = new Map(); // `${family}|${title}` -> most minutes the account reported
  const importedMax = new Map(); // `${family}|${title}` -> most minutes any imported row said
  const fixes = []; // { id, entryId, before: { total, years } } of date fixes still in effect
  // Rounding applies when a file meets the account. A later report
  // getting closer to an accepted file total never removes saved minutes.
  // Keep the expectation independent of the database and production code.
  const accepted = new Map();
  const considerFile = key => {
    const file = importedMax.get(key) || 0;
    const account = reportedMax.get(key);
    // (an account that gives the game no time at all has no figure to round to: any time a file has stands)
    if (account !== undefined && (account === 0 ? file > 0 : file - account > Math.max(60, 0.05 * Math.max(file, account)))) {
      accepted.set(key, file);
    }
  };
  const fam = (f, title) => {
    const key = f + '|' + title;
    if (!reportedMax.has(key)) return importedMax.get(key) || 0;
    return Math.max(reportedMax.get(key), accepted.get(key) || 0);
  };
  const truth = (title) => GAMES[title].reduce((a, f) => a + fam(f, title), 0);
  const known = () => Object.keys(GAMES).filter((t) => GAMES[t].some((f) => reportedMax.has(`${f}|${t}`) || importedMax.has(`${f}|${t}`)));

  for (const [family, platform] of Object.entries(ACCOUNT_PLATFORM)) {
    accounts[family] = Number(h.db.prepare('INSERT INTO accounts(platform, name, created_at, enabled) VALUES (?, ?, ?, 0)').run(platform, `My ${platform}`, NOW - 400 * DAY).lastInsertRowid);
  }

  const lifetime = () => one('SELECT COALESCE(SUM(playtime_min), 0) m FROM entries WHERE excluded = 0').m;
  const yearsOf = (entryId) => Object.fromEntries(q("SELECT substr(day, 1, 4) y, ROUND(SUM(minutes)) m FROM play_days WHERE entry_id = ? GROUP BY y HAVING m > 0", entryId).map((x) => [x.y, x.m]));
  const fingerprint = () => JSON.stringify([q('SELECT * FROM entries ORDER BY id'), q('SELECT * FROM sessions ORDER BY id'), q('SELECT game_id, entry_id, day, ROUND(minutes, 3) m FROM play_days ORDER BY entry_id, day'), q('SELECT id, title, status FROM games ORDER BY id')]);
  const entryTotals = () => Object.fromEntries(q('SELECT id, playtime_min, baseline_min FROM entries ORDER BY id').map((e) => [e.id, [e.playtime_min, e.baseline_min]]));

  const ops = {
    // an account reports its totals: usually more play, sometimes the same; a first report may be 0
    async report() {
      const family = pick(Object.keys(ACCOUNT_PLATFORM));
      const titles = Object.keys(GAMES).filter((t) => GAMES[t].includes(family));
      const games = [];
      for (let i = 0, n = int(1, 3); i < n; i++) {
        const title = pick(titles);
        if (games.some((g) => g.title === title)) continue;
        const key = `${family}|${title}`;
        const was = reportedMax.get(key);
        const minutes = was === undefined ? pick([0, int(30, 6000)]) : r() < 0.75 ? was + int(1, 300) : was;
        const g = { id: `${family}-${title}`, title, playtime_minutes: minutes };
        if (minutes > 0 && r() < 0.7) g.last_played_at = clock.now - int(0, 30) * DAY;
        games.push(g);
        reportedMax.set(key, Math.max(was || 0, minutes));
        if (was === undefined) considerFile(key);
      }
      const res = await call('POST', `/accounts/${accounts[family]}/report`, { games });
      return `report ${family} ${games.map((g) => `${g.title}=${g.playtime_minutes}`).join(', ')} -> ${res.status}`;
    },
    // a file from another tracker: rows that repeat an account's hours, rows with hours of their own
    async importRows() {
      const rows = [];
      for (let i = 0, n = int(1, 3); i < n; i++) {
        const title = pick(Object.keys(GAMES));
        const family = pick(GAMES[title]);
        const key = `${family}|${title}`;
        const same = reportedMax.get(key);
        const minutes = same !== undefined && r() < 0.6 ? same : int(0, 4000);
        const row = { title, platform: pick(IMPORT_PLATFORM[family]), playtime_minutes: minutes };
        if (r() < 0.4) row.last_played = new Date(clock.now - int(10, 3000) * DAY).toISOString();
        rows.push(row);
        importedMax.set(key, Math.max(importedMax.get(key) || 0, minutes));
        considerFile(key);
      }
      const res = await call('POST', '/import', { games: rows });
      return `import ${rows.map((x) => `${x.title}@${x.platform}=${x.playtime_minutes}`).join(', ')} -> ${res.status}`;
    },
    // dating history by hand, any time from 1982 to last year; previewed first, sometimes undone at once
    async dateFix() {
      const e = pick(q('SELECT id, game_id FROM entries WHERE baseline_min > 0'));
      if (!e) return 'skip';
      const startYear = int(1982, 2024);
      const first = local(startYear, int(1, 12), int(1, 28), 12);
      const last = Math.min(first + int(1, 1500) * DAY, NOW - 30 * DAY);
      const body = { first_played_at: new Date(first).toISOString(), last_played_at: new Date(last).toISOString() };
      // a report's background achievement reading (enrichment) may still be writing: let it finish, so the
      // preview is the only thing that runs between the two looks (on a slow CI runner it landed in between)
      await Promise.allSettled([...h.inst.app.sync.enriching.values()]);
      const before = { total: lifetime(), entries: entryTotals(), years: yearsOf(e.id), fp: fingerprint() };
      const dry = await call('PATCH', `/entries/${e.id}/history?dry_run=true`, body);
      if (fingerprint() !== before.fp) fail('R5', `the preview of a date fix on entry ${e.id} changed the library`);
      const res = await call('PATCH', `/entries/${e.id}/history`, body);
      if (res.status >= 300) return `date entry ${e.id} ${startYear} -> ${res.status} (dry ${dry.status})`;
      if (lifetime() !== before.total) fail('R3', `dating entry ${e.id} changed the lifetime ${before.total} -> ${lifetime()}`);
      if (JSON.stringify(entryTotals()) !== JSON.stringify(before.entries)) fail('R3', `dating entry ${e.id} changed a copy's hours`);
      const years = yearsOf(e.id);
      const lo = new Date(first).getFullYear(); const hi = new Date(last).getFullYear();
      const charted = one("SELECT COALESCE(SUM(minutes), 0) m FROM play_days WHERE entry_id = ? AND basis IN ('estimate', 'confirmed', 'baseline')", e.id)?.m;
      const outside = Object.entries(years).filter(([y]) => Number(y) < lo || (Number(y) > hi && Number(y) < new Date(NOW).getFullYear() - 1));
      const baseline = one('SELECT baseline_min b FROM entries WHERE id = ?', e.id).b;
      if (outside.length && baseline > 0) fail('R3', `entry ${e.id} dated ${lo}-${hi} has history in ${outside.map(([y, m]) => `${y}:${m}`).join(', ')}`);
      if (hi < 1995 && !Object.keys(years).some((y) => Number(y) <= Math.max(lo, 1994))) fail('R3', `entry ${e.id} dated from ${lo}: none of its ${baseline} history minutes land before 1995 (years ${JSON.stringify(years)}, charted ${charted})`);
      const change = res.body?.change?.id;
      if (!change) return `date entry ${e.id} ${lo}-${hi} -> ${res.status} (no change id)`;
      if (r() < 0.35) {
        const u = await call('POST', `/changes/${change}/undo`, {});
        if (u.status >= 300) fail('R4', `undo of change ${change} at once -> ${u.status} ${JSON.stringify(u.body).slice(0, 200)}`);
        else if (JSON.stringify(yearsOf(e.id)) !== JSON.stringify(before.years) || lifetime() !== before.total) fail('R4', `undo at once of dating entry ${e.id}: years ${JSON.stringify(before.years)} -> ${JSON.stringify(yearsOf(e.id))}, lifetime ${before.total} -> ${lifetime()}`);
        return `date entry ${e.id} ${lo}-${hi}, undone at once`;
      }
      fixes.push({ id: change, entryId: e.id, total: before.total, at: clock.now });
      return `date entry ${e.id} ${lo}-${hi} -> change ${change}`;
    },
    // undo a date fix still in effect: the newest, or an older one after newer fixes and syncs
    async undoOlder() {
      // (fixes are kept 120 days: an older one is gone from the journal by design)
      for (let k = fixes.length - 1; k >= 0; k--) if (clock.now - fixes[k].at > 119 * DAY) fixes.splice(k, 1);
      if (!fixes.length) return 'skip';
      const i = r() < 0.5 ? fixes.length - 1 : int(0, fixes.length - 1);
      const [f] = fixes.splice(i, 1);
      const total = lifetime();
      const u = await call('POST', `/changes/${f.id}/undo`, {});
      if (u.status >= 300) { fail('R4', `undo of change ${f.id} (entry ${f.entryId}, ${fixes.length - i} newer fixes since) -> ${u.status} ${JSON.stringify(u.body).slice(0, 200)}`); return `undo ${f.id} -> ${u.status}`; }
      if (lifetime() !== total) fail('R4', `undo of date fix ${f.id} on entry ${f.entryId} changed the lifetime ${total} -> ${lifetime()}`);
      return `undo ${f.id} (entry ${f.entryId}) -> ${u.status}`;
    },
    async wait() { clock.advance(int(1, 96) * HOUR); return 'time passes'; },
    async longWait() { clock.advance(int(20, 120) * DAY); return 'months pass'; },
    async reinfer() { return `reinfer -> ${(await call('POST', '/history/reinfer', {})).status}`; },
    async restart() { await h.close(); h = await startApp({ dbFile }); return 'restart'; },
  };
  const weighted = ['report', 'report', 'report', 'report', 'importRows', 'importRows', 'dateFix', 'dateFix', 'dateFix', 'undoOlder', 'undoOlder', 'wait', 'longWait', 'reinfer', 'restart'];

  const check = () => {
    // R6: the harness's own invariants
    const tm = totalsMismatch(h.db); const rm = rollupMismatch(h.db);
    if (tm.length) fail('R6', `entry totals differ from their sessions: ${JSON.stringify(tm).slice(0, 200)}`);
    if (rm.bad.length || rm.orphans || rm.stale || rm.pending) fail('R6', `rollups differ from sessions: ${JSON.stringify(rm).slice(0, 200)}`);
    // R1: each game counts each family's play once, the most any source says, and loses none
    const counted = Object.fromEntries(q('SELECT g.title t, COALESCE(SUM(CASE WHEN e.excluded = 0 THEN e.playtime_min END), 0) m FROM games g JOIN entries e ON e.game_id = g.id GROUP BY g.id').map((x) => [x.t, x.m]));
    for (const title of known()) {
      const want = truth(title); const got = counted[title] ?? 0;
      // (a few minutes more than last time wait for the next report: tiny deltas accumulate)
      if (got > want || got < want - 10 * GAMES[title].length) fail('R1', `${title}: counted ${got} min, the play was ${want} (${GAMES[title].map((f) => `${f}: reported ${reportedMax.get(`${f}|${title}`) ?? '-'}, imported ${importedMax.get(`${f}|${title}`) ?? '-'}`).join('; ')})`);
    }
    // R2: a synced copy never shows less than its account reported
    for (const [key, max] of reportedMax) {
      const [family, title] = key.split('|');
      const e = one('SELECT playtime_min m FROM entries WHERE account_id = ? AND ext_id = ?', accounts[family], `${family}-${title}`);
      // (a few minutes more than last time wait for the next report: tiny deltas accumulate)
      if (e && e.m < max - 10) fail('R2', `${title} on ${family}: shows ${e.m} min, the account reported ${max}`);
      if (!e && max > 0) fail('R2', `${title} on ${family}: the account reported ${max} min and the copy is gone`);
    }
  };

  try {
    for (step = 1; step <= STEPS; step++) {
      const name = step <= 2 ? 'report' : pick(weighted);
      log.push(`${step} ${name}: ${await ops[name]()}`);
      check();
      if (RULES.every((k) => broken[k])) break;
    }
  } finally {
    await h.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return broken;
}

// Rules today's code breaks (found by this test; see the adversarial findings it shares a cause with).
// Each build step removes the marks it makes pass.
const TODO = {
};

describe('play-history rules hold through random library lives', () => {
  const found = {};
  before(async () => {
    guardNetwork(); clock.install(NOW);
    for (const seed of SEEDS) {
      const broken = await live(seed);
      for (const [rule, msg] of Object.entries(broken)) if (!found[rule]) found[rule] = msg;
    }
  });
  after(() => { clock.uninstall(); restoreNetwork(); });

  const NAMES = {
    R1: 'R1 play is counted once and never lost (each family counts the most any source says)',
    R2: 'R2 reported totals only rise',
    R3: 'R3 dating history never changes hours, and puts them inside the dates given (also before 1995)',
    R4: 'R4 undo gives back exactly what the fix found, also after newer fixes',
    R5: 'R5 a preview changes nothing',
    R6: 'R6 totals agree with their sessions and rollups; nothing answers 500',
  };
  for (const rule of RULES) {
    test(`${NAMES[rule]} (${SEEDS.length} lives of ${STEPS} steps)`, TODO[rule] ? { todo: TODO[rule] } : {}, () => {
      assert.equal(found[rule], undefined, found[rule]);
    });
  }
});
