// A library a newer Vestigo has upgraded, opened by an older one: a container rolled back to an
// older image, an iPad that has not updated opening the iPhone's newer iCloud library. The older
// build does not know what the newer schema means, so it must not write to it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb, SCHEMA_VERSION, NewerDatabaseError } from '../src/db.js';
import * as H from './suite/helpers/server-db-harness.js';

after(() => H.cleanupTmp());

function newerLibrary() {
  const dir = H.tmpDir('vg-newer-');
  const file = path.join(dir, 'vestigo.db');
  const db = openDb(file);
  db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Halo 3', 'halo 3', 0, 0)").run();
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
  db.close();
  return { dir, file };
}

test('openDb refuses a library a newer version upgraded, says what to do, and leaves it untouched', () => {
  const { file } = newerLibrary();
  const before = fs.readFileSync(file);
  assert.throws(() => openDb(file), (err) => err instanceof NewerDatabaseError && err.found === SCHEMA_VERSION + 1 && err.known === SCHEMA_VERSION && /Update Vestigo/.test(err.message) && /VESTIGO_ALLOW_NEWER_DB/.test(err.message));
  assert.deepEqual(fs.readFileSync(file), before);
  const raw = new DatabaseSync(file, { readOnly: true });
  assert.equal(raw.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION + 1);
  raw.close();
});

test('VESTIGO_ALLOW_NEWER_DB=1 opens it anyway, as before', () => {
  const { file } = newerLibrary();
  process.env.VESTIGO_ALLOW_NEWER_DB = '1';
  try {
    const db = openDb(file);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM games').get().n, 1);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION + 1, 'the version is not set back');
    db.close();
  } finally { delete process.env.VESTIGO_ALLOW_NEWER_DB; }
});

test('the server stops with that message instead of running on it', async () => {
  const { dir } = newerLibrary();
  const r = await H.runToExit({ env: { PORT: String(await H.freePort()), VESTIGO_DATA: dir, TZ: 'UTC' } });
  assert.equal(r.timedOut, false, 'exits instead of hanging');
  assert.notEqual(r.code, 0);
  assert.match(r.output, /upgraded by a newer Vestigo/);
});
