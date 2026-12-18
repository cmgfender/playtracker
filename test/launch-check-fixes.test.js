// Launch check (Dec 17): fixes for the web and data findings. WEB-4 a sort name from Object.prototype,
// WEB-5 formula cells in CSV exports, WEB-6 cover_url schemes, WEB-8 a page address with a dot, A-1 an
// undone dates fix losing a date, SEC-C1 a full token in the URL, D-1 a corrupt kept-answers file.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clock, local, startApp, guardNetwork, restoreNetwork } from './suite/helpers/sessions-stats-harness.js';
import { createApp } from '../src/server.js';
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

test('WEB-8: a page address whose last part holds a dot is still the app, a missing file is still a 404', async () => {
  const page = await fetch(h.base + '/legend/series/some.thing');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<!doctype html>/i);
  assert.equal((await fetch(h.base + '/legend/series/some.thing.js')).status, 404);
  assert.equal((await fetch(h.base + '/missing.png')).status, 404);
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

test('SEC-C1: a full-access token works in a header only; a read-only token also works in the URL', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-auth-'));
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const inst = createApp({ dbFile: path.join(dir, 'lib.db'), password: 'secret-pw', scheduler: false, log: quiet });
  await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
  const port = inst.server.address().port;
  const call = (p, headers = {}) => fetch(`http://127.0.0.1:${port}${p}`, { headers }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  try {
    const full = inst.app.auth.createToken('full one').token;
    const read = inst.app.auth.createToken('widget', 'read').token;
    assert.equal((await call('/api/v1/health')).status, 200, 'health is public');
    assert.equal((await call('/api/v1/games')).status, 401, 'no token');
    assert.equal((await call('/api/v1/games', { authorization: `Bearer ${full}` })).status, 200, 'full token in a header');
    assert.equal((await call('/api/v1/games', { 'x-api-key': full })).status, 200, 'full token in x-api-key');
    const inUrl = await call(`/api/v1/games?api_key=${full}`);
    assert.equal(inUrl.status, 401, 'full token in the URL');
    assert.match(inUrl.body.error, /read-only|Authorization header/);
    assert.equal((await call(`/api/v1/stats?api_key=${read}`)).status, 200, 'read token in the URL');
    assert.equal((await call(`/api/v1/games?api_key=${read}`)).status, 200, 'read token reads the library');
    assert.equal((await call('/metrics?api_key=' + full)).status, 401, 'metrics: full token in the URL');
    assert.equal((await call('/metrics?api_key=' + read)).status, 200, 'metrics: read token in the URL');
  } finally { await inst.close(); fs.rmSync(dir, { recursive: true, force: true }); }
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
