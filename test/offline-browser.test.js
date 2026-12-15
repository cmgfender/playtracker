// Exercise the actual service worker with a disposable, persistent CacheStorage.
// Each worker() invocation loses all memory as it would after a browser restart.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const origin = 'https://library.test';
const pathOf = key => new URL(key.url ?? key, origin).pathname;
const ok = () => Response.json({ authenticated: true, auth_enabled: true, private_field: 'omit' });
const game = () => Response.json({ title: 'Lantern Lake' });
const disconnected = () => { throw new TypeError('Disconnected'); };

function worker(entries = new Map()) {
  const cache = {
    async keys() { return [...entries.keys()].map(key => new Request(new URL(key, origin))); },
    async put(key, value) { entries.set(pathOf(key), value.clone()); },
    async match(key) { return entries.get(pathOf(key))?.clone(); },
    async delete(key) { return entries.delete(pathOf(key)); },
  };
  const caches = { open: async () => cache, match: cache.match };
  const listeners = {};
  let network = () => {};
  const self = { addEventListener(type, handler) { listeners[type] = handler; } };
  const run = new Function('self', 'location', 'caches', 'fetch', source);
  run(self, new URL(origin), caches, async req => network(req));
  return async (path, send, method = 'GET') => {
    network = send;
    const request = new Request(origin + '/api/v1' + path, { method });
    const tasks = [];
    let response;
    listeners.fetch({ request, respondWith(promise) { response = promise; }, waitUntil(promise) { tasks.push(promise); } });
    const reply = await (response || send(request));
    await Promise.all(tasks);
    return reply;
  };
}

test('returning browser reopens saved data after restart with just the offline status it needs', async () => {
  const cache = new Map(), first = worker(cache);
  await first('/auth/status', ok);
  await first('/games/1', game);
  const next = worker(cache);
  const status = await next('/auth/status', disconnected);
  assert.equal(status.status, 200);
  assert.ok(status.headers.has('X-Vestigo-Offline'));
  assert.deepEqual(await status.json(), { authenticated: true, auth_enabled: true });
  assert.deepEqual(await (await next('/games/1', disconnected)).json(), { title: 'Lantern Lake' });
});

for (const [reason, path, method, reply] of [
  ['logout', '/auth/logout', 'POST', () => Response.json({ ok: true })],
  ['signed-out status', '/auth/status', 'GET', () => Response.json({ authenticated: false })],
  ['expired session', '/settings', 'GET', () => new Response('', { status: 401 })],
]) {
  test('browser forgets saved games on ' + reason + ' including a pending reply', async () => {
    const cache = new Map(), first = worker(cache);
    await first('/auth/status', ok);
    await first('/games/1', game);
    let release;
    const pending = first('/games/2', () => new Promise(resolve => { release = resolve; }));
    await first(path, reply, method);
    release(game());
    await pending;
    const next = worker(cache);
    for (const item of ['/games/1', '/games/2', '/auth/status']) {
      assert.equal((await next(item, disconnected)).status, 503, item + ' after restart');
    }
    await next('/auth/status', ok);
    assert.equal((await next('/games/1', disconnected)).status, 503);
    assert.equal((await next('/games/2', disconnected)).status, 503);
  });
}

test('a failed logout and malformed status leave the previous saved library intact', async () => {
  const run = worker();
  await run('/auth/status', ok);
  await run('/games/1', game);
  await run('/auth/logout', () => Response.json({ ok: false }), 'POST');
  await run('/auth/status', () => new Response('<html>Proxy error</html>'));
  assert.equal((await run('/auth/status', disconnected)).status, 200);
  assert.equal((await run('/games/1', disconnected)).status, 200);
});

test('no session can be established from a page shell or a late status after logout', async () => {
  const run = worker();
  let release;
  const pending = run('/auth/status', () => new Promise(resolve => { release = resolve; }));
  await run('/auth/logout', () => Response.json({ ok: true }), 'POST');
  release(ok());
  await pending;
  await run('/games/1', game);
  assert.equal((await run('/auth/status', disconnected)).status, 503);
  assert.equal((await run('/games/1', disconnected)).status, 503);
});

test('maintenance HTML cannot replace an offline game', async () => {
  const run = worker();
  await run('/auth/status', ok);
  await run('/games/1', game);
  await run('/games/1', () => new Response('<html>Maintenance</html>'));
  const saved = await run('/games/1', disconnected);
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).title, 'Lantern Lake');
});

const restorePath = '/backups/vestigo-before-import-2026-12-10-120000.db/restore';
const restored = () => Response.json({ ok:true, safety:'saved.db', after:{games:1} });

test('browser restore retires the previous library and pending reads across restart', async () => {
  const cache = new Map(), run = worker(cache);
  await run('/auth/status', ok);
  await run('/games/1', game);
  await run('/games', () => Response.json({items:[{title:'Lantern Lake'}]}));
  let release;
  const old = run('/games/2', () => new Promise(resolve => { release = resolve; }));
  const result = await run(restorePath, restored, 'POST');
  assert.equal((await result.json()).safety, 'saved.db');
  await run('/games/2', () => Response.json({title:'Morning Tide'}));
  release(game());
  await old;
  const next = worker(cache);
  assert.equal((await next('/auth/status', disconnected)).status, 200);
  assert.equal((await next('/games/1', disconnected)).status, 503);
  assert.equal((await next('/games', disconnected)).status, 503);
  assert.equal((await (await next('/games/2', disconnected)).json()).title, 'Morning Tide');
});

test('browser keeps saved games after a restore preview or refusal', async () => {
  const cache = new Map(), run = worker(cache);
  await run('/auth/status', ok);
  await run('/games/1', game);
  await run(restorePath + '?dry_run=true', () => Response.json({token:'preview'}), 'POST');
  await run(restorePath, () => Response.json({error:'Preview again'}, {status:409}), 'POST');
  assert.equal((await worker(cache)('/games/1', disconnected)).status, 200);
});

test('browser restart after restore dispatch cannot reopen old IDs before the receipt arrives', async () => {
  const cache = new Map(), run = worker(cache);
  await run('/auth/status', ok);
  await run('/games/1', game);
  let release, started;
  const sent = new Promise(resolve => { started = resolve; });
  const write = run(restorePath, () => new Promise(resolve => { release = resolve; started(); }), 'POST');
  await sent;
  try {
    const next = worker(cache);
    assert.equal((await next('/auth/status', disconnected)).status, 200);
    assert.equal((await next('/games/1', disconnected)).status, 503);
  } finally { release(restored()); await write; }
});
