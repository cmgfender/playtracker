// Vestigo web UI, end to end: someone who has never used it and does not read the screen first
// (confused-user check, Dec 22). A sentence never lands on a game that only shares its first words,
// looking at one adds nothing, a mistyped name is found, a wrong sign-in is said at its own box, and
// a file, a password or a pair of dates that cannot be meant is questioned before it is saved.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-first-steps.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, waitUntil, seed, PHONE, DESKTOP, DAY, HOUR, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser; let guard;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); guard?.restore(); });

/** Open a page, hand it over, and expect no page errors. expected: the refused requests a test makes on purpose. */
async function visit(S, path, fn, { viewport = PHONE, app = false, expected = [] } = {}) {
  const h = await openPage(browser, S.origin, { viewport });
  const { page } = h;
  page.setDefaultTimeout(10_000);
  try {
    if (app) await page.addInitScript(() => { window.vestigoApp = Object.freeze({ mode: 'device', demo: false, server: '', version: '1.0', openSettings() {}, share() {}, haptic() {}, nav() {} }); });
    const go = async (to) => { await page.goto(`${S.origin}${to}`); await waitView(page); await h.settle(); };
    await go(path);
    await fn(page, { ...h, go });
    assert.deepEqual(h.rec.pageErrors, [], 'no uncaught page errors');
    assert.deepEqual(h.unexpectedConsole(expected), [], 'no unexpected console errors');
  } finally { await h.close(); }
}
const sheetOf = (page) => page.locator('.overlay:not(.closing) .modal');
const total = async (S) => (await S.ok('/games?hidden=all')).total;
async function openAdd(page) {
  await page.locator('#view').getByRole('button', { name: 'Add play' }).first().click();
  const sheet = sheetOf(page);
  await sheet.locator('#add-say').waitFor();
  return sheet;
}

describe('Add play: the right game, and nothing saved before the button', UI, () => {
  let S; let ids;
  before(async () => { S = await startApp(); ({ ids } = await seed(S.ok, Date.now())); });
  after(() => { S?.close(); });

  test('"hollow knight silksong 3 hours" with only Hollow Knight here: asked which, then saved where told', async () => {
    await visit(S, '/', async (page) => {
      const before = (await S.ok(`/games/${ids.hollow}`)).minutes;
      const n = await total(S);
      const sheet = await openAdd(page);
      await sheet.locator('#add-say').fill('hollow knight silksong 3 hours yesterday');
      await sheet.locator('[data-longer=new]').waitFor();
      assert.equal(await sheet.locator('#fx-go').isDisabled(), true, 'not saved on a guess');
      assert.equal(await sheet.locator('.say-unused:visible').count(), 0, '“silksong” is being asked about, not left out');
      await sheet.locator('[data-longer=new]').click();
      await sheet.getByRole('button', { name: 'Add game and play' }).click();
      await waitUntil(async () => await total(S) === n + 1, { message: 'the new game' });
      const added = (await S.ok('/games?q=silksong')).items[0];
      assert.equal(added.minutes, 180);
      assert.equal((await S.ok(`/games/${ids.hollow}`)).minutes, before, 'Hollow Knight is as it was');
    });
  });

  test('looking adds nothing: Cancel forgets the sentence, a tap outside keeps it', async () => {
    await visit(S, '/', async (page) => {
      const n = await total(S);
      let sheet = await openAdd(page);
      await sheet.locator('#add-say').fill('2 hours of Tunic last night');
      await waitUntil(async () => !(await sheet.locator('#fx-go').isDisabled()), { message: 'ready' });
      await page.keyboard.press('Escape');
      await sheet.waitFor({ state: 'detached' });
      assert.equal(await total(S), n, 'no empty Tunic left behind');
      sheet = await openAdd(page);
      assert.equal(await sheet.locator('#add-say').inputValue(), '2 hours of Tunic last night');
      assert.match(await sheet.innerText(), /What you typed is still here\./);
      await sheet.locator('.mf').getByRole('button', { name: 'Cancel' }).click();
      await sheet.waitFor({ state: 'detached' });
      sheet = await openAdd(page);
      assert.equal(await sheet.locator('#add-say').inputValue(), '');
      assert.equal(await total(S), n);
    });
  });

  test('a weekend asks which day; tomorrow cannot be saved; the same evening twice is said first', async () => {
    await visit(S, '/', async (page) => {
      const sheet = await openAdd(page);
      const say = sheet.locator('#add-say'); const go = sheet.locator('#fx-go');
      await say.fill('Celeste 2 hours tomorrow');
      await sheet.getByText('That hasn’t happened yet').first().waitFor();
      assert.equal(await go.isDisabled(), true);
      assert.equal((await sheet.innerText()).match(/hasn’t happened yet/g).length, 1, 'said once');
      await say.fill('Celeste 2 hours last weekend');
      await sheet.locator('[data-say-weekend=sat]').click();
      await waitUntil(async () => !(await go.isDisabled()), { message: 'a day chosen' });
      const played = async () => (await S.ok(`/games/${ids.celeste}`)).minutes;
      const m = await played();
      await go.click();
      await waitUntil(async () => await played() === m + 120, { message: 'saved' });
      const again = await openAdd(page);
      await again.locator('#add-say').fill('Celeste 2 hours last weekend');
      await again.locator('[data-say-weekend=sat]').click();
      await again.getByText(/You already added 2h of Celeste/).waitFor();
    });
  });

  test('5/6 asks which day it is; a day that does not exist cannot be saved', async () => {
    await visit(S, '/', async (page) => {
      const sheet = await openAdd(page);
      const say = sheet.locator('#add-say'); const go = sheet.locator('#fx-go');
      await say.fill('Celeste 1 hour on February 30');
      await sheet.getByText('There is no such day as “February 30”').waitFor();
      assert.equal(await go.isDisabled(), true);
      await say.fill('Celeste 1 hour on 5/6/2023');
      await sheet.getByText('Which day is 5/6/2023?').waitFor();
      assert.equal(await go.isDisabled(), true);
      await sheet.locator('[data-say-day="2023-06-05"]').click();
      await waitUntil(async () => !(await go.isDisabled()), { message: 'a day chosen' });
      assert.equal(await sheet.locator('[data-f=from]').inputValue(), '2023-06-05');
    });
  });

  test('a session from Thursday to Monday for two hours of play is questioned before it is saved', async () => {
    const at = (t) => { const d = new Date(t); const p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:00`; };
    await visit(S, `/game/${ids.hollow}`, async (page, { go }) => {
      await go('/sessions');
      await page.locator('.sess', { hasText: 'Hollow Knight', hasNotText: /silksong/i }).locator('[data-edit-session]').first().click();
      const sheet = sheetOf(page);
      await sheet.locator('#session-started').fill(at(Date.now() - 6 * DAY));
      await sheet.locator('#session-ended').fill(at(Date.now() - 2 * DAY));
      await sheet.getByText(/4 days from start to end, for 2h of play/).waitFor();
      const rows = JSON.stringify((await S.ok(`/sessions?game_id=${ids.hollow}`)).items);
      await sheet.locator('#s-save').click();
      await sheet.getByRole('button', { name: 'Save anyway' }).waitFor();
      assert.equal(JSON.stringify((await S.ok(`/sessions?game_id=${ids.hollow}`)).items), rows, 'not saved by the first press');
    });
  });
});

describe('finding things with the wrong words', UI, () => {
  let S; let ids;
  before(async () => { S = await startApp(); ({ ids } = await seed(S.ok, Date.now())); });
  after(() => { S?.close(); });

  test('search: a slip finds the game, "how do i delete a game" finds how', async () => {
    await visit(S, '/', async (page) => {
      await page.keyboard.press('Control+k');
      const q = page.locator('#pal-q'); const list = page.locator('#pal-list');
      await q.fill('stardw valley');
      await list.getByText('Close matches').waitFor();
      assert.match(await list.innerText(), /Stardew Valley/);
      await q.fill('how do i delete a game');
      await list.getByText('Hide or delete a game').waitFor();
      await q.fill('help me');
      await list.getByText('Settings: Help & contact').waitFor();
    }, { viewport: DESKTOP });
  });

  test('Library: a slip shows the close names and says so; a hidden game is said to be hidden', async () => {
    await S.ok(`/games/${ids.mk8}`, { method: 'PATCH', body: { hidden: true } });
    await visit(S, '/library', async (page) => {
      await page.locator('#lib-q').fill('stardw');
      await page.locator('#lib-count', { hasText: 'No game called “stardw”' }).waitFor();
      assert.match(await page.locator('#lib-items').innerText(), /Stardew Valley/);
      await page.locator('#lib-q').fill('mario kart');
      await page.locator('#lib-items', { hasText: 'That game is hidden' }).waitFor();
      await page.locator('#lib-items [data-reveal=hidden-all]').click();
      await page.locator('#lib-items .tile', { hasText: 'Mario Kart 8 Deluxe' }).waitFor();
    });
  });

  test('a rank among all games and the years it was played are not one sentence about those years', async () => {
    await visit(S, `/game/${ids.zelda}`, async (page) => {
      const t = await page.locator('#g-verdict').innerText();
      assert.match(t, /most played game of all time, played from \d{4} to \d{4}/);
    });
  });

  test('one wording for how long ago: months up to two years, then whole years', async () => {
    await visit(S, '/', async (page) => {
      assert.deepEqual(await page.evaluate(async () => { const { longSpan } = await import('/app.js'); return [20, 45, 400, 729, 730, 1500].map(longSpan); }),
        ['1 month', '1 month', '13 months', '23 months', '1 year', '4 years']);
    });
  });
});

describe('getting started, one wrong turn at a time', UI, () => {
  const refused = [400];

  test('a game added by hand does not take away the way to connect an account; it can be dismissed', async () => {
    const S = await startApp();
    try {
      await visit(S, '/', async (page, { go }) => {
        await page.locator('#checklist').getByRole('button', { name: 'Connect an account' }).waitFor();
        await S.ok('/games', { method: 'POST', body: { title: 'Hades' } });
        await go('/');
        const card = page.locator('#checklist');
        await card.getByRole('button', { name: 'Connect an account' }).waitFor();
        assert.match(await card.innerText(), /Optional/);
        await card.getByRole('button', { name: 'Dismiss' }).click();
        await go('/');
        assert.equal(await card.count(), 0);
      });
    } finally { S.close(); }
  });

  test('Nintendo: text that is not the sign-in link is turned down at its own box, and no account is made', async () => {
    const S = await startApp();
    try {
      await visit(S, '/accounts', async (page) => {
        await page.locator('#view').getByRole('button', { name: 'Connect', exact: true }).first().click();
        const sheet = sheetOf(page);
        await sheet.locator('[data-p="nintendo"]').click();
        const box = page.locator('[name=cfg_sign_in_link]');
        await box.fill('hello');
        await page.locator('.modal', { has: box }).locator('.mf .btn.primary').click();
        const problem = page.locator('.field:has([name=cfg_sign_in_link]) .field-bad[role=alert]');
        await problem.waitFor();
        assert.match(await problem.innerText(), /not the sign-in link.*Select this account/s);
        assert.equal(await box.getAttribute('aria-invalid'), 'true');
        assert.equal((await S.ok('/accounts')).length, 0);
        await box.fill('hello again');
        assert.equal(await box.inputValue(), 'hello again', 'what was typed stays to be corrected');
      }, { expected: refused });
    } finally { S.close(); }
  });

  test('Import: the preview names what it found, and says when a file has nothing about playing', async () => {
    const S = await startApp();
    try {
      await visit(S, '/settings#import', async (page) => {
        const file = (name, text) => page.locator('#imp-file').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
        const out = page.locator('#imp-r');
        await file('contacts.csv', 'Name,Email,Phone\nAda Example,ada@example.com,555-0100\nBo Example,bo@example.com,555-0101\n');
        await out.getByText(/nothing about playing/).waitFor();
        assert.match(await out.innerText(), /The games: Ada Example, Bo Example/);
        assert.match(await out.innerText(), /“email”, “phone”/);
        await file('games.txt', 'My game list\n- Celeste\n- Tunic\n');
        await waitUntil(async () => /The games: Celeste, Tunic/.test(await out.innerText()), { message: 'the plain list' });
        assert.doesNotMatch(await out.innerText(), /nothing about playing/);
        assert.equal(await total(S), 0, 'a preview adds nothing');
      });
    } finally { S.close(); }
  });

  test('on this iPhone: no Steam Play button and no 4 AM schedule on an account; a desktop browser keeps the button', async () => {
    const steam = async (runtime) => {
      const S = await startApp({ runtime });
      const { lastInsertRowid: acc } = S.app.db.prepare(`INSERT INTO accounts(platform, name, created_at, enabled, config, state, last_status, last_sync_at) VALUES ('steam', 'Steam', ?, 1, '{"api_key":"k","steam_id":"76561198000000000"}', '{}', 'ok', ?)`).run(Date.now() - 90 * DAY, Date.now() - HOUR);
      const g = await S.ok('/games', { method: 'POST', body: { title: 'Portal 2' } });
      S.app.db.prepare(`INSERT INTO entries(game_id, account_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at) VALUES (?, ?, 'steam', '620', 'Portal 2', 300, ?, ?)`).run(g.id, Number(acc), Date.now() - 80 * DAY, Date.now() - 40 * DAY);
      await S.ok(`/games/${g.id}`, { method: 'PATCH', body: { status: 'playing' } });
      return S;
    };
    const phone = await steam('ios');
    try {
      await visit(phone, '/accounts', async (page, { go }) => {
        const t = await page.locator('#view').innerText();
        assert.match(t, /Checks while the app is open/);
        assert.doesNotMatch(t, /4:00 AM/);
        await go('/');
        await page.locator('[data-sg-act=log]').first().waitFor();
        assert.equal(await page.locator('[data-sg-act=play]').count(), 0);
      }, { app: true });
    } finally { phone.close(); }
    const server = await steam('server');
    try {
      await visit(server, '/', async (page) => { await page.locator('[data-sg-act=play]').first().waitFor(); }, { viewport: DESKTOP });
    } finally { server.close(); }
  });
});
