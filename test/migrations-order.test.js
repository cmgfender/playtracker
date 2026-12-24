// Migrations that have shipped never change and never move: a database records only how many it has
// run (PRAGMA user_version), so an edit or a reorder would leave installs with a schema no fresh
// install has. Each line below is one shipped migration's fingerprint, in order.
//
// Adding a migration: put it at the end of MIGRATIONS (src/db.js), run this test, and add the line
// it prints. Two branches that each add "the next" migration both add a line here at the same
// place, so the second to merge conflicts in this file: renumber that one (its comment in db.js too).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { MIGRATIONS, SCHEMA_VERSION } from '../src/db.js';

const SHIPPED = [
  /*  1 */ 'a37d6b19749c',
  /*  2 */ '6892dc22e8dc',
  /*  3 */ '4d08c70b28c3',
  /*  4 */ '49d9d5973052',
  /*  5 */ '5327b4bcfb44',
  /*  6 */ '7b0b511c0306',
  /*  7 */ 'bef32859c442',
  /*  8 */ '2b56258c155a',
  /*  9 */ 'ee608bdbc6d5',
  /* 10 */ 'e5bde66beef8',
  /* 11 */ '2f6ccd188e09',
  /* 12 */ '67a40b8d7fd2',
  /* 13 */ '02c1059435a4',
  /* 14 */ '9853668b1d70',
  /* 15 */ '460d00976d48',
  /* 16 */ 'f0c2e41b7b17',
  /* 17 */ 'ca13a15ce067',
  /* 18 */ '6191cb94cf42',
  /* 19 */ '3cc008f8d61e',
  /* 20 */ '5327b4bcfb44',
  /* 21 */ '51b1a0cd7ffc',
  /* 22 */ 'ca47f69c78c5',
  /* 23 */ '4ea532efdded',
  /* 24 */ '56490bfe60aa',
  /* 25 */ '12498d3221e6',
  /* 26 */ '4bbaf2848a89',
  /* 27 */ 'aa69d0a58ede',
  /* 28 */ '746d3d36c6cd',
  /* 29 */ '30a41f5317d8',
];

const fingerprint = (m) => crypto.createHash('sha256').update(String(m)).digest('hex').slice(0, 12);

test('shipped migrations keep their text and their place', () => {
  for (let i = 0; i < SHIPPED.length; i++) {
    assert.ok(i < MIGRATIONS.length, `migration ${i + 1} is gone: shipped migrations are never removed`);
    assert.equal(fingerprint(MIGRATIONS[i]), SHIPPED[i],
      `migration ${i + 1} changed or moved. Shipped migrations never change: add a new one at the end instead`);
  }
});

test('every migration is listed here', () => {
  const missing = MIGRATIONS.slice(SHIPPED.length).map((m, k) => `  /* ${String(SHIPPED.length + k + 1).padStart(2)} */ '${fingerprint(m)}',`);
  assert.equal(missing.length, 0, `new migration(s): add to SHIPPED in test/migrations-order.test.js:\n${missing.join('\n')}`);
  assert.equal(SCHEMA_VERSION, MIGRATIONS.length);
});
