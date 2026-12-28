// Game details from IGDB, records, what to play next, and duplicates.
import { checkDuplicate, findDuplicates, reopenDuplicates } from '../../services/duplicates.js';
import { records } from '../../services/insights.js';
import { libraryLease, tx } from '../../db.js';
import { gameMeta, matchVersion } from '../../services/igdb.js';
import { upcomingReleases } from '../../services/upcoming.js';
import { gameTaste, setGameTaste, retuned, tuned, traitsOf } from '../../services/gametaste.js';
import { suggest, feedbackList, setFeedback, wishlistRanked, MODES } from '../../services/suggest.js';
import { suggestOutside, setOutside, outsideDeclined, inLibrary, forecastOf } from '../../services/suggest-outside.js';
import { manualGame } from '../../services/classics.js';
import { cleanTitle, manualEntry } from '../../services/library.js';
import { normalizeTitle } from '../../services/titles.js';
import { forgetToday, recordSeen } from '../../services/passed.js';
import { setTonight } from '../../services/tonight.js';
import { HttpError, routeId, toInt } from '../../util.js';
import { estimatesParam, namedParam, HIDDEN_Q } from './common.js';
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
  r.post('/api/v1/igdb/test', (c) => igdbCall(async () => {
    const b = c.body && typeof c.body === 'object' ? c.body : {};
    if ('igdb_client_id' in b || 'igdb_client_secret' in b) {
      await igdb().tryDetails(String(b.igdb_client_id ?? igdb().creds().id ?? '').trim(), String(b.igdb_client_secret ?? '').trim());
      return { ok: true };
    }
    await igdb().token(true); await igdb().query('games', 'fields name; limit 1;');
    return { ok: true };
  }), { summary: 'Check the saved IGDB (Twitch) client id and secret, or the ones sent (nothing is saved)', body: '{ igdb_client_id?, igdb_client_secret? } (left out: the saved ones)' });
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
  }, { summary: 'Search IGDB by title (to pick a match by hand, or a game to add). Games of exactly that name come first', query: { q: 'title, with a console after it to look there: "super metroid snes"' }, returns: '[{ id, name, year, release_date (ms), platforms (short names), played_on? (the console you typed), cover_url, thumb_url, main, url }]' });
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

  r.get('/api/v1/stats/records', (c) => records(db, { range: c.query.range || 'all', group: groupParam(c.query.group, ['month', 'year']), estimates: estimatesParam(c.query, settings), named: namedParam(c.query), ...insightOpts(c) }), {
    summary: 'Records and highlights: longest session, biggest day, best week / month, longest streak, most played game per period, first tracked session',
    query: { range: `${RANGE_Q} (default all)`, group: 'month|year for most_played_by (default: year for ranges over 400 days, else month)', game_id: '', platform: '', estimates: `${EST_Q} - most played only; the other records are tracked play`, hidden: HIDDEN_Q },
    returns: `{ range: { from, to, label }, estimates, tracked_minutes, estimated_minutes, sessions, days_played, games_played, longest_session: ${SESSION_REF_DOC} | null, first_session: (same) | null, `
      + 'biggest_day: { day, minutes } | null, best_week: { key, from, to (days; weeks start on week_starts_on), minutes } | null, best_month: { key, minutes } | null, '
      + 'longest_streak: { days, from, to } | null (in the range), current_streak (days, ending today or yesterday), '
      + 'most_played: { game_id, title, cover_url, minutes, estimated_minutes, share } | null, most_played_by: { group, items: [{ key, game_id, title, cover_url, minutes, estimated_minutes, share }] }, '
      + 'weekday: number[7] (tracked minutes, 0 = Sunday), hours: number[24] (exact sessions), '
      + 'highlights: [{ id (longest_session|biggest_day|best_week|longest_streak|most_played|favorite_weekday|time_of_day|first_session), text (an English one-liner from a fixed template), value, unit (minutes|days|percent), ...the ids / days it refers to }] }',
  });

  // ---------- what should I play? ----------
  const PICK_DOC = '{ game_id, title, cover_url, platforms: string[], status, rating (0-10) | null, favorite, forecast (0-10: how you might rate a game new to you, a guess learned from your ratings; never stored) | null, minutes (lifetime), commitment: { minutes (the typical main story from IGDB), weeks (of your own tracked play, from the last 60 days) | null } | null (only for a game you have not started), score (0-100), mode_match (false: no game has what the mode looks for, this is the closest), '
    + 'about (what it is, one sentence from IGDB, for a game played under an hour) | null, reasons: [{ id (fit|recent|momentum|finish|last_sitting (what is left of a typical main story fits the time)|series_next (follows one you finished in its series; value: that game\'s id)|before_sequel (the next in its series is on your wishlist and comes out within 180 days; value: when)|busy (short, with 3 stories or more in progress)|dusty|fresh|vibe (what Steam\'s players call it, for a mood in q)|steam_reviews|forecast|edition|length|favorite|rating|status|played (only when nothing else stands out), or fit_long: sessions run longer than the time given, or alike: much like a game marked not for you, or busy_long: a long one with 3 stories or more in progress, or reviews_worse: its Steam reviews of the last three months are well below the rest, or passed: often the first pick and never taken up, or series_before: the game before it in its series is in the library, unplayed (value: its id), or tonight: shares genres with one you are not in the mood for, or taste: you asked for more or less of its genre, theme or maker), text (an English line with the numbers), value (the number the line is built on: minutes, a percent, days, a rating, a status) }] (the strongest first, at most 3 plus fit_long, alike, passed, taste and tonight), '
    + 'typical_session_minutes (median tracked session of the game), typical_session_source (game | overall: the player\'s median, the game has fewer than 2 sessions | default: 60, nothing tracked), '
    + 'last_played_at | null, achievements: { unlocked, total, percent } | null, launch_url (steam://rungameid/... for a synced Steam game) | null }';
  r.get('/api/v1/releases/upcoming', () => upcomingReleases(db), {
    summary: 'Games on your wishlists that are still to come, soonest first, and those out in the last 60 days: your Steam wishlist and the games marked Wishlist here (dates from IGDB)',
    returns: "{ releases: [{ title, on ('2027-03-05', '2027-03' or '2027-Q1': as exact as the store says), precision: day|month|quarter, date_text (null for a day), out, wishlists: [steam|vestigo], steam_appid, igdb_id, game_id, url }], undated (wished games with no date closer than a year), steam: { checked_at, games } | null (not read yet) }",
  });
  const steam = () => ({ tags: app.steamTags, reviews: app.steamReviews });
  r.get('/api/v1/suggest', (c) => {
    const q = c.query;
    const exclude = String(q.exclude || '').split(',').map((x) => toInt(x)).filter((x) => x != null);
    if (q.mode === 'outside') return igdbCall(() => suggestOutside(db, app.igdb, { platform: q.platform, count: clamp(q.count, 3, 1, 10), exclude, q: q.q, who: q.who, steam: steam() }));
    return suggest(db, {
      minutes: q.minutes, mode: q.mode || 'auto', platform: q.platform, count: clamp(q.count, 3, 1, 10),
      seed: q.seed, exclude, chase: q.chase === 'true' || q.chase === '1', q: q.q, who: q.who, usual: q.usual === 'true' || q.usual === '1',
    });
  }, {
    summary: 'What should I play? A few picks from the library for the time you have, each with plain-language reasons',
    query: {
      minutes: 'time you have: 5..1440, or long (a long session; 4h). Omitted: any length (quick mode assumes 30)',
      mode: `${Object.entries(MODES).map(([k, m]) => `${k} (${m.label})`).join(' | ')} | outside (Not in my library: games you do not have, by forecast; needs IGDB, takes only platform, count, exclude, who and q, and answers as described at the end); default auto`,
      usual: 'true = start from the time you usually have at this hour, on this kind of day (usual in the answer); minutes is used when there is too little play to say',
      platform: 'only games owned on these platforms (comma list: steam,xbox,psn,manual,...)',
      count: 'picks, 1..10 (default 3): the first is the main pick, the rest alternates',
      seed: 'integer; the same inputs and seed give the same picks (default: today\'s date as YYYYMMDD). Pick again: seed + 1 with exclude',
      exclude: 'game ids already shown (comma list), left out of this answer (outside: IGDB ids)',
      who: 'only games to play alone (solo), together in one room (couch) or with others online (online), by IGDB\'s modes and Steam\'s player tags; a game neither knows is left out',
      chase: 'true = also beaten games that have achievements left (chasing completion)',
      q: 'a few plain words, up to 160 characters: only games that fit them ("90s RPGs", "rainy night", "cozy and short", "something like Hades but not horror"). Read by fixed rules on this server. With mode=outside, IGDB is asked for the genres, years and other words in it',
    },
    returns: `{ mode, mode_label, minutes (the time used for the fit, null = any), long, usual: { minutes (15 | 30 | 60 | 120 | long), typical (your median sitting), sittings, when } | null (with usual=true, from 8 sittings on), platform, chase, seed, count, typical_session_minutes (the player's median tracked session) | null, picks: [${PICK_DOC}], `
      + 'considered (games scored), excluded_counts: { hidden, excluded (every entry excluded as a double count), wishlist, completed, dropped, beaten (unless chase and achievements are left), not_a_game (a demo, beta, test or dedicated server or soundtrack, unless played in the last 2 weeks), never, not_for_me, snoozed, ruled_out (a genre or theme set to never in POST /suggest/taste; not a game you are playing, keep mode or with q), platform, shown (exclude), just_played (the most played game of the last 3 days; not in keep mode or with q), tonight (not in the mood for it), not_asked (does not fit q), not_who }, '
      + 'asked: { understood: [text], ignored: [words nothing matched] } | null (with q), tonight: { until, games: [{ id, title }] } | null (POST /suggest/tonight), '
      + 'taken_up (picks you said you want to play; GET /suggest/feedback says what came of them), '
      + 'forecast: { ratings (games you rated that it learned from), usual (your average rating, 0-10), error (how far off it was on rated games held back from it), usual_error (the same for always answering your usual rating), orders (false: shown, but it does not move picks) } | null (auto, new, tried and surprise only; null under 40 ratings, or when it does no better than your usual rating), note }. '
      + 'Never suggested: hidden, excluded or wishlist games, completed and dropped ones, and games snoozed, marked never or not for you (POST /suggest/feedback), with their other editions unless you play, rated, favorited or took up that one (keep mode and q leave out the marked game alone). '
      + 'Signals (each 0..1, weighed per mode): fit (typical session vs the time given), recent (tracked play in 14 days), momentum (60 days of play, none in the last 14), finish (achievement completion, few left), '
      + 'dusty (2h+ played, untouched 180+ days), fresh (under 1h played: in new only games never opened, in tried only the ones tried and left), pref (favorite / rating), status (playing > backlog > paused > beaten > unset). Among games new to you a forecast moves the score by at most 12 of 100 (a game tried and left has to look half a star better for the same lift), another edition of a game you rated or finished says so (reason id edition) and takes no forecast, and a game much like one marked not for you loses up to 10 (reason id alike). Under 40 ratings, a game new to you gains up to 8 for being much like one you rated 4 of 5 or more or made a favorite (up to 6 for one you played for 20 hours without rating it; reason id like_liked) and moves by up to 5 with its IGDB score (reason id igdb_score). A game that was the first pick on 4 days or more and never taken up loses 3 to 12 (reason id passed; POST /suggest/seen), except one being played. In new and tried (without q, and only when forecast.orders is true), when a pick would repeat a series, studio or game already in the list, one within 2 of 100 takes its place if it fits the time as well and its forecast is no more than a quarter star lower; the first pick never changes. What is installed is unknown. '
      + 'mode=outside answers { mode, mode_label, platform, count, needs: igdb (not set up) | platform (nothing in the library says what you play on) | null, asked (as above, with q), picks: [{ igdb_id, title, cover_url, url (its IGDB page), year, played_on: string[] (your machines it is out on), genres, about (one sentence from IGDB) | null, '
      + 'forecast (0-10) | null, commitment: { minutes } | null, traits: { genre, theme, developer, vibe: [name] }, reasons: [{ id (vibe | forecast | series_next | like_liked | steam_reviews | reviews_worse | taste | igdb_score | length), text, value }] }], considered, excluded_counts: { in_library (any edition, also hidden or wished for), not_for_me, ruled_out, unreleased, shown }, forecast (as above, only where it may order picks) | null, '
      + 'no_forecast: { why: few (under 40 ratings) | no_better (no closer than your usual rating, or it does not put the ones you liked first), rated, needs } | null }: highest forecast first, or in the order of IGDB\'s players where there is no forecast.',
  });
  r.get('/api/v1/suggest/wishlist', () => wishlistRanked(db), {
    summary: 'The wish list, the games you would likely rate highest first',
    returns: '{ forecast: the summary GET /suggest gives | null (under 40 ratings, or when a forecast does no better than your usual rating: the list is then newest wish first), '
      + 'items: [{ game_id, title, cover_url, forecast (0-10, a guess, never stored as a rating) | null, likely (clearly above your usual rating), reason (an English line) | null, commitment: { minutes (the typical main story from IGDB) } | null }] }',
  });
  r.post('/api/v1/suggest/outside', async (c) => {
    const id = c.body?.igdb_id;
    if (c.body?.action !== 'wishlist') return setOutside(db, settings, app.igdb, c.body);
    if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, 'igdb_id must be an IGDB game id');
    const provider = igdb();
    if (!provider.configured()) throw new HttpError(409, 'Set up IGDB first (a Twitch client id and secret)');
    const sameLibrary = libraryLease(db);
    const rec = (await igdbCall(() => provider.details([id]))).get(id);
    if (!sameLibrary()) throw new HttpError(409, 'The library was restored. Pick again.');
    if (!rec?.name) throw new HttpError(404, `IGDB has no game ${id}`);
    const title = cleanTitle(rec.name).slice(0, 300);
    if (inLibrary(db, rec)) throw new HttpError(409, `${title} is already in your library`);
    const ahead = forecastOf(db, rec);
    const now = Date.now();
    return fix(c, { kind: 'add_game', label: `Added ${title} to your wishlist`, scope: { games: [] }, extraGames: (gid) => [gid] }, () => tx(db, () => {
      // (another game of the same name, Prey of 2006 and of 2017, stays a game of its own)
      const separate = !!db.prepare('SELECT 1 FROM games WHERE norm_title = ?').get(normalizeTitle(title));
      const gid = manualGame(db, { title, separate }, null, now);
      manualEntry(db, gid, now);
      db.prepare("UPDATE games SET status = 'wishlist' WHERE id = ?").run(gid);
      provider.store(gid, rec, 'manual', { locked: true });
      // the guess you went by, for the stars you may give it one day (GET /suggest/feedback: forecasts)
      if (ahead) db.prepare('INSERT OR IGNORE INTO game_forecasts(game_id, value, usual, shown_at) VALUES (?, ?, ?, ?)').run(gid, ahead.value, ahead.usual, now);
      return gid;
    }), (gid, change) => ({ ok: true, igdb_id: id, action: 'wishlist', game_id: gid, title, change }));
  }, {
    summary: 'A pick from outside the library (GET /suggest?mode=outside): put it on the wish list, or say it is not for you', query: FIX_Q,
    body: '{ igdb_id, action: wishlist (adds the game with the status Wishlist and its IGDB details) | less (not for me: left out, with its other editions) | reset (suggested again) }',
    returns: `{ ok, igdb_id, action, game_id and title (wishlist) }.${FIX_RET}`,
  });
  r.get('/api/v1/suggest/feedback', () => ({ ...feedbackList(db), outside: outsideDeclined(db) }), {
    summary: 'Games left out of the picker, to list and undo, and what came of the picks you took up',
    returns: '{ items: [{ game_id, title, cover_url, action: snooze | never | less, until (snooze: suggested again from then) | null, created_at }], snoozed, never, not_for_me (expired snoozes are left out), outside: [{ igdb_id, title, cover_url, action: less, created_at }] (games you do not have; POST /suggest/outside), '
      + 'wanted: [{ game_id, title, cover_url, action: wanted, created_at, status, rating, outcome: { minutes, days (tracked play since that day, never an estimate), started, '
      + 'stuck (2h of it, or a third of a typical main story when that is less, on 2 days or more), finished (started, and now beaten or completed), liked (started, rated 8 of 10 or more), bounced (started, under 1h, nothing for 30 days) } }], '
      + 'outcomes: { wanted, started, stuck, finished, liked, bounced } (games counted), '
      + 'forecasts: { saved (the forecast first shown for a game is kept), graded (of those, games you rated by hand since), error, usual_error (0-10: the average miss on the graded ones, and that of always answering your usual rating) | null } }',
  });
  r.post('/api/v1/suggest/feedback', (c) => setFeedback(db, c.body), {
    summary: 'What a status cannot say about a pick: not now, never, not for me, or that you took it up',
    body: '{ game_id, action: snooze (left out for some days) | never (left out) | less (not for me: left out, and games new to you in its series or sharing most of its genres and themes move down) '
      + '| wanted (you took the pick up: leaves nothing out, GET says what came of it; set the status to backlog yourself) | reset, days? (snooze: 1..365, default 7) }. '
      + 'One line a game: a new action replaces the last. Played it already, dropped it, want to return to it: that is the game\'s status and rating (PATCH /games/{id}).',
    returns: '{ ok, game_id, action, until | null }',
  });
  r.post('/api/v1/suggest/seen', (c) => recordSeen(db, settings, c.body), {
    summary: 'Say that the first pick was on screen, or got a closer look: one shown on 4 days and never taken up moves down for up to six weeks',
    body: '{ game_id, what: seen (counts once a day) | opened (its count starts over) }',
    returns: '{ ok }',
  });

  r.post('/api/v1/suggest/tonight', (c) => {
    const answer = setTonight(db, settings, c.body);
    if (c.body?.game_id && c.body.undo !== true) forgetToday(db, settings, toInt(c.body.game_id));
    return answer;
  }, {
    summary: 'Not in the mood: leave a game out, and move the ones like it down, until 4 in the morning. Nothing lasting is learned from it',
    body: '{ game_id, undo? } or { clear: true }',
    returns: '{ ok, tonight: { until, games: [{ id, title }] } | null }',
  });

  r.get('/api/v1/suggest/taste', (c) => {
    if (c.query.game_id == null) return gameTaste(db);
    const id = routeId(c.query.game_id);
    if (!db.prepare('SELECT 1 FROM games WHERE id = ?').get(id)) throw new HttpError(404, 'Game not found');
    return { ...gameTaste(db), traits: traitsOf(db, id) };
  }, {
    query: { game_id: 'a game of the library: traits says what it is, to ask for more or less of' },
    summary: 'Your taste: the genres, themes and makers of the games you played for an hour or rated, and what you asked for more or less of',
    returns: '{ games, rated, usual (your average rating, 0-10) | null, genre, theme, developer: [{ name, games, minutes, rated, average (0-10) | null }] (most played first, up to 40; a maker from two games), '
      + 'vibe: [name] (how a game can feel, to ask for more or less of), traits: { genre, theme, developer, vibe: [name] } (with game_id), '
      + 'tuned: { genre, theme: { name: more | less | never }, developer, vibe: { name: more | less }, dial: { length, age, known, praise: more | less }, firm: { dial: true (a lot) } }, doubts: [{ kind, name, lean }] (what your own ratings contradict: it counts half) }',
  });
  r.post('/api/v1/suggest/taste', (c) => setGameTaste(db, settings, c.body), {
    summary: 'Ask What should I play? for more or less of a genre, a theme, a maker or a vibe (how it feels, from Steam\'s player tags), or for shorter or longer (dial length), older or newer (age), lesser or well known (known) or well-reviewed (praise, more only) games. It moves a game by at most 8 of 100, half that when your ratings say the opposite, and lasts until taken back',
    body: '{ kind: genre | theme | developer | vibe | dial, name, lean: less | same | more, or never for a genre or theme: its games leave the picks, except one you are playing; firm (on a dial): true = a lot, twice the pull and up to 12 of 100 }, { changes: [the same, up to 60] } or { clear: true }',
    returns: '{ ok, tuned (as GET /suggest/taste) }',
  });
  r.post('/api/v1/suggest/taste/preview', async (c) => {
    const taste = retuned(db, c.body);
    const b = c.body;
    if (b.mode === 'outside') {
      const look = async (t) => (await suggestOutside(db, app.igdb, { platform: b.platform, count: 3, q: b.q, who: b.who, steam: steam(), taste: t })).picks.map(({ igdb_id, title, cover_url }) => ({ igdb_id, title, cover_url }));
      return igdbCall(async () => ({ before: await look(tuned(db)), after: await look(taste) }));
    }
    const look = (t) => suggest(db, { minutes: b.minutes, mode: b.mode || 'auto', platform: b.platform, seed: b.seed, chase: b.chase === true, q: b.q, who: b.who, count: 3, taste: t }).picks.map(({ game_id, title, cover_url }) => ({ game_id, title, cover_url }));
    return { before: look(tuned(db)), after: look(taste) };
  }, {
    summary: 'What the picks would be with other taste settings, beside what they are now. Nothing is kept',
    body: '{ changes: [as POST /suggest/taste], and as GET /suggest takes them: minutes, mode, platform, seed, chase, who, q }',
    returns: '{ before, after: [{ game_id or igdb_id (outside), title, cover_url }] (the first three each) }',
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
