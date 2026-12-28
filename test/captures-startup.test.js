import { test } from 'node:test';
import assert from 'node:assert/strict';

// Import the production entry point, including the page registry, in this
// file's isolated test process. Do not pre-initialize any app exports.
test('loading the Captures route with the other pages reaches sign-in before any folder request', async () => {
  const requests = [];
  globalThis.window = { addEventListener() {} };
  globalThis.addEventListener = () => {};
  globalThis.history = { state: null };
  globalThis.location = { hash: '' }; // (read at the start for a household invitation)
  globalThis.MutationObserver = class { observe() {} };
  globalThis.document = {
    addEventListener() {},
    documentElement: { classList: { toggle() {} } },
    querySelector() { return null; },
  };
  globalThis.getComputedStyle = () => ({ fontSize: '16px' });
  globalThis.fetch = (url) => {
    requests.push(url);
    // Stop at the first request, before rendering or scheduling any sync.
    return new Promise(() => {});
  };
  await import('../public/app.js');
  const { pages } = await import('../public/pages.js');
  assert.equal(typeof pages.captures, 'function');
  assert.deepEqual(requests, ['/api/v1/auth/status']);
});
