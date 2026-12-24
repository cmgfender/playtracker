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

// Reserve each local sitting at most once. A note can distinguish two plays
// with the same time and length, but changing a note never makes a new play.
// Match the most specific pairs first so file order cannot steal a match.
export function matchExportSessions(existing, incoming) {
  if (!existing.length) return;
  const used = new Set();
  const time = r => r.started_at + ':' + r.minutes;
  for (const key of [
    r => time(r) + ':' + r.kind + ':' + (r.note || ''),
    r => time(r) + ':' + (r.note || ''),
    r => time(r) + ':' + r.kind,
    time,
  ]) {
    const available = new Map();
    for (const local of existing) {
      if (used.has(local)) continue;
      const id = key(local);
      if (!available.has(id)) available.set(id, []);
      available.get(id).push(local);
    }
    if (!available.size) break;
    for (const row of incoming) {
      if (row.match) continue;
      const local = available.get(key(row))?.pop();
      if (local) {
        row.match = local;
        used.add(local);
      }
    }
  }
}

// A complete Vestigo export can contain several sittings of the same length
// at the same time. Only decisions made before this file can supersede them.
export function sessionReplay(history, existing, incoming, { apart = false } = {}) {
  const index = history.session_revisions || {};
  if (!history.session_revisions && !incoming.some(s=>valid(s.session_origin))) return null;
  const live = new Map();
  for (const row of existing) {
    const key = stamp(row.started_at,row.minutes);
    const origin = index[key] || key;
    live.set(origin, row.minutes + (apart ? live.get(origin) || 0 : 0));
  }
  const known = new Set(Object.values(index));
  // Each exact match accounts for one sitting. The balance is the local
  // duration to keep in place of superseded versions in this file.
  const superseded = new Map();
  let changed = false;
  return {
    exact(start, minutes) {
      const key = stamp(start, minutes);
      const origin = index[key] || key;
      if (live.has(origin)) live.set(origin, apart ? Math.max(0, live.get(origin) - minutes) : 0);
    },
    conflict(s, start, minutes) {
      const key = stamp(start, minutes);
      const sent = valid(s.session_origin) ? s.session_origin : key;
      const origin = index[key] || index[sent] || sent;
      const prior = apart ? sent !== key && live.get(origin) > 0 : live.has(origin);
      if (known.has(origin) || prior) {
        superseded.set(origin, (superseded.get(origin) || 0) + minutes);
        return true;
      }
      if (sent !== key) {
        index[key] = sent;
        if (!apart) known.add(sent);
        history.session_revisions = index;
        changed = true;
      }
      if (!apart) live.set(origin, 0);
      return false;
    },
    get adjustment() {
      let amount = 0;
      for (const [origin, minutes] of superseded) amount += minutes - (live.get(origin) || 0);
      return amount;
    },
    get changed() { return changed; },
  };
}
