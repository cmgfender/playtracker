// You move a session to another time while the game still runs, or before its last minutes came in.
// The next read used to stretch it from where you put it to the end of the sitting: an evening moved
// to the day before ran on for 24 hours.
process.env.TZ = 'America/New_York';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, guardNetwork, restoreNetwork, local, startApp, MIN, HOUR, DAY } from './suite/helpers/sessions-stats-harness.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { flushRollups } from '../src/services/rollup.js';

const T = local(2026, 11, 3, 18, 0);
before(() => { guardNetwork(); clock.install(T); });
after(() => { clock.uninstall(); restoreNetwork(); });

/** An Xbox account whose game is polled every 5 minutes and read when told to. */
async function xbox() {
  clock.set(T);
  const h = await startApp({});
  const id = Number(h.db.prepare("INSERT INTO accounts(platform, name, created_at) VALUES ('xbox', 'me', ?)").run(T - DAY).lastInsertRowid);
  const account = () => parseAccount(h.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
  const read = (now, total, last) => {
    clock.set(now);
    const a = account();
    applyItems(h.db, a, [{ extId: '7', title: 'Forza', playtimeMin: total, lastPlayedAt: last }], { settings: h.inst.app.settings.all(), now, initial: !a.last_sync_at });
    h.db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(now, id);
    flushRollups(h.db);
  };
  const poll = (from, to, playing = true) => { for (let t = from; t <= to; t += 5 * MIN) { clock.set(t); h.inst.app.sync.applyPresence(account(), playing ? [{ extId: '7', title: 'Forza' }] : [], { intervalSec: 300, now: t }); } };
  const plays = () => h.db.prepare("SELECT id, started_at a, ended_at z, minutes m FROM sessions WHERE kind = 'play' ORDER BY id").all().map((x) => ({ ...x }));
  return { h, read, poll, plays };
}
const span = (s) => [s.a, s.z, s.m];

test('a running session you moved stays where you put it: what comes next is the rest of the sitting', async () => {
  const t = await xbox();
  try {
    t.read(T, 600, T - 3 * DAY);
    t.poll(T + 10 * MIN, T + 70 * MIN); t.read(T + 70 * MIN, 660, T + 70 * MIN);
    const [s] = t.plays();
    assert.equal(s.m, 60);
    const to = [s.a - DAY, s.z - DAY];
    await t.h.patch(`/sessions/${s.id}`, { started_at: to[0], ended_at: to[1] });
    t.poll(T + 75 * MIN, T + 130 * MIN); t.read(T + 130 * MIN, 720, T + 130 * MIN);
    let [moved, rest, ...more] = t.plays();
    assert.deepEqual(span(moved), [...to, 60], 'the times you gave it');
    assert.equal(more.length, 0);
    assert.equal(rest.m, 60);
    assert.ok(Math.abs(rest.a - (T + 70 * MIN)) <= 3 * MIN && Math.abs(rest.z - (T + 130 * MIN)) <= 3 * MIN, 'the hour that followed');
    // the game ends, its last minutes come, and another evening follows
    t.poll(T + 135 * MIN, T + 150 * MIN); t.poll(T + 155 * MIN, T + 155 * MIN, false); t.read(T + 160 * MIN, 740, T + 150 * MIN);
    [moved, rest, ...more] = t.plays();
    assert.deepEqual(span(moved), [...to, 60]);
    assert.equal(more.length, 0);
    assert.equal(rest.m, 80, 'one session, still counting');
    const next = T + DAY + HOUR;
    t.poll(next, next + 30 * MIN); t.poll(next + 35 * MIN, next + 35 * MIN, false); t.read(next + 40 * MIN, 770, next + 30 * MIN);
    const all = t.plays();
    // (a sitting is closed half a poll after its last sighting: two minutes either way)
    assert.deepEqual(all.map((x) => x.m > 82 ? 0 : Math.round(x.m / 10) * 10), [60, 80, 30], 'the next evening is its own');
    assert.ok(all[2].a >= next - MIN);
    assert.equal(t.h.db.prepare('SELECT playtime_min m FROM entries').get().m, 770);
  } finally { await t.h.close(); }
});

test('minutes that come late for a session you moved do not stretch it either', async () => {
  const t = await xbox();
  try {
    t.read(T, 600, T - 3 * DAY);
    t.poll(T + 10 * MIN, T + 100 * MIN); t.poll(T + 105 * MIN, T + 105 * MIN, false);
    t.read(T + 108 * MIN, 670, T + 80 * MIN);
    const [s] = t.plays();
    assert.equal(s.m, 70);
    const to = [s.a - 2 * DAY, s.z - 2 * DAY];
    await t.h.patch(`/sessions/${s.id}`, { started_at: to[0], ended_at: to[1] });
    t.read(T + 125 * MIN, 690, T + 100 * MIN);
    const [moved, rest, ...more] = t.plays();
    assert.deepEqual(span(moved), [...to, 70]);
    assert.equal(more.length, 0);
    assert.equal(rest.m, 20);
    assert.ok(rest.a >= T + 75 * MIN && rest.z <= T + 105 * MIN, 'the end of the evening');
  } finally { await t.h.close(); }
});

test('a session you only corrected by a few minutes goes on as one', async () => {
  const t = await xbox();
  try {
    t.read(T, 600, T - 3 * DAY);
    t.poll(T + 10 * MIN, T + 70 * MIN); t.read(T + 70 * MIN, 660, T + 70 * MIN);
    const [s] = t.plays();
    await t.h.patch(`/sessions/${s.id}`, { started_at: s.a - 10 * MIN, ended_at: s.z });
    t.poll(T + 75 * MIN, T + 130 * MIN); t.read(T + 130 * MIN, 720, T + 130 * MIN);
    const all = t.plays();
    assert.equal(all.length, 1);
    assert.deepEqual([all[0].a, all[0].m], [s.a - 10 * MIN, 120]);
  } finally { await t.h.close(); }
});

for (const shift of [5, 6, 30, 60]) test('move both ends earlier by ' + shift + ' minutes before the next poll', async () => {
  const t = await xbox();
  try {
    t.read(T, 600, T - 3 * DAY);
    t.poll(T + 10 * MIN, T + 70 * MIN); t.read(T + 70 * MIN, 660, T + 70 * MIN);
    const [s] = t.plays();
    const to = [s.a - shift * MIN, s.z - shift * MIN];
    await t.h.patch(`/sessions/${s.id}`, { started_at: to[0], ended_at: to[1], note: 'With Sam' });
    t.poll(T + 75 * MIN, T + 130 * MIN); t.read(T + 130 * MIN, 720, T + 130 * MIN);
    t.poll(T + 135 * MIN, T + 145 * MIN); t.read(T + 145 * MIN, 735, T + 145 * MIN);
    const all = t.plays();
    assert.equal(t.h.db.prepare('SELECT note FROM sessions WHERE id = ?').get(s.id).note, 'With Sam');
    if (shift <= 5) {
      assert.equal(all.length, 1);
      assert.equal(all[0].m, 135);
    } else {
      assert.deepEqual(all.map(span), [[...to, 60], [T + 70 * MIN, T + 145 * MIN, 75]]);
    }
    assert.equal(t.h.db.prepare('SELECT playtime_min m FROM entries').get().m, 735);
  } finally { await t.h.close(); }
});

test('undo a move before the next read and the sitting continues', async () => {
  const t = await xbox();
  try {
    t.read(T, 600, T - 3 * DAY);
    t.poll(T + 10 * MIN, T + 70 * MIN); t.read(T + 70 * MIN, 660, T + 70 * MIN);
    const [s] = t.plays();
    await t.h.patch(`/sessions/${s.id}`, { started_at: s.a - 30 * MIN, ended_at: s.z - 30 * MIN });
    const { items: [change] } = await t.h.get('/changes');
    await t.h.post(`/changes/${change.id}/undo`);
    t.poll(T + 75 * MIN, T + 130 * MIN); t.read(T + 130 * MIN, 720, T + 130 * MIN);
    assert.deepEqual(t.plays().map(span), [[s.a, T + 130 * MIN, 120]]);
  } finally { await t.h.close(); }
});

for (const [name, back, joined] of [['to its own time', 0, true], ['a few minutes off', 3, true], ['only part of the way', -15, false]]) test('moved, then moved back by hand ' + name, async () => {
  const t = await xbox();
  try {
    t.read(T, 600, T - 3 * DAY);
    t.poll(T + 10 * MIN, T + 70 * MIN); t.read(T + 70 * MIN, 660, T + 70 * MIN);
    const [s] = t.plays();
    const move = (by) => t.h.patch(`/sessions/${s.id}`, { started_at: s.a + by * MIN, ended_at: s.z + by * MIN });
    await move(-30); await move(-90); await move(back);
    t.poll(T + 75 * MIN, T + 130 * MIN); t.read(T + 130 * MIN, 720, T + 130 * MIN);
    const all = t.plays();
    assert.deepEqual(all.map((x) => x.m), joined ? [120] : [60, 60]);
    if (!joined) assert.deepEqual(span(all[0]), [s.a + back * MIN, s.z + back * MIN, 60]);
    assert.equal(t.h.db.prepare('SELECT playtime_min m FROM entries').get().m, 720);
  } finally { await t.h.close(); }
});

for (const shift of [6, 15, 30, 60]) test('an overlapping move from the older version survives a new reading, ' + shift + ' minutes', async () => {
  const t = await xbox();
  try {
    t.read(T, 600, T - 3 * DAY);
    t.poll(T + 10 * MIN, T + 70 * MIN); t.read(T + 70 * MIN, 660, T + 70 * MIN);
    const [s] = t.plays();
    const to = [s.a - shift * MIN, s.z - shift * MIN];
    await t.h.patch(`/sessions/${s.id}`, { started_at: to[0], ended_at: to[1], note: 'With Sam' });
    // Older moves stored the intent without a copy of the original clock.
    t.h.db.prepare("UPDATE sessions SET basis = 'moved' WHERE id = ?").run(s.id);
    t.poll(T + 75 * MIN, T + 130 * MIN); t.read(T + 130 * MIN, 720, T + 130 * MIN);
    assert.deepEqual(t.plays().map(span), [[...to, 60], [T + 70 * MIN, T + 130 * MIN, 60]]);
    assert.equal(t.h.db.prepare('SELECT note FROM sessions WHERE id = ?').get(s.id).note, 'With Sam');
    assert.equal(t.h.db.prepare('SELECT playtime_min m FROM entries').get().m, 720);
  } finally { await t.h.close(); }
});
