// A server with little memory and a slow processor: what start.sh tells Node, what the image prepares
// (scripts/prepare-image.js), and how a long answer behaves when there is no room for a second one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import zlib from 'node:zlib';

const root = fileURLToPath(new URL('../..', import.meta.url));
const folder = (t) => { const d = mkdtempSync(join(tmpdir(), 'vestigo-small-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };

test('start.sh tells Node how much memory there is, only where that is little', { skip: process.platform === 'win32' }, (t) => {
  const bin = folder(t);
  writeFileSync(join(bin, 'node'), '#!/bin/sh\necho "$@"\n'); // (says what it was given)
  chmodSync(join(bin, 'node'), 0o755);
  const run = (env) => execFileSync('sh', [join(root, 'start.sh')], { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, ...env } }).trim();
  const server = '--expose-gc --disable-warning=ExperimentalWarning src/server.js';
  assert.equal(run({ VESTIGO_MEMORY_MB: '128' }), `--max-old-space-size=57 --max-semi-space-size=1 ${server}`);
  assert.equal(run({ VESTIGO_MEMORY_MB: '64' }), `--max-old-space-size=40 --max-semi-space-size=1 ${server}`);
  assert.equal(run({ VESTIGO_MEMORY_MB: '512' }), server);
  assert.equal(run({ VESTIGO_MEMORY_MB: '16000' }), server);
  assert.equal(run({ VESTIGO_MEMORY_MB: '128', NODE_OPTIONS: '--max-old-space-size=90' }), server, 'one set by hand is kept');
  assert.equal(run({ VESTIGO_MEMORY_MB: '0128' }), `--max-old-space-size=57 --max-semi-space-size=1 ${server}`, 'a zero in front does not stop the start');
  assert.match(run({ VESTIGO_MEMORY_MB: 'lots' }), /--expose-gc/, 'one that is no number is not used');
});

test('the image\'s copy of the source means the same, and its web files are found by their content', async (t) => {
  const copy = folder(t);
  for (const d of ['src', 'public', 'package.json']) cpSync(join(root, d), join(copy, d), { recursive: true });
  cpSync(join(root, 'scripts/prepare-image.js'), join(copy, 'scripts/prepare-image.js'));
  const done = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/prepare-image.js', 'files', 'packed'], { cwd: copy, encoding: 'utf8' });
  assert.equal(done.status, 0, done.stderr);
  const names = readdirSync(join(root, 'src'), { recursive: true }).filter((n) => n.endsWith('.js'));
  let changed = 0;
  for (const n of names) {
    const was = readFileSync(join(root, 'src', n), 'utf8'); const is = readFileSync(join(copy, 'src', n), 'utf8');
    assert.ok([...is].every((c) => c.charCodeAt(0) < 256), n);
    if (is !== was) changed++;
  }
  assert.ok(changed > 50);
  // the same names, notes and rules in every data file and every title rule
  const load = async (base, n) => import(`file://${join(base, 'src', n)}`);
  const plain = (v) => JSON.stringify(v, (k, x) => (x instanceof RegExp ? `${new RegExp(x.source.replace(/\\u([0-9a-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), x.flags)}` : x instanceof Map || x instanceof Set ? [...x] : x));
  for (const n of [...names.filter((x) => /^data[\\/]/.test(x)), 'services/titles.js', 'services/platforms.js', 'services/classics.js']) {
    assert.equal(plain({ ...await load(copy, n) }), plain({ ...await load(root, n) }), n);
  }

  // served from packed/: smaller than what the server makes itself, and the same file once opened
  const { createApp } = await load(copy, 'server.js');
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const { server, close } = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false, dev: false });
  t.after(close);
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const get = (coding) => new Promise((resolve, reject) => {
    http.get({ port: server.address().port, path: '/app.js', agent: false, headers: { 'accept-encoding': coding } }, (res) => {
      const parts = []; res.on('data', (c) => parts.push(c)).on('end', () => resolve({ res, body: Buffer.concat(parts) }));
    }).on('error', reject);
  });
  const raw = readFileSync(join(root, 'public/app.js'));
  const br = await get('br');
  assert.equal(br.res.headers['content-encoding'], 'br');
  assert.deepEqual(zlib.brotliDecompressSync(br.body), raw);
  assert.ok(br.body.length < zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }).length, 'the one made with the image');
  const gz = await get('gzip');
  assert.deepEqual(zlib.gunzipSync(gz.body), raw);
  // a file changed since: never the packed one of before
  writeFileSync(join(copy, 'public/app.js'), 'export const other = 1;\n');
  const again = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false, dev: false });
  t.after(again.close);
  await new Promise((r) => { again.server.listen(0, '127.0.0.1', r); });
  const res = await fetch(`http://127.0.0.1:${again.server.address().port}/app.js`);
  assert.equal(await res.text(), 'export const other = 1;\n');
});

test('with little memory a long answer is finished before another is begun; with plenty others go first', () => {
  const run = (flags, held) => {
    const code = `
      const { Prepare } = await import(${JSON.stringify(new URL('../../src/services/prepare.js', import.meta.url).href)});
      const { SMALL } = await import(${JSON.stringify(new URL('../../src/services/small.js', import.meta.url).href)});
      const keep = Array.from({ length: ${held} }, (_, i) => ({ i, a: [i, i + 1] }));
      const wait = Prepare.prototype.holdBack.call({ arrivedAt: 0 });
      let other = false; setImmediate(() => { other = true; });
      await wait(100);
      console.log(JSON.stringify({ SMALL, other, kept: keep.length }));`;
    return JSON.parse(execFileSync(process.execPath, [...flags, '--disable-warning=ExperimentalWarning', '--input-type=module', '-e', code], { encoding: 'utf8' }));
  };
  assert.deepEqual(run(['--max-old-space-size=64', '--max-semi-space-size=1'], 450_000), { SMALL: true, other: false, kept: 450_000 });
  assert.deepEqual(run(['--max-old-space-size=64', '--max-semi-space-size=1'], 10), { SMALL: true, other: true, kept: 10 });
  assert.deepEqual(run([], 450_000), { SMALL: false, other: true, kept: 450_000 });
});

test('a request that waits behind a long answer is answered, not cut off', async (t) => {
  const { createApp } = await import('../../src/server.js');
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const { server, app, close } = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  t.after(close);
  app.router.get('/api/v1/long', () => { const end = Date.now() + 7000; while (Date.now() < end); return {}; }, {});
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  // (asked from a thread of its own: this one is what the long answer holds up)
  const asking = new Worker(`
    const http = require('node:http'); const { workerData: port, parentPort } = require('node:worker_threads');
    const agent = new http.Agent({ keepAlive: true, maxSockets: 2 });
    const get = (path) => new Promise((r) => { http.get({ port, path, agent }, (x) => { x.resume(); x.on('end', () => r(x.statusCode)); }).on('error', (e) => r(e.code)); });
    (async () => {
      await Promise.all([get('/api/v1/health'), get('/api/v1/health')]);
      const long = get('/api/v1/long');
      await new Promise((r) => { setTimeout(r, 2000); });
      const waiting = get('/api/v1/health');
      parentPort.postMessage([await long, await waiting]);
      agent.destroy();
    })();`, { eval: true, workerData: server.address().port });
  assert.deepEqual(await new Promise((r, no) => { asking.once('message', r); asking.once('error', no); }), [200, 200]);
});

test('with too little memory for every page at once, what they kept makes room for the next, and the answers stay the same', { timeout: 120_000 }, (t) => {
  const file = join(folder(t), 'library.db');
  const run = (heap, script) => {
    const r = spawnSync(process.execPath, [`--max-old-space-size=${heap}`, '--max-semi-space-size=1', '--expose-gc', '--disable-warning=ExperimentalWarning', '--input-type=module', '-e', script],
      { cwd: root, encoding: 'utf8', env: { ...process.env, TZ: 'UTC', NODE_TEST_CONTEXT: '' } });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').at(-1));
  };
  // a library whose file is large for the memory there is, though little of it is play
  const ask = (padding, path = '/api/v1/legends') => `
    const { openDb } = await import('./src/db.js'); const { memo, playMemo, roomFor } = await import('./src/services/stats.js');
    const db = openDb(${JSON.stringify(file)});
    db.exec('CREATE TABLE IF NOT EXISTS padding(x)'); if (${padding} && !db.prepare('SELECT 1 FROM padding').get()) db.exec('INSERT INTO padding VALUES (zeroblob(${padding}))');
    let made = 0; const look = () => [memo(db, 'a', () => { made++; return Array.from({ length: 250000 }, (_, i) => i + 0.5); }).length, playMemo(db, 'b', () => { made++; return 7; })];
    const out = [look()]; roomFor(db, '/api/v1/version'); out.push(look()); const before = made; roomFor(db, ${JSON.stringify(path)}); out.push(look());
    console.log(JSON.stringify({ before, made, out }));`;
  const answers = [[250000, 7], [250000, 7], [250000, 7]];
  assert.deepEqual(run(40, ask(0)), { before: 2, made: 2, out: answers }, 'a small library: nothing is made again');
  assert.deepEqual(run(40, ask(100_000_000)), { before: 2, made: 4, out: answers }, 'a large one: only a page that needs the room takes it');
  for (const path of ['/api/v1/games/42', '/api/v1/stats/year/2026']) {
    assert.deepEqual(run(40, ask(100_000_000, path)), { before: 2, made: 4, out: answers }, path);
  }
  assert.deepEqual(run(2000, ask(100_000_000)), { before: 2, made: 2, out: answers }, 'nor with plenty of memory');
});
