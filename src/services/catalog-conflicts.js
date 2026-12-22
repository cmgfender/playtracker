import { memo, unmarkedMemo } from './stats.js';
import { knownLaunch, originalPlay } from './release-evidence.js';

// Comparing all hours with a single edition requires compatible release
// evidence on every counted copy. Reuse one read across library reports.
// A single-game page only needs the indexed copies of that game.
export function catalogConflicts(db, gameId=null) {
  return (gameId == null ? unmarkedMemo : memo)(db, 'catalog-conflicts:'+(gameId ?? 'all'), ()=>{
    const ids=new Set();
    const rows=db.prepare(`SELECT e.game_id,e.title,e.platform,e.meta,m.release_date
      FROM game_meta m JOIN entries e ON e.game_id=m.game_id
      WHERE e.excluded=0 AND (m.release_date>0 OR m.ttb_main>0 OR m.ttb_extra>0 OR m.ttb_complete>0)
      ${gameId==null?'':'AND e.game_id=?'}`).all(...(gameId==null?[]:[gameId]));
    for (const row of rows) {
      if (ids.has(row.game_id)) continue;
      const catalog=row.release_date>0 ? new Date(row.release_date).getUTCFullYear() : null;
      const original=originalPlay(JSON.parse(row.meta || '{}'));
      if (!original && !catalog) continue;
      const year=Number(knownLaunch(row)?.slice(0,4));
      if (original && (!year || !catalog) || year && catalog && year!==catalog) ids.add(row.game_id);
    }
    return ids;
  });
}
