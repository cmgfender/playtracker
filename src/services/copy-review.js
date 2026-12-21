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
