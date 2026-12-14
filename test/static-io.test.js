import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/server.js';

test('a slow static file does not block other requests or trigger duplicate reads', { timeout: 20000 }, async t => {
  const instance = createApp({ dbFile: ':memory:', scheduler: false, dev: false });
  const server = instance.server;
  const read = fs.promises.readFile.bind(fs.promises);
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  let count = 0;
  let first, duplicate;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const root = 'http://127.0.0.1:' + server.address().port;
    t.mock.method(fs.promises, 'readFile', async (file, ...args) => {
      if (typeof file === 'string' && path.basename(file) === 'app.js') {
        count++;
        started.resolve();
        await gate.promise;
      }
      return read(file, ...args);
    });
    first = fetch(root + '/app.js');
    assert.ok(await Promise.race([started.promise.then(() => true), first.then(() => false)]),
      'static file bypassed async read');
    duplicate = fetch(root + '/app.js');
    const independent = await fetch(root + '/app.css');
    assert.equal(independent.status, 200);
    assert.ok((await independent.text()).length > 0);
    gate.resolve();
    const [a, b] = await Promise.all([first, duplicate]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(await a.text(), await b.text());
    assert.equal(count, 1);
  } finally {
    gate.resolve();
    server.closeAllConnections();
    instance.close();
  }
});

test('a temporary asset read failure does not poison the cache', async t => {
  const instance = createApp({ dbFile: ':memory:', scheduler: false, dev: false });
  const server = instance.server;
  const read = fs.promises.readFile.bind(fs.promises);
  let attempts = 0;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port + '/app.css';
    t.mock.method(fs.promises, 'readFile', async (file, ...args) => {
      if (typeof file === 'string' && path.basename(file) === 'app.css' && ++attempts === 1) {
        throw new Error('transient read error');
      }
      return read(file, ...args);
    });
    for (const status of [404, 200, 200]) {
      const r = await fetch(url);
      assert.equal(r.status, status);
      await r.arrayBuffer();
    }
    assert.equal(attempts, 2);
  } finally {
    server.closeAllConnections();
    instance.close();
  }
});
