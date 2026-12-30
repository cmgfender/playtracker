// What the Library page can narrow and order games by that their own rows do not say: how long a game
// takes, how much of its achievements you have, when it came out. The rest is plain SQL in routes/games.js.
import { memo, unmarkedMemo } from './stats.js';
import { achievementLists } from './ach-totals.js';
import { catalogConflicts } from './catalog-conflicts.js';
import { copyPlatform } from './release-evidence.js';
import { copyConsoles, isConsole } from './legends/consoles.js';
import { PLAYED_ON } from './playedon.js';
import { HttpError } from '../util.js';

/** Lengths of a typical main story, in minutes: at least `from`, less than `to`. */
export const LENGTHS = { short: [1, 300], medium: [300, 900], long: [900, 2400], huge: [2400, Infinity] };
/** Your rating (1-10, two a star): good is 4 stars and up, fair 3 and 3½, poor less. */
export const RATED = { good: 'g.rating >= 8', fair: 'g.rating BETWEEN 6 AND 7', poor: 'g.rating < 6', none: 'g.rating IS NULL' };
/** How far a game's achievements are: every one, or 80% and more without being there. */
export const ACHIEVED = { all: (a) => a.unlocked >= a.total, nearly: (a) => a.unlocked < a.total && a.unlocked >= a.total * 0.8 };

/** The names of a comma list, each checked against `allowed`; [] for nothing asked. */
export function namesOf(value, what, allowed) {
  const names = String(value || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (names.some((n) => !Object.hasOwn(allowed, n))) throw new HttpError(400, `${what} must be one of ${Object.keys(allowed).join(', ')}`);
  return names;
}

/** released=1990s,2015: the condition for those decades and years on a game's first release, and its values. */
export function releasedIn(value) {
  const spans = String(value || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => {
    const m = /^(\d{4})(s?)$/.exec(x);
    if (!m || (m[2] && !x.endsWith('0s'))) throw new HttpError(400, 'released must be years or decades, like 2015 or 1990s');
    return [Date.UTC(Number(m[1]), 0), Date.UTC(Number(m[1]) + (m[2] ? 10 : 1), 0)];
  });
  return spans.length ? {
    sql: `g.id IN (SELECT game_id FROM game_meta WHERE ${spans.map(() => '(release_date >= ? AND release_date < ?)').join(' OR ')})`,
    values: spans.flat(),
  } : null;
}

/**
 * Minutes of a typical main story, by game id: only where IGDB knows it, and only where its game is the
 * one you played (a remake's hours say nothing of the original's).
 */
export const mainStories = (db) => unmarkedMemo(db, 'library-lengths', () => {
  const other = catalogConflicts(db);
  return new Map(db.prepare('SELECT game_id, ttb_main FROM game_meta WHERE ttb_main > 0').all().filter((r) => !other.has(r.game_id)).map((r) => [r.game_id, r.ttb_main]));
});

/**
 * Your best copy's achievements by game id: { unlocked, total, percent }. Copies are not added up: all of
 * them on Steam is all of them, whatever the Xbox copy says. entries: only these copies (a Set of ids).
 */
export function bestAchievements(db, entries = null) {
  const best = new Map();
  for (const a of achievementLists(db)) {
    if (a.excluded || !(a.total > 0) || (entries && !entries.has(a.entry_id))) continue;
    const had = best.get(a.game_id);
    if (!had || a.unlocked * had.total > had.unlocked * a.total) best.set(a.game_id, { unlocked: a.unlocked || 0, total: a.total });
  }
  // (99.6% is not 100%)
  for (const a of best.values()) a.percent = Math.floor((a.unlocked / a.total) * 100);
  return best;
}

/**
 * When each game was started, by game id: { on, guess }. The date you gave, else its first day of play. A day
 * from before tracking is a guess, and on is then only as exact as what it rests on (a year, a month or a day).
 * where: only these copies' play (a condition on an entry's id, with its values).
 */
export function startDays(db, where = '', values = []) {
  const read = () => db.prepare(`SELECT game_id, MIN(day) d, MIN(CASE WHEN estimated = 0 THEN day END) t
    FROM play_days WHERE excluded = 0 AND minutes > 0 ${where ? `AND entry_id IN (SELECT id FROM entries WHERE ${where})` : ''} GROUP BY game_id`).all(...values);
  const days = where ? read() : unmarkedMemo(db, 'library-first-days', read);
  const out = new Map(days.map((r) => [r.game_id, { on: r.d, guess: r.d !== r.t }]));
  for (const g of db.prepare('SELECT id, started_on FROM games WHERE started_on IS NOT NULL').all()) out.set(g.id, { on: g.started_on, guess: false });
  return out;
}
/** A date known to the year or the month too, as a number that sorts: 2016 before 2016-05 before 2016-05-03. */
export const dayNumber = (on) => { const [y, m = 0, d = 0] = on.split('-').map(Number); return y * 10_000 + m * 100 + d; };

/**
 * The consoles a copy says it is on: the one you typed, the one its platform names, or each one Xbox lists
 * for a title it has on several. A copy that names none (Steam, a PlayStation list with no format) has none:
 * nothing here is guessed.
 */
function copyOn(e) {
  const meta = JSON.parse(e.meta || '{}') || {};
  const one = copyPlatform(e, meta);
  if (isConsole(one)) return [one];
  return e.platform === 'xbox' && !meta.played_on && one === 'xbox' && meta.devices?.length ? copyConsoles('xbox', meta).keys : [];
}
/** The consoles of every game that has one, by game id: a Set of keys. Copies left out of the totals say nothing. */
export const gameSystems = (db) => unmarkedMemo(db, 'library-consoles', () => {
  const games = new Map();
  for (const e of db.prepare('SELECT game_id, platform, title, meta FROM entries WHERE excluded = 0').all()) {
    for (const key of copyOn(e)) { if (!games.has(e.game_id)) games.set(e.game_id, new Set()); games.get(e.game_id).add(key); }
  }
  return games;
});
/** console=x360,ps3: the keys asked for, each a console Vestigo knows. */
export function consolesIn(value) {
  const keys = String(value || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (keys.some((k) => !isConsole(k))) throw new HttpError(400, 'console must be consoles as GET /games/filters names them, like x360 or ps3');
  return keys;
}

/** The game ids whose value (a Map's) `keep` accepts, as the JSON list a query takes. */
export const idsWhere = (values, keep) => JSON.stringify([...values].filter(([, v]) => keep(v)).map(([id]) => id));

/** What there is to choose from, so a page offers no filter that can find nothing. Hidden games are left out. */
export const filterChoices = (db) => memo(db, 'library-filter-choices', () => {
  const shown = new Set(db.prepare('SELECT id FROM games WHERE hidden = 0').all().map((g) => g.id));
  const minutes = [...mainStories(db)].filter(([id]) => shown.has(id)).map(([, m]) => m);
  const systems = new Map();
  for (const [id, keys] of gameSystems(db)) if (shown.has(id)) for (const k of keys) systems.set(k, (systems.get(k) || 0) + 1);
  return {
    consoles: [...systems].map(([key, games]) => ({ console: key, name: PLAYED_ON[key] || key, games })).sort((a, b) => b.games - a.games || a.name.localeCompare(b.name)),
    length: Object.fromEntries(Object.entries(LENGTHS).map(([k, [from, to]]) => [k, minutes.filter((m) => m >= from && m < to).length])),
    released: db.prepare(`SELECT CAST(strftime('%Y', m.release_date / 1000, 'unixepoch') AS INTEGER) / 10 * 10 decade, COUNT(*) games
      FROM game_meta m JOIN games g ON g.id = m.game_id WHERE g.hidden = 0 AND m.release_date > 0 GROUP BY decade ORDER BY decade DESC`).all()
      .map((r) => ({ decade: `${r.decade}s`, games: r.games })),
    achievements: !!db.prepare('SELECT 1 FROM achievements LIMIT 1').get(),
    igdb_rating: !!db.prepare('SELECT 1 FROM game_meta WHERE rating > 0 LIMIT 1').get(),
  };
});
