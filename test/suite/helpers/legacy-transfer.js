// Only use on a fresh test library after undoing a 90-minute transfer
// between two 240-minute titles.
export function simulateLegacyUndo(db, id, destination) {
  // Model the old undo deleting a destination already reduced from 90 to 30.
  const row = db.prepare('SELECT data,effect FROM changes WHERE id=?').get(id);
  const data = JSON.parse(row.data), effect = JSON.parse(row.effect);
  const removed = data.entries.before.find(r=>r.game_id===destination);
  removed.playtime_min = removed.baseline_min = 30;
  removed.hist = JSON.stringify({...JSON.parse(removed.hist),library_adjustment:-60});
  effect.total.before = 420;
  effect.games.find(g=>g.id===destination).before.minutes -= 60;
  db.prepare('UPDATE changes SET data=?,effect=? WHERE id=?').run(JSON.stringify(data),JSON.stringify(effect),id);
}
