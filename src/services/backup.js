// @ts-check
// Automatic backups: a consistent copy of the database (VACUUM INTO) in <data>/backups on a
// schedule, the newest few kept. One more copy is made before an update changes the schema.
// Only files this module names are ever pruned: anything else in the folder is left alone.
//
// Copies are kept compressed (.db.gz, about a third of the size: a library of 43 MB kept 13 times took
// 556 MB). A download and a restore unpack them. The copy before an upgrade stays a plain .db: it is the
// one put back by hand for an older version, which may not know the compressed ones.

import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream';
import { Worker } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { env } from '../env.js';
import { BRAND } from '../brand.js';
import { nextRun } from './schedule.js';
import { SMALL, makeRoom } from './small.js';

const HOUR = 3600_000;
// A small tolerance covers filesystem rounding and network shares. A
// clock rollback or an imported file from next year must not stop backups.
const ahead = (at, now) => at > now + 60000;
const RETRY_AFTER = 6 * HOUR; // a failed backup (disk full, folder not writable) is tried again this much later
const KEEP_BEFORE_UPGRADE = 3;
const KEEP_BEFORE_IMPORT = 3;
// every name starts with the app's stem (brand.js): vestigo-2026-01-31-040000.db
export const STEM = BRAND.backupStem.replace(/[^a-z0-9-]/gi, '');
const named = (rest) => new RegExp(`^${STEM}-${rest}$`);
const SCHEDULED = named(String.raw`\d{4}-\d{2}-\d{2}-\d{6}(?:_\d{6})?\.db(?:\.gz)?`);
const BEFORE_UPGRADE = named(String.raw`before-v\d+-\d{4}-\d{2}-\d{2}-\d{6}(?:_\d{6})?\.db`);
const BEFORE_RESTORE = named(String.raw`before-restore-\d{4}-\d{2}-\d{2}-\d{6}(?:_\d{6})?\.db(?:\.gz)?`);
const BEFORE_IMPORT = named(String.raw`before-import-\d{4}-\d{2}-\d{2}-\d{6}(?:_\d{6})?\.db(?:\.gz)?`);
// the iPhone's iCloud sync sets a library aside here when another copy wins (vestigo-ios CloudSync):
// listed and downloadable like the rest, so "nothing is lost" holds (audit IOS-3). Never pruned here
const ICLOUD = named(String.raw`(?:before|from)-icloud-\d{4}-\d{2}-\d{2}-\d{6}(?:_\d{4,19})?\.db`);
// the temporary name of a copy being written (see snapshot); one left behind was interrupted
const PARTIAL = named(String.raw`(?:before-v\d+-|before-import-|before-restore-)?\d{4}-\d{2}-\d{2}-\d{6}(?:_\d{6})?\.db(?:\.gz)?(?:\.[a-f0-9-]{36})?\.partial`);
const STALE_PARTIAL = HOUR; // no copy is still being written this long after its file last grew

const WAIT = 'PRAGMA busy_timeout = 5000'; // another connection may hold the library for a moment

const isFull = (err) => /disk is full|no space left|SQLITE_FULL|ENOSPC/i.test(`${err.code || ''} ${err.message}`);
/** Why a copy of `dbFile` could not be made in `dir`: "the disk is full (12.0 MB free, a copy needs about 40.0 MB)". */
function why(err, dir, dbFile) {
  if (!isFull(err)) return err.message;
  const room = [];
  try { const st = fs.statfsSync(dir); room.push(`${mb(st.bavail * st.bsize)} free`); } catch { /* not known here */ }
  try { room.push(`a copy needs about ${mb(fs.statSync(dbFile).size)}`); } catch { /* in memory */ }
  return `the disk is full${room.length ? ` (${room.join(', ')})` : ''}`;
}

const pad = (n) => String(n).padStart(2, '0');
const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
export const stamp = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`; };

/** Where backups go: VESTIGO_BACKUP_DIR, else a backups folder beside the database. null for an in-memory database. */
export function backupDir(dbFile) {
  if (!dbFile || dbFile === ':memory:') return null;
  return env('BACKUP_DIR') || path.join(path.dirname(path.resolve(dbFile)), 'backups');
}

/**
 * Where the backups of a household member's library go: a folder of their own, never the one the original
 * library's owner sees listed. With VESTIGO_BACKUP_DIR it is household/<member> in there (named as the
 * member's folder is), else backups beside their library.
 */
export function memberBackupDir(dbFile) {
  if (!dbFile || dbFile === ':memory:') return null;
  const home = path.dirname(path.resolve(dbFile));
  const chosen = env('BACKUP_DIR');
  return chosen ? path.join(chosen, 'household', path.basename(home)) : path.join(home, 'backups');
}

/**
 * Copy the database at `dbFile` (or the open `db` when in memory) to `dest`, consistently: through a
 * read-only connection of its own, written to a temporary name and renamed when complete, so a
 * half-written file never looks like a backup.
 */
/** @param {{ db?: import('node:sqlite').DatabaseSync, dbFile: string, dest: string }} what */
export function snapshot({ db, dbFile, dest }) {
  const stored = SCHEDULED.test(path.basename(dest)) || BEFORE_UPGRADE.test(path.basename(dest));
  const part = stored ? `${dest}.${randomUUID()}.partial` : `${dest}.partial`;
  const src = dbFile && dbFile !== ':memory:' ? new DatabaseSync(dbFile, { readOnly: true }) : db;
  try {
    try { fs.unlinkSync(part); } catch { /* none left over */ }
    if (src !== db) src.exec(WAIT);
    src.exec(`VACUUM INTO '${part.replace(/'/g, "''")}'`);
    if (stored) publishBackup(part, dest);
    else fs.renameSync(part, dest);
  } catch (err) {
    try { fs.unlinkSync(part); } catch { /* never written */ }
    throw err;
  } finally {
    if (src !== db) src.close();
  }
  return fs.statSync(dest).size;
}

// A second writer may finish after the name was chosen. Link the finished
// file without replacing an existing backup. Embedded and some network
// filesystems only offer rename, so check again just before moving there.
function publishBackup(part, dest) {
  if (fs.linkSync) {
    try {
      fs.linkSync(part, dest);
      try { fs.unlinkSync(part); } catch { /* the sweep removes leftover partials */ }
      return;
    } catch (err) {
      if (!['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EXDEV', 'ENOSYS'].includes(err.code)) throw err;
    }
  }
  if (fs.existsSync(dest)) throw new Error('A backup with this name already exists. Try again.');
  fs.renameSync(part, dest);
}

// VACUUM INTO on a connection of the worker's own (CommonJS: an eval'd worker is not a module)
const VACUUM_WORKER = `
const { workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(workerData.file, { readOnly: true });
try { db.exec(workerData.sql); } finally { db.close(); }
`;

/**
 * The finished copy compressed, and read back before it counts: what comes out of the compressed file
 * must be, byte for byte, what went in. A little at a time, with the compressing on Node's own threads:
 * the server keeps answering, and it takes no worker (10 MB more memory while it runs). Not too little
 * either: every piece waits for its turn, and on a busy server that is what takes the time.
 * `started` is told what stops it.
 */
const PIECE = SMALL ? 128 * 1024 : 1024 * 1024;
async function packBackup(file, dest, started) {
  const digest = createHash('sha256'); const back = createHash('sha256');
  const seen = (hash) => async function* (chunks) { for await (const chunk of chunks) { hash.update(chunk); yield chunk; } };
  const run = (/** @type {any[]} */ ...steps) => new Promise((resolve, reject) => {
    started?.({ terminate: async () => { steps[0].destroy(new Error('The backup was stopped')); } });
    /** @type {any} */ (pipeline)(...steps, (err) => (err ? reject(err) : resolve(undefined)));
  });
  const piece = { highWaterMark: PIECE }; const zip = { chunkSize: PIECE };
  await run(fs.createReadStream(file, piece), seen(digest), zlib.createGzip(zip), fs.createWriteStream(dest, { flags: 'wx', flush: true }));
  await run(fs.createReadStream(dest, piece), zlib.createGunzip(zip), async (chunks) => { for await (const chunk of chunks) back.update(chunk); });
  if (digest.digest('hex') !== back.digest('hex')) throw new Error('The compressed backup did not read back as it was written');
}

/** Is this backup kept compressed? */
export const isPacked = (file) => file.endsWith('.gz');
/** Its name once unpacked: vestigo-2026-01-31-040000.db */
export const unpackedName = (name) => name.replace(/\.gz$/, '');

/** Unpack a compressed backup into a file of its own beside it (removed by the caller), readable by this user only. Returns its path. */
export function unpackBackup(file) {
  const dest = `${unpackedName(file)}.${randomUUID()}.partial`;
  return new Promise((resolve, reject) => {
    pipeline(fs.createReadStream(file), zlib.createGunzip(), fs.createWriteStream(dest, { flags: 'wx', mode: 0o600 }), (err) => {
      if (!err) return resolve(dest);
      fs.unlink(dest, () => reject(err));
    });
  });
}

/**
 * snapshot(), with the copy made in a worker thread: VACUUM INTO of a large database on a slow
 * disk takes seconds, and the server keeps answering meanwhile. `track(worker, parts)` is told
 * the worker (or what stops the compressing) and the temporary files while it runs. An in-memory database is copied in place.
 * A `dest` ending in .gz is written compressed.
 */
export async function snapshotAsync({ db, dbFile, dest, track }) {
  if (!dbFile || dbFile === ':memory:') return snapshot({ db, dbFile, dest });
  const recovery = BEFORE_IMPORT.test(path.basename(dest)) || BEFORE_RESTORE.test(path.basename(dest));
  const scheduled = SCHEDULED.test(path.basename(dest));
  const whole = unpackedName(dest);
  let part = recovery || scheduled ? `${whole}.${randomUUID()}.partial` : `${whole}.partial`;
  try {
    await fs.promises.rm(part, { force: true }); // none left over
    await new Promise((resolve, reject) => {
      makeRoom();
      const w = new Worker(VACUUM_WORKER, { eval: true, resourceLimits: { maxYoungGenerationSizeMb: 2, maxOldGenerationSizeMb: 32 }, workerData: { file: dbFile, sql: `VACUUM INTO '${part.replace(/'/g, "''")}'` } });
      track?.(w, [part]);
      w.once('error', reject);
      w.once('exit', (code) => (code ? reject(new Error(`The backup was stopped (worker exit ${code})`)) : resolve()));
    });
    if (recovery) {
      const copy = new DatabaseSync(part, { readOnly:true });
      try {
        if (copy.prepare('PRAGMA quick_check(1)').get()?.quick_check !== 'ok') throw new Error('Recovery copy failed verification');
      } finally { copy.close(); }
      if (fs.existsSync(dest)) throw new Error('A recovery copy already exists. Preview again.');
    }
    if (isPacked(dest)) {
      const plain = part;
      part = `${dest}.${randomUUID()}.partial`;
      try { await packBackup(plain, part, (job) => track?.(job, [plain, part])); }
      finally { await fs.promises.rm(plain, { force: true }).catch(() => {}); }
    }
    if (scheduled) {
      publishBackup(part, dest);
    } else if (recovery && fs.promises.link) {
      // Atomic no-replace publication even if two server instances share a folder.
      await fs.promises.link(part, dest);
      await fs.promises.rm(part, { force:true });
    } else {
      // The embedded single-writer engine has no link operation.
      await fs.promises.rename(part, dest);
    }
  } catch (err) {
    await fs.promises.rm(part, { force: true }).catch(() => {}); // never written
    throw err;
  } finally {
    track?.(null, null);
  }
  return (await fs.promises.stat(dest)).size;
}

// Names can be reused after rotation. Include file identity and change
// time where available, without reading entire multi-gigabyte databases.
// Reading must tolerate metadata-only changes (e.g. desktop indexing just
// after a save). Keep the stricter token for deletion. Restore additionally
// checks the contents of the previewed database before replacing records.
export function backupVersion(name, st, read = false) {
  return createHash('sha256').update(JSON.stringify([
    name, st.dev, st.ino, st.size, st.mtimeMs, read && st.ino ? null : st.ctimeMs, st.birthtimeMs,
  ])).digest('hex');
}

/** The backups in `dir`, newest first: { name, kind: 'scheduled' | 'before-upgrade' | 'before-import' | 'before-restore' | 'icloud', at, bytes }. */
export function listBackups(dir) {
  if (!dir) return [];
  let names;
  try { names = fs.readdirSync(dir); } catch { return []; }
  const out = [];
  for (const name of names) {
    const kind = SCHEDULED.test(name) ? 'scheduled' : BEFORE_UPGRADE.test(name) ? 'before-upgrade' : BEFORE_RESTORE.test(name) ? 'before-restore' : BEFORE_IMPORT.test(name) ? 'before-import' : ICLOUD.test(name) ? 'icloud' : null;
    if (!kind) continue;
    try { const st = fs.statSync(path.join(dir, name)); out.push({ name, kind, at: Math.round(st.mtimeMs), bytes: st.size, version: backupVersion(name, st), read_version: backupVersion(name,st,true) }); } catch { /* removed meanwhile */ }
  }
  // At equal mtimes a numbered suffix is newer than the unsuffixed .db.
  // Locale collation puts underscores before dots in some environments.
  return out.sort((a, b) => b.at - a.at || (b.name > a.name ? 1 : b.name < a.name ? -1 : 0));
}

export const isBackupName = (name) => SCHEDULED.test(name) || BEFORE_UPGRADE.test(name) || BEFORE_RESTORE.test(name) || BEFORE_IMPORT.test(name) || ICLOUD.test(name);

/** Remove the oldest backups of `kind` beyond `keep`. Returns the names removed. */
function prune(dir, kind, keep, justSaved = null) {
  const removed = [];
  const copies = listBackups(dir).filter(x => x.kind === kind);
  // Never report a successful save and immediately prune that very file
  // because an earlier backup has a future mtime.
  const now = Date.now();
  copies.sort((a, b) => Number(b.name === justSaved) - Number(a.name === justSaved)
    || Number(ahead(a.at, now)) - Number(ahead(b.at, now)));
  for (const b of copies.slice(Math.max(1, keep))) {
    try { fs.unlinkSync(path.join(dir, b.name)); removed.push(b.name); } catch { /* already gone */ }
  }
  return removed;
}

/**
 * Remove the temporary files of copies that never finished (the server was stopped or lost power
 * mid-backup): each can be as large as the database, and nothing else ever removes it. Only files
 * with this module's own temporary names, untouched for an hour. Returns the names removed.
 */
export function sweepPartials(dir, now = Date.now()) {
  const removed = [];
  if (!dir) return removed;
  let names;
  try { names = fs.readdirSync(dir); } catch { return removed; }
  for (const name of names) {
    if (!PARTIAL.test(name)) {
      // An interrupted older iCloud restore can leave a private working
      // copy. Ignore all names except our own UUID-suffixed copies.
      const restore = /^(.*\.db)\.[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.partial$/.exec(name);
      if (!restore || !ICLOUD.test(restore[1])) continue;
    }
    const file = path.join(dir, name);
    try {
      const st = fs.statSync(file);
      if (!st.isFile() || now - st.mtimeMs < STALE_PARTIAL) continue;
      fs.unlinkSync(file); removed.push(name);
    } catch { /* already gone */ }
  }
  return removed;
}

/** Whether a library with games in it still lacks one of the changes made `once`. */
function pending(db, once) {
  if (!db.prepare('SELECT 1 FROM games LIMIT 1').get()) return false;
  const done = db.prepare('SELECT 1 FROM settings WHERE key = ?');
  return once.some((key) => !done.get(key));
}

/**
 * Before migrations run: copy a database whose schema is older than `version`, or one that has not had
 * the changes made `once` (the settings that say so, set as each is done), as an update is about to
 * change it: going back to the previous image stays possible. When the copy can't be made (a full
 * disk, a folder that can't be written) this throws and the library is left as it was, unless
 * VESTIGO_UPGRADE_WITHOUT_BACKUP=1. `required: false` only logs it: on the iPhone and Apple TV nobody
 * could set that, and iCloud keeps the library there.
 */
export function backupBeforeUpgrade(dbFile, version, log, dir = backupDir(dbFile), { required = true, once = [] } = {}) {
  if (!dir) return null;
  let current = 0; let changes = false;
  try {
    if (!fs.statSync(dbFile).size) return null;
    const ro = new DatabaseSync(dbFile, { readOnly: true });
    try { ro.exec(WAIT); current = Number(ro.prepare('PRAGMA user_version').get().user_version); if (current === version && once.length) changes = pending(ro, once); } finally { ro.close(); }
  } catch { return null; } // no database yet, or not readable: nothing to keep
  if (!current || (current >= version && !changes)) return null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const name = recoveryName(dir, `${STEM}-before-v${version}-${stamp(Date.now())}`);
    const bytes = snapshot({ dbFile, dest: path.join(dir, name) });
    prune(dir, 'before-upgrade', KEEP_BEFORE_UPGRADE, name);
    sweepPartials(dir);
    log?.info(`${changes ? 'This version dates some old hours again' : `Database schema ${current} → ${version}`}: saved a copy first (backups/${name}, ${(bytes / 1048576).toFixed(1)} MB)`);
    return name;
  } catch (err) {
    if (!required || /^(1|true|yes)$/i.test(env('UPGRADE_WITHOUT_BACKUP', ''))) {
      log?.warn(`Could not copy the database before upgrading it: ${err.message}`);
      return null;
    }
    throw new Error(`${BRAND.name} did not start: this version changes the library, and the copy it saves first could not be made in ${dir} (${why(err, dir, dbFile)}). Your library is unchanged. ${isFull(err) ? 'Free some space there' : 'Make sure that folder can be written to'} and start again, or go back to the version you had. To upgrade without a copy, set ${BRAND.envPrefixes[0]}UPGRADE_WITHOUT_BACKUP=1.`, { cause: err });
  }
}

// When rotation has pruned the original, do not reuse an earlier suffix.
// Identical file timestamps are ordered by name.
export function recoveryName(dir, stem, packed = false) {
  let highest = -1;
  for (const file of fs.readdirSync(dir)) {
    if (!file.startsWith(stem)) continue;
    const suffix = unpackedName(file.slice(stem.length));
    if (suffix === '.db') highest = Math.max(highest, 0);
    else if (/^_\d{6}\.db$/.test(suffix)) highest = Math.max(highest, Number(suffix.slice(1,7)));
  }
  if (highest >= 999999) throw new Error('No free recovery filename');
  return stem + (highest < 0 ? '' : '_' + String(highest + 1).padStart(6, '0')) + (packed ? '.db.gz' : '.db');
}

export class Backups {
  /** compress: keep the copies as .db.gz (the server; the iPhone's engine has no gzip). */
  constructor({ db, dbFile, settings, log, compress = false }) {
    this.compress = compress;
    this.db = db;
    this.dbFile = dbFile;
    this.settings = settings;
    this.log = log;
    this.dir = backupDir(dbFile);
    this.lastError = null; // { at, message }
    this.full = null; // the last one failed for a full disk: { kept, bytes } of the backups then
    this.running = false;
    /** @type {null | (() => void)} */
    this.onSaved = null; // told of each backup saved (household.js)
  }

  latest(files, now) {
    const last = files.find(b => b.kind === 'scheduled' && !ahead(b.at, now));
    // If the backup disk's own clock is wrong, remember our own write time
    // so the timer does not create a new file on every tick.
    const saved = this.clockOverride;
    if (saved && !ahead(saved.at, now) && (!last || saved.at > last.at)
      && files.some(b => b.name === saved.name && b.at === saved.diskTime)) return saved;
    return last;
  }

  /** The time the next scheduled backup is due, or null (off, or in memory). */
  nextAt(now = Date.now()) {
    const s = this.settings.all();
    if (!this.dir || s.backup_mode === 'off') return null;
    const last = this.latest(listBackups(this.dir), now);
    const sched = { schedule_mode: s.backup_mode === 'weekly' ? 'weekly' : 'daily', schedule_time: s.backup_time, schedule_weekday: s.week_starts_on ?? 1 };
    let next = nextRun(sched, last ? last.at : null, now);
    if (this.lastError && !ahead(this.lastError.at, now) && next < this.lastError.at + RETRY_AFTER && !this.roomMade()) next = this.lastError.at + RETRY_AFTER;
    return next;
  }

  /** Make a backup now and prune old ones. Returns { name, bytes, removed }. The copy (a plain .db) blocks the server meanwhile: see runAsync. */
  run({ reason = 'manual' } = {}) {
    const job = this.begin();
    try {
      this.prepare(job);
      return this.saved(job, snapshot({ db: this.db, dbFile: this.dbFile, dest: job.dest }), reason);
    } catch (err) {
      throw this.failed(err, reason);
    } finally {
      this.running = false;
    }
  }

  /** run(), with the copy made in a worker thread (the scheduled and the API's backups). */
  async runAsync({ reason = 'manual' } = {}) {
    const job = this.begin();
    try {
      this.prepare(job, this.compress);
      const track = (worker, parts) => { this.worker = worker; this.partials = parts; };
      return this.saved(job, await snapshotAsync({ db: this.db, dbFile: this.dbFile, dest: job.dest, track }), reason);
    } catch (err) {
      throw this.failed(err, reason);
    } finally {
      this.running = false;
    }
  }

  /**
   * A copy of the library before an import changes it: the way back from an import that went wrong.
   * Made whatever the backup schedule is, kept apart from the scheduled backups (the newest 3), so it
   * never pushes one of those out. Returns { name, bytes }, or null for a library in memory.
   */
  beforeImport() {
    if (!this.dir) return Promise.resolve(null);
    // imports sent together share the copy being made for the first: it is from before all of them
    if (this.importCopy) return this.importCopy;
    const p = this.copyBeforeImport().finally(() => { this.importCopy = null; });
    this.importCopy = p;
    return p;
  }

  // Keep a separate way back. Never prune or overwrite the selected restore point.
  async beforeRestore() {
    if (!this.dir || this.running) throw new Error('No backup location available or another backup is running');
    this.running = true;
    try {
      fs.mkdirSync(this.dir, { recursive:true });
      const name = recoveryName(this.dir, `${STEM}-before-restore-` + stamp(Date.now()), this.compress);
      const dest = path.join(this.dir, name);
      if (fs.existsSync(dest)) throw new Error('A recovery copy already exists for this second. Try again.');
      const track = (worker, parts) => { this.worker = worker; this.partials = parts; };
      await snapshotAsync({ db:this.db, dbFile:this.dbFile, dest, track });
      return name;
    } finally { this.running = false; }
  }

  async copyBeforeImport() {
    if (this.running) throw new Error('A backup is being made right now: try the import again in a minute');
    this.running = true;
    const t0 = Date.now();
    const stem = `${STEM}-before-import-${stamp(t0)}`;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const name = recoveryName(this.dir, stem, this.compress);
      const track = (worker, parts) => { this.worker = worker; this.partials = parts; };
      const bytes = await snapshotAsync({ db: this.db, dbFile: this.dbFile, dest: path.join(this.dir, name), track });
      prune(this.dir, 'before-import', KEEP_BEFORE_IMPORT, name);
      this.log?.info(`Saved a copy before an import: ${name} (${(bytes / 1048576).toFixed(1)} MB, ${Date.now() - t0}ms)`);
      return { name, bytes };
    } finally {
      this.running = false;
    }
  }

  begin() {
    if (!this.dir) throw new Error('Backups need a database file (this instance runs in memory)');
    if (this.running) throw new Error('A backup is already running');
    // before the copy: what an interrupted backup left behind is room this one may need
    const unfinished = sweepPartials(this.dir);
    if (unfinished.length) this.log?.info(`Removed ${unfinished.length} unfinished backup ${unfinished.length === 1 ? 'file' : 'files'} left by an interrupted backup`);
    this.running = true;
    return { t0: Date.now(), name: '', dest: '' };
  }

  /**
   * The folder made, and the backups already beyond Keep removed before the copy: with Keep lowered
   * on a full disk they are the room it needs (only these: the others are kept until a new one exists).
   */
  prepare(job, packed = false) {
    fs.mkdirSync(this.dir, { recursive: true });
    // Keep a second copy from the same second distinct, even on a clock rollback.
    job.name = recoveryName(this.dir, `${STEM}-${stamp(job.t0 ?? Date.now())}`, packed);
    job.dest = path.join(this.dir, job.name);
    job.removed = prune(this.dir, 'scheduled', this.keep());
  }

  saved({ t0, name, removed: before = [] }, bytes, reason) {
    const removed = [...before, ...prune(this.dir, 'scheduled', this.keep(), name)];
    const now = Date.now();
    const file = listBackups(this.dir).find(b => b.name === name);
    // (a disk whose clock is behind made every backup look old at once: a new one every minute, pushing out the real ones)
    this.clockOverride = file && Math.abs(file.at - now) > 60_000 ? { ...file, at:now, diskTime:file.at } : null;
    this.lastError = null;
    this.full = null;
    this.onSaved?.();
    this.log?.info(`Backup saved: ${name} (${(bytes / 1048576).toFixed(1)} MB, ${Date.now() - t0}ms)${removed.length ? `, removed ${removed.length} older` : ''}`, { reason });
    return { name, bytes, removed };
  }

  failed(err, reason) {
    this.full = null;
    if (isFull(err)) {
      // "database or disk is full" names neither the disk nor what to do about it
      const files = listBackups(this.dir);
      const kept = files.filter((b) => b.kind === 'scheduled');
      err = Object.assign(new Error(`${why(err, this.dir, this.dbFile)}: lower Keep (${kept.length} kept, ${mb(kept.reduce((a, b) => a + b.bytes, 0))}), delete older backups or free space on that disk`), { cause: err });
      // tried again as soon as there is room to gain (see roomMade)
      this.full = { kept: kept.length, bytes: files.reduce((a, b) => a + b.bytes, 0) };
    }
    this.lastError = { at: Date.now(), message: err.message };
    this.log?.error(`Backup failed: ${err.message} (in ${this.dir}; tried again in ${RETRY_AFTER / HOUR} hours)`, { reason });
    return err;
  }

  /** After a full disk: Keep lowered below the backups kept then, or backups removed since. */
  roomMade() {
    if (!this.full) return false;
    return this.keep() < this.full.kept || listBackups(this.dir).reduce((a, b) => a + b.bytes, 0) < this.full.bytes;
  }

  keep() { return Math.min(90, Math.max(1, Math.floor(Number(this.settings.get('backup_keep')) || 7))); }

  status(now = Date.now()) {
    const s = this.settings.all();
    const files = listBackups(this.dir);
    const scheduled = files.filter((b) => b.kind === 'scheduled');
    return {
      enabled: !!this.dir && s.backup_mode !== 'off', mode: s.backup_mode, time: s.backup_time, keep: this.keep(), dir: this.dir,
      count: scheduled.length, total_bytes: files.reduce((a, b) => a + b.bytes, 0),
      last: this.latest(scheduled, now) || null, next_at: this.nextAt(now), last_error: this.lastError,
      files,
    };
  }

  start() {
    if (!this.dir) return;
    const tick = () => {
      if (this.running) return;
      const next = this.nextAt();
      if (next != null && next <= Date.now()) this.runAsync({ reason: 'schedule' }).catch(() => { /* logged, retried later */ });
    };
    // the first check waits a few minutes: an update's first backup runs once startup work is done
    this.first = setTimeout(tick, 3 * 60_000);
    this.first.unref?.();
    this.timer = setInterval(tick, 60_000);
    this.timer.unref?.();
  }

  stop() {
    clearTimeout(this.first);
    clearInterval(this.timer);
    // a copy still being written is abandoned: never left behind as a .partial file
    if (this.worker) { this.worker.terminate().catch(() => {}); for (const part of this.partials || []) { try { fs.unlinkSync(part); } catch { /* not created yet */ } } }
  }
}
