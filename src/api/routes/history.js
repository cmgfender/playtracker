import { consumeDraft, draftReleases } from '../../services/remember-draft.js';
import { fixedPart, knownPart } from '../../../public/memory-periods.js';
import { checkSelectedCopy } from '../../services/copy-review.js';
// Weekly summary, same play, playthroughs, still playing, which days, and history inference.
import { samePlayReview, familyOf } from '../../services/platforms.js';
import { prepareSession, loggedAlready } from './sessions.js';
import { knownLaunch } from '../../services/release-evidence.js';
import { compareDates, dayOf, STATUS_DATE } from '../../services/statusdates.js';
import { manualDestination, manualGame, openPage, checkMemories, dateMemory, dateTypedPlay, setMemoryYear } from '../../services/classics.js';
import { tx } from '../../db.js';
import { providers } from '../../providers/index.js';
import { memo, sessionMemo, countedSessionMemo } from '../../services/stats.js';
import { findOrCreateGame, cleanTitle } from '../../services/library.js';
import { normalizeTitle, givenTitle } from '../../services/titles.js';
import { reinferMany, reinferPendingAsync, styleOf, INFER_VERSION } from '../../services/inference.js';
import { historyContext, periodStart } from '../../services/histcontext.js';
import { flushRollups } from '../../services/rollup.js';
import { assumedSql } from '../../services/assumed.js';
import { stillPlaying, answerStillPlaying, STILL_ANSWERS, STILL_PLAYING_DAYS } from '../../services/status.js';
import { whichDays, answerWhichDays, lumpFor, AnswerError } from '../../services/gaps.js';
import { playedOn, readPlaythrough, checkPlaythrough, insertPlaythrough, isPlaythrough, playedOnList, playthroughQuestions, answerPlaythrough } from '../../services/playthroughs.js';
import { originalOf, originalBefore } from '../../services/originals.js';
import { END as CONSOLE_END } from '../../services/playoptions.js';
import { weeklySummary, summaryText } from '../../services/digest.js';
import { destination, sendSummary } from '../../services/webhook.js';
import { coversFrom } from '../../services/chatcards.js';
import { withFacts } from '../../services/facts.js';
import { HttpError, recordId, routeId, toInt, wholeMinutes, fmtMinutes as fmtMins } from '../../util.js';
import { checkSelectedGame, platformParam, STATUSES, timeField, tooLong } from './common.js';
import { BRAND } from '../../brand.js';

/** Registers this file's routes on r, in the order they have always had. */
export function register(r, app, ctx) {
  const { clamp, db, settings, dry, gameTitle, entryLabel, fix, FIX_Q, FIX_RET, getGame } = ctx;

  // ---------- weekly summary ----------
  r.get('/api/v1/summary/week', (c) => {
    const weeksAgo = c.query.weeks_ago == null || c.query.weeks_ago === '' ? 1 : toInt(c.query.weeks_ago);
    if (!Number.isInteger(weeksAgo) || weeksAgo < 0 || weeksAgo > 520) throw new HttpError(400, 'weeks_ago must be 0..520');
    const s = weeklySummary(db, { weeksAgo, weekStartsOn: settings.get('week_starts_on') });
    // last week's summary carries today's facts, as the one sent does
    if (weeksAgo !== 1) return { ...s, text: summaryText(s) };
    const f = withFacts(db, s, summaryText(s), { weekStartsOn: settings.get('week_starts_on') });
    return { ...f.summary, text: f.text };
  }, {
    summary: 'A week in numbers: what the weekly webhook summary sends (tracked play only)',
    query: { weeks_ago: '0 = this week so far, 1 = last week (default), …' },
    returns: '{ week: { from, to, start_day, end_day, complete }, minutes, sessions, games_played, days_played, previous_minutes, change_percent, top_games, platforms, new_games, '
      + 'achievements: { unlocked, points, rarest, platinums }, longest_session, busiest_day, streak_days, text }',
  });
  r.post('/api/v1/summary/week/send', async () => {
    const url = destination(settings.all());
    if (!url) throw new HttpError(400, 'Choose where to send notifications first');
    const s = weeklySummary(db, { weeksAgo: 1, weekStartsOn: settings.get('week_starts_on') });
    const f = withFacts(db, s, summaryText(s), { weekStartsOn: settings.get('week_starts_on') });
    try { await sendSummary(url, f.summary, f.text, coversFrom(db)); } catch (err) { throw new HttpError(502, err.message); }
    return { ok: true };
  }, { summary: "Send last week's summary to the webhook now (a test; the scheduled one still goes out)" });

  // ---------- integrations ----------
  // ---------- history inference ----------
  const HISTORY_DOC = {
    summary: 'Adjust how pre-tracking history is dated: manual first/last played window, or mode=undated to keep it out of charts',
    body: '{ memory_year?: number|null (on a remembered play, send separately with expected_year, expected_game, expected_entry, expected_minutes, expected_platform and expected_copy from the displayed play), first_played_at?, last_played_at?, stretches?: [{ first_played_at, last_played_at, minutes? }] (played in 2-12 separate stretches, each spread evenly; one may leave out minutes to take the rest), coarse?: boolean (the window was answered as a period - "mostly 2018" - and is spread evenly over it), mode?: "auto"|"undated", reset?: boolean, '
      + 'confirm?: boolean (keep the current estimate), acknowledge?: boolean (keep your dates although evidence disagrees: it is no longer pointed out), '
      + 'minutes?: number (games added by hand only: the minutes played before the game was added) }',
  };
  HISTORY_DOC.query = FIX_Q;
 HISTORY_DOC.returns = `the game.${FIX_RET}`;
  // ---------- "Same play?": a file and an account gave different hours for one copy ----------
  r.get('/api/v1/same-play', () => {
    const rows = db.prepare(`SELECT e.*, a.name account_name, g.title game_title FROM entries e JOIN games g ON g.id = e.game_id LEFT JOIN accounts a ON a.id = e.account_id
      WHERE e.excluded = 0 AND json_extract(e.hist, '$.same_play') IS NOT NULL AND json_extract(e.hist, '$.same_play.answered') IS NULL ORDER BY g.title`).all();
    return { items: rows.map((e) => {
      const h = JSON.parse(e.hist);
      const sp = h.same_play;
      const review = samePlayReview(db, e, h);
      return { entry_id: e.id, game_id: e.game_id, title: e.game_title, platform: e.platform, account_name: e.account_name, from: sp.from ?? null,
        imported_min: sp.imported_min, platform_min: review.platform_min, review, counted_min: e.playtime_min, at: sp.at ?? null };
    }).concat(playthroughQuestions(db)) };
  }, { summary: '"Same play?" questions: copies where a file and the account gave different hours (the most is counted until you answer)', returns: '{ items: [{ entry_id, game_id, title, platform, account_name, from, imported_min, platform_min, counted_min, at, review }] }' });

  r.post('/api/v1/same-play', (c) => {
    if (c.body.playthrough_id != null) {
      // a playthrough you typed and an account that may count the same play
      const pt = recordId(c.body.playthrough_id); const en = recordId(c.body.entry_id);
      if (typeof c.body.same !== 'boolean') throw new HttpError(400, 'same must be true (the account counts this play) or false (two different plays)');
      const p = db.prepare('SELECT game_id, meta FROM entries WHERE id = ?').get(pt);
      if (!p) throw new HttpError(404, 'Playthrough not found');
      const acct = db.prepare('SELECT a.name FROM entries e JOIN accounts a ON a.id = e.account_id WHERE e.id = ?').get(en)?.name || 'the account';
      const on = JSON.parse(p.meta || '{}').played_on || 'that platform';
      const label = c.body.same ? `Same play: ${acct} already counts the ${on} play of ${gameTitle(p.game_id)}` : `Two different plays of ${gameTitle(p.game_id)}: ${on} and ${acct}`;
      return fix(c, { kind: 'same_play', label, scope: { games: [p.game_id] } }, () => tx(db, () => answerPlaythrough(db, pt, en, c.body.same, { settings: settings.all(), expected: c.body.expected })));
    }
    const id = recordId(c.body.entry_id);
    const answer = String(c.body.answer || '');
    if (!['most', 'account', 'separate'].includes(answer)) throw new HttpError(400, 'answer must be most, account or separate');
    const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
    if (!e) throw new HttpError(404, 'Entry not found');
    const h = JSON.parse(e.hist || '{}');
    if (e.excluded) throw new HttpError(409, 'This copy is excluded. Include it again before reviewing its hours.');
    if (!h.same_play) throw new HttpError(409, 'There is no "Same play?" question for this copy');
    if (h.same_play.answered) throw new HttpError(409, 'This question was already answered. Refresh the game or undo the earlier choice.');
    const review = samePlayReview(db, e, h);
    if (c.body.expected !== undefined && c.body.expected !== review.version) {
      throw new HttpError(409, 'The hours changed. Review the latest totals before choosing.');
    }
    const label = answer === 'most' ? `Kept the most hours for ${entryLabel(e)} of ${gameTitle(e.game_id)}`
      : answer === 'account' ? `Counted ${entryLabel(e)}'s own hours for ${gameTitle(e.game_id)}`
        : `Counted the imported hours of ${gameTitle(e.game_id)} as play of their own`;
    return fix(c, { kind: 'same_play', label, scope: { games: [e.game_id] } }, () => {
      let made = null;
      // The edit follows the copy it was made on. If the user separates
      // the file, move its edit with it. Never remove recorded sessions.
      const fileEdit = h.same_play.file_adjustment || 0;
      const accountEdit = (h.library_adjustment || 0) - fileEdit;
      const drop = answer === 'most' ? 0 : e.playtime_min - review.account_min;
      if (drop) db.prepare('UPDATE entries SET playtime_min = playtime_min - ?, baseline_min = baseline_min - ? WHERE id = ?').run(drop, drop, id);
      if (answer === 'separate') {
        // the file's hours were other play: a copy of their own, beside the account's
        const now = Date.now();
        const plat = String(h.same_play.from || 'import').toLowerCase();
        const ext = `import:${normalizeTitle(e.title)}${db.prepare('SELECT 1 FROM entries WHERE account_id IS NULL AND platform = ? AND ext_id = ?').get(plat, `import:${normalizeTitle(e.title)}`) ? `:${now}` : ''}`;
        const fileTotal = review.file_min;
        made = Number(db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at, last_synced_at) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(e.game_id, plat, ext, e.title, fileTotal, fileTotal, now, now).lastInsertRowid);
        const fileHistory = { separate_play: true, tracking_start: h.tracking_start || e.first_seen_at, ...(fileEdit ? { library_adjustment: fileEdit } : {}) };
        db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify(fileHistory), made);
      }
      h.same_play = { ...h.same_play, answered: answer, answered_at: Date.now() };
      const cur = JSON.parse(db.prepare('SELECT hist FROM entries WHERE id = ?').get(id).hist || '{}');
      // the answer sets the total: the platform's readings count from it again, with no offset kept
      // from before it (one left would put the hours taken off back on the next sync)
      const { platform_offset: _o, platform_counter: _c, platform_raw: _r, platform_high: _h, platform_low: _l, ...rest } = cur;
      if (fileEdit && answer !== 'most') {
        if (accountEdit) rest.library_adjustment = accountEdit;
        else delete rest.library_adjustment;
      }
      db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify({ ...rest, same_play: h.same_play }), id);
      reinferMany(db, [id, ...(made ? [made] : [])], { settings: settings.all() });
      return { entry_id: id, answer, ...(made ? { new_entry_id: made } : {}) };
    });
  }, { query: FIX_Q, summary: 'Answer "Same play?" for a copy: most (keep the most hours), account (the account\'s own hours are right), separate (the file\'s hours were other play: a copy of their own)', body: '{ entry_id, answer: most | account | separate, expected?: review.version (use the same version for preview and save) }', returns: `{ entry_id, answer, new_entry_id? }.${FIX_RET}` });

  // ---------- playthroughs: a time you played a game, typed ----------
  // a play can be of the original of a version you have (MGS4 on PS3 in 2008, on the Master
  // Collection's page): it says which release it was, it can't start before that release came out,
  // and it is never the same play as an account's hours of the version
  // A play of a version dated before the version came out, or on a console that was gone by then
  // (typed "at release on PS3" on the 2026 Master Collection, an import, the iPhone), is a play of
  // the original: the same rule wherever it comes from. release: "this" says it was this version.
  const readDated = (gid,b,now) => dateTypedPlay(readPlaythrough(db,gid,b,{now}),gameTitle(gid),b,now);
  const readRelease = (gid, b, now) => {
    if (b.release === 'this') return readDated(gid, { ...b, release: undefined }, now);
    if (b.release == null) {
      const ob = originalBefore(db, gid, { now });
      if (ob) {
        const vy = ob.version.year;
        const k = playedOn(b.platform ?? b.played_on).platform;
        const gone = CONSOLE_END[k] && CONSOLE_END[k] < vy;
        const dated = b.first_played_at != null || b.last_played_at != null || b.year != null;
        const y = b.year != null ? Number(b.year) : b.first_played_at != null || b.last_played_at != null ? new Date(b.first_played_at ?? b.last_played_at).getFullYear() : null;
        if ((dated && y != null && y < vy) || (!dated && gone)) return readRelease(gid, { ...b, release: 'original' }, now);
      }
      return readDated(gid, b, now);
    }
    if (b.release !== 'original') throw new HttpError(400, 'release must be "original" or "this"');
    const o = originalOf(db, gid, { now });
    if (!o) throw new HttpError(400, `${BRAND.name} doesn’t know this game as a remake, remaster or re-release of one original`);
    const dated = b.first_played_at != null || b.last_played_at != null || b.year != null;
    // the original is in your library (Oblivion beside Oblivion Remastered): the play goes on its page
    if (o.game_id && o.game_id !== gid) return { ...readDated(o.game_id, { ...b, release: undefined }, now), onGame: o.game_id };
    if (b.at_release && !dated && !o.year) throw new HttpError(400, `${BRAND.name} doesn’t know the year the original came out: give the year you played it`);
    // (hours assumed from the version's achievements are the version's: they stay)
    const p = readPlaythrough(db, gid, { ...b, ...(b.at_release && !dated ? { at_release: false, year: o.year } : {}), separate: true, keep_assumed: true }, { now });
    const from = p.start ? new Date(p.start).getFullYear() : null;
    if (from != null && o.year && from < o.year) throw new HttpError(400, `${o.title} came out in ${o.year}: you can’t have played it before then`);
    return { ...p, release: { title: o.title, year: o.year } };
  };
  r.get('/api/v1/playthroughs/platforms', () => ({ items: playedOnList() }),
    { summary: 'The platforms a playthrough can name (any other name is kept as you write it), with the other names each is known by', returns: '{ items: [{ platform, label, aliases: [normalised names: "n64", "nintendo64"] }] }' });
  function readPlays(gid, b, now) {
    return b.plays.map((x, i) => {
      try {
        const p = readRelease(gid, { ...(x && typeof x === 'object' ? x : {}), said: x?.said ?? b.said, keep_assumed: x?.keep_assumed ?? b.keep_assumed }, now);
        checkPlaythrough(db, p.onGame ?? gid, p);
        return p;
      } catch (e) { throw Object.assign(new HttpError(e.status || 400, b.plays.length > 1 ? `Play ${i + 1}: ${e.message}` : e.message), e.body ? { body: e.body } : {}); }
    });
  }

  // One sentence may describe both a playthrough and individual sessions.
  // Use a distinct route so an older server cannot silently save only part.
  r.post('/api/v1/games/:id/add-play', (c) => {
    const gid = routeId(c.params.id);
    const { sessions, plays = [], expected_game } = c.body || {};
    if (!Array.isArray(sessions) || !sessions.length || !Array.isArray(plays) || sessions.length + plays.length > 40)
      throw new HttpError(400, 'Add at least one session and up to 40 plays in total.');
    checkSelectedGame(db, gid, expected_game);
    if (!gid || !db.prepare('SELECT 1 FROM games WHERE id = ?').get(gid)) throw new HttpError(404, 'Game not found');
    const now = Date.now();
    const ps = readPlays(gid, {...c.body, plays}, now);
    const rows = sessions.map((s, i) => {
      if (!s || typeof s !== 'object' || Array.isArray(s) || (s.game_id != null && s.game_id !== gid))
        throw new HttpError(400, `Session ${i+1} needs to be for the selected game.`);
      try { return prepareSession(ctx, {...s, game_id:gid}, now); }
      catch (err) {
        if (!(err instanceof HttpError)) throw err;
        throw new HttpError(err.status, `Session ${i+1}: ${err.message}`);
      }
    });
    const count = ps.length + rows.length;
    const minutes = [...ps, ...rows].reduce((sum, p) => sum + p.minutes, 0);
    const games = [...new Set([gid, ...ps.map(p => p.onGame ?? gid)])];
    const label = games.length > 1 ? `Added ${fmtMins(minutes)} across ${games.length} games`
      : `Added ${fmtMins(minutes)} of ${gameTitle(gid)} in ${count} ${ps.length ? 'plays' : count === 1 ? 'session' : 'sessions'}`;
    const already = dry(c) ? loggedAlready(db, rows) : [];
    const out = fix(c, {kind:ps.length ? 'playthrough' : 'log_session', label, scope:{games}}, () => {
      const playthrough_ids = ps.map((p,i) => insertPlaythrough(db, p.onGame ?? gid, p, {now:now+i, settings:settings.all(), statuses:STATUSES}));
      const session_ids = rows.map(row => row.save());
      return {game_id:gid, session_ids, playthrough_ids};
    });
    return already.length ? {...out, already} : out;
  }, {query:FIX_Q, summary:'Save one Add play sentence and undo it in one step',
    body:'{ expected_game?, sessions: [manual sessions for this game], plays?: [playthroughs] } (up to 40 combined)',
    returns:`{ game_id, session_ids, playthrough_ids }. A preview lists the sessions you logged by hand at the same time: already.${FIX_RET}`});

  // A game that is not in the library yet, with the play that names it. One write: the game never
  // stays behind on its own, and one Undo takes back both.
  r.post('/api/v1/add-play', (c) => {
    const title = givenTitle(c.body?.title);
    if (!title) throw new HttpError(400, 'title is required');
    tooLong(title);
    const { sessions = [], plays = [] } = c.body;
    if (!Array.isArray(sessions) || !Array.isArray(plays) || !(sessions.length + plays.length) || sessions.length + plays.length > 40)
      throw new HttpError(400, 'Add at least one play and up to 40 in total.');
    const dest = manualDestination(db, title, null, null, {review:true});
    if (dest.matches) throw Object.assign(new HttpError(409, `${gameTitle(dest.matches[0])} is already in your library. Search for it to add this play.`), {body:{code:'game_exists', matches:dest.matches}});
    const now = Date.now();
    let minutes = 0;
    return fix(c, {kind:'add_game', label:() => `Added ${cleanTitle(title)}${minutes ? ` and ${fmtMins(minutes)} of play` : ' and a play'}`, scope:{games:[]}, extraGames:(res) => [res.game_id]}, () => tx(db, () => {
      const gid = manualGame(db, dest, null, now);
      const ps = readPlays(gid, {...c.body, plays}, now);
      const rows = sessions.map((s) => {
        if (!s || typeof s !== 'object' || Array.isArray(s)) throw new HttpError(400, 'Each session must be an object.');
        return prepareSession(ctx, {...s, game_id:gid, expected_game:undefined}, now);
      });
      minutes = [...ps, ...rows].reduce((sum, p) => sum + (p.minutes || 0), 0);
      const playthrough_ids = ps.map((p,i) => insertPlaythrough(db, gid, p, {now:now+i, settings:settings.all(), statuses:STATUSES}));
      const session_ids = rows.map(row => row.save());
      return {game_id:gid, title:gameTitle(gid), session_ids, playthrough_ids};
    }));
  }, {query:FIX_Q, summary:'Add a game that is not in the library yet together with its first play, undone in one step. 409 game_exists (with matches: game ids) when it is already there',
    body:'{ title, sessions?: [manual sessions, without game_id], plays?: [playthroughs] } (1 to 40 combined)',
    returns:`{ game_id, title, session_ids, playthrough_ids }.${FIX_RET}`});

  r.post('/api/v1/games/:id/playthroughs', (c) => {
    const gid = routeId(c.params.id);
    checkSelectedGame(db, gid, c.body?.expected_game);
    if (!db.prepare('SELECT 1 FROM games WHERE id = ?').get(gid)) throw new HttpError(404, 'Game not found');
    const now = Date.now();
    const b = c.body || {};
    // several plays from one sentence ("every summer from 1998 to 2001"): one fix, one Undo
    if (b.plays != null) {
      if (!Array.isArray(b.plays) || !b.plays.length) throw new HttpError(400, 'plays must be a list of plays');
      if (b.plays.length > 40) throw new HttpError(400, 'At most 40 plays at a time');
      const ps = readPlays(gid, b, now);
      const mins = ps.reduce((a, p) => a + p.minutes, 0);
      const targets = [...new Set(ps.map(p => p.onGame ?? gid))];
      const what = targets.length > 1 ? `across ${targets.length} games` : `of ${gameTitle(targets[0])}`;
      const label = (ps.length === 1 ? `Added a playthrough ${what} on ${ps[0].label}` : `Added ${ps.length} plays ${what}`)
        + (mins ? ` (${fmtMins(mins)})` : '');
      return fix(c, { kind: 'playthrough', label, scope: { games: [...new Set([gid, ...ps.map((p) => p.onGame ?? gid)])] } }, () => tx(db, () => {
        const ids = ps.map((p, i) => insertPlaythrough(db, p.onGame ?? gid, p, { now: now + i, settings: settings.all(), statuses: STATUSES }));
        return { playthrough_id: ids[0], playthrough_ids: ids, game_id: gid, ...(ps.some((p) => p.onGame) ? { game_ids: [...new Set(ps.map((p) => p.onGame ?? gid))] } : {}) };
      }));
    }
    const p = readRelease(gid, b, now);
    const tg = p.onGame ?? gid;
    checkPlaythrough(db, tg, p);
    const label = `Added a playthrough of ${gameTitle(tg)} on ${p.label}${p.minutes ? ` (${fmtMins(p.minutes)})` : ''}`;
    return fix(c, { kind: 'playthrough', label, scope: { games: [...new Set([gid, tg])] } }, () => tx(db, () => ({ playthrough_id: insertPlaythrough(db, tg, p, { now, settings: settings.all(), statuses: STATUSES }), game_id: tg, ...(tg !== gid ? { added_to: { game_id: tg, title: gameTitle(tg) } } : {}) })));
  }, { query: FIX_Q, summary: 'Add a time you played a game: where, when, roughly how long. A copy of its own: its dates are yours, its hours count. 409 same_play_possible (with offer: the account copy whose hours from before tracking may be this play) unless separate: true; 400 when it falls after an account here began tracking',
    body: '{ platform ("PS2", "Nintendo 64", a key from /playthroughs/platforms), first_played_at?, last_played_at?, year?, at_release? (the first 3 months from the release date; with release: "original", the original’s year), release? ("original": a play of the original this remake, remaster or re-release is of, e.g. MGS4 on PS3 in 2008 on the Master Collection’s page; never counted as the same play as an account’s hours), coarse? (spread evenly), minutes? (total including any play after the ending), kept_playing? (boolean, with beaten or completed), status?, separate?, keep_assumed? (hours given replace the hours assumed from achievements unless true: both count), said? (the words you typed, kept with it) } or { plays: [the same, up to 40], said? }: several plays in one fix',
    returns: `{ playthrough_id, playthrough_ids? (plays), game_id }.${FIX_RET}` });
  // ---------- the original of a remake, remaster or re-release: the release a play can be of ----------
  r.get('/api/v1/games/:id/original', (c) => {
    const o = originalOf(db, routeId(c.params.id));
    return { original: o ? { title: o.title, year: o.year, game_id: o.game_id } : null };
  }, { summary: 'The original of a remake, remaster or re-release (null for any other game)', returns: '{ original: { title, year, game_id (yours, or null) } | null }' });
  r.post('/api/v1/playthroughs/bulk', (c) => {
    const rows = Array.isArray(c.body?.rows) ? c.body.rows : null;
    if (!rows || !rows.length) throw new HttpError(400, 'Send { rows: [{ title, platform, year | first_played_at/last_played_at, minutes?, status? }] }');
    if (rows.length > 2000) throw new HttpError(400, 'At most 2,000 rows at a time');
    const now = Date.now();
    const remember = c.body.remember === true;
    const issue = (i, field) => remember ? {pickIndex:i, field} : undefined;
    // every row is read first: one bad row refuses the batch, saying which
    const read = rows.map((row, i) => {
      const title = givenTitle(row?.title);
      if (!title) throw new HttpError(400, `Row ${i + 1}: a title is required`);
      tooLong(title);
      let field = 'hours';
      try {
        const b = { ...row, at_release:false };
        if (remember && b.year != null && (!Number.isInteger(b.year) || b.year < 1950 || b.year > new Date(now).getFullYear())) {
          field = 'year';
          throw new HttpError(400,'Choose a year you played or leave it unknown.');
        }
        const p = readPlaythrough(db, null, b, {now});
        // New clients distinguish the year played from the year of a
        // milestone. Omission preserves legacy dated playthroughs.
        if (b.status_year !== undefined) {
          field = 'finish';
          if (!p.year_only || !Object.hasOwn(STATUS_DATE,p.status) ||
              (b.status_year !== null && b.status_year !== 'end' && !(Number.isInteger(b.status_year) && b.status_year >= Number(b.year)))) {
            throw new HttpError(400,'Confirm the result for the selected year, or leave its date unknown.');
          }
          p.status_year = b.status_year;
        }
        // "played it until 2004": the last year of a remembered play that began in `year`
        if (b.until != null && (c.body.remember !== true || !p.year_only || !Number.isInteger(b.until) || b.until < Number(b.year) || b.until > new Date(now).getFullYear())) {
          field = 'until';
          throw new HttpError(400,'Choose a last year from the year you started, up to this year.');
        }
        if (b.gift_year!=null || b.part!=null) field = 'part';
        if (b.gift_year!=null && (c.body.remember!==true || !p.year_only || b.until!=null || b.status_year==='end'))
          throw new HttpError(400,'Choose the year you played after the gift.');
        if (b.part != null && (c.body.remember !== true || !knownPart(b.part) ||
            (!p.year_only && !(fixedPart(b.part) && b.year==null && !p.start && !p.end)) ||
            (fixedPart(b.part) && (b.until!=null || b.status_year==='end')) || (b.part==='gift' && b.status_year!=null))) {
          throw new HttpError(400,'Choose a part of the year, or the whole year.');
        }
        if (c.body.remember !== true) dateTypedPlay(p,title,b,now);
        // your own rating of the game, given with the play (0-10, as PATCH /games takes it)
        field = 'rating';
        const rating = b.rating == null || b.rating === '' ? null : Number(b.rating);
        if (rating !== null && !(typeof b.rating === 'number' && rating >= 0 && rating <= 10)) throw new HttpError(400,'rating must be a number from 0 to 10');
        return { title, p, rating };
      } catch (e) { throw new HttpError(e.status || 400, `Row ${i + 1} (${title}): ${e.message}`,issue(i,field)); }
    });
    // Remember old games adds games, not "playthroughs": say it the way the shelf does.
    const label = c.body?.remember === true ? (read.length === 1 ? `Remembered ${cleanTitle(read[0].title)}` : `Remembered ${read.length} old games`)
      : read.length === 1 ? `Added a playthrough of ${cleanTitle(read[0].title)}` : `Added ${read.length} playthroughs`;
    // (the pages remembered plays join are part of the fix, so that Undo puts them back. A row that
    // does not hold is answered inside the fix.)
    const joined=()=>{
      try { return checkMemories(db,rows,app.igdb,c.body.draft_revision!==undefined ? draftReleases(db) : {}).map(x=>x.join).filter(Boolean); }
      catch { return []; }
    };
    const touched=remember ? joined() : read.map(({title,p})=>manualDestination(db,title,p.label).target?.id).filter(Boolean);
    return fix(c, { kind: 'playthroughs', label, scope: {games:touched}, extraGames: (res) => res.game_ids }, () => tx(db, () => {
      const retained=remember && c.body.draft_revision!==undefined ? consumeDraft(db,app.igdb,c.body.draft_revision,rows) : {};
      const matches = remember ? checkMemories(db, rows, app.igdb, retained) : null;
      const out = [];
      for (const [i, { title, p, rating }] of read.entries()) {
        const joins = matches && (matches[i].join ?? (matches[i].with != null ? out[matches[i].with].game_id : null));
        const gid = joins || (matches ? findOrCreateGame(db,{title:matches[i].title},{autoMerge:false,now})
          : manualGame(db,manualDestination(db,title,p.label),null,now));
        if (matches) {
          // (a finish dated in a year holds the play there, unless it was played on after the ending)
          try { dateMemory(p, matches[i].game, {...rows[i],finish_by:Number.isInteger(p.status_year) && !p.kept_playing ? p.status_year : null}, now); }
          catch (err) { if (err instanceof HttpError) err.details = issue(i,err.details?.field || 'hours'); throw err; }
          // (a different game of that name, you said: kept apart for good)
          if (rows[i].same_game === false) p.memory.apart = true;
          if (!joins && matches[i].separate) db.prepare('UPDATE games SET merge_locked=1 WHERE id=?').run(gid);
        }
        // (a finish is dated inside the play: from the year it began to the year its hours end.
        // 'end': in the year the play ends, for a page that cannot know that year itself)
        if (p.status_year === 'end') p.status_year = new Date(p.end).getFullYear();
        if (p.status_year && p.end && p.status_year > new Date(p.end).getFullYear()) {
          throw Object.assign(new HttpError(400,`Row ${i + 1} (${title}): Confirm the result for the selected year, or leave its date unknown.`),{details:issue(i,'finish')});
        }
        if (matches?.[i].record && !(joins && db.prepare('SELECT 1 FROM game_meta WHERE game_id=? AND igdb_id IS NOT NULL').get(gid))) app.igdb.store(gid, matches[i].record, 'manual', { locked:true });
        try { checkPlaythrough(db, gid, { ...p, separate: p.separate || c.body.separate === true || !!joins }); }
        catch (e) { throw Object.assign(new HttpError(e.status || 400, `Row ${i + 1} (${title}): ${e.message}`),remember ? {details:issue(i,'year')} : {}); }
        if (joins) {
          openPage(db,gid);
          // hours on another make of console are other play than the hours assumed from achievements
          if (db.prepare(`SELECT platform FROM entries WHERE game_id = ? AND ${assumedSql('entries')}`).all(gid).some((e) => familyOf(e.platform) !== familyOf(p.platform))) p.keep_assumed = true;
          // a game waiting in the backlog that you say you played is not waiting any more
          if (p.status && p.status !== 'wishlist') db.prepare("UPDATE games SET status = 'unset' WHERE id = ? AND status = 'backlog'").run(gid);
        }
        out.push({ game_id: gid, playthrough_id: insertPlaythrough(db, gid, p, { now: now + i, settings: settings.all(), statuses: STATUSES }) });
        if (rating !== null) {
          db.prepare('UPDATE games SET rating = ?, updated_at = ? WHERE id = ?').run(rating, now, gid);
          db.prepare('INSERT INTO rating_dates(game_id, rated_at) VALUES (?, ?) ON CONFLICT(game_id) DO UPDATE SET rated_at = excluded.rated_at').run(gid, now);
        }
      }
      return { items: out, game_ids: [...new Set(out.map((x) => x.game_id))] };
    }));
  }, { query: FIX_Q, summary: 'Add many playthroughs at once (your history from the 80s on): one fix, one Undo. Games are found by title or added',
    body: '{ rows: [{ title, platform, year? (on a remembered play, with until?: the last year, and part?: calendar period, month, season, launch interval or gift, gift_year?: Christmas before a later play year) | first_played_at?, last_played_at?, minutes?, kept_playing?, status?, rating? (your rating of the game, 0-10), status_year? (the year of the result, from the first year of the play to its last; "end": its last year; null: no date), separate?, same_game? (with remember: the id of the page the play joins, or false: a different game of that name) }], separate?, remember?, draft_revision? }', returns: `{ items: [{ game_id, playthrough_id }], game_ids }.${FIX_RET}` });

  // ---------- "Still playing?": games marked Playing with no play in 90 days ----------
  r.get('/api/v1/still-playing', () => ({ items: stillPlaying(db), days: STILL_PLAYING_DAYS }),
    { summary: `Games marked Playing that have not been played in ${STILL_PLAYING_DAYS} days, oldest play first`, returns: '{ items: [{ game_id, title, cover_url, last_played_at, days_idle }], days }' });
  r.post('/api/v1/still-playing', (c) => {
    const ids = [...new Set((Array.isArray(c.body.game_ids) ? c.body.game_ids : [c.body.game_id]).map(recordId))];
    const answer = String(c.body.answer || '');
    if (!ids.length) throw new HttpError(400, 'Send game_id or game_ids');
    if (!Object.hasOwn(STILL_ANSWERS, answer)) throw new HttpError(400, `answer must be one of ${Object.keys(STILL_ANSWERS).join(', ')}`);
    const found = db.prepare(`SELECT id FROM games WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((r) => r.id);
    if (found.length !== ids.length) throw new HttpError(404, 'Game not found');
    const what = { playing: 'Still playing', paused: 'Paused', beaten: 'Beaten', completed: 'Completed', dropped: 'Dropped', unset: 'No status' }[answer];
    const label = ids.length === 1 ? `${what}: ${gameTitle(ids[0])}` : `${what}: ${ids.length} games`;
    return fix(c, { kind: 'still_playing', label, scope: { games: ids } }, () => answerStillPlaying(db, ids, answer));
  }, { query: FIX_Q, summary: 'Answer "Still playing?" for one game or many: playing (keep it, stop asking for 90 days), or the status it has now (paused, beaten, completed, dropped, unset)', body: '{ game_id | game_ids: [...], answer }', returns: `{ game_ids, answer }.${FIX_RET}` });

  // ---------- "Which days did you play?": minutes a platform reported for several days at once ----------
  const asHttp = (fn) => { try { return fn(); } catch (e) { if (e instanceof AnswerError) throw new HttpError(e.status, e.message); throw e; } };
  r.get('/api/v1/which-days', (c) => ({ items: whichDays(db, { gameId: toInt(c.query.game_id) || null, all: c.query.all === '1' || !!toInt(c.query.game_id) }) }),
    { summary: 'Playtime reported after several days without a sync (the app not opened, a server that was off), spread over those days as a guess until you say which days it was',
      query: { game_id: 'only this game' },
      returns: '{ items: [{ key, game_id, title, cover_url, platform, entry_id, minutes, from, to, last_played_at, days: [{ day: YYYY-MM-DD, minutes (the guess), max (what that day of the gap holds) }] }] }' });
  r.post('/api/v1/which-days', (c) => {
    const b = c.body || {};
    const { lump } = asHttp(() => lumpFor(db, b.key));
    if (b.answer != null && b.answer !== 'keep') throw new HttpError(400, 'answer must be "keep" (or send days)');
    const label = b.answer === 'keep' ? `Kept the days guessed for ${fmtMins(lump.minutes)} of ${lump.title}` : `Put ${fmtMins(lump.minutes)} of ${lump.title} on the days you played`;
    return fix(c, { kind: 'which_days', label, scope: { games: [lump.game_id] } }, () => asHttp(() => answerWhichDays(db, b.key, { days: b.days, answer: b.answer })));
  }, { query: FIX_Q, summary: 'Answer "Which days did you play?" for one lump: the minutes of each day (they must add up to the lump), or "keep" for the guess', body: '{ key, days: { "YYYY-MM-DD": whole minutes } } | { key, answer: "keep" }. Use the opaque key returned for this report. Reopen the review if it has changed.', returns: `{ key, days | answer }.${FIX_RET}` });

  r.patch('/api/v1/entries/:id/history', (c) => {
    const id = routeId(c.params.id);
    const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
    if (!e) throw new HttpError(404, 'Entry not found');
    const b = c.body || {};
    if (!('memory_year' in b)) checkSelectedGame(db, e.game_id, b.expected_game);
    checkSelectedCopy(e, b.expected_copy);
    const minutes = 'minutes' in b ? wholeMinutes(b.minutes) : null;
    const of = `the ${fmtMins(e.baseline_min)} from before tracking of ${gameTitle(e.game_id)}`;
    const label = 'memory_year' in b ? (b.memory_year===null ? 'Removed the play year for ' : 'Updated the play year for ')+gameTitle(e.game_id) : b.confirm ? `Kept the dates of ${of}` : b.acknowledge ? `Kept your dates of ${of}` : b.reset ? `Let ${BRAND.name} date ${of} again`
      : b.mode === 'undated' ? `Took ${of} out of charts` : b.mode === 'auto' ? `Put ${of} back in charts`
        : Array.isArray(b.stretches) ? `Split ${of} into ${b.stretches.length} stretches`
        : 'minutes' in b ? `Set the hours played before adding ${gameTitle(e.game_id)} to ${fmtMins(minutes)}` : `Set the dates of ${of}`;
    return fix(c, { kind: 'history', label, scope: { games: [e.game_id] } }, () => historyPatch(c, minutes));
  }, HISTORY_DOC);
  function historyPatch(c, minutes) {
    const id = routeId(c.params.id);
    const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
    if (!e) throw new HttpError(404, 'Entry not found');
    const b = c.body;
    // a game you added by hand: the hours you played before adding it are its history (set, or
    // changed, here); platforms report theirs
    const byHand = e.account_id == null && (e.platform === 'manual' || isPlaythrough(e));
    if (minutes != null) {
      if (!byHand) throw new HttpError(400, 'Only a game added by hand takes hours played before it was added: platforms report their own');
      if (minutes > 10_000_000) throw new HttpError(400, 'minutes must be a whole number of minutes, 0 or more');
    }
    if (!e.baseline_min && !(minutes > 0) && !('memory_year' in b)) throw new HttpError(400, 'This entry has no pre-tracking history');
    const h = JSON.parse(e.hist || '{}');
    // (a finish already dated holds the play: its hours do not run on past that year)
    const finishBy = () => {
      const d = db.prepare('SELECT beaten_on, completed_on, dropped_on FROM games WHERE id = ?').get(e.game_id) || {};
      const years = [d.beaten_on,d.completed_on,d.dropped_on].filter(Boolean).map(x => Number(String(x).slice(0,4))).filter(Boolean);
      return years.length && !JSON.parse(e.meta || '{}').kept_playing ? Math.max(...years) : null;
    };
    const editedYear = 'memory_year' in b ? setMemoryYear(e,h,b,finishBy()) : null;
    const floor = byHand && knownLaunch(e);
    const checkStart = t => {
      if (floor && t && compareDates(dayOf(t),floor)<0) {
        throw new HttpError(400,e.title+' came out '+floor+'. Choose a date on or after release, or check the system.');
      }
    };
    const saveHistory = () => {
      if (editedYear) db.prepare('UPDATE entries SET meta=? WHERE id=?').run(JSON.stringify(editedYear),id);
      else if (isPlaythrough(e) && ('first_played_at' in b || 'last_played_at' in b || 'stretches' in b || b.reset)) {
        // A later exact date supersedes a remembered year, including a year
        // whose release day was unavailable when the play was first saved.
        const meta=JSON.parse(e.meta || '{}');
        if (meta.memory && (meta.memory.year || meta.memory.part || meta.memory.until)) {
          meta.memory.year=null;
          delete meta.memory.part;
          delete meta.memory.until;
          db.prepare('UPDATE entries SET meta=? WHERE id=?').run(JSON.stringify(meta),id);
        }
      }
      // Only a typed playthrough takes its dates from this window. A
      // platform's own first and last played timestamps must stay intact.
      if (isPlaythrough(e) && h.manual !== undefined) {
        const start = h.manual?.start ?? null;
        db.prepare('UPDATE entries SET hist = ?, first_played_at = ?, last_played_at = ? WHERE id = ?')
          .run(JSON.stringify(h), start, h.manual?.end ?? start, id);
      } else db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify(h), id);
    };
    if ('mode' in b) { if (!['auto', 'undated'].includes(b.mode)) throw new HttpError(400, 'mode must be auto or undated'); h.mode = b.mode; }
    if ('first_played_at' in b || 'last_played_at' in b) {
      // empty / null clears the window; text that is not a date is refused (and changes nothing)
      const start = timeField(b, 'first_played_at');
      const end = timeField(b, 'last_played_at');
      if (start && end && end < start) throw new HttpError(400, 'last_played_at must be after first_played_at');
      // coarse: answered as a period ("mostly 2018"), spread evenly over it - from the release
      // on, when the period began before the game came out
      const from = b.coarse === true ? periodStart(db, e, h, start, end, floor) : start;
      checkStart(from);
      checkStart(end);
      h.manual = from || end ? { start: from || undefined, end: end || undefined, ...(b.coarse === true ? { coarse: true } : {}) } : null;
    }
    if ('stretches' in b) {
      // played in stretches: [{ first_played_at, last_played_at, minutes? }], oldest first; a
      // stretch without minutes takes the hours the others leave (one may, at most)
      const list = Array.isArray(b.stretches) ? b.stretches : null;
      if (!list || list.length < 2 || list.length > 12) throw new HttpError(400, 'stretches must be a list of 2 to 12 { first_played_at, last_played_at, minutes? }');
      const total = minutes ?? e.baseline_min;
      const ts = h.tracking_start || e.first_seen_at;
      const rows = list.map((x, i) => {
        const s0 = timeField(x || {}, 'first_played_at'); const e0 = timeField(x || {}, 'last_played_at');
        if (!s0 || !e0) throw new HttpError(400, `Stretch ${i + 1} needs a start and an end (first_played_at and last_played_at)`);
        if (e0 < s0) throw new HttpError(400, `Stretch ${i + 1} ends before it starts`);
        checkStart(s0);
        if (ts && s0 >= ts) throw new HttpError(400, `Stretch ${i + 1} starts after tracking began. Play from then on is already counted`);
        const m = x.minutes == null || x.minutes === '' ? null : wholeMinutes(x.minutes, `Stretch ${i + 1} minutes`);
        return [s0, ts ? Math.min(e0, ts - 1) : e0, m];
      }).sort((x, y) => x[0] - y[0]);
      for (let i = 1; i < rows.length; i++) if (rows[i][0] <= rows[i - 1][1]) throw new HttpError(400, 'Two stretches overlap. Each has to start after the one before it ends');
      const open = rows.filter((r) => r[2] == null);
      if (open.length > 1) throw new HttpError(400, 'Only one stretch can leave its hours empty: it takes the rest');
      const given = rows.reduce((a, r) => a + (r[2] ?? 0), 0);
      if (open.length) open[0][2] = total - given;
      if (open.length ? given > total : given !== total) throw new HttpError(400, `The stretches add up to ${fmtMins(given)}, but this history is ${fmtMins(total)}. Change the hours, or leave one empty to take the rest`);
      h.manual = { start: rows[0][0], end: rows.at(-1)[1], stretches: rows };
      h.mode = 'auto';
    }
    if (b.reset) { if (isPlaythrough(e)) h.manual=null; else delete h.manual; h.mode = 'auto'; }
    // new dates for all of it: what was taken out of the charts on the old ones is no longer, nor the
    // times one row was given (its note stays with the days it is on)
    if ('mode' in b || 'first_played_at' in b || 'last_played_at' in b || 'stretches' in b || b.reset) {
      delete h.left_out;
      delete h.removed_rows;
      const notes = (h.row_edits || []).filter((x) => x[2].note != null).map(([from, to, x]) => [from, to, { note: x.note }]);
      if (notes.length) h.row_edits = notes; else delete h.row_edits;
    }
    if (b.acknowledge) {
      // "keep my dates": the evidence that disagrees with them is no longer pointed out
      if (!h.manual) throw new HttpError(400, 'There are no dates of yours to keep');
      h.manual.ack = true;
      saveHistory();
      return getGame(e.game_id);
    }
    // history ends where tracking of the game began: when it was added
    if (minutes != null && !h.tracking_start) h.tracking_start = e.first_seen_at;
    if (b.confirm) {
      // "looks right": keep the current estimate exactly as it is, and pin its window so
      // later re-dating (new evidence, algorithm updates) never moves it
      const w = h.inference?.window;
      if (!w) throw new HttpError(400, 'There is no estimate to confirm');
      h.manual = { start: w[0], end: w[1], confirmed: true };
      h.mode = 'auto';
      h.inference = { ...h.inference, confidence: 'high', reasons: ['You confirmed this estimate', ...(h.inference.reasons || []).filter((r) => r !== 'You confirmed this estimate')] };
      tx(db, () => {
        saveHistory();
        db.prepare("UPDATE sessions SET confidence = 'high', basis = CASE WHEN basis = 'assumed' THEN 'assumed' ELSE 'confirmed' END WHERE entry_id = ? AND source = 'inferred' AND kind = 'estimate'").run(id);
        db.prepare("INSERT OR IGNORE INTO rollup_queue(session_id) SELECT id FROM sessions WHERE entry_id = ? AND source = 'inferred' AND kind = 'estimate'").run(id);
        flushRollups(db);
      });
      return getGame(e.game_id);
    }
    tx(db, () => {
      saveHistory();
      if (minutes != null) db.prepare('UPDATE entries SET baseline_min = ?, playtime_min = MAX(0, playtime_min + ?) WHERE id = ?').run(minutes, minutes - e.baseline_min, id);
      flushRollups(db);
      reinferMany(db, [id], { settings: settings.all() });
      flushRollups(db);
    });
    return getGame(e.game_id);
  }

  r.get('/api/v1/entries/:id/history/context', (c) => {
    const id = routeId(c.params.id);
    if (!db.prepare('SELECT 1 FROM entries WHERE id = ?').get(id)) throw new HttpError(404, 'Entry not found');
    const q = c.query;
    const start = timeField(q, 'start');
    const end = timeField(q, 'end');
    if (start && end && end < start) throw new HttpError(400, 'end must be after start');
    const ctx = historyContext(db, id, { window: start || end ? [start, end] : null });
    if (!ctx) throw new HttpError(400, 'This entry has no pre-tracking history');
    return ctx;
  }, {
    summary: 'What is known about when an entry\'s pre-tracking history was played, and where a window disagrees with it',
    query: { start: 'a window to check (time)', end: '' },
    returns: '{ entry_id, game_id, platform, account_name, minutes, tracking_start, mode, confidence, window, reasons, manual: { start, end, confirmed, coarse, acknowledged } | null, enrich_pending, '
      + 'marks: [{ key: release|release_igdb|account|added|first_played|first_unlock|last_unlock|last_played|first_tracked|tracking, label, at, source?, detail? (achievement name), use: start|end }] (oldest first), '
      + 'unlocks: { total, unlocked, before_tracking, times (unlocks before tracking, max 500), by_month: [{ key: YYYY-MM, n }] }, tracked_sessions, others: [{ entry_id, platform, account_name, minutes, window, manual }] (the game\'s other history), '
      + 'conflicts: [{ kind: unlocks_before|unlocks_after|first_played_before|last_played_after|before_release, at, n?, text }] (of the window given, else of your dates) }',
  });

  // (a slice at a time: the server keeps answering while a big library is re-dated; a second press while
  // one runs waits for it)
  let reinferring = null;
  r.post('/api/v1/history/reinfer', async () => {
    if (!reinferring) {
      reinferring = (async () => {
        db.prepare('UPDATE entries SET inferred_v = 0 WHERE baseline_min > 0').run();
        flushRollups(db);
        const n = await reinferPendingAsync(db, { log: app.log?.scoped?.('inference'), settings: settings.all() });
        flushRollups(db);
        return n;
      })().finally(() => { reinferring = null; });
    }
    return { ok: true, entries: await reinferring };
  }, { summary: 'Re-date all pre-tracking history with the current algorithm' });

  // Games whose pre-tracking history is least certain first (low-confidence + undated minutes),
  // for the "Improve history" page: one quick answer per game re-dates it.
  r.get('/api/v1/history/review', (c) => {
    const limit = clamp(c.query.limit, 30, 1, 200);
    const offset = clamp(c.query.offset, 0, 0, 1e9);
    const platform = platformParam(c.query);
    return memo(db, `hist-review:${limit}:${offset}:${platform}`, () => {
      const where = `e.baseline_min > 0 AND e.excluded = 0 AND json_extract(e.hist, '$.manual') IS NULL
        AND COALESCE(json_extract(e.hist, '$.mode'), 'auto') = 'auto' ${platform ? 'AND e.platform = ?' : ''}`;
      const args = platform ? [platform] : [];
      // (how uncertain each copy is, summed once: for the count, the total and which ones this page shows)
      const doubt = sessionMemo(db, 'hist-doubt', () => new Map(db.prepare(`SELECT s.entry_id id, SUM(CASE WHEN s.kind = 'baseline' OR s.confidence = 'low' THEN s.minutes WHEN s.confidence = 'medium' THEN s.minutes * 0.5 ELSE 0 END) unc
          FROM sessions s WHERE s.source = 'inferred' GROUP BY s.entry_id HAVING unc > 0`).all().map((x) => [x.id, x.unc])));
      const unsure = db.prepare(`SELECT e.id FROM entries e WHERE ${where}`).all(...args).filter((x) => doubt.has(x.id))
        .map((x) => ({ id: x.id, unc: doubt.get(x.id) })).sort((a, b) => b.unc - a.unc || a.id - b.id);
      const total = { n: unsure.length, m: unsure.reduce((t, x) => t + x.unc, 0) };
      const copy = db.prepare(`SELECT e.id, e.platform, e.baseline_min, e.hist, e.game_id, g.title, g.cover_url, a.name account_name
        FROM entries e JOIN games g ON g.id = e.game_id LEFT JOIN accounts a ON a.id = e.account_id WHERE e.id = ?`);
      const rows = unsure.slice(offset, offset + limit).map((x) => ({ ...copy.get(x.id), unc: x.unc }));
      const meter = Object.fromEntries(['high', 'medium', 'low', 'undated', 'manual'].map((k) => [k, 0]));
      for (const r of db.prepare(`SELECT CASE WHEN json_extract(e.hist, '$.manual') IS NOT NULL THEN 'manual' WHEN s.kind = 'baseline' THEN 'undated' ELSE s.confidence END k, SUM(s.minutes) m
          FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.source = 'inferred' AND e.excluded = 0 GROUP BY k`).all()) meter[r.k || 'low'] = (meter[r.k || 'low'] || 0) + r.m;
      const style = styleOf(db);
      const shared = {};
      // dates of yours (or estimates you confirmed) that the evidence disagrees with, and you have
      // not said to keep: worth a second look (on the first page only)
      const check = offset ? [] : db.prepare(`SELECT e.id, e.game_id, e.platform, g.title, g.cover_url FROM entries e JOIN games g ON g.id = e.game_id
          WHERE e.baseline_min > 0 AND e.excluded = 0 AND json_extract(e.hist, '$.manual') IS NOT NULL AND json_extract(e.hist, '$.manual.ack') IS NOT 1
            AND COALESCE(json_extract(e.hist, '$.mode'), 'auto') = 'auto' ${platform ? 'AND e.platform = ?' : ''} ORDER BY e.baseline_min DESC`).all(...args)
        .map((r) => ({ r, ctx: historyContext(db, r.id, { shared }) })).filter((x) => x.ctx?.conflicts.length)
        .map(({ r, ctx }) => ({
          entry_id: r.id, copy_version: ctx.copy_version, game_id: r.game_id, title: r.title, cover_url: r.cover_url, platform: r.platform, account_name: ctx.account_name, minutes: ctx.minutes,
          manual: ctx.manual, window: ctx.window, conflicts: ctx.conflicts, marks: ctx.marks, unlocks: { before_tracking: ctx.unlocks.before_tracking, by_month: ctx.unlocks.by_month },
        }));
      return {
        total: total.n, uncertain_minutes: Math.round(total.m), meter,
        style: style ? { games: style.games, learned_at: style.learned_at } : null,
        check,
        items: rows.map((r) => {
          const h = JSON.parse(r.hist || '{}');
          const ctx = historyContext(db, r.id, { shared });
          return {
            entry_id: r.id, copy_version: ctx.copy_version, game_id: r.game_id, title: r.title, cover_url: r.cover_url, platform: r.platform, account_name: r.account_name,
            minutes: r.baseline_min, uncertain_minutes: Math.round(r.unc), confidence: h.inference?.confidence || null, window: h.inference?.window || null,
            undated: h.inference?.undated || 0, reasons: h.inference?.reasons || [],
            evidence: { first_played_at: h.first_played_at || null, last_played_at: h.last_played_at || null, date_added: h.date_added || null, release_at: h.release_at || null, tracking_start: ctx.history_until, copy_launch: ctx.copy_launch },
            // every date it can be told from, oldest first, and the unlocks by month
            marks: ctx.marks, unlocks: { before_tracking: ctx.unlocks.before_tracking, by_month: ctx.unlocks.by_month }, enrich_pending: ctx.enrich_pending,
          };
        }),
      };
    });
  }, {
    summary: 'Games whose pre-tracking history dating is least certain (for quick manual answers), and dates of yours the evidence disagrees with',
    query: { limit: 'max 200', offset: '', platform: '' },
    returns: '{ total, uncertain_minutes, meter, style, check: [{ entry_id, game_id, title, cover_url, platform, account_name, minutes, manual, window, conflicts, marks, unlocks }] (first page only: your dates that evidence disagrees with, '
      + 'not yet kept with acknowledge), items: [{ entry_id, game_id, title, …, window, confidence, reasons, evidence, marks, unlocks: { before_tracking, by_month }, enrich_pending }] (see GET /entries/{id}/history/context) }',
  });

  r.get('/api/v1/history/summary', () => memo(db, 'hist-summary', () => {
    const rows = countedSessionMemo(db, 'hist-kinds', () => db.prepare(`SELECT s.kind, s.confidence, COUNT(DISTINCT s.entry_id) entries, SUM(s.minutes) minutes FROM sessions s JOIN entries e ON e.id = s.entry_id
      WHERE s.source = 'inferred' AND e.excluded = 0 GROUP BY s.kind, s.confidence`).all());
    const style = styleOf(db);
    // only titles that can still be enriched (as on /system): custom accounts never are
    const enrichable = db.prepare('SELECT id, platform FROM accounts').all().filter((a) => providers[a.platform]?.enrich).map((a) => a.id);
    const pending = enrichable.length ? db.prepare(`SELECT COUNT(*) n FROM entries WHERE baseline_min > 0 AND enriched_at IS NULL AND account_id IN (${enrichable.map(() => '?').join(',')})`).get(...enrichable).n : 0;
    return { rows, pending_enrichment: pending, version: INFER_VERSION,
      style: style ? { games: style.games, learned_at: style.learned_at } : null };
  }), { summary: 'How much pre-tracking history is dated, by confidence' });
}
