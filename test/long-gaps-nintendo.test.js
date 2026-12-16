// Nintendo and days without a sync: its play history dates the minutes of each of its last 7 days
// (recentPlayHistories). After a gap those days are placed as Nintendo says; only the rest of the
// lump, from before them, is a guess.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { tx } from '../src/db.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { parsePlayHistory } from '../src/providers/nintendo.js';
import { whichDays, answerWhichDays } from '../src/services/gaps.js';
import { flushRollups } from '../src/services/rollup.js';

const DAY = 86_400_000;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const key = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('parsePlayHistory keeps the minutes of each recent day', () => {
  const items = parsePlayHistory({
    playHistories: [{ titleId: '0100A', titleName: 'Mario', totalPlayedMinutes: 900, firstPlayedAt: '2026-01-01T10:00:00Z', lastPlayedAt: '2026-10-10T20:00:00Z' }],
    recentPlayHistories: [
      { playedDate: '2026-10-04', dailyPlayHistories: [] },
      { playedDate: '2026-10-08', dailyPlayHistories: [{ titleId: '0100A', totalPlayedMinutes: 45 }] },
      { playedDate: '2026-10-10', dailyPlayHistories: [{ titleId: '0100a', totalPlayedMinutes: 90 }] },
    ],
  }, Date.parse('2026-10-11T12:00:00Z'));
  assert.deepEqual(items[0].recentByDay, [{ day: '2026-10-08', minutes: 45 }, { day: '2026-10-10', minutes: 90 }]);
  assert.equal(items[0].recentFrom, '2026-10-04');
});

test('two weeks away: the last 7 days exactly as Nintendo dates them, the rest before them', () => {
  const a = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  try {
    const d = a.app.db;
    const settings = a.app.settings.all();
    const t0 = new Date(2026, 9, 1, 9).getTime();
    d.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('nintendo', 'Switch', '{}', 1, ?)").run(t0 - 30 * DAY);
    const ac = () => parseAccount(d.prepare('SELECT * FROM accounts WHERE id = 1').get());
    tx(d, () => applyItems(d, ac(), [{ extId: '0100A', title: 'Mario', playtimeMin: 1000, lastPlayedAt: t0 - 5 * DAY, meta: { played_days: 40 } }], { settings, now: t0, initial: true }));
    d.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = 1').run(t0);
    const now = new Date(2026, 9, 15, 9).getTime();
    const day = (n) => new Date(2026, 9, n).getTime();
    // played Oct 3 and 5 (before Nintendo's last 7 days: 60 + 60), then Oct 9 (30) and Oct 13 (90)
    const recentByDay = [{ day: key(day(9)), minutes: 30 }, { day: key(day(13)), minutes: 90 }];
    tx(d, () => applyItems(d, ac(), [{ extId: '0100A', title: 'Mario', playtimeMin: 1240, recentMin: 120, recentWindowDays: 7, recentByDay, recentFrom: key(day(8)),
      lastPlayedAt: new Date(2026, 9, 13, 21).getTime(), meta: { played_days: 44 } }], { settings, now, syncId: null }));
    flushRollups(d);
    const byDay = Object.fromEntries(d.prepare('SELECT day, ROUND(SUM(minutes)) m FROM play_days WHERE estimated = 0 GROUP BY day').all().map((r) => [r.day, r.m]));
    assert.equal(byDay[key(day(9))], 30, JSON.stringify(byDay));
    assert.equal(byDay[key(day(13))], 90);
    const before = Object.entries(byDay).filter(([k]) => k < key(day(8)));
    assert.equal(before.reduce((x, [, m]) => x + m, 0), 120, 'the rest is from before the 7 days');
    assert.equal(before.length, 2, 'on as many days as Nintendo counted (4 played days, 2 of them dated)');
    assert.equal(Object.keys(byDay).filter((k) => k >= key(day(8))).length, 2, 'no other recent day');
    const [question] = whichDays(d, { all: true });
    assert.equal(question.minutes, 120, 'ask about only the undated minutes');
    assert.ok(question.days.every(x => x.day < key(day(8))), 'leave the dated week alone');
    tx(d, () => answerWhichDays(d, question.key, { days: { [key(day(3))]: 60, [key(day(5))]: 60 } }));
    flushRollups(d);
    const corrected = Object.fromEntries(d.prepare('SELECT day, ROUND(SUM(minutes)) m FROM play_days WHERE estimated = 0 GROUP BY day').all().map(r => [r.day, r.m]));
    assert.deepEqual(corrected, { [key(day(3))]: 60, [key(day(5))]: 60, [key(day(9))]: 30, [key(day(13))]: 90 });
    assert.deepEqual(whichDays(d, { all: true }), []);
  } finally { a.close(); }
});

test('Every minute reported by day means there is nothing to guess on return', () => {
  const a = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  try {
    const d = a.app.db;
    const settings = a.app.settings.all();
    const at = n => new Date(2026, 9, n, 12).getTime();
    d.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('nintendo', 'Switch', '{}', 1, ?)").run(at(1));
    const sync = (now, data, initial) => {
      const account = parseAccount(d.prepare('SELECT * FROM accounts WHERE id=1').get());
      const item = { extId: '0100A', title: 'Mario', ...data };
      tx(d, () => applyItems(d, account, [item], { settings, now, initial }));
      d.prepare('UPDATE accounts SET last_sync_at=? WHERE id=1').run(now);
    };
    sync(at(3), { playtimeMin: 100, lastPlayedAt: at(1) }, true);
    const recentByDay = [{ day: key(at(5)), minutes: 60 }, { day: key(at(7)), minutes: 45 }];
    sync(at(9), { playtimeMin: 205, recentMin: 105, recentWindowDays: 7, recentByDay,
      recentFrom: key(at(3)), lastPlayedAt: at(7) }, false);
    flushRollups(d);
    assert.deepEqual(whichDays(d, { all: true }), []);
    const days = d.prepare('SELECT day, ROUND(SUM(minutes)) minutes FROM play_days WHERE estimated=0 GROUP BY day ORDER BY day').all();
    assert.deepEqual(days.map(x => ({ ...x })), recentByDay);
  } finally { a.close(); }
});
