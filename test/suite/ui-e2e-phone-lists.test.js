// Lists and search in the iPhone app: the Library from A to Z with its letters down the edge, what a
// search can be narrowed to, the searches made before, and iOS's own search screen.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-lists.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil, labelViolations, PHONE } from './helpers/ui-e2e-harness.js';
import { fitting } from '../../public/letterindex.js';

const UI = { skip: skipReason || false };
const WORDS = ['Astral', 'Broken', 'Crimson', 'Dark', 'Elder', 'Final', 'Ghost', 'Hollow', 'Iron', 'Kings', 'Lost', 'Metal', 'Night', 'Silent', 'Tomb', 'Zelda', 'Émile', '7th'];
let browser; let guard; let S; let small;
before(async () => {
  guard = installFetchGuard();
  S = await startApp();
  seedDemo(S.app.db);
  const { db } = S.app;
  const now = Date.now();
  const game = db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES(?, ?, ?, ?)');
  const copy = db.prepare("INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES(?, 'manual', ?, ?, 60, ?)");
  for (let i = 0; i < 700; i++) {
    const title = `${WORDS[(i * 5) % WORDS.length]} Quest ${i}`;
    copy.run(game.run(title, title.toLowerCase(), now, now).lastInsertRowid, `x${i}`, title, now);
  }
  S.app.settings.set({ library_view: 'list' });
  small = await startApp();
  seedDemo(small.app.db);
  if (!skipReason) browser = await chromium.launch();
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); small?.close(); });

async function inApp(path, { app = S, search = null, vestigo = true } = {}) {
  const h = await openPage(browser, app.origin, { viewport: PHONE, phone: true, colorScheme: 'light' });
  if (vestigo) await h.page.addInitScript((search) => {
    window.felt = [];
    window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly: false, server: location.origin, version: '1.3', openSettings() {}, share() {}, haptic(k) { window.felt.push(k); }, nav() {}, pullToRefresh() {},
      ...(search ? { async search(spec, answer) { window.spec = spec; window.ask = answer; return search === 'shown'; } } : {}) });
  }, search);
  h.page.setDefaultTimeout(8000);
  await h.page.goto(`${app.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
const list = async (q) => (await fetch(`${S.origin}/api/v1/games?${q}`)).json();

describe('GET /games: where each letter starts', () => {
  test('the places are those of the whole list, either way round and narrowed', async () => {
    for (const more of ['', '&reverse=true', '&platform=steam', '&platform=manual&scope=source&reverse=true', '&q=quest']) {
      const { letters, items, total } = await list(`sort=title&letters=true&limit=5000${more}`);
      assert.equal(items.length, total);
      const of = (t) => (/^[a-z]/i.test(t) ? t[0].toUpperCase() : t.charCodeAt(0) < 97 ? '#' : '…');
      const real = [];
      items.forEach((g, offset) => { if (real.at(-1)?.letter !== of(g.title)) real.push({ letter: of(g.title), offset }); });
      assert.deepEqual(letters, real, more || 'the whole library');
    }
  });
  test('only for a list by title, and only when asked', async () => {
    assert.equal('letters' in await list('sort=title'), false);
    assert.equal('letters' in await list('sort=recent&letters=true'), false);
  });
});

test('letters that have no room give way to dots, the first and last stay', () => {
  const all = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  assert.deepEqual(fitting(all, 26), all);
  const few = fitting(all, 12);
  assert.ok(few.length <= 12);
  assert.equal(few[0], 'A'); assert.equal(few.at(-1), 'Z'); assert.equal(few[1], '•');
  assert.deepEqual(fitting(all, 3), []);
});

/** The first heading below the filters, and how far below. */
const under = (page) => page.evaluate(() => {
  const y = document.querySelector('.lib-tb').getBoundingClientRect().bottom;
  const l = [...document.querySelectorAll('.lib-letter')].map((e) => [e.textContent, Math.round(e.getBoundingClientRect().top - y)]).find((x) => x[1] >= 0);
  return l;
});
const touchLetter = async (page, letter) => {
  const b = await page.locator('.lib-index span', { hasText: letter }).boundingBox();
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
};

describe('the Library from A to Z', UI, () => {
  test('a heading over each letter; a letter far down is reached without reading all before it', async () => {
    const h = await inApp('/library?sort=title');
    try {
      const { page } = h;
      await page.locator('.lib-index span').first().waitFor();
      assert.equal(await page.locator('.lib-letter').first().textContent(), '#');
      assert.equal(await page.locator('.lib-index').getAttribute('aria-hidden'), 'true');
      assert.ok(await page.evaluate(() => document.querySelector('.lib-index span').getBoundingClientRect().top >= document.querySelector('.lib-tb').getBoundingClientRect().bottom), 'below the filters');
      await touchLetter(page, 'T');
      await waitUntil(async () => { const l = await under(page); return l?.[0] === 'T' && l[1] < 20; }, { message: 'T is at the top' });
      assert.ok((await page.evaluate(() => window.felt)).includes('selection'));
      assert.ok(await page.locator('.lib-gap').count() > 0, 'the pages between are not read');
      // up from there: what was skipped fills in, in order and once each
      for (let i = 0; i < 60 && await page.locator('.lib-gap').count(); i++) { await page.evaluate(() => window.scrollBy(0, -2500)); await page.waitForTimeout(60); }
      await waitUntil(async () => !(await page.locator('.lib-gap').count()), { message: 'every gap is filled' });
      const names = await page.locator('.lib-name').allTextContents();
      const whole = (await list('sort=title&limit=5000')).items.map((g) => g.title);
      assert.deepEqual(names, whole.slice(0, names.length));
      const heads = await page.locator('.lib-letter').allTextContents();
      assert.equal(new Set(heads).size, heads.length, 'each letter has one heading');
      // Z–A turns the letters round too
      await page.goto(`${S.origin}/library?sort=title&reverse=true`);
      await page.locator('.lib-index span').first().waitFor();
      assert.equal(await page.locator('.lib-letter').first().textContent(), 'Other');
    } finally { await h.close(); }
  });

  test('a letter touched while the next games are on their way still gets there', async () => {
    const h = await inApp('/library?sort=title');
    try {
      const { page } = h;
      await page.locator('.lib-index span').first().waitFor();
      await page.route(/\/games\?.*offset=120\b/, async (r) => { await new Promise((done) => setTimeout(done, 700)); await r.continue(); });
      const asked = page.waitForRequest(/\/games\?.*offset=120\b/);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await asked;
      await touchLetter(page, 'S');
      await waitUntil(async () => { const l = await under(page); return l?.[0] === 'S' && l[1] < 20; }, { message: 'S is at the top' });
    } finally { await h.close(); }
  });

  test('Back from a game opened after a jump is at the same place', async () => {
    const h = await inApp('/library?sort=title');
    try {
      const { page } = h;
      await page.locator('.lib-index span').first().waitFor();
      await touchLetter(page, 'S');
      await waitUntil(async () => (await under(page))?.[0] === 'S', { message: 'S' });
      await page.waitForTimeout(600);
      const row = page.locator('.lib-letter:text-is("S") ~ .li').nth(2);
      const name = await row.locator('.lib-name').textContent();
      const y = (await row.boundingBox()).y;
      await row.tap();
      await page.waitForURL('**/game/*');
      await waitView(page);
      await page.locator('.top-back').tap();
      await page.waitForURL('**/library?*');
      const again = page.locator('.li', { has: page.locator(`.lib-name:text-is("${name}")`) });
      await waitUntil(async () => Math.abs(((await again.boundingBox())?.y ?? -999) - y) < 3, { message: 'the same row, where it was' });
    } finally { await h.close(); }
  });

  test('no letters for another order, a few games, or on the website', async () => {
    for (const [path, options] of [['/library?sort=playtime', {}], ['/library?sort=title&q=final+quest+1', {}], ['/library?sort=title', { vestigo: false }]]) {
      const h = await inApp(path, options);
      try {
        await h.page.locator('#lib-items .li').first().waitFor();
        assert.equal(await h.page.locator('.lib-index, .lib-letter').count(), 0, path);
      } finally { await h.close(); }
    }
  });
});

const openSearch = async (page) => { await page.locator('.topbar [data-action="palette"]').tap(); await page.locator('#pal-list [role=option]').first().waitFor(); };
const groups = (page) => page.locator('#pal-list .pal-gh').allTextContents();

describe('search in the app', UI, () => {
  test('narrowed to games, series or pages; the keyboard stays up', async () => {
    const h = await inApp('/', { app: small });
    try {
      const { page } = h;
      await openSearch(page);
      await page.locator('#pal-q').fill('ring');
      await waitUntil(async () => (await groups(page)).join() === 'Games,Series,Actions', { message: 'everything' });
      await page.locator('[data-scope=series]').tap();
      await waitUntil(async () => (await groups(page)).join() === 'Series', { message: 'series alone' });
      assert.equal(await page.evaluate(() => document.activeElement.id), 'pal-q');
      assert.equal(await page.locator('[data-scope=series]').getAttribute('aria-pressed'), 'true');
      await page.locator('#pal-q').fill('zzqx');
      await page.locator('#pal-list .empty h2', { hasText: 'No results for “zzqx”' }).waitFor();
      await page.locator('[data-scope=pages]').tap();
      await page.locator('#pal-q').fill('');
      await waitUntil(async () => (await groups(page)).join() === 'Pages,Actions', { message: 'the pages' });
      assert.deepEqual(await labelViolations(page), []);
    } finally { await h.close(); }
  });

  test('a search that led somewhere is offered again, and can be cleared', async () => {
    const h = await inApp('/', { app: small });
    try {
      const { page } = h;
      await openSearch(page);
      assert.ok(!(await groups(page)).includes('Recent searches'));
      for (const q of ['hol', 'hollow']) {
        await page.locator('#pal-q').fill(q);
        await page.locator('#pal-list [role=option]', { hasText: 'Hollow Knight' }).first().tap();
        await page.waitForURL('**/game/*');
        await page.locator('.palette').waitFor({ state: 'detached' });
        await page.goto(`${small.origin}/`);
        await waitView(page);
        await openSearch(page);
      }
      // ("hol" was the start of "hollow")
      assert.deepEqual(await page.locator('#pal-list [role=group]').first().locator('.ttl').allTextContents(), ['hollow', 'Clear recent searches']);
      await page.locator('#pal-list').getByRole('option', { name: 'hollow', exact: true }).tap(); // (Hollow Knight is a played game below it)
      assert.equal(await page.locator('#pal-q').inputValue(), 'hollow');
      await page.locator('#pal-list [role=option]', { hasText: 'Hollow Knight' }).first().waitFor();
      await page.locator('#pal-q').fill('');
      await page.locator('#pal-list [role=option]', { hasText: 'Clear recent searches' }).tap();
      await waitUntil(async () => (await groups(page))[0] === 'Played games', { message: 'cleared' });
      assert.equal(await page.evaluate(() => localStorage.getItem('vestigo-searches')), null);
    } finally { await h.close(); }
  });

  test('the name of a hidden game is not kept', async () => {
    const id = small.app.db.prepare("SELECT id FROM games WHERE title = 'Hades'").get().id;
    small.app.db.prepare('UPDATE games SET hidden = 1 WHERE id = ?').run(id);
    const h = await inApp('/', { app: small });
    try {
      await openSearch(h.page);
      await h.page.locator('#pal-q').fill('hades');
      await h.page.locator('#pal-list [role=option]', { hasText: 'Hades' }).first().tap();
      await h.page.waitForURL(`**/game/${id}`);
      assert.equal(await h.page.evaluate(() => localStorage.getItem('vestigo-searches')), null);
    } finally { small.app.db.prepare('UPDATE games SET hidden = 0 WHERE id = ?').run(id); await h.close(); }
  });

  test('iOS’s search screen: the page answers it, and opens what is tapped', async () => {
    const h = await inApp('/library', { app: small, search: 'shown' });
    try {
      const { page } = h;
      await page.locator('.topbar [data-action="palette"]').tap();
      await page.waitForFunction(() => window.ask);
      await page.waitForTimeout(200);
      assert.equal(await page.locator('.palette').count(), 0, 'the page draws none of its own');
      const spec = await page.evaluate(() => window.spec);
      assert.deepEqual(spec.scopes.map((s) => s.id), ['all', 'games', 'series', 'pages']);
      assert.equal(spec.dark, false);
      assert.equal(spec.canAdd, true);
      const found = await page.evaluate(() => window.ask({ action: 'find', q: 'hollow', scope: 'games' }));
      assert.deepEqual(found.groups.map((g) => g.id), ['games', 'actions']); // (Add “hollow” as a game)
      const game = found.groups[0].items.find((i) => i.title === 'Hollow Knight');
      assert.equal(game.game, true);
      assert.equal(game.goes, true);
      assert.equal(found.groups[1].items[0].goes, false, 'adding a game opens a sheet');
      assert.doesNotMatch(game.sub, /&amp;|</);
      const all = await page.evaluate(() => window.ask({ action: 'find', q: '', scope: 'pages' }));
      assert.ok(all.groups.flatMap((g) => g.items).every((i) => i.symbol && i.title));
      // an answer overtaken by the next words is dropped, and its results can't be opened
      const both = await page.evaluate(() => Promise.all([window.ask({ action: 'find', q: 'ha' }), window.ask({ action: 'find', q: 'hades' })]));
      assert.equal(both[0], null);
      assert.equal(await page.evaluate((id) => window.ask({ action: 'open', id }), game.id), false);
      const id = both[1].groups[0].items[0].id;
      assert.equal(await page.evaluate((id) => window.ask({ action: 'open', id }), id), true);
      await page.waitForURL('**/game/*');
      const recent = await page.evaluate(() => window.ask({ action: 'find', q: '' }));
      assert.equal(recent.groups[0].id, 'recent');
      assert.equal(recent.groups[0].items[0].again, 'hades');
      await page.evaluate(() => window.ask({ action: 'forget' }));
      assert.notEqual((await page.evaluate(() => window.ask({ action: 'find', q: '' }))).groups[0].id, 'recent');
    } finally { await h.close(); }
  });

  test('where iOS could not show it, the page’s own opens', async () => {
    const h = await inApp('/library', { app: small, search: 'no' });
    try {
      await h.page.locator('.topbar [data-action="palette"]').tap();
      await h.page.locator('.palette #pal-q').waitFor();
    } finally { await h.close(); }
  });
});
