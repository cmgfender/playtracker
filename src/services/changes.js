// =====================================================================
// Fixes you make, kept so any of them can be taken back, and previewed before they are made.
//
// Every correction (merge, split, move, count or not, delete, edit a session, set dates, rename,
// IGDB match, ...) runs through correction(): the rows of the games it touches are read before and
// after, and only what differs is kept in `changes`. Undo puts back the columns the fix changed,
// as long as nothing has changed them since (a sync that added play since is kept: it is not the
// fix's to take back), restores rows the fix removed and removes rows it created.
//
// dry_run: the fix is made inside a savepoint, measured (the hours of each game it touches and of
// the whole library, before and after) and rolled back, so a sheet can say what will happen before
// you press the button.
// =====================================================================
import { tx, inTx } from '../db.js';
import { flushRollups } from './rollup.js';

/** The tables a fix can touch: how each is keyed and how its rows are found for a set of games. */
const TABLES = [
  { name: 'games', pk: ['id'], by: 'games', col: 'id' },
  { name: 'entries', pk: ['id'], by: 'entries', col: 'id' },
  { name: 'sessions', pk: ['id'], by: 'entries', col: 'entry_id' },
  { name: 'game_meta', pk: ['game_id'], by: 'games', col: 'game_id' },
  { name: 'game_tags', pk: ['game_id', 'kind', 'name'], by: 'games', col: 'game_id' },
  { name: 'suggest_feedback', pk: ['game_id'], by: 'games', col: 'game_id' },
  { name: 'dismissed_duplicates', pk: ['key'], by: 'keys', col: 'key' },
  // only for fixes that can remove whole copies (deleting a game): what cascades with them
  { name: 'achievements', pk: ['id'], by: 'entries', col: 'entry_id', deep: true },
  { name: 'snapshots', pk: ['id'], by: 'entries', col: 'entry_id', deep: true },
];
const ORDER = TABLES.map((t) => t.name);
const KEEP = 200; // fixes kept (the newest), and none older than
const KEEP_DAYS = 120;

const colCache = new WeakMap();
function columns(db, table) {
  let m = colCache.get(db);
  if (!m) colCache.set(db, m = new Map());
  if (!m.has(table)) {
    // generated columns (sessions.sort_time) are read but never written
    const cols = db.prepare(`PRAGMA table_xinfo(${table})`).all().filter((c) => c.hidden === 0).map((c) => c.name);
    m.set(table, cols);
  }
  return m.get(table);
}

const keyOf = (t, row) => JSON.stringify(t.pk.map((k) => row[k]));
const inList = (n) => Array(n).fill('?').join(',');

/** The games a fix is about, widened from the copies, sessions and games it names. */
function resolveScope(db, scope) {
  const games = new Set((scope.games || []).map(Number).filter(Boolean));
  for (const id of scope.entries || []) {
    const g = db.prepare('SELECT game_id FROM entries WHERE id = ?').get(Number(id))?.game_id;
    if (g) games.add(g);
  }
  for (const id of scope.sessions || []) {
    const g = db.prepare('SELECT e.game_id FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.id = ?').get(Number(id))?.game_id;
    if (g) games.add(g);
  }
  return { games, keys: new Set((scope.keys || []).map(String)), deep: !!scope.deep };
}

/** Every row of the scope's tables, by table and key. */
function capture(db, scope) {
  const gameIds = [...scope.games];
  const entryIds = gameIds.length ? db.prepare(`SELECT id FROM entries WHERE game_id IN (${inList(gameIds.length)})`).all(...gameIds).map((r) => r.id) : [];
  const ids = { games: gameIds, entries: entryIds, keys: [...scope.keys] };
  const out = {};
  for (const t of TABLES) {
    if (t.deep && !scope.deep) continue;
    const list = ids[t.by];
    const rows = new Map();
    // in slices: SQLite's limit on bound values
    for (let i = 0; i < list.length; i += 500) {
      const part = list.slice(i, i + 500);
      const cols = columns(db, t.name);
      for (const r of db.prepare(`SELECT ${cols.map((c) => `"${c}"`).join(',')} FROM ${t.name} WHERE ${t.col} IN (${inList(part.length)})`).all(...part)) rows.set(keyOf(t, r), r);
    }
    out[t.name] = rows;
  }
  return { rows: out, entries: entryIds };
}

const sameRow = (a, b, cols) => cols.every((c) => a[c] === b[c]);

/** Only what the fix changed: rows changed (before and after), removed (before) and created (after). */
function diff(db, before, after, maxIds, scope, trustNew = false) {
  const out = {};
  for (const t of TABLES) {
    const B = before.rows[t.name]; const A = after.rows[t.name];
    if (!B && !A) continue;
    const cols = columns(db, t.name);
    const b = []; const a = [];
    for (const [k, row] of B || []) {
      const now = A?.get(k);
      if (!now) b.push(row);
      else if (!sameRow(row, now, cols)) { b.push(row); a.push(now); }
    }
    for (const [k, row] of A || []) {
      if (B?.has(k)) continue;
      // a row that was there before but outside what was read (a copy moved in from a game the fix
      // did not name) is not the fix's to remove: only rows made by it are
      // (an undo puts back rows with their old ids: every new row of it is its own)
      if (!trustNew && t.pk.length === 1 && t.pk[0] === 'id' && row.id <= (maxIds[t.name] || 0)) continue;
      if (!trustNew && t.by === 'games' && t.name !== 'games' && !scope.games.has(row.game_id) && row.game_id <= (maxIds.games || 0)) continue;
      a.push(row);
    }
    if (b.length || a.length) out[t.name] = { before: b, after: a };
  }
  return out;
}

function maxIds(db, deep) {
  const out = {};
  for (const t of TABLES) if (t.pk[0] === 'id' && t.pk.length === 1 && (!t.deep || deep)) out[t.name] = db.prepare(`SELECT COALESCE(MAX(id), 0) m FROM ${t.name}`).get().m;
  return out;
}

/** The hours a fix moves: each game it touches, and the library as a whole. */
function measure(db, gameIds) {
  const ids = [...gameIds];
  const total = db.prepare('SELECT COALESCE(SUM(playtime_min), 0) m FROM entries WHERE excluded = 0').get().m;
  const games = {};
  for (const id of ids) {
    const g = db.prepare('SELECT id, title, hidden FROM games WHERE id = ?').get(id);
    const e = db.prepare('SELECT COALESCE(SUM(CASE WHEN excluded = 0 THEN playtime_min END), 0) m, COUNT(*) n, COALESCE(SUM(excluded), 0) x FROM entries WHERE game_id = ?').get(id);
    // what the charts hold: tracked play and dated history (lifetime-only time is not charted)
    const charted = db.prepare('SELECT COALESCE(SUM(minutes), 0) m FROM play_days WHERE game_id = ? AND excluded = 0').get(id).m;
    const sessions = db.prepare("SELECT COUNT(*) n FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.game_id = ? AND s.kind = 'play' AND e.excluded = 0").get(id).n;
    // the charted hours by year: what a change of dates moves from one year to another
    const years = {};
    for (const r of db.prepare('SELECT substr(day, 1, 4) y, SUM(minutes) m FROM play_days WHERE game_id = ? AND excluded = 0 GROUP BY y').all(id)) if (Math.round(r.m)) years[r.y] = Math.round(r.m);
    games[id] = g ? { id, title: g.title, hidden: !!g.hidden, minutes: e.m, copies: e.n, not_counted: e.x, charted: Math.round(charted), sessions, years } : null;
  }
  return { total, games };
}

/** before / after of each game and of the library, as the API reports it. */
function effectOf(m0, m1) {
  const ids = [...new Set([...Object.keys(m0.games), ...Object.keys(m1.games)])].map(Number);
  const games = ids.map((id) => {
    const a = m0.games[id]; const b = m1.games[id];
    if (!a && !b) return null;
    return {
      id, title: (b || a).title,
      before: a ? { minutes: a.minutes, copies: a.copies, not_counted: a.not_counted, charted: a.charted, sessions: a.sessions, hidden: a.hidden, years: a.years } : null,
      after: b ? { minutes: b.minutes, copies: b.copies, not_counted: b.not_counted, charted: b.charted, sessions: b.sessions, hidden: b.hidden, years: b.years } : null,
    };
  }).filter(Boolean);
  return { total: { before: m0.total, after: m1.total }, games };
}

function afterScope(db, scope, before, extraGames) {
  const games = new Set(scope.games);
  // wherever the copies read before are now (a split or a move took them elsewhere)
  for (let i = 0; i < before.entries.length; i += 500) {
    const part = before.entries.slice(i, i + 500);
    for (const r of db.prepare(`SELECT DISTINCT game_id FROM entries WHERE id IN (${inList(part.length)})`).all(...part)) games.add(r.game_id);
  }
  for (const g of extraGames || []) if (g) games.add(Number(g));
  return { ...scope, games };
}

function prune(db) {
  db.prepare('DELETE FROM changes WHERE id <= (SELECT id FROM changes ORDER BY id DESC LIMIT 1 OFFSET ?)').run(KEEP);
  db.prepare('DELETE FROM changes WHERE at < ?').run(Date.now() - KEEP_DAYS * 86_400_000);
}

function save(db, { kind, label, scope, before, after, ids, m0, m1, reverts = null }) {
  const data = diff(db, before, after, ids, scope, kind === 'undo');
  const effect = effectOf(m0, m1);
  const games = [...new Set([...scope.games, ...Object.keys(m1.games).map(Number)])];
  const r = db.prepare('INSERT INTO changes(at, kind, label, game_ids, effect, data, reverts) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(Date.now(), kind, label, JSON.stringify(games), JSON.stringify(effect), JSON.stringify(data), reverts);
  prune(db);
  return { id: Number(r.lastInsertRowid), kind, label, effect, can_undo: Object.keys(data).length > 0 };
}

/**
 * Make a fix, kept so it can be undone (or, with dryRun, only measured).
 * spec: { kind, label, scope: { games?, entries?, sessions?, keys?, deep? }, dryRun?, extraGames?(result) }
 * Returns { result, change } (change: { id, kind, label, effect, can_undo }), or { dry_run: true, kind, label, effect }.
 */
export function correction(db, spec, fn) {
  const scope = resolveScope(db, spec.scope || {});
  if (spec.dryRun) return preview(db, spec, scope, fn);
  return tx(db, () => {
    flushRollups(db);
    const ids = maxIds(db, scope.deep);
    const before = capture(db, scope);
    const m0 = measure(db, scope.games);
    const result = fn();
    flushRollups(db);
    const sc = afterScope(db, scope, before, spec.extraGames?.(result));
    const after = capture(db, sc);
    const m1 = measure(db, sc.games);
    const change = save(db, { kind: spec.kind, label: typeof spec.label === 'function' ? spec.label(result) : spec.label, scope: sc, before, after, ids, m0, m1 });
    return { result, change };
  });
}

/** The same, for a fix that waits on the network (an IGDB match): read before, made, read after. */
export async function correctionAsync(db, spec, fn) {
  const scope = resolveScope(db, spec.scope || {});
  const ids = maxIds(db, scope.deep);
  const before = capture(db, scope);
  const m0 = measure(db, scope.games);
  const result = await fn();
  return tx(db, () => {
    flushRollups(db);
    const sc = afterScope(db, scope, before, spec.extraGames?.(result));
    const after = capture(db, sc);
    const m1 = measure(db, sc.games);
    const change = save(db, { kind: spec.kind, label: typeof spec.label === 'function' ? spec.label(result) : spec.label, scope: sc, before, after, ids, m0, m1 });
    return { result, change };
  });
}

function preview(db, spec, scope, fn) {
  const outer = inTx(db);
  const sp = `fix_preview_${Date.now()}`;
  db.exec(`SAVEPOINT ${sp}`);
  const had = db._inTx;
  db._inTx = 1; // tx() inside joins the savepoint (Node without db.isTransaction)
  try {
    flushRollups(db);
    const m0 = measure(db, scope.games);
    const before = { entries: scope.games.size ? db.prepare(`SELECT id FROM entries WHERE game_id IN (${inList(scope.games.size)})`).all(...scope.games).map((r) => r.id) : [] };
    const result = fn();
    flushRollups(db);
    const sc = afterScope(db, scope, before, spec.extraGames?.(result));
    const m1 = measure(db, sc.games);
    return { dry_run: true, kind: spec.kind, label: typeof spec.label === 'function' ? spec.label(result) : spec.label, effect: effectOf(m0, m1) };
  } finally {
    db.exec(`ROLLBACK TO ${sp}`);
    db.exec(`RELEASE ${sp}`);
    db._inTx = outer ? had : 0;
  }
}

const rowArgs = (cols, row) => cols.map((c) => row[c] ?? null);

/**
 * Take a fix back: the columns it changed go back to what they were unless something has changed
 * them since, rows it removed come back, rows it made go. Kept as a fix of its own (kind 'undo'),
 * so an undo can be undone too. Returns { ok, change, kept } (kept: values left as they are now,
 * because they changed after the fix).
 */
export function undoChange(db, id) {
  const c = db.prepare('SELECT * FROM changes WHERE id = ?').get(id);
  if (!c) throw Object.assign(new Error('That fix is no longer on record'), { status: 404 });
  if (c.undone_at) throw Object.assign(new Error('That fix was already undone'), { status: 409 });
  const data = JSON.parse(c.data);
  const gameIds = JSON.parse(c.game_ids);
  // the rows put back may belong to games the fix removed: they are read (and their hours told) too
  const keys = (data.dismissed_duplicates?.before || []).concat(data.dismissed_duplicates?.after || []).map((r) => r.key);
  const deep = !!(data.achievements || data.snapshots);
  let kept = 0;
  const label = c.kind === 'undo' ? c.label.replace(/^Undid: /, '') : `Undid: ${c.label}`;
  const out = correction(db, { kind: 'undo', label, scope: { games: gameIds, keys, deep }, extraGames: () => gameIds }, () => {
    const tables = TABLES.filter((t) => data[t.name]);
    const maps = new Map(tables.map((t) => [t.name, {
      b: new Map(data[t.name].before.map((r) => [keyOf(t, r), r])),
      a: new Map(data[t.name].after.map((r) => [keyOf(t, r), r])),
    }]));
    const cur = (t, row) => db.prepare(`SELECT * FROM ${t.name} WHERE ${t.pk.map((k) => `"${k}" = ?`).join(' AND ')}`).get(...t.pk.map((k) => row[k]));
    // 1. rows the fix removed come back, parents first
    for (const t of tables) {
      const { b, a } = maps.get(t.name);
      const cols = columns(db, t.name);
      for (const [k, row] of b) {
        if (a.has(k) || cur(t, row)) continue;
        try { db.prepare(`INSERT INTO ${t.name}(${cols.map((x) => `"${x}"`).join(',')}) VALUES (${inList(cols.length)})`).run(...rowArgs(cols, row)); } catch { kept++; }
      }
    }
    // 2. what it changed goes back, column by column, where nothing has changed it since
    for (const t of tables) {
      const { b, a } = maps.get(t.name);
      const cols = columns(db, t.name);
      for (const [k, was] of b) {
        const made = a.get(k);
        if (!made) continue;
        const now = cur(t, was);
        if (!now) { kept++; continue; }
        const sets = []; const args = [];
        for (const col of cols) {
          if (t.pk.includes(col) || was[col] === made[col]) continue;
          if (now[col] === made[col]) { sets.push(`"${col}" = ?`); args.push(was[col] ?? null); } else kept++;
        }
        if (sets.length) db.prepare(`UPDATE ${t.name} SET ${sets.join(', ')} WHERE ${t.pk.map((x) => `"${x}" = ?`).join(' AND ')}`).run(...args, ...t.pk.map((x) => was[x]));
      }
    }
    // 3. rows it made go, children first
    for (const t of [...tables].reverse()) {
      const { b, a } = maps.get(t.name);
      for (const [k, row] of a) {
        if (b.has(k) || !cur(t, row)) continue;
        if (t.name === 'games' && db.prepare('SELECT 1 FROM entries WHERE game_id = ?').get(row.id)) { kept++; continue; }
        db.prepare(`DELETE FROM ${t.name} WHERE ${t.pk.map((x) => `"${x}" = ?`).join(' AND ')}`).run(...t.pk.map((x) => row[x]));
      }
    }
    db.prepare('UPDATE changes SET undone_at = ? WHERE id = ?').run(Date.now(), id);
    return null;
  });
  db.prepare('UPDATE changes SET reverts = ? WHERE id = ?').run(id, out.change.id);
  return { ok: true, change: out.change, kept };
}

/** The fixes on record, newest first, each with the games it touched as they are now. */
export function listChanges(db, { limit = 50, before = null } = {}) {
  const rows = db.prepare(`SELECT id, at, kind, label, game_ids, effect, undone_at, reverts, length(data) > 2 AS undoable FROM changes ${before ? 'WHERE id < ?' : ''} ORDER BY id DESC LIMIT ?`)
    .all(...(before ? [before] : []), limit);
  const game = db.prepare('SELECT id, title, cover_url FROM games WHERE id = ?');
  return {
    items: rows.map((r) => ({
      id: r.id, at: r.at, kind: r.kind, label: r.label, effect: JSON.parse(r.effect || 'null'),
      undone_at: r.undone_at, reverts: r.reverts, can_undo: !!r.undoable && !r.undone_at,
      games: JSON.parse(r.game_ids).map((g) => game.get(g)).filter(Boolean),
    })),
    next: rows.length === limit ? rows.at(-1).id : null,
  };
}

export const CHANGE_DOC = '{ id, kind, label (what was done, in a sentence), effect: { total: { before, after } (minutes counted across the library), games: [{ id, title, before, after }] (each { minutes, copies, not_counted, charted (minutes in charts), sessions, hidden, years: { YYYY: charted minutes } } | null: the game did not exist) }, can_undo }';
export { ORDER as CHANGE_TABLES };
