// The Trophy case the Apple TV reads says what the Trophies page says.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';
import { showsTrophy } from '../src/services/show.js';

/** The page's own picking rule. Nothing is drawn: the page only needs a browser's names to load. */
async function pagePick() {
  const real = globalThis.fetch;
  globalThis.window = { addEventListener() {} };
  globalThis.addEventListener = () => {};
  globalThis.history = { state: null };
  globalThis.MutationObserver = class { observe() {} };
  globalThis.document = { addEventListener() {}, documentElement: { classList: { toggle() {} } }, querySelector: () => null };
  globalThis.getComputedStyle = () => ({ fontSize: '16px' });
  globalThis.fetch = () => new Promise(() => {});
  try { return await import('../public/pages/milestones.js'); } finally { globalThis.fetch = real; }
}

describe('the Trophy case on the Apple TV', () => {
  let h; let tv; let web; let page;
  before(async () => {
    guardNetwork(); clock.install(local(2026, 3, 18, 15));
    h = await startApp();
    page = await pagePick();
    const a = await addGame(h, 'Astra'); const b = await addGame(h, 'Borealis');
    for (let i = 1; i < 60; i++) await logSession(h, i % 3 ? a : b, local(2026, 1, i, 10), 200);
    tv = (await h.get('/showcase')).milestones;
    web = await h.get('/stats/milestones?all=true&limit=1000');
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('the count and the metals are the page’s', () => {
    assert.ok(tv.total > 5);
    assert.equal(tv.total, web.total);
    assert.deepEqual(tv.grades, web.grades);
  });
  test('next on the shelf is the page’s own pick', () => {
    assert.deepEqual(tv.coming.map((x) => x.id), page.nextUp(web.coming, 3).map((x) => x.id));
    assert.ok(tv.coming.length);
  });
  test('the page names every kind there is, in the category the server gives it', () => {
    assert.deepEqual(Object.keys(page.KINDS).sort(), Object.keys(web.ladders).sort());
    for (const x of [...web.reached, ...web.coming]) assert.equal(page.KINDS[x.kind][0], x.category, x.kind);
    const said = Object.values(page.KINDS).map((k) => k[1]);
    assert.equal(new Set(said).size, said.length);
  });
  test('what is hidden in Settings is neither shown nor counted', async () => {
    await h.put('/settings', { hide_info: 'streaks' });
    const s = (await h.get('/showcase')).milestones;
    assert.ok(web.reached.some((x) => x.kind === 'streak'));
    assert.equal(s.total, web.reached.filter((x) => showsTrophy(new Set(['streaks']))(x)).length);
    assert.equal(Object.values(s.grades).reduce((a, b) => a + b), s.total);
    assert.ok([...s.reached, ...s.best, ...s.coming].every((x) => x.kind !== 'streak'));
    await h.put('/settings', { hide_info: '' });
  });
  test('the best are one of each kind, the highest reached, best metal first', () => {
    const order = ['platinum', 'gold', 'silver', 'bronze'];
    assert.equal(new Set(tv.best.map((x) => x.kind)).size, tv.best.length);
    assert.ok(tv.best.length > 1);
    for (const x of tv.best) assert.equal(x.tier, Math.max(...web.reached.filter((r) => r.kind === x.kind).map((r) => r.tier)));
    const metals = tv.best.map((x) => order.indexOf(x.grade));
    assert.deepEqual(metals, [...metals].sort((x, y) => x - y));
  });
});
