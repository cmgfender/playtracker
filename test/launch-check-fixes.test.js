// Launch check (Dec 17): fixes for the web and data findings. WEB-4 a sort name from Object.prototype,
// WEB-5 formula cells in CSV exports, WEB-6 cover_url schemes, WEB-8 a page address with a dot, A-1 an
// undone dates fix losing a date, SEC-C1 a full token in the URL, D-1 a corrupt kept-answers file.
// (the estimation tests below place play on calendar days: pinned to UTC, as the Xbox suite is,
// so a Mac in New York sees the same days as CI)
import './suite/helpers/xbox-sync-tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clock, local, startApp, guardNetwork, restoreNetwork } from './suite/helpers/sessions-stats-harness.js';
import { Answers } from '../src/services/answers.js';
import { formulaSafe } from '../src/services/importer.js';
import { DatabaseSync } from 'node:sqlite';

let h;
before(async () => { guardNetwork(); clock.install(local(2025, 6, 10, 12)); h = await startApp(); });
after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

test('WEB-4: a sort name that is a property of Object.prototype is just an unknown sort', async () => {
  await h.post('/games', { title: 'Sortable', merge: false });
  const plain = await h.get('/games');
  for (const sort of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    const r = await h.call('GET', `/games?sort=${sort}`);
    assert.equal(r.status, 200, `sort=${sort}`);
    assert.deepEqual(r.body.items.map((g) => g.id), plain.items.map((g) => g.id), `sort=${sort} lists like the default`);
  }
});

test('WEB-5: CSV and Yamtrack exports never start a cell with a formula, and the CSV comes back as it was', async () => {
  const hostile = ['=HYPERLINK("http://evil.invalid","x")', '+1+1', '@SUM(A1)', '-2+3', '\tTabbed'];
  for (const t of hostile) await h.post('/games', { title: t, merge: false });

  const text = async (p) => { const r = await fetch(h.base + '/api/v1' + p); return { status: r.status, text: await r.text() }; };
  const csv = (await text('/export?format=csv')).text;
  const yam = (await text('/export/yamtrack')).text;
  for (const line of [...csv.split('\n'), ...yam.split('\n')].slice(1)) {
    for (const cell of line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)) {
      const v = cell.replace(/^"|"$/g, '');
      assert.ok(!/^[=@\t]|^[-+](?![\d.,\s]|$)/.test(v), `a formula-like cell was written: ${JSON.stringify(cell)}`);
    }
  }
  assert.ok(csv.includes(`"'=HYPERLINK`), 'the formula is kept as text with a leading apostrophe');
  assert.ok(csv.includes(`"'-2+3"`), 'a sign that does not start a plain number is a formula, marked');
  for (const n of ['-5', '+5', '-12.5', '-1,5', '0', '2024-01-02']) assert.equal(formulaSafe(n), n, `${n} is left alone`);
  for (const f of ['-2+3', '+A1', '=1', '@SUM(A1)', '-Minus', '\tTab']) assert.equal(formulaSafe(f), `'${f}`, `${f} is marked`);
  // the round trip gives the titles back without the apostrophe
  const fresh = await startApp();
  try {
    await fresh.post('/import', { csv });
    const titles = (await fresh.get('/games')).items.map((g) => g.title);
    // (parseCsv trims cells, so the tab-led title comes back without its tab, as before)
    for (const t of hostile.filter((x) => !x.startsWith('\t'))) assert.ok(titles.includes(t), `title came back: ${JSON.stringify(t)} in ${JSON.stringify(titles)}`);
  } finally { await fresh.close(); }
});

test('WEB-6: cover_url takes web addresses and inline images only', async () => {
  const g = await h.post('/games', { title: 'Covered', merge: false, cover_url: 'https://example.invalid/a.png' });
  assert.equal(g.cover_url, 'https://example.invalid/a.png');
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'vbscript:x', 'data:text/html,hi']) {
    assert.equal((await h.call('POST', '/games', { title: 'Bad cover', merge: false, cover_url: bad })).status, 400, bad);
    assert.equal((await h.call('PATCH', `/games/${g.id}`, { cover_url: bad })).status, 400, `patch ${bad}`);
  }
  assert.equal((await h.call('PATCH', `/games/${g.id}`, { cover_url: 'data:image/png;base64,iVBORw0KGgo=' })).status, 200);
  assert.equal((await h.call('PATCH', `/games/${g.id}`, { cover_url: null })).status, 200);
});

test('A-1: undoing a dates fix puts every date back, not only the ones in order with the fixed values', async () => {
  const g = await h.post('/games', { title: 'Dated', merge: false });
  await h.patch(`/games/${g.id}/dates`, { started_on: '2024-01-02' });
  await h.patch(`/games/${g.id}/dates`, { started_on: null, beaten_on: '2019' });
  const now = await h.get(`/games/${g.id}`);
  assert.equal(now.dates?.started?.on ?? null, null, 'the fix cleared the start');
  assert.equal(now.dates?.beaten?.on, '2019', 'the fix set beaten');
  const changes = await h.get('/changes');
  const fix = changes.items.find((c) => c.can_undo && c.kind === 'dates' && c.games?.some((x) => x.id === g.id));
  assert.ok(fix, `a dates fix to undo in ${JSON.stringify(changes.items.slice(0, 3))}`);
  assert.equal((await h.call('POST', `/changes/${fix.id}/undo`)).status, 200);
  const back = await h.get(`/games/${g.id}`);
  assert.equal(back.dates?.started?.on, '2024-01-02', 'started came back');
  assert.equal(back.dates?.beaten?.on ?? null, null, 'beaten is empty again');
});

test('D-1: a kept-answers file that is not a database is started afresh, not failed at every launch', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-answers-'));
  const file = path.join(dir, 'answers.db');
  fs.writeFileSync(file, Buffer.from('this is not a sqlite database, just junk bytes that fill the header'.repeat(3)));
  const db = new DatabaseSync(':memory:');
  try {
    const a = new Answers({ db, file, code: 'test-code', DatabaseSync });
    assert.equal(a.ok, true, 'the side file was replaced and opened');
    assert.equal(a.reset, true);
    assert.ok(fs.statSync(file).size < 100 || fs.readFileSync(file).subarray(0, 15).toString() === 'SQLite format 3', 'a real database now');
    const b = new Answers({ db, file, code: 'test-code', DatabaseSync });
    assert.equal(b.ok, true);
    assert.notEqual(b.reset, true, 'the second launch opens it as it is');
    a.store?.close?.(); b.store?.close?.();
  } finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- the history estimation engine (launch check A, E-5 / E-6 / E-7) ----------
import { inferHistory, allocate } from '../src/services/inference.js';
const P = (s) => Date.parse(s);
const DAY_MS = 86_400_000;
const covers = (r, t) => r.chunks.some((c) => c.start <= t && c.end >= t);
const placed = (r) => r.chunks.reduce((a, c) => a + c.minutes, 0);

test('E-5: with a recent-play counter, the older history ends the day before its days, not at an old unlock', () => {
  // Steam game played this week (counter 200), 3,000 lifetime minutes, one unlock in May 2022
  const T = P('2025-06-01T16:00Z');
  const r = inferHistory({ minutes: 3000, trackingStart: T, lastPlayedAt: T - DAY_MS, recent: { minutes: 200, days: 14 }, anchors: [P('2022-05-10T20:00Z')] }, { maxPerDay: 600 });
  assert.equal(r.undated, 0);
  assert.equal(placed(r), 3000);
  const history = r.chunks.filter((c) => c.why === 'history');
  const lastHistory = Math.max(...history.map((c) => c.end));
  assert.ok(lastHistory > P('2025-01-01T00:00Z'), `the older history runs up to the counter's days, not ${new Date(lastHistory).toISOString()}`);
  assert.ok(lastHistory < T - 14 * DAY_MS, 'and never into them');
  assert.ok(covers(r, P('2022-05-10T20:00Z')), 'the unlock day is played');
  const may2022 = history.filter((c) => c.start < P('2022-05-12T00:00Z')).reduce((a, c) => a + c.minutes, 0);
  assert.ok(may2022 < 1000, `the five days before the unlock no longer hold the bulk (${may2022} min)`);
  // the same title without the counter dates the same span
  const r2 = inferHistory({ minutes: 3000, trackingStart: T, lastPlayedAt: T - DAY_MS, anchors: [P('2022-05-10T20:00Z')] }, { maxPerDay: 600 });
  assert.equal(new Date(r2.window[0]).toISOString().slice(0, 10), new Date(r.window[0]).toISOString().slice(0, 10));
});

test('E-6: play that does not fit its unlock days widens the window by the shortfall only, and more hours never start later', () => {
  const anchors = ['2025-03-20T05:43Z', '2025-03-20T06:08Z', '2025-03-20T06:38Z', '2025-03-20T10:16Z', '2025-03-20T12:27Z', '2025-03-20T14:43Z', '2025-03-20T16:44Z', '2025-03-20T19:00Z', '2025-03-20T21:24Z', '2025-03-21T00:50Z', '2025-03-21T02:28Z', '2025-03-21T04:00Z', '2025-03-21T05:10Z'].map(P);
  const base = { trackingStart: P('2025-03-23T23:20Z'), lastPlayedAt: P('2025-03-21T05:20Z'), anchors, releaseAt: P('2024-12-31T00:00Z') };
  const day = (t) => new Date(t).toISOString().slice(0, 10);
  const starts = [];
  for (const minutes of [900, 1007, 1100, 1500, 2014]) {
    const r = inferHistory({ ...base, minutes }, { maxPerDay: 600 });
    assert.equal(r.undated, 0, `${minutes} min all dated`);
    assert.equal(placed(r), minutes);
    starts.push(r.window[0]);
    const onUnlockDays = r.chunks.filter((c) => c.end >= P('2025-03-20T00:00Z')).reduce((a, c) => a + c.minutes, 0);
    assert.ok(onUnlockDays >= Math.min(minutes, 900) - 1, `${minutes} min: the unlock days stay full (${onUnlockDays} min on them)`);
  }
  assert.equal(day(starts[0]), '2025-03-20', '900 min fit the two unlock days');
  assert.equal(day(starts[1]), '2025-03-19', '87 min over take one day before, not a week');
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] <= starts[i - 1], `more hours never start later (${day(starts[i - 1])} -> ${day(starts[i])})`);
});

test('E-7: every unlock day gets at least the minimum sitting, however little was played in all', () => {
  const anchors = ['2023-01-13T18:09Z', '2023-02-10T06:05Z', '2023-05-19T07:27Z', '2023-09-19T09:28Z', '2023-12-07T13:37Z', '2024-01-15T09:05Z', '2024-02-13T04:58Z'].map(P);
  for (const minutes of [120, 305, 1200]) {
    const r = inferHistory({ minutes, trackingStart: P('2024-12-14T22:33Z'), lastPlayedAt: P('2024-02-16T22:33Z'), anchors }, { maxPerDay: 600 });
    assert.equal(r.undated, 0);
    assert.equal(placed(r), minutes);
    const missed = anchors.filter((a) => !covers(r, a));
    assert.deepEqual(missed, [], `${minutes} min: unlock days without play`);
  }
  // an unlock inside the recent-play counter's days is played that day too
  const T = P('2025-06-01T16:00Z');
  const unlock = T - 9 * DAY_MS;
  const r = inferHistory({ minutes: 40, trackingStart: T, lastPlayedAt: T - DAY_MS, recent: { minutes: 40, days: 14 }, anchors: [unlock] }, { maxPerDay: 600 });
  assert.ok(covers(r, unlock), 'the unlock day inside the counter window is played');
  // allocate: floors come first, within the day's room, and the rest is spread as usual
  const a = allocate(100, [1, 1, 1, 1], { cap: [600, 600, 10, 600], minDay: 15, floors: [0, 15, 15, 0] });
  assert.ok(a[1] >= 15 && a[2] === 10, `a floored day has its sitting, no more than its room (${a})`);
  assert.equal(Math.round(a.reduce((x, y) => x + y, 0)), 100);
  assert.deepEqual(allocate(10, [1, 1], { cap: 600, minDay: 15, floors: [15, 15] }).reduce((x, y) => x + y, 0), 10, 'too little for every floor: placed as before');
});
