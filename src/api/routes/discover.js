// Game details from IGDB, records, what to play next, and duplicates.
import { checkDuplicate, findDuplicates, reopenDuplicates } from '../../services/duplicates.js';
import { records } from '../../services/insights.js';
import { libraryLease } from '../../db.js';
import { gameMeta, matchVersion } from '../../services/igdb.js';
import { upcomingReleases } from '../../services/upcoming.js';
import { suggest, feedbackList, setFeedback, MODES } from '../../services/suggest.js';
import { HttpError, routeId, toInt } from '../../util.js';
import { estimatesParam } from './common.js';
import { playOptions, playLookupTitles } from '../../services/playoptions.js';
import { BRAND } from '../../brand.js';

/** Registers this file's routes on r, in the order they have always had. */
export function register(r, app, ctx) {
  const { clamp, db, settings, gameTitle, fix, FIX_Q, FIX_RET, RANGE_Q, EST_Q, groupParam, insightOpts, SESSION_REF_DOC } = ctx;

  // ---------- IGDB (optional game metadata) ----------
  const igdb = () => { if (!app.igdb) throw new HttpError(404, 'IGDB is not available'); return app.igdb; };
  const igdbCall = async (fn) => {
    try { return await fn(); } catch (err) { if (err instanceof HttpError) throw err; throw new HttpError(err.auth ? 422 : err.status === 404 ? 404 : 502, err.message); }
  };
  r.get('/api/v1/igdb/status', () => igdb().status(), {
    summary: 'IGDB metadata: set up or not, the pass running now, and how many games are matched',
    returns: '{ configured, credentials, from_env, enabled, running, phase, done, total, started_at, last_run_at, last_error, last_counts, coverage: { total, matched, unmatched, pending, by: { steam, title, manual } } }',
  });
  r.post('/api/v1/igdb/test', () => igdbCall(async () => { await igdb().token(true); await igdb().query('games', 'fields name; limit 1;'); return { ok: true }; }), { summary: 'Check the IGDB (Twitch) client id and secret' });
  r.post('/api/v1/igdb/run', () => {
    const i = igdb();
    if (!i.configured()) throw new HttpError(409, 'Set up IGDB first (a Twitch client id and secret)');
    i.kick?.();
    return i.status();
  }, { summary: 'Match and refresh game metadata now (in the background)' });
  r.get('/api/v1/igdb/search', (c) => {
    const q = String(c.query.q || '').trim();
    if (!q) throw new HttpError(400, 'q is required');
    return igdbCall(() => igdb().lookup(q));
  }, { summary: 'Search IGDB by title (to pick a match by hand, or a game to add)', query: { q: 'title' }, returns: '[{ id, name, year, release_date (ms), platforms (short names), cover_url, thumb_url, main, url }]' });
  // what "Add a play" offers: the releases a play can be of, their consoles, typical hours
  r.get('/api/v1/games/:id/play-options', async (c) => {
    const id = routeId(c.params.id);
    if (!db.prepare('SELECT 1 FROM games WHERE id = ?').get(id)) throw new HttpError(404, 'Game not found');
    // (IGDB is asked only where it is set up; an answer it can't give leaves the consoles of the year)
    let hits = null;
    if (app.igdb?.configured?.()) {
      const sameLibrary = libraryLease(db);
      const version = matchVersion(db, id);
      const t = playLookupTitles(db, id);
      const [original, self] = await Promise.all([t.original ? app.igdb.lookup(t.original).catch(() => null) : null, app.igdb.lookup(t.self).catch(() => null)]);
      if (!sameLibrary() || version !== matchVersion(db, id)) throw new HttpError(409, 'This game changed. Reopen it to see the current editions.');
      hits = { original, self };
    }
    return playOptions(db, id, { hits });
  }, { summary: 'What "Add a play" offers for a game: the releases a play can be of (the original of a remake or remaster that came out years before, then this one), the consoles each was on (IGDB, else the consoles of its year), typical hours and whether to ask if you finished it',
    returns: '{ game_id, original: { title, year } | null, releases: [{ release: "original" | "this", title, year, kind?, consoles: [{ platform, label }] }], typical: { main, extra, complete } (minutes) | null, has_release_date, ask_finished }' });
  const matchQuery = { ...FIX_Q, if_version: 'meta_version from game detail. Reject a stale edition with 409.' };
  const checkMatch = (id, expected) => {
    const current = matchVersion(db, id);
    if (expected !== undefined && current !== expected) throw new HttpError(409, 'This game or its match changed. Reopen the game and choose the edition again.');
    if (!current) throw new HttpError(404, 'Game not found');
    return current;
  };
  r.put('/api/v1/games/:id/meta', async (c) => {
    const id = routeId(c.params.id);
    const version = checkMatch(id, c.query.if_version);
    const v = c.body.igdb_id;
    if (v !== null && !(Number.isSafeInteger(v) && v > 0)) throw new HttpError(400, 'igdb_id must be an IGDB game id, or null for "no match"');
    // Finish the network read before capturing Undo. Otherwise a concurrent
    // note edit becomes part of this correction and disappears on Undo.
    const sameLibrary = libraryLease(db);
    const provider = igdb();
    const rec = v === null ? null : (await igdbCall(() => provider.details([v]))).get(v);
    if (!sameLibrary()) throw new HttpError(409, 'The library was restored. Reopen the game and choose the edition again.');
    checkMatch(id, version);
    if (v !== null && !rec) throw new HttpError(404, `IGDB has no game ${v}`);
    const label = rec ? `Matched ${gameTitle(id)} to ${rec.name || 'a game'} on IGDB` : `Marked ${gameTitle(id)} as not on IGDB`;
    return fix(c, { kind: 'match', label, scope: { games: [id] } }, () => {
      provider.store(id, rec, 'manual', { locked: true });
      return gameMeta(db, id);
    });
  }, { summary: 'Match a game to an IGDB game by hand, or null for no match', query: matchQuery, body: '{ igdb_id: number | null }' });
  r.delete('/api/v1/games/:id/meta', (c) => {
    const id = routeId(c.params.id);
    checkMatch(id, c.query.if_version);
    const out = fix(c, { kind: 'unmatch', label: `Let ${BRAND.name} find ${gameTitle(id)} on IGDB again`, scope: { games: [id] } }, () => {
      db.prepare('DELETE FROM game_meta WHERE game_id = ?').run(id);
      db.prepare('DELETE FROM game_tags WHERE game_id = ?').run(id);
      return { ok: true };
    });
    if (!out.dry_run) app.igdb?.kick?.();
    return out;
  }, { summary: 'Forget a game\'s metadata: it is matched again automatically', query: matchQuery, returns: `{ ok }.${FIX_RET}` });

  r.get('/api/v1/stats/records', (c) => records(db, { range: c.query.range || 'all', group: groupParam(c.query.group, ['month', 'year']), estimates: estimatesParam(c.query, settings), ...insightOpts(c) }), {
    summary: 'Records and highlights: longest session, biggest day, best week / month, longest streak, most played game per period, first tracked session',
    query: { range: `${RANGE_Q} (default all)`, group: 'month|year for most_played_by (default: year for ranges over 400 days, else month)', game_id: '', platform: '', estimates: `${EST_Q} - most played only; the other records are tracked play` },
    returns: `{ range: { from, to, label }, estimates, tracked_minutes, estimated_minutes, sessions, days_played, games_played, longest_session: ${SESSION_REF_DOC} | null, first_session: (same) | null, `
      + 'biggest_day: { day, minutes } | null, best_week: { key, from, to (days; weeks start on week_starts_on), minutes } | null, best_month: { key, minutes } | null, '
      + 'longest_streak: { days, from, to } | null (in the range), current_streak (days, ending today or yesterday), '
      + 'most_played: { game_id, title, cover_url, minutes, estimated_minutes, share } | null, most_played_by: { group, items: [{ key, game_id, title, cover_url, minutes, estimated_minutes, share }] }, '
      + 'weekday: number[7] (tracked minutes, 0 = Sunday), hours: number[24] (exact sessions), '
      + 'highlights: [{ id (longest_session|biggest_day|best_week|longest_streak|most_played|favorite_weekday|time_of_day|first_session), text (an English one-liner from a fixed template), value, unit (minutes|days|percent), ...the ids / days it refers to }] }',
  });

  // ---------- what should I play? ----------
  const PICK_DOC = '{ game_id, title, cover_url, platforms: string[], status, rating (0-10) | null, favorite, minutes (lifetime), score (0-100), mode_match (false: no game has what the mode looks for, this is the closest), '
    + 'reasons: [{ id (fit|recent|momentum|finish|dusty|fresh|favorite|rating|status|played (only when nothing else stands out), or fit_long: sessions run longer than the time given), text (an English line with the numbers), value (the number the line is built on: minutes, a percent, days, a rating, a status) }] (the strongest first, at most 3 plus fit_long), '
    + 'typical_session_minutes (median tracked session of the game), typical_session_source (game | overall: the player\'s median, the game has fewer than 2 sessions | default: 60, nothing tracked), '
    + 'last_played_at | null, achievements: { unlocked, total, percent } | null, launch_url (steam://rungameid/... for a synced Steam game) | null }';
  r.get('/api/v1/releases/upcoming', () => upcomingReleases(db), {
    summary: 'Games on your wishlists that are still to come, soonest first, and those out in the last 60 days: your Steam wishlist and the games marked Wishlist here (dates from IGDB)',
    returns: "{ releases: [{ title, on ('2027-03-05', '2027-03' or '2027-Q1': as exact as the store says), precision: day|month|quarter, date_text (null for a day), out, wishlists: [steam|vestigo], steam_appid, igdb_id, game_id, url }], undated (wished games with no date closer than a year), steam: { checked_at, games } | null (not read yet) }",
  });
  r.get('/api/v1/suggest', (c) => {
    const q = c.query;
    const exclude = String(q.exclude || '').split(',').map((x) => toInt(x)).filter((x) => x != null);
    return suggest(db, {
      minutes: q.minutes, mode: q.mode || 'auto', platform: q.platform, count: clamp(q.count, 3, 1, 10),
      seed: q.seed, exclude, chase: q.chase === 'true' || q.chase === '1',
    });
  }, {
    summary: 'What should I play? A few picks from the library for the time you have, each with plain-language reasons',
    query: {
      minutes: 'time you have: 5..1440, or long (a long session; 4h). Omitted: any length (quick mode assumes 30)',
      mode: `${Object.entries(MODES).map(([k, m]) => `${k} (${m.label})`).join(' | ')}; default auto`,
      platform: 'only games owned on these platforms (comma list: steam,xbox,psn,manual,...)',
      count: 'picks, 1..10 (default 3): the first is the main pick, the rest alternates',
      seed: 'integer; the same inputs and seed give the same picks (default: today\'s date as YYYYMMDD). Pick again: seed + 1 with exclude',
      exclude: 'game ids already shown (comma list), left out of this answer',
      chase: 'true = also beaten games that have achievements left (chasing completion)',
    },
    returns: `{ mode, mode_label, minutes (the time used for the fit, null = any), long, platform, chase, seed, count, typical_session_minutes (the player's median tracked session) | null, picks: [${PICK_DOC}], `
      + 'considered (games scored), excluded_counts: { hidden, excluded (every entry excluded as a double count), wishlist, completed, dropped, beaten (unless chase and achievements are left), never, snoozed, platform, shown (exclude), just_played (the most played game of the last 3 days; not in keep mode) }, note }. '
      + 'Never suggested: hidden, excluded or wishlist games, completed and dropped ones, and games snoozed or marked never (POST /suggest/feedback). '
      + 'Signals (each 0..1, weighed per mode): fit (typical session vs the time given), recent (tracked play in 14 days), momentum (60 days of play, none in the last 14), finish (achievement completion, few left), '
      + 'dusty (2h+ played, untouched 180+ days), fresh (under 1h played), pref (favorite / rating), status (playing > backlog > paused > beaten > unset). What is installed is unknown.',
  });
  r.get('/api/v1/suggest/feedback', () => feedbackList(db), {
    summary: 'Games snoozed ("Not now") or never to be suggested, to list and undo',
    returns: '{ items: [{ game_id, title, cover_url, action: snooze | never, until (snooze: suggested again from then) | null, created_at }], snoozed, never } (expired snoozes are left out)',
  });
  r.post('/api/v1/suggest/feedback', (c) => setFeedback(db, c.body), {
    summary: 'Not now (snooze a game for some days), never suggest it, or reset either',
    body: '{ game_id, action: snooze | never | reset, days? (snooze: 1..365, default 7) }',
    returns: '{ ok, game_id, action, until | null }',
  });

  // ---------- duplicates ----------
  r.get('/api/v1/duplicates', (c) => {
    const d = findDuplicates(db, { threshold: Number(c.query.threshold) || 0.8, limit: clamp(c.query.limit, 300, 1, 5000) });
    return c.query.summary === 'true' ? { counts: d.counts } : d;
  }, { summary: 'Merge suggestions, double-counted entries, cross-platform games (each list capped; see counts)', query: { threshold: '0..1 (default 0.8)', limit: 'per list, default 300', summary: 'true = counts only' } });
  r.post('/api/v1/duplicates/dismiss', (c) => {
    if (!c.body.key) throw new HttpError(400, 'key is required');
    const key = String(c.body.key);
    const games = (key.match(/\d+/g) || []).map(Number);
    const names = key.startsWith('merge:') ? games.map(gameTitle).join(' and ') : null;
    const label = names ? `Kept ${names} as separate games` : key.startsWith('split:') ? `Kept ${gameTitle(games[0])} as one game` : 'Kept both copies counted';
    return fix(c, { kind: 'dismiss', label, scope: { keys: [key], games: key.startsWith('merge:') ? games : [] } }, () => {
      if (c.body.review !== undefined) checkDuplicate(db,c.body.review,x => x.key === key);
      db.prepare('INSERT OR IGNORE INTO dismissed_duplicates(key, created_at) VALUES (?, ?)').run(key, Date.now());
      return { ok: true };
    });
  }, { summary: 'Dismiss a duplicate suggestion', body: '{ key }', query: FIX_Q, returns: `{ ok }.${FIX_RET}` });
  r.post('/api/v1/duplicates/undismiss', (c) => {
    if (!c.body.key) throw new HttpError(400, 'key is required');
    db.prepare('DELETE FROM dismissed_duplicates WHERE key = ?').run(String(c.body.key));
    return { ok: true };
  }, { summary: 'Bring back one dismissed duplicate (undo Ignore / Not the same)', body: '{ key }' });
  r.delete('/api/v1/duplicates/dismissed', (c) => {
    if (c.query.review !== undefined) {
      reopenDuplicates(db,c.query.review);
      return { ok: true };
    }
    // Preserve the full reset for clients explicitly using the original endpoint.
    // (the table also keeps answers that are not about duplicates: Still playing? and turned-down status suggestions)
    db.prepare("DELETE FROM dismissed_duplicates WHERE key NOT LIKE 'still:%' AND key NOT LIKE 'suggest:%' AND key NOT LIKE 'stamp:%' AND key NOT LIKE 'lib:%' AND key NOT LIKE 'check:%'").run();
    return { ok: true };
  }, { summary: 'Reopen dismissed duplicates', query: { review:'ignored_version from /duplicates to reopen only the comparisons shown' } });
}
