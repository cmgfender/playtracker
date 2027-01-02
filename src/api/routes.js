import { copyVersion } from '../services/copy-review.js';
// Every API route. registerRoutes builds what the route files share (the context below), then has each
// file in ./routes register its routes, in the order they have always been registered (the first match wins).
import { tx } from '../db.js';
import { earliestLaunch } from '../services/release-evidence.js';
import { samePlayReview } from '../services/platforms.js';
import { historyContext } from '../services/histcontext.js';
import { entrySummaries, combineSummaries } from '../services/achievements.js';
import { gameMeta, matchVersion } from '../services/igdb.js';
import { reviewsFor } from '../services/steamreviews.js';
import { correction, CHANGE_DOC } from '../services/changes.js';
import { reconcileAssumed } from '../services/assumed.js';
import { stillPlaying } from '../services/status.js';
import { gameDates } from '../services/statusdates.js';
import { whichDays } from '../services/gaps.js';
import { timerPlaying } from '../services/timer.js';
import { memoryYearOptions } from '../services/classics.js';
import { isPlaythrough, PLAYED_ON, playthroughQuestions } from '../services/playthroughs.js';
import { gameStory } from '../services/gamestory.js';
import { gameFranchise } from '../services/franchises.js';
import { HttpError, toInt } from '../util.js';
import { GAME_PLAYED, gameMemo } from '../services/stats.js';
import { COPIES, signInStore, gameRow, recentFromDay, platformParam, editionInfo } from './routes/common.js';
import { register as checkupRoutes } from './routes/checkup.js';
import { register as metaRoutes } from './routes/meta.js';
import { register as gamesRoutes } from './routes/games.js';
import { register as sessionsRoutes } from './routes/sessions.js';
import { register as timerRoutes } from './routes/timer.js';
import { register as statsRoutes } from './routes/stats.js';
import { register as discoverRoutes } from './routes/discover.js';
import { register as accountsRoutes } from './routes/accounts.js';
import { register as settingsRoutes } from './routes/settings.js';
import { register as reportingRoutes } from './routes/reporting.js';
import { register as homeAssistantRoutes } from './routes/homeassistant.js';
import { register as galaxyRoutes } from './routes/galaxy.js';
import { register as transferRoutes } from './routes/transfer.js';
import { register as historyRoutes } from './routes/history.js';
import { register as systemRoutes } from './routes/system.js';
import { register as librarianRoutes } from './routes/librarian.js';

export { signInStore };

/** What more than one route file uses. */
function context(app) {
  // query numbers within sane bounds (SQLite treats LIMIT -1 as "no limit")
  const clamp = (v, def, min, max) => Math.min(max, Math.max(min, toInt(v, def)));
  // ?dry_run=true: run an import for real inside a transaction, report, then roll it all back
  const preview = (c, fn) => {
    if (c.query.dry_run !== 'true' && c.query.dry_run !== '1') return fn();
    return { ...tx(db, fn, { preview:true }), dry_run:true };
  };
  // an import that is not a preview saves a copy of the library first: the way back. If that fails,
  // nothing is imported (a full disk is better found now than after the import).
  const copyBeforeImport = async (c) => {
    if (c.query.dry_run === 'true' || c.query.dry_run === '1' || !app.backups) return null;
    try {
      return await app.backups.beforeImport();
    } catch {
      const next = app.backups.running ? 'Wait for the current backup to finish and try again.' :
        'Check free space and write access in the backup folder, then try again.';
      throw new HttpError(409, 'Could not save a safety copy. Your library is unchanged. ' + next);
    }
  };
  const arr = (v, name) => {
    if (v == null) return [];
    if (!Array.isArray(v)) throw new HttpError(400, `${name} must be an array`);
    return v;
  };
  const { db, settings, sync, auth, version, revision = null, runtime = 'server', platforms: offered = null } = app;
  // sign-in links handed out and not used yet (Nintendo's PKCE verifier), kept past a restart
  const signIns = signInStore(settings);
  const isLoopback = (a) => a == null || a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
  // a database copy is the whole library, the platform keys in it too: with no password, anyone on
  // the network could take them. Then a copy leaves the server only for a request from this machine.
  // (a reverse proxy on this machine connects from here too: what it passes on came from somewhere else)
  const passedOn = (req) => ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'via'].some((h) => req.headers[h] != null);
  const canDownload = (c) => runtime !== 'server' || auth.enabled() || (isLoopback(c.req.socket?.remoteAddress) && !passedOn(c.req));
  const NEEDS_PASSWORD = 'Set a password to download backups: a backup holds your account keys, and without a password anyone on your network could take them. The backups themselves are still made and kept.';
  const dry = (c) => c.query.dry_run === 'true' || c.query.dry_run === '1';
  const gameTitle = (id) => db.prepare('SELECT title FROM games WHERE id = ?').get(id)?.title || 'a game';
  const entryLabel = (e) => {
    const acct = e.account_id ? db.prepare('SELECT name FROM accounts WHERE id = ?').get(e.account_id)?.name : null;
    return acct || (e.platform === 'manual' ? 'the copy added by hand' : `the ${e.platform} copy`);
  };
  // Hours assumed for copies their platform reports no time for (services/assumed.js) are kept in
  // step as part of the fix itself: a copy left out, moved, split off or merged takes its estimate
  // along at once, the preview counts it, and Undo puts it back. (Left to the next sync, a copy you
  // had stopped counting kept its assumed hours in every total until then.) True when it changed any.
  // `game`: only one game's, when just its status or dates changed.
  const assumeInStep = (game = null) => {
    try { const n = reconcileAssumed(db, settings, { log: app.log, game }); return !!(n.created || n.updated || n.removed); } catch (e) { app.log?.error?.('Assuming hours failed', e); return false; }
  };
  /** Run a fix: a preview with dry_run, else made and kept. shape(result, change) is the answer. */
  const fix = (c, spec, fn, shape = (res, change) => (res && typeof res === 'object' && !Array.isArray(res) ? { ...res, change } : { ok: true, result: res, change })) => {
    const out = correction(db, { ...spec, dryRun: dry(c) }, () => {
      const res = fn();
      // the answer is the game as it is once its estimates followed
      return assumeInStep() && res && typeof res === 'object' && Array.isArray(res.entries) && Number.isInteger(res.id) && db.prepare('SELECT 1 FROM games WHERE id = ?').get(res.id) ? getGame(res.id) : res;
    });
    return out.dry_run ? out : shape(out.result, out.change);
  };
  const FIX_Q = { dry_run: 'true = change nothing: answer what it would do ({ dry_run, kind, label, effect })' };
  const FIX_RET = ` The answer carries change: ${CHANGE_DOC} (POST /changes/{id}/undo takes it back).`;
  const steamSays = (id) => (settings.get('steam_reviews') !== false ? reviewsFor(db, [id]).get(id) ?? null : null);
  function getGame(id, { withStory = false } = {}) {
    const base = db.prepare(`SELECT g.*, ${GAME_PLAYED} AS is_played FROM games g WHERE g.id = ?`).get(id);
    const ea = db.prepare(`SELECT COALESCE(SUM(CASE WHEN excluded = 0 THEN playtime_min END), 0) minutes, GROUP_CONCAT(DISTINCT platform) platforms, MAX(CASE WHEN platform = 'manual' THEN CASE WHEN json_valid(meta) THEN json_extract(meta, '$.played_on') END END) manual_system, ${COPIES} entry_count,
      MAX(CASE WHEN excluded = 0 THEN COALESCE(last_played_at, 0) ELSE 0 END) last_played_entry, MAX(CASE WHEN excluded = 0 THEN COALESCE(last_session_at, 0) ELSE 0 END) last_session FROM entries e WHERE game_id = ? HAVING COUNT(*) > 0`).get(id);
    const rec = db.prepare('SELECT COALESCE(SUM(minutes), 0) m FROM play_days WHERE game_id = ? AND excluded = 0 AND estimated IN (0, 1) AND day >= ?').get(id, recentFromDay()).m;
    const g = base && ea ? { ...base, ...ea, recent_minutes: rec } : null;
    if (!g) {
      const bare = db.prepare('SELECT * FROM games WHERE id = ?').get(id);
      if (!bare) throw new HttpError(404, 'Game not found');
      return { ...gameRow(bare), entries: [], achievements: null, meta: gameMeta(db, id), meta_version: matchVersion(db, id), steam_reviews: steamSays(id), dates: gameDates(db, id, { summary: null }) };
    }
    const rows = db.prepare(`SELECT e.*, a.name account_name FROM entries e LEFT JOIN accounts a ON a.id = e.account_id WHERE e.game_id = ? ORDER BY e.playtime_min DESC`).all(id);
    const ach = entrySummaries(db, rows);
    const shared = {};
    const entries = rows
      .map((e) => {
        const h = JSON.parse(e.hist || '{}');
        // the dates it can be told from, and where your dates disagree with them
        const ctx = e.baseline_min > 0 ? historyContext(db, e.id, { shared }) : null;
        const review = !e.excluded && h.same_play && !h.same_play.answered ? samePlayReview(db, e, h) : null;
        return {
          id: e.id, copy_version: copyVersion(e), account_id: e.account_id, account_name: e.account_name, platform: e.platform, ext_id: e.ext_id, title: e.title, icon_url: e.icon_url, cover_url: e.cover_url,
          adjustment_min: h.library_adjustment || 0, baseline_min: e.baseline_min, playtime_min: e.playtime_min, last_played_at: e.last_played_at, first_played_at: e.first_played_at, play_count: e.play_count,
          first_seen_at: e.first_seen_at, last_synced_at: e.last_synced_at, excluded: !!e.excluded, meta: JSON.parse(e.meta || '{}'),
          missing_since: e.missing_since || null, group_key: e.group_key || null,
          // where the copy comes from: an account, a file, a playthrough you typed, sessions you logged, a guess
          kind: e.account_id != null ? 'synced' : isPlaythrough(e) ? 'playthrough' : e.platform === 'manual' ? 'by_hand' : String(e.ext_id).startsWith('assumed:') ? 'assumed' : 'imported',
          ...(isPlaythrough(e) ? {year_options:memoryYearOptions(e,h)} : {}),
          platform_label: isPlaythrough(e) ? (JSON.parse(e.meta || '{}').played_on || PLAYED_ON[e.platform] || e.platform) : null,
          played_on: JSON.parse(e.meta || '{}').played_on || null,
          // a file and the account gave different hours: the most counts until you answer
          same_play: review ? { imported_min: h.same_play.imported_min, platform_min: review.platform_min, from: h.same_play.from ?? null } : null,
          ...(review ? { same_play_review: review } : {}),
          history: e.baseline_min > 0 ? {
            minutes: e.baseline_min,
            tracking_start: h.tracking_start || e.first_seen_at,
            evidence: { first_played_at: h.first_played_at || null, last_played_at: h.last_played_at || null, play_count: h.play_count || null, recent_min: h.recent_min || null, date_added: h.date_added || null, release_at: h.release_at || null, anchors: (h.anchors || []).length },
            manual: h.manual || null, mode: h.mode || 'auto', enriched: !!e.enriched_at,
            ...(h.inference || {}),
            marks: ctx.marks, unlocks_before: ctx.unlocks.before_tracking, conflicts: ctx.conflicts, acknowledged: !!ctx.manual?.acknowledged,
            coarse: !!ctx.manual?.coarse, enrich_pending: ctx.enrich_pending,
          } : null,
          achievements: ach.get(e.id) ?? null,
        };
      });
    const agg = gameMemo(db, `game-kinds:${id}`, () => db.prepare(`SELECT s.kind, COUNT(*) n, COALESCE(SUM(s.minutes),0) m, MIN(COALESCE(s.started_at, s.window_start, s.window_end)) first, MAX(s.minutes) longest
      FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.game_id = ? AND e.excluded = 0 GROUP BY s.kind`).all(id));
    const k = Object.fromEntries(agg.map((x) => [x.kind, x]));
    const gameAch = combineSummaries(entries.filter((e) => !e.excluded).map((e) => e.achievements));
    const firstSeen = Math.min(...entries.map((e) => e.first_seen_at));
    const meta = gameMeta(db, id);
    // On a full game page the story also builds the franchise index. Let it share the
    // yearly history with that index. Edit and preview responses need no story.
    const story = withStory ? gameStory(db, id) : null;
    return {
      ...(withStory ? { story } : {}),
      ...gameRow(g),
      entries,
      earliest_release: earliestLaunch(rows),
      edition: editionInfo(rows,meta),
      meta, meta_version: matchVersion(db, id),
      steam_reviews: steamSays(id),
      // marked Playing, not played in 90 days: "Still playing?"
      still_playing: base.status === 'playing' ? stillPlaying(db, { gameId: id })[0] ?? null : null,
      which_days: whichDays(db, { gameId: id }),
      // a playthrough you typed that an account here may count too: both count until you answer
      same_play_questions: playthroughQuestions(db, { gameId: id }),
      // its franchise, its place in it (release order) and the entries either side
      franchise: gameFranchise(db, id),
      // the game's achievements: its counted entries together (completed when any of them is)
      achievements: gameAch,
      // when you started, beat, completed and dropped it, each with a clue when it has no date
      dates: gameDates(db, id, { summary: gameAch }),
      summary: {
        total_minutes: g.minutes,
        tracked_minutes: k.play?.m || 0,
        estimated_minutes: k.estimate?.m || 0,
        baseline_minutes: k.baseline?.m || 0,
        sessions: k.play?.n || 0,
        avg_session_minutes: k.play?.n ? Math.round(k.play.m / k.play.n) : 0,
        longest_session_minutes: k.play?.longest || 0,
        first_tracked_at: k.play?.first || null,
        tracking_since: Number.isFinite(firstSeen) ? firstSeen : null,
      },
    };
  }
  // Tracked play and estimated history are always reported apart; views that need a real time
  // of day (punchcard, session lengths, day / week / streak records) are tracked play only.
  const RANGE_Q = '7d|30d|90d|365d|week|month|year|all|year:2026|month:2026-05';
  const EST_Q = 'include|exclude|only (default: the stats_estimates setting)';
  const groupParam = (g, allowed = ['day', 'week', 'month', 'year']) => {
    if (g != null && g !== '' && !allowed.includes(g)) throw new HttpError(400, `group must be ${allowed.join(', ')}`);
    return g || undefined;
  };
  const insightOpts = (c) => ({ gameId: toInt(c.query.game_id), platform: platformParam(c.query), weekStartsOn: settings.get('week_starts_on') });
  const SESSION_REF_DOC = '{ session_id, minutes, game_id, title, cover_url, platform, started_at (null unless exact), ended_at, day (local, of the end), precise }';

  // what is being played now: seen by a platform, or timed with the play timer
  const nowPlaying = () => {
    const live = sync.nowPlaying();
    const timed = timerPlaying(db, live);
    return timed ? [...live, timed] : live;
  };

  return { nowPlaying, clamp, preview, copyBeforeImport, arr, assumeInStep, db, settings, sync, auth, version, revision, runtime, offered, signIns, isLoopback, canDownload, NEEDS_PASSWORD, dry, gameTitle, entryLabel, fix, FIX_Q, FIX_RET, getGame, RANGE_Q, EST_Q, groupParam, insightOpts, SESSION_REF_DOC };
}

export function registerRoutes(r, app) {
  const ctx = context(app);
  checkupRoutes(r, app, ctx);
  metaRoutes(r, app, ctx);
  gamesRoutes(r, app, ctx);
  sessionsRoutes(r, app, ctx);
  timerRoutes(r, app, ctx);
  statsRoutes(r, app, ctx);
  discoverRoutes(r, app, ctx);
  accountsRoutes(r, app, ctx);
  settingsRoutes(r, app, ctx);
  transferRoutes(r, app, ctx);
  reportingRoutes(r, app);
  homeAssistantRoutes(r, app, ctx);
  galaxyRoutes(r, app, ctx);
  historyRoutes(r, app, ctx);
  librarianRoutes(r, app, ctx);
  systemRoutes(r, app, ctx);
}
