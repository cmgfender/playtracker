// Deterministic on-disk integrity exercise. No external accounts or server.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, tx } from '../src/db.js';

const dir = mkdtempSync(join(tmpdir(),'vestigo-scale-'));
const file = join(dir,'library.db');
const count = 100000;
let db;
try {
  db = openDb(file);
  const started = performance.now();
  // Ten sessions per game. Commit in batches to limit WAL growth.
  for (let offset = 0; offset < count; offset += 1000) {
    tx(db, () => {
      db.prepare(`WITH RECURSIVE ids(i) AS (VALUES(?) UNION ALL SELECT i+1 FROM ids WHERE i<?)
        INSERT INTO games(id,title,norm_title,created_at,updated_at)
        SELECT i, 'Game '||i, 'game '||i, 1700000000000,1700000000000 FROM ids`).run(offset+1,offset+1000);
      db.prepare(`INSERT INTO entries(id,game_id,platform,ext_id,title,playtime_min,first_seen_at)
        SELECT id,id,'manual','manual:'||id,title,600,1700000000000 FROM games WHERE id>?`).run(offset);
      db.prepare(`WITH RECURSIVE hours(n) AS (VALUES(0) UNION ALL SELECT n+1 FROM hours WHERE n<9)
        INSERT INTO sessions(entry_id,source,kind,minutes,started_at,ended_at,created_at)
        SELECT id,'manual','play',60,1700000000000+n*3600000,1700003600000+n*3600000,1700003600000+n*3600000
        FROM entries CROSS JOIN hours WHERE id>?`).run(offset);
    });
  }
  assert.throws(() => tx(db, () => {
    db.exec('UPDATE entries SET playtime_min=0 WHERE id=1');
    throw new Error('interrupted');
  }),/interrupted/);
  db.close();
  db = null;
  const seeded = performance.now();
  db = openDb(file);
  const reopened = performance.now();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM games').get().n,count);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions').get().n,count*10);
  assert.equal(db.prepare('SELECT SUM(playtime_min) n FROM entries').get().n,count*600);
  assert.equal(db.prepare('SELECT e.id FROM entries e LEFT JOIN sessions s ON s.entry_id=e.id GROUP BY e.id HAVING COUNT(s.id)!=10 OR SUM(s.minutes)!=e.playtime_min LIMIT 1').get(),undefined);
  assert.equal(db.prepare('PRAGMA foreign_key_check').get(),undefined);
  console.log({games:count, sessions:count*10, seedMs:Math.round(seeded-started), reopenMs:Math.round(reopened-seeded)});
} finally {
  db?.close();
  rmSync(dir,{recursive:true,force:true});
}
