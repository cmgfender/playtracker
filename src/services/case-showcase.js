// The Trophy case for the Apple TV: what the Trophies page's cabinet says (public/pages/milestones.js),
// in the few trophies that fit across a room. The two pick by the same rules, so change them together.
import { GRADE_NAMES, milestones } from './milestones.js';
import { showsTrophy } from './show.js';

const FIRSTS = new Set(['games', 'beaten', 'platforms', 'achievements', 'rare', 'ultra_rare', 'completions', 'platinums', 'day_one']);
const metal = (x) => GRADE_NAMES.indexOf(x.grade);

/** The highest trophy of each kind, best metal first, then the newest. A career first is not a best. */
function best(reached, n) {
  const top = new Map();
  for (const x of reached) {
    if (x.value === 1 && FIRSTS.has(x.kind)) continue;
    const was = top.get(x.kind);
    if (!was || x.tier > was.tier) top.set(x.kind, x);
  }
  return [...top.values()].sort((a, b) => metal(b) - metal(a) || (b.day || '').localeCompare(a.day || '')).slice(0, n);
}

/** Next on the shelf: one of each kind, nearest first, a game and its series not both, and always a gold or platinum when there is one. */
function next(coming, n) {
  const kinds = new Set(); const hours = new Set();
  const out = coming.filter((x) => {
    if (!(x.current > 0) || kinds.has(x.kind)) return false;
    const same = /^(game|series)_hours$/.test(x.kind) && `${x.target}:${Math.round(x.current)}`;
    if (same && hours.has(same)) return false;
    kinds.add(x.kind); if (same) hours.add(same);
    return true;
  });
  const high = (x) => metal(x) >= GRADE_NAMES.indexOf('gold');
  const first = out.slice(0, n);
  const prize = first.some(high) ? null : out.find(high);
  return prize ? [...first.slice(0, n - 1), prize] : first;
}

/** `hide` holds the kinds of information turned off in Settings (show.js). Hidden games count and are never named. */
export function caseShowcase(db, { now = Date.now(), hide = new Set() } = {}) {
  const shown = showsTrophy(hide);
  const counted = milestones(db, { now, limit: Infinity, all: true }).reached.filter(shown);
  const named = milestones(db, { now, limit: Infinity, all: true, named: true });
  const reached = named.reached.filter(shown);
  return {
    total: counted.length,
    grades: Object.fromEntries(GRADE_NAMES.map((g) => [g, counted.filter((x) => x.grade === g).length])),
    reached: reached.filter((x) => x.notable).slice(0, 5),
    best: best(reached, 4),
    coming: next(named.coming.filter(shown), 3),
  };
}
