// Phone layout of the pages where a side column squeezed the words, or words were cut or ran into
// their icon: Your plays, Fill in dates and statuses, cover badges, Settings, Duplicates, the
// achievements list, Add past play, and the accessibility text sizes.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-polish.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil, PHONE } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const SE = { width: 375, height: 667 };
let browser; let guard; let S; let gameId; let doneId;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
  gameId = S.app.db.prepare("SELECT id FROM games WHERE title = 'Hollow Knight'").get().id;
  doneId = S.app.db.prepare("SELECT id FROM games WHERE favorite = 1 AND status = 'completed' LIMIT 1").get().id;
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

async function inApp(path, { root = 0, viewport = SE, readOnly = false, demo = false, phone = undefined, origin = S.origin } = {}) {
  const h = await openPage(browser, origin, { viewport, colorScheme: 'light', phone });
  await h.page.addInitScript(({ px, readOnly, demo }) => {
    window.vestigoApp = Object.freeze({ mode: 'server', demo, readOnly, server: location.origin, version: '1.1', openSettings() {}, share() {}, haptic() {}, nav() {} });
    if (!px) return;
    // Dynamic Type: the root size is known before app.js asks for it
    new MutationObserver((_, o) => {
      if (!document.documentElement) return;
      o.disconnect();
      document.documentElement.style.setProperty('font-size', `${px}px`, 'important');
    }).observe(document, { childList: true });
  }, { px: root, readOnly, demo });
  await h.page.goto(`${origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
const width = (page, sel) => page.locator(sel).first().evaluate((e) => e.getBoundingClientRect().width);
const noSideways = async (page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing pushes the page sideways');

describe('phone polish', UI, () => {
  test('a session row beside an account name: a time stays in one piece at 320 px, and never breaks before PM with big text', async () => {
    const { db } = S.app;
    const acc = db.prepare("SELECT a.id, a.platform FROM accounts a JOIN entries e ON e.account_id = a.id WHERE e.game_id = ? LIMIT 1").get(gameId);
    const other = db.prepare("INSERT INTO accounts(platform, name, config, state, created_at) VALUES (?, 'Sam', '{}', '{}', ?)").run(acc.platform, Date.now()).lastInsertRowid;
    const name = db.prepare('SELECT name FROM accounts WHERE id = ?').get(acc.id).name;
    db.prepare("UPDATE accounts SET name = 'Charles' WHERE id = ?").run(acc.id);
    const entry = db.prepare('SELECT id FROM entries WHERE game_id = ? AND account_id = ?').get(gameId, acc.id).id;
    const day = new Date(); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() - 1);
    const at = (h, m) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime();
    const id = db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, created_at, confidence) VALUES (?, 'sync', 'play', 143, ?, ?, ?, ?, ?, 'exact')")
      .run(entry, at(10, 26), at(12, 49), at(10, 26), at(12, 49), Date.now()).lastInsertRowid;
    try {
      for (const root of [0, 28]) {
        for (const path of [`/sessions?game=${gameId}`, `/game/${gameId}`]) {
          const h = await inApp(path, { root, viewport: { width: 320, height: 640 } });
          try {
            const row = h.page.locator(`.sess[data-sid="${id}"] .when-c`).first();
            await row.waitFor();
            const tops = await row.evaluate((e) => {
              const out = []; const walk = document.createTreeWalker(e.querySelector('.rng') || e, NodeFilter.SHOW_TEXT);
              for (let n = walk.nextNode(); n; n = walk.nextNode()) { const r = document.createRange(); r.selectNodeContents(n); out.push([n.data, new Set([...r.getClientRects()].filter((x) => x.width > 1).map((x) => Math.round(x.top))).size, r.getBoundingClientRect().top]); }
              return out;
            });
            assert.ok(tops.every(([, lines]) => lines === 1), `${path} at ${root}: ${JSON.stringify(tops)}`);
            if (!root && path.startsWith('/sessions')) assert.ok(Math.abs(tops[0][2] - tops.at(-1)[2]) < 3, `${path}: both times on one line ${JSON.stringify(tops)}`);
            await noSideways(h.page);
          } finally { await h.close(); }
        }
      }
    } finally {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
      db.prepare('DELETE FROM accounts WHERE id = ?').run(other);
      db.prepare('UPDATE accounts SET name = ? WHERE id = ?').run(name, acc.id);
    }
  });

  test('the app fills in Nintendo\'s link, so its steps say to tap the button; a browser\'s say to copy it', async () => {
    const app = await inApp('/accounts?add=1');
    try {
      await app.page.locator('[data-p="nintendo"]').click();
      const steps = await app.page.locator('.acc-steps').first().innerText();
      assert.match(steps, /Tap "Select this account"/);
      assert.doesNotMatch(steps, /do not click/);
    } finally { await app.close(); }
    const web = await openPage(browser, S.origin, { viewport: PHONE });
    try {
      await web.page.goto(`${S.origin}/accounts?add=1`);
      await web.page.locator('[data-p="nintendo"]').click();
      assert.match(await web.page.locator('.acc-steps').first().innerText(), /do not click "Select this account"/);
    } finally { await web.close(); }
  });

  test('the sample library says where to connect accounts instead of listing none', async () => {
    const h = await inApp('/accounts', { demo: true });
    try {
      await h.page.locator('#acc-add, #acc-add2').first().click();
      const sheet = h.page.locator('.modal').last();
      await waitUntil(async () => /sample library/.test(await sheet.innerText()));
      assert.equal(await sheet.locator('.plat-pick').count(), 0);
      assert.match(await sheet.innerText(), /open your own library/);
    } finally { await h.close(); }
  });

  test('a cover\'s progress line is cut to the cover\'s round corners', async () => {
    const { page, close } = await inApp('/library');
    try {
      const r = await page.locator('.lib-grid .tile .bar').first().evaluate((bar) => {
        const c = bar.parentElement.querySelector('.cover'); const s = getComputedStyle(bar);
        const b = bar.getBoundingClientRect(); const k = c.getBoundingClientRect();
        return { corner: getComputedStyle(c).borderBottomLeftRadius, bar: s.borderBottomLeftRadius, tall: b.height, cut: s.overflow, foot: Math.abs(b.bottom - k.bottom), line: bar.querySelector('i').getBoundingClientRect().height };
      });
      assert.equal(r.bar, r.corner);
      assert.ok(r.tall >= parseFloat(r.corner), 'tall enough for the whole corner');
      assert.equal(r.cut, 'hidden');
      assert.ok(r.foot < 1 && r.line === 3, JSON.stringify(r));
    } finally { await close(); }
  });

  test('a game on a phone on its side: the cover starts level with the name', async () => {
    const h = await inApp(`/game/${gameId}`, { viewport: { width: 956, height: 440 }, phone: true });
    try {
      const gap = await h.page.locator('.hero > .in').evaluate((box) => box.querySelector('.cover').getBoundingClientRect().top - box.getBoundingClientRect().top);
      assert.ok(Math.abs(gap) < 2, `the cover is ${gap}px down`);
    } finally { await h.close(); }
  });

  test('Your plays: the hours share the name\'s line and the details get the full width', async () => {
    const { page, close } = await inApp(`/game/${gameId}`);
    try {
      const r = await page.locator('.play-row').first().evaluate((row) => {
        const box = (s) => row.querySelector(s).getBoundingClientRect();
        const words = (s) => { const r = document.createRange(); r.selectNodeContents(row.querySelector(s)); return r.getBoundingClientRect(); }; // (the name's touch area reaches past its words)
        return { row: row.getBoundingClientRect(), name: words('.play-open'), amt: box('.amt'), what: box('.src-what') };
      });
      assert.ok(r.amt.top < r.name.bottom && r.amt.left >= r.name.right, 'hours beside the name');
      assert.ok(r.what.top >= r.name.bottom - 1, 'details under it');
      assert.ok(r.what.width > r.row.width * 0.75, `details are ${r.what.width} of ${r.row.width}`);
      assert.ok(await page.locator('[data-status-guide].linkbtn svg').first().evaluate((e) => parseFloat(getComputedStyle(e).marginRight)) >= 3, 'the icon keeps a space from its words');
      await noSideways(page);
    } finally { await close(); }
  });

  const view = async (page, as) => { // (remembered, so a test puts the covers back)
    const saved = page.waitForResponse((r) => r.url().endsWith('/settings') && r.request().method() !== 'GET');
    await page.getByRole('button', { name: as === 'list' ? 'Show as a list' : 'Show as covers' }).click();
    await saved;
    await page.locator(as === 'list' ? '#lib-items .li' : '#lib-items .tile').first().waitFor();
  };
  test('Library list: each game\'s hours stay on one line at the row\'s end', async () => {
    for (const root of [0, 30]) {
      const { page, close } = await inApp('/library', { root });
      try {
        await page.locator('#lib-items [data-game]').first().waitFor();
        await view(page, 'list');
        const rows = await page.locator('#lib-items .li').evaluateAll((all) => all.map((row) => {
          const amt = row.querySelector('.amt'); const words = document.createRange(); words.selectNodeContents(amt);
          return { text: amt.textContent, lines: new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size,
            end: Math.round(row.getBoundingClientRect().right - words.getBoundingClientRect().right) };
        }));
        const timed = rows.filter((r) => /h \d+m$/.test(r.text));
        assert.ok(timed.length > 2, `${timed.length} rows with hours and minutes`);
        assert.deepEqual(timed.filter((r) => r.lines > 1), [], `at ${root || 'the usual'} text size`);
        assert.equal(new Set(timed.map((r) => r.end)).size, 1, 'the hours line up');
        await noSideways(page);
        await view(page, 'covers');
      } finally { await close(); }
    }
  });

  test('Fill in dates and statuses: a suggestion\'s words are not squeezed by its button', async () => {
    const { page, close } = await inApp('/librarian/checkup');
    try {
      const r = await page.locator('.tidy-quick').first().evaluate((e) => ({ all: e.getBoundingClientRect().width, words: e.querySelector('.grow').getBoundingClientRect(), btn: e.querySelector('.btn').getBoundingClientRect() }));
      assert.ok(r.words.width > r.all * 0.75, `words are ${r.words.width} of ${r.all}`);
      assert.ok(r.btn.top >= r.words.bottom - 1, 'the button is under them');
    } finally { await close(); }
  });

  test('a check has one Back in the app', async () => {
    const { page, close } = await inApp('/librarian/checkup/check/statuses');
    try {
      assert.equal(await page.locator('.top-back').isVisible(), true);
      assert.equal(await page.locator('.tidy-back').first().isVisible(), false);
    } finally { await close(); }
  });

  test('Library: the heart and Completed fit on a small cover', async () => {
    for (const root of [0, 21]) {
      const { page, close } = await inApp('/library', { root, viewport: PHONE });
      try {
        const cut = await page.locator(`.tile[href="/game/${doneId}"] .flags`).first().evaluate((f) => {
          const [heart, status] = [...f.querySelectorAll('.badge')];
          const a = heart.getBoundingClientRect(); const b = status.getBoundingClientRect();
          return { cut: status.scrollWidth > status.clientWidth + 1, overlap: a.right > b.left && a.bottom > b.top };
        });
        assert.deepEqual(cut, { cut: false, overlap: false }, `root ${root || 'default'}`);
      } finally { await close(); }
    }
  });

  test('Settings: a row\'s value is read in full, and the search field has room under it', async () => {
    const { page, close } = await inApp('/settings');
    try {
      const cut = await page.evaluate(() => [...document.querySelectorAll('.set-row .set-val')].filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
      assert.deepEqual(cut, []);
      // a longer name wraps: neither it nor its value is cut, and they never meet
      const long = await page.locator('.set-row:has(.set-val)').evaluateAll((rows) => rows.filter((r) => r.offsetParent).map((r) => {
        const [t, v] = [r.querySelector('.ttl'), r.querySelector('.set-val')];
        const was = t.textContent; t.textContent = 'TV, calendar & API tokens';
        const ok = t.scrollWidth <= t.clientWidth + 1 && v.scrollWidth <= v.clientWidth + 1 && t.getBoundingClientRect().right <= v.getBoundingClientRect().left;
        t.textContent = was;
        return ok ? null : v.textContent;
      }).filter(Boolean));
      assert.deepEqual(long, []);
      assert.ok(await page.locator('.set-search').evaluate((e) => parseFloat(getComputedStyle(e).marginBottom)) >= 10);
    } finally { await close(); }
  });

  test('Duplicates: every card keeps its distance, with the settled one moved last', async () => {
    const { page, close } = await inApp('/librarian/duplicates');
    try {
      const gaps = await page.locator('.stack:has(> [data-dup])').evaluate((s) => {
        const r = [...s.children].map((e) => e.getBoundingClientRect()).filter((x) => x.height).sort((a, b) => a.top - b.top);
        return r.slice(1).map((x, i) => Math.round(x.top - r[i].bottom));
      });
      assert.ok(gaps.length && gaps.every((g) => g >= 10), JSON.stringify(gaps));
    } finally { await close(); }
  });

  test('Achievements: a wrapped line never starts with the separator', async () => {
    const { page, close } = await inApp('/achievements');
    try {
      await page.evaluate(() => document.querySelectorAll('[data-ao-more]').forEach((b) => b.click())); // every row, not the first five
      const bad = await page.evaluate(() => [...document.querySelectorAll('.ach-sub > span:last-child')].filter((s) => {
        const n = s.firstChild; const at = n?.data?.indexOf('·') ?? -1;
        if (at < 0) return false;
        const g = document.createRange(); g.setStart(n, at); g.setEnd(n, at + 1);
        return Math.abs(g.getBoundingClientRect().left - s.parentElement.getBoundingClientRect().left) < 2;
      }).length);
      assert.equal(bad, 0);
    } finally { await close(); }
  });

  test('Add past play grows with the text size', async () => {
    const size = async (root) => {
      const { page, close } = await inApp(`/game/${gameId}`, { root });
      try {
        await page.getByText('Add past play').first().tap();
        await page.locator('.ap-opt').first().waitFor();
        await noSideways(page);
        return await page.locator('.ap-opt').first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
      } finally { await close(); }
    };
    assert.ok(await size(28) >= 26);
  });

  test('accessibility sizes: names wrap instead of ending in dots, platforms and accounts read as rows', async () => {
    let h = await inApp('/stats', { root: 28 });
    try {
      await waitUntil(() => h.page.locator('.st-plat').count(), { message: 'platforms drawn' });
      assert.equal(await h.page.locator('.hbar .ellipsis').first().evaluate((e) => e.scrollWidth > e.clientWidth + 1), false);
      const oneLine = await h.page.locator('.st-plat .grow').evaluateAll((l) => l.every((e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getClientRects().length === 1; }));
      assert.ok(oneLine, 'a platform\'s name stays on one line');
      await noSideways(h.page);
    } finally { await h.close(); }
    h = await inApp('/accounts', { root: 28 });
    try {
      assert.ok(await width(h.page, '.acct .meta div') > 250, 'a figure per row');
      await noSideways(h.page);
    } finally { await h.close(); }
  });

  test('one very long word breaks inside its card and never widens the page', async () => {
    const LONG = 'Donaudampfschifffahrtsgesellschaftskapitän Simulator';
    const db = S.app.db;
    const top = db.prepare("SELECT id, title FROM games WHERE title = 'ELDEN RING'").get();
    db.prepare('UPDATE games SET title = ? WHERE id = ?').run(LONG, top.id);
    try {
      for (const path of ['/legend/career/all', '/', '/achievements', '/librarian/dates', `/game/${top.id}`]) {
        const { page, close } = await inApp(path, { root: 21, viewport: PHONE });
        try {
          await noSideways(page);
          const off = await page.evaluate(() => [...document.querySelectorAll('.lg-ch *, .ach-sub .ach-t, .hist-row .ttl, #view h1')]
            .filter((e) => e.getBoundingClientRect().right > innerWidth || (e.matches('.hist-row .ttl') && e.scrollWidth > e.clientWidth + 1)).map((e) => e.textContent));
          assert.deepEqual(off, [], `${path}: words stay inside`);
          if (path.startsWith('/legend/')) assert.ok(await page.locator('.lg-ch', { hasText: LONG }).count(), 'the story names the long title');
        } finally { await close(); }
      }
    } finally { db.prepare('UPDATE games SET title = ? WHERE id = ?').run(top.title, top.id); }
  });

  test('a game\'s checkup: the label sits above its words, which get the full width', async () => {
    const id = S.app.db.prepare("SELECT id FROM games WHERE title = 'ELDEN RING'").get().id;
    const { page, close } = await inApp(`/librarian/checkup/game/${id}`);
    try {
      const rows = await page.locator('.tidy-todo').evaluateAll((l) => l.map((e) => {
        const b = e.querySelector(':scope > .badge').getBoundingClientRect(); const g = e.querySelector(':scope > .grow').getBoundingClientRect();
        return { above: b.bottom <= g.top, share: g.width / e.getBoundingClientRect().width };
      }));
      assert.ok(rows.length, 'there is something to fix');
      for (const r of rows) assert.ok(r.above && r.share > 0.95, JSON.stringify(r));
    } finally { await close(); }
  });

  test('accessibility sizes: a session\'s platform dot stays on the line of its time', async () => {
    const { page, close } = await inApp('/sessions', { root: 28 });
    try {
      const apart = await page.locator('.list > .sess .sub').evaluateAll((l) => l.filter((e) => {
        const d = e.querySelector(':scope > .dot')?.getBoundingClientRect(); const w = e.querySelector(':scope > .when-c')?.getClientRects()[0];
        return d && w && (d.bottom <= w.top || d.top >= w.bottom);
      }).length);
      assert.equal(apart, 0);
      await noSideways(page);
    } finally { await close(); }
  });

  test('a library opened after its plan ended shows nothing that could only fail', async () => {
    const WRITES = ['a[href^="/librarian"]', '#g-fix', '#g-add-play', '#acc-add', '[data-sync]', '.acct [data-edit]', '.acct [data-toggle]', '#sys-reinfer', '#log-clear',
      '[data-era-add]', '[data-sug-add]', '[data-add-game]', '[data-sg-act=log]', '[data-sg-act=never]', '#dash-custom3', '[data-open=appearance]', '[data-open=import]'].join(',');
    const { page, close } = await inApp('/', { readOnly: true });
    try {
      for (const path of ['/', '/library', `/game/${gameId}`, '/accounts', '/settings', '/system', '/legends', '/stats', '/you']) {
        await page.goto(`${S.origin}${path}`);
        await waitView(page);
        const shown = await page.locator(WRITES).evaluateAll((l) => l.filter((e) => e.checkVisibility()).map((e) => e.outerHTML.slice(0, 90)));
        assert.deepEqual(shown, [], path);
      }
      await page.goto(`${S.origin}/settings`);
      await waitView(page);
      assert.ok(await page.locator('[data-open=export]').isVisible(), 'Export stays');
      assert.equal(await page.locator('.tabbar a:visible').count(), 5);
      const said = await page.evaluate(async (id) => {
        const { api } = await import('/app.js');
        return api(`/games/${id}`, { method: 'PATCH', body: { rating: 1 } }).catch((e) => e.message);
      }, gameId);
      assert.match(said, /This library is read only/);
      assert.notEqual(S.app.db.prepare('SELECT rating FROM games WHERE id = ?').get(gameId).rating, 1);
    } finally { await close(); }
  });

  test('an empty read-only library says so, with no empty card under it', async () => {
    const empty = await startApp();
    try {
      const { page, close } = await inApp('/', { readOnly: true, origin: empty.origin });
      try {
        assert.match(await page.locator('.page-h p').textContent(), /No games here yet/);
        assert.equal(await page.locator('#view .card:visible').count(), 0);
        await page.goto(`${empty.origin}/library`);
        await page.locator('#lib-items', { hasText: 'This library is read only' }).waitFor();
        assert.equal(await page.locator('#lib-items :is(.btn, a):visible').count(), 0, 'nothing offered that could only fail');
      } finally { await close(); }
    } finally { empty.close(); }
  });

  test('a filter that is on leaves the four filters on one line', async () => {
    S.app.db.prepare("INSERT OR IGNORE INTO game_tags(game_id, kind, name) VALUES (?, 'genre', 'Platform')").run(gameId); // (Genre shows once a game has one)
    for (const viewport of [SE, PHONE]) {
      const { page, close } = await inApp('/library?status=playing', { viewport });
      try {
        await page.locator('#lib-pills .pill').first().waitFor();
        const tops = await page.locator('#lib-filters .fbtn').evaluateAll((l) => l.map((e) => Math.round(e.getBoundingClientRect().top)));
        assert.equal(tops.length, 4);
        assert.equal(new Set(tops).size, 1, `${viewport.width} px: ${tops}`);
        await noSideways(page);
      } finally { await close(); }
    }
  });

  test('an empty library has nothing done yet: no full bars, no praise', async () => {
    const empty = await startApp();
    try {
      const { page, close } = await inApp('/librarian/checkup', { origin: empty.origin });
      try {
        await page.locator('.tidy-meter').first().waitFor();
        assert.deepEqual(await page.locator('.tidy-bar i').evaluateAll((l) => l.map((e) => e.getBoundingClientRect().width)), [0, 0, 0, 0]);
        assert.deepEqual(await page.locator('.tidy-meter .sub').allTextContents(), ['No games yet', 'No games played yet', 'None from before Vestigo', 'No games yet']);
      } finally { await close(); }
    } finally { empty.close(); }
  });

  test('Add a game: how you know the dates is one choice, read as one', async () => {
    const { page, close } = await inApp('/library');
    try {
      await page.getByText('Add game').locator('visible=true').first().tap();
      const modes = page.locator('#ag-mode button');
      await modes.first().waitFor();
      await modes.nth(1).tap();
      const read = await modes.evaluateAll((l) => l.map((b) => [b.getAttribute('role'), b.getAttribute('aria-checked'), b.hasAttribute('aria-pressed')]));
      assert.ok(read.every(([role, , pressed]) => role === 'radio' && !pressed), JSON.stringify(read));
      assert.deepEqual(read.map((r) => r[1]).filter((v) => v === 'true').length, 1);
    } finally { await close(); }
  });

  test('accessibility sizes: search shows whole titles, and every theme can be reached', async () => {
    let h = await inApp('/settings', { root: 28 });
    try {
      await h.page.locator('[data-open=appearance]').tap();
      const seg = h.page.locator('#appearance .seg').first();
      await seg.waitFor();
      assert.equal(await seg.evaluate((e) => e.scrollWidth > e.clientWidth + 1), false);
    } finally { await h.close(); }
    h = await inApp('/library', { root: 28 });
    try {
      await h.page.locator('.topbar [data-action=palette]').tap();
      await h.page.locator('.palette .ttl.ellipsis').first().waitFor();
      assert.equal(await h.page.locator('.palette .ellipsis').evaluateAll((l) => l.filter((e) => e.scrollWidth > e.clientWidth + 1).length), 0);
    } finally { await h.close(); }
  });
});
