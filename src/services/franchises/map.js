// What makes a big series itself, for its page: its map (how its games really relate: Zelda's timeline
// that splits in three, Final Fantasy's numbered worlds, who lived through which Resident Evil) and what
// to play next in it, with the reason. The maps are curated (src/data/franchises/*.js); how much of
// each you have played comes from your library.

const PLAYED = new Set(['played', 'playing', 'finished', 'dropped']);
const VERSIONS = new Set(['remake', 'remaster', 'rerelease']);
export const MAP_KINDS = ['tree', 'lanes', 'rail', 'grid', 'numbers'];
export const ROLES = ['trunk', 'branch', 'apart'];

/** A file's map with its titles as entry indexes. In each row: `cells` [{ i, label }]; `number` and `i` for a numbered world. */
export function prepareMap(map, indexOf) {
  if (!map) return null;
  const cell = (c) => { const [t, label] = Array.isArray(c) ? c : [c]; return { i: indexOf(t), ...(label ? { label } : {}) }; };
  return {
    kind: map.kind, title: map.title, note: map.note || null,
    ...(map.cols ? { cols: map.cols.map(cell) } : {}),
    rows: map.rows.map((r) => (map.kind === 'numbers' ? { number: r[0], i: indexOf(r[1]), cells: r[2].map(cell) } : { name: r[0], note: r[1], cells: r[2].map(cell), ...(r[3] ? { role: r[3] } : {}) })),
  };
}

/** The map with your play on it: entries by their keys, and how many of each row you have played. */
export function mapOf(map, byEntry) {
  if (!map) return null;
  const at = (c) => { const it = byEntry.get(c.i); return { key: it.key, ...(c.label ? { label: c.label } : {}) }; };
  const count = (cells) => cells.filter((c) => PLAYED.has(byEntry.get(c.i).state)).length;
  return {
    kind: map.kind, title: map.title, note: map.note,
    ...(map.cols ? { cols: map.cols.map(at) } : {}),
    rows: map.rows.map((r) => {
      const all = r.number ? [{ i: r.i }, ...r.cells] : r.cells;
      return { ...(r.number ? { number: r.number, key: byEntry.get(r.i).key } : { name: r.name, note: r.note, ...(r.role ? { role: r.role } : {}) }), cells: r.cells.map(at), played: count(all), total: all.length };
    }),
  };
}

const RECENT_DAYS = 90;

/**
 * What to play next in it, up to three, each with its reason:
 *  - carry_on: one you played lately and have not finished
 *  - yours: one in your library (or in a collection you have) you have not played
 *  - line: the next in the line of the series you have put the most time in (Zelda in 3D), a main
 *    game before a spin-off
 *  - newest: the newest main game, out already, not played
 *  - recent: the same, with a newer one this year that may not be out yet
 *  - start / order: nothing played yet, the first; else the next in release order
 *  - after / before: with only one of those, what else you have not reached or skipped, the nearest first
 *  - finish: every main game played: the one with the most hours not marked finished
 * `annual` (a yearly sports series): only one you play now, one you have from the last two years, and
 * the newest. `endless` (its games have no end: Minecraft, a city builder): never one to finish.
 */
export function picksOf(items, { lines = [], next = null, now = Date.now(), annual = false, endless = false } = {}) {
  const thisYear = new Date(now).getFullYear();
  const byKey = new Map(items.map((it) => [it.key, it]));
  const done = (it) => PLAYED.has(it.state);
  // out: this year's games can be still to come, so only a curated one (a file lists only what is out)
  // or one you have counts as out
  const out = (it) => it.year != null && (it.year < thisYear || (it.year === thisYear && (it.curated || (it.state !== 'missing' && it.state !== 'wanted'))));
  const mains = items.filter((it) => it.kind === 'main' || (it.kind === 'remake' && it.partial));
  // (in a collection you played: it may well be played, so it is suggested only as one you have)
  // (a remake you have not played but whose remaster you have is played: the 2002 Resident Evil, in HD)
  const covered = (it) => items.some((v) => done(v) && v.of?.some((o) => o.key === it.key) && VERSIONS.has(v.kind));
  const open = (it) => !done(it) && out(it) && !covered(it);
  // an online world is no next game to finish: it is suggested only when it is the newest
  const buy = (it) => open(it) && !it.play;
  const picks = [];
  const add = (it, why, more = {}) => {
    if (!it || picks.length >= 3 || picks.some((p) => p.key === it.key)) return;
    picks.push({ key: it.key, title: it.title, year: it.year, why, ...more });
  };
  const since = new Date(now - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10);
  const lately = items.filter((it) => it.game && it.kind !== 'hub' && it.state === 'playing' && it.game.last_day >= since).sort((a, b) => (a.game.last_day < b.game.last_day ? 1 : -1))[0];
  if (lately) add(lately, 'carry_on', { minutes: lately.game.minutes });
  // the line you have put the most time in: a version's time is its original's
  const minutesOn = (it) => (it.game?.minutes || 0) + items.filter((v) => VERSIONS.has(v.kind) && v.game && v.of?.some((o) => o.key === it.key)).reduce((a, v) => a + v.game.minutes, 0);
  const best = annual ? null : lines.map((l) => { const its = l.keys.map((k) => byKey.get(k)).filter(Boolean); return { l, its, minutes: its.reduce((a, it) => a + minutesOn(it), 0) }; })
    .filter((x) => x.minutes > 0 && x.its.some(buy)).sort((a, b) => b.minutes - a.minutes || a.its.length - b.its.length)[0];
  if (best) {
    const last = best.its.reduce((a, it, i) => (done(it) ? i : a), -1);
    // (its next main game before a spin-off that came between: after Breath of the Wild, Tears of the Kingdom)
    const after = best.its.slice(last + 1); const before = best.its.slice(0, Math.max(last, 0)).reverse();
    const main = (it) => buy(it) && mains.includes(it);
    const pick = after.find(main) || after.find(buy) || before.find(main) || before.find(buy);
    add(pick, 'line', { line: best.l.name, played: best.l.played, total: best.l.total });
  }
  // one you have already
  add(mains.filter((it) => !done(it) && it.state === 'owned' && (!annual || it.year >= thisYear - 1)).sort((a, b) => (b.year ?? 0) - (a.year ?? 0)).find((it) => !picks.some((p) => p.key === it.key)), 'yours');
  const newest = [...mains].reverse().find(out);
  if (newest && open(newest)) add(newest, newest === mains.at(-1) ? 'newest' : 'recent');
  // next in release order; when that one is not out yet (or is played in another version), the first
  // that is after the last you played, else the closest before it
  const last = mains.reduce((a, it, i) => (done(it) ? i : a), -1);
  const named = next && mains.find((x) => x.title === next.title && x.year === next.year && open(x));
  if (!annual) add(named || (next && (mains.slice(last + 1).find(buy) || mains.slice(0, Math.max(last, 0)).reverse().find(buy))), items.some(done) ? 'order' : 'start');
  // only one so far: more of what you skipped or have not reached, the nearest to the last you played first
  if (next && !annual && picks.length === 1 && items.some(done)) for (const it of [...mains.slice(last + 1), ...mains.slice(0, Math.max(last, 0)).reverse()].filter(buy)) add(it, mains.indexOf(it) > last ? 'after' : 'before');
  if (!picks.length && !endless) {
    // (finished in another version, or as part of a collection you finished, is finished)
    const over = (it) => items.some((v) => v.state === 'finished' && v.of?.some((o) => o.key === it.key));
    const f = mains.filter((it) => done(it) && !over(it) && it.state !== 'finished' && it.state !== 'dropped' && it.game?.minutes > 0).sort((a, b) => b.game.minutes - a.game.minutes)[0];
    if (f) add(f, 'finish', { minutes: f.game.minutes });
  }
  return picks.map((p) => {
    const it = byKey.get(p.key);
    // where it stands with you, and what to play it as when you have none of it: its newest version
    const as = it.state === 'missing' || it.state === 'wanted' ? (it.versions || []).filter((v) => v.kind !== 'collection' && v.year <= thisYear).sort((a, b) => (b.year ?? 0) - (a.year ?? 0))[0] : null;
    return { ...p, state: it.state, game_id: it.game?.id ?? it.via?.game_id ?? null, ...(it.via && !done(it) ? { via: it.via.title } : {}), ...(as ? { play_as: { title: as.title, year: as.year, kind: as.kind } } : {}) };
  });
}
