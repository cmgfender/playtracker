// Whose play a file holds. TrueAchievements, GameTrack and most spreadsheets are one person's, and name
// no account: with two PlayStation accounts here, the games and hours they list say which one it is.
const near = (a, b) => Math.abs(a - b) <= Math.max(5, 0.05 * Math.max(a, b));

/**
 * The account a file's games fit best, or null when there is only one, or no telling.
 * copies: this platform's synced copies [{ account_id, id, norm, minutes, score? }]; games: the file's
 * [{ ids?, norm, minutes, score? }]. A game both have counts a little, the same hours or score in it a lot
 * (two people own the same games, but do not play them equally long).
 */
export function fileOwner(copies, games) {
  const points = new Map(copies.map((c) => [c.account_id, 0]));
  if (points.size < 2) return null;
  const by = new Map();
  for (const c of copies) for (const k of new Set([`id:${String(c.id).toUpperCase()}`, `t:${c.norm}`])) {
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(c);
  }
  for (const g of games) {
    const best = new Map(); // (several builds of a game are one point, not three)
    for (const c of [...(g.ids || []).map((id) => `id:${String(id).toUpperCase()}`), `t:${g.norm}`].flatMap((k) => by.get(k) || [])) {
      const alike = (g.minutes >= 60 && c.minutes >= 60 && near(g.minutes, c.minutes)) || (g.score && g.score === c.score);
      best.set(c.account_id, Math.max(best.get(c.account_id) || 0, alike ? 5 : 1));
    }
    for (const [id, p] of best) points.set(id, points.get(id) + p);
  }
  const [first, second] = [...points].sort((a, b) => b[1] - a[1]);
  return first[1] > second[1] ? first[0] : null;
}
