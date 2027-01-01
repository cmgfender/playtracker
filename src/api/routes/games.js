// The dashboard summary, games, statuses and fixes (each kept so it can be undone; ?dry_run=true changes nothing).
import { createHash, randomUUID } from 'node:crypto';
import { tx } from '../../db.js';
import { parseAccount } from '../../services/sync.js';
import { computeStats, dataVersion, lifetime, memo, sessionMemo } from '../../services/stats.js';
import { manualEntry, mergeCandidate, mergeGames, cleanTitle } from '../../services/library.js';
import { normalizeTitle, closeTitles, givenTitle } from '../../services/titles.js';
import { gameAchievements } from '../../services/achievements.js';
import { cents, money, setSubscription, subscriptions, subKey } from '../../services/cost.js';
import { reviewsFor } from '../../services/steamreviews.js';
import { gameExpansions } from '../../services/expansions.js';
import { TAG_KIND_NAMES } from '../../services/insights.js';
import { undoChange, transferRepairs, listChanges, CHANGE_DOC } from '../../services/changes.js';
import { statusSuggestions, suggestKey } from '../../services/statussuggest.js';
import { markPlayingNow, hasPlay } from '../../services/status.js';
import { manualDestination, manualGame, dateTypedPlay } from '../../services/classics.js';
import { earliestLaunch } from '../../services/release-evidence.js';
import { EVER_FINISHED_SQL, compareDates, whenWords, checkDates, writeDates, stampStatusDate, gameDates, firstPlayPrecision, DATE_FIELDS, DATE_COL, STATUS_DATE, STATUS_GUIDE, GUIDE_NOTES, STAMP_DAYS } from '../../services/statusdates.js';
import { readPlaythrough, checkPlaythrough, insertPlaythrough } from '../../services/playthroughs.js';
import { LENGTHS, RATED, ACHIEVED, namesOf, releasedIn, mainStories, bestAchievements, gameSystems, consolesIn, idsWhere, startDays, dayNumber, filterChoices } from '../../services/library-filters.js';
import { assumedSql } from '../../services/assumed.js';
import { HttpError, recordId, routeId, toInt, wholeMinutes } from '../../util.js';
import { checkSelectedGame, SUGGESTED, STATUSES, HAVE, haveFields, publicAccount, ACH_SUMMARY_DOC, ACH_ITEM_DOC, estimatesParam, gameRow, editionInfo, dateHttp, recentFromDay, GAME_LIST, gameOrderSQL, gamesOf, playingLately, IS_PLAYED, GAME_SORTS, GAME_SORTS_REVERSED, sessionRow, COPIES, SESSION_SELECT, splitTags, flag, likeText, timeField, textField, MAX_URL, tooLong } from './common.js';
import { BRAND } from '../../brand.js';

// Fetch just the copies in this page and filter. Do not hydrate game detail
// (sessions, achievements, forecasts) for every search result.
function identifyGames(db,items,source='',values=[]) {
  if (!items.length) return items;
  const rows=db.prepare(`SELECT e.game_id,e.title,e.platform,e.account_id,e.excluded,e.meta,
      a.name account_name,m.igdb_id,m.release_date,m.locked
    FROM entries e LEFT JOIN accounts a ON a.id=e.account_id
    LEFT JOIN game_meta m ON m.game_id=e.game_id
    WHERE e.game_id IN (SELECT value FROM json_each(?))
    ${source ? `AND e.id IN (SELECT id FROM entries WHERE ${source})` : ''}
    ORDER BY e.id`).all(JSON.stringify(items.map(g=>g.id)),...values);
  const byGame=new Map();
  for (const e of rows) {
    if (!byGame.has(e.game_id)) byGame.set(e.game_id,[]);
    byGame.get(e.game_id).push(e);
  }
  return items.map(g=>{
    const copies=byGame.get(g.id) || [];
    return {...g,edition:editionInfo(copies,copies[0])};
  });
}

// A list put in order by something its rows do not show says it, so the order can be read: { fact: {…} }
const SORT_FACT = {
  finished: (g) => (g.finished_on ? { finished_on: g.finished_on } : null),
  released: (g) => (g.release_date ? { release_date: g.release_date } : null),
  igdb: (g) => (g.igdb_rating ? { igdb_rating: Math.round(g.igdb_rating) } : null),
};
function withFacts(db, items, sort, values) {
  if (!items.length) return items;
  if (sort === 'started') return items.map((g) => {
    const s = values.get(g.id);
    const on = s?.guess ? firstPlayPrecision(db, g.id, s.on) : s?.on;
    return on ? { ...g, fact: { started_on: on, ...(s.guess ? { guess: true } : {}) } } : g;
  });
  if (values) return items.map((g) => (values.has(g.id) ? { ...g, fact: sort === 'length' ? { length: values.get(g.id) } : { achievements: values.get(g.id) } } : g));
  if (!Object.hasOwn(SORT_FACT, sort)) return items;
  const rows = new Map(db.prepare(`SELECT g.id, COALESCE(g.beaten_on, g.completed_on) finished_on, m.release_date, m.rating igdb_rating
    FROM games g LEFT JOIN game_meta m ON m.game_id = g.id WHERE g.id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(items.map((g) => g.id))).map((g) => [g.id, SORT_FACT[sort](g)]));
  return items.map((g) => (rows.get(g.id) ? { ...g, fact: rows.get(g.id) } : g));
}
/** The start of the day a year ago: play before it is a while back. */
const yearAgo = () => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setFullYear(d.getFullYear() - 1); return d.getTime(); };

// A title picker follows Library's recent order, including manual sessions and ignoring excluded copies.
function pickerTitles(db, source, conditions, args, limit = -1) {
  const sql = gameOrderSQL(source, conditions, { title: true });
  return db.prepare(`${sql} ${conditions} ORDER BY ${GAME_SORTS.recent} LIMIT ?`).all(...args, limit)
    .map(({ id, title }) => ({ id, title }));
}

/** Registers this file's routes on r, in the order they have always had. */
/** cover_url: a web address (or inline image data), or nothing. Any other scheme (javascript:, file:)
 * is refused rather than put in every page's <img src> (WEB-6). */
function coverField(body) {
  const v = textField(body, 'cover_url', MAX_URL);
  if (v == null || v === '') return v;
  if (!/^(https?:\/\/|data:image\/)/i.test(v)) throw new HttpError(400, 'cover_url must start with http://, https:// or data:image/');
  return v;
}

export function register(r, app, ctx) {
  const { clamp, arr, db, settings, sync, dry, gameTitle, fix, FIX_Q, FIX_RET, getGame } = ctx;
  const { gameStats } = app;

  // ---------- dashboard ----------
  r.get('/api/v1/summary', () => {
    const weekStartsOn = settings.get('week_starts_on');
    // KPIs use tracked play only (never inflated by an import); the 30-day chart also
    // shows inferred history, flagged as estimated.
    const week = computeStats(db, { range: 'week', group: 'day', weekStartsOn, estimates: 'exclude' });
    const month = computeStats(db, { range: '30d', group: 'day', weekStartsOn, estimates: estimatesParam({}, settings) });
    const today = computeStats(db, { range: '1d', group: 'day', weekStartsOn, estimates: 'exclude' });
    const recent = db.prepare(`${SESSION_SELECT} WHERE s.kind = 'play' AND e.excluded = 0 ORDER BY s.sort_time DESC, s.id DESC LIMIT 12`).all().map(sessionRow);
    // (the library aggregate behind it is most of this call: kept until the next write)
    const nowPlaying = playingLately(db);
    const accounts = db.prepare('SELECT * FROM accounts ORDER BY id').all().map(parseAccount).map((a) => publicAccount(a, sync));
    const pending = db.prepare("SELECT COUNT(*) n FROM sessions WHERE kind = 'play' AND sort_time > ? AND created_at > ?").get(Date.now() - 30 * 86_400_000, Date.now() - 86_400_000).n;
    const errors24h = db.prepare("SELECT COUNT(*) n FROM logs WHERE level = 'error' AND time > ?").get(Date.now() - 86_400_000).n;
    return { lifetime: lifetime(db), today, week, month, recent_sessions: recent, now_playing: nowPlaying, playing_now: ctx.nowPlaying(), accounts, new_sessions_24h: pending, errors_24h: errors24h };
  }, { summary: 'Everything the dashboard needs in one call' });

  // ---------- games ----------
  // every title, small: the Add play sheet finds the game a sentence names ("2 hours of Hades last night")
  r.get('/api/v1/games/names', (c) => ({
    items: pickerTitles(db, '', 'WHERE g.hidden = 0', [recentFromDay()], c.query.limit == null ? -1 : Math.max(1, toInt(c.query.limit, 1))),
  }), { summary: 'Every game’s id and title, most recently played first (for naming a game in a sentence)', query: { limit: 'Optional maximum number of titles' }, returns: '{ items: [{ id, title }] }' });

  r.get('/api/v1/games/filters', () => filterChoices(db), {
    summary: 'What GET /games can be narrowed by in this library (hidden games left out)',
    returns: '{ consoles: [{ console, name, games }], length: { short, medium, long, huge } (games of each length), released: [{ decade: "1990s", games }], achievements: true when there are any, igdb_rating: true when there are any }',
  });

  r.get('/api/v1/games', (c) => {
    const q = c.query;
    const where = [];
    const args = [recentFromDay()];
    let close = '';
    if (q.status) { where.push(`g.status IN (${q.status.split(',').map(() => '?').join(',')})`); args.push(...q.status.split(',')); }
    if (q.favorite === 'true' || q.favorite === '1') where.push('g.favorite = 1');
    // have=subscription,borrowed | none (you have not said)
    if (q.have) {
      const said = q.have.split(',');
      const bad = said.find((h) => h !== 'none' && !HAVE.includes(h));
      if (bad !== undefined) throw new HttpError(400, `have must be one of ${HAVE.join(', ')} or none`);
      const named = said.filter((h) => h !== 'none');
      const parts = [];
      if (named.length) { parts.push(`g.have IN (${named.map(() => '?').join(',')})`); args.push(...named); }
      if (said.includes('none')) parts.push('g.have IS NULL');
      where.push(`(${parts.join(' OR ')})`);
    }
    if (q.hidden === 'only') where.push('g.hidden = 1');
    else if (q.hidden !== 'true' && q.hidden !== 'all') where.push('g.hidden = 0');
    const sources = [], values = [];
    if (q.platform) {
      const keys = q.platform.split(',');
      sources.push(`platform IN (${keys.map(() => '?').join(',')})`);
      values.push(...keys);
    }
    if (q.account_id) { sources.push('account_id = ?'); values.push(toInt(q.account_id)); }
    const source = q.scope === 'source' ? sources.join(' AND ') : '';
    if (source) args.unshift(...values);
    else if (sources.length) {
      for (const condition of sources) where.push(`g.id IN (SELECT game_id FROM entries WHERE ${condition})`);
      args.push(...values);
    }
    const played = source ? 'is_played' : IS_PLAYED;
    if (q.played === 'true') where.push(played);
    if (q.played === 'false') where.push(`NOT ${played}`);
    if (q.multi === 'true') where.push(source
      ? `g.id IN (SELECT game_id FROM entries e GROUP BY game_id HAVING ${COPIES} > 1)`
      : 'agg.entry_count > 1');
    if (q.recent === 'true') where.push('rec.recent_minutes > 0');
    // tag=genre:Shooter|genre:Indie|mode:Co-operative (IGDB metadata; | apart, as names hold commas):
    // any of the names of a kind, and every kind given
    const byKind = new Map();
    for (const t of splitTags(q.tag)) {
      const i = t.indexOf(':');
      if (i < 1 || !TAG_KIND_NAMES.includes(t.slice(0, i))) throw new HttpError(400, `tag must be kind:name, the kind one of ${TAG_KIND_NAMES.join(', ')}`);
      byKind.set(t.slice(0, i), [...(byKind.get(t.slice(0, i)) || []), t.slice(i + 1)]);
    }
    for (const [kind, list] of byKind) { where.push(`g.id IN (SELECT game_id FROM game_tags WHERE kind = ? AND name IN (${list.map(() => '?').join(',')}))`); args.push(kind, ...list); }
    // started and neither finished nor given up
    if (q.unfinished === 'true') where.push(`${played} AND NOT ${EVER_FINISHED_SQL('g')} AND g.status NOT IN ('dropped', 'wishlist')`);
    if (q.idle === 'true') { where.push('MAX(agg.last_session, agg.last_played_entry) BETWEEN 1 AND ?'); args.push(yearAgo() - 1); }
    const rated = namesOf(q.rated, 'rated', RATED);
    if (rated.length) where.push(`(${rated.map((k) => RATED[k]).join(' OR ')})`);
    const released = releasedIn(q.released);
    if (released) { where.push(released.sql); args.push(...released.values); }
    // (long lists of ids: the kept answers go by what was asked, not by the list)
    const lists = [];
    const length = namesOf(q.length, 'length', LENGTHS);
    if (length.length) { where.push('g.id IN (SELECT value FROM json_each(?))'); lists.push(idsWhere(mainStories(db), (m) => length.some((k) => m >= LENGTHS[k][0] && m < LENGTHS[k][1]))); }
    const achieved = namesOf(q.achievements, 'achievements', ACHIEVED);
    // (a source counts its own copies' achievements)
    const bestOf = () => bestAchievements(db, source ? new Set(db.prepare(`SELECT id FROM entries WHERE ${source}`).all(...values).map((e) => e.id)) : null);
    if (achieved.length) { where.push('g.id IN (SELECT value FROM json_each(?))'); lists.push(idsWhere(bestOf(), (a) => achieved.some((k) => ACHIEVED[k](a)))); }
    const consoles = consolesIn(q.console);
    if (consoles.length) { where.push('g.id IN (SELECT value FROM json_each(?))'); lists.push(idsWhere(gameSystems(db), (on) => consoles.some((k) => on.has(k)))); }
    const asked = [length, achieved, consoles];
    const filterKey = JSON.stringify([source, args, where, asked]);
    args.push(...lists);
    const clause = () => where.length ? `WHERE ${where.join(' AND ')}` : '';
    const keyFor = () => JSON.stringify([filterKey, q.q, close]);
    const count = (conditions, bindings) => memo(db, `games-count:${keyFor()}`, () => db.prepare(
      `SELECT COUNT(*) n, COALESCE(SUM(minutes), 0) m, COALESCE(MAX(minutes), 0) mx FROM (${gameOrderSQL(source, conditions)} ${conditions})`
    ).get(...bindings));
    if (q.q) {
      // also with spaces and marks left out on both sides: "majoras" finds "Majora’s Mask", "nier automata" finds "NieR:Automata"
      const squashed = normalizeTitle(q.q).replace(/ /g, '');
      const words = `(g.title LIKE ? ESCAPE '\\' OR g.norm_title LIKE ? ESCAPE '\\'${squashed.length >= 3 ? " OR REPLACE(g.norm_title, ' ', '') LIKE ? ESCAPE '\\'" : ''})`;
      const wordArgs = [likeText(q.q), likeText(normalizeTitle(q.q)), ...(squashed.length >= 3 ? [likeText(squashed)] : [])];
      // Decide whether to suggest alternatives and rank them within the same shelf.
      // Applying the filters after taking the closest 24 can discard every eligible game.
      if (q.close === 'true') {
        const filters = clause();
        const exact = filters ? `${filters} AND ${words}` : `WHERE ${words}`;
        if (!count(exact, [...args, ...wordArgs]).n) {
          const candidates = memo(db, `games-titles:${filterKey}`, () => pickerTitles(db, source, filters, args));
          const ids = closeTitles(q.q, candidates);
          if (ids.length) close = JSON.stringify(ids);
        }
      }
      if (close) { where.push('g.id IN (SELECT value FROM json_each(?))'); args.push(close); } else { where.push(words); args.push(...wordArgs); }
    }
    const back = q.reverse === 'true';
    const sorts = back ? GAME_SORTS_REVERSED : GAME_SORTS;
    const sortOf = (k) => (k != null && Object.hasOwn(sorts, String(k)) ? sorts[String(k)] : null);
    // Small pickers must find the original even after dozens of sequels.
    // Rank before pagination and keep explicit Library sorts unchanged.
    const match = q.sort === 'match' && q.q;
    const order = match && close ? '(SELECT key FROM json_each(?) WHERE value = g.id)' : match
      ? `CASE WHEN g.title = ? COLLATE NOCASE THEN 0 WHEN g.norm_title = ? THEN 1 WHEN REPLACE(g.norm_title, ' ', '') = ? THEN 2 ELSE 3 END, ${GAME_SORTS.recent}`
      : sortOf(q.sort) || (['length', 'achievements', 'started'].includes(q.sort) ? GAME_SORTS.recent : null) || sortOf(settings.get('default_library_sort')) || GAME_SORTS.recent;
    const rank = match && close ? [close] : match ? [q.q, normalizeTitle(q.q), normalizeTitle(q.q).replace(/ /g, '')] : [];
    const limit = Math.min(5000, Math.max(1, toInt(q.limit, 100)));
    const offset = clamp(q.offset, 0, 0, 1e9);
    const conditions = clause();
    const cacheKey = keyFor();
    const totals = count(conditions, args);
    const identify = q.identify === 'true';
    const items = memo(db, `games:${cacheKey}:${q.sort}:${back}:${order}:${limit}:${offset}:${identify}`, () => {
      // which games are on the page, in order, then what each of them shows
      const inOrder = db.prepare(`${gameOrderSQL(source, `${conditions} ${order}`)} ${conditions} ORDER BY ${order} LIMIT ? OFFSET ?`);
      const byValue = q.sort === 'length' ? mainStories(db) : q.sort === 'achievements' ? bestOf() : q.sort === 'started' ? startDays(db, source, source ? values : []) : null;
      let ids;
      if (byValue) {
        // shortest first, most achievements first, started last first; a game without a value last, whichever way round
        const of = (g) => { const v = byValue.get(g.id); return v == null ? null : q.sort === 'length' ? v : q.sort === 'started' ? -dayNumber(v.on) : -v.unlocked / v.total; };
        const way = back ? -1 : 1;
        const all = inOrder.all(...args, ...rank, -1, 0).map((g) => ({ id: g.id, v: of(g) }));
        all.sort((a, b) => (a.v == null) - (b.v == null) || (a.v - b.v) * way);
        ids = all.slice(offset, offset + limit).map((g) => g.id);
      } else ids = inOrder.all(...args, ...rank, limit, offset).map((g) => g.id);
      const page = withFacts(db, gamesOf(db, ids, source, source ? values : []), q.sort, byValue);
      // in order of its reviews, a game says what they are
      if (q.sort === 'reviews') { const said = reviewsFor(db, ids); for (const g of page) g.steam_reviews = said.get(g.id) ?? null; }
      return identify ? identifyGames(db,page,source,source ? values : []) : page;
    });
    // by title: where each letter starts. Titles are in order as SQLite's NOCASE has them: figures and signs, A to Z, then
    // everything else (É, Ō, 三), which comes last under "…"
    const letters = q.letters === 'true' && q.sort === 'title' ? memo(db, `games-letters:${cacheKey}:${back}`, () => {
      const rows = db.prepare(`SELECT CASE WHEN first < 'a' THEN '#' WHEN first <= 'z' THEN UPPER(first) ELSE '…' END letter, COUNT(*) n
        FROM (SELECT LOWER(SUBSTR(t.title, 1, 1)) first FROM (${gameOrderSQL(source, conditions)} ${conditions}) o JOIN games t ON t.id = o.id) GROUP BY letter`).all(...args);
      const place = (l) => (l === '#' ? 0 : l === '…' ? 27 : l.charCodeAt(0) - 64);
      rows.sort((a, b) => (place(a.letter) - place(b.letter)) * (back ? -1 : 1));
      let from = 0;
      return rows.map(({ letter, n }) => { const at = { letter, offset: from }; from += n; return at; });
    }) : null;
    return { total: totals.n, total_minutes: totals.m, max_minutes: totals.mx, limit, offset, items, ...(letters ? { letters } : {}), ...(close ? { close: true } : {}), ...(source ? { scope: 'source' } : {}) };
  }, { summary: 'List / search the library (paginated)', query: { q: 'search', close: 'true: when no title has those words, the closest names instead (a slip, or initials); the answer then says close: true', identify:'true includes release years and matching account names', scope: 'source limits playtime and activity to copies matching both platform and account_id. Omit for whole games.', platform: 'steam,xbox,psn,…', status: 'comma list', sort: 'recent|playtime|title|added|rating|trending|released (IGDB release date)|finished (your finish date)|started (the start date you gave, else the first day of play)|length (typical main story, shortest first)|achievements (best copy, most first)|igdb (IGDB rating)|reviews (Steam’s players, best first; each game then has steam_reviews)|match (exact title first when searching). released, finished, started, length, achievements and igdb give each game a fact with what they go by (started: guess = true where that day is from before tracking)', reverse: 'true = the other way round; games without the thing sorted by stay last', letters: 'true with sort=title adds letters: [{ letter, offset }], where each starts in the whole list (# figures and signs, … anything past Z)', tag: 'kind:name[|kind:name…] (IGDB metadata, e.g. genre:Shooter|genre:Indie; a | or \\ inside a name is written \\| or \\\\): any name of a kind, every kind', played: 'true|false (includes playthroughs, play dates, played statuses and unlocked achievements even without minutes)', favorite: 'true', have: 'bought|subscription|borrowed|disc|none (not said), comma list', hidden: 'true|only', multi: 'true = only games with several entries', recent: 'true = played in the last 14 days', idle: 'true = last played more than a year ago', unfinished: 'true = played, not finished, dropped or a wish', length: 'short (under 5 h)|medium (5-15 h)|long (15-40 h)|huge (40 h and more) by IGDB’s typical main story, comma list', console: 'x360|ps3|…, comma list: a copy on any of them (a title Xbox lists for several is on each)', released: '1990s|2015, comma list (IGDB)', rated: 'good (4 stars and up)|fair (3 to 3.5)|poor (less)|none, comma list', achievements: 'all|nearly (80% and more), comma list', limit: 'max 5000 (default 100)', offset: '' } });

  // ---------- fixes: each kept so it can be undone; ?dry_run=true measures it and changes nothing ----------

  r.post('/api/v1/games', (c) => {
    const title = givenTitle(c.body.title);
    if (!title) throw new HttpError(400, 'title is required');
    tooLong(title);
    const coverUrl = coverField(c.body);
    // where it was played (a console without an account here: "Nintendo 64")
    const playedOn = textField(c.body, 'played_on')?.trim().slice(0, 60) || null;
    // the hours played before it was added, and roughly when: dated like a platform's history
    let past = null;
    if (c.body.history != null) {
      const x = c.body.history;
      if (typeof x !== 'object' || Array.isArray(x)) throw new HttpError(400, 'history must be { minutes, first_played_at?, last_played_at?, coarse? }');
      const minutes = wholeMinutes(x.minutes, 'history.minutes');
      if (minutes > 10_000_000) throw new HttpError(400, 'history.minutes must be a whole number of minutes, 0 or more');
      const start = timeField(x, 'first_played_at');
      const end = timeField(x, 'last_played_at');
      if (start && end && end < start) throw new HttpError(400, 'history.last_played_at must be after history.first_played_at');
      if (x.year!=null && (start || end)) throw new HttpError(400,'Choose a year or specific dates.');
      if (minutes > 0) past = { minutes, start, end, year:x.year, coarse: x.coarse === true };
    }
    const now = Date.now();
    const review = c.body.if_exists === 'review';
    if (c.body.if_exists != null && !review) throw new HttpError(400,'Unknown matching option.');
    if (review && c.body.igdb_id!=null && (!Number.isSafeInteger(c.body.igdb_id) || c.body.igdb_id<1))
      throw new HttpError(400,'Choose a valid game from the search results.');
    // Review at the point of saving, including if search is still in flight.
    // No write, change log or subsequent metadata update belongs to a match.
    const dest = !review && c.body.merge === false ? {title,separate:c.body.separate_system===true}
      : manualDestination(db,title,playedOn,c.body.igdb_id,{review});
    if (dest.matches) {
      const rows=db.prepare(GAME_LIST+' WHERE g.id IN (SELECT value FROM json_each(?)) ORDER BY g.id')
        .all(recentFromDay(),JSON.stringify(dest.matches)).map(gameRow);
      return {matches:identifyGames(db,rows)};
    }
    // Existing API clients use dated history for an additional playthrough
    // under one game. It inserts a new entry and never relabels a session.
    // The Add a Game form explicitly asks for a distinct system copy.
    if (!review && dest.separate && (past?.start || past?.end) && !c.body.separate_system && !c.body.igdb_id) {
      const grouped=mergeCandidate(db,title);
      if (grouped) dest.target=grouped;
    }
    const target = dest.target;
    if (target && !dry(c) && !past && !playedOn && !coverUrl && !c.body.igdb_id &&
        (!c.body.status || c.body.status==='unset')) return getGame(target.id);
    if (target && !dest.joins && c.body.separate_system===true) {
      // Older Add game forms submit status=unset even when nothing was edited.
      if (!past && !coverUrl && !c.body.igdb_id && (!c.body.status || c.body.status==='unset')) return getGame(target.id);
      throw new HttpError(409,'This game is already in your library. Open it to add play, or choose a different system.');
    }
    return fix(c, { kind: 'add_game', label: `Added ${cleanTitle(title)}`, scope: { games: target ? [target.id] : [] }, extraGames: (gid) => [gid] }, () => tx(db, () => {
      const gid = manualGame(db,dest,coverUrl,now);
      if (past) {
        // the hours played before: a playthrough of their own, never folded into another one's dates (B1)
        const p = readPlaythrough(db, gid, { platform: playedOn, year:past.year, first_played_at: past.start, last_played_at: past.end, coarse: past.coarse, minutes: past.minutes, separate: true }, { now });
        dateTypedPlay(p,title,past,now);
        if (c.body.separate_system===true && !dest.joins) p.separate_system=true;
        checkPlaythrough(db, gid, p);
        // a status that dates itself (Beaten, Completed, Dropped) is dated by the end of that play,
        // as a typed playthrough is ("beat it in 2004")
        if (STATUS_DATE[c.body.status]) p.status = c.body.status;
        insertPlaythrough(db, gid, p, { now, settings: settings.all(), statuses: STATUSES });
      } else {
        const e = manualEntry(db, gid, now, { system: playedOn });
        if (playedOn) db.prepare("UPDATE entries SET meta = json_set(COALESCE(NULLIF(meta, ''), '{}'), '$.played_on', ?) WHERE id = ?").run(playedOn, e.id);
      }
      // (hours played before are no wish: the wish list is for games you don't have)
      // (another console's play never takes back that you beat it)
      const result = dest.joins && ['beaten','completed'].includes(db.prepare('SELECT status FROM games WHERE id = ?').get(gid).status);
      if (c.body.status && !result && !(target && c.body.status==='unset') && STATUSES.includes(c.body.status) && !(past && c.body.status === 'wishlist')) db.prepare('UPDATE games SET status = ? WHERE id = ?').run(c.body.status, gid);
      if (c.body.status === 'playing') markPlayingNow(db, gid, now);
      return gid;
    }), (gid, change) => ({ ...getGame(gid), change }));
  }, {
    query: FIX_Q,
    summary: 'Add a game manually (Switch, retro, …)',
    body: '{ title, cover_url?, status?, merge?, if_exists? ("review" returns matching games without writing), separate_system?, played_on? (where: "Nintendo 64"), history?: { minutes (played before adding it), year? or first_played_at?, last_played_at?, coarse? (a period: spread evenly) } }',
  });


  r.get('/api/v1/changes', (c) => listChanges(db, { limit: clamp(c.query.limit, 50, 1, 200), before: toInt(c.query.before) }), {
    summary: 'The fixes you made, newest first (merges, splits, copies counted or not, deleted games, edited sessions, dates, renames, IGDB matches), each undoable',
    query: { limit: '1..200 (default 50)', before: 'id: older fixes than this (next)' },
    returns: '{ items: [{ id, at, kind, label, effect, can_undo, undone_at, reverts (an undo: the fix it took back), games: [{ id, title, cover_url }] }], next }',
  });
  let pendingRepair;
  r.post('/api/v1/changes/:id/undo', async c => {
    const id = routeId(c.params.id);
    if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(404,'That fix is no longer on record');
    const repair = transferRepairs(db,id)[0];
    if (!repair) {
      if (c.body?.repair || dry(c)) throw new HttpError(409,'Refresh Recent fixes before continuing.');
      // (the estimates the fix took along come back with it; any other left out of step follow)
      const undone = undoChange(db,id,{settings:settings.all()});
      ctx.assumeInStep();
      return undone;
    }
    if (repair.blocked) throw new HttpError(409,'Later changes affect this transfer. Compare restore points first.');
    const total = db.prepare('SELECT COALESCE(SUM(playtime_min),0) m FROM entries WHERE excluded=0').get().m;
    const version = dataVersion(db);
    if (dry(c)) {
      pendingRepair = {id, version, token:randomUUID(), until:Date.now()+300000};
      return {before:total,after:total+repair.delta,version:pendingRepair.token};
    }
    const stale = () => { throw new HttpError(409,'Preview the transfer repair again.'); };
    if (!pendingRepair || pendingRepair.id !== id || pendingRepair.version !== version ||
        pendingRepair.until < Date.now() || c.body?.repair !== pendingRepair.token) stale();
    pendingRepair = null;
    let safety;
    try { safety = await app.backups.beforeRestore(); }
    catch { throw new HttpError(409,'Could not save the recovery copy. No repair was made.'); }
    return tx(db, () => {
      if (!safety || version !== dataVersion(db)) stale();
      const out = undoChange(db,id,{settings:settings.all()});
      const amounts = out.change.effect.total;
      if (out.kept || amounts.before !== total || amounts.after !== total + repair.delta) stale();
      // Reversing this repair would reinstate the known accounting error.
      const label = 'Repaired the earlier transfer undo · ' + safety;
      db.prepare("UPDATE changes SET kind='transfer_repair',label=? WHERE id=?").run(label,out.change.id);
      return {...out,safety,change:{...out.change,kind:'transfer_repair',label,can_undo:false}};
    });
  }, {
    query: {dry_run:'For a flagged transfer repair, preview the totals and return a five-minute confirmation token'},
    body: '{ repair?: token from the transfer repair preview }',
    summary: 'Take a fix back. What changed since (new play from a sync) is kept. The undo is a fix of its own: undo it to make the fix again',
    returns: `{ ok, kept (values left as they are now: they changed after the fix), change: ${CHANGE_DOC} }`,
  });

  // Include sessions outside the detail page's 300-row window. A note or
  // time edit can change a session without changing its parent entry.
  const deleteVersion = id => {
    const entries = db.prepare('SELECT * FROM entries WHERE game_id = ? ORDER BY id').all(id);
    const hash = createHash('sha256').update(JSON.stringify([
      db.prepare('SELECT * FROM games WHERE id = ?').get(id), entries,
      db.prepare('SELECT igdb_id, locked FROM game_meta WHERE game_id = ?').get(id),
    ]));
    // Bound memory on the embedded bridge, which materializes iterators. (Joined in SQLite: an object
    // for every session of a game played for years took longer than the rest of its page.)
    const columns = db.prepare("SELECT name FROM pragma_table_info('sessions')").all().map((x) => `"${x.name}"`).join(', ');
    const sessions = db.prepare(`SELECT COUNT(*) n, MAX(id) last, json_group_array(json_array(${columns})) rows FROM (
      SELECT * FROM sessions WHERE entry_id = ? AND id > ? ORDER BY id LIMIT 250)`);
    for (const entry of entries) {
      // (kept until a session changes: a status or a note of the game is no reason to read them all again)
      hash.update(sessionMemo(db, `sessions-version:${entry.id}`, () => {
        const own = createHash('sha256');
        let cursor = Number.MIN_SAFE_INTEGER;
        for (;;) {
          const part = sessions.get(entry.id, cursor);
          if (part.n) own.update(part.rows);
          if (part.n < 250) return own.digest('hex');
          cursor = part.last;
        }
      }));
    }
    return hash.digest('hex');
  };

  r.get('/api/v1/games/:id', (c) => {
    const { story = null, ...game } = getGame(routeId(c.params.id), { withStory: true });
    // sessions=n: the newest n only (the TV draws 8); 300 at most, as always
    const sessionLimit = clamp(c.query.sessions, 300, 0, 300);
    // (which ones, from the index alone; then those and no others are read whole)
    const sessions = db.prepare(`${SESSION_SELECT} WHERE s.id IN (SELECT n.id FROM sessions n INDEXED BY sessions_entry_kind_time WHERE n.entry_id IN (SELECT id FROM entries WHERE game_id = ?) AND n.kind IN ('play', 'baseline')
      ORDER BY n.sort_time DESC, n.id DESC LIMIT ?) ORDER BY s.sort_time DESC, s.id DESC`).all(game.id, sessionLimit).map(sessionRow);
    const stats = computeStats(db, { range: 'all', gameId: game.id, group: 'month', weekStartsOn: settings.get('week_starts_on'), topLimit: 1 });
    return { ...game, delete_version: deleteVersion(game.id), sessions, sessions_truncated: game.summary && game.summary.sessions > sessionLimit, series: stats.series, weekday: stats.weekday, story };
  }, {
    summary: 'Game detail with entries, latest 300 sessions, monthly history, achievement summaries',
    query: { sessions: '0..300: how many of the newest sessions to send (default 300)' },
    returns: `The game (as in GET /games) plus entries[] (each with history and achievements), achievements (the game's counted entries together: counts add up, completed when any entry is), summary, sessions, series, weekday. story: { standing: { rank, of (its place among the games you played, by hours), share (% of all your time), years: [{ year, rank, of, minutes }] (the years it was among your ten most played), platform: { id, rank, of } | null, series: { id, name, rank, of, share } | null }, span: { first_day, last_day, first_estimated, days, months, years, busiest: { key, minutes } | null }, chapters: [{ id, title, parts }] (told like a legend's) } | null (a game only on the wish list). achievements: ${ACH_SUMMARY_DOC}. The full list: GET /games/{id}/achievements.`,
  });

  r.get('/api/v1/games/:id/achievements', (c) => {
    const id = routeId(c.params.id);
    if (!db.prepare('SELECT id FROM games WHERE id = ?').get(id)) throw new HttpError(404, 'Game not found');
    const state = c.query.state || 'all';
    if (!['all', 'unlocked', 'locked'].includes(state)) throw new HttpError(400, 'state must be all, unlocked or locked');
    const entryId = c.query.entry_id ? toInt(c.query.entry_id) : null;
    if (c.query.entry_id && !db.prepare('SELECT 1 FROM entries WHERE id = ? AND game_id = ?').get(entryId, id)) throw new HttpError(404, 'Entry not found in this game');
    const all = gameAchievements(db, id, { entryId, state });
    // what each add-on took (only where the platform groups its list by add-on)
    const out = all ? { ...all, expansions: gameExpansions(db, id).filter((x) => !entryId || x.entry_id === entryId) } : all;
    // limit: the first n items only (the TV draws its newest 12); total still counts them all
    if (c.query.limit != null && out && Array.isArray(out.items)) return { ...out, items: out.items.slice(0, clamp(c.query.limit, 100, 1, 10000)) };
    return out;
  }, {
    summary: 'A game\'s achievements / trophies: unlocked first (newest first), then locked in the platform\'s order, each with the session it was unlocked in',
    query: { entry_id: 'only this entry (platform copy) of the game', state: 'all (default) | unlocked | locked', limit: 'only the first n items (total still counts every one)' },
    returns: `{ game_id, summary: ${ACH_SUMMARY_DOC} (the counted entries together), entries: [{ entry_id, platform, account_id, account_name, title, excluded, achievements: summary }], total, `
      + `items: [${ACH_ITEM_DOC.slice(0, -2)}, session: { id, started_at, ended_at, precise, minutes_in (a tracked one: how long this copy had been played by its end, or null when play with no date was added later) } | null, session_kind: 'tracked' | 'history' | null, progress: { current, target } | null (how far along a locked one is, where the platform says: Xbox) }] }. `
      + 'expansions: what each add-on took, oldest first, only where the platform groups the list by add-on (PlayStation) and something of it is unlocked: [{ entry_id, platform, key, group_id, name | null (not read yet), number (its place among the copy\'s add-ons), achievements: { unlocked, total }, first_unlock_at, last_unlock_at, completed_at | null, minutes | null (an estimate: the sittings from its first unlock to its last that hold its unlocks or lie nearest to one that does; null when no sitting holds any), sessions, basis: tracked | history | mixed | null }]. '
      + 'The session is found by time: the tracked play session whose span holds the unlock (exact times first, else its sync window; 10 minutes of slack after the end), else the dated history estimate whose window holds it (session_kind history), else null. precise = false: started_at / ended_at are the window.',
  });

  r.get('/api/v1/game-stats', async (c) => {
    const ids = [...new Set(String(c.query.games || '').split(',').map((x) => Number(x)).filter((x) => Number.isSafeInteger(x) && x > 0))].slice(0, 100);
    if (!ids.length) throw new HttpError(400, 'games: the ids of 1 to 100 games, comma-separated');
    let playing = {};
    if (c.query.fresh === 'true') [playing] = await Promise.all([gameStats.playing(ids), gameStats.read(ids)]);
    return { ...gameStats.of(ids), playing };
  }, {
    summary: 'What games themselves counted about you, from Xbox (a game\'s "hero" stats), Steam and, for both Destiny games, Bungie, and for Overwatch the file Blizzard sends: matches won, enemies beaten and the like, in each game\'s own words. Not hours, and nothing Vestigo worked out',
    query: { games: 'game ids, comma-separated (up to 100)', fresh: 'true: first read up to 3 copies that were never read or were played since, and ask Steam how many people play each game now. Without it, only what is kept is answered' },
    returns: '{ games: [{ game_id, copies: [{ entry_id, platform, account_name, title, read_at, stats: [{ label, value, format: number|percent|minutes|text }] }] }] (games with none are left out), waiting (copies still to be read), playing: { game id: people playing it on Steam now } }',
  });

  // when you gave a rating (an imported one has no day of its own): what a forecast is graded against
  const dateRating = (id, rating, now) => {
    if (rating == null) db.prepare('DELETE FROM rating_dates WHERE game_id = ?').run(id);
    else db.prepare('INSERT INTO rating_dates(game_id, rated_at) VALUES (?, ?) ON CONFLICT(game_id) DO UPDATE SET rated_at = excluded.rated_at').run(id, now);
  };

  r.get('/api/v1/entries/:id/snapshots', (c) => {
    const limit = clamp(c.query.limit, 1000, 1, 10000);
    return db.prepare('SELECT taken_at, playtime_min, sync_id FROM snapshots WHERE entry_id = ? ORDER BY taken_at DESC LIMIT ?').all(routeId(c.params.id), limit);
  }, { summary: 'Raw playtime snapshots for an entry (newest first)', query: { limit: 'max 10000' } });

  // what services/assumed.js reads of a game as finished, and whether hours are guessed for a copy of it
  const finished = (g) => !!(g && (['beaten', 'completed'].includes(g.status) || g.beaten_on || g.completed_on));
  const guessable = (id) => !!db.prepare(`SELECT 1 FROM entries e WHERE e.game_id = ? AND ${assumedSql('e')} LIMIT 1`).get(id);
  // The game and a shared subscription rate are one save in "How you have it".
  // A stale sheet must not change another game's rate or erase a newer purchase.
  r.put('/api/v1/games/:id/ownership', (c) => {
    const id = routeId(c.params.id);
    const b = c.body;
    if (!b?.expected_game || !b.previous || !('have' in b) || !('paid' in b)) {
      throw new HttpError(400, 'Open the game again before saving how you have it.');
    }
    checkSelectedGame(db, id, b.expected_game);
    const cur = db.prepare('SELECT have, have_via, paid FROM games WHERE id = ?').get(id);
    if (cur.have !== b.previous.have || cur.have_via !== b.previous.have_via || money(cur.paid) !== b.previous.paid) {
      throw new HttpError(409, 'How you have this game changed elsewhere. Reload the game and check the price.');
    }
    const { have, have_via } = haveFields(b);
    const paid = cents(b.paid, 'What you paid');
    const rate = 'monthly' in b;
    if (rate) {
      if (have !== 'subscription' || !have_via) throw new HttpError(400, 'Name the subscription to give it a price.');
      const current = subscriptions(settings)[subKey(have_via)]?.monthly ?? null;
      if (money(current) !== b.expected_monthly) {
        throw new HttpError(409, 'This subscription price changed elsewhere. Reload the game and check the monthly price.');
      }
    }
    try {
      return tx(db, () => {
        const prices = rate ? setSubscription(settings, have_via, b.monthly) : subscriptions(settings);
        db.prepare('UPDATE games SET have = ?, have_via = ?, paid = ?, updated_at = ? WHERE id = ?')
          .run(have, have_via, paid, Date.now(), id);
        return { have, have_via, paid: money(paid), subscriptions: prices };
      }, { preview: dry(c) });
    } finally {
      // A preview or a failed second write must not leave a new rate in memory.
      if (rate) settings.cache = null;
    }
  }, {
    summary: 'Save how you have a game and optionally change the shared monthly price together',
    body: '{ expected_game: { title, created_at }, previous: { have, have_via, paid }, have, have_via?, paid, monthly?, expected_monthly? (required with monthly, null if unpriced) }',
    query: { dry_run: 'true to preview without saving' },
    returns: '{ have, have_via, paid, subscriptions (as in Settings, prices in hundredths) }',
  });

  r.patch('/api/v1/games/:id', (c) => {
    const id = routeId(c.params.id);
    checkSelectedGame(db, id, c.body?.expected_game);
    const cur = db.prepare('SELECT * FROM games WHERE id = ?').get(id);
    if (!cur) throw new HttpError(404, 'Game not found');
    const b = c.body;
    const sets = []; const args = [];
    if ('title' in b) {
      const t = givenTitle(b.title) && cleanTitle(b.title);
      if (!t) throw new HttpError(400, 'title must be a non-empty string');
      tooLong(t);
      sets.push('title = ?', 'norm_title = ?'); args.push(t, normalizeTitle(t));
    }
    if ('cover_url' in b) { sets.push('cover_url = ?'); args.push(coverField(b)); }
    if ('status' in b) {
      if (!STATUSES.includes(b.status)) throw new HttpError(400, `status must be one of ${STATUSES.join(', ')}`);
      // (the wish list is for games you don't have yet: one with play is never a wish)
      if (b.status === 'wishlist' && hasPlay(db, id)) throw new HttpError(400, 'This game has play on record, so it can\'t go on the wish list. To play it again, use Backlog.');
      sets.push('status = ?'); args.push(b.status);
    }
    if ('rating' in b) {
      const n = b.rating == null || b.rating === '' ? null : Number(b.rating);
      if (n !== null && !Number.isFinite(n)) throw new HttpError(400, 'rating must be a number from 0 to 10');
      sets.push('rating = ?'); args.push(n === null ? null : Math.max(0, Math.min(10, n)));
    }
    if ('notes' in b) {
      if (b.notes != null && typeof b.notes !== 'string') throw new HttpError(400, 'notes must be a string');
      if (b.notes?.length > 10000) throw new HttpError(400, 'Shorten your notes to 10,000 characters before saving.');
      // Only compare the text. A simultaneous play or star rating is independent.
      // A retry after a lost response may already have saved this exact draft.
      if ('expected_notes' in b) {
        if (b.expected_notes !== null && typeof b.expected_notes !== 'string') throw new HttpError(400, 'expected_notes must be text or null');
        if ((cur.notes || '') !== (b.expected_notes || '') && (cur.notes || '') !== (b.notes || '')) {
          throw new HttpError(409, 'Your notes changed elsewhere. Compare the two versions before saving.', { code: 'notes_changed' });
        }
      }
      sets.push('notes = ?'); args.push(b.notes || null);
    }
    for (const f of ['favorite', 'hidden', 'merge_locked']) if (f in b) { sets.push(`${f} = ?`); args.push(flag(b[f])); }
    if ('have' in b || 'have_via' in b) {
      const h = haveFields(b, cur);
      sets.push('have = ?', 'have_via = ?'); args.push(h.have, h.have_via);
    }
    if ('paid' in b) { sets.push('paid = ?'); args.push(cents(b.paid, 'What you paid')); }
    // dates sent with a status (the status toast's Undo takes back the date the status gave):
    // checked like any change of dates (PATCH /games/{id}/dates is the fix that keeps them undoable)
    const dated = DATE_FIELDS.filter((f) => f in b);
    if (dated.length) {
      const { set } = dateHttp(() => checkDates(cur, Object.fromEntries(dated.map((f) => [f, b[f]]))));
      checkReleaseDates(cur,set);
      for (const [col, v] of Object.entries(set)) { sets.push(`${col} = ?`); args.push(v); }
    }
    const run = () => {
      if (!sets.length) return null;
      const now = Date.now();
      db.prepare(`UPDATE games SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...args, now, id);
      if ('rating' in b) {
        const rating = db.prepare('SELECT rating FROM games WHERE id = ?').get(id).rating;
        if (rating == null || rating !== cur.rating) dateRating(id, rating, now);
      }
      // set to Playing: you are playing it now, so "Still playing?" waits its 90 days from here
      // (a replay of a game last played long ago is not asked about the moment you start it)
      if (b.status === 'playing' && cur.status !== 'playing') markPlayingNow(db, id, now);
      // you marked it Beaten, Completed or Dropped right after playing it: that play dates it
      // (a date you sent with it wins)
      return 'status' in b && b.status !== cur.status && !(STATUS_DATE[b.status] in b) ? stampStatusDate(db, id, b.status, { now }) : null;
    };
    // a correction (its name, cover, hidden, kept apart) is kept so it can be undone; notes, status and the rest are not fixes
    const fixed = ['title', 'cover_url', 'hidden', 'merge_locked'].filter((k) => k in b);
    if (!fixed.length) {
      // (a preview changes nothing: measured and rolled back like any fix's)
      if (dry(c)) return fix(c, { kind: 'edit_game', label: `Changed ${gameTitle(id)}`, scope: { games: [id] } }, () => { run(); return getGame(id); });
      // Advance a detail page's delete token only across its own edit.
      // An unrelated successful save must not bless an unseen session change.
      const current = b.delete_version && b.delete_version === deleteVersion(id);
      const stamped = run();
      // Finished says more of the hours guessed for a copy (its main story at least): the guess follows
      // at once, as it does for a fix, and not at the next sync.
      if (finished(cur) !== finished(db.prepare('SELECT * FROM games WHERE id = ?').get(id)) && guessable(id)) ctx.assumeInStep(id);
      if ('status' in b && b.status !== cur.status) app.reporting?.presence(); // (a finished game is news)
      return { ...getGame(id), stamped, ...(current ? { delete_version: deleteVersion(id) } : {}) };
    }
    const was = gameTitle(id);
    const label = 'title' in b && cleanTitle(b.title) !== was ? `Renamed ${was} to ${cleanTitle(b.title)}`
      : 'hidden' in b ? `${flag(b.hidden) ? 'Hid' : 'Showed'} ${was} ${flag(b.hidden) ? 'from' : 'in'} the library`
        : 'merge_locked' in b ? `${flag(b.merge_locked) ? 'Kept new copies of' : 'Let new copies join'} ${was}${flag(b.merge_locked) ? ' apart' : ''}`
          : `Changed the cover of ${was}`;
    return fix(c, { kind: 'edit_game', label, scope: { games: [id] } }, () => { run(); return getGame(id); });
  }, { summary: 'Update status, rating, notes, favorite, hidden, title, cover',
    body: '{ status?, rating?, have? (bought|subscription|borrowed|disc, or null: not said), have_via? (from what or whom, up to 60 characters), paid? (what you paid for it, like 59.99, or null), notes? (up to 10,000 UTF-16 units), expected_notes? (previous text or null, 409 on conflict), delete_version? (renew after an in-place edit only if current), favorite?, hidden?, title?, cover_url?, merge_locked?, started_on?, beaten_on?, completed_on?, dropped_on? (YYYY | YYYY-MM | YYYY-MM-DD | null; to take back a date a status gave: PATCH /games/{id}/dates is the undoable way to set them) }',
    query: FIX_Q,
    returns: `the game, and stamped: the date column a new status filled (status beaten / completed / dropped with play in the last ${STAMP_DAYS} days and no date yet: the day of that play) | null. A change of title, cover_url, hidden or merge_locked is a fix:${FIX_RET}` });

  function checkReleaseDates(game,set) {
    const days = Object.entries(set).filter(([k,v])=>v && v!==game[k]).map(([,v])=>v);
    if (!days.length) return;
    const floor = earliestLaunch(db.prepare('SELECT platform,title,meta FROM entries WHERE game_id=? AND excluded=0').all(game.id));
    if (floor && days.some(day=>compareDates(day,floor)<0)) {
      throw new HttpError(400, game.title+' came out '+floor+'. Check the date or the system you played on.');
    }
  }

  // ---------- when you started, beat, completed (100%) and dropped a game ----------
  r.patch('/api/v1/games/:id/dates', (c) => {
    const id = routeId(c.params.id);
    checkSelectedGame(db, id, c.body?.expected_game);
    const cur = db.prepare('SELECT * FROM games WHERE id = ?').get(id);
    if (!cur) throw new HttpError(404, 'Game not found');
    const b = c.body || {};
    const dated = DATE_FIELDS.filter((f) => f in b);
    if (!dated.length) throw new HttpError(400, `Send one or more of ${DATE_FIELDS.join(', ')} (YYYY, YYYY-MM or YYYY-MM-DD; null clears it)`);
    const { set, dates } = dateHttp(() => checkDates(cur, Object.fromEntries(dated.map((f) => [f, b[f]]))));
    checkReleaseDates(cur,set);
    const WORDS = { started_on: 'started', beaten_on: 'beaten', completed_on: 'completed (100%)', dropped_on: 'dropped' };
    const changed = Object.keys(set).filter((col) => set[col] !== (cur[col] ?? null));
    const said = changed.map((col) => (set[col] ? `${WORDS[col]} ${whenWords(set[col])}` : `no ${WORDS[col].replace(' (100%)', '')} date`));
    // the dates as they are: nothing to do, and no fix on record for it
    if (!changed.length && !dry(c)) return { dates: gameDates(db, id), unchanged: true };
    // a game with no status that you say you finished or dropped takes that status with the date
    // (one you gave a status keeps it: a replay is Playing with a finish date)
    const status = cur.status === 'unset' ? ['completed', 'beaten', 'dropped'].find((x) => changed.includes(STATUS_DATE[x]) && set[STATUS_DATE[x]]) : null;
    if (status) said.push(`status ${STATUS_GUIDE.find((x) => x.id === status).label}`);
    const label = said.length ? `${cur.title}: ${said.join(', ')}` : `${cur.title}: dates unchanged`;
    const write = () => {
      writeDates(db, id, set);
      if (status) db.prepare('UPDATE games SET status = ? WHERE id = ?').run(status, id);
    };
    const shape = { before: Object.fromEntries(DATE_FIELDS.map((f) => [f, cur[f] ?? null])), after: dates };
    if (dry(c)) return { ...fix(c, { kind: 'dates', label, scope: { games: [id] } }, write), dates: shape, ...(status ? { status } : {}) };
    return fix(c, { kind: 'dates', label, scope: { games: [id] } }, () => { write(); return { dates: gameDates(db, id), ...(status ? { status } : {}) }; });
  }, {
    summary: 'Set when you started, beat, completed (100%) or dropped a game: a day, a month or just a year. A game with no status that gets a beaten, completed or dropped date takes that status too. A fix: previewed with dry_run, undoable',
    body: '{ started_on?, beaten_on?, completed_on?, dropped_on? } each YYYY | YYYY-MM | YYYY-MM-DD, or null to clear. Refused (400): a date in the future or before 1950, a day that does not exist, beaten / completed / dropped before started, completed before beaten (compared as far as both are known: 2024 and 2024-03 agree)',
    query: FIX_Q,
    returns: `{ dates: { started, beaten, completed, dropped: { on, clue: { on, from: first_play | first_play_estimated | last_play | achievements } | null } } }. Dates the game already has: { dates, unchanged: true } and no fix. dry_run also answers dates: { before, after } (the four columns). status: the status it took, when it had none.${FIX_RET}`,
  });
  r.get('/api/v1/statuses', () => ({ statuses: STATUS_GUIDE, notes: GUIDE_NOTES, dates: DATE_COL, stamp_days: STAMP_DAYS }), {
    summary: 'What each status means (Beaten vs Completed (100%) vs every achievement), and the date each one keeps',
    returns: '{ statuses: [{ id, label, short, text, date? (the date column it keeps) }], notes: [{ id, text }], dates: { started, beaten, completed, dropped: column }, stamp_days }',
  });

  // suggested statuses (a new library has none): what the platforms already say, for you to accept
  r.get('/api/v1/statuses/suggestions', (c) => {
    const all = memo(db, `status-suggest:${Math.floor(Date.now() / 3_600_000)}`, () => statusSuggestions(db));
    return c.query.summary === 'true' ? { ...all, items: all.items.filter((x) => x.from) } : all;
  }, {
    summary: `Statuses ${BRAND.name} would suggest for games with none: Completed (every achievement), Playing (played in the last 3 weeks), Backlog (owned, never played); and Playing for a Backlog or Paused game played on 3+ days in the last 3 weeks (from: its status now). Nothing is stored`,
    query: { summary: 'true = the counts, and only the items that have a status already (from): what the home page asks' },
    returns: '{ items: [{ game_id, title, cover_url, status, from?, why, last_played_at, minutes }], counts: { completed, playing, backlog }, total }',
  });
  r.post('/api/v1/statuses/suggestions/apply', (c) => {
    const read = (list, name) => {
      const out = new Map();
      for (const x of arr(list ?? [], name)) {
        const id = Number(x?.game_id);
        if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `${name}[].game_id must be a game id`);
        if (!SUGGESTED.includes(x.status)) throw new HttpError(400, `${name}[].status must be ${SUGGESTED.join(', ')}`);
        out.set(id, x.status);
      }
      return out;
    };
    const want = read(c.body.items, 'items');
    const skip = read(c.body.skip, 'skip');
    if (!want.size && !skip.size) throw new HttpError(400, 'items or skip must name at least one game');
    // only what is still suggested: a status set meanwhile (here or on another device) is never overwritten
    const now = Date.now();
    const now0 = statusSuggestions(db, { now }).items;
    const still = new Map(now0.map((x) => [x.game_id, x.status]));
    // (what the game says now: no status, or the Backlog / Paused a Playing suggestion moves it from)
    const from = new Map(now0.map((x) => [x.game_id, x.from || 'unset']));
    const ids = [...want].filter(([id, st]) => still.get(id) === st).map(([id]) => id);
    const skips = [...skip].filter(([id, st]) => still.get(id) === st && !want.has(id)).map(([id, st]) => suggestKey(id, st));
    const n = ids.length;
    const label = n ? `Set the status of ${n} game${n === 1 ? '' : 's'} from suggestions` : `Stopped suggesting a status for ${skips.length} game${skips.length === 1 ? '' : 's'}`;
    return fix(c, { kind: 'statuses', label, scope: { games: ids, keys: skips } }, () => {
      const set = db.prepare('UPDATE games SET status = ?, updated_at = ? WHERE id = ? AND status = ?');
      const keep = db.prepare('INSERT INTO dismissed_duplicates(key, created_at) VALUES (?, ?) ON CONFLICT(key) DO NOTHING');
      let count = 0;
      // no date is stamped: a Completed from every achievement counts on the day the last one unlocked
      for (const id of ids) {
        if (!set.run(want.get(id), now, id, from.get(id)).changes) continue;
        count++;
        if (want.get(id) === 'playing') markPlayingNow(db, id, now);
      }
      for (const k of skips) keep.run(k, now);
      return { ok: true, count, skipped: skips.length, stale: want.size - count };
    });
  }, { summary: 'Accept suggested statuses (all or some) and turn down others: each game still suggested that status (with no status, or in the Backlog / Paused for Playing) gets it (no date is set: a Completed with every achievement counts on its last unlock); a game in skip is not suggested that status again', body: '{ items: [{ game_id, status }], skip?: [{ game_id, status }] }', query: FIX_Q, returns: `{ ok, count, skipped, stale }.${FIX_RET}` });

  // ---------- several games at once (Library › Select) ----------
  const BULK_MAX = 1000;
  r.post('/api/v1/games/bulk', (c) => {
    const picked = new Map();
    for (const g of arr(c.body.games, 'games')) picked.set(recordId(g && typeof g === 'object' ? g.id : g), g?.created_at);
    if (!picked.size) throw new HttpError(400, 'games must name at least one game');
    if (picked.size > BULK_MAX) throw new HttpError(400, `Change up to ${BULK_MAX.toLocaleString('en-US')} games at a time.`);
    const b = c.body.set && typeof c.body.set === 'object' && !Array.isArray(c.body.set) ? c.body.set : {};
    const keys = Object.keys(b);
    // (how you have them may say from what with it: { have: 'subscription', have_via: 'Game Pass' })
    const haveSet = 'have' in b && keys.every((k) => k === 'have' || k === 'have_via');
    if (!haveSet && (keys.length !== 1 || !['status', 'rating', 'favorite', 'hidden'].includes(keys[0]))) throw new HttpError(400, 'set must hold one of status, rating, favorite, hidden or have');
    const field = haveSet ? 'have' : keys[0];
    let value; let via = null;
    if (haveSet) ({ have: value, have_via: via } = haveFields(b));
    else if (field === 'status') {
      if (!STATUSES.includes(b.status)) throw new HttpError(400, `status must be one of ${STATUSES.join(', ')}`);
      value = b.status;
    } else if (field === 'rating') {
      const typed = typeof b.rating === 'string' ? b.rating.trim() : b.rating;
      // (blank clears it, as for one game; true or a list is no number)
      value = typed == null || typed === '' ? null : typeof typed === 'object' || typeof typed === 'boolean' ? NaN : Number(typed);
      if (value !== null && !(value >= 0 && value <= 10)) throw new HttpError(400, 'rating must be a number from 0 to 10, or null');
    } else value = flag(b[field]);
    // gone since they were picked (merged, deleted, or the id is another game's now): left alone
    const rows = db.prepare(`SELECT id, created_at, ${haveSet ? "COALESCE(have, '') || char(31) || COALESCE(have_via, '')" : field} v FROM games WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify([...picked.keys()]))
      .filter((g) => picked.get(g.id) === undefined || picked.get(g.id) === g.created_at);
    if (!rows.length) throw new HttpError(409, 'These games changed or were removed. Pick them again.');
    // a game with play is never a wish (as PATCH /games/{id}): it is left as it is, the rest go on
    const played = value === 'wishlist' ? rows.filter((g) => hasPlay(db, g.id)) : [];
    const skip = new Set(played.map((g) => g.id));
    // (a way to have them sent without "from what" leaves games already had that way as they are)
    const isSame = !haveSet ? (g) => g.v === value
      : 'have_via' in b ? (g) => g.v === `${value || ''}\x1f${via || ''}` : (g) => g.v.split('\x1f')[0] === (value || '');
    const ids = rows.filter((g) => !isSame(g) && !skip.has(g.id)).map((g) => g.id);
    const n = `${ids.length} game${ids.length === 1 ? '' : 's'}`;
    const label = field === 'status' ? `Set the status of ${n}` : field === 'rating' ? (value == null ? `Cleared the rating of ${n}` : `Rated ${n}`)
      : field === 'favorite' ? `${value ? 'Added' : 'Removed'} ${n} ${value ? 'to' : 'from'} favorites`
        : field === 'have' ? (value ? `Said how you have ${n}` : `Cleared how you have ${n}`) : `${value ? 'Hid' : 'Showed'} ${n} ${value ? 'from' : 'in'} the library`;
    const rest = { count: ids.length, unchanged: rows.length - ids.length - played.length, played: played.length, gone: picked.size - rows.length };
    if (!ids.length) return { ok: true, ...rest, change: null };
    return fix(c, { kind: 'bulk_games', label, scope: { games: ids } }, () => {
      const now = Date.now();
      const set = db.prepare(haveSet ? 'UPDATE games SET have = ?, have_via = ?, updated_at = ? WHERE id = ?' : `UPDATE games SET ${field} = ?, updated_at = ? WHERE id = ?`);
      for (const id of ids) {
        if (haveSet) set.run(value, via, now, id); else set.run(value, now, id);
        if (field === 'rating') dateRating(id, value, now);
        if (field !== 'status') continue;
        if (value === 'playing') markPlayingNow(db, id, now);
        else stampStatusDate(db, id, value, { now });
      }
      return { ok: true, ...rest };
    });
  }, {
    summary: `Set the status, rating, favorite, hidden or how you have them of up to ${BULK_MAX} games at once, as one fix with one Undo. Games already so are left alone, and one with play is never put on the wish list`,
    body: '{ games: [{ id, created_at? (as listed: a reused id is then never changed) } | id], set: { status } | { rating: 0-10 | null } | { favorite: true|false } | { hidden: true|false } | { have: bought|subscription|borrowed|disc|null, have_via?: text } }', query: FIX_Q,
    returns: `{ ok, count (changed), unchanged, played (not made a wish: they have play), gone }.${FIX_RET} change is null when nothing changed.`,
  });

  r.delete('/api/v1/games/:id', (c) => {
    const id = routeId(c.params.id);
    if (c.query.if_version !== undefined && c.query.if_version !== deleteVersion(id)) {
      throw new HttpError(409, 'This game changed or was removed. Pick it again before deleting.');
    }
    const synced = db.prepare('SELECT COUNT(*) n FROM entries WHERE game_id = ? AND account_id IS NOT NULL').get(id).n;
    if (synced && c.query.force !== 'true' && !dry(c)) throw new HttpError(409, 'This game comes from a synced account and would re-appear on the next sync. Hide it instead, or pass ?force=true.');
    if (!db.prepare('SELECT 1 FROM games WHERE id = ?').get(id)) throw new HttpError(404, 'Game not found');
    return fix(c, { kind: 'delete_game', label: `Deleted ${gameTitle(id)}`, scope: { games: [id], deep: true } }, () => {
      db.prepare('DELETE FROM entries WHERE game_id = ?').run(id);
      db.prepare('DELETE FROM games WHERE id = ?').run(id);
      return { ok: true, synced: !!synced };
    });
  }, { summary: 'Delete a game (manual/imported games; synced ones need ?force=true)', query: { if_version: 'delete_version from the game detail page', force: 'true: a synced game too (it comes back on the next sync)', ...FIX_Q }, returns: `{ ok, synced }.${FIX_RET}` });

  r.post('/api/v1/games/:id/merge', (c) => {
    const target = routeId(c.params.id);
    const ids = arr(c.body.source_ids || c.body.ids, 'source_ids').map(recordId);
    if (!ids.length) throw new HttpError(400, 'source_ids is required');
    if (!db.prepare('SELECT 1 FROM games WHERE id = ?').get(target)) throw new HttpError(404, 'Game not found');
    const exists = db.prepare('SELECT 1 FROM games WHERE id = ?');
    if (ids.some(id => !exists.get(id))) throw new HttpError(404, 'A selected game could not be found. Refresh the list and select again.');
    checkSelectedGame(db, target, c.body.expected_game);
    const sources = c.body.expected_sources;
    if (sources !== undefined) {
      if (!Array.isArray(sources) || sources.length !== ids.length) throw new HttpError(400, 'Select the games to merge again.');
      ids.forEach((id, i) => checkSelectedGame(db, id, sources[i]));
    }
    const names = ids.map(gameTitle);
    return fix(c, { kind: 'merge', label: `Merged ${names.join(', ')} into ${gameTitle(target)}`, scope: { games: [target, ...ids] } }, () => { mergeGames(db, target, ids); return getGame(target); });
  }, { summary: 'Merge other games into this one (duplicate tracking)', body: '{ source_ids: number[] }', query: FIX_Q, returns: `the game.${FIX_RET}` });
}
