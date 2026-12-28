// A year or a month is said to begin at noon on its 1st. On the morning of that very day the noon is
// still to come: "played in 2027" was refused on January 1, and a month read a time that had not been.
process.env.TZ = 'America/New_York';
import { test, before, after } from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { clock, guardNetwork, restoreNetwork, local, startApp } from './suite/helpers/sessions-stats-harness.js';
import { toTime } from '../src/util.js';
import { readPlaythrough } from '../src/services/playthroughs.js';

const MORNING = local(2027, 1, 1, 9, 30);
const MIDNIGHT = local(2027, 1, 1, 0, 0);
before(() => { guardNetwork(); clock.install(MORNING); });
after(() => { clock.uninstall(); restoreNetwork(); });

test('a past play of the new year is taken on its first morning', async () => {
  const h = await startApp({});
  try {
    const g = await h.post('/games', { title: 'Morning Game', platform: 'pc' });
    const r = await h.call('POST', `/games/${g.id}/playthroughs`, { platform: 'n64', year: 2027, minutes: 60 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const rows = h.db.prepare("SELECT s.window_start a, s.window_end z, s.minutes m FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.game_id = ? AND e.ext_id LIKE 'playthrough:%'").all(g.id);
    assert.equal(rows.reduce((n, x) => n + x.m, 0), 60, 'the hour is dated');
    for (const x of rows) assert.ok(x.a >= MIDNIGHT && x.z <= MORNING, 'this morning, never later than now');
  } finally { await h.close(); }
});

test('a remembered game of the new year is taken on its first morning', async () => {
  const h = await startApp({});
  try {
    const r = await h.call('POST', '/playthroughs/bulk', { remember: true, rows: [{ title: 'Pilotwings 64', platform: 'n64', status: null, year: 2027, minutes: 60, release_on: null, also_on: [] }] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(h.db.prepare("SELECT playtime_min m FROM entries WHERE ext_id LIKE 'playthrough:%'").get().m, 60);
  } finally { await h.close(); }
});

test('any other day, and any other year, still begins at noon on January 1', () => {
  const read = (year, now) => readPlaythrough(null, null, { platform: 'n64', year, minutes: 60 }, { now });
  assert.equal(read(2027, local(2027, 1, 2, 9, 0)).start, local(2027, 1, 1, 12, 0));
  assert.equal(read(2026, MORNING).start, local(2026, 1, 1, 12, 0));
  assert.equal(read(2027, MORNING).start, MIDNIGHT);
  assert.equal(read(2027, MORNING).end, MORNING);
});

test('"today", typed in the morning as noon to 8 PM, holds only what has been', () => {
  const p = readPlaythrough(null, null, { platform: 'n64', first_played_at: new Date(local(2027, 1, 1, 12, 0)).toISOString(), last_played_at: new Date(local(2027, 1, 1, 20, 0)).toISOString(), coarse: true, minutes: 60 }, { now: MORNING });
  assert.deepEqual([p.start, p.end], [MIDNIGHT, MORNING]);
  assert.throws(() => readPlaythrough(null, null, { platform: 'n64', first_played_at: local(2027, 1, 3), last_played_at: local(2027, 1, 3, 20) }, { now: MORNING }), /cannot be in the future/);
});

test('a year or a month in a file is never a time still to come', () => {
  for (const text of ['2027', '2027-01']) for (const span of ['start', 'end', 'mid']) {
    const t = toTime(text, { span });
    assert.ok(t >= MIDNIGHT && t <= MORNING, `${text} ${span}: ${new Date(t)}`);
  }
  assert.equal(toTime('2026', { span: 'start' }), local(2026, 1, 1, 12, 0));
});

test('the period picker sends a stretch that is over', async () => {
  // (the picker lives in a page: only its two date functions are run here)
  const src = fs.readFileSync(new URL('../public/pages/when.js', import.meta.url), 'utf8');
  const body = ['PERIODS = [', 'function periodStart(', 'function readPeriod('].map((k) => { const at = src.indexOf(k); const from = src.lastIndexOf('export', at); return src.slice(from, src.indexOf(k.startsWith('P') ? '];' : '\n}', at) + 2).replace('export ', ''); });
  const readPeriod = new Function(`${body.join('\n')}\nreturn readPeriod;`)();
  const root = (y, p) => ({ querySelector: (q) => ({ '[name=y]': { value: String(y) }, '[name=p]': { value: p }, '[name=span]': { checked: false }, '[name=y2]': { value: '' } })[q] });
  assert.deepEqual(readPeriod(root(2027, 'year')), [MIDNIGHT, MORNING]);
  assert.deepEqual(readPeriod(root(2027, 'm0')), [MIDNIGHT, MORNING]);
  assert.deepEqual(readPeriod(root(2026, 'year')), [local(2026, 1, 1, 12, 0), local(2026, 12, 31, 20, 0)]);
});
