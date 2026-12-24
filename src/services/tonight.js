// "Not in the mood": it leans "What should I play?" away from a game for tonight, and only for tonight.
//
// The game is left out and the ones sharing its genres and themes move down. It ends by itself at 4 in
// the morning and leaves nothing behind: it is no feedback, no forecast reads it, and while it lasts the
// first pick is not counted as passed over (services/passed.js), as tonight's picks are not the usual ones.
// Kept in one setting: { until, games: [id] }.
import { HttpError, toInt } from '../util.js';

export const TONIGHT = 'suggest_tonight';
const ENDS = 4; // o'clock, the server's time
const MOST = 12; // games: past that, the first ones make way
const LEAN = 0.15; // of a 0..1 score, for a game with all of its genres and themes

function ends(now) {
  const d = new Date(now);
  if (d.getHours() >= ENDS) d.setDate(d.getDate() + 1);
  d.setHours(ENDS, 0, 0, 0);
  return d.getTime();
}

function kept(db, now) {
  try {
    const raw = JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(TONIGHT)?.value || 'null');
    // a clock set back cannot stretch a night
    if (raw?.until > now && raw.until <= ends(now) && Array.isArray(raw.games)) return raw;
  } catch { /* unreadable: no mood */ }
  return { until: ends(now), games: [] };
}

/** What you are not in the mood for tonight: { until, games: [{ id, title }] } | null. */
export function tonight(db, now = Date.now()) {
  const { until, games } = kept(db, now);
  if (!games.length) return null;
  const list = db.prepare('SELECT id, title FROM games WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id').all(JSON.stringify(games));
  return list.length ? { until, games: list } : null;
}

/** For each of these games, how much it moves down tonight: game id -> { less (off a 0..1 score), title }. */
export function leanAway(db, ids, mood) {
  const out = new Map();
  if (!mood || !ids.length) return out;
  const tags = new Map();
  // "Indie" says who made it, not what it is like to play
  for (const t of db.prepare("SELECT game_id, name FROM game_tags WHERE kind IN ('genre', 'theme') AND name <> 'Indie' AND game_id IN (SELECT value FROM json_each(?))")
    .iterate(JSON.stringify([...ids, ...mood.games.map((g) => g.id)]))) {
    if (!tags.has(t.game_id)) tags.set(t.game_id, new Set());
    tags.get(t.game_id).add(t.name);
  }
  for (const id of ids) {
    const own = tags.get(id);
    if (!own) continue;
    for (const g of mood.games) {
      const its = tags.get(g.id);
      if (!its) continue;
      const less = LEAN * ([...its].filter((n) => own.has(n)).length / its.size);
      if (less > (out.get(id)?.less || 0)) out.set(id, { less, title: g.title });
    }
  }
  return out;
}

/** { game_id } | { game_id, undo: true } | { clear: true } */
export function setTonight(db, settings, body, now = Date.now()) {
  if (body?.clear === true) {
    settings.set({ [TONIGHT]: null });
    return { ok: true, tonight: null };
  }
  const id = toInt(body?.game_id);
  if (!(id > 0)) throw new HttpError(400, 'game_id, or clear: true');
  if (!db.prepare('SELECT 1 FROM games WHERE id = ?').get(id)) throw new HttpError(404, 'No such game');
  const { until, games } = kept(db, now);
  const rest = games.filter((x) => x !== id);
  const next = body.undo === true ? rest : [...rest, id].slice(-MOST);
  settings.set({ [TONIGHT]: next.length ? { until, games: next } : null });
  return { ok: true, tonight: tonight(db, now) };
}
