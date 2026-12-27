// The library file is read through for damage when it is opened (PRAGMA quick_check): every time, or, for
// who chose Settings › Export & backups › Check for damage › Weekly, once a week. A large library takes
// a second or more to read on a phone.
//
// With Weekly a note beside the file (<library>.checked) says when it was last checked and how it was left:
// its size and the time of its last change, and the version of Vestigo that left it. The check is left out only for a file that is
// exactly as noted. So it is made after an update, after a crash or a power cut in the middle of a change,
// and for a file put there by anything else. With no note, or one that can't be read, it is made.
// The note stays on the machine: it is no part of the library, its backups or its copy in iCloud.

import fs from 'node:fs';

const WEEK = 7 * 86_400_000;
const noteOf = (file) => `${file}.checked`;
const checkedAt = new WeakMap(); // an open library -> when its file was last checked

/** The file and what is still beside it in its log, as they are now. */
const looks = (file) => [file, `${file}-wal`].map((f) => {
  const s = fs.statSync(f, { throwIfNoEntry: false });
  return s?.size ? `${s.size}:${s.mtimeMs}` : '';
}).join('|');

/** When this file was last checked, if it need not be checked again now; else null. */
export function lastCheck(file, version, now = Date.now()) {
  try {
    const note = JSON.parse(fs.readFileSync(noteOf(file), 'utf8'));
    const due = !(note.at <= now && now - note.at < WEEK);
    return !due && note.version === version() && note.left === looks(file) ? note.at : null;
  } catch { return null; }
}

/** The file of `db` was checked at `at`. */
export const checked = (db, at) => { checkedAt.set(db, at); };

/**
 * The library is being left: closed, or put away in the background, where iOS may end the app without a
 * word. Notes how it is left, or takes the note away when every opening is to be checked.
 */
export function noteLeft(db, file, version, weekly) {
  if (file === ':memory:') return;
  try {
    if (weekly && checkedAt.has(db)) fs.writeFileSync(noteOf(file), JSON.stringify({ at: checkedAt.get(db), version: version(), left: looks(file) }), { mode: 0o600 });
    else fs.rmSync(noteOf(file), { force: true });
  } catch { /* no note: the next opening checks */ }
}
