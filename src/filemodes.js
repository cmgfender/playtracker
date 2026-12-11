// Files only this server's user may read: the database holds platform keys, sign-ins and the
// Yamtrack password in plain text, and its WAL, backups and log file carry the same. A data folder
// on a NAS or a shared machine must not hand them to every other account (or container) there.
import fs from 'node:fs';
import path from 'node:path';

export const PRIVATE_FILE = 0o600;
export const PRIVATE_DIR = 0o700;

/** chmod, best effort: a file another user owns, a filesystem without modes (some NAS shares), or none at all. */
export function makePrivate(file, mode = PRIVATE_FILE) {
  try { fs.chmodSync(file, mode); return true; } catch { return false; }
}

/** A folder of our own (the backups folder): created, or tightened when it is there already. */
export function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR });
  makePrivate(dir, PRIVATE_DIR);
}

/**
 * An empty file at `file`, readable by this user only, for SQLite to write a copy into (VACUUM INTO
 * takes an empty file): the copy is never readable by others, not even while it is being written.
 */
export function privateEmptyFile(file) {
  fs.writeFileSync(file, '', { mode: PRIVATE_FILE });
  makePrivate(file);
}

/**
 * The database and its side files (SQLite gives the WAL and shared-memory files the database's own
 * mode, so a database made 0600 keeps them 0600 too). Before opening: a new database starts private.
 */
export function privateDatabase(dbFile) {
  if (!dbFile || dbFile === ':memory:') return;
  try {
    fs.mkdirSync(path.dirname(dbFile), { recursive: true });
    if (!fs.existsSync(dbFile)) fs.writeFileSync(dbFile, '', { mode: PRIVATE_FILE });
  } catch { /* openDb reports a folder it cannot write */ }
  for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`, `${dbFile}-journal`]) if (fs.existsSync(f)) makePrivate(f);
}

/**
 * On start: the files earlier versions left readable by everyone (0644) are made this user's only.
 * Backups (whatever their name: all are copies of the database) and the log file (with its rotated
 * copy). The data folder itself keeps its mode: it is the host's folder, mounted into the container.
 * Returns how many files were changed.
 */
export function tightenDataFiles({ dbFile, backupDir, logFile }) {
  let changed = 0;
  const tighten = (f, mode = PRIVATE_FILE) => {
    try {
      const st = fs.lstatSync(f);
      if (st.isSymbolicLink() || (st.mode & 0o777 & ~mode) === 0) return; // a link is left alone; already private
      if (makePrivate(f, mode)) changed++;
    } catch { /* not there */ }
  };
  if (dbFile && dbFile !== ':memory:') for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`, `${dbFile}-journal`]) tighten(f);
  if (backupDir) {
    tighten(backupDir, PRIVATE_DIR);
    let names = [];
    try { names = fs.readdirSync(backupDir); } catch { /* no backups yet */ }
    for (const n of names) if (/\.db(\.partial)?$/.test(n)) tighten(path.join(backupDir, n));
  }
  if (logFile) for (const f of [logFile, `${logFile}.1`]) tighten(f);
  return changed;
}
