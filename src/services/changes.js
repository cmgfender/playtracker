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
import { timerTarget, reverseTimerMove } from './timer.js';
import { flushRollups } from './rollup.js';
import { reinferMany } from './inference.js';
import { DATE_FIELDS, datesInOrder, restampStatusDates } from './statusdates.js';
import { rememberSeparatePlays } from './platforms.js';
import { forgetAnswers, fulfilWishes } from './status.js';
const DATE_SET = new Set(DATE_FIELDS.map((c) => `"${c}" = ?`));

/** The tables a fix can touch: how each is keyed and how its rows are found for a set of games. */
const TABLES = [
  // only for a fix that folds accounts (accountmerge.js): first, so an undo puts the account back before its copies
  { name: 'accounts', pk: ['id'], by: 'accounts', col: 'id' },
  { name: 'games', pk: ['id'], by: 'games', col: 'id' },
  { name: 'entries', pk: ['id'], by: 'entries', col: 'id' },
  { name: 'sessions', pk: ['id'], by: 'entries', col: 'entry_id' },
  { name: 'game_meta', pk: ['game_id'], by: 'games', col: 'game_id' },
  { name: 'game_tags', pk: ['game_id', 'kind', 'name'], by: 'games', col: 'game_id' },
  { name: 'suggest_feedback', pk: ['game_id'], by: 'games', col: 'game_id' },
  // the day you rated a game, and the forecast first shown for it: kept with the rating they go with
  { name: 'rating_dates', pk: ['game_id'], by: 'games', col: 'game_id', quiet: true },
  { name: 'game_forecasts', pk: ['game_id'], by: 'games', col: 'game_id', quiet: true },
  { name: 'dismissed_duplicates', pk: ['key'], by: 'keys', col: 'key' },
  // only for fixes that can remove whole copies (deleting a game): what cascades with them
  { name: 'achievements', pk: ['id'], by: 'entries', col: 'entry_id', deep: true },
  { name: 'achievement_progress', pk: ['entry_id', 'ach_id'], by: 'entries', col: 'entry_id', deep: true },
  { name: 'snapshots', pk: ['id'], by: 'entries', col: 'entry_id', deep: true },
];
const ORDER = TABLES.map((t) => t.name);
// What makes a row the same row, not only the same id: SQLite hands the id of a deleted row with the
// highest id to the next row made, so a row a fix made (or removed) can be gone and its id now
// another row's (a game a sync added, a session of another game). An undo never touches that row.
const IDENTITY = {
  accounts: ['created_at'],
  games: ['created_at'],
  entries: ['account_id', 'ext_id', 'first_seen_at'],
  sessions: ['source', 'created_at'],
  rating_dates: ['rated_at'],
  game_forecasts: ['shown_at'],
  achievements: ['ach_id'],
  snapshots: ['taken_at'],
};
// Nothing else points at these rows by id, so one put back can take a new id when its own is taken.
const RENUMBERED = new Set(['sessions', 'achievements', 'snapshots']);
// A matching id establishes identity, not permission to erase edits made
// after an addition. Ignore bookkeeping and derived history, including
// updated_at, so reversing an edit makes the original Undo usable again.
const USER_FIELDS = {
  games: ['title', 'notes', 'favorite', 'rating', 'cover_url', 'status', 'hidden', 'merge_locked', 'have', 'have_via', 'paid', ...DATE_FIELDS],
  entries: ['game_id', 'title', 'platform', 'excluded', 'playtime_min', 'baseline_min', 'meta', 'hist'],
  sessions: ['entry_id', 'kind', 'minutes', 'started_at', 'ended_at', 'window_start', 'window_end', 'note'],
};
function protectEdits(t, saved, current) {
  const fields = USER_FIELDS[t.name];
  if (!fields || fields.every(col => !Object.hasOwn(saved, col) || sameCol(t, col, saved[col], current[col]))) return;
  const what = { games: 'game', entries: 'copy', sessions: 'session' }[t.name];
  throw Object.assign(new Error(`This ${what} has newer edits. Nothing was removed. Review those edits before trying Undo again.`), { status: 409 });
}
// totals that add up: what a fix moved is taken back as a difference when something changed them
// since (a sync added play, a later fix logged a session), so the later change is kept and the
// fix's own minutes still go
const ADDITIVE = { entries: new Set(['playtime_min', 'baseline_min']) };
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
  return { games, keys: new Set((scope.keys || []).map(String)), accounts: new Set((scope.accounts || []).map(Number).filter(Boolean)), deep: !!scope.deep };
}

/** Every row of the scope's tables, by table and key. */
function capture(db, scope) {
  const gameIds = [...scope.games];
  const entryIds = gameIds.length ? db.prepare(`SELECT id FROM entries WHERE game_id IN (${inList(gameIds.length)})`).all(...gameIds).map((r) => r.id) : [];
  // (a status date set lately is remembered with its game, see rememberStamp: it goes and comes back with that date)
  const stamps = gameIds.length ? db.prepare("SELECT key FROM dismissed_duplicates WHERE key >= 'stamp:' AND key < 'stamp;'").all().map((r) => r.key).filter((k) => scope.games.has(Number(k.split(':')[1]))) : [];
  const ids = { games: gameIds, entries: entryIds, keys: [...new Set([...scope.keys, ...stamps])], accounts: [...(scope.accounts || [])] };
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
  // Only a change involving multiple games can redirect the timer.
  return { rows: out, entries: entryIds, timer: gameIds.length > 1 ? timerTarget(db) : null };
}

// Dated history is worked out from what you set (hist.manual, the history total) and what the
// platforms said: its rows (sessions of source 'inferred') and the parts of hist it writes
// (inference, the saved rows of a confirmed estimate) are never put back as they were. An undo
// puts back what you set and dates the history again from it, so it can never leave rows that
// no longer add up (an older fix undone after a newer one, a re-dating since the fix).
const DERIVED_HIST = new Set(['inference', 'told_parts']);
const derived = (t, row) => t.name === 'sessions' && row.source === 'inferred';
/** hist as you set it: without what dating it wrote. */
function histInputs(json) {
  const h = JSON.parse(json || '{}');
  for (const k of DERIVED_HIST) delete h[k];
  if (h.manual) { const { chunks, undated, ...m } = h.manual; h.manual = m; }
  return h;
}
// Interpret old hours edits relative to the first Xbox counter that
// arrived later. Work on copies so Undo never rewrites the saved journal.
function withXboxHistory(row, covered) {
  const hist = JSON.parse(row.hist);
  if (hist.xbox_first_history) return row;
  hist.xbox_first_history = covered;
  if (hist.library_adjustment) {
    hist.library_adjustment -= covered;
    if (!hist.library_adjustment) delete hist.library_adjustment;
  } else {
    row = { ...row, playtime_min: row.playtime_min + covered, baseline_min: row.baseline_min + covered };
  }
  return { ...row, hist: JSON.stringify(hist) };
}
const sameCol = (t, col, x, y) => {
  if (x === y) return true;
  if (t.name === 'entries' && col === 'hist') return JSON.stringify(histInputs(x)) === JSON.stringify(histInputs(y));
  if (t.name === 'entries' && col === 'inferred_v') return true;
  return false;
};
const sameRow = (a, b, cols, t = null) => cols.every((c) => (t ? sameCol(t, c, a[c], b[c]) : a[c] === b[c]));

/** Only what the fix changed: rows changed (before and after), removed (before) and created (after). */
function diff(db, before, after, maxIds, scope, trustNew = false) {
  const out = {};
  for (const t of TABLES) {
    const B = before.rows[t.name]; const A = after.rows[t.name];
    if (!B && !A) continue;
    const cols = columns(db, t.name);
    const b = []; const a = [];
    for (const [k, row] of B || []) {
      if (derived(t, row)) continue;
      const now = A?.get(k);
      if (!now || derived(t, now)) b.push(row);
      // A quick rerating can leave rated_at unchanged. Keep that timestamp
      // as evidence of the score we saw even if both edits shared a tick.
      else if (!sameRow(row, now, cols, t) || (t.name === 'rating_dates' &&
        before.rows.games.get(k)?.rating !== after.rows.games.get(k)?.rating)) { b.push(row); a.push(now); }
    }
    for (const [k, row] of A || []) {
      // A real session restored over an estimate with the same ID is a
      // new row for Redo. Estimates themselves never enter the journal.
      if (derived(t, row) || (B?.has(k) && !derived(t, B.get(k)))) continue;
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
  const options = Object.fromEntries(db.prepare("SELECT key, value FROM settings WHERE key IN ('fixes_keep','fixes_days')").all().map(r => [r.key, Number(r.value)]));
  db.prepare('DELETE FROM changes WHERE id <= (SELECT id FROM changes ORDER BY id DESC LIMIT 1 OFFSET ?)').run(options.fixes_keep || KEEP);
  db.prepare('DELETE FROM changes WHERE at < ?').run(Date.now() - (options.fixes_days || KEEP_DAYS) * 86_400_000);
}

function save(db, { kind, label, scope, before, after, ids, m0, m1, reverts = null }) {
  const data = diff(db, before, after, ids, scope, kind === 'undo');
  if (before.timer && before.timer.timer_id === after.timer?.timer_id && before.timer.id !== after.timer.id) {
    data.timer_move = { before: before.timer, after: after.timer };
  }
  const effect = effectOf(m0, m1);
  const games = [...new Set([...scope.games, ...Object.keys(m1.games).map(Number)])];
  // SQLite would otherwise reuse id 1 when a restore empties Recent fixes.
  const r = db.prepare(`INSERT INTO changes(id, at, kind, label, game_ids, effect, data, reverts)
    VALUES (MAX(COALESCE((SELECT MAX(id) FROM changes), 0),
                COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE key='retired_change_id'), 0)) + 1,
            ?, ?, ?, ?, ?, ?, ?)`)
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
    // a fix that brings play back to a game on the wish list (a copy counted again, an undo) ends the wish
    fulfilWishes(db, { gameIds: [...sc.games] });
    // and play it moves to before a status you just set (a session's time corrected) dates that status
    restampStatusDates(db, { gameIds: sc.games });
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
    // a fix that brings play back to a game on the wish list (a copy counted again, an undo) ends the wish
    fulfilWishes(db, { gameIds: [...sc.games] });
    // and play it moves to before a status you just set (a session's time corrected) dates that status
    restampStatusDates(db, { gameIds: sc.games });
    const m1 = measure(db, sc.games);
    return { dry_run: true, kind: spec.kind, label: typeof spec.label === 'function' ? spec.label(result) : spec.label, effect: effectOf(m0, m1) };
  } finally {
    db.exec(`ROLLBACK TO ${sp}`);
    db.exec(`RELEASE ${sp}`);
    db._inTx = outer ? had : 0;
  }
}

const isReversal = row => row.kind === 'undo' && row.label.startsWith('Undid: ');
const rowArgs = (cols, row) => cols.map((c) => row[c] ?? null);

/**
 * A game or copy the fix removed may find its id taken: SQLite hands the highest one out again once its row is
 * gone, so the next game added has it. The removed one comes back under a new id then, and so does everything
 * of it in `data` (changed in place). Returns the games the fix is about, by their ids now.
 * A copy a sync made again (the same account and store id) is that copy: nothing is put beside it.
 */
function giveNewIds(db, data, gameIds) {
  const taken = (name, another) => {
    const { before = [], after = [] } = data[name] || {};
    const still = new Set(after.map((r) => r.id));
    const at = db.prepare(`SELECT * FROM ${name} WHERE id = ?`);
    const ids = new Map();
    let top = Math.max(db.prepare(`SELECT COALESCE(MAX(id), 0) n FROM ${name}`).get().n, ...before.map((r) => r.id));
    for (const row of before) {
      const now = !still.has(row.id) && at.get(row.id);
      if (now && another(row, now)) ids.set(row.id, ++top);
    }
    return ids;
  };
  const games = taken('games', (row, now) => now.created_at !== row.created_at);
  const entries = taken('entries', (row, now) => now.account_id !== row.account_id || now.ext_id !== row.ext_id);
  for (const t of TABLES) {
    for (const row of data[t.name]?.before || []) {
      if (t.name === 'games') row.id = games.get(row.id) ?? row.id;
      if (t.name === 'entries') row.id = entries.get(row.id) ?? row.id;
      if (row.game_id != null) row.game_id = games.get(row.game_id) ?? row.game_id;
      if (row.entry_id != null) row.entry_id = entries.get(row.entry_id) ?? row.entry_id;
      if (t.name === 'dismissed_duplicates') row.key = row.key.replace(/^stamp:(\d+):/, (all, id) => `stamp:${games.get(Number(id)) ?? id}:`);
    }
  }
  if (data.timer_move) {
    const target = data.timer_move.before;
    target.id = games.get(target.id) ?? target.id;
  }
  for (const id of games.values()) forgetAnswers(db, id);
  return gameIds.map((id) => games.get(id) ?? id);
}

/**
 * Take a fix back: the columns it changed go back to what they were unless something has changed
 * them since, rows it removed come back, rows it made go. Kept as a fix of its own (kind 'undo'),
 * so an undo can be undone too. Returns { ok, change, kept } (kept: values left as they are now,
 * because they changed after the fix).
 */
export function undoChange(db, id, { settings = null } = {}) {
  const c = db.prepare('SELECT * FROM changes WHERE id = ?').get(id);
  if (!c) throw Object.assign(new Error('That fix is no longer on record'), { status: 404 });
  if (c.kind === 'transfer_repair') throw Object.assign(new Error('Use the saved recovery copy to reverse this repair.'), { status:409 });
  if (c.undone_at) throw Object.assign(new Error('That fix was already undone'), { status: 409 });
  const data = JSON.parse(c.data);
  const gameIds = giveNewIds(db, data, JSON.parse(c.game_ids));
  // A sync may have adopted an imported session since the edit. Include
  // its current game in both snapshots so Redo can find the edit too.
  const moved = db.prepare("SELECT entry_id FROM sessions WHERE id=? AND source='import' AND created_at=? AND entry_id!=?");
  const entriesHere = new Set();
  for (const s of data.sessions?.after || []) {
    if (s.source !== 'import') continue;
    const live = moved.get(s.id, s.created_at, s.entry_id);
    if (live) entriesHere.add(live.entry_id);
  }
  // the rows put back may belong to games the fix removed: they are read (and their hours told) too
  const keys = (data.dismissed_duplicates?.before || []).concat(data.dismissed_duplicates?.after || []).map((r) => r.key);
  const deep = !!(data.achievements || data.snapshots);
  const accounts = [...(data.accounts?.before || []), ...(data.accounts?.after || [])].map((r) => r.id);
  let kept = 0;
  // (a rating's day left as it is goes with the rating, which is counted: never told twice)
  const leave = (t) => { if (!t.quiet) kept++; };
  // Reversals keep the journal kind 'undo'. A redo restores the
  // original label. The next reversal is an Undo again.
  const label = isReversal(c) ? c.label.slice('Undid: '.length) : `Undid: ${c.label}`;
  const out = correction(db, { kind: 'undo', label, scope: { games: gameIds, entries: entriesHere, keys, deep, accounts }, extraGames: () => gameIds }, () => {
    const tables = TABLES.filter((t) => data[t.name]);
    // (fixes kept before dated history was left out of the journal still carry its rows: never put back)
    const maps = new Map(tables.map((t) => [t.name, {
      b: new Map(data[t.name].before.filter((r) => !derived(t, r)).map((r) => [keyOf(t, r), r])),
      a: new Map(data[t.name].after.filter((r) => !derived(t, r)).map((r) => [keyOf(t, r), r])),
    }]));
    const cur = (t, row) => db.prepare(`SELECT * FROM ${t.name} WHERE ${t.pk.map((k) => `"${k}" = ?`).join(' AND ')}`).get(...t.pk.map((k) => row[k]));
    // the games the fix knew, as they were then: a game now under one of their ids that was made
    // later is another game, and nothing filed under its id is the fix's
    const knownGame = new Map();
    for (const r of [...(data.games?.before || []), ...(data.games?.after || [])]) knownGame.set(r.id, r.created_at);
    const otherGame = (gid) => {
      const g = db.prepare('SELECT created_at FROM games WHERE id = ?').get(gid);
      if (!g) return false;
      return knownGame.has(gid) ? knownGame.get(gid) !== g.created_at : g.created_at > c.at;
    };
    /** The row now under `row`'s key is the very row the fix left (not another that took its id since). */
    const sameThing = (t, row, now) => {
      if (!now) return false;
      for (const col of IDENTITY[t.name] || []) if ((now[col] ?? null) !== (row[col] ?? null)) return false;
      if (t.by === 'games' && t.name !== 'games' && otherGame(row.game_id)) return false;
      return true;
    };
    // A rating lives in two tables. Compare both halves before restoring, updating or
    // removing any dates. Different scores can share a clock tick, and someone can
    // change their mind and return to the very same score on another day.
    const keepRating = new Set();
    const dates = maps.get('rating_dates');
    const games = maps.get('games');
    if (games) {
      const read = db.prepare('SELECT rating, rated_at FROM games LEFT JOIN rating_dates ON games.id = rating_dates.game_id WHERE games.id = ?');
      for (const [key, made] of games.a) {
        const was = games.b.get(key);
        if (!was || was.rating === made.rating) continue;
        const live = read.get(made.id);
        if (!live) continue;
        // Older journals omitted a date that was unchanged. A rating
        // recorded after that journal was saved still belongs to the user.
        const sameDate = dates?.a.has(key) || dates?.b.has(key)
          ? live.rated_at === (dates.a.get(key)?.rated_at ?? null)
          : live.rated_at == null || live.rated_at <= c.at;
        if (live.rating === made.rating && sameDate) continue;
        keepRating.add(made.id);
        dates?.a.delete(key);
        dates?.b.delete(key);
      }
    }
    const touchedGames = new Set(gameIds);
    // A transfer creates a playthrough and debits a different copy. Reversing
    // either half alone duplicates or loses minutes. Check the whole journal
    // before mutating anything, including when redoing a previous undo.
    const entries = maps.get('entries');
    const transfer = entries && (c.kind === 'librarian' || c.kind === 'undo') &&
      [entries.a, entries.b].some(side => [...side].some(([k, row]) =>
        String(row.ext_id).startsWith('playthrough:') && !(side === entries.a ? entries.b : entries.a).has(k)));
    const counted = () => db.prepare('SELECT COALESCE(SUM(playtime_min),0) m FROM entries WHERE excluded=0').get().m;
    const initial = transfer ? counted() : 0;
    const conflict = () => { throw Object.assign(new Error('Undo the newer correction involving this play first.'), { status: 409 }); };
    if (transfer) {
      const lookup = db.prepare('SELECT * FROM entries WHERE id=?');
      for (const row of entries.a.values()) {
        const live = lookup.get(row.id);
        if (!live || !sameRow(row, live, ['account_id','first_seen_at','ext_id','game_id','playtime_min','baseline_min','excluded','hist'], { name:'entries' })) conflict();
      }
      for (const [k,row] of entries.b) if (!entries.a.has(k) && lookup.get(row.id)) conflict();
    }
    const adopted = new Set();
    const touchedEntries = new Set(); // copies whose sessions the undo changed, wherever they are now
    // the copies whose history is dated again at the end: every copy the fix touched
    const redate = new Set();
    for (const r of [...(data.entries?.before || []), ...(data.entries?.after || [])]) redate.add(r.id);
    for (const r of [...(data.sessions?.before || []), ...(data.sessions?.after || [])]) redate.add(r.entry_id);
    // a removed row whose key is now another row's (a sync made a new copy, a new game took the
    // id): that row is not the one removed, and nothing of the removed one goes onto it
    const blocked = { games: new Set(), entries: new Set() };
    const isBlocked = (t, row) => (t.by === 'entries' && t.name !== 'entries' && blocked.entries.has(row.entry_id))
      || (t.by === 'games' && t.name !== 'games' && blocked.games.has(row.game_id))
      || (t.name === 'entries' && blocked.games.has(row.game_id));
    // 1. rows the fix removed come back, parents first
    for (const t of tables) {
      const { b, a } = maps.get(t.name);
      const cols = columns(db, t.name);
      for (const [k, row] of b) {
        if (a.has(k)) continue;
        if (isBlocked(t, row)) { leave(t); if (t.name === 'entries') blocked.entries.add(row.id); continue; }
        let now = cur(t, row);
        if (t.name === 'sessions') {
          const parent = entries?.b.get(JSON.stringify([row.entry_id]));
          const live = parent && db.prepare('SELECT * FROM entries WHERE id=?').get(row.entry_id);
          if (parent && !sameThing({ name: 'entries' }, parent, live)) { kept++; continue; }
          // Rebuilding estimates after deletion can reuse this exact ID.
          // Reclaim only a derived row on the same verified copy. Its
          // history will be calculated again below, inside this transaction.
          if (parent && now?.source === 'inferred' && now.entry_id === row.entry_id) {
            db.prepare("DELETE FROM sessions WHERE id=? AND source='inferred' AND entry_id=?").run(now.id, row.entry_id);
            now = null;
          }
        }
        // Another row has its number now: it comes back under a new one, and that row stays.
        if (now && RENUMBERED.has(t.name) && !sameThing(t, row, now)) { row.id = null; now = null; }
        if (now) {
          if (t.name === 'entries' && (now.game_id !== row.game_id || now.first_seen_at !== row.first_seen_at || now.account_id !== row.account_id || now.ext_id !== row.ext_id)) { blocked.entries.add(row.id); redate.delete(row.id); kept++; }
          if (t.name === 'games' && now.created_at !== row.created_at) { blocked.games.add(row.id); kept++; }
          continue;
        }
        // the sync it came from may be gone since (its account, or an old one that changed nothing: sync/trim.js)
        if (row.sync_id != null && !db.prepare('SELECT 1 FROM syncs WHERE id = ?').get(row.sync_id)) row.sync_id = null;
        try { db.prepare(`INSERT INTO ${t.name}(${cols.map((x) => `"${x}"`).join(',')}) VALUES (${inList(cols.length)})`).run(...rowArgs(cols, row)); } catch { kept++; }
        touchedGames.add(t.name === 'games' ? row.id : row.game_id);
        if (t.name !== 'entries' && row.entry_id != null) touchedEntries.add(row.entry_id);
      }
    }
    // 2. what it changed goes back, column by column, where nothing has changed it since
    for (const t of tables) {
      const { b, a } = maps.get(t.name);
      const cols = columns(db, t.name);
      for (const [k, original] of b) {
        let was = original;
        let made = a.get(k);
        if (!made) continue;
        const now = cur(t, was);
        if (!now) { leave(t); continue; }
        if (isBlocked(t, was) || !sameThing(t, made, now)) { leave(t); continue; }
        if (t.name === 'sessions' && now.source === 'import' && now.entry_id !== made.entry_id && made.entry_id === was.entry_id) {
          adopted.add(now.entry_id);
          redate.add(now.entry_id);
        }
        if (t.name === 'entries' && now.platform === 'xbox' && was.baseline_min !== made.baseline_min) {
          const covered = JSON.parse(now.hist).xbox_first_history;
          if (covered && histInputs(was.hist).library_adjustment !== histInputs(made.hist).library_adjustment) {
            was = withXboxHistory(was, covered);
            made = withXboxHistory(made, covered);
          }
        }
        touchedGames.add(t.name === 'games' ? now.id : now.game_id);
        if (t.name !== 'entries' && now.entry_id != null) touchedEntries.add(now.entry_id);
        const sets = []; const args = [];
        for (const col of cols) {
          if (t.pk.includes(col) || sameCol(t, col, was[col], made[col])) continue;
          if (t.name === 'games' && (col === 'rating' || col === 'updated_at') && keepRating.has(now.id)) { kept++; continue; }
          if (t.name === 'entries' && col === 'hist') {
            // what you set in hist goes back part by part, where nothing has changed it since
            const W = histInputs(was.hist); const M = histInputs(made.hist); const N = JSON.parse(now.hist || '{}');
            let changed = false;
            for (const key of new Set([...Object.keys(W), ...Object.keys(M)])) {
              const w = JSON.stringify(W[key] ?? null); const m = JSON.stringify(M[key] ?? null);
              if (w === m) continue;
              // An hours fix changes both the counted minutes and the source offset.
              // Never revert only one side of that operation.
              if (key === 'library_adjustment' && (N[key] ?? 0) !== (M[key] ?? 0)) {
                throw Object.assign(new Error('Undo the newer hours correction first.'), { status: 409 });
              }
              // (what was said of single rows of the dated history goes back row by row: the others stay)
              if (key === 'left_out' || key === 'row_edits' || key === 'removed_rows') {
                const at = (list, x) => JSON.stringify((list || []).find((y) => y[0] === x[0] && y[1] === x[1]) ?? null);
                const differs = (x) => at(W[key], x) !== at(M[key], x);
                const list = (N[key] || []).filter((x) => !differs(x) || at(M[key], x) !== JSON.stringify(x));
                const later = list.filter(differs);
                kept += later.length;
                list.push(...(W[key] || []).filter((x) => differs(x) && !later.some((y) => y[0] === x[0] && y[1] === x[1])));
                if (list.length) N[key] = list; else delete N[key];
                changed = true;
                continue;
              }
              if (JSON.stringify(histInputs(JSON.stringify({ [key]: N[key] }))[key] ?? null) !== m) { kept++; continue; }
              if (W[key] === undefined) delete N[key]; else N[key] = W[key];
              changed = true;
            }
            if (changed) { sets.push('"hist" = ?'); args.push(JSON.stringify(N)); }
            continue;
          }
          // (a copy or session goes back only to a game or copy that is still here)
          const parent = col === 'game_id' ? 'games' : col === 'entry_id' && t.name !== 'entries' ? 'entries' : null;
          if (parent && now[col] === made[col] && was[col] != null && !db.prepare(`SELECT 1 FROM ${parent} WHERE id = ?`).get(was[col])) { kept++; continue; }
          if (now[col] === made[col]) { sets.push(`"${col}" = ?`); args.push(was[col] ?? null); }
          else if (ADDITIVE[t.name]?.has(col) && Number.isFinite(now[col]) && Number.isFinite(was[col]) && Number.isFinite(made[col])) {
            sets.push(`"${col}" = ?`); args.push(Math.max(0, now[col] + was[col] - made[col]));
          } else kept++;
        }
        // (history never above the total it is part of)
        if (t.name === 'entries' && sets.length) {
          const val = (col) => { const i = sets.indexOf(`"${col}" = ?`); return i >= 0 ? args[i] : now[col]; };
          const total = val('playtime_min'); const hist = val('baseline_min');
          if (Number.isFinite(total) && Number.isFinite(hist) && hist > total) {
            const i = sets.indexOf('"baseline_min" = ?');
            if (i >= 0) args[i] = total; else { sets.push('"baseline_min" = ?'); args.push(total); }
          }
        }
        // (a game's dates go back only where they keep their order with the dates it has now: a
        // date set since the fix stays, and the one that would land before or after it is kept)
        if (t.name === 'games' && sets.some((x) => DATE_SET.has(x))) {
          const d = Object.fromEntries(DATE_FIELDS.map((col) => [col, now[col] ?? null]));
          // all of them together first: the dates as they were before the fix are in order with
          // each other, and taking them one at a time against the fixed ones can drop a date that
          // only looks out of order next to a date the undo is about to clear (A-1)
          const whole = { ...d };
          for (let i = 0; i < sets.length; i++) if (DATE_SET.has(sets[i])) whole[sets[i].slice(1, sets[i].indexOf('"', 1))] = args[i];
          for (let i = 0; datesInOrder(whole) ? false : i < sets.length; i++) {
            if (!DATE_SET.has(sets[i])) continue;
            const col = sets[i].slice(1, sets[i].indexOf('"', 1));
            const keep = d[col];
            d[col] = args[i];
            if (!datesInOrder(d)) { d[col] = keep; sets.splice(i, 1); args.splice(i, 1); i--; kept++; }
          }
        }
        if (sets.length) db.prepare(`UPDATE ${t.name} SET ${sets.join(', ')} WHERE ${t.pk.map((x) => `"${x}" = ?`).join(' AND ')}`).run(...args, ...t.pk.map((x) => was[x]));
      }
    }
    // 3. rows it made go, children first. Anything still attached after those
    // deletions belongs to a later edit or report. Deleting its copy would cascade.
    const removedManual = [];
    const hasLaterData = db.prepare(`SELECT 1 WHERE
      EXISTS (SELECT 1 FROM sessions WHERE entry_id = ? AND source != 'inferred')
      OR EXISTS (SELECT 1 FROM achievements WHERE entry_id = ?)
      OR EXISTS (SELECT 1 FROM snapshots WHERE entry_id = ?)`);
    for (const t of [...tables].reverse()) {
      const { b, a } = maps.get(t.name);
      for (const [k, row] of a) {
        if (b.has(k)) continue;
        const now = cur(t, row);
        if (!now) continue;
        if (!sameThing(t, row, now)) { leave(t); continue; }
        if (t.name === 'entries' && hasLaterData.get(row.id, row.id, row.id)) {
          touchedEntries.add(row.id);
          kept++;
          continue;
        }
        if (t.name === 'games' && db.prepare('SELECT 1 FROM entries WHERE game_id = ?').get(row.id)) { kept++; continue; }
        // Inside the correction transaction so a conflict also rolls back
        // any children already removed from this game or another in the batch.
        // An older separation acquired its marker on open. Compare all
        // user edits against the same representation without changing the journal.
        if (c.kind === 'same_play' && t.name === 'entries' && JSON.parse(now.hist || '{}').separate_play) {
          row.hist = JSON.stringify({ ...JSON.parse(row.hist || '{}'), separate_play: true });
        }
        protectEdits(t, row, now);
        touchedGames.add(t.name === 'games' ? now.id : now.game_id);
        if (t.name !== 'entries' && now.entry_id != null) touchedEntries.add(now.entry_id);
        if (t.name === 'sessions' && now.source === 'manual') removedManual.push(now);
        db.prepare(`DELETE FROM ${t.name} WHERE ${t.pk.map((x) => `"${x}" = ?`).join(' AND ')}`).run(...t.pk.map((x) => row[x]));
      }
    }
    // every copy it touched adds up again: its total is its sessions and its history. A removed
    // session that could not come back (its id is another row's now) takes its minutes with it,
    // a session the copy holds counts. (A synced copy keeps the platform's total: minutes it says
    // were played that no session holds any more are history.)
    const sums = db.prepare("SELECT e.account_id, e.playtime_min, e.baseline_min, COALESCE((SELECT SUM(minutes) FROM sessions s WHERE s.entry_id = e.id AND s.source != 'inferred'), 0) m FROM entries e WHERE e.id = ?");
    // A later correction can have an earlier play date. Restoring the entry's
    // old timestamp alone would lose that date, or the date of a delayed report.
    const restoreDate = db.prepare(`UPDATE entries SET last_played_at = (
      SELECT MAX(played) FROM (
        SELECT COALESCE(ended_at, window_end) AS played FROM sessions WHERE entry_id = entries.id AND source = 'manual'
        UNION ALL SELECT json_extract(NULLIF(entries.meta, ''), '$.reported_last_played_at')
        UNION ALL SELECT entries.last_played_at WHERE entries.last_played_at IS NOT ?
      )
    ) WHERE id = ? AND platform = 'manual' AND account_id IS NULL`);
    for (const row of removedManual) restoreDate.run(row.ended_at ?? row.window_end, row.entry_id);
    const settle = new Set([...redate, ...touchedEntries]);
    for (const gid of touchedGames) if (gid != null) for (const r of db.prepare('SELECT id FROM entries WHERE game_id = ?').all(gid)) settle.add(r.id);
    for (const id of settle) {
      const e = id != null && sums.get(id);
      if (!e) continue;
      const gap = (e.playtime_min || 0) - (e.m + (e.baseline_min || 0));
      if (!gap) continue;
      // The platform total already includes this session. Undo changes
      // how much is dated, never the total reported by the account.
      if (adopted.has(id) && e.account_id != null) {
        if (e.m > e.playtime_min) throw Object.assign(new Error('Those session minutes no longer fit the account total. Review the session before trying Undo again.'), { status: 409 });
        db.prepare('UPDATE entries SET baseline_min = ? WHERE id = ?').run(e.playtime_min - e.m, id);
      } else if (gap < 0) db.prepare('UPDATE entries SET playtime_min = playtime_min - ? WHERE id = ?').run(gap, id);
      else if (e.account_id != null) {
        db.prepare('UPDATE entries SET baseline_min = baseline_min + ? WHERE id = ?').run(gap, id);
        redate.add(id);
      } else db.prepare('UPDATE entries SET playtime_min = playtime_min - ? WHERE id = ?').run(gap, id);
    }
    // a game the undo left with no copy at all (its copy was moved or deleted since) is gone too:
    // a game is its copies
    for (const gid of touchedGames) if (gid != null) db.prepare('DELETE FROM games WHERE id = ? AND NOT EXISTS (SELECT 1 FROM entries WHERE game_id = ?)').run(gid, gid);
    // 4. the history of every copy it touched is dated again from what is set now
    // (a copy with no history and no dated rows has nothing to date)
    const still = [...redate].filter((e) => e != null && db.prepare("SELECT 1 FROM entries WHERE id = ? AND (baseline_min > 0 OR EXISTS (SELECT 1 FROM sessions WHERE entry_id = entries.id AND source = 'inferred'))").get(e));
    if (still.length) reinferMany(db, still, { settings });
    // Redo may itself come from a version that didn't save the marker.
    if (data.entries) {
      const { b, a } = maps.get('entries');
      for (const [k, row] of b) {
        if (!a.has(k) && row.account_id == null && row.ext_id?.startsWith('import:')) { rememberSeparatePlays(db); break; }
      }
    }
    if (transfer) {
      const { before, after } = JSON.parse(c.effect).total;
      if (counted() - initial !== before - after) conflict();
    }
    if (data.timer_move) reverseTimerMove(db, data.timer_move);
    db.prepare('UPDATE changes SET undone_at = ? WHERE id = ?').run(Date.now(), id);
    return null;
  });
  db.prepare('UPDATE changes SET reverts = ? WHERE id = ?').run(id, out.change.id);
  return { ok: true, change: { ...out.change, redo:isReversal(out.change) }, kept };
}

// A legacy single transfer conserved time. Its undo must also conserve
// time. Only offer the inverse if both journal entries describe the same
// pair of copies and the original moved play was actually removed.
export function transferRepairs(db, id = null) {
  const rows = db.prepare(`SELECT u.id,u.at,u.effect,u.data,o.effect original,o.data moved
    FROM changes u JOIN changes o ON o.id=u.reverts
    WHERE u.kind='undo' AND u.undone_at IS NULL AND o.kind='librarian'
      AND json_extract(u.effect,'$.total.before') != json_extract(u.effect,'$.total.after')
      AND o.label LIKE 'Moved earlier play from %' AND (? IS NULL OR u.id=?)`).all(id,id);
  const result = [];
  for (const row of rows) {
    const effect = JSON.parse(row.effect), original = JSON.parse(row.original);
    const delta = effect.total.before - effect.total.after;
    if (!Number.isSafeInteger(delta) || !delta || original.total.before !== original.total.after) continue;
    const undo = JSON.parse(row.data), transfer = JSON.parse(row.moved);
    const a = transfer.entries, b = undo.entries;
    if (Object.keys(undo).length !== 1 || a?.before?.length !== 1 || a.after.length !== 2 ||
        b?.before?.length !== 2 || b.after.length !== 1) continue;
    const source = a.before[0], restored = b.after[0];
    const dest = a.after.find(e => e.id !== source.id);
    const removed = b.before.find(e => e.id === dest?.id);
    const debit = a.after.find(e => e.id === source.id);
    const prior = b.before.find(e => e.id === source.id);
    if (!dest || !removed || !debit || !prior || source.game_id === dest.game_id ||
        !sameRow(debit, prior, ['id','game_id','first_seen_at','ext_id','playtime_min','baseline_min','excluded','hist'], {name:'entries'}) ||
        source.playtime_min - debit.playtime_min !== dest.playtime_min || removed.excluded || dest.excluded ||
        removed.baseline_min !== removed.playtime_min || !String(dest.ext_id).startsWith('playthrough:') ||
        !sameRow(source, restored, ['id','game_id','first_seen_at','ext_id','playtime_min']) ||
        !sameRow(dest, removed, ['id','game_id','first_seen_at','ext_id']) ||
        removed.playtime_min - dest.playtime_min !== delta) continue;
    const ids = [source.game_id, dest.game_id];
    const current = db.prepare('SELECT id,title,created_at FROM games WHERE id IN (?,?)').all(...ids);
    const reused = current.length !== 2 || current.some(g => g.created_at > row.at) ||
      db.prepare('SELECT 1 FROM entries WHERE id=?').get(dest.id);
    const later = db.prepare('SELECT game_ids FROM changes WHERE id>?').all(row.id)
      .some(c => JSON.parse(c.game_ids).some(g => ids.includes(g)));
    const live = db.prepare('SELECT * FROM entries WHERE id=?').get(source.id);
    const blocked = !!reused || later || !live || !sameRow(live, restored,
      ['ext_id','game_id','first_seen_at','account_id','playtime_min','baseline_min','excluded','hist'], {name:'entries'});
    result.push({id:row.id, delta, blocked});
  }
  return result;
}

/** The fixes on record, newest first, each with the games it touched as they are now. */
export function listChanges(db, { limit = 50, before = null } = {}) {
  const rows = db.prepare(`SELECT id, at, kind, label, game_ids, effect, undone_at, reverts, length(data) > 2 AS undoable FROM changes ${before ? 'WHERE id < ?' : ''} ORDER BY id DESC LIMIT ?`)
    .all(...(before ? [before] : []), limit);
  const game = db.prepare('SELECT id, title, cover_url FROM games WHERE id = ?');
  const repairs = new Map(transferRepairs(db).map(r => [r.id,r]));
  return {
    items: rows.map((r) => ({
      id: r.id, at: r.at, kind: r.kind, label: r.label, effect: JSON.parse(r.effect || 'null'),
      undone_at: r.undone_at, reverts: r.reverts, ...(r.kind === 'undo' ? {redo:isReversal(r)} : {}), can_undo: !!r.undoable && !r.undone_at && r.kind !== 'transfer_repair' && !repairs.has(r.id),
      ...(repairs.has(r.id) ? {repair:repairs.get(r.id)} : {}),
      games: JSON.parse(r.game_ids).map((g) => game.get(g)).filter(Boolean),
    })),
    next: rows.length === limit ? rows.at(-1).id : null,
  };
}

export const CHANGE_DOC = '{ id, kind, label (what was done, in a sentence), effect: { total: { before, after } (minutes counted across the library), games: [{ id, title, before, after }] (each { minutes, copies, not_counted, charted (minutes in charts), sessions, hidden, years: { YYYY: charted minutes } } | null: the game did not exist) }, can_undo }';
export { ORDER as CHANGE_TABLES };
