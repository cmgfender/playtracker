// "Start something new": which kinds of game do you actually start more often than
// their share of your unplayed library? This is separate from your rating forecast.
import { dayKey, memo } from './stats.js';

const DAY = 86_400_000;
const ENOUGH = 12;
const LIMIT = 48;
const part = (at) => {
  const h = new Date(at).getHours();
  return h < 5 ? 'at night' : h < 12 ? 'in the morning' : h < 17 ? 'in the afternoon' : h < 22 ? 'in the evening' : 'at night';
};

// Only first sessions that were actually timed. An import, estimate, uncertain
// first session or earlier play on another copy is not a new start on this date.
function observations(db, rows, cutoff) {
  const byId = new Map();
  const works = new Map();
  for (const g of rows) {
    if (!g.work) continue;
    if (g.hidden || g.all_excluded || g.status === 'wishlist') {
      works.set(g.work, null);
      continue;
    }
    const item = { seen: Infinity, at: null, tags: new Set(), played: !!(g.minutes || g.is_played || g.lp || g.ach_unlocked), known: g.rating != null };
    byId.set(g.id, item);
    // With multiple editions it isn't safe to date a first start from any one of them.
    works.set(g.work, works.has(g.work) ? null : item);
  }
  for (const e of db.prepare(`SELECT e.game_id, e.first_seen_at, e.playtime_min, e.baseline_min, e.first_played_at,
      json_extract(e.hist, '$.first_played_at') earlier, s.started_at, s.ended_at, s.confidence, s.source, s.minutes, s.created_at,
      g.started_on, e.ext_id,
      EXISTS(SELECT 1 FROM sessions h WHERE h.entry_id = e.id AND h.kind IN ('estimate','baseline') AND h.minutes > 0) uncertain,
      EXISTS(SELECT 1 FROM achievements a WHERE a.entry_id = e.id AND a.unlocked = 1
        AND (a.unlocked_at IS NULL OR s.started_at IS NULL OR a.unlocked_at < s.started_at)) earned
    FROM entries e JOIN games g ON g.id = e.game_id
    LEFT JOIN sessions s ON s.id = (SELECT id FROM sessions WHERE entry_id = e.id AND kind = 'play' ORDER BY sort_time, id LIMIT 1)
    WHERE e.excluded = 0 AND g.hidden = 0`).iterate()) {
    const item = byId.get(e.game_id);
    if (!item) continue;
    item.seen = Math.min(item.seen, e.first_seen_at);
    if (e.uncertain || e.earned) item.uncertain = true;
    if (!e.playtime_min && !e.first_played_at && !e.earlier && !e.started_at && !e.baseline_min) continue;
    const at = e.started_at;
    if (item.at || !at || at >= cutoff || e.baseline_min || e.confidence !== 'exact' || !['sync', 'manual'].includes(e.source)
        || e.minutes < 5 || e.playtime_min < e.minutes || e.ended_at == null || e.ended_at <= at || e.ended_at >= cutoff || e.created_at >= cutoff
        || e.created_at - e.ended_at > DAY || e.created_at < at || e.ext_id?.startsWith('playthrough:')
        || (e.first_played_at && e.first_played_at < at) || (e.earlier && e.earlier < at)
        || (e.started_on && e.started_on < dayKey(at))) item.uncertain = true;
    item.at = at;
  }
  for (const t of db.prepare("SELECT game_id, name FROM game_tags WHERE kind IN ('genre','theme') AND name <> 'Indie'").iterate()) byId.get(t.game_id)?.tags.add(t.name);
  return [...works.values()].filter((w) => w && w.tags.size && !w.uncertain && w.seen > 0 && w.seen < cutoff
    && (w.at ? w.seen < w.at : !w.played && !w.known));
}

// Count the actual supply at each choice. A library of mostly RPGs isn't itself
// evidence of an RPG habit. Skip shared dates and keep at most 48 first starts.
export function startPattern(items, now) {
  const starts = items.filter((w) => w.at && w.at < now && w.seen < w.at).sort((a, b) => a.at - b.at);
  if (starts.length < ENOUGH) return null;
  const days = starts.map((w) => dayKey(w.at));
  const unique = starts.filter((_, i) => days[i] !== days[i - 1] && days[i] !== days[i + 1]);
  const when = part(now);
  const timed = unique.filter((w) => part(w.at) === when);
  const sameTime = timed.length >= ENOUGH;
  const sample = (sameTime ? timed : unique).slice(-LIMIT);
  const n = sample.length;
  if (n < ENOUGH || now - sample[n - 1].at > 180 * DAY || sample[n - 1].at - sample[0].at < 30 * DAY) return null;
  const halves = [sample.slice(0, n >> 1), sample.slice(n >> 1)];
  // Sparse timing evidence can support a general pattern only when it also
  // occurred at the current time in both periods.
  const recent = sample.slice(-3);
  const rates = halves.map((half) => {
    const tags = new Map();
    for (const w of half) for (const t of w.tags) tags.set(t, (tags.get(t) || 0) + 1);
    return new Map([...tags].filter(([, hits]) => hits >= 3).map(([tag, hits]) => [tag, { hits, expected: 0 }]));
  });
  const shared = [...rates[0].keys()].filter((t) => rates[1].has(t));
  if (!shared.length) return null;
  // Add newly available games and take out previous starts in date order.
  const available = [...items].sort((a, b) => a.seen - b.seen);
  const supply = new Map(shared.map((t) => [t, 0]));
  let size = 0; let added = 0; let used = 0;
  const count = (w, by) => {
    size += by;
    for (const t of w.tags) if (supply.has(t)) supply.set(t, supply.get(t) + by);
  };
  for (const [i, half] of halves.entries()) {
    for (const w of half) {
      while (available[added]?.seen < w.at) count(available[added++], 1);
      while (starts[used]?.at < w.at) count(starts[used++], -1);
      if (size < 8) return null;
      for (const tag of shared) rates[i].get(tag).expected += supply.get(tag) / size;
    }
  }
  // Shrink small samples toward the library share. Require a surplus in BOTH periods.
  const result = new Map();
  for (const tag of shared) {
    const strength = Math.min(...rates.map((counts, i) => {
      const { hits, expected } = counts.get(tag);
      return (hits - expected) / (halves[i].length + 6);
    }));
    if (strength < 0.12 || !recent.some((w) => w.tags.has(tag))) continue;
    if (!sameTime && !halves.every((half) => half.some((w) => part(w.at) === when && w.tags.has(tag)))) continue;
    const hits = rates[0].get(tag).hits + rates[1].get(tag).hits;
    result.set(tag, { strength, hits, total: n, when: sameTime ? when : '' });
  }
  return result.size ? result : null;
}

export function startHabits(db, rows, now) {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const build = () => {
    if (rows.filter((r) => r.minutes >= 5 && !r.hidden && !r.all_excluded).length < ENOUGH) return null;
    const pattern = startPattern(observations(db, rows, midnight), now);
    if (!pattern) return null;
    const seen = new Set(); const duplicates = new Set();
    for (const r of rows) {
      if (seen.has(r.work)) duplicates.add(r.work);
      seen.add(r.work);
    }
    return { pattern, duplicates };
  };
  // A rolled-back preview must never supply the next live answer.
  return db.isTransaction ? build() : memo(db, `start-habits:${midnight}:${part(now)}`, build);
}

// No change to stars, fit scores, or eligibility. Only choose between adjacent
// near-ties, at most once per candidate. Preserve both explicit intent and risk.
export function preferStarts(db, picks, { pattern, duplicates }, feedback) {
  const safe = ({ g, match, x }) => match && g.work && !duplicates.has(g.work) && g.status === 'unset' && !g.favorite && !feedback.has(g.id)
    && !g.minutes && !g.lp && !g.is_played && !g.ach_unlocked && g.rating == null
    && x.s.fresh > 0 && !x.edition && !x.why.taste && !x.why.sequel && !x.why.next
    && !Object.values(x.why).some((r) => r.negative);
  const by = new Map();
  const ids = picks.filter(safe).map((c) => c.g.id);
  if (ids.length < 2) return;
  for (const t of db.prepare(`SELECT game_id, name FROM game_tags WHERE kind IN ('genre', 'theme')
    AND game_id IN (SELECT value FROM json_each(?)) ORDER BY name`).iterate(JSON.stringify(ids))) {
    const signal = pattern.get(t.name);
    if (signal && (!by.has(t.game_id) || signal.strength > by.get(t.game_id).strength)) by.set(t.game_id, { ...signal, tag: t.name });
  }
  for (let i = 1; i < picks.length; i++) {
    const a = picks[i - 1]; const b = picks[i];
    const signal = by.get(b.g.id);
    if (!signal || by.has(a.g.id) || !safe(a) || a.g.work === b.g.work || Math.abs(a.score - b.score) > 0.015
        || (b.x.s.fit ?? 0) < (a.x.s.fit ?? 0)
        || (a.forecast && (!b.forecast || b.forecast.value < a.forecast.value))
        || (b.forecast && b.forecast.value < 8)) continue;
    picks[i - 1] = b;
    picks[i] = a;
    const { hits, total, tag, when } = signal;
    b.x.why.choice = { text: `${tag} appeared in ${hits} of ${total} recent first sessions${when ? ' ' + when : ''}`, value: hits, first: 3 };
    i++;
  }
}
