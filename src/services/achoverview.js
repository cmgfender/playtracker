// Every achievement and trophy you have, across games: what an Xbox or PlayStation player looks for
// first (a lifetime count per platform, Gamerscore, the platinums, the latest unlocks, the rarest,
// the games closest to 100%). GET /achievements/overview. Counted copies only (an excluded copy is
// left out, as everywhere), hidden games included: hiding a game takes it out of the library view,
// not out of what you earned.
import { entrySummaries, itemOf } from './achievements.js';
import { unlockMemo } from './stats.js';
import { accountLabelSql } from './accountnames.js';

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
 * { totals: { unlocked, total, percent, points, points_total, platinum, games (with a list), games_unlocked (with an unlock), completed },
 *   platforms: [{ platform, unlocked, total, percent, points, points_total, platinum, games }],
 *   recent: [item + { account_label (whose, where the platform has several accounts), game_id, title, cover_url }], rarest: [...], closest: [{ game_id, title, cover_url, platform, account_label, unlocked, total, percent, left }],
 *   completed: [{ game_id, title, cover_url, platform (the first completed), platforms, total, platinum, completed_at }] one a game }
 */
export function achievementOverview(db, { limit = 12 } = {}) {
  const entries = copies(db);
  const sums = entrySummaries(db, entries);
  const plats = new Map();
  const closest = [];
  const completed = [];
  const games = new Set();
  const gamesUnlocked = new Set(); // games with at least one unlock (the Trophy case's "achievements in N games")
  for (const e of entries) {
    const s = sums.get(e.id);
    if (!s || !s.total) continue;
    games.add(e.game_id);
    if (s.unlocked > 0) gamesUnlocked.add(e.game_id);
    const p = plats.get(e.platform) || { platform: e.platform, unlocked: 0, total: 0, points: 0, points_total: 0, scored: false, platinum: 0, games: 0, completed: 0 };
    p.unlocked += s.unlocked; p.total += s.total; p.games++;
    if (s.points_total != null) { p.scored = true; p.points += s.points || 0; p.points_total += s.points_total; }
    p.platinum += s.grades?.platinum || 0;
    if (s.completed) {
      p.completed++;
      completed.push({ game_id: e.game_id, title: e.title, cover_url: e.cover_url, platform: e.platform, total: s.total, platinum: !!s.grades?.platinum, completed_at: s.completed_at });
    } else if (s.unlocked > 0) {
      closest.push({ game_id: e.game_id, title: e.title, cover_url: e.cover_url, platform: e.platform, account_label: e.account_label, unlocked: s.unlocked, total: s.total, percent: s.percent, left: s.total - s.unlocked });
    }
    plats.set(e.platform, p);
  }
  const pct = (u, t) => (t ? Math.round((u * 1000) / t) / 10 : 0);
  const platforms = [...plats.values()].map(({ scored, ...p }) => ({ ...p, percent: pct(p.unlocked, p.total), points: scored ? p.points : null, points_total: scored ? p.points_total : null }))
    .sort((a, b) => b.unlocked - a.unlocked);
  const sum = (k) => platforms.reduce((a, p) => a + (p[k] || 0), 0);
  const scored = platforms.some((p) => p.points_total != null);
  const totals = {
    unlocked: sum('unlocked'), total: sum('total'), percent: pct(sum('unlocked'), sum('total')),
    points: scored ? sum('points') : null, points_total: scored ? sum('points_total') : null,
    // (a game 100% on two platforms is one completed game: counted, and listed, once)
    platinum: sum('platinum'), games: games.size, games_unlocked: gamesUnlocked.size, completed: new Set(completed.map((c) => c.game_id)).size,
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
    recent: rows('AND a.unlocked_at IS NOT NULL', 'a.unlocked_at DESC, a.id DESC'),
    // the rarest: at most two from one game, or one big list (a 360 city builder) fills the whole card
    // (which ones they are stands until an unlock or a copy changes; what they say is read each time)
    rarest: unlockMemo(db, `ach-rarest:${limit}`, () => db.prepare(`SELECT id FROM (SELECT a.id, a.rarity, a.unlocked_at,
        ROW_NUMBER() OVER (PARTITION BY e.game_id ORDER BY a.rarity ASC, a.unlocked_at DESC, a.id) per_game
      FROM achievements a JOIN entries e ON e.id = a.entry_id
      WHERE e.excluded = 0 AND a.unlocked = 1 AND a.rarity IS NOT NULL) WHERE per_game <= 2
      ORDER BY rarity ASC, unlocked_at DESC, id LIMIT ?`).all(limit).map((r) => r.id))
      .flatMap((id) => rows('AND a.id = ?', 'a.id', id)),
    closest: closest.slice(0, limit),
    completed: completed.slice(0, limit * 2),
  };
}
