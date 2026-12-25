// TrueAchievements: your game collection as public/tools/trueachievements.js copies it from
// trueachievements.com (Settings -> Import). It fills what Xbox's own lists cannot give: Xbox
// lists only the 1000 most recently played titles, so old Xbox 360 games drop off the end, and
// TrueAchievements keeps every game you earned in.
//
// For each game of the file (apps - achievements worth no Gamerscore - are left out):
//   - a title an Xbox account here already syncs, on the same console generation (Xbox keeps one
//     title per build: GTA V on 360 and on One are two), found by the achievements and Gamerscore
//     earned, by title, or by time played to the minute, gains only what it lacks: unlock times
//     and achievements the platform has not listed (importAchievements: the platform's own data
//     wins, nothing is taken back). Its hours are the platform's.
//   - a copy another file made of the title (GameTrack's) gains its list and keeps its hours.
//   - an Xbox 360 game you played that is not here becomes an imported Xbox copy
//     (import:trueachievements:<title>) with TrueAchievements' time played as history (none for
//     most), first played = started, last played = the last win, and its achievement list. When
//     an Xbox account later lists the title, it takes the copy over like any imported copy.
//   - an Xbox One / Series / PC game not found is listed, not added, while an Xbox account syncs
//     here: Xbox's own lists carry those, so it is a title the library names another way, and
//     adding it would count its hours twice. (With no Xbox account, every played game comes in.)
// The same file again changes nothing.

import { tx } from '../db.js';
import { importRows } from './importer.js';
import { fileOwner } from './fileowner.js';
import { importAchievements, ACH_VERSION } from './achievements.js';
import { normalizeTitle } from './titles.js';
import { familyOf } from './platforms.js';
import { applyItems, parseAccount } from './sync.js';

// (the copies' account: TrueAchievements names no account of yours, it says where the copy came
// from and which console generation it was played on)
const accountFor = (is360) => (is360 ? 'TrueAchievements 360' : 'TrueAchievements');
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
  const res = { games: 0, matched: 0, matched_by_title: 0, matched_by_score: 0, matched_by_time: 0, created: 0, joined: 0, skipped: 0,
    achievements_imported: 0, achievements_matched: 0, achievements_updated: 0, history_minutes: 0, created_titles: [], import: null };
  return tx(db, () => {
    // the Xbox titles your accounts sync, with the console generation each was played on (Xbox
    // keeps one title per build: GTA V on 360 and on One are two titles, Civilization VI on PC and
    // on console too) and what was earned on it (Xbox's own title summary)
    let synced = db.prepare(`SELECT e.id, e.account_id, e.game_id, e.title, e.meta, e.playtime_min FROM entries e JOIN accounts a ON a.id = e.account_id WHERE e.platform = 'xbox'`).all().map((e) => {
      let m = {};
      try { m = JSON.parse(e.meta || '{}') || {}; } catch { /* none */ }
      const devices = Array.isArray(m.devices) ? m.devices.map(String) : [];
      const won = count(m.achievement?.currentAchievements);
      const gs = count(m.achievement?.currentGamerscore);
      return { id: e.id, account_id: e.account_id, game_id: e.game_id, title: e.title, minutes: e.playtime_min || 0, devices, score: won > 0 && gs != null ? `${won}:${gs}` : null, norm: normalizeTitle(e.title) };
    });
    // (a title with no devices listed could be either)
    const onGen = (e, is360) => !e.devices.length || (is360 ? e.devices.includes('Xbox360') : e.devices.some((d) => d !== 'Xbox360'));
    const xboxLinked = synced.length > 0;
    // copies other files made (GameTrack's Xbox 360 games): the game is already here, it gains the list
    const imported = new Map();
    for (const e of db.prepare("SELECT id, title, platform FROM entries WHERE account_id IS NULL AND ext_id LIKE 'import:%' AND ext_id NOT LIKE 'import:trueachievements%' ORDER BY id").all()) {
      if (familyOf(e.platform) !== 'xbox') continue;
      const k = normalizeTitle(e.title);
      if (!imported.has(k)) imported.set(k, []);
      imported.get(k).push(e);
    }
    const listed = db.prepare(`SELECT e.ach_v >= ? AND COUNT(a.id) > 0 AND COUNT(a.id) >= COALESCE(e.ach_total, 0) listed
      FROM entries e LEFT JOIN achievements a ON a.entry_id = e.id AND a.source IS NULL WHERE e.id = ? GROUP BY e.id`);
    const merge = (entryId, items) => {
      if (!items.length) return;
      const r = importAchievements(db, entryId, items, { now, source: 'trueachievements', listed: !!listed.get(ACH_VERSION, entryId)?.listed });
      res.achievements_imported += r.added;
      res.achievements_matched += r.matched;
      res.achievements_updated += r.updated;
    };
    // the copies an earlier TrueAchievements file made (one per title and console generation)
    const taCopy = db.prepare('SELECT id, title, game_id, playtime_min FROM entries WHERE account_id IS NULL AND platform = ? AND ext_id = ?');
    const copyKey = (norm, is360) => `import:${accountFor(is360).toLowerCase()}:${norm}`;
    const sessionMin = db.prepare('SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ?');
    // (a copy with no time of its own, made before the Xbox account listed the title under another
    // name - "GTA IV" - is that title now: its list goes there, the copy goes)
    const fold = (norm, is360) => {
      const c = taCopy.get('xbox', copyKey(norm, is360));
      if (!c || c.playtime_min || sessionMin.get(c.id).m) return;
      db.prepare('DELETE FROM achievements WHERE entry_id = ?').run(c.id);
      db.prepare('DELETE FROM sessions WHERE entry_id = ?').run(c.id);
      db.prepare('DELETE FROM entries WHERE id = ?').run(c.id);
      db.prepare('DELETE FROM games WHERE id = ? AND NOT EXISTS (SELECT 1 FROM entries WHERE game_id = ?)').run(c.game_id, c.game_id);
      res.folded = (res.folded || 0) + 1;
    };

    // the file's games, read once
    const list = [];
    for (const g of doc.games) {
      if (!g || typeof g !== 'object') continue;
      const title = str(g.title);
      if (!title) continue;
      res.games++;
      const gs = count(g.gamerscore_won) ?? 0;
      // an app (Netflix, YouTube: achievements worth no Gamerscore) is no game: Vestigo leaves apps out
      if (count(g.gamerscore_total) === 0 && !gs) { res.skipped_apps = (res.skipped_apps || 0) + 1; continue; }
      const won = count(g.achievements_won) ?? 0;
      list.push({ g, title, norm: normalizeTitle(title), won, gs, minutes: count(g.minutes) ?? 0, is360: /360/.test(str(g.platform)), score: won > 0 ? `${won}:${gs}` : null, match: null, sure: true });
    }
    // (a collection is one gamer's: with several Xbox accounts here, only the one it fits is looked at)
    const owner = fileOwner(synced, list);
    if (owner != null) synced = synced.filter((e) => e.account_id === owner);
    // 1) the Xbox title an account here syncs. In passes over the whole file, surest first, so a
    //    loose match never takes a title another game of the file names exactly:
    //    a) by title, on the same console generation (several builds of it: the one with that
    //       score; else the game is found but its list is not guessed onto either build) - or, on
    //       another generation (a 360 game played on a One), by title and score together;
    //    b) by what was earned, on the same generation, one title only, and only where the titles
    //       look alike (a score alone fits too many games: 1 for 10 fits hundreds, and even 40 for
    //       1000 can be another game's);
    //    c) by time played to the minute (Xbox's own count, which TrueAchievements shows), 2 hours
    //       or more, one title only: the game is found, its list is not guessed (time alone is no
    //       proof of which achievements are whose).
    const taken = new Set();
    const take = (x, e, how, sure = true) => { x.match = e; x.sure = sure; taken.add(e.id); res[how] = (res[how] || 0) + 1; };
    for (const x of list) {
      const free = synced.filter((e) => !taken.has(e.id) && e.norm === x.norm);
      const same = free.filter((e) => onGen(e, x.is360));
      if (same.length === 1) take(x, same[0], 'matched_by_title');
      else if (same.length > 1) {
        const both = same.filter((e) => x.score && e.score === x.score);
        take(x, both.length === 1 ? both[0] : same.reduce((a, e) => (Math.abs(e.minutes - x.minutes) < Math.abs(a.minutes - x.minutes) ? e : a)), 'matched_by_title', both.length === 1);
      } else {
        const cross = free.filter((e) => x.score && e.score === x.score);
        if (cross.length === 1) take(x, cross[0], 'matched_by_title');
      }
    }
    // (titles that look alike: a word of one, 3 letters or more, inside the other - "Splinter Cell
    // Conviction" and "SplinterCellConviction", "MLB 2K9" and "Major League Baseball 2K9" - or one
    // the initials of the other - "GTA V" and "Grand Theft Auto V")
    const STOP = new Set(['the', 'and', 'for', 'edition', 'game', 'xbox', 'one', 'live', 'arcade']);
    const toks = (n) => n.split(' ').filter((w) => w.length >= 3 && !STOP.has(w));
    const initials = (n) => n.split(' ').map((w) => (/^\d+$/.test(w) ? w : w[0])).join('');
    const alike = (a, b) => {
      const ca = a.replace(/ /g, ''); const cb = b.replace(/ /g, '');
      if (toks(a).some((w) => cb.includes(w)) || toks(b).some((w) => ca.includes(w))) return true;
      const ia = initials(a); const ib = initials(b);
      return b.split(' ').some((w) => w.length >= 3 && ia.startsWith(w)) || a.split(' ').some((w) => w.length >= 3 && ib.startsWith(w));
    };
    for (const x of list) {
      if (x.match || !x.score) continue;
      const c = synced.filter((e) => !taken.has(e.id) && onGen(e, x.is360) && e.score === x.score);
      if (c.length === 1 && alike(x.norm, c[0].norm)) take(x, c[0], 'matched_by_score');
    }
    for (const x of list) {
      if (x.match || x.minutes < 120) continue;
      const c = synced.filter((e) => !taken.has(e.id) && onGen(e, x.is360) && Math.abs(e.minutes - x.minutes) <= 1);
      if (c.length === 1) take(x, c[0], 'matched_by_time', false);
    }

    const raise = [];
    const rows = [];
    const later = []; // [copy key, items]: achievements of the copies the rows create
    for (const x of list) {
      const { g, title, norm, won, minutes, is360 } = x;
      // (a list with more unlocks than the collection counts, or one the tool found differs from it,
      // is someone else's - a game page shows the signed-in gamer's unlocks: not taken)
      let items = itemsOf(g, now);
      if (g.mismatch || (items.length && g.achievements_won != null && items.filter((a) => a.unlocked).length > won)) { items = []; res.lists_refused = (res.lists_refused || 0) + 1; }
      if (x.match) {
        res.matched++;
        if (x.sure) { merge(x.match.id, items); fold(norm, is360); }
        // Xbox's own time for the title, which TrueAchievements shows and Xbox's title list no
        // longer gives for older titles (Witcher 3: 173 h there, 0 here): the game's Xbox titles
        // rise to it, the rest being history from before tracking - as a sync that finally reads
        // the total would do
        if (x.sure && minutes > 0) raise.push({ entry: x.match, minutes });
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
      // 3b) an Xbox One / Series / PC title while an Xbox account syncs here: Xbox's own lists
      //     carry those (the cap drops old Xbox 360 titles, not these), so a title not found is one
      //     the library names another way - adding it would count its hours twice. Listed, not added.
      if (!is360 && xboxLinked) {
        res.left_out = (res.left_out || 0) + 1;
        if (!res.left_out_titles) res.left_out_titles = [];
        if (res.left_out_titles.length < 200) res.left_out_titles.push(title);
        continue;
      }
      // 4) an imported Xbox copy, one per console generation (the 360 and One builds of a title
      //    are two, as Xbox keeps them): a game of its own, or joined to one already here by title
      const clean = title.replace(/\s*\((?:xbox 360|xbox one|xbox series x\|s|windows)\)\s*$/i, '') || title;
      rows.push({
        title: clean, platform: 'xbox', account: accountFor(is360),
        playtime_minutes: minutes, first_played: taTime(g.started, now) ?? undefined,
        last_played: taTime(g.last_win, now) ?? taTime(g.completed, now) ?? undefined,
      });
      later.push([copyKey(normalizeTitle(clean), is360), items]);
      res.history_minutes += minutes;
    }
    if (raise.length) raiseHours(db, raise, res, { settings, now });
    if (rows.length) {
      const before = new Set(db.prepare("SELECT id FROM entries WHERE account_id IS NULL AND ext_id LIKE 'import:trueachievements%'").all().map((r) => r.id));
      res.import = importRows(db, rows, { settings, now });
      res.created = res.import.entries_created;
      res.joined = rows.length - res.import.entries_created;
      for (const [key, items] of later) {
        const e = taCopy.get('xbox', key);
        if (!e) continue;
        if (!before.has(e.id) && e.title && res.created_titles.length < 200 && !res.created_titles.includes(e.title)) res.created_titles.push(e.title);
        merge(e.id, items);
      }
    }
    return res;
  });
}

/**
 * Xbox titles whose time Xbox no longer reports gain TrueAchievements' (Xbox's own count): the
 * difference between it and every Xbox title of the game on that account becomes history on the matched
 * title, through the sync engine (a total read late: never new play today). Never lowers a
 * total; a game whose Xbox titles already hold that much gains nothing.
 */
function raiseHours(db, raise, res, { settings, now }) {
  // Compare Xbox's counters in their original units. A saved hours edit is
  // already applied by the sync engine when it sees the imported reading.
  const copies = db.prepare(`SELECT playtime_min, hist FROM entries
    WHERE game_id = ? AND platform = 'xbox' AND account_id = ? AND excluded = 0`);
  const counter = e => {
    const h = JSON.parse(e.hist || '{}');
    return Math.max(0, e.playtime_min - (h.library_adjustment || 0) - (h.platform_offset || 0));
  };
  const counted = rows => rows.reduce((sum, row) => sum + row.playtime_min, 0);
  const entry = db.prepare('SELECT * FROM entries WHERE id = ?');
  const account = db.prepare('SELECT * FROM accounts WHERE id = ?');
  const byAccount = new Map();
  const before = new Map();
  for (const { entry: m, minutes } of raise) {
    const e = entry.get(m.id);
    if (!e || e.excluded || before.has(e.game_id)) continue;
    const rows = copies.all(e.game_id, e.account_id);
    const have = rows.reduce((sum, row) => sum + counter(row), 0);
    // (a few minutes either way is rounding between the two counts)
    if (minutes - have < Math.max(10, have * 0.02)) continue;
    before.set(e.game_id, { title: e.title, account: e.account_id, from: counted(rows) });
    let meta = {};
    try { meta = JSON.parse(e.meta || '{}') || {}; } catch { /* none */ }
    if (!byAccount.has(e.account_id)) byAccount.set(e.account_id, []);
    byAccount.get(e.account_id).push({
      extId: e.ext_id, title: e.title, playtimeMin: counter(e) + (minutes - have), lastPlayedAt: e.last_played_at,
      iconUrl: e.icon_url, coverUrl: e.cover_url, meta, backfill: true,
    });
  }
  for (const [accountId, items] of byAccount) {
    const acc = account.get(accountId);
    if (acc) applyItems(db, parseAccount(acc), items, { settings: settings || {}, now, source: 'trueachievements', complete: false });
  }
  // Use the same before/after values for previews, saves and repeat imports.
  for (const [game, { title, account: whose, from }] of before) {
    const to = counted(copies.all(game, whose));
    if (to <= from) continue;
    res.hours_raised = (res.hours_raised || 0) + 1;
    res.history_minutes += to - from;
    if (!res.raised_titles) res.raised_titles = [];
    if (res.raised_titles.length < 200) res.raised_titles.push({ title, from, to });
  }
}
