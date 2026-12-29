// The Captures page in a real browser: the timeline by month, a game's album, the viewer and its
// keys, "On this day", and the strip on a game's own page. Pictures are made here, of nothing.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, skipReason } from './helpers/ui-e2e-harness.js';
import { createApp } from '../../src/server.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const pad = (n) => String(n).padStart(2, '0');
// a 1x1 PNG: enough to be a picture
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('Captures in the browser', { timeout: 120_000, skip: skipReason || false }, () => {
  let browser; let close; let origin; let ids; let dir; let root; let made;
  const now = new Date();
  const stamp = (d, n) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} 20-15-${pad(n)}`;
  before(async () => {
    if (skipReason) return;
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'captures-ui-')));
    root = path.join(dir, 'captures');
    fs.mkdirSync(root);
    const lastYear = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
    const old = new Date(now.getFullYear() - 2, (now.getMonth() + 6) % 12, 5);
    let n = 0;
    // (each file its own size: a file is known by its name, size and time)
    const put = (name) => fs.writeFileSync(path.join(root, name), Buffer.concat([PNG, Buffer.alloc(++n)]));
    for (let i = 0; i < 3; i++) put(`Hades ${stamp(now, i)}.png`);
    put(`Hades ${stamp(lastYear, 7)}.png`);
    put(`Celeste ${stamp(old, 1)}.png`);
    put('IMG_0001.png');
    put('<img src=x onerror=window.__hit=1>.png');
    fs.writeFileSync(path.join(root, 'Replay 2025-03-10 14-00-05.mkv'), 'x');
    fs.writeFileSync(path.join(root, 'Halo.jxr'), 'x');
    const { VESTIGO_CAPTURES_DIR: was } = process.env;
    process.env.VESTIGO_CAPTURES_DIR = root;
    try { made = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false }); } finally { if (was === undefined) delete process.env.VESTIGO_CAPTURES_DIR; else process.env.VESTIGO_CAPTURES_DIR = was; }
    close = made.close;
    await new Promise((r) => made.server.listen(0, '127.0.0.1', r));
    origin = `http://127.0.0.1:${made.server.address().port}`;
    ids = {};
    for (const title of ['Hades', 'Celeste', 'Tunic', '<svg onload=window.__hit=2>']) {
      const res = await fetch(`${origin}/api/v1/games`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, merge: false }) });
      ids[title] = (await res.json()).id;
    }
    browser = await chromium.launch();
  });
  after(async () => { await browser?.close(); close?.(); fs.rmSync(dir, { recursive: true, force: true }); });

  async function open(url, width = 1280, { touch = false, inApp = false } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 }, serviceWorkers: 'block', hasTouch: touch, isMobile: touch });
    const page = await ctx.newPage();
    if (inApp) await page.addInitScript(() => { window.vestigoApp = { mode: 'server', captureAlbum: true }; });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const asked = [];
    page.on('request', (r) => { const m = /\/captures\/(media|thumb)\//.exec(r.url()); if (m) asked.push(m[1] + ' ' + r.url().split('/').pop()); });
    page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
    await page.goto(origin + url);
    return { page, errors, ctx, asked, done: () => ctx.close() };
  }

  test('the timeline has a heading a month, newest first, and what needs a game says so', async () => {
    const { page, errors, done } = await open('/captures');
    await page.waitForSelector('.capture-grid article');
    assert.match(await page.locator('[data-count]').innerText(), /^7 total · 2 games · 2 to review$/);
    const months = await page.locator('.capture-month').allInnerTexts();
    assert.equal(months[0], now.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }));
    assert.equal(months.length, new Set(months).size, 'a month is headed once');
    assert.ok(months.length >= 3);
    assert.equal(await page.locator('.capture-grid article', { hasText: 'Needs review' }).count(), 2);
    // (an OBS recording and an Xbox HDR screenshot are left out, and the page says so)
    assert.match(await page.locator('[role=status]', { hasText: 'listed' }).innerText(), /^2 files aren’t listed: a browser can’t show \.jxr \(1\), \.mkv \(1\)\./);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(errors, []);
    await done();
  });

  for (const width of [1280, 390]) test(`Settings has a page for Captures that says what was matched, at ${width} px`, async () => {
    const { page, errors, done } = await open('/settings', width);
    await page.waitForSelector('#captures', { state: 'attached' });
    const reads = [];
    page.on('request', (r) => { if (/\/api\/v1\/captures(\?|$)/.test(r.url())) reads.push(r.url()); });
    await page.goto(`${origin}/settings#captures`);
    const box = page.locator('#cap-st');
    await box.locator('a[href="/captures?show=games"]').waitFor();
    assert.equal(reads.length, 1, 'the folder is read once, when the page opens');
    assert.match(await box.innerText(), /^5 of 7 captures matched to 2 games\. 2 still need a game\./);
    // (a row the browser has not painted yet has no text: content-visibility)
    await page.waitForFunction(() => [...document.querySelectorAll('#cap-st .list a')].every((a) => a.innerText.trim()));
    assert.deepEqual((await box.locator('.list a').allInnerTexts()).map((t) => t.split(/\s*\n\s*/).filter(Boolean)), [['Hades', '4 captures'], ['Celeste', '1 capture']]);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await box.locator('a[href="/captures?show=review"]').click();
    await page.waitForSelector('.capture-grid article');
    assert.equal(await page.locator('.capture-grid article').count(), 2);
    await page.goBack();
    await box.locator('a[href="/captures?show=games"]').click();
    await page.waitForSelector('.capture-albums article');
    assert.equal(await page.locator('.capture-albums article').count(), 2);
    assert.deepEqual(errors, []);
    await done();
  });

  test('in the iPhone app the Captures settings leave room for the app’s own buttons and read no folder', async () => {
    const { page, errors, done } = await open('/settings#captures', 390, { inApp: true, touch: true });
    const reads = [];
    page.on('request', (r) => { if (/\/api\/v1\/captures(\?|$)/.test(r.url())) reads.push(r.url()); });
    await page.waitForSelector('#captures.on [data-capture-source][data-capture-settings]', { state: 'attached' });
    await page.locator('#captures a[href="/captures?show=games"]').click();
    await page.waitForSelector('.capture-albums article');
    assert.equal(reads.length, 1, 'only the page itself asks for the folder');
    assert.deepEqual(errors, []);
    await done();
  });

  test('a picture this browser cannot draw says so, in its tile and in the viewer', async () => {
    const { page, done } = await open('/captures');
    await page.route(/\/captures\/(thumb|media)\//, (route) => route.fulfill({ status: 200, contentType: 'image/avif', body: 'not a picture this browser knows' }));
    await page.waitForSelector('.capture-shot[data-unshown="picture"]');
    const tile = page.locator('.capture-shot[data-unshown]').first();
    assert.equal(await tile.evaluate((el) => getComputedStyle(el, '::after').content), '"This browser can’t show this picture"');
    assert.equal(await tile.locator('img').evaluate((el) => getComputedStyle(el).visibility), 'hidden');
    await page.locator('.capture-grid article', { hasText: 'Hades' }).first().locator('[data-open]').click();
    await page.waitForSelector('.capture-unshown');
    assert.equal(await page.locator('.capture-unshown').innerText(), 'This browser can’t show this picture. Save it to open it in another app.');
    assert.match(await page.locator('.capture-info a[download]').getAttribute('href'), /\/captures\/media\//);
    await page.keyboard.press('ArrowRight'); // the next one is tried afresh
    await page.waitForSelector('.capture-unshown');
    await done();
  });

  test('a picture of few bytes and many pixels is still cut down to the tile', async () => {
    // a flat 2400 x 1350 picture: a few kilobytes as a file, thirteen megabytes once drawn
    const { deflateSync, crc32 } = await import('node:zlib');
    const chunk = (type, body) => { const b = Buffer.concat([Buffer.from(type), body]); const out = Buffer.alloc(body.length + 12); out.writeUInt32BE(body.length, 0); b.copy(out, 4); out.writeUInt32BE(crc32(b), body.length + 8); return out; };
    const head = Buffer.alloc(13); head.writeUInt32BE(2400, 0); head.writeUInt32BE(1350, 4); head.set([8, 2, 0, 0, 0], 8);
    const wide = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.alloc(1350 * (1 + 2400 * 3)))), chunk('IEND', Buffer.alloc(0))]);
    assert.ok(wide.length < 30_000, String(wide.length));
    const { page, done } = await open('/captures', 390);
    await page.route(/\/captures\/thumb\//, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: wide }));
    await page.waitForFunction(() => [...document.querySelectorAll('.capture-grid img[data-thumb]')].some((i) => i.naturalWidth));
    assert.deepEqual(await page.evaluate(() => [...new Set([...document.querySelectorAll('.capture-grid img[data-thumb]')].filter((i) => i.naturalWidth).map((i) => `${i.naturalWidth}x${i.naturalHeight}`))]), ['480x270']);
    await done();
  });

  test('tiles ask for small pictures as they come into view, never for the files themselves', async () => {
    const { page, errors, asked, done } = await open('/captures', 390);
    await page.waitForSelector('.capture-grid img[data-thumb][src]');
    await page.waitForFunction(() => [...document.querySelectorAll('.capture-grid img[data-thumb]')].filter((i) => i.naturalWidth).length >= 2);
    assert.ok(asked.length > 0 && asked.every((what) => what.startsWith('thumb ')), asked.join());
    assert.match(await page.locator('.capture-grid img[data-thumb][src]').first().getAttribute('src'), /^blob:/);
    // a tab away and back draws them again without asking again
    await page.locator('[data-filter="games"]').click();
    await page.locator('[data-filter="all"]').click();
    await page.waitForSelector('.capture-grid img[data-thumb][src]');
    await page.waitForTimeout(300);
    assert.equal(new Set(asked).size, asked.length, 'no picture was asked for twice');
    // the viewer shows the file itself
    await page.locator('.capture-grid article', { hasText: 'Hades' }).first().locator('[data-open]').click();
    await page.waitForSelector('.capture-stage img');
    assert.match(await page.locator('.capture-stage img').getAttribute('src'), /\/captures\/media\//);
    assert.deepEqual(errors, []);
    await done();
  });

  test('On this day shows the same day of earlier years only', async () => {
    const { page, done } = await open('/captures');
    await page.waitForSelector('.capture-memory');
    assert.equal(await page.locator('.capture-memory h3').innerText(), 'On this day');
    assert.deepEqual(await page.locator('.capture-memory .capture-strip strong').allInnerTexts(), ['A year ago']);
    await page.locator('.capture-memory [data-open]').click();
    await page.waitForSelector('.capture-stage img');
    assert.match(await page.locator('.capture-what').innerText(), /1 of 1/);
    await done();
  });

  test('the days around today reach over New Year, and count the years from there', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    await page.clock.setFixedTime(new Date(2030, 11, 30, 15));
    // January 1 of this very year is two days and a year ago; January 4 is too far, and so is last week
    const times = [new Date(2030, 0, 1, 9), new Date(2029, 0, 2, 23), new Date(2029, 0, 4, 1), new Date(2030, 11, 27, 9), new Date(2028, 11, 28, 9)];
    await page.route('**/api/v1/captures', async (route) => {
      const reply = await route.fetch(), body = await reply.json();
      body.items = body.items.filter((f) => f.assigned).slice(0, 5).map((f, i) => ({ ...f, time: times[i].getTime() }));
      await route.fulfill({ response: reply, json: body });
    });
    await page.goto(`${origin}/captures`);
    await page.waitForSelector('.capture-memory');
    assert.equal(await page.locator('.capture-memory h3').innerText(), 'This week in earlier years');
    assert.deepEqual(await page.locator('.capture-memory .capture-strip strong').allInnerTexts(), ['A year ago', '2 years ago', '2 years ago']);
    await ctx.close();
  });

  test('a game is an album; its captures open large and the arrow keys step through them, round the end', async () => {
    const { page, errors, done } = await open('/captures');
    await page.waitForSelector('.capture-grid article');
    await page.locator('[data-filter="games"]').click();
    assert.deepEqual(await page.locator('.capture-albums article strong').allInnerTexts(), ['Hades', 'Celeste']);
    await page.locator('.capture-albums [data-album]').first().click();
    assert.equal(await page.locator('.capture-grid article').count(), 4);
    await page.locator('.capture-grid [data-open]').first().click();
    await page.waitForSelector('.capture-stage img');
    const what = () => page.locator('.capture-what').innerText();
    assert.match(await what(), /Hades[\s\S]*1 of 4/);
    await page.keyboard.press('ArrowRight');
    assert.match(await what(), /2 of 4/);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    assert.match(await what(), /4 of 4/);
    await page.locator('.capture-step[data-step="1"]').click();
    assert.match(await what(), /1 of 4/);
    assert.match(await page.locator('.capture-info a[download]').getAttribute('href'), /^\/api\/v1\/captures\/media\/[0-9a-f]{64}$/);
    // from the viewer to another game, and the album follows
    await page.locator('[data-change]').click();
    await page.waitForSelector('.capture-detail [data-search]');
    await page.locator('.capture-detail [data-search]').fill('Tunic');
    await page.locator('.capture-detail .capture-choice', { hasText: 'Tunic' }).click();
    await page.waitForSelector('.capture-detail', { state: 'detached' });
    assert.equal(await page.locator('.capture-grid article').count(), 3);
    await page.keyboard.press('ArrowRight'); // the viewer is closed: nothing to step, nothing thrown
    assert.deepEqual(errors, []);
    await done();
  });

  test('on a phone a guess keeps its title on one line, with the reason under it', async () => {
    const { page, errors, done } = await open('/', 390, { touch: true });
    await page.route((u) => u.pathname === '/api/v1/captures', async (r) => {
      const res = await r.fetch(); const j = await res.json();
      const celeste = j.games.find((g) => g.title === 'Celeste').id;
      for (const f of j.items) f.suggestions = [{ id: celeste, reason: 'near', start: Date.now() - 864e5, end: Date.now() - 864e5 + 36e5 }];
      await r.fulfill({ response: res, json: j });
    });
    await page.goto(origin + '/captures');
    await page.locator('.capture-grid article', { hasText: 'IMG_0001' }).locator('[data-open]').click();
    const row = page.locator('.capture-choice.why');
    await row.waitFor();
    // (measured at one moment: the sheet may still be sliding up)
    const [title, why, sheet] = await row.evaluate((el) => [el.querySelector('strong'), el.querySelector('span'), document.querySelector('.capture-detail')]
      .map((x) => { const { x: left, y, width, height } = x.getBoundingClientRect(); return { x: left, y, width, height }; }));
    assert.ok(title.height < 30, `the title's height: ${title.height}`);
    assert.ok(why.y >= title.y + title.height - 1, 'the reason is under it');
    assert.ok(why.x + why.width <= sheet.x + sheet.width + 1, 'and inside the sheet');
    assert.deepEqual(errors, []);
    await done();
  });

  test('a capture without a game goes straight to choosing one', async () => {
    const { page, done } = await open('/captures');
    await page.waitForSelector('.capture-grid article');
    await page.locator('.capture-grid article', { hasText: 'IMG_0001' }).locator('[data-open]').click();
    await page.waitForSelector('.capture-detail [data-search]');
    assert.equal(await page.locator('.capture-stage').count(), 0);
    await done();
  });

  test('a game page shows its captures, and one opens in the viewer; a game with none shows nothing', async () => {
    const { page, errors, done } = await open(`/game/${ids.Celeste}`, 390);
    await page.waitForSelector('#g-captures .capture-strip a');
    assert.equal(await page.locator('#g-captures .capture-strip a').count(), 1);
    assert.equal(await page.locator('#g-captures .card-h a').innerText(), 'See all 1');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.locator('#g-captures .capture-strip a').click();
    await page.waitForSelector('.capture-stage img');
    assert.match(await page.locator('.capture-what').innerText(), /Celeste[\s\S]*1 of 1/);
    assert.deepEqual(errors, []);
    await done();
    const none = await open('/game/' + (await (await fetch(`${origin}/api/v1/games`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Nothing Here', merge: false }) })).json()).id);
    await none.page.waitForSelector('#g-log');
    await none.page.waitForTimeout(400);
    assert.equal(await none.page.locator('#g-captures').isHidden(), true);
    assert.deepEqual(none.errors, []);
    await none.done();
  });

  test('on a phone a swipe steps through the viewer, from the picture or from an arrow, and a drag down does not', async () => {
    const { page, ctx, errors, done } = await open(`/captures?game=${ids.Hades}`, 390, { touch: true });
    await page.waitForSelector('.capture-grid article');
    await page.locator('.capture-grid [data-open]').first().tap();
    await page.waitForSelector('.capture-stage img');
    await page.waitForTimeout(700); // the sheet has slid up
    const what = async () => (await page.locator('.capture-what').innerText()).match(/\d+ of \d+/)[0];
    const total = Number((await what()).split(' of ')[1]);
    const box = await page.locator('.capture-stage').boundingBox();
    const cdp = await ctx.newCDPSession(page);
    const drag = async (x1, y1, x2, y2) => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y: y1 }] });
      for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x1 + (x2 - x1) * i / 5, y: y1 + (y2 - y1) * i / 5 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(150);
    };
    const mid = box.y + box.height / 2;
    await drag(box.x + 300, mid - 60, box.x + 100, mid - 60);
    assert.equal(await what(), `2 of ${total}`);
    await drag(box.x + 40, mid, box.x + 320, mid); // starts on the Previous arrow
    assert.equal(await what(), `1 of ${total}`);
    await drag(box.x + 200, mid - 80, box.x + 215, mid + 80);
    assert.equal(await what(), `1 of ${total}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(errors, []);
    await done();
  });

  test('in the iPhone app the Captures tab keeps the server folder closed, and a link from a game page opens it', async () => {
    const tab = await open('/captures', 390, { inApp: true });
    await tab.page.waitForSelector('[data-folder-open]');
    assert.equal(await tab.page.locator('.capture-grid').count(), 0);
    await tab.done();
    const linked = await open(`/captures?game=${ids.Celeste}`, 390, { inApp: true });
    await linked.page.waitForSelector('.capture-grid article');
    assert.match(await linked.page.locator('[aria-pressed="true"]').innerText(), /^Celeste/);
    await linked.page.locator('[data-folder-close]').click();
    await linked.page.waitForSelector('[data-folder-open]');
    assert.equal(await linked.page.locator('.capture-grid').count(), 0);
    assert.deepEqual(linked.errors, []);
    await linked.done();
  });

  test('with no server folder, the iPhone app never reads as if something were missing', async () => {
    const { page, errors, done } = await open('/captures', 390, { inApp: true });
    await page.route('**/api/v1/captures/folder', (r) => r.fulfill({ json: { configured: false } }));
    await page.route(/\/api\/v1\/captures(\?|$)/, (r) => r.fulfill({ json: { configured: false } }));
    // from the menu, from a game's own button, and from Settings
    for (const url of ['/captures', `/captures?game=${ids.Celeste}`, '/captures?show=games']) {
      await page.goto(origin + url);
      await page.waitForFunction(() => document.querySelector('[data-count]')?.textContent === 'Optional');
      const text = await page.locator('.capture-server').innerText();
      assert.match(text, /You don’t need this for the album on this iPhone/);
      assert.doesNotMatch(text, /No server folder|Open server folder|Close server folder/);
      assert.equal(await page.locator('.capture-server details').evaluate((d) => d.open), false);
      assert.equal(await page.locator('[data-capture-source]').count(), 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
    await page.goto(`${origin}/settings#captures`);
    await page.locator('#cap-st', { hasText: 'Not set up, and not needed for the album on this iPhone' }).waitFor();
    assert.equal(await page.locator('#cap-st a[href="/captures?show=games"]').count(), 0);
    assert.deepEqual(errors, []);
    await done();
  });

  test('a browser on a server without a folder points to the album in the app', async () => {
    const { page, errors, done } = await open('/', 1280);
    await page.route(/\/api\/v1\/captures(\?|$)/, (r) => r.fulfill({ json: { configured: false } }));
    await page.goto(origin + '/captures');
    assert.match(await page.locator('.capture-setup').innerText(), /Are they in Photos on your iPhone or iPad\? Then you don’t need a folder/);
    assert.deepEqual(errors, []);
    await done();
  });

  test('a hidden game\'s captures say where they are from and are not counted for review', async () => {
    const hide = (hidden) => fetch(`${origin}/api/v1/games/${ids.Celeste}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hidden }) });
    assert.equal((await hide(true)).status, 200);
    try {
      const { page, errors, done } = await open('/captures');
      await page.waitForSelector('.capture-grid article');
      assert.match(await page.locator('[data-count]').innerText(), /^7 total · \d games? · 2 to review$/);
      assert.equal(await page.locator('.capture-grid article', { hasText: 'From a hidden game' }).count(), 1);
      await page.locator('[data-filter="review"]').click();
      assert.equal(await page.locator('.capture-grid article', { hasText: 'From a hidden game' }).count(), 0);
      assert.deepEqual(errors, []);
      await done();
    } finally { await hide(false); }
  });

  test('file and game names are shown as text, whatever they hold', async () => {
    const { page, errors, done } = await open('/captures');
    await page.waitForSelector('.capture-grid article');
    await page.locator('[data-filter="review"]').click();
    const tile = page.locator('.capture-grid article', { hasText: 'onerror' });
    assert.equal(await tile.count(), 1);
    await tile.locator('[data-open]').click();
    await page.waitForSelector('.capture-detail [data-search]');
    await page.locator('.capture-detail [data-search]').fill('svg');
    await page.locator('.capture-detail .capture-choice').first().click();
    await page.waitForSelector('.capture-detail', { state: 'detached' });
    await page.locator('[data-filter="games"]').click();
    await page.waitForSelector('.capture-albums article');
    assert.equal(await page.evaluate(() => window.__hit || document.querySelectorAll('img[onerror], svg[onload]').length), 0);
    assert.deepEqual(errors, []);
    await done();
  });

  test('with no folder connected the page says what it is for before how to set it up', async () => {
    const made = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
    await new Promise((r) => made.server.listen(0, '127.0.0.1', r));
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    try {
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${made.server.address().port}/captures`);
      const card = page.locator('.capture-setup');
      await card.waitFor();
      assert.match(await card.innerText(), /^Your screenshots and clips, sorted by game[\s\S]*Connect the folder[\s\S]*Check again$/);
      await page.goto(`http://127.0.0.1:${made.server.address().port}/settings#captures`);
      await page.locator('#cap-st', { hasText: 'Connect the folder' }).waitFor();
    } finally { await ctx.close(); made.close(); }
  });

  test('captures without a name show their probable game, and a group is given it in one go', async () => {
    const t = new Date(now.getFullYear() - 3, 4, 9, 20, 11, 7).getTime();
    const db = made.app.db;
    const res = await fetch(`${origin}/api/v1/games`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Cocoon', merge: false }) });
    const { id } = await res.json();
    const entry = db.prepare('SELECT id FROM entries WHERE game_id=?').get(id).id;
    db.prepare("INSERT INTO achievements(entry_id,ach_id,name,unlocked,unlocked_at,first_seen_at,updated_at) VALUES(?,'a','A',1,?,1,1)").run(entry, t);
    const file = (min) => { const d = new Date(t + min * 60000); return path.join(root, `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}07_1.png`); };
    const added = [2, 20, 40, 60].map(file);
    added.forEach((f, i) => fs.writeFileSync(f, Buffer.concat([PNG, Buffer.alloc(200 + i)])));
    const { page, errors, done } = await open('/captures', 390, { touch: true });
    try {
      await page.waitForSelector('.capture-grid article');
      assert.equal(await page.locator('.capture-grid article strong', { hasText: /^Cocoon$/ }).count(), 1, 'two minutes after an achievement: matched');
      assert.equal(await page.locator('.capture-grid article strong', { hasText: /^Maybe Cocoon$/ }).count(), 3);
      await page.locator('[data-filter=review]').click();
      assert.equal(await page.locator('[data-guess]').innerText(), 'Cocoon · 3');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.locator('[data-guess]').click();
      await page.waitForFunction(() => document.querySelectorAll('.capture-detail .capture-strip img').length === 3 && document.querySelector('.capture-detail .capture-strip img[src]'));
      await page.locator('.capture-detail [data-game]', { hasText: 'Yes, all 3' }).click();
      await page.waitForFunction(() => !document.querySelector('[data-guess]'));
      await page.locator('[data-filter=games]').click();
      assert.match(await page.locator('.capture-albums article', { hasText: 'Cocoon' }).innerText(), /4 captures/);
      assert.deepEqual(errors, []);
    } finally {
      added.forEach((f) => fs.rmSync(f));
      db.prepare('DELETE FROM achievements').run();
      await done();
    }
  });

  test('captures taken together get one answer, and what lies between them follows', async () => {
    await fetch(`${origin}/api/v1/games`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Braid', merge: false }) });
    const d = new Date(now.getFullYear() - 4, 2, 8, 21, 5, 9);
    const file = (min) => { const x = new Date(d.getTime() + min * 60000); return path.join(root, `${x.getFullYear()}${pad(x.getMonth() + 1)}${pad(x.getDate())}${pad(x.getHours())}${pad(x.getMinutes())}09_1.png`); };
    const added = [0, 9, 30].map(file);
    added.forEach((f, i) => fs.writeFileSync(f, Buffer.concat([PNG, Buffer.alloc(300 + i)])));
    const { page, errors, done } = await open('/captures?show=review', 390, { touch: true });
    try {
      await page.locator('[data-sitting]').waitFor();
      assert.match(await page.locator('[data-sitting]').innerText(), / · 9:05\sPM · 3 captures/);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.locator('[data-sitting]').click();
      await page.waitForFunction(() => document.querySelectorAll('.capture-detail .capture-strip img').length === 3);
      assert.equal(await page.locator('.capture-detail', { hasText: 'including previous matches' }).count(), 0);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.capture-detail'));
      // the first and the last by hand: the one between needs no answer
      for (const f of [added[0], added[2]]) await page.locator(`[data-pick][aria-label="Select ${path.basename(f)}"]`).check();
      await page.locator('[data-batch]').click();
      await page.locator('.capture-detail [data-search]').fill('braid');
      await page.locator('.capture-detail [data-results] [data-game]').click();
      await page.waitForFunction((name) => !document.querySelector(`[data-pick][aria-label="Select ${name}"]`), path.basename(added[1]));
      await page.locator('[data-filter=games]').click();
      assert.match(await page.locator('.capture-albums article', { hasText: 'Braid' }).innerText(), /3 captures/);
      assert.deepEqual(errors, []);
    } finally { added.forEach((f) => fs.rmSync(f)); await done(); }
  });

  test('a long list of games can be searched and put in order', async () => {
    const titles = ['Abzu', 'Balatro', 'Cuphead', 'Dredge', 'Echo', 'Fez', 'Gris'];
    for (const title of titles) await fetch(`${origin}/api/v1/games`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, merge: false }) });
    const added = titles.flatMap((title, i) => Array.from({ length: title === 'Fez' ? 5 : 1 }, (_, k) => path.join(root, `${title} ${now.getFullYear() - 1}-01-${pad(i + 1)} 10-00-${pad(k)}.png`)));
    added.forEach((f, i) => fs.writeFileSync(f, Buffer.concat([PNG, Buffer.alloc(400 + i)])));
    const { page, errors, done } = await open('/captures?show=games', 390, { touch: true });
    const names = () => page.locator('.capture-albums article strong').allInnerTexts();
    try {
      await page.locator('[data-order]').waitFor();
      await page.locator('[data-order]').selectOption('most');
      assert.equal((await names())[0], 'Fez');
      await page.locator('[data-order]').selectOption('name');
      assert.deepEqual((await names()).filter((x) => titles.includes(x)), titles);
      await page.locator('[data-find]').pressSequentially('gri');
      assert.deepEqual(await names(), ['Gris']);
      assert.equal(await page.evaluate(() => document.activeElement.matches('[data-find]')), true, 'the box keeps its focus');
      await page.locator('[data-find]').fill('zzz');
      assert.deepEqual(await names(), []);
      assert.match(await page.locator('[data-albums]').innerText(), /No captures of a game by that name/);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
    } finally { added.forEach((f) => fs.rmSync(f)); await done(); }
  });
});
