// On a phone a date, a time or a count never breaks in the middle ("Dec" over "21, 2026"), a menu shows its whole
// choice, and in the app Share and the Sections menu sit beside the page's name.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-whole-dates.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, overflow } from './helpers/ui-e2e-harness.js';
import { seedDemo } from '../../src/demo.js';

let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

async function phone(path, width, root) {
  const h = await openPage(browser, S.origin, { viewport: { width, height: 844 }, colorScheme: 'dark' });
  await h.page.addInitScript(() => {
    window.vestigoApp = Object.freeze({ mode: 'server', demo: false, server: location.origin, version: '1.0', openSettings() {}, share() {}, haptic() {}, nav() {} });
  });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  if (root) await h.page.addStyleTag({ content: `html.in-app{font-size:${root}px !important}` });
  await h.settle();
  return h;
}

async function noSideways(page, where) {
  const o = await overflow(page);
  assert.ok(o.doc <= o.client + 1, `${where}: ${JSON.stringify(o)}`);
}

/** Dates, times and counts whose words are on two lines. */
const broken = (page, within) => page.evaluate((sel) => {
  const out = [];
  const re = /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s(?:\d{1,2},\s)?\d{4}\b|\b\d{1,2}(?::\d\d)?\s[AP]M\b|\b\d+\s(?:achievements?|rare|days?)\b/g;
  for (const box of document.querySelectorAll(sel)) {
    const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const n = w.currentNode;
      if (!n.parentElement.checkVisibility()) continue;
      for (const m of n.data.matchAll(re)) {
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        if (new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1) out.push(m[0]);
      }
    }
  }
  return out;
}, within);

describe('Dates, times and counts on a phone', { skip: skipReason || false }, () => {
  test('stay whole on every page that lists them', async () => {
    const id = S.app.db.prepare("SELECT id FROM games WHERE title = 'Hades'").get().id;
    // Measure a populated year card even before the first play in January.
    const [year] = await S.ok('/stats/years?played=true');
    assert.ok(year);
    for (const width of [375, 390]) {
      for (const [path, within] of [['/milestones', '.tc-cap, .tc-rec'], [`/game/${id}`, '.verdict, .ins-lead, .src-line, .ach-line, .when-c'], ['/sessions', '.ach-line, .when-c'],
        ['/librarian/dates', '.hist-row, .dc-item'], ['/librarian/checkup/check/start-dates', '.small.muted'], [`/librarian/checkup/game/${id}`, '.tidy-facts b, .small.muted'], [`/game/${id}`, '#g-story p, #g-patterns li'], [`/wrapped/${year}`, '.wcard.g1'], ['/settings', '.set-val']]) {
        const { page, close } = await phone(path, width);
        try {
          assert.ok(await page.locator(within).count(), `${path}: something to look at`);
          assert.deepEqual(await broken(page, within), [], `${path} at ${width}`);
          await noSideways(page, `${path} at ${width}`);
        } finally { await close(); }
      }
    }
  });

  test('a span of dates breaks between its two dates only, at any width and in any font', async () => {
    const { page, close } = await phone('/librarian/dates', 390);
    try {
      for (const font of ['', 'Liberation Sans', 'DejaVu Sans']) {
        if (font) await page.addStyleTag({ content: `*{font-family:"${font}" !important}` });
        for (const width of [320, 360, 390, 412, 440]) {
          await page.setViewportSize({ width, height: 844 });
          assert.deepEqual(await broken(page, '.hist-row'), [], `${font || 'own font'} at ${width}`);
        }
      }
    } finally { await close(); }
  });

  test('Activity: "This month" is not cut in its menu', async () => {
    const { page, close } = await phone('/stats?range=month', 390);
    try {
      const m = await page.locator('#st-year').evaluate((s) => {
        const g = getComputedStyle(s); const c = document.createElement('canvas').getContext('2d'); c.font = g.font;
        return { needs: c.measureText(s.selectedOptions[0].text).width, has: s.clientWidth - parseFloat(g.paddingLeft) - parseFloat(g.paddingRight) };
      });
      assert.ok(m.has >= m.needs, JSON.stringify(m));
    } finally { await close(); }
  });

  test('in the app, Share and Sections are beside the name and clear of it', async () => {
    for (const width of [320, 390]) {
      for (const [path, sel] of [['/milestones', '.tc-head > [data-share]'], ['/librarian/dates', '.lr-nav summary'], ['/librarian/checkup', '.lr-nav summary'], ['/librarian/duplicates', '.lr-nav summary']]) {
        const { page, close } = await phone(path, width);
        try {
          const o = await page.evaluate((q) => {
            const h = document.querySelector('#view h1'); const r = document.createRange(); r.selectNodeContents(h);
            const b = document.querySelector(q).getBoundingClientRect();
            const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
            return { h: h.getBoundingClientRect().top, b: b.top, tap: b.height, over: [...r.getClientRects()].some((x) => x.right > b.left && x.bottom > b.top && x.top < b.bottom), hit: !!hit?.closest(q), right: b.right };
          }, sel);
          assert.ok(Math.abs(o.h - o.b) < 14 && !o.over && o.hit && o.tap >= 44 && o.right <= width, `${path} at ${width}: ${JSON.stringify(o)}`);
        } finally { await close(); }
      }
    }
  });

  test('a long game name is clear of the Sections menu and never widens the page', async () => {
    const { id, title } = S.app.db.prepare("SELECT id, title FROM games WHERE title = 'Stardew Valley'").get();
    const name = S.app.db.prepare('UPDATE games SET title = ? WHERE id = ?');
    name.run(`${title}: The Extraordinarily Long Donaudampfschifffahrtsgesellschaft Edition`, id);
    try {
      for (const path of [`/librarian/checkup/game/${id}`, '/legends', '/']) {
        const { page, close } = await phone(path, 320);
        try {
          const wide = await page.evaluate(() => document.documentElement.scrollWidth);
          assert.ok(wide <= 320, `${path}: ${wide}`);
          const over = await page.evaluate(() => {
            const b = document.querySelector('.lr-nav summary')?.getBoundingClientRect(); if (!b) return false;
            const r = document.createRange(); r.selectNodeContents(document.querySelector('#view h1'));
            return [...r.getClientRects()].some((x) => x.right > b.left && x.bottom > b.top && x.top < b.bottom);
          });
          assert.equal(over, false, path);
        } finally { await close(); }
      }
    } finally { name.run(title, id); }
  });

  test('two stretches without a sync are told apart on the game page', async () => {
    const e = S.app.db.prepare("SELECT e.id, e.account_id a, e.game_id g FROM entries e JOIN games g ON g.id = e.game_id WHERE g.title = 'Hades' AND e.platform = 'steam'").get();
    const day = 864e5; const noon = new Date().setHours(12, 0, 0, 0);
    const add = S.app.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, basis, confidence, note, created_at) VALUES (?, 'sync', 'play', 40, ?, ?, 'gap', 'window', '', ?)");
    const made = [30, 15].map((ago) => add.run(e.id, noon - ago * day, noon - (ago - 10) * day, noon - (ago - 10) * day).lastInsertRowid);
    try {
      const { page, close } = await phone(`/game/${e.g}`, 390);
      try {
        const rows = await page.locator('[data-fx^="days:"]').evaluateAll((l) => l.map((x) => x.innerText));
        assert.equal(rows.length, 2);
        assert.notEqual(rows[0], rows[1]);
        assert.doesNotMatch(rows[0], /at once by/);
        assert.match(rows[0], /11 days without a sync \([A-Z][a-z]{2} \d+ – [A-Z][a-z]{2} \d+\)/);
      } finally { await close(); }
      // two accounts over the same days: each says which it is
      const other = S.app.db.prepare("INSERT INTO entries(game_id, account_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at, last_synced_at) SELECT game_id, (SELECT id FROM accounts WHERE platform = 'psn'), 'psn', 'gap-twin', title, 40, 0, first_seen_at, last_synced_at FROM entries WHERE id = ?").run(e.id).lastInsertRowid;
      made.push(add.run(other, noon - 15 * day, noon - 5 * day, noon - 5 * day).lastInsertRowid);
      const two = await phone(`/game/${e.g}`, 390);
      try {
        const rows = await two.page.locator('[data-fx^="days:"]').evaluateAll((l) => l.map((x) => x.innerText));
        assert.equal(new Set(rows).size, 3, rows.join('\n'));
        assert.ok(rows.some((x) => /at once by Demo Steam/.test(x)) && rows.some((x) => /at once by Demo PlayStation/.test(x)), rows.join('\n'));
      } finally { await two.close(); S.app.db.prepare('DELETE FROM sessions WHERE entry_id = ?').run(other); S.app.db.prepare('DELETE FROM entries WHERE id = ?').run(other); }
    } finally { for (const id of made) S.app.db.prepare('DELETE FROM sessions WHERE id = ?').run(id); }
  });

  test('a search field keeps room for its words, and a hint too long for it ends in an ellipsis', async () => {
    const { page, close } = await phone('/legends/series', 601);
    try {
      for (const width of [601, 720, 900, 901, 1024]) {
        await page.setViewportSize({ width, height: 844 });
        const room = await page.locator('#fr-q').evaluate((e) => { const s = getComputedStyle(e); return e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); });
        assert.ok(room >= 100, `${width}: ${room}`);
        await noSideways(page, `${width}`);
      }
      assert.equal(await page.locator('#fr-q').evaluate((e) => getComputedStyle(e).textOverflow), 'ellipsis');
      await page.locator('#fr-q').fill('zel');
      assert.equal(await page.locator('#fr-q').evaluate((e) => getComputedStyle(e).textOverflow), 'clip');
    } finally { await close(); }
  });

  test('Add a game: the three ways to say when are on one line, whole', async () => {
    for (const width of [360, 390]) {
      const { page, close } = await phone('/library', width);
      try {
        await page.locator('#lib-add, [data-add-game]').filter({ visible: true }).first().click();
        await page.locator('#ag-mode').waitFor();
        const o = await page.locator('#ag-mode').evaluate((e) => ({ rows: new Set([...e.children].map((b) => Math.round(b.getBoundingClientRect().top))).size, over: e.scrollWidth - e.clientWidth, tall: Math.min(...[...e.children].map((b) => b.getBoundingClientRect().height)) }));
        assert.ok(o.rows === 1 && o.over <= 0 && o.tall >= 36, `${width}: ${JSON.stringify(o)}`);
      } finally { await close(); }
    }
  });

  test('the largest text still wraps instead of running off the screen', async () => {
    for (const path of ['/milestones', '/librarian/dates', '/sessions']) {
      const { page, close } = await phone(path, 390, 40);
      try { await noSideways(page, path); } finally { await close(); }
    }
  });
});
