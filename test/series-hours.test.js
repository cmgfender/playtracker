// "Where your hours went" on a series page adds up to the hours the page says at its top.
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('a second copy, a beta and an expansion count with their game', async () => {
  // (the page's modules, loaded without a browser)
  globalThis.window = { addEventListener() {} };
  globalThis.addEventListener = () => {};
  globalThis.history = { state: null };
  globalThis.MutationObserver = class { observe() {} };
  globalThis.document = { addEventListener() {}, documentElement: { classList: { toggle() {} }, dataset: {} }, querySelector() { return null; } };
  globalThis.getComputedStyle = () => ({ fontSize: '16px' });
  globalThis.fetch = () => new Promise(() => {});
  await import('../public/app.js');
  const { sharesOf } = await import('../public/pages/series-you.js');
  const s = sharesOf({ items: [{ game: { id: 1, minutes: 100 }, others: [{ minutes: 50 }], addons: [{ minutes: 30 }] }, { game: { id: 2, minutes: 0 }, others: [{ minutes: 20 }], addons: [] }, { game: null }] });
  assert.equal(s.total, 200);
  assert.deepEqual(s.big.map((x) => x.minutes), [180, 20]);
});
