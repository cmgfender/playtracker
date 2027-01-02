// Vestigo web UI, end to end: "What should I play?" on Home and in its dialog (command palette, P):
// the card renders the API's picks with their reasons, Pick again rerolls without repeating and
// says so in a live region, the time and mood choices change the picks (and are remembered), Not
// now / Never set a game aside (undo from the toast or from "Set aside"), Log session opens the
// Log a session dialog with the game and the time chosen, the card is a Home section that can be
// hidden, and it fits phone screens.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-suggest.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  chromium, installFetchGuard, startApp, seed, seedAchievements, openPage, waitView, overflow, waitUntil, toast, modalReady, invariantViolations, labelViolations, DESKTOP, PHONE, PHONE_SMALL, skipReason,
} from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const NOW = Date.now();

let browser;
let guard;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  guard?.restore();
});

const clean = (h, allow = []) => {
  assert.deepEqual(h.rec.pageErrors, [], 'no uncaught page errors');
  assert.deepEqual(h.unexpectedConsole(allow), [], 'no unexpected console errors');
  assert.deepEqual(h.rec.dialogs, [], 'no unexpected browser dialogs');
};

describe('What should I play?', UI, () => {
  let S; let D;
  before(async () => {
    S = await startApp();
    D = await seed(S.ok, NOW);
    D.ach = await seedAchievements(S.ok, S.db, D.ids.zelda); // some unlocked, two locked
  });
  after(() => {
    assert.deepEqual(guard.external, [], 'no server-side request left 127.0.0.1');
    assert.deepEqual(invariantViolations(S.db), [], 'sessions add up to every lifetime total');
    S?.close();
  });

  /** Home, with this device's choices preset (minutes, mode) or none. */
  async function home(opts = {}, choice = null) {
    const h = await openPage(browser, S.origin, opts);
    if (choice) await h.ctx.addInitScript((c) => { try { localStorage.setItem('vg-suggest', JSON.stringify(c)); } catch { /* */ } }, choice);
    await h.page.goto(`${S.origin}/`);
    await waitView(h.page);
    await picked(h.page);
    await h.settle();
    return h;
  }
  const card = (page) => page.locator('#dash-suggest');
  /** Wait for the picks (or the empty state) to be on screen. */
  const picked = (page, root = '#dash-suggest') => page.locator(`${root} .sg-body:not([aria-busy]) :is(.sg-main, .sg-empty)`).first().waitFor();
  const mainTitle = (page, root = '#dash-suggest') => page.locator(`${root} .sg-title`).innerText().then((t) => t.trim());
  const altTitles = (page, root = '#dash-suggest') => page.locator(`${root} .sg-alt .ttl`).allInnerTexts().then((x) => x.map((t) => t.trim()));
  const reasons = (page, root = '#dash-suggest') => page.locator(`${root} .sg-why li`).allInnerTexts().then((x) => x.map((t) => t.trim()));
  const api = (q) => S.ok(`/suggest?${new URLSearchParams(q)}`);

  test('Not in my library: games you do not have, onto the wish list or set aside, each undone', async () => {
    const igdb = S.app.igdb;
    const kept = { configured: igdb.configured, query: igdb.query };
    const game = (id, name, score) => ({ id, name, url: `https://www.igdb.com/games/g${id}`, total_rating: score, total_rating_count: 900, first_release_date: 1_500_000_000, game_type: 0,
      platforms: [6, 48, 49, 130, 167].map((x) => ({ id: x, name: `P${x}` })), genres: [{ name: 'Adventure' }], summary: id === 1 ? 'A harbor at night. You row.' : undefined });
    const all = [game(1, 'Quiet Harbor', 95), game(2, 'Lantern Road', 90), game(3, 'Paper Moons', 85), game(4, 'Glass Orchard', 80)];
    let h = await home({ viewport: PHONE_SMALL }, { mode: 'outside', minutes: 60 });
    try {
      assert.match(await card(h.page).locator('.sg-empty').innerText(), /This needs game details from IGDB/);
      assert.equal(await card(h.page).getByRole('link', { name: 'set it up in Settings' }).getAttribute('href'), '/settings#metadata');
      clean(h);
      await h.close();
      igdb.configured = () => true;
      igdb.query = async (endpoint, body) => { const ids = body.match(/where id = \(([^)]*)\)/)?.[1].split(',').map(Number); return endpoint !== 'games' ? [] : ids ? all.filter((g) => ids.includes(g.id)) : / offset 0;/.test(body) ? all : []; };
      h = await home({ viewport: PHONE_SMALL });
      const { page } = h;
      await card(page).getByRole('combobox', { name: 'Mood' }).selectOption('outside');
      await card(page).locator('[data-sg-how]').waitFor();
      assert.equal(await mainTitle(page), 'Quiet Harbor');
      assert.match(await card(page).locator('[data-sg-how]').innerText(), /^Vestigo can’t guess your ratings yet: that takes 40 rated games, and you have \d+\. These are the ones IGDB’s players rate highest\.$/);
      assert.ok(!(await card(page).getByRole('button', { name: '1 hour', exact: true }).isVisible()), 'no session to fit');
      assert.equal(await card(page).locator('.sg-about').innerText(), 'A harbor at night.');
      if (process.env.SHOTS) await card(page).screenshot({ path: `${process.env.SHOTS}/vestigo-outside.png` });
      const size = await overflow(page, PHONE_SMALL.width);
      assert.ok(size.doc <= size.client, JSON.stringify(size));
      assert.deepEqual(await labelViolations(page), []);
      const now = (title) => waitUntil(async () => (await mainTitle(page)) === title, { message: `the main pick is ${title}` });

      await card(page).getByRole('button', { name: 'Add to wishlist' }).click();
      await now('Lantern Road');
      assert.equal(S.db.prepare("SELECT status FROM games WHERE title = 'Quiet Harbor'").get()?.status, 'wishlist');
      await page.locator('.toast', { hasText: 'Quiet Harbor is on your wishlist' }).getByRole('button', { name: 'Undo' }).click();
      await now('Quiet Harbor');
      assert.equal(S.db.prepare("SELECT 1 FROM games WHERE title = 'Quiet Harbor'").get(), undefined);

      await card(page).getByRole('button', { name: 'Not for me' }).click();
      await now('Lantern Road');
      await card(page).getByRole('button', { name: '1 game set aside' }).click();
      await modalReady(page);
      await page.getByRole('button', { name: 'Allow again: Quiet Harbor' }).click();
      await page.keyboard.press('Escape');
      await now('Quiet Harbor');

      const box = card(page).getByRole('searchbox', { name: 'Say what you’re after' });
      await box.fill('paper');
      await page.keyboard.press('Enter');
      await now('Paper Moons');
      assert.match(await card(page).locator('[data-sg-asked]').innerText(), /^Looking for: “paper”/);
      await card(page).getByRole('button', { name: 'Clear' }).click();
      await now('Quiet Harbor');

      await card(page).getByRole('button', { name: 'Pick again' }).click();
      await now('Glass Orchard');
      await card(page).getByRole('button', { name: 'I’ve played it' }).click();
      await modalReady(page);
      assert.equal(await page.locator('#ag-title').inputValue(), 'Glass Orchard');
      clean(h);
    } finally {
      Object.assign(igdb, kept);
      S.db.prepare("DELETE FROM settings WHERE key = 'suggest_outside'").run();
      await h.close?.();
    }
  });

  test('plain words narrow the picks, and "Not in the mood tonight" says when it ends and can be reset', async () => {
    const h = await home({ viewport: PHONE_SMALL });
    const { page } = h;
    try {
      const first = await mainTitle(page);
      const box = card(page).getByRole('searchbox', { name: 'Say what you’re after' });
      await box.fill(first);
      await page.keyboard.press('Enter');
      const asked = card(page).locator('[data-sg-asked]');
      await asked.waitFor();
      assert.match(await asked.innerText(), /^Looking for:/);
      assert.equal(await mainTitle(page), first);
      if (process.env.SHOTS) await card(page).screenshot({ path: `${process.env.SHOTS}/vestigo-ask.png` });
      const size = await overflow(page, PHONE_SMALL.width);
      assert.ok(size.doc <= size.client, JSON.stringify(size));
      assert.deepEqual(await labelViolations(page), []);
      await box.fill('qwerty');
      await page.keyboard.press('Enter');
      await page.getByText('Vestigo didn’t catch that').waitFor();
      await asked.getByRole('button', { name: 'Clear' }).click();
      await asked.waitFor({ state: 'detached' });
      assert.equal(await box.inputValue(), '');
      await card(page).getByRole('button', { name: 'More', exact: true }).click();
      await page.getByRole('button', { name: /Not in the mood tonight/ }).click();
      const note = card(page).locator('[data-sg-tonight]');
      await note.waitFor();
      assert.match(await note.innerText(), new RegExp(`Not in the mood for ${first}.*Back to normal at`));
      assert.notEqual(await mainTitle(page), first);
      if (process.env.SHOTS) await card(page).screenshot({ path: `${process.env.SHOTS}/vestigo-mood.png` });
      await note.getByRole('button', { name: 'Reset' }).click();
      await note.waitFor({ state: 'detached' });
      clean(h);
    } finally { S.db.prepare("DELETE FROM settings WHERE key = 'suggest_tonight'").run(); await h.close?.(); }
  });

  test('Your taste: what the library says, tuned from the picker, on a phone', async () => {
    const tag = S.db.prepare("INSERT OR IGNORE INTO game_tags(game_id, kind, name) SELECT id, 'genre', ? FROM games WHERE id % ? = 0");
    ['Test role-playing', 'Test puzzle', 'Test racing', 'Test shooter', 'Test strategy', 'Test platform'].forEach((n, i) => tag.run(n, i + 1));
    const h = await home({ viewport: PHONE_SMALL });
    const { page } = h;
    try {
      await card(page).getByRole('button', { name: 'Your taste' }).click();
      const box = page.getByRole('dialog');
      await box.getByRole('heading', { name: 'Genres' }).waitFor();
      const less = box.locator('[data-kind=genre][data-taste=less]').first();
      const name = await less.getAttribute('data-name');
      await less.click();
      await box.locator('[data-taste=less].on').first().waitFor();
      await box.getByRole('radio', { name: 'Shorter' }).click();
      await box.locator('[data-name=length][data-taste=less].on').waitFor();
      assert.equal(await less.getAttribute('aria-checked'), 'true');
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/vestigo-taste.png` });
      const size = await overflow(page, PHONE_SMALL.width);
      assert.ok(size.doc <= size.client, JSON.stringify(size));
      assert.deepEqual(await labelViolations(page), []);
      assert.ok(JSON.parse(S.db.prepare("SELECT value FROM settings WHERE key = 'suggest_taste'").get().value).genre[name]);
      assert.deepEqual(JSON.parse(S.db.prepare("SELECT value FROM settings WHERE key = 'suggest_taste'").get().value).dial, { length: 'less' });
      // a lot shows once the dial points somewhere, and Never rules a genre out
      const lot = box.getByRole('button', { name: 'A lot: Length' });
      assert.equal(await box.getByRole('button', { name: 'A lot: Age' }).count(), 0);
      await lot.click();
      await box.locator('[data-firm=length].on[aria-pressed=true]').waitFor();
      await box.locator(`[data-kind=genre][data-taste=never][data-name="${name}"]`).click();
      await box.locator('[data-taste=never].on').waitFor();
      const kept = JSON.parse(S.db.prepare("SELECT value FROM settings WHERE key = 'suggest_taste'").get().value);
      assert.deepEqual([kept.firm, kept.genre[name]], [{ length: true }, 'never']);
      const wide = await overflow(page, PHONE_SMALL.width);
      assert.ok(wide.doc <= wide.client, JSON.stringify(wide));
      assert.deepEqual(await labelViolations(page), []);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/vestigo-taste-never.png` });
      await box.getByRole('button', { name: 'Start over' }).click();
      await box.locator('[data-taste=less].on, [data-taste=never].on, [data-firm].on').first().waitFor({ state: 'detached' });
      clean(h);
    } finally { S.db.prepare("DELETE FROM settings WHERE key = 'suggest_taste'").run(); S.db.prepare("DELETE FROM game_tags WHERE name LIKE 'Test %'").run(); await h.close?.(); }
  });

  test('Who’s playing: narrows the picks, says why there are none, and is not remembered', async () => {
    S.db.prepare("INSERT OR IGNORE INTO game_tags(game_id, kind, name) VALUES (?, 'mode', 'Split screen')").run(D.ids.ori);
    const h = await home({ viewport: PHONE_SMALL }, { mode: 'new' });
    const { page } = h;
    try {
      const who = card(page).getByLabel('Who’s playing');
      await who.selectOption('couch');
      await waitUntil(async () => (await card(page).locator('.sg-alt').count()) === 0 && (await mainTitle(page)) === 'Ori and the Will of the Wisps', { message: 'only the one for a couch' });
      await who.selectOption('online');
      await card(page).locator('.sg-empty', { hasText: 'not known to be for playing online' }).waitFor();
      const size = await overflow(page, PHONE_SMALL.width);
      assert.ok(size.doc <= size.client, JSON.stringify(size));
      await page.reload();
      await card(page).locator('.sg-main .sg-title').waitFor();
      assert.equal(await card(page).getByLabel('Who’s playing').inputValue(), '');
      clean(h);
    } finally { S.db.prepare("DELETE FROM game_tags WHERE name = 'Split screen' AND game_id = ?").run(D.ids.ori); await h.close(); }
  });

  test('More, Tune your picks: shows what the picks would be, keeps nothing until told to, and can be undone', async () => {
    const h = await home({ viewport: PHONE }, { mode: 'new' });
    const { page } = h;
    const kept = async () => { const { tuned } = await S.ok('/suggest/taste'); return Object.assign({}, ...Object.values(tuned)); };
    try {
      const first = await mainTitle(page);
      await card(page).locator('[data-sg-act=tell]').click();
      await page.locator('[data-fb-say=tune]').click();
      const dlg = page.locator('.modal.sg-tune');
      await dlg.waitFor();
      assert.ok(await dlg.locator('[data-tune-keep]').isDisabled());
      await dlg.locator('[data-name=length][data-taste=less]').click();
      await dlg.locator('.sg-next-list li').first().waitFor();
      const would = await dlg.locator('.sg-next-list .nm').allInnerTexts();
      assert.deepEqual(await kept(), {}, 'a look keeps nothing');
      const box = await dlg.locator('.sg-next').boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= PHONE.width && box.y + box.height <= PHONE.height, 'in view while you choose');
      // back to where it was: nothing to keep
      await dlg.locator('[data-name=length][data-taste=same]').click();
      assert.ok(await dlg.locator('[data-tune-keep]').isDisabled());
      await dlg.locator('[data-name=length][data-taste=less]').click();
      await dlg.locator('[data-tune-keep]').click();
      await dlg.waitFor({ state: 'detached' });
      assert.deepEqual(await kept(), { length: 'less' });
      await waitUntil(async () => (await mainTitle(page)) === would[0], { message: `the pick is ${would[0]}, as shown` });
      await page.getByRole('button', { name: 'Undo' }).click();
      await waitUntil(async () => !Object.keys(await kept()).length && (await mainTitle(page)) === first, { message: 'undone' });
      clean(h);
    } finally { await S.ok('/suggest/taste', { method: 'POST', body: { clear: true } }); await h.close(); }
  });

  test('Home card: the API\'s main pick and two alternates with their reasons; labelled controls; links to the game', async () => {
    const h = await home();
    const { page } = h;
    try {
      assert.equal(await card(page).locator('.card-h h2').innerText(), 'What should I play?');
      assert.equal(await card(page).getAttribute('role'), 'region');
      const want = await api({ minutes: '60', mode: 'auto' });
      assert.equal(want.picks.length, 3);
      assert.equal(await mainTitle(page), want.picks[0].title);
      assert.deepEqual(await altTitles(page), want.picks.slice(1).map((p) => p.title));
      assert.deepEqual(await reasons(page), want.picks[0].reasons.map((r) => r.text));
      assert.equal(await card(page).locator('.sg-title a').getAttribute('href'), `/game/${want.picks[0].game_id}`);
      assert.ok(!want.picks.some((p) => p.title === 'Celeste'), 'the game played most in the last 3 days is left for Keep going');
      assert.ok(!want.picks.some((p) => p.title === 'Hades'), 'completed games are never suggested');
      // controls: a radio group of times (1h by default), a labelled mood select, the platforms
      const time = card(page).locator('.seg');
      assert.equal(await time.getAttribute('role'), 'radiogroup');
      assert.equal(await time.getAttribute('aria-label'), 'Time you have');
      assert.equal(await time.locator('[aria-checked=true]').innerText(), '1h');
      assert.equal(await card(page).locator('[data-sg-mode]').getAttribute('aria-label'), 'Mood');
      assert.deepEqual(await card(page).locator('[data-sg-mode] option').allInnerTexts(), ['Best match', 'Quick fix', 'Keep going', 'Finish something', 'Start something new', 'Give it a real try', 'Rediscover', 'Surprise me', 'Not in my library']);
      assert.match(await card(page).locator('.sg-foot').innerText(), /Picks include games you may need to install/);
      assert.match(await card(page).locator('[data-sg-count]').innerText(), /^\d+ games considered$/);
      assert.equal(await card(page).locator('[aria-live=polite]').count(), 1, 'a live region for rerolls');
      assert.deepEqual(await labelViolations(page), [], 'every control has a name');
      // the title opens the game
      await card(page).locator('.sg-title a').click();
      await waitUntil(() => new URL(page.url()).pathname === `/game/${want.picks[0].game_id}`, { message: 'game page' });
      clean(h);
    } finally { await h.close(); }
  });

  test('Pick again: three new games each time (announced, focus stays), then starts over; an alternate becomes the main pick', async () => {
    const h = await home();
    const { page } = h;
    try {
      const seen = [await mainTitle(page), ...(await altTitles(page))];
      const again = card(page).locator('[data-sg-act=again]');
      await again.focus();
      await page.keyboard.press('Enter');
      await waitUntil(async () => !seen.includes(await mainTitle(page)), { message: 'a new main pick' });
      const next = [await mainTitle(page), ...(await altTitles(page))];
      assert.ok(next.every((t) => !seen.includes(t)), `no repeats: ${seen} then ${next}`);
      await waitUntil(async () => (await card(page).locator('[aria-live=polite]').textContent()).startsWith(`Suggested: ${next[0]}`), { message: 'the live region names the new pick' });
      assert.equal(await page.evaluate(() => document.activeElement?.dataset.sgAct), 'again', 'focus stays on Pick again');
      // the library has 5 candidates (Celeste was just played, Hades is completed): the third round starts over
      await again.click();
      await toast(page, 'That was every match');
      assert.equal(await mainTitle(page), seen[0], 'back to the best match');
      // an alternate swaps with the main pick
      const alt = (await altTitles(page))[0];
      await card(page).locator('[data-sg-swap="1"]').click();
      assert.equal(await mainTitle(page), alt);
      assert.equal((await altTitles(page))[0], seen[0]);
      await waitUntil(async () => (await card(page).locator('[aria-live=polite]').textContent()) === `Showing ${alt}`);
      clean(h);
    } finally { await h.close(); }
  });

  test('time and mood: the picks follow them, and this device remembers them', async () => {
    const h = await home();
    const { page } = h;
    try {
      await card(page).locator('[data-sg-min="15"]').click();
      const q15 = await api({ minutes: '15', mode: 'auto' });
      await waitUntil(async () => (await mainTitle(page)) === q15.picks[0].title && (await altTitles(page)).join() === q15.picks.slice(1).map((p) => p.title).join(), { message: 'picks for 15 minutes' });
      await card(page).locator('[data-sg-mode]').selectOption('rediscover');
      await waitUntil(async () => (await mainTitle(page)) === 'Stardew Valley', { message: 'Rediscover: 80h, untouched for months' });
      assert.match((await reasons(page))[0], /^80h played, untouched for \d+ (months|years?)$/);
      await card(page).locator('[data-sg-mode]').selectOption('new');
      await waitUntil(async () => (await mainTitle(page)) === 'Ori and the Will of the Wisps', { message: 'Start something new: the backlog game never played' });
      assert.equal((await reasons(page))[0], 'No play recorded, added to your backlog today');
      assert.equal(await card(page).locator('[data-sg-chase]').isVisible(), false, 'Include beaten is a Finish something option');
      await card(page).locator('[data-sg-mode]').selectOption('finish');
      assert.equal(await card(page).locator('[data-sg-chase]').isVisible(), true);
      await waitUntil(async () => (await mainTitle(page)) === 'Zelda: TotK', { message: 'Finish something: the game with achievements left' });
      const unlocked = D.ach.items.filter((x) => x.unlocked).length;
      assert.equal((await reasons(page))[0], `${Math.floor((unlocked * 1000) / D.ach.items.length) / 10}% of achievements, ${D.ach.items.length - unlocked} left`);
      // remembered on this device
      await page.reload();
      await waitView(page);
      await picked(page);
      assert.equal(await card(page).locator('.seg [aria-checked=true]').innerText(), '15m');
      assert.equal(await card(page).locator('[data-sg-mode]').inputValue(), 'finish');
      // a mode with nothing to offer says so, and still shows the closest
      await S.ok(`/games/${D.ids.ori}`, { method: 'PATCH', body: { status: 'wishlist' } });
      await card(page).locator('[data-sg-mode]').selectOption('new');
      await card(page).locator('.sg-nomatch').waitFor();
      assert.match(await card(page).locator('.sg-nomatch').innerText(), /Nothing in your library fits “Start something new” yet/);
      await S.ok(`/games/${D.ids.ori}`, { method: 'PATCH', body: { status: 'backlog' } });
      clean(h);
    } finally {
      await h.close();
    }
  });

  test('Not now and Never: set aside with an Undo, listed under "Set aside" with Allow again', async () => {
    const h = await home({}, { minutes: 60, mode: 'new' });
    const { page } = h;
    try {
      assert.equal(await mainTitle(page), 'Ori and the Will of the Wisps');
      await card(page).locator('[data-sg-act=snooze]').click();
      assert.match(await toast(page, 'Not now'), /Ori and the Will of the Wisps is left out for 7 days/);
      await waitUntil(async () => (await mainTitle(page)) !== 'Ori and the Will of the Wisps', { message: 'the next pick moves up' });
      const fb = await S.ok('/suggest/feedback');
      assert.deepEqual(fb.items.map((x) => [x.game_id, x.action]), [[D.ids.ori, 'snooze']]);
      assert.ok(Math.abs(fb.items[0].until - (Date.now() + 7 * 86_400_000)) < 120_000, 'for a week');
      assert.equal(await card(page).locator('[data-sg-act=manage]').innerText(), '1 game set aside');
      // undo from the toast
      await page.locator('#toasts .toast-act', { hasText: 'Undo' }).click();
      await waitUntil(async () => (await mainTitle(page)) === 'Ori and the Will of the Wisps', { message: 'back after Undo' });
      assert.deepEqual((await S.ok('/suggest/feedback')).items, []);
      // never: until allowed again from the list
      assert.equal(await card(page).locator('[data-sg-act=never]').count(), 0, 'no one-tap permanent dismissal');
      await card(page).locator('[data-sg-act=tell]').click();
      await page.locator('.modal [data-fb-say=never]').click();
      await toast(page, 'will not be suggested again');
      await waitUntil(async () => (await mainTitle(page)) !== 'Ori and the Will of the Wisps');
      await card(page).locator('[data-sg-act=manage]').click();
      const dlg = page.locator('.modal', { hasText: 'Set aside' });
      await dlg.waitFor();
      assert.match(await dlg.locator('.item').textContent(), /Ori and the Will of the Wisps\s*Never suggested/);
      await dlg.locator('[data-fb-reset]').click();
      await toast(page, 'can be suggested again');
      assert.match(await dlg.innerText(), /Nothing is set aside/);
      await page.keyboard.press('Escape');
      await waitUntil(async () => (await mainTitle(page)) === 'Ori and the Will of the Wisps', { message: 'suggested again' });
      clean(h);
    } finally { await h.close(); }
  });

  test('More: a status says most of it and is set for you; Not for me and a pick you took up are kept', async () => {
    const h = await home({}, { minutes: 60, mode: 'new' });
    const { page } = h;
    const ORI = 'Ori and the Will of the Wisps';
    const more = async () => { await card(page).locator('[data-sg-act=tell]').click(); const d = page.locator('.modal', { hasText: 'More about this pick' }); await d.waitFor(); return d; };
    try {
      assert.equal(await mainTitle(page), ORI);
      // I want to play this: already in the backlog, so it is only noted, and the card leads to what came of it
      let dlg = await more();
      assert.deepEqual(await dlg.locator('[data-fb-say] b').allInnerTexts(), ['I want to play this', 'I played this already', 'Not in the mood tonight', 'Never suggest this game', 'Not for me', 'Tune your picks'], 'never opened, no length known: nothing about trying it or its length');
      await dlg.locator('[data-fb-say=want]').click();
      assert.match(await toast(page, 'Noted'), /Ori and the Will of the Wisps is one you want to play/);
      assert.equal((await S.ok('/suggest/feedback')).outcomes.wanted, 1);
      assert.equal((await S.ok(`/games/${D.ids.ori}`)).status, 'backlog');
      await waitUntil(async () => (await card(page).locator('[data-sg-act=manage]').count()) === 1, { message: 'a way to what came of it' });
      assert.equal(await card(page).locator('[data-sg-act=manage]').innerText(), 'How picks turned out');
      await card(page).locator('[data-sg-act=manage]').click();
      const list = page.locator('.modal', { hasText: 'Set aside' });
      assert.equal(await list.locator('[data-fb-came]').innerText(), 'You took up 1 pick. None started yet.');
      await page.keyboard.press('Escape');
      await S.ok('/suggest/feedback', { method: 'POST', body: { game_id: D.ids.ori, action: 'reset' } });
      // Not for me: left out, listed, undone from the toast
      dlg = await more();
      await dlg.locator('[data-fb-say=less]').click();
      await toast(page, 'is left out, and games much like it move down');
      await waitUntil(async () => (await mainTitle(page)) !== ORI);
      assert.deepEqual((await S.ok('/suggest/feedback')).items.map((x) => [x.game_id, x.action]), [[D.ids.ori, 'less']]);
      assert.equal(await card(page).locator('[data-sg-act=manage]').innerText(), '1 game set aside');
      await page.locator('#toasts .toast-act', { hasText: 'Undo' }).click();
      await waitUntil(async () => (await mainTitle(page)) === ORI, { message: 'back after Undo' });
      assert.deepEqual((await S.ok('/suggest/feedback')).items, []);
      // I played this already: asks how it went, sets that status, then offers a rating
      dlg = await more();
      await dlg.locator('[data-fb-say=played]').click();
      assert.deepEqual(await dlg.locator('[data-fb-say] b').allInnerTexts(), ['Finished it', 'Did everything', 'Dropped it', 'Still playing it']);
      await dlg.locator('[data-fb-say=beaten]').click();
      await toast(page, 'is marked Beaten');
      const rate = page.locator('.modal', { hasText: 'How was it?' });
      await rate.waitFor();
      await rate.locator('[data-fb-star="8"]').click();
      await toast(page, 'Rated 4 of 5');
      const g = await S.ok(`/games/${D.ids.ori}`);
      assert.deepEqual([g.status, g.rating, g.beaten_on ?? null], ['beaten', 8, null], 'no date is made up');
      assert.deepEqual((await S.ok('/suggest/feedback')).items, [], 'nothing of it is kept apart from the game');
      await page.keyboard.press('Escape');
      await waitUntil(async () => (await mainTitle(page)) !== ORI, { message: 'no longer offered' });
      await S.ok(`/games/${D.ids.ori}`, { method: 'PATCH', body: { status: 'backlog', rating: null } });
      clean(h);
    } finally { await h.close(); }
  });

  test('palette action and P: the picker in a dialog; P is listed with the shortcuts', async () => {
    const h = await home();
    const { page } = h;
    try {
      await page.keyboard.press('Control+k');
      await page.keyboard.type('what should');
      await page.locator('#pal-list [role=option]', { hasText: 'What should I play?' }).waitFor();
      await page.keyboard.press('Enter');
      const dlg = page.locator('.modal.sg-dialog');
      await dlg.waitFor();
      await picked(page, '.modal.sg-dialog');
      assert.equal(await dlg.locator('.mh h2').innerText(), 'What should I play?');
      assert.equal(await mainTitle(page, '.modal.sg-dialog'), await mainTitle(page), 'the same pick as the card');
      await page.keyboard.press('Escape');
      await dlg.waitFor({ state: 'detached' });
      // P opens it too (not while typing)
      await page.locator('#view h1').click();
      await page.keyboard.press('p');
      await dlg.waitFor();
      await picked(page, '.modal.sg-dialog');
      // a game link in the dialog closes it and opens the game
      const href = await dlg.locator('.sg-title a').getAttribute('href');
      await dlg.locator('.sg-title a').click();
      await dlg.waitFor({ state: 'detached' });
      await waitUntil(() => new URL(page.url()).pathname === href);
      await waitView(page);
      await page.keyboard.press('?');
      assert.match(await page.locator('.modal', { hasText: 'Keyboard shortcuts' }).innerText(), /P\s+What should I play\?/);
      clean(h);
    } finally { await h.close(); }
  });

  test('a Home section: hidden and shown again from Customize Today', async () => {
    const h = await home();
    const { page } = h;
    try {
      await page.locator('#dash-custom').click();
      const row = page.locator('.modal .layout-row', { hasText: 'What should I play?' });
      await row.locator('label.switch span').click();
      await page.locator('#lay-save').click();
      await page.locator('.modal').waitFor({ state: 'detached' });
      await waitUntil(async () => !(await card(page).count()), { message: 'the card is gone' });
      assert.match((await S.ok('/settings')).dashboard_layout, /(^|,)-suggest(,|$)/);
      await page.keyboard.press('p'); // still a key away
      await page.locator('.modal.sg-dialog .sg-title').waitFor();
      await page.keyboard.press('Escape');
    } finally {
      await S.ok('/settings', { method: 'PUT', body: { dashboard_layout: 'kpis,live,jump,suggest,chart,top,recent,accounts,-heatmap,-backlog' } });
      await h.close();
    }
  });

  test('rainy morning, clearing the search and overriding a typed time on a phone', async () => {
    const h = await home({ viewport: PHONE }, { minutes: 60, mode: 'auto' });
    const { page } = h;
    try {
      const root = card(page);
      const input = root.getByRole('searchbox');
      const note = root.locator('[data-sg-asked]');
      const selected = root.locator('.sg-time [aria-checked=true]');
      await input.fill('Rainy morning');
      await root.getByRole('button', { name: 'Find', exact: true }).tap();
      await note.waitFor();
      assert.equal(await note.locator('b').innerText(), 'Rainy morning');
      assert.doesNotMatch(await note.innerText(), /night|didn’t match/i);
      await input.fill('');
      await note.waitFor({ state: 'detached' });
      await picked(page);
      await input.fill('I have 30 minutes');
      await input.press('Enter');
      await note.waitFor();
      assert.equal(await selected.innerText(), '30m');
      await root.locator('[data-sg-min="15"]').tap();
      await note.waitFor({ state: 'detached' });
      assert.equal(await input.inputValue(), '');
      assert.equal(await selected.innerText(), '15m');
      await input.fill('qwerty');
      await input.press('Enter');
      await root.locator('.sg-try').getByText('Cozy', { exact: true }).tap();
      await note.locator('b', { hasText: 'Cozy' }).waitFor();
      assert.equal(await input.inputValue(), 'Cozy');
      clean(h);
    } finally { await h.close(); }
  });

  for (const vp of [PHONE, PHONE_SMALL, { width: 320, height: 568 }, { width: 430, height: 932 }]) {
    test(`fits a ${vp.width}px phone: no sideways scrolling, every control on screen and tappable`, async () => {
      const h = await home({ viewport: vp });
      const { page } = h;
      try {
        await card(page).scrollIntoViewIfNeeded();
        const o = await overflow(page, vp.width);
        assert.ok(o.doc <= vp.width + 1 && o.doc <= o.client, `document is ${o.doc}px wide; widest: ${JSON.stringify(o.culprit)}`);
        const box = await card(page).boundingBox();
        assert.ok(box.x >= -1 && box.x + box.width <= vp.width + 1, `card off screen: ${JSON.stringify(box)}`);
        const fits = async () => {
          const wide = await card(page).evaluate((el) => [el, ...el.querySelectorAll('.sg-ctl, .sg-time, .sg-ask, .sg-body, .sg-main, .sg-act, .sg-why, .sg-detail, .sg-meta')].filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => [x.className, x.scrollWidth, x.clientWidth]));
          assert.deepEqual(wide, [], 'picker contents fit without clipping');
        };
        await fits();
        for (const sel of ['.seg button', '.sg-sel', '.sg-ask .input', '.sg-ask button', '.sg-act .btn', '.sg-alt']) {
          for (const b of await card(page).locator(sel).all()) {
            const r = await b.boundingBox();
            assert.ok(r.x >= box.x - 1 && r.x + r.width <= box.x + box.width + 1, `${sel} inside the card (${JSON.stringify(r)})`);
            assert.ok(r.x >= -1 && r.x + r.width <= vp.width + 1, `${sel} in viewport`);
            assert.ok(r.height >= 44, `${sel} is ${r.height}px tall`);
          }
        }
        const first = await mainTitle(page);
        await card(page).locator('[data-sg-act=again]').tap();
        await waitUntil(async () => (await mainTitle(page)) !== first, { message: 'rerolled by tap' });
        await card(page).locator('[data-sg-mode]').selectOption('new');
        await picked(page);
        await page.evaluate(() => {
          document.documentElement.classList.add('big-type', 'in-app');
          document.documentElement.style.fontSize = '26px';
          document.querySelector('.sg-title a').textContent = 'The Wolf Among Us Remastered';
          document.querySelector('.sg-why li span').textContent = 'Sessions here run about 22m, fitting in 30m';
        });
        await fits();
        clean(h);
      } finally { await h.close(); }
    });
  }

  // last: it adds a session
  test('Log session: the Log a session dialog with the game and the time chosen; saving logs it', async () => {
    const h = await home({}, { minutes: 30, mode: 'new' });
    const { page } = h;
    try {
      assert.equal(await mainTitle(page), 'Ori and the Will of the Wisps');
      await card(page).locator('[data-sg-act=log]').click();
      const dlg = page.locator('.modal').filter({ has: page.locator('.mh h2', { hasText: /^Add play: exact times$/ }) });
      await dlg.waitFor();
      await modalReady(page);
      assert.match(await dlg.locator('.field').first().innerText(), /Ori and the Will of the Wisps/, 'preselected');
      assert.equal(await dlg.locator('#gp').count(), 0, 'no game search');
      assert.deepEqual([await dlg.locator('[name=h]').inputValue(), await dlg.locator('[name=m]').inputValue()], ['0', '30']);
      await dlg.locator('#log-save').click();
      await toast(page, 'Logged 30m of Ori and the Will of the Wisps');
      const g = await S.ok(`/games/${D.ids.ori}`);
      assert.equal(g.minutes, 30);
      assert.equal(g.sessions.length, 1);
      clean(h);
    } finally { await h.close(); }
  });
});
