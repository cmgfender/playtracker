// Logs, system details, the TV showcase and the widget numbers.
import { providers } from '../../providers/index.js';
import { INTERRUPTED, parseAccount } from '../../services/sync.js';
import { SMALL, computeStats, hiddenGames, dayKey, heatmap, letGo, lifetime } from '../../services/stats.js';
import { achievementStats, achievementProgress } from '../../services/achievements.js';
import { facts, playedOnThisDay } from '../../services/facts.js';
import { destination } from '../../services/webhook.js';
import { milestones, milestonesKept } from '../../services/milestones.js';
import { trophyCase } from '../../services/trophies.js';
import { franchiseIndex } from '../../services/franchises.js';
import { legends, legendsKept, topSeries } from '../../services/legends.js';
import { careerGames, membership } from '../../services/legends/members.js';
import { inTurns } from '../../services/turns.js';
import { glance } from '../../services/glance.js';
import { caseShowcase } from '../../services/case-showcase.js';
import { secretShowcase } from '../../services/secret-showcase.js';
import { showcaseExtras, extrasKept, gameArt, lookback, weekDays, timeMachine, legendsShowcase, yearRace, platformYears, todayHours } from '../../services/showcase.js';
import { hiddenKinds, trimShowcase } from '../../services/show.js';
import fsp from 'node:fs';
import { toInt, toTime } from '../../util.js';
import { zoneName, unknownZone } from '../../timezone.js';
import { publicAccount, estimatesParam, playingLately, SESSION_SELECT } from './common.js';

/** Registers this file's routes on r, in the order they have always had. */
export function register(r, app, ctx) {
  const { clamp, db, settings, sync, auth, version, revision } = ctx;

  // ---------- logs & diagnostics ----------
  r.get('/api/v1/logs', (c) => {
    const q = c.query;
    const where = []; const args = [];
    if (q.level) { const lv = q.level.split(','); where.push(`level IN (${lv.map(() => '?').join(',')})`); args.push(...lv); }
    if (q.source) { where.push('source LIKE ?'); args.push(`${q.source}%`); }
    if (q.q) { // literal text: % and _ are not wildcards
      const like = `%${q.q.replace(/[\\%_]/g, '\\$&')}%`;
      where.push("(message LIKE ? ESCAPE '\\' OR context LIKE ? ESCAPE '\\')"); args.push(like, like);
    }
    if (q.since) { where.push('time >= ?'); args.push(toTime(q.since)); }
    if (q.before) { where.push('id < ?'); args.push(toInt(q.before)); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    // (older versions stored oversized contexts cut off mid-JSON)
    const context = (s) => { try { return s ? JSON.parse(s) : null; } catch { return { truncated: true, preview: s.slice(0, 2000) }; } };
    const items = db.prepare(`SELECT * FROM logs ${w} ORDER BY id DESC LIMIT ?`).all(...args, clamp(q.limit, 200, 1, 1000))
      .map((l) => ({ ...l, context: context(l.context) }));
    const counts = db.prepare('SELECT level, COUNT(*) n FROM logs WHERE time > ? GROUP BY level').all(Date.now() - 86_400_000);
    return { items, counts_24h: Object.fromEntries(counts.map((x) => [x.level, x.n])), next: items.length ? items.at(-1).id : null };
  }, { summary: 'Persisted warnings and errors (30 days)', query: { level: 'warn,error', source: 'sync, presence, api, …', q: 'search', since: '', before: 'cursor (id)', limit: '' } });

  r.delete('/api/v1/logs', () => { db.prepare('DELETE FROM logs').run(); return { ok: true }; }, { summary: 'Clear the error log' });

  if (app.releases) {
    r.post('/api/v1/system/releases/check', () => app.releases.check(), {
      summary: 'Check GitHub for the latest stable server release. Cached for five minutes. Does not install updates.',
    });
  }

  r.get('/api/v1/system', () => {
    const size = (f) => { try { return fsp.statSync(f).size; } catch { return 0; } };
    const dbFile = app.dbFile;
    const count = (sql, ...a) => db.prepare(sql).get(...a).n;
    const hour = Math.floor(Date.now() / 3_600_000);
    const accounts = db.prepare('SELECT * FROM accounts ORDER BY id').all().map(parseAccount).map((a) => {
      const day = db.prepare('SELECT COALESCE(SUM(calls),0) calls, COALESCE(SUM(errors),0) errors, COALESCE(SUM(rate_limited),0) rate_limited FROM api_usage WHERE account_id = ? AND hour > ?').get(a.id, hour - 24);
      const last = db.prepare('SELECT status, error, duration_ms, started_at, trigger FROM syncs WHERE account_id = ? ORDER BY id DESC LIMIT 1').get(a.id);
      // (one a restart cut off, or iOS closing the app, is no failure of the account)
      const fails = count("SELECT COUNT(*) n FROM syncs WHERE account_id = ? AND status = 'error' AND COALESCE(error, '') != ? AND started_at > ?", a.id, INTERRUPTED, Date.now() - 7 * 86_400_000);
      return {
        ...publicAccount(a, sync), api_usage_24h: day, last_sync: last || null, failed_syncs_7d: fails,
        can_enrich: !!providers[a.platform]?.enrich,
        enrichment_pending: providers[a.platform]?.enrich ? count('SELECT COUNT(*) n FROM entries WHERE account_id = ? AND baseline_min > 0 AND enriched_at IS NULL', a.id) : 0,
        // how far reading achievements / trophies has got (null: the platform has none)
        achievements: providers[a.platform]?.achievements ? achievementProgress(db, a.id) : null,
        capabilities: providers[a.platform]?.capabilities || null,
      };
    });
    const mem = process.memoryUsage();
    return {
      releases: app.releases?.snapshot(),
      version, revision, node: process.version, platform: `${process.platform}/${process.arch}`, pid: process.pid, uid: process.getuid?.() ?? null,
      uptime_s: Math.round(process.uptime()), started_at: app.http?.started_at,
      tz: zoneName(), tz_env: process.env.TZ || null, tz_unknown: unknownZone(),
      data_dir: dbFile === ':memory:' ? null : dbFile, db_bytes: size(dbFile) + size(`${dbFile}-wal`), memory_mb: Math.round(mem.rss / 1048576), heap_mb: Math.round(mem.heapUsed / 1048576),
      http: app.http || null,
      auth_enabled: auth.enabled(),
      counts: {
        games: count('SELECT COUNT(*) n FROM games'), entries: count('SELECT COUNT(*) n FROM entries'),
        sessions_tracked: count("SELECT COUNT(*) n FROM sessions WHERE kind = 'play'"),
        sessions_estimated: count("SELECT COUNT(*) n FROM sessions WHERE kind = 'estimate'"),
        rollup_rows: count('SELECT COUNT(*) n FROM play_days'), rollup_queue: count('SELECT COUNT(*) n FROM rollup_queue'),
        snapshots: count('SELECT COUNT(*) n FROM snapshots'), presence_spans: count('SELECT COUNT(*) n FROM presence'),
        logs: count('SELECT COUNT(*) n FROM logs'), achievements: count('SELECT COUNT(*) n FROM achievements'),
      },
      backups: app.backups ? (({ files, ...b }) => ({ ...b, before_upgrade: files.filter((f) => f.kind === 'before-upgrade').length, kept: files.length }))(app.backups.status()) : null,
      igdb: app.igdb ? (({ configured, running, last_run_at, last_error, last_counts, coverage, samples }) => ({ configured, running, last_run_at, last_error, last_counts, coverage, samples: samples || [] }))(app.igdb.status()) : null,
      weekly_summary: { enabled: !!(settings.get('weekly_summary') && destination(settings.all())), time: settings.get('weekly_summary_time'), last_sent_week: settings.get('weekly_summary_sent') || null },
      errors_24h: count("SELECT COUNT(*) n FROM logs WHERE level = 'error' AND time > ?", Date.now() - 86_400_000),
      warnings_24h: count("SELECT COUNT(*) n FROM logs WHERE level = 'warn' AND time > ?", Date.now() - 86_400_000),
      accounts,
      console: app.log?.recent?.().slice(-80) || [],
    };
  }, {
    summary: 'Diagnostics: versions, storage, per-account health, API usage & rate limits, recent console output',
    returns: 'accounts[].achievements (Steam, Xbox, PlayStation; null elsewhere): { titles (played titles), done, pending (not read yet), pending_with_history (of those, read by the history enrichment; the rest by the one-time back-fill), '
      + 'refresh_due (played since last read: read after the next sync), achievements, unlocked, last_read_at, version }',
  });

  r.get('/api/v1/showcase', async (c) => {
    // seconds on a big library after a change: its slow parts first, one at a time, so a page opened
    // meanwhile is answered between them. Each part is remembered, and the answer below reads them.
    const warm = { weekStartsOn: settings.get('week_starts_on'), estimates: estimatesParam({}, settings) };
    // (what only leads up to a part that is there already, as after a restart, is not worked out again: half a second)
    const known = legendsKept(db, settings, { named: true });
    const series = !known || !milestonesKept(db) || !extrasKept(db, { weekStartsOn: warm.weekStartsOn });
    // Legends needs the whole collection at once. On a small server build it
    // before other summaries fill the heap, then release its working tables.
    const legendSteps = [
      ...(known ? [] : [
        () => careerGames(db),
        () => topSeries(db),
        () => letGo(db, 'franchises:'),
        () => membership(db),
      ]),
      () => legends(db, settings, { named: true }),
      () => legendsShowcase(db, settings),
      // (every part above keeps its own answer: what they were worked from is most of a small server's memory)
      () => letGo(db, 'legends:members:', 'legends:core:', 'franchises:'),
    ];
    // On a tight heap the secret trophy scan must finish before the series
    // index is built. It needs no series data.
    const secrets = () => secretShowcase(db);
    const summarySteps = [
      () => computeStats(db, { range: 'week', group: 'day', weekStartsOn: warm.weekStartsOn, estimates: 'exclude', named: true }),
      () => computeStats(db, { range: 'year', group: 'month', ...warm, named: true }),
      ...(series ? [() => franchiseIndex(db)] : []),
      () => milestones(db, { limit: 5, named: true }),
      () => trophyCase(db, { named: true }),
      ...(!SMALL ? [secrets] : []),
      () => showcaseExtras(db, { weekStartsOn: warm.weekStartsOn }),
      ...(SMALL ? [() => letGo(db, 'franchises:')] : []),
      () => facts(db, { weekStartsOn: warm.weekStartsOn, limit: 6 }),
      () => yearRace(db, { estimates: warm.estimates }),
      () => platformYears(db, { estimates: warm.estimates }),
      () => timeMachine(db),
      () => lookback(db),
    ];
    await inTurns(SMALL ? [...legendSteps, secrets, ...summarySteps] : [...summarySteps, ...legendSteps], c?.pause);
    const weekStartsOn = settings.get('week_starts_on');
    const now = new Date();
    const year = now.getFullYear();
    const zone = zoneName();
    const estimates = estimatesParam({}, settings);
    // like the dashboard: today and this week are tracked play only; the year and the heatmap
    // follow the estimates setting
    const today = computeStats(db, { range: '1d', group: 'day', weekStartsOn, estimates: 'exclude' });
    const week = computeStats(db, { range: 'week', group: 'day', weekStartsOn, estimates: 'exclude', named: true });
    const thisYear = computeStats(db, { range: 'year', group: 'month', weekStartsOn, estimates, named: true });
    const recent = playingLately(db);
    const notShown = hiddenKinds(settings.get('hide_info'));
    const hidden = hiddenGames(db);
    const playing = ctx.nowPlaying().filter((p) => !hidden.has(p.game_id));
    const extras = showcaseExtras(db, { weekStartsOn });
    const tc = extras.trophy_case;
    const race = yearRace(db, { estimates });
    const todaysFacts = facts(db, { weekStartsOn, limit: 6 });
    // an ordinary day on this date in earlier years, for the TV's On this day frame on a day with no anniversary
    const playedToday = playedOnThisDay(db);
    // On this day names games from earlier years, often in none of the lists above: the TV's
    // On this day frame is a print of the game's art and has nothing to show without it.
    const artFor = [...(race?.games || []).map((g) => g.game_id), ...playing.map((p) => p.game_id), ...recent.map((g) => g.id), ...(thisYear.top_games || []).map((g) => g.game_id),
      tc.top_game?.game_id, tc.rarest?.game_id, extras.records.longest_session?.game_id,
      ...todaysFacts.on_this_day.map((f) => f.game_id), ...todaysFacts.facts.map((f) => f.game_id), ...playedToday.map((f) => f.game_id)];
    return trimShowcase({
      generated_at: now.getTime(), year,
      reporting_day: dayKey(now.getTime()), reporting_hour: now.getHours(),
      reporting_zone: zone, reporting_offset: -now.getTimezoneOffset(),
      lifetime: lifetime(db),
      today: { total_minutes: today.total_minutes, sessions: today.sessions, games_played: today.games_played, hours: todayHours(db) },
      week, week_days: weekDays(db, week.series), year_stats: thisYear,
      year_race: race,
      platform_years: platformYears(db, { estimates }),
      heatmap: heatmap(db, { year, estimates }),
      playing_now: playing,
      recent_games: recent,
      achievements: achievementStats(db, { range: '30d', weekStartsOn, limit: 5, named: true }),
      facts: todaysFacts,
      played_on_this_day: playedToday,
      time_machine: timeMachine(db, { now: now.getTime() }),
      milestones: caseShowcase(db, { now: now.getTime(), hide: notShown }),
      secret_trophies: secretShowcase(db, { now: now.getTime(), hide: notShown }),
      ...extras,
      lookback: lookback(db),
      ...legendsShowcase(db, settings),
      art: gameArt(db, artFor),
    }, notShown);
  }, {
    summary: 'Everything a TV showcase rotates through, in one call: lifetime totals, today, this week, this year and its heatmap, what is being played now and lately, '
      + 'achievements of the last 30 days, facts for today, recent and coming milestones. Hidden games count in the figures and are never named. Leaves out what the hide_info setting names (and lists it in hide)',
    tag: 'stats',
    returns: '{ generated_at, year, reporting_day, reporting_hour, reporting_zone, reporting_offset (minutes east of UTC), lifetime (as /stats/lifetime), today: { total_minutes, sessions, games_played, hours[24] (tracked minutes by hour of the day) }, week (as /stats?range=week&group=day&estimates=exclude), '
      + 'year_stats (as /stats?range=year&group=month), heatmap (as /stats/heatmap), playing_now (as /now-playing), recent_games (as /summary now_playing), '
      + 'achievements (as /stats/achievements?range=30d&limit=5), facts (as /stats/facts), week_days: [{ day, minutes, platform }] (each day of this week with play, and its most played platform), played_on_this_day: [on_this_day facts with event played, or event unlocked (+ unlocks) in a year with no tracked play that day but achievements unlocked on it] (one game for each earlier year on this date, newest first: the TV\'s fallback when there is no anniversary), time_machine: { games: [{ game_id, title, released (YYYY-MM-DD, never after first_day), first_day, minutes, platform }] (games with 2 hours or more and a known release date, most played first, 600 at most), late (first played two or more years after release) } | null (under 12 such games), milestones (the Trophy case, items as in /stats/milestones): { total, grades: { bronze, silver, gold, platinum }, reached (5 newest), best (the highest of 4 kinds, best metal first), coming (3 kinds, nearest first, with a gold or platinum when one is under way) }, '
      + 'secret_trophies: { found, total, themes: [{ name, found, total, finds: [{ id, name, rarity, day, note, game_id, title }] (24 newest), riddle (its nearest one, as in riddles) }] (fullest first), rarities: [{ name (common to legendary), found, total }], '
      + 'recent: [{ id, name, theme, rarity, day, note, games: [{ game_id, title, cover_url }] }] (12 newest), riddles: [{ theme, rarity, hint, close (nearly found) }] (6 cards still face down, without their names or exact clues) }, '
      + 'trophy_case (as /stats/trophy-case), records: { longest_session, biggest_day, best_week, highlights } (all time, tracked play), '
      + 'series: [{ id, name, games, played, finished, minutes, first_year, last_year, covers }] (3 most played), comparisons: [{ id, text, value }] (lifetime hours as things you can picture), '
      + 'year_race: { year, months: [YYYY-MM] (January to now), games: [{ game_id, title, cover, minutes: [per month] }] (the year\'s 6 most played), leaders: [{ month, game_id, title, minutes }] (each month\'s own most played game; months with no play left out) } | null, '
      + 'platform_years: [{ year, platforms: [{ platform, minutes }] }] (dated play by year, oldest first; [] under two years), '
      + 'clock: { total_minutes (timed play), tracked_minutes (all tracked), untimed_minutes (no exact time), hours[24], weekday[7], grid[7][24] (weekday 0 = Sunday by hour), platforms: [{ platform, hours[24] }] (most played first) } (minutes by hour of day and weekday, last 365 days) | null, '
      + 'rarity: { total, steps: [{ from, to, count }] } (unlocked achievements by % of players who have them: 0-1, 1-5, 5-10, 10-25, 25-50, 50-100) | null, unlocks: [{ name, icon_url, rarity, unlocked_at, grade, points, platform, game_id, title }] (12 newest), '
      + 'lookback: { month: { name, years: [{ year, years_ago, minutes, games, top: [{ game_id, title, minutes, cover }] }] }, season: { name, years: [{ year, label, years_ago, minutes, games, top }] } } (this month and season in years before), '
      + 'eras: [{ id, name, from_day, to_day, minutes, games, top, covers, why?, suggested }] (yours, or found in your play), legends: [{ kind, id, name, tagline, minutes, games, from, to, top, covers, share }], '
      + 'chapters: [{ kind (game|variety|break), game_id, title, name ("The Witcher 3 months": a game chapter\'s name; null otherwise), cover, from, to (YYYY-MM), months, minutes, total_minutes, share, ordinal, games: [{ game_id, title, minutes, cover }] }] (the career as timeline eras, last 12), '
      + 'art: { [game_id]: { hero, hero_alt?, logo, cover } } (TV-sized art for every game named above) }',
  });

  r.get('/api/v1/glance', () => glance(db, { nowPlaying: ctx.nowPlaying(), weekStartsOn: settings.get('week_starts_on'), hide: settings.get('hide_info') }), {
    summary: 'What the iPhone widgets show, in one small answer: the last 7 days, streak, next milestones, the game in hand and its finish forecast, '
      + 'this week in years before, the year so far and the games played lately. Readable with a read-only token. Leaves out what the hide_info setting names',
    tag: 'stats',
    returns: '{ generated_at, day, week: { minutes, usual_minutes | null, compare | null, text (Home\'s brief) | null, days: [{ day, minutes }] (7), games: [{ game_id, title, minutes }] (3) }, '
      + 'today: { minutes, title | null }, streak: { current, longest } | null, milestones: [{ id, kind, text, percent, game_id }] (2 nearest), '
      + 'playing: { game_id, title, live (being played now), platform?, minutes_now?, cover, week_minutes, forecast: { state, percent, remaining_minutes, weeks, text } | null } | null '
      + '(being played now, else the most played of the last 7 days), up_next: { game_id, title, reason, cover } | null (the suggestion, when it is not the game in hand), '
      + 'on_this_day: [{ game_id, title, day, event, minutes?, unlocks?, cover }], saved_memories: { YYYY-MM-DD: tracked play memory for the next week }, '
      + 'lookback: { last_year: { game_id, title, minutes, estimated, cover } | null (this week last year), month, years: [{ year, years_ago, minutes, games, top: { game_id, title, minutes, cover } }] (this month in years before, 3) }, '
      + 'year: { year, minutes, games, finished, best_week: { from, minutes } | null, days: { YYYY-MM-DD: minutes } (tracked play), top: [{ game_id, title, minutes, cover }] (3) } (in January, the year just over until the new one has play), '
      + 'lifetime: { minutes, games }, games: [{ game_id, title, minutes (last 90 days), last_day, total_minutes, status, achievements: { unlocked, total } | null, forecast (as playing) | null, cover }] (played in the last 90 days, newest first, 12) }. Covers are widget-sized https URLs or null',
  });

  r.get('/api/v1/widget', () => {
    const l = lifetime(db);
    // today / this week use tracked play only, like the dashboard KPIs
    const w = computeStats(db, { range: 'week', weekStartsOn: settings.get('week_starts_on'), estimates: 'exclude', named: true });
    const t = computeStats(db, { range: '1d', estimates: 'exclude' });
    const last = db.prepare(`${SESSION_SELECT} WHERE s.kind = 'play' AND e.excluded = 0 AND g.hidden = 0 ORDER BY s.sort_time DESC, s.id DESC LIMIT 1`).get();
    return {
      today_hours: +(t.total_minutes / 60).toFixed(1), week_hours: +(w.total_minutes / 60).toFixed(1), lifetime_hours: Math.round(l.total_minutes / 60),
      games: l.games, sessions: l.sessions, streak_days: w.streaks.current, top_game_week: w.top_games[0]?.title || null, last_played: last?.title || null,
    };
  }, { summary: 'Flat numbers for dashboards (Homepage, Homarr, Home Assistant)' });
}
