// Restore library records only. The live connection, sign-ins and device settings stay in place.
import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { tx, migrate, titleRules, impossibleValues, libraryReplaced } from '../db.js';
import { fixRestoredTimes, needsTimeRepair } from './old-times.js';
import { spreadOldMemories } from './memory-spread.js';
import { joinSplitPages } from './join-pages.js';
import { HttpError } from '../util.js';
import { dataVersion } from './stats.js';
import { flushRollups } from './rollup.js';
import { tidyTimes } from './igdb.js';
import { rememberSeparatePlays, repairPlatforms } from './platforms.js';
import { backupVersion, isPacked, unpackBackup } from './backup.js';
import { BRAND } from '../brand.js';

const tables = ['games','entries','sessions','snapshots','achievements','game_meta','game_tags','suggest_feedback','dismissed_duplicates'];
// Kept with the game they are of and put back with it, but no change of yours to list in the preview:
// when you rated it, and the forecast first shown for it.
const quiet = ['rating_dates','game_forecasts'];
const accounts = db => JSON.stringify(db.prepare('SELECT id,created_at,platform FROM accounts ORDER BY id').all());
const summary = db => db.prepare(`SELECT (SELECT COUNT(*) FROM games) games,
  (SELECT COUNT(*) FROM sessions WHERE kind='play') sessions,
  COALESCE(SUM(playtime_min),0) minutes FROM entries WHERE excluded=0`).get();
const refuse = message => { throw new HttpError(409, message); };
const stale = () => refuse('The library or saved copy changed. Preview it again.');
function check(db, source) {
  if (db.prepare('PRAGMA user_version').get().user_version !== source.prepare('PRAGMA user_version').get().user_version)
    refuse(`This copy uses another database version. Open it in a compatible version of ${BRAND.name} first.`);
  if (source.prepare('PRAGMA quick_check(1)').get().quick_check !== 'ok' || source.prepare('PRAGMA foreign_key_check').get())
    refuse('The saved copy failed its integrity check.');
  // SQLite's own check covers the file, not what the text in it should be: one unreadable note of
  // ours on a copy and every page that reads the library fails after the restore
  if (source.prepare(`SELECT 1 FROM entries WHERE NOT json_valid(COALESCE(NULLIF(meta,''),'{}'))
      OR NOT json_valid(COALESCE(NULLIF(hist,''),'{}')) LIMIT 1`).get()) refuse('The saved copy failed its integrity check.');
  if (accounts(db) !== accounts(source)) refuse('This copy has different linked accounts. No changes made.');
  if (source.prepare(`SELECT e.id FROM entries e LEFT JOIN sessions s ON s.entry_id=e.id GROUP BY e.id
      HAVING e.playtime_min != COALESCE(SUM(s.minutes),0) LIMIT 1`).get()) refuse('The saved play records do not add up.');
}

// Merge two ordered streams in bounded pages. Only field names and counts
// leave the server, never the old or current text of personal notes.
function* pages(db, table) {
  // Use the game's own key for one-to-one metadata. A tag group is one
  // comparison unit, sorted explicitly so insertion order never matters.
  let sql;
  if (table === 'dismissed_duplicates') sql = 'SELECT key id,created_at FROM dismissed_duplicates WHERE key>? ORDER BY key';
  else if (table === 'entries' || table === 'games') sql = 'SELECT * FROM ' + table + ' WHERE id>? ORDER BY id';
  else if (table === 'game_meta' || table === 'suggest_feedback' || quiet.includes(table)) sql = 'SELECT game_id id,* FROM ' + table + ' WHERE game_id>? ORDER BY game_id';
  else if (table === 'game_tags') sql = 'SELECT game_id id,game_id,json_group_array(json_array(kind,name)) tags FROM (SELECT * FROM game_tags WHERE game_id>? ORDER BY game_id,kind,name) GROUP BY game_id ORDER BY game_id';
  else sql = 'SELECT r.*,e.game_id FROM ' + table + ' r JOIN entries e ON e.id=r.entry_id WHERE r.id>? ORDER BY r.id';
  const read = db.prepare(sql + ' LIMIT 500');
  let cursor = table === 'dismissed_duplicates' ? '' : Number.MIN_SAFE_INTEGER;
  for (;;) {
    const rows = read.all(cursor);
    yield rows;
    if (rows.length < 500) return;
    cursor = rows.at(-1).id;
  }
}

function* records(db, table, fingerprint) {
  for (const rows of pages(db, table)) {
    fingerprint?.update(table, rows);
    yield* rows;
  }
}

// Size and mtime describe only the main file. SQLite can commit a change
// entirely in its WAL. Hash what the read transaction actually sees, in the
// same order on both passes. Bound each hash input for the native JS bridge.
function savedContent() {
  let hash = '';
  return {
    update(table, rows) {
      hash = createHash('sha256').update(hash).update(JSON.stringify([table, rows])).digest('hex');
    },
    digest() { return hash; },
  };
}

function checkContent(source, expected) {
  const hash = savedContent();
  for (const table of [...tables, ...quiet]) {
    for (const rows of pages(source, table)) hash.update(table, rows);
  }
  if (hash.digest() !== expected) stale();
}

function compareRecords(db, source, table, fields, fingerprint) {
  const a = records(db,table), b = records(source,table,fingerprint);
  let left = a.next().value, right = b.next().value, count = 0;
  while (left || right) {
    const takeLeft = !right || (left && left.id <= right.id);
    const takeRight = !left || (right && right.id <= left.id);
    if (!takeLeft || !takeRight || JSON.stringify(left) !== JSON.stringify(right)) {
      count++;
      for (const row of [takeLeft && left, takeRight && right]) {
        if (!row?.game_id) continue;
        if (!fields.has(row.game_id)) fields.set(row.game_id, new Set());
        fields.get(row.game_id).add(table);
      }
    }
    if (takeLeft) left = a.next().value;
    if (takeRight) right = b.next().value;
  }
  return count;
}

// Even swaps with identical grand totals should be visible before confirmation.
function compareGames(db, source, fingerprint) {
  const query = `SELECT g.*,COALESCE(SUM(CASE WHEN e.excluded=0 THEN e.playtime_min END),0) minutes
    FROM games g LEFT JOIN entries e ON e.game_id=g.id GROUP BY g.id ORDER BY g.id`;
  const live = new Map(db.prepare(query).all().map(g => [g.id,g]));
  const changes = new Map();
  for (const rows of pages(source, 'games')) fingerprint.update('games', rows);
  const recordsChanged = Object.fromEntries(tables.filter(t => t !== 'games').map(t => [t, compareRecords(db,source,t,changes,fingerprint)]));
  for (const table of quiet) for (const rows of pages(source, table)) fingerprint.update(table, rows);
  const result = { removed:0, added:0, modified:0, examples:[], recordsChanged };
  const change = (kind, before, after) => {
    result[kind]++;
    const brief = g => g && ({ id:g.id, title:g.title, minutes:g.minutes });
    const fields = before && after ? Object.keys(before).filter(k => before[k] !== after[k]) : [];
    fields.push(...(changes.get((before || after).id) || []));
    if (result.examples.length < 5) result.examples.push({ before:brief(before), after:brief(after), fields });
  };
  for (const saved of source.prepare(query).all()) {
    const old = live.get(saved.id);
    if (!old) change('added',null,saved);
    else if (changes.has(saved.id) || Object.keys(old).some(k => old[k] !== saved[k])) change('modified',old,saved);
    live.delete(saved.id);
  }
  for (const old of live.values()) change('removed',old,null);
  return result;
}

function replace(db, source) {
  // Other tabs may still have an Undo button from the previous library.
  // Keep the highest retired id even across two restores without an edit.
  db.exec(`INSERT INTO settings(key,value)
    SELECT 'retired_change_id', CAST(MAX(id) AS TEXT) FROM changes HAVING MAX(id) IS NOT NULL
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
    WHERE CAST(settings.value AS INTEGER) < CAST(excluded.value AS INTEGER)`);
  // Never attach a pending batch (or another tab's revision) to a replacement library.
  db.exec('UPDATE remember_draft SET previous=NULL,revision=lower(hex(randomblob(16))),saved_at=NULL,picks=0,maybes=0,data=NULL,releases=NULL');
  db.exec('DELETE FROM changes; DELETE FROM presence; DELETE FROM entries; DELETE FROM games; DELETE FROM dismissed_duplicates;');
  for (const table of [...tables, ...quiet]) {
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
  // How far along locked achievements are goes back with them. A copy from before that was kept has none.
  if (source.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='achievement_progress'").get()) {
    const put = db.prepare('INSERT INTO achievement_progress(entry_id,ach_id,current,target) VALUES (?,?,?,?)');
    const read = source.prepare('SELECT rowid AS cursor_id,entry_id,ach_id,current,target FROM achievement_progress WHERE rowid > ? ORDER BY rowid LIMIT 250');
    for (let cursor = 0, rows; (rows = read.all(cursor)).length; cursor = rows.at(-1).cursor_id) {
      for (const r of rows) put.run(r.entry_id, r.ach_id, r.current, r.target);
    }
  }
  rememberSeparatePlays(db, source);
  flushRollups(db);
  if (db.prepare('PRAGMA foreign_key_check').get() || JSON.stringify(summary(db)) !== JSON.stringify(summary(source)))
    refuse('The restored library could not be verified. No changes made.');
}

// Only the working copy may be migrated. Keep the original read-only for
// both preview and restore. A fresh copy must reproduce the approved hash.
// A compressed copy is read from an unpacked one of its own, removed with the rest.
async function openSource(file, current, log, readable) {
  let db, work, unpacked;
  // The live transaction may have committed. A cleanup warning must never
  // tell someone that a restore failed and encourage them to repeat it.
  const close = () => {
    try { db?.close(); } catch { log?.warn('Could not close the backup reader.'); }
    for (const temporary of [work, unpacked]) {
      if (!temporary) continue;
      try { fs.unlinkSync(temporary); } catch (err) {
        if (err.code !== 'ENOENT') log?.warn('Could not remove the temporary backup copy. Check backup folder permissions.');
      }
    }
  };
  try {
    if (isPacked(file)) file = unpacked = await unpackBackup(file);
    db = new DatabaseSync(file, { readOnly:true });
    db.exec('PRAGMA trusted_schema=OFF');
    const version = readable(() => db.prepare('PRAGMA user_version').get().user_version);
    if (version > current) refuse(`This backup needs a newer version of ${BRAND.name}. Update ${BRAND.name} and preview it again. Your library is unchanged.`);
    if (version < 1) refuse(`This file has no ${BRAND.name} database version. Choose another backup. Your library is unchanged.`);
    if (version < current || readable(() => needsTimeRepair(db))) {
      readable(() => {
        if (db.prepare('PRAGMA quick_check(1)').get().quick_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').get()) {
          refuse('The saved copy failed its integrity check.');
        }
      });
      const temp = file + '.' + randomUUID() + '.partial';
      // A backup can contain account settings. Create the temporary file
      // privately on the server. The embedded engine uses its app container.
      if (fs.openSync) {
        const fd = fs.openSync(temp, 'wx', 0o600);
        work = temp;
        fs.closeSync(fd);
      } else work = temp;
      db.prepare('VACUUM INTO ?').run(temp);
      db.close();
      db = null;
      // The native engine must not mark an iCloud edit during a preview.
      db = new DatabaseSync(temp, /** @type {any} */ ({ uncounted: true }));
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA journal_mode=MEMORY');
    }
    if (version < current) {
      migrate(db);
      titleRules(db);
      tx(db, () => repairPlatforms(db)); // (the library restored into has had its own repaired, and is not looked at again)
      impossibleValues(db);
    }
    // Preview, fingerprint and restore must see the same corrected times.
    // replace() clears presence so old games never become live again.
    if (work) fixRestoredTimes(db);
    db.exec('PRAGMA query_only=ON; BEGIN');
    return {source:db, upgraded:version < current, close};
  } catch (err) {
    close();
    if (err instanceof HttpError) throw err;
    refuse('Couldn’t prepare this backup. Check free space and try another saved copy. Your library is unchanged.');
  }
}

export function restoreHandler(app, backupFile, canDownload, dry) {
  const { db, backups } = app;
  let pending;
  return async c => {
    if (!canDownload(c)) throw new HttpError(403, 'Restore from this device or sign in first.');
    if (app.sync?.running?.size || backups?.running) refuse('Wait for the current sync or backup to finish.');
    const checkSend = () => {
      if (app.yamtrack?.busy) refuse('Wait for the Yamtrack export to finish, then preview this backup again.');
      if (app.reporting?.busy) refuse('Wait for your games to finish sending, then preview this backup again.');
    };
    checkSend();
    const name = c.params.name;
    const file = backupFile(name);
    const stat = fs.lstatSync(file);
    if (!stat.isFile()) refuse('Select a regular backup file.');
    const selected = backupVersion(name,stat,true);
    if (c.query.if_version !== undefined && c.query.if_version !== selected)
      refuse('This backup changed. Nothing was restored. Choose a copy from the updated list.');
    const version = () => JSON.stringify([selected,dataVersion(db)]);
    // Opening an older copy can take time, and creating a safety copy yields
    // to rotation. Keep the disk selection and the pinned SQLite reader aligned.
    const checkFile = () => {
      const current = fs.lstatSync(file,{throwIfNoEntry:false});
      if (!current?.isFile() || backupVersion(name,current,true) !== selected) stale();
    };
    const preview = dry(c);
    const confirmed = () => preview || (pending && pending.token === c.body?.token && pending.until >= Date.now() && pending.version === version());
    if (!confirmed()) stale();
    // Damage can surface on the first read, including the check for old session times.
    const readable = (read) => {
      try { return read(); } catch (err) {
        if (err instanceof HttpError) throw err;
        app.log?.warn(`Backup ${name} could not be read: ${err.message}`);
        return refuse('The saved copy failed its integrity check.');
      }
    };
    const {source, upgraded, close} = await openSource(file, db.prepare('PRAGMA user_version').get().user_version, app.log, readable);
    try {
      // (unpacking takes a moment: another confirmation, or a rotation, may have come first)
      if (!confirmed()) stale();
      checkFile();
      const before = summary(db);
      const after = readable(() => { check(db,source); return summary(source); });
      if (preview) {
        const hash = savedContent();
        const games = readable(() => compareGames(db,source,hash));
        checkFile();
        pending = { token:randomUUID(), version:version(), until:Date.now()+300000, content:hash.digest() };
        return { before, after, games, token:pending.token, ...(upgraded ? { upgraded:true } : {}) };
      }
      const expected = pending;
      pending = null;
      checkContent(source, expected.content);
      // Refuse before replacing anything. The client can safely keep its
      // offline games after this response, even if the backup disk is full.
      const safety = await backups.beforeRestore().catch(() => null);
      if (!safety) refuse('Could not save a safety copy. Your library is unchanged. Check free space and write access in the backup folder, then preview again.');
      const result = tx(db, () => {
        checkSend();
        checkFile();
        if (expected.version !== version() || app.sync?.running?.size) stale();
        replace(db,source);
        return { ok:true, safety, after };
      });
      // Never retire current work on preview, failed safety copy or rollback.
      libraryReplaced(db);
      // (a backup from before 1.3.0 brings its remembered plays as the old rules dated them)
      try { db.prepare("DELETE FROM settings WHERE key = 'memories_spread'").run(); spreadOldMemories(db, app.settings?.all?.() ?? null); } catch { /* the dates it has stay */ }
      // (and the pages it split, one for each console: joined, unless that library had done it)
      try { joinSplitPages(db); } catch { /* they stay apart, until the next start */ }
      app.sync?.libraryRestored?.();
      app.reporting?.libraryRestored?.();
      try { tidyTimes(db); } catch { /* the lengths it has stay, until the next start */ }
      return result;
    } finally { close(); }
  };
}
