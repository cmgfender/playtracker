// Restore library records only. The live connection, sign-ins and device settings stay in place.
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { tx } from '../db.js';
import { HttpError } from '../util.js';
import { dataVersion } from './stats.js';
import { flushRollups } from './rollup.js';

const tables = ['games','entries','sessions','snapshots','achievements','game_meta','game_tags','suggest_feedback','dismissed_duplicates'];
const accounts = db => JSON.stringify(db.prepare('SELECT id,created_at,platform FROM accounts ORDER BY id').all());
const summary = db => db.prepare(`SELECT (SELECT COUNT(*) FROM games) games,
  (SELECT COUNT(*) FROM sessions WHERE kind='play') sessions,
  COALESCE(SUM(playtime_min),0) minutes FROM entries WHERE excluded=0`).get();
const refuse = message => { throw new HttpError(409, message); };
const stale = () => refuse('The library or saved copy changed. Preview it again.');
function check(db, source) {
  if (db.prepare('PRAGMA user_version').get().user_version !== source.prepare('PRAGMA user_version').get().user_version)
    refuse('This copy uses another database version. Open it in a compatible version of Vestigo first.');
  if (source.prepare('PRAGMA quick_check(1)').get().quick_check !== 'ok' || source.prepare('PRAGMA foreign_key_check').get())
    refuse('The saved copy failed its integrity check.');
  if (accounts(db) !== accounts(source)) refuse('This copy has different linked accounts. No changes made.');
  if (source.prepare(`SELECT e.id FROM entries e LEFT JOIN sessions s ON s.entry_id=e.id GROUP BY e.id
      HAVING e.playtime_min != COALESCE(SUM(s.minutes),0) LIMIT 1`).get()) refuse('The saved play records do not add up.');
}

// Even swaps with identical grand totals should be visible before confirmation.
function compareGames(db, source) {
  const query = `SELECT g.id,g.title,COALESCE(SUM(CASE WHEN e.excluded=0 THEN e.playtime_min END),0) minutes
    FROM games g LEFT JOIN entries e ON e.game_id=g.id GROUP BY g.id ORDER BY g.id`;
  const live = new Map(db.prepare(query).all().map(g => [g.id,g]));
  const result = { removed:0, added:0, modified:0, examples:[] };
  const change = (kind, before, after) => {
    result[kind]++;
    if (result.examples.length < 5) result.examples.push({ before, after });
  };
  for (const saved of source.prepare(query).all()) {
    const old = live.get(saved.id);
    if (!old) change('added',null,saved);
    else if (old.title !== saved.title || old.minutes !== saved.minutes) change('modified',old,saved);
    live.delete(saved.id);
  }
  for (const old of live.values()) change('removed',old,null);
  return result;
}

function replace(db, source) {
  // An old change may refer to an ID that means something else after a restore.
  db.exec('DELETE FROM changes; DELETE FROM presence; DELETE FROM entries; DELETE FROM games; DELETE FROM dismissed_duplicates;');
  for (const table of tables) {
    const columns = db.prepare('PRAGMA table_info(' + table + ')').all().map(c => c.name);
    const names = columns.map(c => '"' + c + '"').join(',');
    const values = columns.map(c => c === 'sync_id' ? '(SELECT id FROM syncs WHERE id=?)' : '?').join(',');
    const insert = db.prepare(`INSERT INTO ${table} (${names}) VALUES (${values})`);
    // Bound memory on the iOS bridge, where iterate() materializes the full result.
    if (table === 'game_tags') {
      const tags = source.prepare('SELECT ' + names + ' FROM game_tags ORDER BY game_id,kind,name LIMIT 500 OFFSET ?');
      for (let offset = 0; ; offset += 500) {
        const rows = tags.all(offset);
        for (const row of rows) insert.run(...columns.map(c => row[c]));
        if (rows.length < 500) break;
      }
      continue;
    }
    const read = source.prepare(`SELECT rowid AS cursor_id,${names} FROM ${table} WHERE rowid > ? ORDER BY rowid LIMIT 250`);
    let cursor = Number.MIN_SAFE_INTEGER;
    for (;;) {
      const rows = read.all(cursor);
      for (const row of rows) insert.run(...columns.map(c => row[c]));
      if (rows.length < 250) break;
      cursor = rows.at(-1).cursor_id;
    }
  }
  flushRollups(db);
  if (db.prepare('PRAGMA foreign_key_check').get() || JSON.stringify(summary(db)) !== JSON.stringify(summary(source)))
    refuse('The restored library could not be verified. No changes made.');
}

export function restoreHandler(app, backupFile, canDownload, dry) {
  const { db, backups } = app;
  let pending;
  return async c => {
    if (!canDownload(c)) throw new HttpError(403, 'Restore from this device or sign in first.');
    if (app.sync?.running?.size || backups?.running) refuse('Wait for the current sync or backup to finish.');
    const name = c.params.name;
    const file = backupFile(name);
    const stat = fs.lstatSync(file);
    if (!stat.isFile()) refuse('Select a regular backup file.');
    const version = () => JSON.stringify([name,stat.size,stat.mtimeMs,dataVersion(db)]);
    const preview = dry(c);
    if (!preview && (!pending || pending.token !== c.body?.token || pending.until < Date.now() || pending.version !== version())) stale();
    const source = new DatabaseSync(file, { readOnly:true });
    try {
      source.exec('PRAGMA trusted_schema=OFF; BEGIN');
      check(db,source);
      const before = summary(db);
      const after = summary(source);
      if (preview) {
        pending = { token:randomUUID(), version:version(), until:Date.now()+300000, after:JSON.stringify(after) };
        return { before, after, games:compareGames(db,source), token:pending.token };
      }
      const expected = pending;
      pending = null;
      if (expected.after !== JSON.stringify(after)) stale();
      const safety = await backups.beforeRestore();
      return tx(db, () => {
        if (expected.version !== version() || app.sync?.running?.size) stale();
        replace(db,source);
        return { ok:true, safety, after };
      });
    } finally { source.close(); }
  };
}
