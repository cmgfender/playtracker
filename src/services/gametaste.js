// "Your taste": what your library says you go for, by genre, theme and maker, how games feel (vibes.js), and a way to ask "What
// should I play?" for more or less of any of it, or for shorter, newer, better reviewed or lesser known
// games: what a choice usually comes down to. It lasts until you take it back (tonight.js is for one
// evening) and is about no game in particular (the picker's feedback is).
//
// It cannot break the picks. A lean moves a game by at most 8 of the 100 its score has, however many of
// its tags agree, so what you have time for, what you are playing and what you marked still decide. It
// counts half when your own ratings say the opposite. A dial set to "a lot" pulls twice as hard and may
// move a game by 12 of 100: still a nudge.
//
// "Never" is the one that is no nudge: a genre or theme you never want leaves its games out of the picks
// (suggest.js), since less of it can only move them down. A game you are playing stays, Keep going is
// untouched, and so is what you ask for in words. It is one tap to take back.
// Kept in one setting: { genre: { Puzzle: more | less | never }, theme: {}, developer: {}, vibe: { Cozy: more }, dial: { length: less }, firm: { length: true } }.
import { HttpError } from '../util.js';
import { LEAN_VIBES, FITS, vibeOf } from './vibes.js';
import { libraryTags } from './steamtags.js';

export const TUNED = 'suggest_taste';
export const LEAN_CAP = 0.08; // of a 0..1 score
export const LEAN_FAR = 0.12; // ... with a dial set to a lot
const FIRM = 2; // a lot: twice the pull
/** The kinds that can be ruled out. A maker can't: one studio makes very different games. */
export const NEVER = ['genre', 'theme'];
const DOUBT = 0.5;
const RATED = 3; // rated games before the ratings can contradict you
const APART = 0.5; // ... by this much of ten
const MOST = 60; // names of a kind
const SHOWN = 40;
const TAGS = ['genre', 'theme', 'developer'];
const KINDS = [...TAGS, 'vibe', 'dial'];
/** Per dial, what less and more ask for. Reviews have no less: nobody wants worse games. */
export const DIALS = {
  length: { less: 'shorter games', more: 'longer games' },
  age: { less: 'older games', more: 'newer games' },
  known: { less: 'hidden gems', more: 'well-known games' },
  praise: { more: 'well-reviewed games' },
};
const DIAL = 0.6; // beside 1 for a genre

const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
/** What you asked for: { genre, theme: { name: more | less | never }, developer: { name: more | less }, dial: { name: more | less }, firm: { dial: true } }. */
export function tuned(db) {
  let raw = {};
  try { raw = JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(TUNED)?.value || '{}'); } catch { /* unreadable: nothing asked */ }
  return clean(object(raw));
}
function clean(raw) {
  const set = Object.fromEntries(KINDS.map((k) => [k, Object.fromEntries(Object.entries(object(raw[k])).filter(([n, x]) => (k === 'dial' ? Object.hasOwn(DIALS, n) && Object.hasOwn(DIALS[n], x) : k === 'vibe' && !LEAN_VIBES.includes(n) ? false : x === 'more' || x === 'less' || (x === 'never' && NEVER.includes(k)))))]));
  // a lot only means something on a dial that is set
  set.firm = Object.fromEntries(Object.entries(object(raw.firm)).filter(([n, x]) => x === true && Object.hasOwn(set.dial, n)));
  return set;
}

/** The games a "never" leaves out of the picks: a Set of ids, or null when nothing is ruled out. */
export function ruledOut(db, set = tuned(db)) {
  const names = NEVER.flatMap((k) => Object.entries(set[k]).filter(([, lean]) => lean === 'never').map(([name]) => ({ kind: k, name })));
  if (!names.length) return null;
  return new Set(db.prepare('SELECT DISTINCT t.game_id id FROM game_tags t JOIN json_each(?) n ON t.kind = n.value ->> \'kind\' AND t.name = n.value ->> \'name\'').all(JSON.stringify(names)).map((x) => x.id));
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

const unit = (x) => Math.max(-1, Math.min(1, x));
/** Where a game stands on each dial, -1 to 1. One it has no facts for is left out, and nothing moves. */
function standing(m, middle) {
  const out = {};
  if (m.ttb > 0) out.length = unit(Math.log2(m.ttb / 720) / 1.5); // 12 hours is neither short nor long
  if (m.released != null && middle != null) out.age = unit((new Date(m.released).getUTCFullYear() - middle) / 8);
  if (m.score > 0 && m.votes > 0) {
    // few votes say little: pulled to an ordinary 75, as the picks read it
    out.praise = unit(((m.score - 75) / 15) * Math.sqrt(m.votes / (m.votes + 20)));
    out.known = unit((Math.log10(m.votes) - 2) / 0.7);
    if (out.known < 0 && m.score < 75) out.known = 0; // little known is no gem unless the few liked it
  }
  return out;
}

/** For each of these games, how far your taste settings move it: game id -> { by (-LEAN_CAP to LEAN_CAP), more: [name], less: [name], toward: [words], off: [words] }. */
export function leanToward(db, ids, set = tuned(db)) {
  if (!ids.length || !KINDS.some((k) => Object.keys(set[k]).length)) return new Map();
  const list = JSON.stringify(ids);
  const feels = Object.keys(set.vibe).length > 0;
  const facts = new Map(db.prepare('SELECT game_id id, release_date released, ttb_main ttb, rating score, rating_count votes, summary FROM game_meta WHERE game_id IN (SELECT value FROM json_each(?))').all(list).map((m) => [m.id, m]));
  const steam = feels ? libraryTags(db) : null;
  const games = new Map(ids.map((id) => [id, { ...facts.get(id), id, tags: {}, steam: steam?.get(id) }]));
  for (const t of db.prepare("SELECT game_id, kind, name FROM game_tags WHERE kind IN ('genre', 'theme', 'developer') AND game_id IN (SELECT value FROM json_each(?))").iterate(list)) (games.get(t.game_id).tags[t.kind] ??= []).push(t.name);
  return lean(db, [...games.values()], set);
}

/** The same for games given with their facts: [{ id, released, ttb, score, votes, summary, tags: { genre, theme, developer: [name] }, steam }]. */
export function lean(db, games, set) {
  const out = new Map();
  const move = (id) => { if (!out.has(id)) out.set(id, { by: 0, far: false, more: [], less: [], toward: [], off: [] }); return out.get(id); };
  const dials = Object.entries(set.dial);
  if (dials.length) {
    const years = games.filter((m) => m.released != null).map((m) => new Date(m.released).getUTCFullYear()).sort((a, b) => a - b);
    const middle = years.length ? years[years.length >> 1] : null; // newer and older are for this library
    for (const m of games) {
      const at = standing(m, middle);
      for (const [dial, lean] of dials) {
        const s = (at[dial] || 0) * (lean === 'more' ? 1 : -1);
        if (!s) continue;
        const g = move(m.id);
        const firm = set.firm[dial] === true;
        g.by += s * DIAL * (firm ? FIRM : 1);
        if (firm) g.far = true;
        if (Math.abs(s) >= 0.3) (s > 0 ? g.toward : g.off).push(DIALS[dial][lean]);
      }
    }
  }
  const rec = record(db);
  const strength = new Map(TAGS.flatMap((k) => Object.entries(set[k]).filter(([, lean]) => lean !== 'never').map(([name, lean]) => [`${k}|${name}`, (lean === 'more' ? 1 : -1) * (doubted(rec, k, name, lean) ? DOUBT : 1)])));
  const vibes = Object.entries(set.vibe);
  for (const m of games) {
    for (const kind of TAGS) for (const name of m.tags[kind] || []) {
      const s = strength.get(`${kind}|${name}`);
      if (!s) continue;
      const g = move(m.id);
      g.by += s;
      (s > 0 ? g.more : g.less).push(name);
    }
    // how it feels: by how well it fits, so a game that hardly does hardly moves
    for (const [name, way] of vibes) {
      const { fit } = vibeOf(name, { steam: m.steam, kinds: new Set([...(m.tags.genre || []), ...(m.tags.theme || [])]), summary: m.summary });
      if (fit < FITS / 2) continue;
      const g = move(m.id);
      g.by += fit * (way === 'more' ? 1 : -1);
      if (fit >= FITS) (way === 'more' ? g.more : g.less).push(name);
    }
  }
  for (const g of out.values()) { g.by = g.far ? Math.max(-LEAN_FAR, Math.min(LEAN_FAR, g.by * LEAN_CAP)) : unit(g.by) * LEAN_CAP; delete g.far; }
  return out;
}

/** What a game is, to ask for more or less of: { genre, theme, developer, vibe: [name] }, the clearest first. */
export function traits({ tags, steam, summary }) {
  const kinds = new Set([...(tags.genre || []), ...(tags.theme || [])]);
  return {
    ...Object.fromEntries(TAGS.map((k) => [k, (tags[k] || []).filter((n) => n !== 'Indie').slice(0, k === 'developer' ? 1 : 4)])),
    vibe: LEAN_VIBES.map((name) => [name, vibeOf(name, { steam, kinds, summary }).fit]).filter(([, fit]) => fit >= FITS).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name]) => name),
  };
}
export function traitsOf(db, id) {
  const tags = {};
  for (const t of db.prepare("SELECT kind, name FROM game_tags WHERE game_id = ? AND kind IN ('genre', 'theme', 'developer')").all(id)) (tags[t.kind] ??= []).push(t.name);
  return traits({ tags, steam: libraryTags(db).get(id), summary: db.prepare('SELECT summary FROM game_meta WHERE game_id = ?').get(id)?.summary });
}

/** What the library says: { games, rated, usual, genre, theme, developer: [{ name, games, minutes, rated, average }], vibe: [name] (all there are), tuned, doubts }. */
export function gameTaste(db) {
  const rec = record(db);
  const set = tuned(db);
  const list = (kind) => [...rec.all.values()].filter((x) => x.kind === kind && x.games >= (kind === 'developer' ? 2 : 1))
    .sort((a, b) => b.minutes - a.minutes || b.games - a.games || a.name.localeCompare(b.name)).slice(0, SHOWN)
    .map(({ name, games, minutes, rated, sum }) => ({ name, games, minutes, rated, average: rated ? Math.round((sum / rated) * 10) / 10 : null }));
  return {
    games: rec.games, rated: rec.rated, usual: rec.usual == null ? null : Math.round(rec.usual * 10) / 10,
    ...Object.fromEntries(TAGS.map((k) => [k, list(k)])),
    vibe: LEAN_VIBES,
    tuned: set,
    doubts: TAGS.flatMap((kind) => Object.entries(set[kind]).filter(([name, lean]) => lean !== 'never' && doubted(rec, kind, name, lean)).map(([name, lean]) => ({ kind, name, lean }))),
  };
}

/** { kind, name, lean: less | same | more, or never for a genre or theme } | { kind: dial, name, lean, firm?: true (a lot) } | { clear: true } */
export function setGameTaste(db, settings, body) {
  if (body?.clear === true) { settings.set({ [TUNED]: null }); return { ok: true, tuned: tuned(db) }; }
  const now = retuned(db, body);
  settings.set({ [TUNED]: now });
  return { ok: true, tuned: now };
}

/** What setGameTaste() would keep, kept nowhere: one change, or { changes: [...] } made together. */
export function retuned(db, body) {
  const list = Array.isArray(body?.changes) ? body.changes : [body];
  if (!list.length || list.length > MOST) throw new HttpError(400, `changes takes 1 to ${MOST}`);
  return list.reduce(change, tuned(db));
}
function change(now, body) {
  const { kind, name, lean, firm } = body || {};
  if (!KINDS.includes(kind)) throw new HttpError(400, `kind must be one of ${KINDS.join(', ')}`);
  if (typeof name !== 'string' || !name.trim() || name.length > 160 || name === '__proto__') throw new HttpError(400, 'name is required');
  if (!['less', 'same', 'more'].includes(lean) && !(lean === 'never' && NEVER.includes(kind))) throw new HttpError(400, 'lean must be less, same or more, or never for a genre or theme');
  if (firm !== undefined && (typeof firm !== 'boolean' || kind !== 'dial')) throw new HttpError(400, 'firm is true or false, on a dial');
  if (kind === 'dial' && !(Object.hasOwn(DIALS, name) && (lean === 'same' || Object.hasOwn(DIALS[name], lean)))) throw new HttpError(400, `dial must be one of ${Object.keys(DIALS).join(', ')}, and praise is same or more`);
  if (kind === 'vibe' && !LEAN_VIBES.includes(name)) throw new HttpError(400, `vibe must be one of ${LEAN_VIBES.join(', ')}`);
  const rest = Object.entries(now[kind]).filter(([n]) => n !== name);
  now[kind] = Object.fromEntries((lean === 'same' ? rest : [...rest, [name, lean]]).slice(-MOST));
  if (kind === 'dial') { delete now.firm[name]; if (firm === true && lean !== 'same') now.firm[name] = true; }
  return now;
}
