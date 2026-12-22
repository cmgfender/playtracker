import assert from 'node:assert/strict';
import test from 'node:test';
import { MIN, minutesByDay } from './helpers/world.js';

process.env.TZ = 'America/New_York';

test('a minute across midnight is split by elapsed seconds', () => {
  const midnight = new Date(2026, 0, 1).getTime();
  const start = midnight - 15000;
  const days = minutesByDay([{ start, end: start + MIN }]);
  assert.deepEqual([...days], [['2025-12-31', 0.25], ['2026-01-01', 0.75]]);
});

test('a play ending exactly at midnight has no time on the following date', () => {
  const end = new Date(2026, 0, 1).getTime();
  assert.deepEqual([...minutesByDay([{ start: end - 2 * MIN, end }])], [['2025-12-31', 2]]);
});

for (const [month, day, date, hours] of [[2, 8, '2026-03-08', 23], [10, 1, '2026-11-01', 25]]) {
  test('a calendar day contains ' + hours + ' hours on ' + date, () => {
    const start = new Date(2026, month, day).getTime();
    const end = new Date(2026, month, day + 1).getTime();
    assert.deepEqual([...minutesByDay([{ start, end }])], [[date, hours * 60]]);
  });
}
