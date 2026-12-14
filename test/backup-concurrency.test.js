import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as wait } from 'node:timers/promises';
import { register } from '../src/api/routes/transfer.js';

test('backup downloads started in one millisecond have independent files and cleanup', async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'backup-requests-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  t.mock.method(os, 'tmpdir', () => root);
  t.mock.method(Date, 'now', () => 1800000000000);
  async function download(id) {
    const dbFile = path.join(root, id + '.db');
    const source = new DatabaseSync(dbFile);
    source.exec('CREATE TABLE sample(id INTEGER)');
    source.prepare('INSERT INTO sample VALUES (?)').run(id);
    source.close();
    let backup;
    register({
      get(url, handler) { if (url === '/api/v1/backup') backup = handler; },
      post() {}, delete() {}
    }, { dbFile }, { canDownload: () => true });
    const res = new PassThrough();
    const chunks = [];
    try {
      await backup({ res, stream: (status) => assert.equal(status, 200) });
      for await (const chunk of res) chunks.push(chunk);
    } finally { res.destroy(); }
    const copy = path.join(root, id + '-copy.db');
    writeFileSync(copy, Buffer.concat(chunks));
    const check = new DatabaseSync(copy, { readOnly: true });
    try { assert.equal(check.prepare('SELECT id FROM sample').get().id, id); }
    finally { check.close(); }
  }
  const results = await Promise.allSettled([download(1), download(2), download(3)]);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  const leftovers = () => readdirSync(root).filter(n => n.startsWith('vestigo-backup-'));
  for (let attempt = 0; attempt < 50 && leftovers().length; attempt++) await wait(20);
  assert.deepEqual(leftovers(), []);
});
