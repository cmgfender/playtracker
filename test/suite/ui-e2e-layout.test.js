// Vestigo web UI, layout: bars that share one scale, one box at a time, and cards as tall as what they hold.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-layout.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, seed, openPage, waitView, skipReason, HOUR } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const NOW = Date.now();
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

let browser; let guard; let S; let gameId;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  await seed(S.ok, NOW);
  // hours of different lengths on screen: "25h" is narrower than "7h 35m"
  for (const [title, minutes] of [['Long One', 1500], ['Middle One', 455], ['Short One', 60]]) {
    const g = await S.ok('/games', { method: 'POST', body: { title, status: 'playing' } });
    gameId ||= g.id;
    for (let left = minutes, k = 0; left > 0; left -= 300, k++) {
      const end = NOW - (k + 1) * 24 * HOUR; const m = Math.min(left, 300);
      await S.ok('/sessions', { method: 'POST', body: { game_id: g.id, minutes: m, started_at: end - m * 60_000, ended_at: end } });
    }
  }
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

async function visit(path, viewport) {
  const h = await openPage(browser, S.origin, { viewport });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}

describe('Vestigo web UI: layout', UI, () => {
  for (const viewport of [DESKTOP, PHONE]) {
    test(`top games: every bar has the same track, the hours end on one line (${viewport.width}px)`, async () => {
      const h = await visit('/stats', viewport);
      const rows = await h.page.locator('#view .hbar').evaluateAll((els) => els.map((e) => ({
        track: Math.round(e.querySelector('.track').getBoundingClientRect().width),
        right: getComputedStyle(e.lastElementChild).textAlign })));
      assert.ok(rows.length >= 3, `rows: ${rows.length}`);
      assert.equal(new Set(rows.map((r) => r.track)).size, 1, `tracks: ${rows.map((r) => r.track)}`);
      assert.ok(rows.every((r) => r.right === 'right'));
      await h.close();
    });

    test(`game page: lists inside a card have no box of their own (${viewport.width}px)`, async () => {
      const h = await visit(`/game/${gameId}`, viewport);
      const boxes = await h.page.locator('#view .card > :is(.fix-list, .sd-list)').evaluateAll((els) => els.map((e) => ({
        border: getComputedStyle(e).borderTopWidth,
        out: e.getBoundingClientRect().right > e.parentElement.getBoundingClientRect().right })));
      assert.ok(boxes.length >= 2, `lists: ${boxes.length}`);
      assert.ok(boxes.every((b) => b.border === '0px' && !b.out), JSON.stringify(boxes));
      await h.close();
    });
  }

  test('achievements: a short card beside a long one is not stretched', async () => {
    const h = await visit('/achievements', DESKTOP);
    const tall = await h.page.evaluate(() => {
      const grid = document.createElement('div'); grid.className = 'grid grid-2';
      grid.innerHTML = '<div class="card" style="height:600px"></div><div class="card">short</div>';
      document.querySelector('#view').append(grid);
      return grid.lastElementChild.getBoundingClientRect().height;
    });
    assert.ok(tall < 120, `short card: ${tall}px`);
    await h.close();
  });

  test('trophies: the bars of what is next line up when one name wraps', async () => {
    const h = await visit('/milestones', DESKTOP);
    const tops = await h.page.evaluate(() => {
      const tile = (name) => `<div class="ms-next"><div>${name}</div><div class="ms-bar"></div><div>1 of 2</div></div>`;
      const grid = document.createElement('div'); grid.className = 'ms-next-grid'; grid.style.width = '480px';
      grid.innerHTML = tile('Short') + tile('A name long enough to need a second line in its own column');
      document.querySelector('#view').append(grid);
      return [...grid.querySelectorAll('.ms-bar')].map((e) => Math.round(e.getBoundingClientRect().top));
    });
    assert.equal(tops[0], tops[1]);
    await h.close();
  });

  for (const viewport of [{ width: 1024, height: 768 }, { width: 820, height: 1180 }]) {
    test(`tablet: controls stay on one line and no figure is cut (${viewport.width}px)`, async () => {
      const h = await visit('/stats', viewport);
      const middles = (sel) => h.page.locator(sel).evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); }));
      const bar = await middles('#st-range, #st-year, #st-plat');
      assert.equal(bar.length, 3);
      assert.ok(Math.max(...bar) - Math.min(...bar) <= 2, `Activity's filters: ${bar}`);
      // five figures fill both of their rows
      const ends = await h.page.locator('#st-body .kpis > .kpi').evaluateAll((els) => {
        const rows = {}; for (const e of els) { const r = e.getBoundingClientRect(); rows[Math.round(r.top)] = Math.round(r.right); } return Object.values(rows); });
      assert.equal(ends.length, 2);
      assert.ok(Math.abs(ends[0] - ends[1]) <= 1, `row ends: ${ends}`);

      await h.page.goto(`${S.origin}/game/${gameId}`); await waitView(h.page); await h.settle();
      const pair = await middles('.hero-play > *');
      assert.equal(pair.length, 2);
      assert.ok(Math.abs(pair[0] - pair[1]) <= 2, `Captures and Add play: ${pair}`);

      await h.page.goto(`${S.origin}/insights`); await waitView(h.page);
      await h.page.locator('.strip-box .kpi').first().waitFor();
      const cut = await h.page.locator('.strip-box .kpi').evaluateAll((els) => els.filter((e) => {
        const label = e.querySelector('.label'); const value = e.querySelector('.value');
        return value.scrollWidth > value.clientWidth + 1 || label.scrollWidth > label.clientWidth + 1
          || label.getBoundingClientRect().height > 24;
      }).map((e) => e.textContent));
      assert.deepEqual(cut, []);
      await h.close();
    });
  }

  test('a session with a long time keeps it beside its platform dot in a narrow card', async () => {
    const h = await visit('/sessions', DESKTOP);
    const row = await h.page.evaluate(() => {
      const box = document.createElement('div'); box.className = 'list'; box.style.width = '330px';
      box.innerHTML = '<div class="item sess"><div class="grow"><div class="ttl">Game</div><div class="sub"><span class="dot"></span><span class="when has-b">sometime between 10:30 PM and 8 PM the next day</span><span class="badge">≈</span></div></div><b>1h 24m</b></div>';
      document.querySelector('#view').append(box);
      const [dot, when, badge] = [...box.querySelector('.sub').children].map((e) => e.getBoundingClientRect());
      return { beside: dot.top >= when.top && dot.bottom <= when.bottom, badge: badge.top < when.bottom };
    });
    assert.deepEqual(row, { beside: true, badge: true });
    await h.close();
  });

  test('phone: a long day and time wrap beside their platform dot, never under it', async () => {
    const h = await visit('/sessions', PHONE);
    const row = await h.page.evaluate(() => {
      const box = document.createElement('div'); box.className = 'list'; box.style.width = '300px';
      box.innerHTML = '<div class="item sess"><div class="grow"><div class="ttl">Game</div><div class="sub"><span class="dot"></span><span class="when"></span><span class="when-c">Yesterday · ~10:30\u00a0PM–11:30\u00a0PM</span></div></div><div class="amt">1h 24m</div><button class="btn ghost sm icon">x</button></div>';
      document.querySelector('#view').append(box);
      const dot = box.querySelector('.dot').getBoundingClientRect(); const when = box.querySelector('.when-c').getBoundingClientRect();
      return { beside: dot.top >= when.top && dot.bottom <= when.bottom && dot.right <= when.left, height: box.querySelector('.item').getBoundingClientRect().height <= 64 };
    });
    assert.deepEqual(row, { beside: true, height: true });
    await h.close();
  });

  test('a session note has its dot between it and the time, and none in front of a line of its own', async () => {
    const h = await visit('/sessions', DESKTOP);
    const at = (width) => h.page.evaluate((w) => {
      const box = document.createElement('div'); box.className = 'list'; box.style.width = `${w}px`;
      box.innerHTML = '<div class="item sess"><div class="grow"><div class="ttl">Game</div><div class="sub"><span class="dot"></span><span class="when">6:15 PM – 7:50 PM</span><span class="note"><span class="ellipsis">First loop, crashed into the sun</span></span></div></div><b>1h 24m</b></div>';
      document.querySelector('#view').append(box);
      const sub = box.querySelector('.sub').getBoundingClientRect(); const note = box.querySelector('.note'); const when = box.querySelector('.when').getBoundingClientRect();
      const left = note.getBoundingClientRect().left; const dot = left + parseFloat(getComputedStyle(note, '::before').left);
      const out = { sameLine: note.getBoundingClientRect().top < when.bottom, dotShown: dot > sub.left, clipped: getComputedStyle(box.querySelector('.sub')).overflowX, flush: Math.abs(left - sub.left) < 1 };
      box.remove();
      return out;
    }, width);
    assert.deepEqual(await at(600), { sameLine: true, dotShown: true, clipped: 'clip', flush: false });
    assert.deepEqual(await at(300), { sameLine: false, dotShown: false, clipped: 'clip', flush: true });
    await h.close();
  });

  test('a small cover without art shows its initials, not its title in tiny letters', async () => {
    const h = await visit('/sessions', DESKTOP);
    const shown = await h.page.evaluate(() => [36, 72, 150].map((w) => {
      const box = document.createElement('div');
      box.innerHTML = `<div class="cover" style="width:${w}px"><div class="ph"><span class="full">Marvel’s Spider-Man 2</span><span class="ini">MS</span></div></div>`;
      document.querySelector('#view').append(box);
      return [...box.querySelectorAll('.ph > span')].filter((x) => getComputedStyle(x).display !== 'none').map((x) => x.className).join();
    }));
    assert.deepEqual(shown.slice(1), ['ini', 'full']);
    assert.notEqual(shown[0], 'full');
    await h.close();
  });

  test('phone: the word Back starts on the page edge', async () => {
    const h = await visit(`/game/${gameId}`, PHONE);
    const { icon, edge } = await h.page.evaluate(() => ({
      icon: document.querySelector('#view .page-back svg').getBoundingClientRect().left,
      edge: document.querySelector('#view .hero').getBoundingClientRect().left }));
    assert.ok(Math.abs(icon - edge) <= 2, `icon ${icon}, page ${edge}`);
    await h.close();
  });

  test('today: with play on record, finding a game is not a second main button', async () => {
    const h = await visit('/', DESKTOP);
    const find = h.page.locator('#view .lo-actions [data-action="palette"]');
    await find.waitFor();
    assert.equal(await find.evaluate((e) => e.classList.contains('primary')), false);
    await h.close();
  });

  test('phone sessions: a time spread over a check (~) is not followed by a half-cut mark', async () => {
    const h = await visit('/sessions', PHONE);
    // a session known only from two checks, as the page itself writes it
    const mark = await h.page.evaluate(async (now) => {
      const { sessionItem } = await import('/pages/shared.js');
      const ten = new Date(now).setHours(10, 0, 0, 0) - 24 * 3600e3; // 10 AM to 2 PM: no one part of the day holds it
      const list = document.createElement('div'); list.className = 'card list';
      list.innerHTML = sessionItem({ id: 1, game_id: 1, title: 'Balatro', platform: 'steam', kind: 'session', source: 'sync', confidence: 'medium', minutes: 67, window_start: ten, window_end: ten + 4 * 3600e3 });
      document.querySelector('#view').append(list);
      const e = list.querySelector('.sub .badge.approx');
      return { there: !!e, width: e?.getBoundingClientRect().width, time: list.querySelector('.when-c')?.textContent };
    }, NOW);
    assert.ok(mark.there && /^(~|time unknown)/.test(mark.time), JSON.stringify(mark));
    assert.equal(mark.width, 0, 'the "~" already says it');
    await h.close();
  });

  test('recent fixes: the type filter stands clear of the list under it', async () => {
    const h = await visit('/librarian/fixes', PHONE);
    const gap = await h.page.evaluate(() => {
      const s = document.querySelector('.lr-log-filter + select').getBoundingClientRect();
      return document.querySelector('#fix-log').getBoundingClientRect().top - s.bottom;
    });
    assert.ok(gap >= 12, `gap: ${gap}px`);
    await h.close();
  });

  test('activity: Platforms stands as tall as its content fills, with hours beside each share', async () => {
    const h = await visit('/stats', DESKTOP);
    const { ring, row, text } = await h.page.locator('.st-trio .donut-wrap').evaluate((e) => ({
      ring: e.querySelector('svg').getBoundingClientRect().bottom,
      row: e.querySelector('.st-plat').getBoundingClientRect().top,
      text: e.querySelector('.st-plat').innerText }));
    assert.ok(row >= ring, `the list starts at ${row}, the ring ends at ${ring}`);
    assert.match(text, /\dh?\s*\d+%/);
    await h.close();
  });

  test('trophies: the firsts run across a wide page and down a phone', async () => {
    for (const [viewport, across] of [[DESKTOP, true], [PHONE, false]]) {
      const h = await visit('/milestones', viewport);
      const same = await h.page.evaluate(() => {
        const list = document.createElement('ol'); list.className = 'tc-firsts';
        list.innerHTML = '<li><span class="tc-dot"></span><div>One</div></li><li><span class="tc-dot"></span><div>Two</div></li>';
        document.querySelector('#view').append(list);
        const [a, b] = [...list.children].map((e) => e.getBoundingClientRect().top);
        return a === b;
      });
      assert.equal(same, across);
      await h.close();
    }
  });

  test('you: the two reviews stand side by side on a wide page', async () => {
    const h = await visit('/you', DESKTOP);
    const tops = await h.page.locator('.you-reviews > a').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    assert.equal(tops.length, 2);
    assert.equal(tops[0], tops[1]);
    await h.close();
  });

  test('the count on the chosen section tab reads against its own background', async () => {
    const h = await visit('/librarian', DESKTOP);
    const same = await h.page.locator('.subnav .chip.on').first().evaluate((chip) => {
      const badge = chip.querySelector('.badge') || chip.appendChild(Object.assign(document.createElement('span'), { className: 'badge accent' }));
      badge.classList.remove('hide');
      return { ink: getComputedStyle(badge).color === getComputedStyle(chip).backgroundColor, paper: getComputedStyle(badge).backgroundColor === getComputedStyle(chip).color };
    });
    assert.deepEqual(same, { ink: true, paper: true });
    await h.close();
  });
});
