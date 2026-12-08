// How a game's running total is laid out (public/curve-spans.js): months with play keep a slot,
// a long pause is one break, the quiet months since the last play are one tail, and a lead month
// starts the curve at 0. Built for games played long ago: fourteen idle years must not be the chart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curveColumns, monthColumns, prevMonth, spanWords } from '../public/curve-spans.js';

/** A monthly series from `from` ("YYYY-MM"), one letter a month: # play, u an unlock only, . nothing. */
function series(from, pattern) {
  let [y, m] = from.split('-').map(Number);
  let cum = 0;
  return [...pattern].map((c) => {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (++m > 12) { m = 1; y++; }
    const minutes = c === '#' ? 600 : 0;
    cum += minutes;
    return { key, minutes, unlocked: c === 'u' ? 1 : 0, cumulative_tracked: 0, cumulative_estimated: cum };
  });
}
const shape = (cols) => cols.map((c) => (c.kind === 'month' ? (c.s.minutes || c.s.unlocked ? '#' : '.') : c.kind === 'gap' ? `[${c.months}]` : c.kind === 'tail' ? `>${c.months}` : '0')).join('');

test('played for seven months in 2011-2012, quiet for fourteen years: the seven months and a tail', () => {
  const s = series('2011-11', `#######${'.'.repeat(174)}`);
  const cols = curveColumns(s);
  assert.equal(shape(cols), '0#######>174');
  assert.equal(cols[0].key, '2011-10', 'the lead month is the one before the first');
  const tail = cols.at(-1);
  assert.deepEqual([tail.from, tail.to, tail.since.key], ['2012-06', s.at(-1).key, '2012-05']);
});

test('a play, a long pause, a return: one break between them; short pauses keep their months', () => {
  assert.equal(shape(curveColumns(series('2011-04', `##${'.'.repeat(160)}##..#`))), '0##[160]##..#');
  assert.equal(shape(curveColumns(series('2024-01', '###.....###'))), '0###.....###', 'five quiet months are not a break');
  assert.equal(shape(curveColumns(series('2024-01', '###......###'))), '0###[6]###', 'six are');
  const cols = curveColumns(series('2024-01', '##......##'));
  assert.equal(cols.find((c) => c.kind === 'month' && c.after_gap).s.key, '2024-09', 'the first month after a break is marked');
});

test('a game played now has no tail; two quiet months are still months; an unlock counts as activity', () => {
  assert.equal(shape(curveColumns(series('2026-01', '####.#'))), '0####.#');
  assert.equal(shape(curveColumns(series('2026-01', '####..'))), '0####..');
  assert.equal(shape(curveColumns(series('2026-01', '####...'))), '0####>3');
  assert.equal(shape(curveColumns(series('2010-01', `u${'.'.repeat(10)}#`))), '0#[10]#');
});

test('only this month, or nothing at all', () => {
  assert.equal(shape(curveColumns(series('2026-12', '#'))), '0#');
  assert.equal(shape(curveColumns(series('2026-10', '...'))), '...', 'no play: the months as they are, no lead');
  assert.deepEqual(curveColumns([]), []);
});

test('by month: the latest months up to the last play, each long pause one empty column', () => {
  const cols = monthColumns(series('2011-04', `##${'.'.repeat(160)}##.#${'.'.repeat(20)}`));
  assert.deepEqual(cols.map((c) => (c.kind === 'gap' ? `[${c.months}]` : c.s.key)), ['2011-04', '2011-05', '[160]', '2024-10', '2024-11', '2024-12', '2025-01']);
  assert.equal(monthColumns(series('2020-01', '#'.repeat(50))).length, 36);
});

test('words and months', () => {
  assert.equal(prevMonth('2012-01'), '2011-12');
  assert.equal(prevMonth('2012-10'), '2012-09');
  assert.deepEqual([spanWords(1), spanWords(8), spanWords(12), spanWords(174), spanWords(8, { short: true }), spanWords(174, { short: true })],
    ['1 month', '8 months', '1 year', '14 years', '8 mo', '14 yrs']);
});
