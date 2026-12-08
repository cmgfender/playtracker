// TrueAchievements: your game collection as public/tools/trueachievements.js copies it from
// trueachievements.com (Settings -> Import). It fills what Xbox's own lists cannot give: Xbox
// lists only the 1000 most recently played titles, so old Xbox 360 games drop off the end, and
// TrueAchievements keeps every game you earned in.
//
// For each game of the file:
//   - a title an Xbox account here already syncs (same title, or - Xbox 360 titles carry short
//     names such as "GTA V" - the same achievements and Gamerscore earned) gains only what it
//     lacks: unlock times and achievements the platform has not listed (importAchievements:
//     the platform's own data wins, nothing is taken back). Its hours are the platform's.
//   - any other game you played becomes an imported Xbox copy (import:trueachievements:<title>)
//     with TrueAchievements' time played as history (none for most Xbox 360 games), first played
//     = started, last played = the last win, and its achievement list. When an Xbox account
//     later lists the title, it takes the copy over like any imported copy.
// The same file again changes nothing.

import { tx } from '../db.js';
import { importRows } from './importer.js';
import { importAchievements, ACH_VERSION } from './achievements.js';
import { normalizeTitle } from './titles.js';
import { familyOf } from './platforms.js';

const ACCOUNT = 'TrueAchievements';
const str = (v, max = 500) => (v == null || typeof v === 'object' ? '' : String(v).replace(/\s+/g, ' ').trim().slice(0, max));
const count = (v) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) && n >= 0 ? Math.round(n) : null; };
/** "2009-10-01" / "2009-10-01T00:48" (as TrueAchievements shows it) -> epoch ms, or null. Never the future. */
export function taTime(v, now = Date.now()) {
  const s = str(v, 40);
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(s)) return null;
  const t = Date.parse(s.length === 10 ? `${s}T12:00` : s);
  return Number.isFinite(t) && t > Date.UTC(2000, 0, 1) && t <= now + 86_400_000 ? Math.min(t, now) : null;
}

/** Is this a TrueAchievements collection document? */
export const isTrueAchievements = (doc) => !!doc && typeof doc === 'object' && !Array.isArray(doc) && doc.source === 'trueachievements' && Array.isArray(doc.games);

/** A game's achievements in importAchievements' shape (ids of TrueAchievements' own: a platform read takes each over by name). */
function itemsOf(g, now) {
  const list = Array.isArray(g.achievements) ? g.achievements : [];
  return list.filter((a) => a && typeof a === 'object' && str(a.name)).map((a, i) => {
    const unlocked = a.unlocked === true;
    return {
      fallback_id: a.ta_id != null && str(a.ta_id) ? `ta:${str(a.ta_id, 40)}` : `ta:${normalizeTitle(g.title)}:${i}`,
      name: str(a.name), description: str(a.description, 2000) || null, points: count(a.points), rarity: a.rarity,
      unlocked, unlocked_at: unlocked ? taTime(a.unlocked_at, now) : null, sort: count(a.sort) ?? i,
    };
  });
}

/**
 * Import a collection document. Returns { games, matched (to synced Xbox titles: by title / by
 * the achievements earned), created (imported copies), skipped (never played), achievements_*,
 * hours (history added, minutes), unmatched_titles (a few, for the preview) }.
 */
export function importTrueAchievements(db, doc, { settings = null, now = Date.now() } = {}) {
  if (!isTrueAchievements(doc)) throw new Error('Not a TrueAchievements collection (copy it with the TrueAchievements tool in Settings -> Import)');
  const res = { games: 0, matched: 0, matched_by_title: 0, matched_by_score: 0, created: 0, joined: 0, skipped: 0,
    achievements_imported: 0, achievements_matched: 0, achievements_updated: 0, history_minutes: 0, created_titles: [], import: null };
  return tx(db, () => {
    // the Xbox titles your accounts sync: by title, and by what was earned (Xbox's own title summary)
    const synced = db.prepare(`SELECT e.id, e.title, e.meta FROM entries e JOIN accounts a ON a.id = e.account_id WHERE e.platform = 'xbox'`).all();
    const byTitle = new Map();
    const byScore = new Map();
    for (const e of synced) {
      const k = normalizeTitle(e.title);
      if (!byTitle.has(k)) byTitle.set(k, []);
      byTitle.get(k).push(e);
      let m = {};
      try { m = JSON.parse(e.meta || '{}') || {}; } catch { /* none */ }
      const won = count(m.achievement?.currentAchievements);
      const gs = count(m.achievement?.currentGamerscore);
      if (won > 0 && gs != null) {
        const s = `${won}:${gs}`;
        if (!byScore.has(s)) byScore.set(s, []);
        byScore.get(s).push({ ...e, devices: Array.isArray(m.devices) ? m.devices : [] });
      }
    }
    // copies other files made (GameTrack's Xbox 360 games): the game is already here, it gains the list
    const imported = new Map();
    for (const e of db.prepare("SELECT id, title, platform FROM entries WHERE account_id IS NULL AND ext_id LIKE 'import:%' AND ext_id NOT LIKE 'import:trueachievements:%' ORDER BY id").all()) {
      if (familyOf(e.platform) !== 'xbox') continue;
      const k = normalizeTitle(e.title);
      if (!imported.has(k)) imported.set(k, []);
      imported.get(k).push(e);
    }
    const listed = db.prepare(`SELECT e.ach_v >= ? AND COUNT(a.id) > 0 AND COUNT(a.id) >= COALESCE(e.ach_total, 0) listed
      FROM entries e LEFT JOIN achievements a ON a.entry_id = e.id AND a.source IS NULL WHERE e.id = ? GROUP BY e.id`);
    const taken = new Set();
    const merge = (entryId, items) => {
      if (!items.length) return;
      const r = importAchievements(db, entryId, items, { now, source: 'trueachievements', listed: !!listed.get(ACH_VERSION, entryId)?.listed });
      res.achievements_imported += r.added;
      res.achievements_matched += r.matched;
      res.achievements_updated += r.updated;
    };
    const rows = [];
    const later = []; // [norm, items]: achievements of the copies the rows create
    for (const g of doc.games) {
      if (!g || typeof g !== 'object') continue;
      const title = str(g.title);
      if (!title) continue;
      res.games++;
      const norm = normalizeTitle(title);
      const won = count(g.achievements_won) ?? 0;
      const gs = count(g.gamerscore_won) ?? 0;
      const minutes = count(g.minutes) ?? 0;
      const items = itemsOf(g, now);
      // 1) the Xbox title an account here syncs
      const sameTitle = (byTitle.get(norm) || []).filter((e) => !taken.has(e.id));
      let match = sameTitle.length === 1 ? sameTitle[0] : null;
      if (match) res.matched_by_title++;
      if (!match && won > 0) {
        // the same achievements and Gamerscore earned, on the same console generation: one title only
        const is360 = /360/.test(str(g.platform));
        const cands = (byScore.get(`${won}:${gs}`) || []).filter((e) => !taken.has(e.id) && (!is360 || e.devices.includes('Xbox360')));
        if (cands.length === 1) { match = cands[0]; res.matched_by_score++; }
      }
      if (match) {
        taken.add(match.id);
        res.matched++;
        merge(match.id, items);
        continue;
      }
      // 2) a copy another file made of it (one only): it keeps its hours and gains the list
      const copies = (imported.get(norm) || []).filter((e) => !taken.has(e.id));
      if (copies.length === 1) {
        taken.add(copies[0].id);
        res.joined_imported = (res.joined_imported || 0) + 1;
        merge(copies[0].id, items);
        continue;
      }
      // 3) never played (owned, nothing earned, no time): nothing to keep
      if (!won && !minutes) { res.skipped++; continue; }
      // 4) an imported Xbox copy (a game of its own, or joined to one already here by title)
      const clean = title.replace(/\s*\((?:xbox 360|xbox one|xbox series x\|s|windows)\)\s*$/i, '') || title;
      rows.push({
        title: clean, platform: 'xbox', account: ACCOUNT,
        playtime_minutes: minutes, first_played: taTime(g.started, now) ?? undefined,
        last_played: taTime(g.last_win, now) ?? taTime(g.completed, now) ?? undefined,
      });
      later.push([normalizeTitle(clean), items]);
      res.history_minutes += minutes;
    }
    if (rows.length) {
      const before = new Set(db.prepare("SELECT id FROM entries WHERE account_id IS NULL AND ext_id LIKE 'import:trueachievements:%'").all().map((r) => r.id));
      res.import = importRows(db, rows, { settings, now });
      res.created = res.import.entries_created;
      res.joined = rows.length - res.import.entries_created;
      const copy = db.prepare("SELECT id, title FROM entries WHERE account_id IS NULL AND platform = 'xbox' AND ext_id = ?");
      for (const [norm, items] of later) {
        // (or, where the importer joined the row to an Xbox title an account syncs, that title)
        const e = copy.get(`import:${ACCOUNT.toLowerCase()}:${norm}`) ?? ((byTitle.get(norm) || []).length === 1 ? byTitle.get(norm)[0] : null);
        if (!e) continue;
        if (!before.has(e.id) && e.title && res.created_titles.length < 200 && !res.created_titles.includes(e.title)) res.created_titles.push(e.title);
        merge(e.id, items);
      }
    }
    return res;
  });
}
