// =====================================================================
// What each expansion took. A platform gives one total for a game and all its add-ons. Where it
// groups a game's achievements by add-on (PlayStation's trophy groups: 'default' is the game,
// '001' and on are its add-ons), the unlock times say which sittings were spent in which:
//
//   - an add-on's play runs from the sitting of its first unlock to the sitting of its last;
//   - inside that stretch, a sitting with unlocks belongs to the group most of them are of;
//   - a sitting without any belongs with the nearest sitting that has one.
//
// So the hours are an estimate, and are always said as one: play before an add-on's first unlock
// or after its last is not seen, and neither is a sitting that earned nothing far from any that
// did. Nothing is stored and no total changes.
// =====================================================================
import { ownersOf } from './achievements.js';
import { sessionInterval } from './stats.js';

const BASE = 'default';
/** The trophy set an achievement id names ("NPWR12345_00:17" -> "NPWR12345_00"; '' when it names none). */
const setOf = (achId) => { const s = String(achId ?? ''); const i = s.lastIndexOf(':'); return i > 0 ? s.slice(0, i) : ''; };
/** A group's key within a copy: its set and its id (two sets of one game each have a '001'). */
export const groupKey = (achId, groupId) => `${setOf(achId)}:${groupId}`;

/**
 * A game's add-ons, oldest first: [{ entry_id, platform, key, group_id, name (null: not read yet),
 * number (1, 2, ... in the platform's order, per copy), achievements: { unlocked, total },
 * first_unlock_at, last_unlock_at, completed_at (every one unlocked: the last unlock) | null,
 * minutes (null: no sitting holds its unlocks), sessions, basis: 'tracked' | 'history' | 'mixed' | null }].
 * Only add-ons with something unlocked, of copies that count.
 */
export function gameExpansions(db, gameId) {
  const entries = db.prepare(`SELECT e.id, e.platform, e.meta FROM entries e WHERE e.game_id = ? AND e.excluded = 0
    AND EXISTS (SELECT 1 FROM achievements a WHERE a.entry_id = e.id AND a.group_id IS NOT NULL AND a.group_id != ?)`).all(gameId, BASE);
  const out = [];
  for (const e of entries) {
    const rows = db.prepare('SELECT id, entry_id, ach_id, group_id, unlocked, unlocked_at, sort FROM achievements WHERE entry_id = ? ORDER BY sort, id').all(e.id);
    let names = {};
    try { names = JSON.parse(e.meta || '{}').trophy_groups || {}; } catch { /* no names */ }
    // the groups, in the platform's order
    const groups = new Map();
    for (const r of rows) {
      const gid = r.group_id || BASE;
      const key = gid === BASE ? BASE : groupKey(r.ach_id, gid);
      r.key = key;
      if (!groups.has(key)) groups.set(key, { key, group_id: gid, total: 0, unlocked: 0, first: null, last: null, timed: 0 });
      const g = groups.get(key);
      g.total++;
      if (!r.unlocked) continue;
      g.unlocked++;
      if (r.unlocked_at == null) continue;
      g.timed++;
      g.first = g.first == null ? r.unlocked_at : Math.min(g.first, r.unlocked_at);
      g.last = g.last == null ? r.unlocked_at : Math.max(g.last, r.unlocked_at);
    }
    const addons = [...groups.values()].filter((g) => g.key !== BASE);
    if (!addons.some((g) => g.unlocked)) continue;
    // which sitting each unlock belongs to, and so how many of each group a sitting holds
    const owners = ownersOf(db, rows);
    const held = new Map(); // session id -> Map(group key -> unlocks)
    for (const r of rows) {
      const o = owners.get(r.id);
      if (!o) continue;
      if (!held.has(o.session.id)) held.set(o.session.id, new Map());
      const m = held.get(o.session.id);
      m.set(r.key, (m.get(r.key) || 0) + 1);
    }
    const sessions = held.size ? db.prepare(`SELECT id, kind, minutes, started_at, ended_at, window_start, window_end, created_at FROM sessions
      WHERE entry_id = ? AND kind IN ('play', 'estimate')`).all(e.id).map((s) => { const [a, b] = sessionInterval(s); return { id: s.id, kind: s.kind, minutes: s.minutes, a, b }; })
      .sort((x, y) => x.a - y.a || x.id - y.id) : [];
    // a sitting with unlocks: the group most of them are of (a tie: the add-on, its unlocks are the rarer sign)
    for (const s of sessions) {
      const m = held.get(s.id);
      if (!m) continue;
      s.label = [...m].sort((x, y) => y[1] - x[1] || (x[0] === BASE) - (y[0] === BASE))[0][0];
    }
    const labelled = sessions.filter((s) => s.label);
    let number = 0;
    for (const g of addons) {
      number++;
      if (!g.unlocked) continue;
      const own = labelled.filter((s) => held.get(s.id).has(g.key));
      let minutes = null; let count = 0; const kinds = new Set();
      if (own.length) {
        const from = own[0].a; const to = own.at(-1).b;
        minutes = 0;
        for (const s of sessions) {
          if (s.b < from || s.a > to) continue;
          let label = s.label;
          if (!label) {
            // the nearest sitting with unlocks, in time (the earlier one when both are as near)
            let best = null; let gap = Infinity;
            for (const l of labelled) { const d = l.b < s.a ? s.a - l.b : l.a > s.b ? l.a - s.b : 0; if (d < gap) { gap = d; best = l; } }
            label = best?.label;
          }
          if (label !== g.key) continue;
          minutes += s.minutes; count++; kinds.add(s.kind);
        }
      }
      out.push({
        entry_id: e.id, platform: e.platform, key: g.key, group_id: g.group_id, name: typeof names[g.key] === 'string' && names[g.key].trim() ? names[g.key].trim() : null, number,
        achievements: { unlocked: g.unlocked, total: g.total },
        first_unlock_at: g.first, last_unlock_at: g.last,
        completed_at: g.unlocked === g.total && g.timed === g.total ? g.last : null,
        minutes, sessions: count, basis: !count ? null : kinds.size > 1 ? 'mixed' : kinds.has('play') ? 'tracked' : 'history',
      });
    }
  }
  return out.sort((a, b) => (a.first_unlock_at ?? Infinity) - (b.first_unlock_at ?? Infinity) || a.entry_id - b.entry_id || a.number - b.number);
}
