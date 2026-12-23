// The trophy case's plaque: a whole gaming life in a few numbers, every platform and all time.
// Hours count everything a platform reports (history before tracking and with no date included),
// so they match the library, not the tracked-only charts. Achievements are every platform's unlocks:
// Steam achievements, Xbox achievements and PlayStation trophies alike.

import { dayKey, playedGameIds, keptMemo } from './stats.js';

const PLATFORM = { __proto__: null, steam: 'Steam', xbox: 'Xbox', psn: 'PlayStation', retroachievements: 'RetroAchievements', romm: 'RomM', gamevault: 'GameVault', lichess: 'Lichess', guildwars2: 'Guild Wars 2', questarr: 'Questarr', chesscom: 'Chess.com', activitywatch: 'ActivityWatch', gamescrobbler: 'GameScrobbler', tetrio: 'TETR.IO', drop: 'Drop', gaseous: 'Gaseous', nintendo: 'Nintendo Switch', switch: 'Nintendo Switch', epic: 'Epic', gog: 'GOG' };
const LOCAL = new Set(['manual', 'import', 'imported', 'custom']);

/**
 * { minutes, games, platforms: [{ platform, name, minutes, games }] most played first, achievements, gamerscore,
 *   platinums, completed, rarest: { name, description, icon_url, rarity, unlocked_at, game_id, title, platform } | null,
 *   top_game: { game_id, title, cover_url, minutes, share } | null,
 *   shelf: [{ game_id, title, cover_url, platform, kind: platinum|complete, achievements, done_at }] newest first, at most 48 (games with a platinum or every achievement; `completed` counts them all),
 *   rarest_list: [{ name, description, icon_url, rarity, unlocked_at, grade, game_id, title, platform }] rarest first, one per game, at most 12 }
 */
export function trophyCase(db, { now = Date.now() } = {}) {
  return keptMemo(db, `trophy-case:${dayKey(now)}`, () => {
    const per = db.prepare(`SELECT e.game_id, e.platform, SUM(e.playtime_min) m FROM entries e JOIN games g ON g.id = e.game_id
      WHERE e.excluded = 0 GROUP BY e.game_id, e.platform`).all();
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
    const games = playedGameIds(db).size; // the count every page uses
    const platforms = [...byPlat].map(([platform, p]) => ({ platform, name: PLATFORM[platform] || platform.replace(/^\w/, (c) => c.toUpperCase()), minutes: p.minutes, games: p.games.size }))
      .sort((a, b) => b.minutes - a.minutes);
    const ach = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(a.points), 0) gs, SUM(a.grade = 'platinum') plat FROM achievements a JOIN entries e ON e.id = a.entry_id
      WHERE a.unlocked = 1 AND e.excluded = 0`).get();
    // games with every achievement unlocked (or the platinum)
    const completed = db.prepare(`SELECT COUNT(*) n FROM (SELECT e.game_id FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.excluded = 0
      GROUP BY e.id HAVING COUNT(*) >= 5 AND (SUM(a.unlocked) = COUNT(*) OR SUM(a.unlocked = 1 AND a.grade = 'platinum') > 0))`).get().n;
    const rare = db.prepare(`SELECT a.name, a.description, a.icon_url, a.rarity, a.unlocked_at, e.game_id, g.title, e.platform FROM achievements a
      JOIN entries e ON e.id = a.entry_id JOIN games g ON g.id = e.game_id
      WHERE a.unlocked = 1 AND e.excluded = 0 AND a.rarity IS NOT NULL AND a.rarity > 0 ORDER BY a.rarity, a.unlocked_at DESC, a.id LIMIT 1`).get();
    // the shelf of finished sets: one per game (its best copy), a platinum before a 100%, newest first
    const sets = db.prepare(`SELECT e.game_id, g.title, g.cover_url, e.platform, COUNT(*) n, SUM(a.unlocked) got,
        SUM(a.unlocked = 1 AND a.grade = 'platinum') plat, MAX(a.unlocked_at) last_at
      FROM achievements a JOIN entries e ON e.id = a.entry_id JOIN games g ON g.id = e.game_id
      WHERE e.excluded = 0 GROUP BY e.id HAVING COUNT(*) >= 5 AND (SUM(a.unlocked) = COUNT(*) OR SUM(a.unlocked = 1 AND a.grade = 'platinum') > 0)`).all();
    const setOf = new Map();
    for (const r of sets) {
      const x = { game_id: r.game_id, title: r.title, cover_url: r.cover_url || null, platform: r.platform, kind: r.plat > 0 ? 'platinum' : 'complete', achievements: r.n, done_at: r.last_at || null };
      const was = setOf.get(r.game_id);
      if (!was || (x.kind === 'platinum' && was.kind !== 'platinum') || (x.kind === was.kind && (x.done_at || 0) > (was.done_at || 0))) setOf.set(r.game_id, x);
    }
    const shelf = [...setOf.values()].sort((a, b) => (b.done_at || 0) - (a.done_at || 0) || a.title.localeCompare(b.title)).slice(0, 48);
    // the rarest unlocks: one per game, so one hard game does not fill the shelf
    const rares = db.prepare(`SELECT a.name, a.description, a.icon_url, a.rarity, a.unlocked_at, a.grade, e.game_id, g.title, e.platform FROM achievements a
      JOIN entries e ON e.id = a.entry_id JOIN games g ON g.id = e.game_id
      WHERE a.unlocked = 1 AND e.excluded = 0 AND a.rarity IS NOT NULL AND a.rarity > 0 ORDER BY a.rarity, a.unlocked_at DESC, a.id LIMIT 200`).all();
    const rarestSeen = new Set(); const rarest = [];
    for (const r of rares) {
      if (rarestSeen.has(r.game_id)) continue;
      rarestSeen.add(r.game_id);
      rarest.push({ ...r, rarity: Math.round(r.rarity * 100) / 100 });
      if (rarest.length >= 12) break;
    }
    const top = [...byGame].sort((a, b) => b[1] - a[1])[0];
    const topInfo = top && top[1] > 0 && db.prepare('SELECT id, title, cover_url FROM games WHERE id = ?').get(top[0]);
    return {
      minutes, games, platforms,
      achievements: ach.n, gamerscore: ach.gs, platinums: ach.plat || 0, completed,
      shelf, rarest_list: rarest,
      rarest: rare ? { ...rare, rarity: Math.round(rare.rarity * 100) / 100 } : null,
      top_game: topInfo ? { game_id: topInfo.id, title: topInfo.title, cover_url: topInfo.cover_url, minutes: top[1], share: minutes ? Math.round((top[1] / minutes) * 1000) / 1000 : 0 } : null,
    };
  });
}
