// "Your taste": what your library says you go for, by genre, theme and maker, and a way to ask "What
// should I play?" for more or less of any of it. It lasts until you take it back (tonight.js is for one
// evening) and is about no game in particular (the picker's feedback is).
//
// It cannot break the picks. A lean moves a game by at most 8 of the 100 its score has, however many of
// its tags agree, so what you have time for, what you are playing and what you marked still decide. It
// counts half when your own ratings say the opposite.
// Kept in one setting: { genre: { Puzzle: more | less }, theme: {}, developer: {} }.
import { HttpError } from '../util.js';

export const TUNED = 'suggest_taste';
export const LEAN_CAP = 0.08; // of a 0..1 score
const DOUBT = 0.5;
const RATED = 3; // rated games before the ratings can contradict you
const APART = 0.5; // ... by this much of ten
const MOST = 60; // names of a kind
const SHOWN = 40;
const KINDS = ['genre', 'theme', 'developer'];

const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
/** What you asked for: { genre, theme, developer: { name: more | less } }. */
export function tuned(db) {
  let raw = {};
  try { raw = object(JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(TUNED)?.value || '{}')); } catch { /* unreadable: nothing asked */ }
  return Object.fromEntries(KINDS.map((k) => [k, Object.fromEntries(Object.entries(object(raw[k])).filter(([, x]) => x === 'more' || x === 'less'))]));
}

/** kind|name -> { games, minutes, rated, sum } over the games you played or rated, and your average rating. */
function record(db) {
  const all = new Map();
  let n = 0; let sum = 0; let games = 0;
  const rows = db.prepare(`SELECT g.id, g.rating, SUM(CASE WHEN e.excluded = 0 THEN e.playtime_min ELSE 0 END) minutes FROM games g JOIN entries e ON e.game_id = g.id
    WHERE g.hidden = 0 AND g.status <> 'wishlist' GROUP BY g.id HAVING MIN(e.excluded) = 0 AND (minutes >= 60 OR g.rating IS NOT NULL)`).all();
  const byId = new Map(rows.map((g) => [g.id, g]));
  for (const g of rows) { games++; if (g.rating != null) { n++; sum += g.rating; } }
  // "Indie" says who made it, not what it is like to play
  for (const t of db.prepare("SELECT game_id, kind, name FROM game_tags WHERE kind IN ('genre', 'theme', 'developer') AND name <> 'Indie'").iterate()) {
    const g = byId.get(t.game_id);
    if (!g) continue;
    const key = `${t.kind}|${t.name}`;
    const x = all.get(key) || { kind: t.kind, name: t.name, games: 0, minutes: 0, rated: 0, sum: 0 };
    x.games++; x.minutes += g.minutes;
    if (g.rating != null) { x.rated++; x.sum += g.rating; }
    all.set(key, x);
  }
  return { all, games, rated: n, usual: n ? sum / n : null };
}

const doubted = ({ all, usual }, kind, name, lean) => {
  const x = all.get(`${kind}|${name}`);
  if (!x || x.rated < RATED) return false;
  const apart = x.sum / x.rated - usual;
  return lean === 'more' ? apart <= -APART : apart >= APART;
};

/** For each of these games, how far your taste settings move it: game id -> { by (-LEAN_CAP to LEAN_CAP), more: [name], less: [name] }. */
export function leanToward(db, ids) {
  const out = new Map();
  const set = tuned(db);
  if (!ids.length || !KINDS.some((k) => Object.keys(set[k]).length)) return out;
  const rec = record(db);
  const strength = new Map(KINDS.flatMap((k) => Object.entries(set[k]).map(([name, lean]) => [`${k}|${name}`, (lean === 'more' ? 1 : -1) * (doubted(rec, k, name, lean) ? DOUBT : 1)])));
  for (const t of db.prepare("SELECT game_id, kind, name FROM game_tags WHERE kind IN ('genre', 'theme', 'developer') AND game_id IN (SELECT value FROM json_each(?))").iterate(JSON.stringify(ids))) {
    const s = strength.get(`${t.kind}|${t.name}`);
    if (!s) continue;
    const g = out.get(t.game_id) || { by: 0, more: [], less: [] };
    g.by += s;
    (s > 0 ? g.more : g.less).push(t.name);
    out.set(t.game_id, g);
  }
  for (const g of out.values()) g.by = Math.max(-1, Math.min(1, g.by)) * LEAN_CAP;
  return out;
}

/** What the library says: { games, rated, usual, genre, theme, developer: [{ name, games, minutes, rated, average }], tuned, doubts }. */
export function gameTaste(db) {
  const rec = record(db);
  const set = tuned(db);
  const list = (kind) => [...rec.all.values()].filter((x) => x.kind === kind && x.games >= (kind === 'developer' ? 2 : 1))
    .sort((a, b) => b.minutes - a.minutes || b.games - a.games || a.name.localeCompare(b.name)).slice(0, SHOWN)
    .map(({ name, games, minutes, rated, sum }) => ({ name, games, minutes, rated, average: rated ? Math.round((sum / rated) * 10) / 10 : null }));
  return {
    games: rec.games, rated: rec.rated, usual: rec.usual == null ? null : Math.round(rec.usual * 10) / 10,
    ...Object.fromEntries(KINDS.map((k) => [k, list(k)])),
    tuned: set,
    doubts: KINDS.flatMap((kind) => Object.entries(set[kind]).filter(([name, lean]) => doubted(rec, kind, name, lean)).map(([name, lean]) => ({ kind, name, lean }))),
  };
}

/** { kind, name, lean: less | same | more } | { clear: true } */
export function setGameTaste(db, settings, body) {
  if (body?.clear === true) { settings.set({ [TUNED]: null }); return { ok: true, tuned: tuned(db) }; }
  const { kind, name, lean } = body || {};
  if (!KINDS.includes(kind)) throw new HttpError(400, `kind must be one of ${KINDS.join(', ')}`);
  if (typeof name !== 'string' || !name.trim() || name.length > 160 || name === '__proto__') throw new HttpError(400, 'name is required');
  if (!['less', 'same', 'more'].includes(lean)) throw new HttpError(400, 'lean must be less, same or more');
  const now = tuned(db);
  const rest = Object.entries(now[kind]).filter(([n]) => n !== name);
  now[kind] = Object.fromEntries((lean === 'same' ? rest : [...rest, [name, lean]]).slice(-MOST));
  settings.set({ [TUNED]: now });
  return { ok: true, tuned: now };
}
