// Platforms at their worst: a counter that empties, falls and climbs back in steps, a game played
// while the server was off, a total that grows by a minute long after. The total must be the
// platform's again, and no two games may share the same hours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { Settings } from '../src/services/settings.js';
import { flushRollups } from '../src/services/rollup.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 8, 20, 12);
const plain = (rows) => rows.map((r) => ({ ...r }));

function world(t, platform) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const settings = new Settings(db).all();
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at) VALUES (?, 'Test', ?)").run(platform, T0 - DAY).lastInsertRowid);
  db.prepare("INSERT INTO syncs(account_id, trigger, started_at) VALUES (?, 'manual', ?)").run(id, T0);
  const entry = (ext = '1') => db.prepare('SELECT * FROM entries WHERE account_id = ? AND ext_id = ?').get(id, ext);
  const sync = (now, items) => {
    const account = parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
    applyItems(db, account, items.map((it) => ({ title: `Game ${it.extId}`, ...it })), { settings, now, initial: !account.last_sync_at });
    db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(now, id);
    for (const e of db.prepare('SELECT id, title, playtime_min p, (SELECT COALESCE(SUM(minutes), 0) FROM sessions WHERE entry_id = entries.id) s FROM entries').all()) assert.equal(e.s, e.p, `${e.title}: its sessions add up to its total`);
  };
  /** One reading a day of game 1: [total, days after T0 it was last played]. */
  const days = (readings) => readings.map(([playtimeMin, played = -5], i) => { sync(T0 + i * DAY, [{ extId: '1', playtimeMin, lastPlayedAt: T0 + played * DAY - HOUR }]); return entry().playtime_min; });
  const saw = (ext, from, to) => db.prepare('INSERT INTO presence(account_id, ext_id, title, started_at, last_seen_at, ended_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, ext, `Game ${ext}`, from, to - 2 * MIN, to);
  const plays = () => plain(db.prepare("SELECT s.*, e.ext_id FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.kind = 'play' ORDER BY s.id").all());
  return { db, sync, days, entry, saw, plays };
}

for (const platform of ['steam', 'psn', 'xbox', 'nintendo']) {
  test(`${platform}: one empty answer, then a total a little under the old one, never doubles the hours`, (t) => {
    const { days } = world(t, platform);
    assert.deepEqual(days([[1831], [0], [1771], [1801], [1801], [1831], [1831]]), Array(7).fill(1831));
  });

  test(`${platform}: the same while the game is played, and the play still counts`, (t) => {
    const { days } = world(t, platform);
    const totals = days([[1831], [0], [1771], [1771, 3], [1801, 4], [1861, 5], [1891, 6]]);
    assert.ok(totals.at(-1) <= 1831 + 60 + 60 + 1, `${totals}`);
    assert.ok(totals.every((x, i) => i === 0 || x >= totals[i - 1]), `${totals}`);
  });

  test(`${platform}: a counter down for good at zero that returns short of its old total closes the gap instead`, (t) => {
    const { days } = world(t, platform);
    const totals = days([[1831], [0], [0], [0], [0], [900], [1700], [1831], [1831], [1890, 9]]);
    assert.deepEqual(totals.slice(0, 9), Array(9).fill(1831));
    assert.equal(totals.at(-1), 1890, 'and then counts on from it');
  });

  test(`${platform}: a corrected total that comes back in steps adds nothing without play`, (t) => {
    const { days } = world(t, platform);
    assert.deepEqual(days([[3331], [3231], [3231], [3271], [3326], [3331], [3331], [3361, 8]]), [...Array(7).fill(3331), 3361]);
  });

  test(`${platform}: a counter that really starts over still counts what is played on it`, (t) => {
    const { days } = world(t, platform);
    const totals = days([[600], [10, 1], [40, 2], [100, 3], [160, 4], [220, 5]]);
    assert.equal(totals.at(-1), 600 + 210);
  });
}

test('Xbox: play while the server was off is never laid over another game’s evening', (t) => {
  const { sync, saw, plays, entry } = world(t, 'xbox');
  const at = (h, m = 0) => T0 + (h * 60 + m) * MIN;
  sync(at(0), [{ extId: '1', playtimeMin: 600, lastPlayedAt: at(-30) }, { extId: '2', playtimeMin: 60, lastPlayedAt: at(-50) }]);
  // game 1 from hour 1 to 12 with nobody looking and Xbox giving no total for it; game 2 watched
  // 14:00-15:00; then game 1 again, watched 16:00-20:00
  saw('2', at(14), at(15));
  sync(at(15, 12), [{ extId: '1', playtimeMin: undefined, lastPlayedAt: at(12) }, { extId: '2', playtimeMin: 120, lastPlayedAt: at(15) }]);
  saw('1', at(16), at(20));
  sync(at(20, 12), [{ extId: '1', playtimeMin: 600 + 660 + 240, lastPlayedAt: at(20) }, { extId: '2', playtimeMin: 120, lastPlayedAt: at(15) }]);
  assert.equal(entry('1').playtime_min, 1500, 'every minute counts');
  const timed = plays().filter((s) => s.started_at != null).sort((a, b) => a.started_at - b.started_at);
  for (let i = 1; i < timed.length; i++) assert.ok(timed[i].started_at >= timed[i - 1].ended_at - MIN, `sessions overlap: ${JSON.stringify(timed.map((s) => [s.ext_id, (s.started_at - T0) / HOUR, (s.ended_at - T0) / HOUR, s.minutes]))}`);
  const evening = timed.find((s) => s.ext_id === '1');
  assert.ok(evening.started_at >= at(15) - MIN && evening.ended_at <= at(20) + 5 * MIN, 'what was watched keeps its hours');
});

test('Xbox: two games watched in one stretch and read together keep their own hours, whichever is read first', (t) => {
  for (const order of [['1', '2'], ['2', '1']]) {
    const { sync, saw, plays } = world(t, 'xbox');
    const at = (h, m = 0) => T0 + (h * 60 + m) * MIN;
    const say = (h, one, two) => sync(at(h), order.map((extId) => ({ extId, playtimeMin: extId === '1' ? one : two, lastPlayedAt: at(h) - 12 * MIN })));
    say(0, 600, 60);
    // game 1 from hour 1 to 7 unseen, then game 2 watched 9:23-9:33 and game 1 again 9:38-16:13
    saw('2', at(9, 23), at(9, 33));
    saw('1', at(9, 38), at(16, 13));
    say(17, 600 + 360 + 395, 70);
    const timed = plays().filter((s) => s.started_at != null).sort((a, b) => a.started_at - b.started_at);
    for (let i = 1; i < timed.length; i++) assert.ok(timed[i].started_at >= timed[i - 1].ended_at - MIN, `${order}: ${JSON.stringify(timed.map((s) => [s.ext_id, (s.started_at - T0) / HOUR, (s.ended_at - T0) / HOUR, s.minutes]))}`);
  }
});

test('Steam: a game relaunched before the sync keeps the hours it was watched for each time', (t) => {
  const { db, sync, saw, plays } = world(t, 'steam');
  const at = (m) => T0 + m * MIN;
  sync(at(0), [{ extId: '1', playtimeMin: 600, lastPlayedAt: at(-3000) }]);
  // played 0:03-0:53 unseen, started again at 0:55 and still running at the 1:00 check
  const open = Number(db.prepare("INSERT INTO presence(account_id, ext_id, title, started_at, last_seen_at) VALUES (1, '1', 'Game 1', ?, ?)").run(at(50), at(60)).lastInsertRowid);
  sync(at(60), [{ extId: '1', playtimeMin: 650, lastPlayedAt: at(49) }]);
  assert.equal(db.prepare('SELECT session_id FROM presence WHERE id = ?').get(open).session_id, null, 'the running game is nobody’s session yet');
  db.prepare('UPDATE presence SET last_seen_at = ?, ended_at = ? WHERE id = ?').run(at(170), at(171), open);
  sync(at(180), [{ extId: '1', playtimeMin: 770, lastPlayedAt: at(49) }]);
  void saw;
  const last = plays().at(-1);
  assert.equal(last.confidence, 'exact');
  assert.ok(Math.abs(last.started_at - at(50)) <= 3 * MIN && Math.abs(last.ended_at - at(171)) <= 3 * MIN, JSON.stringify(last));
});

test('a minute that arrives later never gives an undated play an end without a start', (t) => {
  const { sync, plays } = world(t, 'steam');
  sync(T0, [{ extId: '1', playtimeMin: 600, lastPlayedAt: T0 - 9 * DAY }]);
  // (new after tracking began, so play that does not fit joins its latest session)
  sync(T0 + 2 * DAY, [{ extId: '1', playtimeMin: 600, lastPlayedAt: T0 - 9 * DAY }, { extId: '2', playtimeMin: 100, lastPlayedAt: null, recentMin: 100 }]);
  sync(T0 + 8 * DAY, [{ extId: '1', playtimeMin: 600, lastPlayedAt: T0 - 9 * DAY }, { extId: '2', playtimeMin: 500, lastPlayedAt: null, recentMin: 500 }]);
  // Steam's two-week counter leaves room for 90 of the next 100 minutes: the other 10 are older
  sync(T0 + 13 * DAY, [{ extId: '1', playtimeMin: 600, lastPlayedAt: T0 - 9 * DAY }, { extId: '2', playtimeMin: 600, lastPlayedAt: null, recentMin: 590 }]);
  assert.ok(plays().some((s) => s.started_at == null), 'days without a clock');
  for (const s of plays()) assert.equal(s.started_at == null, s.ended_at == null, JSON.stringify(s));
});

for (const platform of ['nintendo', 'psn', 'xbox']) {
  test(`${platform}: days without a sync whose last play ended seconds after they began lose no minutes`, (t) => {
    const { db, sync, entry } = world(t, platform);
    const lag = { nintendo: 60, psn: 15, xbox: 10 }[platform] * MIN;
    sync(T0, [{ extId: '1', playtimeMin: 600, lastPlayedAt: T0 - 9 * DAY }]);
    sync(T0 + 4 * DAY, [{ extId: '1', playtimeMin: 751, lastPlayedAt: T0 - lag + 23_000 }]);
    assert.equal(entry().playtime_min, 751);
    const s = plain(db.prepare("SELECT * FROM sessions WHERE entry_id = ? AND kind = 'play'").all(entry().id));
    // (an Xbox counter runs during play, so no sitting of 151 minutes ends there: most of it is undated)
    if (platform !== 'xbox') assert.equal(s.reduce((a, r) => a + r.minutes, 0), 151);
    assert.ok(s.length && s.every((r) => (r.ended_at ?? r.window_end) <= T0 + HOUR), 'on the evening it was played, not in the days after');
  });
}

test('a new game played for a day and a half, read half a minute off the hour, adds up to the minute', (t) => {
  const { sync, entry, plays } = world(t, 'nintendo');
  const now = T0 + DAY - 30_000;
  sync(T0, [{ extId: '1', playtimeMin: 600, lastPlayedAt: T0 - 9 * DAY }]);
  sync(now, [{ extId: '1', playtimeMin: 600, lastPlayedAt: T0 - 9 * DAY }, { extId: '2', playtimeMin: 1805, firstPlayedAt: T0 - DAY, lastPlayedAt: now - HOUR, recentMin: 1805, recentWindowDays: 7 }]);
  assert.equal(entry('2').playtime_min, 1805);
  assert.ok(Number.isInteger(entry('2').baseline_min), `history of ${entry('2').baseline_min} minutes`);
  assert.ok(plays().length);
});

test('a total 60 times too high (seconds for minutes) never makes one sitting of 88 days', (t) => {
  const { db, sync, plays } = world(t, 'psn');
  const old = { extId: '1', playtimeMin: 600, lastPlayedAt: T0 - 9 * DAY, playCount: 9 };
  sync(T0, [old]);
  sync(T0 + DAY, [old, { extId: '2', playtimeMin: 120, playCount: 1, firstPlayedAt: T0 + DAY - 5 * HOUR, lastPlayedAt: T0 + DAY - 3 * HOUR }]);
  sync(T0 + 2 * DAY, [old, { extId: '2', playtimeMin: 2280 * 60, playCount: 2, firstPlayedAt: T0 + DAY - 5 * HOUR, lastPlayedAt: T0 + 2 * DAY - 3 * HOUR }]);
  assert.ok(plays().every((s) => s.minutes <= 3 * DAY / MIN), `${Math.max(...plays().map((s) => s.minutes))} minutes in one session, over the months before the game was yours`);
  flushRollups(db);
  for (const d of db.prepare('SELECT day, SUM(minutes) m FROM play_days GROUP BY day').all()) assert.ok(d.m <= 1440, `${d.m} minutes on ${d.day}`);
});
