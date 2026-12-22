import { createHash } from 'node:crypto';
import { HttpError } from '../util.js';

// A game can survive account removal and SQLite can reuse the released
// entry ID. Bind edits to the copy and history shown, even when the new
// account reports exactly the same minutes. A sync timestamp alone is
// not a change. Only expose the digest, never the provider state.
export function copyVersion(e) {
  return createHash('sha256').update(JSON.stringify([
    e.id, e.game_id, e.account_id, e.platform, e.ext_id, e.first_seen_at,
    e.title, e.playtime_min, e.baseline_min, e.excluded, e.missing_since,
    e.first_played_at, e.last_played_at, e.hist, e.meta,
  ])).digest('hex');
}

export function checkSelectedCopy(e, expected) {
  if (expected !== undefined && (!e || expected !== copyVersion(e))) {
    throw new HttpError(409, 'This copy changed or was replaced. Nothing was saved. Review the current copies before trying again.');
  }
}

// Decisions follow a specific copy even after its hours or artwork change.
// The stricter copyVersion still gates stale screens before saving.
const identity = e => [e.id,e.game_id,e.account_id,e.platform,e.ext_id,e.first_seen_at];
export function absenceVersion(e) {
  return createHash('sha256').update(JSON.stringify([identity(e),e.missing_since])).digest('hex');
}

export function pairVersion(a,b) {
  const ordered = a.id < b.id ? [a,b] : [b,a];
  return createHash('sha256').update(JSON.stringify(ordered.map(identity))).digest('hex');
}

// Older answers used numeric entry IDs. Retire only this account's answers
// before another account can reuse one of its slots.
export function unlinkCopyDecisions(db, accountId) {
  const ids = new Set(db.prepare('SELECT id FROM entries WHERE account_id=?').all(accountId).map(e=>e.id));
  if (!ids.size) return;
  const drop = db.prepare('DELETE FROM dismissed_duplicates WHERE key=?');
  for (const {key} of db.prepare("SELECT key FROM dismissed_duplicates WHERE key LIKE 'double:%' OR key LIKE 'lib:%'").all()) {
    const pair = /^(?:lib:\d+:)?(?:double|typed):(\d+):(\d+)$/.exec(key);
    const one = /^lib:\d+:(?:balance|overlap|date|estimate):(\d+)$/.exec(key);
    if ((pair && (ids.has(Number(pair[1])) || ids.has(Number(pair[2])))) || (one && ids.has(Number(one[1])))) drop.run(key);
  }
}
