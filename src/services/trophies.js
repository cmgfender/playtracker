// The trophy case's plaque: a whole gaming life in a few numbers, every platform and all time.
// Hours count everything a platform reports (history before tracking and with no date included),
// so they match the library, not the tracked-only charts. Achievements are every platform's unlocks:
// Steam achievements, Xbox achievements and PlayStation trophies alike.

import { memo, dayKey } from './stats.js';

const PLATFORM = { steam: 'Steam', xbox: 'Xbox', psn: 'PlayStation', nintendo: 'Nintendo Switch', switch: 'Nintendo Switch', epic: 'Epic', gog: 'GOG' };
const LOCAL = new Set(['manual', 'import', 'imported', 'custom']);

/**
 * { minutes, games, platforms: [{ platform, name, minutes, games }] most played first, achievements, gamerscore,
 *   platinums, completed, rarest: { name, description, icon_url, rarity, unlocked_at, game_id, title, platform } | null,
 *   top_game: { game_id, title, cover_url, minutes, share } | null }
 */
export function trophyCase(db, { now = Date.now() } = {}) {
  return memo(db, `trophy-case:${dayKey(now)}`, () => {
    const per = db.prepare(`SELECT e.game_id, e.platform, SUM(e.playtime_min) m FROM entries e JOIN games g ON g.id = e.game_id
      WHERE e.excluded = 0 GROUP BY e.game_id, e.platform`).all();
    const played = new Set(db.prepare("SELECT id FROM games WHERE status IN ('beaten', 'completed', 'playing', 'dropped')").all().map((g) => g.id));
    const byGame = new Map(); const byPlat = new Map();
    let minutes = 0;
    for (const r of per) {
      minutes += r.m;
      byGame.set(r.game_id, (byGame.get(r.game_id) || 0) + r.m);
      if (r.m > 0 && !LOCAL.has(r.platform)) {
        const p = byPlat.get(r.platform) || { minutes: 0, games: new Set() };
        p.minutes += r.m; p.games.add(r.game_id); byPlat.set(r.platform, p);
      }
    }
    const games = [...byGame].filter(([id, m]) => m > 0 || played.has(id)).length;
    const platforms = [...byPlat].map(([platform, p]) => ({ platform, name: PLATFORM[platform] || platform.replace(/^\w/, (c) => c.toUpperCase()), minutes: p.minutes, games: p.games.size }))
      .sort((a, b) => b.minutes - a.minutes);
    const ach = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(a.points), 0) gs, SUM(a.grade = 'platinum') plat FROM achievements a JOIN entries e ON e.id = a.entry_id
      WHERE a.unlocked = 1 AND e.excluded = 0`).get();
    // games with every achievement unlocked (or the platinum)
    const completed = db.prepare(`SELECT COUNT(*) n FROM (SELECT e.game_id FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.excluded = 0
      GROUP BY e.id HAVING COUNT(*) >= 5 AND (SUM(a.unlocked) = COUNT(*) OR SUM(a.unlocked = 1 AND a.grade = 'platinum') > 0))`).get().n;
    const rare = db.prepare(`SELECT a.name, a.description, a.icon_url, a.rarity, a.unlocked_at, e.game_id, g.title, e.platform FROM achievements a
      JOIN entries e ON e.id = a.entry_id JOIN games g ON g.id = e.game_id
      WHERE a.unlocked = 1 AND e.excluded = 0 AND a.rarity IS NOT NULL AND a.rarity > 0 ORDER BY a.rarity, a.unlocked_at LIMIT 1`).get();
    const top = [...byGame].sort((a, b) => b[1] - a[1])[0];
    const topInfo = top && top[1] > 0 && db.prepare('SELECT id, title, cover_url FROM games WHERE id = ?').get(top[0]);
    return {
      minutes, games, platforms,
      achievements: ach.n, gamerscore: ach.gs, platinums: ach.plat || 0, completed,
      rarest: rare ? { ...rare, rarity: Math.round(rare.rarity * 100) / 100 } : null,
      top_game: topInfo ? { game_id: topInfo.id, title: topInfo.title, cover_url: topInfo.cover_url, minutes: top[1], share: minutes ? Math.round((top[1] / minutes) * 1000) / 1000 : 0 } : null,
    };
  });
}
