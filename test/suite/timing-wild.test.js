// The timing engine against wild play: any hour, a minute to a 40-hour marathon, Steam, PlayStation,
// Xbox and Nintendo each reporting the way they do, read hourly, at 4 AM, from a phone opened
// whenever, in time zones with half-hour offsets, 30-minute clock changes and a date line jump.
// helpers/timing-wild.js makes the worlds and checks them; here they run in a process per zone
// (a time zone is fixed when a process starts). More: WILD_N=200 node --test test/suite/timing-wild.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RUNNER = fileURLToPath(new URL('./helpers/timing-wild.js', import.meta.url));
const MORE = Number(process.env.WILD_N || 0);

function run(tz, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--no-warnings', RUNNER], { env: { ...process.env, TZ: tz, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', () => {
      try { resolve(JSON.parse(out.trim().split('\n').at(-1))); } catch { reject(new Error(`the runner in ${tz} gave no result: ${err.slice(-2000) || out.slice(-500)}`)); }
    });
  });
}

describe('wild timing worlds', { concurrency: 4 }, () => {
// Worlds that each broke a rule before it was fixed (New York):
//  3, 13, 15  a total of 36 hours after a day's gap became one "session" of 25 hours holding 36
//  4          a one-minute launch, then the next sitting read as "days without a sync"
//  5, 12, 30  a session timed by inference over one presence watched, or over the next game's launch
//  7, 45, 94, 95  more than 24 hours of one account's play on one date
//  19         a 29-hour sitting, its launch seen running, smeared over two days
//  20         404 minutes in a one-minute window
//  42, 74     an earlier guess left standing over a later, certain session
//  97         more minutes reported than the hours between two reads hold: the rest is undated
test('worlds that each broke a rule once stay sound', { timeout: 600_000 }, async () => {
  const res = await run('America/New_York', { WILD_SEEDS: '3,4,5,7,12,13,15,19,20,30,42,45,74,94,95,97' });
  assert.deepEqual(res.violations, []);
});

const ZONES = [
  ['Australia/Lord_Howe', 'a 30-minute clock change'],
  ['Asia/Kathmandu', 'UTC+5:45'],
  ['Pacific/Chatham', 'UTC+12:45 with clock changes'],
  ['Pacific/Kiritimati', 'UTC+14'],
  ['Etc/GMT+12', 'UTC-12'],
  ['America/Santiago', 'clock changes at midnight, southern seasons'],
  ['Europe/London', 'clock changes at 1 AM'],
  ['UTC', 'a server left on UTC'],
];
ZONES.forEach(([tz, what], i) => {
  test(`four worlds in ${tz} (${what}): every read leaves the library sound`, { timeout: 900_000 }, async () => {
    const res = await run(tz, { WILD_FROM: String(1 + i * 6), WILD_N: String(MORE || 4) });
    assert.deepEqual(res.violations, []);
  });
});

for (const tz of ['America/New_York', 'Pacific/Apia']) {
  test(`bad days in ${tz}: empty stats, totals going down, clocks set wrong, stamps in the future, titles missing from a reply`, { timeout: 900_000 }, async () => {
    const res = await run(tz, { WILD_CHAOS: '1', WILD_FROM: '200', WILD_N: String(MORE || 6) });
    assert.deepEqual(res.violations, []);
  });
}

// 514, 517: 138 hours reported at once for a two-day gap put a window's start in 1899.
test('bad days that once put a session before 1900 (Lord Howe)', { timeout: 600_000 }, async () => {
  const res = await run('Australia/Lord_Howe', { WILD_CHAOS: '1', WILD_SEEDS: '514,517' });
  assert.deepEqual(res.violations, []);
});
});
