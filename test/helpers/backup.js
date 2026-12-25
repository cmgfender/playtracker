// Open a kept backup to look inside, also when it is kept compressed (.db.gz).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export function openBackup(file) {
  if (!file.endsWith('.gz')) return new DatabaseSync(file, { readOnly: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-open-backup-'));
  const plain = path.join(dir, `${randomUUID()}.db`);
  fs.writeFileSync(plain, zlib.gunzipSync(fs.readFileSync(file)));
  const db = new DatabaseSync(plain, { readOnly: true });
  const close = db.close.bind(db);
  db.close = () => { close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return db;
}
