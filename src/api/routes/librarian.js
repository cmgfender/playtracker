import { draftSummary, readDraft, writeDraft } from '../../services/remember-draft.js';
import { checkSelectedCopy } from '../../services/copy-review.js';
// Librarian reuses the correction journal for previews, grouped changes, undo and redo.
import { checkSelectedGame, editionInfo } from './common.js';
import { launchRepair, checkKey, earlyAccess } from '../../services/librarian.js';
import { checkupPlatform, copyRelease, originalPlay, regionalAlternative } from '../../services/release-evidence.js';
import { missingClassics, memorySeries, systems, discoverClassics } from '../../services/classics.js';
import { createHash } from 'node:crypto';
import { HttpError, fmtMinutes } from '../../util.js';
import { canSuggestMerge, checkDuplicate, findDuplicates, matchReviewKeys } from '../../services/duplicates.js';
import { stillPlaying } from '../../services/status.js';
import { mergeGames, splitEntry } from '../../services/library.js';
import { reinferEntry } from '../../services/inference.js';
import { readPlaythrough, checkPlaythrough, insertPlaythrough, playthroughQuestions } from '../../services/playthroughs.js';
import { historyContext } from '../../services/histcontext.js';
import { transferRepairs } from '../../services/changes.js';
import { dataVersion, unmarkedMemo, recordedMinutes, countedKinds, longDays, parseDay } from '../../services/stats.js';

const day = 86400000;
const conflict = () => { throw new HttpError(409, 'The library changed. Refresh the page and review the new totals.'); };

import { isAssumed } from '../../services/assumed.js';
export function correctHours(db, entry, minutes, settings) {
  if (!Number.isSafeInteger(minutes) || minutes < 0 || minutes > 10000000) throw new HttpError(400, 'Enter a valid total in whole minutes.');
  // hours assumed from achievements are worked out, and worked out again with every sync: a total typed over one was put back by the next
  if (isAssumed(entry)) throw new HttpError(400, 'These hours are a guess from the achievements, so they can’t be set. Stop counting the guess and add a play with your own hours instead.');
  const delta = minutes - entry.playtime_min;
  if (entry.baseline_min + delta < 0) throw new HttpError(409, 'That is less than the recorded sessions. Review those sessions first.');
  const hist = JSON.parse(entry.hist || '{}');
  if (hist.same_play && !hist.same_play.answered) throw new HttpError(409, 'Resolve the overlapping import before changing hours.');
  if (hist.manual?.year_only && hist.manual.start && hist.manual.end &&
      entry.baseline_min + delta > Math.floor((hist.manual.end-hist.manual.start+1)/60000)) {
    throw new HttpError(400, 'That much time won’t fit in the year you chose. Check the hours or change the play year first.');
  }
  hist.library_adjustment = (hist.library_adjustment || 0) + delta;
  if (!hist.library_adjustment) delete hist.library_adjustment;
  db.prepare('UPDATE entries SET playtime_min=?, baseline_min=baseline_min+?, hist=? WHERE id=?')
    .run(minutes, delta, JSON.stringify(hist), entry.id);
  reinferEntry(db, entry.id, { settings });
}

function hours(db, include, game = null) {
  const where = game == null ? '' : ' WHERE e.game_id=?';
  const params = game == null ? [] : [game];
  const {total,excluded} = db.prepare(`SELECT COALESCE(SUM(CASE WHEN excluded=0 THEN playtime_min END),0) total,
    COALESCE(SUM(CASE WHEN excluded=1 THEN playtime_min END),0) excluded FROM entries e${where}`).get(...params);
  const kinds = () => db.prepare('SELECT kind,SUM(s.minutes) m FROM sessions s JOIN entries e ON e.id=s.entry_id AND e.excluded=0 WHERE e.game_id=? GROUP BY kind').all(...params);
  const byKind = game == null ? Object.fromEntries(Object.entries(countedKinds(db)).map(([kind,x]) => [kind,x.m])) : Object.fromEntries(kinds().map(x => [x.kind,x.m]));
  const recorded = byKind.play || 0, dated = byKind.estimate || 0, undated = byKind.baseline || 0;
  const charted = Math.round(db.prepare(`SELECT COALESCE(SUM(minutes),0) m FROM play_days WHERE excluded=0${include ? '' : ' AND estimated=0'}${game == null ? '' : ' AND game_id=?'}`).get(...params).m);
  const difference = total - recorded - dated - undated;
  return { total, recorded, dated, undated, excluded, charted, include, difference,
    chart_difference:charted - recorded - (include ? dated : 0) };
}

function review(db, include) {
  const issues = [];
  let duplicateCount = 0, nextDecision = Infinity;
  const now = Date.now();
  const games = db.prepare(`SELECT g.id,g.title,g.cover_url,g.merge_locked,g.created_at,m.igdb_id,m.release_date,m.name AS igdb_name,
    (SELECT json_group_array(t.name) FROM game_tags t WHERE t.game_id=m.game_id AND t.kind='platform') AS release_platforms
    FROM games g LEFT JOIN game_meta m ON m.game_id=g.id WHERE g.hidden=0 ORDER BY g.id`).all();
  const byId = new Map(games.map(g => [g.id, g]));
  const ignored = new Map(db.prepare("SELECT key,created_at FROM dismissed_duplicates WHERE key LIKE 'lib:%'").all().map(r => [r.key, r.created_at]));
  const ids = new Set();
  const add = (game, group, key, why, extra = {}, priorId) => {
    const g = byId.get(game);
    if (!g) return;
    const id = priorId || 'lib:' + g.created_at + ':' + key;
    if (ids.has(id)) return;
    ids.add(id);
    const until = ignored.get(id);
    if (until > now) nextDecision = Math.min(nextDecision,until);
    if ((until == null || (until && until <= now)) && /^(igdb|merge|double|split):/.test(key)) duplicateCount++;
    const evidence = group === 'Details' ? 'Optional' : /^(balance:|day:)/.test(key) ? 'Verified data' :
      group === 'Matches' || group === 'Editions' ? 'Possible match' : 'Needs review';
    issues.push({ id, group, evidence, game, title: g.title, cover_url: g.cover_url, why,
      state: until === 0 ? 'kept' : until > now ? 'later' : 'open', ...extra });
  };
  const recorded = recordedMinutes(db);
  for (const e of db.prepare('SELECT id, game_id, playtime_min FROM entries WHERE excluded=0 ORDER BY id').all()) {
    const x = { ...e, m: recorded.get(e.id) || 0 };
    if (Math.abs(x.playtime_min - x.m) < 1) continue;
    add(x.game_id,'Hours','balance:'+x.id, 'This copy counts '+fmtMinutes(x.playtime_min)+' but its records add up to '+fmtMinutes(x.m)+'. Check sessions before editing.',{ entry:x.id });
  }
  const dup = findDuplicates(db, { limit: 5000, includeReviewed: true });
  const reference = x => ({key:x.key,version:x.version});
  for (const x of dup.double_counted) {
    const e = x.entries.find(e => e.id === x.suggest_exclude);
    add(x.game.id, 'Hours', x.key, x.reason, { copies: x.entries, game_minutes:x.game.minutes, review:reference(x), action: { type: 'exclude', review:reference(x), entry: e.id, game: x.game.id, expected: e.playtime_min, suggestion: x.key } });
  }
  for (const q of playthroughQuestions(db)) {
    add(q.game_id, 'Hours', 'typed:' + q.playthrough_id + ':' + q.entry_id,
      'You added ' + fmtMinutes(q.typed_minutes) + ' on ' + q.played_on + '. ' + q.account_name + ' reports ' + fmtMinutes(q.reported_minutes) + ' that may include this play.',
      { typed: q.playthrough_id, entry: q.entry_id });
  }
  for (const x of dup.different_games) add(x.game.id, 'Editions', x.key, x.reason, { split: x.copies, review:reference(x) });
  for (const x of dup.suggestions) {
    const [a,b] = x.games.map(g => byId.get(g.id));
    if (!a || !b) continue;
    const key = x.catalog ? 'igdb:' + a.id + ':' + b.id : x.key;
    const why = x.catalog ? 'These copies share a catalog listing. Check the release and platform before combining them.'
      : 'Similar titles. Check whether these are the same release.';
    add(a.id, 'Matches', key, why, { other:b.title, review:reference(x), action:{ type:'merge', game:a.id, source:b.id, suggested:true, review:reference(x) } }, x.reviewId);
  }
  // Name a visible game for the day: a hidden game's minutes still count, so the
  // day must not drop out of the review because the first game on it is hidden.
  // (few days are that long: the games are looked up for those alone)
  const onDay = db.prepare(`SELECT COALESCE(MIN(CASE WHEN g.hidden=0 THEN p.game_id END), MIN(p.game_id)) game
    FROM play_days p JOIN games g ON g.id=p.game_id WHERE p.excluded=0 AND p.estimated IN (0, 1) AND p.day=?`);
  const dated = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  for (const row of unmarkedMemo(db, 'librarian-days', () => longDays(db).map(d => ({ ...d, ...onDay.get(d.day) })))) {
    add(row.game, 'Sessions', 'day:' + row.day, Math.round(row.minutes / 60 * 10) / 10 + ' hours across the library on ' + dated.format(parseDay(row.day)) + '.', { date: row.day });
  }
  const accepted = new Set(db.prepare("SELECT key FROM dismissed_duplicates WHERE key LIKE 'check:before-release:%'").all().map(x=>x.key));
  const shared = {};
  for (const e of db.prepare(`SELECT id,game_id,account_id,ext_id,baseline_min,hist,first_played_at,last_played_at,platform,meta,title FROM entries
    WHERE excluded=0 AND (baseline_min>0 OR first_played_at IS NOT NULL)`).all()) {
    const h = JSON.parse(e.hist || '{}');
    const g = byId.get(e.game_id);
    if (!g) continue;
    const first = h.manual?.start || e.first_played_at || h.first_played_at;
    const release = copyRelease(e,g,h);
    const reason = h.manual && !h.manual.ack && e.baseline_min ? historyContext(db, e.id, { shared })?.conflicts?.[0]?.text : null;
    const info = { entry: e.id, platform: e.platform };
    const early = earlyAccess(e.account_id != null && !h.manual?.start ? 'platform' : 'yours');
    if (h.same_play && !h.same_play.answered) add(g.id, 'Hours', 'overlap:' + e.id, 'Your import and account report different hours.', info);
    const launch = launchRepair(e);
    const alternative = regionalAlternative(e,g,first,release);
    if (launch) {
      if (!accepted.has(checkKey('before-release',g.id))) add(g.id,'Dates','date:'+e.id,
        'This full-year estimate includes time before the release. Review the play window.', {...info,launch:true});
    } else if (alternative && !reason) {
      if (!accepted.has(checkKey('before-release',g.id))) add(g.id,'Dates','date:'+e.id,
        'The catalog lists an earlier release than the one in North America. Keep your dates if you played the earlier version.',info);
    } else if (reason || (first && release && first < release - early && !h.manual?.ack)) {
      add(g.id, 'Dates', 'date:' + e.id, reason || 'The first play predates this release. Check the edition and year.', info);
    } else if (e.baseline_min && !h.manual && (!h.mode || h.mode === 'auto') && (!h.inference?.window || h.inference?.confidence !== 'high')) {
      add(g.id, 'Dates', 'estimate:' + e.id, 'The dates for ' + fmtMinutes(e.baseline_min) + ' of earlier play are uncertain.',
        { ...info, optional_date:true, evidence:'Optional' });
    }
  }
  for (const g of stillPlaying(db)) add(g.game_id, 'Status', 'idle:' + g.game_id, 'Marked Playing with no recent activity.', { idle: g });
  for (const g of games) {
    const missing = [!g.cover_url && 'cover', !g.igdb_id && 'database match', !g.release_date && 'release date'].filter(Boolean);
    if (missing.length) add(g.id, 'Details', 'details:' + g.id, 'Missing ' + missing.join(', ') + '.', { missing });
  }
  return { repairs:transferRepairs(db).length, ledger:hours(db,include), duplicate_count:duplicateCount, nextDecision, checked: games.length,
    hidden: db.prepare('SELECT COUNT(*) n FROM games WHERE hidden=1').get().n, issues, scanned_at: Date.now() };
}

export function register(r, app, ctx) {
  const { db, settings, fix, dry, FIX_Q, copyBeforeImport } = ctx;
  // Keep a single scan per revision. A large library must not accumulate a
  // separate copy of every finding for each minute the dashboard is open.
  let cached;
  const scan = () => {
    const key = dataVersion(db);
    const now = Date.now();
    if (!cached || cached.key !== key || now < cached.result.scanned_at || now >= cached.until) {
      const result = review(db,settings.get('stats_estimates') !== 'exclude');
      const { nextDecision, ...scanResult } = result;
      cached = {key, result:scanResult, until: Math.min(now + 60000,nextDecision)};
    }
    return cached.result;
  };
  r.get('/api/v1/librarian', () => ({ ...scan(), igdb: !!app.igdb?.configured() }), { summary: 'Library checks with evidence and review choices (igdb: whether game details can be looked up)' });

  r.get('/api/v1/librarian/overview', () => {
    const { checked, hidden, issues, repairs, ledger, duplicate_count } = scan();
    const open = issues.filter(x => x.state === 'open');
    const details = open.filter(x => x.group === 'Details').length;
    // Dated history that is only a rough guess: Date old games is where it is checked.
    const date_checks = open.filter(x => x.group === 'Dates').length;
    // Keep the legacy totals available. Only estimates without a known conflict
    // are optional. Release-date conflicts and reported overlaps stay in Review.
    const optional_dates = open.filter(x => x.optional_date).length;
    const launches = new Set(open.filter(x=>x.launch).map(x=>x.game)).size;
    return { draft:draftSummary(db), checked, hidden, repairs, launches, total:ledger.total, dates:ledger.undated, date_checks, optional_dates, systems:systems.length,
      duplicates:duplicate_count, pending:open.length - details, details,
      latest:db.prepare('SELECT at FROM changes ORDER BY id DESC LIMIT 1').get()?.at ?? null };
  }, { summary: 'Library check totals, available systems and most recent change' });

  r.get('/api/v1/librarian/remember-draft', () => readDraft(db),
    { summary:'Resume the unfinished Remember old games visit for this library' });
  r.post('/api/v1/librarian/remember-draft', c => writeDraft(db,app.igdb,c.body),
    { summary:'Keep unfinished picks and Maybes separate from the library until review', body:'{ revision, data: draft or null to clear }' });

  r.get('/api/v1/librarian/classics', () => {
    const owned = [];
    return {draft:draftSummary(db),items:missingClassics(db,owned).map(memorySeries),owned:owned.map(memorySeries),systems,calendar_parts:true,across_systems:true,igdb:!!app.igdb?.configured()};
  },
    { summary: 'Built-in suggestions absent from the library, with North American release years' });
  r.get('/api/v1/librarian/discover', c => discoverClassics(db, app.igdb, c.query),
    { summary: 'Browse releases through IGDB, excluding copies already in your library',
      query: { platform:'system key or all for title searches of at least two characters', year:'release year', q:'title', page:'page starting at zero' } });

  r.get('/api/v1/librarian/hours/:id', c => {
    const id = Number(c.params.id);
    if (!Number.isSafeInteger(id) || !db.prepare('SELECT id FROM games WHERE id=?').get(id)) throw new HttpError(404,'Game not found');
    return hours(db, settings.get('stats_estimates') !== 'exclude', id);
  }, {summary:'Reconcile counted play, recorded sessions, dated history and chart totals'});
  r.post('/api/v1/librarian/decision', c => {
    const { id, state } = c.body || {};
    const issue = scan().issues.find(i => i.id === id);
    if (!issue || !['later','kept','open'].includes(state)) conflict();
    return fix(c, { kind: 'review', label: ({ later: 'Deferred ', kept: 'Kept ', open: 'Reopened ' })[state] + issue.title, scope: { keys: [id] } }, () => {
      const current = scan().issues.find(i => i.id === id);
      const { expected_state, review } = c.body;
      if (!current || (expected_state !== undefined && expected_state !== current.state) ||
          (review !== undefined && (!current.review || current.review.key !== review?.key || current.review.version !== review?.version))) conflict();
      if (state === 'open') db.prepare('DELETE FROM dismissed_duplicates WHERE key=?').run(id);
      else db.prepare('INSERT OR REPLACE INTO dismissed_duplicates(key,created_at) VALUES (?,?)').run(id, state === 'later' ? Date.now() + 7 * day : 0);
      return { ok: true };
    });
  }, { summary: 'Keep, reopen or defer a suggestion for seven days', query: FIX_Q });

  // Keep the identity at the time of the edit. A later catalog match must
  // never relabel a past correction, or date a different copy of this game.
  function hoursHint(action) {
    if (!Number.isSafeInteger(action.entry)) return '';
    const e = db.prepare('SELECT id, title, platform, account_id, meta FROM entries WHERE id=? AND game_id=?')
      .get(action.entry, action.game);
    if (!e) return '';
    const meta = db.prepare(`SELECT locked, igdb_id, release_date FROM game_meta WHERE game_id=?
      AND NOT EXISTS (SELECT 1 FROM entries WHERE game_id=? AND id<>?)`).get(action.game, action.game, e.id);
    const {years, catalog} = editionInfo([e], meta);
    const release = years.length ? years[0] + (catalog ? ' (IGDB)' : ' release')
      : originalPlay(JSON.parse(e.meta || '{}')) ? 'Original release' : '';
    return [checkupPlatform(e), release].filter(Boolean).map(hint => ' · ' + hint).join('');
  }

  async function apply(c, actions, exactGroups = false) {
    // Regroup sends every exact IGDB match at once, as one fix with one Undo.
    // A library with more than 50 of them must not be refused outright.
    const most = exactGroups ? 2000 : 50;
    if (!Array.isArray(actions) || !actions.length || actions.length > most) throw new HttpError(400, `Choose 1 to ${most} corrections.`);
    const games = new Set();
    const targets = new Set();
    for (const a of actions) {
      if (!a || !['exclude','merge','split','hours','transfer'].includes(a.type)) throw new HttpError(400, 'Unknown correction.');
      for (const id of [a.game, ...(a.type === 'merge' ? [a.source] : a.type === 'transfer' ? [a.target] : [])]) {
        if (!Number.isSafeInteger(id) || !db.prepare('SELECT 1 FROM games WHERE id=?').get(id)) conflict();
        if (exactGroups && id === a.game && targets.has(id)) continue;
        if (exactGroups && id === a.game) targets.add(id);
        if (games.has(id)) throw new HttpError(409, 'Review changes involving the same game one at a time.');
        games.add(id);
      }
      checkSelectedGame(db, a.game, a.expected_game);
      if (a.type === 'merge') checkSelectedGame(db, a.source, a.expected_source);
      if (a.type === 'transfer') checkSelectedGame(db, a.target, a.expected_target);
    }
    const dismissals = db.prepare('SELECT created_at FROM dismissed_duplicates WHERE key=?');
    const paused = key => {
      const until = dismissals.get(key)?.created_at;
      return until === 0 || until > Date.now();
    };
    const checkMatches = () => {
      const match = db.prepare('SELECT g.id,g.created_at,g.title,g.hidden,g.merge_locked,m.igdb_id,m.release_date,m.matched_by FROM games g LEFT JOIN game_meta m ON m.game_id=g.id WHERE g.id=?');
      for (const a of actions) {
        if (a.review !== undefined) {
          checkDuplicate(db,a.review,x => {
            if (a.type === 'merge') return x.games?.some(g=>g.id===a.game) && x.games.some(g=>g.id===a.source);
            if (x.game?.id !== a.game) return false;
            if (a.type === 'exclude') return x.key === a.suggestion && x.entries?.some(e=>e.id===a.entry) &&
              (actions.length === 1 || x.entries[0].playtime_min === x.entries[1].playtime_min);
            return a.type === 'split' && x.copies?.some(e=>e.id===a.entry);
          });
        }
        if (a.type === 'exclude' && a.suggestion) {
          const game = match.get(a.game);
          if (!game || dismissals.get(a.suggestion) || paused('lib:' + game.created_at + ':' + a.suggestion)) conflict();
        }
        if (a.type !== 'merge' || !a.suggested) continue;
        const left = match.get(a.game), right = match.get(a.source);
        const key = `merge:${Math.min(a.game,a.source)}:${Math.max(a.game,a.source)}`;
        if (!left || !right || dismissals.get(key) || matchReviewKeys(left,right).some(paused) || !canSuggestMerge(db,left,right)) conflict();
      }
    };
    const describe = () => createHash('sha256').update(JSON.stringify([actions, settings.get('stats_estimates'),
      db.prepare('SELECT COALESCE(SUM(playtime_min), 0) m FROM entries WHERE excluded=0').get().m,
      [...games].map(id => [
      db.prepare('SELECT * FROM games WHERE id=?').get(id),
      db.prepare('SELECT igdb_id,release_date,matched_by FROM game_meta WHERE game_id=?').get(id),
      db.prepare('SELECT id,account_id,platform,ext_id,first_seen_at,first_played_at,playtime_min,baseline_min,excluded,hist,meta FROM entries WHERE game_id=? ORDER BY id').all(id),
      db.prepare('SELECT s.id,s.entry_id,s.kind,s.minutes,s.started_at,s.ended_at,s.window_start,s.window_end FROM sessions s JOIN entries e ON e.id=s.entry_id WHERE e.game_id=? ORDER BY s.id').all(id),
    ])])).digest('hex');
    // A match might have been corrected or dismissed after review.
    checkMatches();
    const version = describe();
    if (c.body.version != null && c.body.version !== version) conflict();
    const major = actions.length > 1 || ['merge','split','transfer'].includes(actions[0].type);
    if (!dry(c) && major) {
      await copyBeforeImport(c);
    }
    const title = ctx.gameTitle(actions[0].game) +
      (actions.length === 1 && actions[0].type === 'hours' ? hoursHint(actions[0]) : '');
    const label = actions.length > 1 ? 'Applied ' + actions.length + ' corrections' :
      actions[0].type === 'merge' ? 'Merged ' + ctx.gameTitle(actions[0].source) + ' into ' + title :
      ({ split:'Separated a release of ', transfer:'Moved earlier play from ', hours:'Corrected hours for ', exclude:'Stopped counting a copy of ' })[actions[0].type] + title;
    const out = fix(c, { kind: 'librarian', label, scope: { games: [...games], deep: actions.some(a => a.type === 'merge') }, extraGames: x => x.created }, () => {
      // The snapshot may have yielded. Check again under the write lock.
      if (!dry(c)) {
        if (version !== describe()) conflict();
        checkMatches();
      }
      const created = [];
      for (const a of actions) {
        if (a.type === 'merge') {
          mergeGames(db, a.game, [a.source]);
          continue;
        }
        if (!Number.isSafeInteger(a.entry)) conflict();
        const e = db.prepare('SELECT * FROM entries WHERE id=? AND game_id=?').get(a.entry, a.game);
        if (!e || (a.expected != null && e.playtime_min !== a.expected)) conflict();
        checkSelectedCopy(e, a.expected_copy);
        if (a.expected_first_seen != null && (e.first_seen_at !== a.expected_first_seen || e.excluded)) conflict();
        if (a.type === 'exclude') {
          if (e.excluded || !db.prepare('SELECT 1 FROM entries WHERE game_id=? AND excluded=0 AND id!=?').get(a.game,e.id)) conflict();
          db.prepare('UPDATE entries SET excluded=1 WHERE id=?').run(e.id);
        } else if (a.type === 'split') {
          const id = splitEntry(db,e.id);
          if (id === a.game) conflict();
          db.prepare('UPDATE games SET merge_locked=1 WHERE id=?').run(id);
          created.push(id);
        } else if (a.type === 'hours') correctHours(db,e,a.minutes,settings.all());
        else {
          if (e.excluded) throw new HttpError(409, 'This copy is not counted. Count it again before moving its play.');
          if (!Number.isSafeInteger(a.minutes) || a.minutes <= 0 || a.minutes > e.baseline_min) {
            throw new HttpError(400, e.baseline_min > 0 ? 'Move between 1 minute and ' + fmtMinutes(e.baseline_min) + ', the earlier play on this copy.' : 'This copy has no earlier play to move.');
          }
          const p = readPlaythrough(db,a.target,{ minutes:a.minutes, year:a.year, platform:a.platform, separate:true });
          checkPlaythrough(db,a.target,p);
          correctHours(db,e,e.playtime_min - a.minutes,settings.all());
          insertPlaythrough(db,a.target,p,{ settings:settings.all() });
        }
      }
      return { ok:true, created };
    });
    return { ...out, version };
  }
  r.post('/api/v1/librarian/apply', c => {
    if (!dry(c) && !c.body?.version) throw new HttpError(409, 'Preview this correction before saving.');
    return apply(c,c.body?.actions);
  }, { summary: 'Preview or save one group of library corrections', query: FIX_Q });
  r.post('/api/v1/igdb/regroup', c => {
    const pairs = scan().issues.filter(i => i.state === 'open' && i.id.includes(':igdb:')).map(i => i.action);
    // All exact matches share a target within each IGDB group. Validate
    // disjoint groups once and keep every source in the same journal.
    return pairs.length ? apply(c,pairs,true) : { ok:true, count:0 };
  }, { summary: 'Explicitly group exact IGDB matches', query: FIX_Q });
  r.post('/api/v1/igdb/versions', c => {
    const game = Number(c.body.game_id);
    const parent = db.prepare('SELECT igdb_id FROM game_meta WHERE game_id=?').get(game);
    if (!parent?.igdb_id || !Array.isArray(c.body.versions)) conflict();
    const candidates = c.body.versions.filter(v => v && Number.isSafeInteger(v.igdb_id) && typeof v.entry_title === 'string' && [8,9].includes(v.game_type) && v.version_parent === parent.igdb_id && v.igdb_id !== parent.igdb_id);
    const actions = candidates.map(v => db.prepare('SELECT id FROM entries WHERE game_id=? AND title=?').get(game,v.entry_title))
      .filter(Boolean).map(e => ({ type:'split', game, entry:e.id }));
    return actions.length ? apply(c,actions) : { ok:true, count:0 };
  }, { summary: 'Separate confirmed remake or remaster entries', query: FIX_Q });
}
