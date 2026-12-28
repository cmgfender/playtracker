// A copy of the member directory beside the original library's backups. Without the directory the server
// refuses to open a household, and a backup of a library holds none of it. The copies hold password hashes:
// they are readable by this user only, and never listed, downloaded or restored through the API.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { STEM, stamp, recoveryName } from './services/backup.js';

// (two servers may share one backup folder: each household has names of its own)
const stem = original => `${STEM}-household-${crypto.createHash('sha256').update(original).digest('hex').slice(0, 8)}-`;
const names = (dir, original) => {
  let files;
  try { files = fs.readdirSync(dir).filter(f => f.startsWith(stem(original))); } catch { return { copies:[], partial:[] }; }
  // newest first. One dated ahead of the clock was made while the clock was wrong: last
  const now = stem(original) + stamp(Date.now() + 60_000);
  const copies = files.filter(f => /^\d{4}-\d{2}-\d{2}-\d{6}(_\d{6})?\.db$/.test(f.slice(stem(original).length)))
    .sort((a, b) => Number(a > now) - Number(b > now) || (a < b ? 1 : -1));
  return { copies, partial:files.filter(f => f.endsWith('.partial')) };
};
const flush = file => { const fd = fs.openSync(file, 'r+'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } };
const remove = file => { try { fs.unlinkSync(file); } catch { /* already gone */ } };

/** Is this the whole directory of the household whose original library belongs to `original`? */
function complete(db, original) {
  return db.prepare('PRAGMA quick_check(1)').get().quick_check === 'ok' &&
    db.prepare('SELECT id FROM members WHERE original=1').get()?.id === original &&
    !!db.prepare("SELECT 1 FROM members WHERE role='Owner' AND state='active'").get() &&
    !!db.prepare('SELECT 1 FROM household').get();
}

/** Save a verified copy and keep the newest `keep`. An older one goes only once the new one is there. */
export function saveDirectory(store, { dir, original, keep }) {
  fs.mkdirSync(dir, { recursive:true });
  for (const f of names(dir, original).partial) remove(path.join(dir, f));
  const name = recoveryName(dir, stem(original) + stamp(Date.now()));
  const part = path.join(dir, `${name}.${crypto.randomUUID()}.partial`);
  try {
    fs.closeSync(fs.openSync(part, 'wx', 0o600)); // (SQLite writes into an empty file)
    store.exec(`VACUUM INTO '${part.replace(/'/g, "''")}'`);
    const copy = new DatabaseSync(part, { readOnly:true });
    try { if (!complete(copy, original)) throw new Error('the copy could not be verified'); } finally { copy.close(); }
    flush(part);
    fs.renameSync(part, path.join(dir, name));
  } catch (err) {
    remove(part);
    throw err;
  }
  for (const f of names(dir, original).copies.filter(f => f !== name).slice(Math.max(1, keep) - 1)) remove(path.join(dir, f));
  return name;
}

/** Can the directory not be used at all? (Busy, or not readable by this user, is no damage: opening it says so.) */
function lost(file) {
  if (!fs.statSync(file, { throwIfNoEntry:false })?.size) return true;
  let db;
  try {
    db = new DatabaseSync(file);
    db.exec('PRAGMA busy_timeout = 5000');
    db.prepare('SELECT COUNT(*) FROM members').get();
    return db.prepare('PRAGMA quick_check(1)').get().quick_check !== 'ok';
  } catch (err) {
    return err.errcode === 11 || err.errcode === 26 || /no such table/.test(err.message); // corrupt, or not a database
  } finally { db?.close(); }
}

/**
 * A directory that is missing or damaged comes back from the newest sound copy. Every device signs in again
 * and open invitations end: the copy may be older than a device that was removed since. A damaged file is
 * set aside, not deleted. Returns the copy's name, or null (nothing to do, or no copy to use).
 */
export function bringBackDirectory(file, { dir, original, version }) {
  if (!dir || !original || !lost(file)) return null;
  for (const name of names(dir, original).copies) {
    const part = `${file}.${crypto.randomUUID()}.partial`;
    let db;
    try {
      fs.mkdirSync(path.dirname(file), { recursive:true, mode:0o700 });
      fs.copyFileSync(path.join(dir, name), part, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(part, 0o600);
      db = new DatabaseSync(part);
      // (never an older copy instead: it would undo what the newer Vestigo did)
      if (db.prepare('PRAGMA user_version').get().user_version > version) return null;
      if (!complete(db, original)) continue;
      db.exec('DELETE FROM devices; DELETE FROM invitations');
      db.close();
      db = null;
      flush(part);
      const aside = `.damaged-${stamp(Date.now())}`;
      for (const end of ['', '-journal', '-wal', '-shm']) if (fs.existsSync(file + end)) fs.renameSync(file + end, file + aside + end);
      fs.renameSync(part, file);
      return name;
    } catch (err) {
      if (!db && !fs.existsSync(part)) throw err; // the folder can't be written: no other copy would do better
    } finally {
      db?.close();
      remove(part);
    }
  }
  return null;
}
