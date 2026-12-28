// A launcher's file, read as the copies an earlier file made of the same games: two readers can name one
// store differently, or give a game's stores together, and its hours were then counted a second time.
import { normalizeTitle } from './titles.js';
import { NO_PLATFORM, familyOf } from './platforms.js';
import { platformKey, SMALL_STORES } from './launchers.js';

/** `rows` of `app` as they fit what is here: under the name an earlier copy has for the store, and in GOG Galaxy's own case as the one row its export script made. */
export function asBefore(db, rows, app) {
  const had = new Map(); // title -> { on: the platforms of its copies from files, all: one of them stands for every store, synced: those of accounts }
  const of = (norm) => { if (!had.has(norm)) had.set(norm, { on: new Set(), all: null, synced: new Set() }); return had.get(norm); };
  for (const e of db.prepare(`SELECT e.platform, e.account_id, g.title, CASE WHEN json_valid(e.hist) THEN json_extract(e.hist, '$.file.app') END app
    FROM entries e JOIN games g ON g.id = e.game_id WHERE e.excluded = 0 AND e.platform <> 'manual'`).all()) {
    const x = of(normalizeTitle(e.title));
    if (e.account_id != null) x.synced.add(familyOf(e.platform));
    else if (!NO_PLATFORM.has(e.platform)) x.on.add(e.platform);
    else if (app === 'GOG Galaxy' && e.app === app) x.all = e.platform;
  }
  const out = []; const together = new Map();
  for (const r of rows) {
    const norm = normalizeTitle(r.title); const x = had.get(norm);
    if (!x) { out.push(r); continue; }
    if (x.all && r.platform !== x.all && !x.synced.has(familyOf(r.platform))) {
      const one = together.get(norm);
      if (!one) { const row = { ...r, platform: x.all }; together.set(norm, row); out.push(row); continue; }
      one.playtime_minutes += r.playtime_minutes; one.hidden = (one.hidden && r.hidden) || undefined; one.rating ??= r.rating;
      if (r.last_played && !(Date.parse(one.last_played) > Date.parse(r.last_played))) one.last_played = r.last_played;
      continue;
    }
    const same = x.on.has(r.platform) ? null : [...x.on].find((p) => platformKey(p.replace(/-/g, ' ')) === r.platform || (p === 'pc' && SMALL_STORES.includes(r.platform)));
    out.push(same ? { ...r, platform: same } : r);
  }
  return out;
}
