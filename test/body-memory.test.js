import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as local from '../src/embedded.js';
import { readBody } from '../src/server.js';

function stream(parts, length) {
  const req = Readable.from(parts);
  req.headers = length == null ? {} : { 'content-length': String(length) };
  return req;
}

test('the embedded upload keeps its only block without a second full-size allocation', async () => {
  const part = Buffer.alloc(1024 * 1024, 55);
  const req = { async *[Symbol.asyncIterator]() { yield part; } };
  assert.ok(await readBody(req, part.length) === part);
  await assert.rejects(readBody(req, part.length - 1), { status: 413 });
});

test('sized and streamed uploads preserve exact bytes across split characters and the allocation threshold', async () => {
  const body = Buffer.from('a🌇雪'.repeat(128 * 1024));
  for (const offset of [1, 3, 65535, body.length / 4, body.length - 1]) {
    for (const size of [body.length, undefined]) {
      const parts = [body.subarray(0, offset), body.subarray(offset, offset + 1), body.subarray(offset + 1)];
      const copy = await readBody(stream(parts, size), body.length);
      assert.deepEqual(copy, body);
    }
  }
});

test('the byte limit applies to actual reads with or without a declared size', async () => {
  const part = Buffer.alloc(128 * 1024, 255);
  for (const length of [undefined, 0, part.length, part.length * 2, Number.MAX_SAFE_INTEGER]) {
    const req = stream([part, part, Buffer.from([1])], length);
    await assert.rejects(readBody(req, part.length * 2), { status: 413 });
    assert.equal(req.destroyed, false);
    req.destroy();
  }
});

test('never include unwritten bytes if a stream ends early, and propagate interruptions', async () => {
  const block = Buffer.alloc(1024 * 1024, 4);
  assert.deepEqual(await readBody(stream([block], block.length * 2)), block);
  assert.equal((await readBody(stream([], block.length))).length, 0);
  const broken = Readable.from((async function* () { yield block; throw new Error('cancelled'); })());
  broken.headers = { 'content-length': String(block.length * 2) };
  await assert.rejects(readBody(broken), /cancelled/);
});

test('the local engine confirms the same large upload and keeps JSON replies independent', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'body-memory-'));
  t.after(() => { local.stop(); rmSync(dir, { recursive: true, force: true }); });
  local.start({ dbFile: join(dir, 'test.db'), scheduler: false });
  const post = (query, text) => local.handle({
    method: 'POST', url: '/api/v1/import?' + query, headers: { 'content-type': 'application/json' },
    body: Buffer.from(text).toString('base64'),
  });
  const text = ' '.repeat(300000) + JSON.stringify({ games: [{ title: 'Montagne 雪', minutes: 125 }] });
  const preview = await post('dry_run=true', text);
  assert.equal(preview.status, 200);
  const ticket = JSON.parse(preview.body.toString()).preview_id;
  assert.ok(ticket);
  assert.equal((await post('if_preview=' + ticket, text + ' ')).status, 412);
  const next = await post('dry_run=true', text);
  const saved = await post('if_preview=' + JSON.parse(next.body.toString()).preview_id, text);
  assert.equal(saved.status, 200);
  const names = () => local.handle({ url: '/api/v1/games/names' });
  const first = await names();
  assert.match(first.body.toString(), /Montagne 雪/);
  first.body.fill(0);
  assert.match((await names()).body.toString(), /Montagne 雪/);
});
