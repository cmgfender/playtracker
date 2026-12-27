// Long lists kept as columns (services/columns.js) read back exactly as they were put in, and the
// eras found from a month's games kept that way are the ones found from plain objects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Columns } from '../src/services/columns.js';
import { monthGames, segmentEras } from '../src/services/insights.js';

test('columns give back every row, through each growth, with shared texts and fractions', () => {
  const rows = Array.from({ length: 5000 }, (_, i) => ({ id: i * 7, day: `2025-${String((i % 12) + 1).padStart(2, '0')}`, m: i / 3 }));
  const kept = new Columns({ id: 'int', day: 'text', m: 'num' }, rows);
  assert.equal(kept.length, rows.length);
  assert.deepEqual([...kept], rows);
  assert.deepEqual(kept.at(4999), rows[4999]);
  assert.equal(kept.get(17, 'day'), rows[17].day);
  kept.add({ id: 1, day: '2025-03', m: 0.5 });
  assert.deepEqual(kept.at(5000), { id: 1, day: '2025-03', m: 0.5 });
  assert.deepEqual([...kept].slice(0, 5000), rows);
});

test('empty columns are empty, and take rows later', () => {
  const none = new Columns({ m: 'num' });
  assert.equal(none.length, 0);
  assert.deepEqual([...none], []);
  for (let i = 0; i < 40; i++) none.add({ m: i });
  assert.deepEqual([...none].map((r) => r.m), Array.from({ length: 40 }, (_, i) => i));
});

test('a row read is its own: changing it changes nothing kept', () => {
  const kept = new Columns({ m: 'num' }, [{ m: 1 }]);
  kept.at(0).m = 9;
  assert.equal(kept.at(0).m, 1);
});

test('eras are the same from columns as from objects', () => {
  let s = 7; const next = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let round = 0; round < 60; round++) {
    const plain = Array.from({ length: 30 }, (_, i) => ({ month: `${2020 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`,
      games: next() < 0.15 ? [] : Array.from({ length: 1 + Math.floor(next() * 5) }, (_, g) => { const m = next() < 0.1 ? 0 : Math.round(next() * 900) / 3; return { game_id: g + 1, m, e: m / 2 }; }) }));
    const columns = plain.map((x) => { const games = monthGames(); for (const g of x.games) games.add(g); return { month: x.month, games }; });
    assert.deepEqual(segmentEras(columns), segmentEras(plain));
  }
});

test('one field at a time, and two lists as one, give what the rows give', () => {
  const spec = { id: 'int', at: 'num', name: 'text', day: 'text' };
  const a = [{ id: 1, at: 1.5, name: 'x', day: '2020-01' }, { id: 4, at: -2, name: 'y', day: '2020-02' }, { id: 9, at: 0.1, name: 'x', day: '2021-01' }];
  const b = [{ id: 4, at: 7, name: 'z', day: '2020-02' }, { id: 5, at: 8, name: 'x', day: '2026-12' }];
  const [ca, cb] = [new Columns(spec, a), new Columns(spec, b)];
  for (const k of Object.keys(spec)) { const read = ca.field(k); assert.deepEqual(a.map((_, n) => read(n)), a.map((r) => r[k]), k); }
  const both = Columns.merged(ca, cb, [0, 1, ~0, ~1, 2]);
  assert.deepEqual([...both], [a[0], a[1], b[0], b[1], a[2]]);
  both.add({ id: 10, at: 3, name: 'z', day: 'new' });
  assert.deepEqual(both.at(5), { id: 10, at: 3, name: 'z', day: 'new' });
  assert.deepEqual([[...ca], [...cb]], [a, b], 'the two are left as they were');
  assert.deepEqual([...Columns.merged(new Columns(spec), cb, [~1, ~0])], [b[1], b[0]]);
  assert.deepEqual([...Columns.merged(ca, new Columns(spec), [])], []);
});

test('a large game or entry id survives growth and either side of a history merge', () => {
  const small = monthGames(); small.add({ game_id: 1, m: 90, e: 0 });
  const large = monthGames();
  const ids = [1, 2147483647, 2147483648, 4294967297, Number.MAX_SAFE_INTEGER, ...Array.from({ length: 32 }, (_, i) => i + 2)];
  for (const game_id of ids) large.add({ game_id, m: 60, e: 0 });
  assert.deepEqual([...large].map((r) => r.game_id), ids);
  for (const [a, b, order] of [[small, large, [0, ~3]], [large, small, [~0, 3]]]) {
    const both = Columns.merged(a, b, order);
    assert.deepEqual([...both].map((r) => r.game_id), [1, 4294967297]);
  }
  const entry = new Columns({ entry_id: 'int' }, [{ entry_id: 4294967298 }]);
  assert.equal(entry.field('entry_id')(0), 4294967298);
});
