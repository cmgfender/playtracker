// Every achievement and trophy you have, across games: what an Xbox or PlayStation player looks for
// first (a lifetime count per platform, Gamerscore, the platinums, the latest unlocks, the rarest,
// the games closest to 100%). GET /achievements/overview. Counted copies only (an excluded copy is
// left out, as everywhere), hidden games included: hiding a game takes it out of the library view,
// not out of what you earned.
import { entrySummaries, itemOf } from './achievements.js';
import { unlockMemo } from './stats.js';
import { accountLabelSql } from './accountnames.js';
import { scanRows } from '../util.js';

const RARE = 10; // under this share of players an unlock counts as rare (as public/pages/shared.js)

const rarer = (a, b) => a.rarity - b.rarity || (b.t ?? -Infinity) - (a.t ?? -Infinity) || a.id - b.id;
/**
 * When the unlocks came, how many are rare and which are the rarest, on each platform and on all (''), from one read of
 * them: the page asks for all first and then for one platform after another. Map platform ->
 * { years: [{ year, unlocked }] oldest first, only years with one, undated, rare, rarest: [achievement id] at most two from one game }
 */
const timelines = (db) => {
  const now = new Date().getFullYear(); // (the year of an unlock changes with the time zone)
  return unlockMemo(db, `ach-timelines:${[0, 6].map((m) => new Date(now, m, 1).getTimezoneOffset())}`, () => {
    const copies = new Map(db.prepare('SELECT id, platform, game_id FROM entries WHERE excluded = 0').all().map((e) => [e.id, e]));
    const by = new Map(); // platform -> { years: Map, undated, rare, top: Map game -> [the rarest, the one after it] }
    const part = (platform) => { if (!by.has(platform)) by.set(platform, { years: new Map(), undated: 0, rare: 0, top: new Map() }); return by.get(platform); };
    const offer = (top, game, x) => {
      const two = top.get(game);
      if (!two) top.set(game, [x]);
      else if (two.length < 2) { two.push(x); two.sort(rarer); } else if (rarer(x, two[1]) < 0) { two[1] = x; two.sort(rarer); }
    };
    let year = 0; let from = 0; let to = 0; // (the year of the last unlock read: most are in the same one as the next)
    for (const { id, entry, t, rarity } of scanRows(db, 'SELECT id, entry_id entry, unlocked_at t, rarity FROM achievements NOT INDEXED WHERE unlocked = 1')) {
      const e = copies.get(entry);
      if (!e) continue;
      const p = part(e.platform);
      if (rarity != null) {
        if (rarity < RARE) p.rare++;
        offer(p.top, e.game_id, { id, rarity, t });
      }
      if (t == null) { p.undated++; continue; }
      if (t < from || t >= to) { year = new Date(t).getFullYear(); from = new Date(year, 0, 1).getTime(); to = new Date(year + 1, 0, 1).getTime(); }
      p.years.set(year, (p.years.get(year) || 0) + 1);
    }
    const all = { years: new Map(), undated: 0, rare: 0, top: new Map() };
    for (const p of by.values()) {
      all.undated += p.undated; all.rare += p.rare;
      for (const [y, n] of p.years) all.years.set(y, (all.years.get(y) || 0) + n);
      for (const [game, two] of p.top) for (const x of two) offer(all.top, game, x);
    }
    by.set('', all);
    return new Map([...by].map(([platform, p]) => [platform, { years: [...p.years].sort((a, b) => a[0] - b[0]).map(([y, unlocked]) => ({ year: y, unlocked })), undated: p.undated, rare: p.rare,
      rarest: [...p.top.values()].flat().sort(rarer).slice(0, MOST).map((x) => x.id) }]));
  });
};
const MOST = 50; // the longest list GET /achievements/overview gives

/** The counted copies, each with whose it is where its platform has several accounts. */
const copies = (db) => db.prepare(`SELECT e.id, e.game_id, e.account_id, e.platform, e.ach_v, e.ach_at, e.ach_total, e.meta, ${accountLabelSql('ac')} account_label, g.title, g.cover_url
  FROM entries e JOIN games g ON g.id = e.game_id LEFT JOIN accounts ac ON ac.id = e.account_id WHERE e.excluded = 0`).all();

/**
 * Every game finished, oldest first: its first completion, and one for each other account of the same
 * platform that finished it too. Another platform's says nothing new: it may be the same player's.
 * [{ game_id, title, platform, account_id, account_label, total, platinum, completed_at }]
 */
export function finishes(db) {
  const all = copies(db);
  const sums = entrySummaries(db, all);
  const done = all.map((e) => ({ e, s: sums.get(e.id) })).filter(({ s }) => s?.total && s.completed)
    .sort((a, b) => (a.s.completed_at ?? Infinity) - (b.s.completed_at ?? Infinity));
  const byGame = new Map();
  const out = [];
  for (const { e, s } of done) {
    const before = byGame.get(e.game_id) || [];
    const news = !before.length || (e.account_id != null && before.some((x) => x.platform === e.platform && x.account_id != null)
      && !before.some((x) => x.account_id === e.account_id));
    byGame.set(e.game_id, [...before, e]);
    if (news) out.push({ game_id: e.game_id, title: e.title, platform: e.platform, account_id: e.account_id, account_label: e.account_label, total: s.total, platinum: !!s.grades?.platinum, completed_at: s.completed_at });
  }
  return out;
}

/**
 * On one platform with `platform` (the platforms themselves are always all of them); with `year`, the
 * latest unlocks are those of that year.
 * { totals: { unlocked, total, percent, points, points_total, platinum, games (with a list), games_unlocked (with an unlock), completed,
 *     average (how far you are, on average, in the games with an unlock: a game never started says nothing about you), rare, undated, last_30_days },
 *   platforms: [{ platform, unlocked, total, percent, points, points_total, platinum, games }], years: [{ year, unlocked }],
 *   recent: [item + { account_label (whose, where the platform has several accounts), game_id, title, cover_url }], rarest: [...], closest: [{ game_id, title, cover_url, platform, account_label, unlocked, total, percent, left }],
 *   completed: [{ game_id, title, cover_url, platform (the first completed), platforms, total, platinum, completed_at }] one a game }
 */
export function achievementOverview(db, { limit = 12, platform = null, year = null, now = Date.now() } = {}) {
  const entries = copies(db);
  const sums = entrySummaries(db, entries);
  const plats = new Map();
  const closest = [];
  const completed = [];
  const games = new Set();
  const gamesUnlocked = new Set(); // games with at least one unlock (the Trophy case's "achievements in N games")
  let started = 0; let share = 0;
  for (const e of entries) {
    const s = sums.get(e.id);
    if (!s || !s.total) continue;
    const mine = !platform || e.platform === platform;
    if (mine) games.add(e.game_id);
    if (mine && s.unlocked > 0) { gamesUnlocked.add(e.game_id); started++; share += s.percent; }
    const p = plats.get(e.platform) || { platform: e.platform, unlocked: 0, total: 0, points: 0, points_total: 0, scored: false, platinum: 0, games: 0, completed: 0 };
    p.unlocked += s.unlocked; p.total += s.total; p.games++;
    if (s.points_total != null) { p.scored = true; p.points += s.points || 0; p.points_total += s.points_total; }
    p.platinum += s.grades?.platinum || 0;
    if (s.completed) p.completed++;
    if (mine && s.completed) {
      completed.push({ game_id: e.game_id, title: e.title, cover_url: e.cover_url, platform: e.platform, total: s.total, platinum: !!s.grades?.platinum, completed_at: s.completed_at });
    } else if (mine && s.unlocked > 0) {
      closest.push({ game_id: e.game_id, title: e.title, cover_url: e.cover_url, platform: e.platform, account_label: e.account_label, unlocked: s.unlocked, total: s.total, percent: s.percent, left: s.total - s.unlocked });
    }
    plats.set(e.platform, p);
  }
  const pct = (u, t) => (t ? Math.round((u * 1000) / t) / 10 : 0);
  const platforms = [...plats.values()].map(({ scored, ...p }) => ({ ...p, percent: pct(p.unlocked, p.total), points: scored ? p.points : null, points_total: scored ? p.points_total : null }))
    .sort((a, b) => b.unlocked - a.unlocked);
  const counted = platform ? platforms.filter((p) => p.platform === platform) : platforms;
  const sum = (k) => counted.reduce((a, p) => a + (p[k] || 0), 0);
  const scored = counted.some((p) => p.points_total != null);
  const { years, undated, rare, rarest } = timelines(db).get(platform || '') || { years: [], undated: 0, rare: 0, rarest: [] };
  const at = platform ? 'AND e.platform = ?' : '';
  const on = platform ? [platform] : [];
  const totals = {
    unlocked: sum('unlocked'), total: sum('total'), percent: pct(sum('unlocked'), sum('total')),
    points: scored ? sum('points') : null, points_total: scored ? sum('points_total') : null,
    // (a game 100% on two platforms is one completed game: counted, and listed, once)
    platinum: sum('platinum'), games: games.size, games_unlocked: gamesUnlocked.size, completed: new Set(completed.map((c) => c.game_id)).size,
    average: started ? Math.round((share * 10) / started) / 10 : null, rare, undated,
    last_30_days: db.prepare(`SELECT COUNT(*) n FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.excluded = 0 AND a.unlocked = 1 AND a.unlocked_at > ? AND a.unlocked_at <= ? ${at}`).get(now - 30 * 86_400_000, now, ...on).n,
  };
  // closest to 100%: the fewest left first, then the highest share (a game one away beats one at 99% of 500)
  closest.sort((a, b) => a.left - b.left || b.percent - a.percent || a.title.localeCompare(b.title));
  // one row a game: its first completion, with every platform it was completed on
  const byGame = new Map();
  for (const c of [...completed].sort((a, b) => (a.completed_at ?? Infinity) - (b.completed_at ?? Infinity))) {
    const x = byGame.get(c.game_id);
    if (!x) { byGame.set(c.game_id, { ...c, platforms: [c.platform] }); continue; }
    if (!x.platforms.includes(c.platform)) x.platforms.push(c.platform);
    x.platinum ||= c.platinum;
  }
  completed.length = 0;
  completed.push(...byGame.values());
  completed.sort((a, b) => (b.completed_at || 0) - (a.completed_at || 0));
  const rows = (where, order, ...args) => db.prepare(`SELECT a.*, e.platform, e.game_id, ${accountLabelSql('ac')} account_label, g.title, g.cover_url FROM achievements a
    JOIN entries e ON e.id = a.entry_id JOIN games g ON g.id = e.game_id LEFT JOIN accounts ac ON ac.id = e.account_id
    WHERE e.excluded = 0 AND a.unlocked = 1 ${where} ORDER BY ${order} LIMIT ?`).all(...args, limit)
    .map((r) => ({ ...itemOf(r), account_label: r.account_label, game_id: r.game_id, title: r.title, cover_url: r.cover_url }));
  return {
    totals,
    platforms,
    years,
    recent: year ? rows(`AND a.unlocked_at >= ? AND a.unlocked_at < ? ${at}`, 'a.unlocked_at DESC, a.id DESC', new Date(year, 0, 1).getTime(), new Date(year + 1, 0, 1).getTime(), ...on)
      : rows(`AND a.unlocked_at IS NOT NULL ${at}`, 'a.unlocked_at DESC, a.id DESC', ...on),
    // the rarest: at most two from one game, or one big list (a 360 city builder) fills the whole card
    // (which ones they are stands until an unlock or a copy changes; what they say is read each time)
    rarest: rarest.slice(0, limit)
      .flatMap((id) => rows('AND a.id = ?', 'a.id', id)),
    closest: closest.slice(0, limit),
    completed: completed.slice(0, limit * 2),
  };
}
