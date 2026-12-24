// Only changed manual/file sessions need extra identity. Use the same
// start + duration as the importer. The index stays with the entry so
// Undo, backup restore and a database snapshot also restore its decisions.
import { createHash } from 'node:crypto';

const stamp = (start, minutes) => createHash('sha256').update(start + ':' + minutes).digest('hex');
const valid = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);

export function rememberSessionEdit(db, previous, current) {
  if (previous.source !== 'import' && (previous.account_id != null || !['manual','api'].includes(previous.source))) return;
  const start = previous.started_at || previous.window_start || previous.window_end;
  if (!start) return;
  const before = stamp(start,previous.minutes);
  const after = current && stamp(current.started_at || current.window_start || current.window_end,current.minutes);
  if (before === after && previous.kind === current.kind) return;
  const row = db.prepare('SELECT hist FROM entries WHERE id=?').get(previous.entry_id);
  const h = JSON.parse(row.hist || '{}');
  const index = h.session_revisions ||= {};
  const origin = index[before] || before;
  index[before] = origin;
  if (after) index[after] = origin;
  db.prepare('UPDATE entries SET hist=? WHERE id=?').run(JSON.stringify(h),previous.entry_id);
}

// Send only the opaque identity of an edited, still visible session. Never
// include deleted sessions, their times, or notes from previous versions.
export function sessionOrigin(index, s) {
  if (!index) return {};
  const key = stamp(s.started_at || s.window_start || s.window_end,s.minutes);
  const origin = index[key];
  return valid(origin) && origin !== key ? { session_origin:origin } : {};
}

// apart: Vestigo's own export into a copy without play. Its sessions are all there at once, so two of
// one start and length are two sittings (also when one was edited since), never two versions of one.
export function sessionReplay(history, existing, incoming, { apart = false } = {}) {
  const index = history.session_revisions || {};
  if (!history.session_revisions && !incoming.some(s=>valid(s.session_origin))) return null;
  const live = new Map();
  for (const row of existing) {
    const key = stamp(row.started_at,row.minutes);
    live.set(index[key] || key,row.minutes);
  }
  const known = new Set(Object.values(index));
  const before = new Set(known);
  // Compute the adjustment after the entire row. The file may also
  // contain the current version, before or after an older one.
  const included = new Set();
  const superseded = new Map();
  let changed = false;
  return {
    exact(start,minutes) {
      const key = stamp(start,minutes);
      included.add(index[key] || key);
    },
    conflict(s,start,minutes) {
      const key = stamp(start,minutes);
      const sent = valid(s.session_origin) ? s.session_origin : key;
      const origin = index[key] || index[sent] || sent;
      if (apart ? before.has(origin) : known.has(origin) || live.has(origin)) {
        superseded.set(origin,(superseded.get(origin) || 0) + minutes);
        return true;
      }
      if (sent !== key) {
        index[key] = sent;
        known.add(sent);
        history.session_revisions = index;
        changed = true;
      }
      live.set(origin,minutes);
      included.add(origin);
      return false;
    },
    get adjustment() {
      let amount = 0;
      for (const [origin, minutes] of superseded) {
        amount += minutes - (included.has(origin) ? 0 : live.get(origin) || 0);
      }
      return amount;
    },
    get changed() { return changed; },
  };
}
