import { checkSelectedCopy } from '../../services/copy-review.js';
// Entries (a game on one account) and sessions.
import { createHash } from 'node:crypto';
import { forgetRow, keepRowEdit, leaveOut, reinferMany } from '../../services/inference.js';
import { rememberSessionEdit } from '../../services/session-revisions.js';
import { checkDuplicate } from '../../services/duplicates.js';
import { correctHours } from './librarian.js';
import { tx } from '../../db.js';
import { providers } from '../../providers/index.js';
import { steamDays } from '../../services/gaps.js';
import { memo, dayKey, parseDay } from '../../services/stats.js';
import { manualEntry, pruneEmptyGames, splitEntry } from '../../services/library.js';
import { withSessionAchievements } from '../../services/achievements.js';
import { shelfGame } from '../../services/release-catalog.js';
import { moveMemory } from '../../services/classics.js';
import { splitSystem } from '../../services/franchises/parts.js';
import { yearless } from '../../services/franchises/catalog.js';
import { earliestLaunch, knownLaunch, copyPlatform } from '../../services/release-evidence.js';
import { dayOf, compareDates, stampStatusDate, restampStatusDates } from '../../services/statusdates.js';
import { markPlayingNow, fulfilWishes } from '../../services/status.js';
import { playedOn } from '../../services/playedon.js';
import { checkTracked } from '../../services/playthroughs.js';
import { familyOf } from '../../services/platforms.js';
import { HttpError, recordId, routeId, toInt, wholeMinutes, toTime, fmtMinutes as fmtMins } from '../../util.js';
import { requireReportAccount, checkSelectedGame, MIN, STATUSES, SESSION_DOC, sessionRow, SESSION_SELECT, VERSIONED_SESSION_SELECT, flag, MAX_PLAYTIME_MIN, titleHas, timeField, textField, MAX_NOTE, dayBound } from './common.js';

export function checkSessionDay({db, gameTitle}, gameId, start, entryId) {
  const entries=db.prepare('SELECT id,platform,title,meta FROM entries WHERE game_id=? AND excluded=0 ORDER BY id').all(gameId);
  const manuals = entries.filter(e => e.platform === 'manual');
  // An edit has an exact copy. New play on a grouped game must not borrow
  // the first manual row's release date just because it was created first.
  const own = entryId ? entries.find(e => e.id === entryId) : manuals.length === 1 ? manuals[0] : null;
  // A blank manual entry is the destination for logged sessions. Creating
  // that entry must not erase the only release evidence on the next edit.
  const floor=(own && knownLaunch(own)) || earliestLaunch(entries);
  if (floor && dayOf(start)<floor)
    throw new HttpError(400,gameTitle(gameId)+' came out '+(floor.length===4?'in ':'on ')+floor+'. Choose a later session or open the earlier copy.');
}

const DAY_ALONE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * Where play goes when only its day is known: [start, end] around noon, never into the next day (or past
 * now) while it fits. It keeps the play on its day and in order. Nobody said noon, so it is saved as the
 * stretch the play lies in and never as its time, like the days given for Steam play (gaps.js).
 */
function placeInDay(day, minutes, now) {
  const long = minutes * MIN;
  const last = dayBound(day, true); // (its last millisecond: an end at midnight reads as played on the next day)
  const first = dayBound(day, false);
  if (long > last + 1 - first) throw new HttpError(400, 'Those minutes do not fit in one day. Enter start and end times for play across days.');
  const start = Math.max(first, Math.min(parseDay(day), last + 1 - long, now - long));
  return [start, start + long === last + 1 ? last : start + long];
}

// Both single and combined Add play use the same release, date and identity
// checks. The caller owns the correction, its preview and its transaction.
export function prepareSession(ctx, b, now = Date.now()) {
  const { db } = ctx;
  const gameId = recordId(b.game_id);
  let minutes;
  if (b.minutes != null && b.minutes !== '') minutes = wholeMinutes(b.minutes);
  else {
    const hours = b.hours;
    if (typeof hours !== 'number' && !(typeof hours === 'string' && /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(hours.trim()))) {
      throw new HttpError(400, 'Enter whole minutes or hours as a decimal number.');
    }
    minutes = Math.round(Number(hours) * 60);
  }
  checkSelectedGame(db, gameId, b.expected_game);
  if (!gameId || !db.prepare('SELECT id FROM games WHERE id = ?').get(gameId)) throw new HttpError(400, 'Valid game_id is required');
  if (!minutes || minutes <= 0 || minutes > 7 * 1440) throw new HttpError(400, 'minutes must be between 1 and 10080');
  const note = textField(b, 'note', MAX_NOTE);
  let started = timeField(b, 'started_at');
  let ended = timeField(b, 'ended_at');
  const date = timeField(b, 'date');
  const day = typeof b.date === 'string' ? b.date.trim() : '';
  const dayOnly = !started && !ended && !!date && DAY_ALONE.test(day);
  if (dayOnly) [started, ended] = placeInDay(day, minutes, now);
  else if (!started && !ended && date) { started = date; ended = started + minutes * MIN; }
  if (started && !ended) ended = started + minutes * MIN;
  if (!started && ended) started = ended - minutes * MIN;
  if (!started) { ended = now; started = now - minutes * MIN; }
  if (ended <= started) throw new HttpError(400, 'ended_at must be after started_at');
  if (!dayOnly && minutes * MIN > ended - started) throw new HttpError(400, 'minutes do not fit between started_at and ended_at');
  if (ended > now + 5 * MIN) throw new HttpError(400, 'A session cannot end in the future');
  checkSessionDay(ctx, gameId, started);
  const save = () => {
    const e = manualEntry(db, gameId, now, { session: true });
    const r2 = db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, note, created_at, confidence, basis) VALUES (?, 'manual', 'play', ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(e.id, minutes, started, ended, ...(dayOnly ? [null, null, note, now, 'window', 'steam-day'] : [started, ended, note, now, 'exact', null]));
    db.prepare('UPDATE entries SET playtime_min = playtime_min + ?, last_played_at = MAX(COALESCE(last_played_at, 0), ?), last_synced_at = ? WHERE id = ?').run(minutes, ended, now, e.id);
    if (b.status && STATUSES.includes(b.status)) {
      const was = db.prepare('SELECT status FROM games WHERE id = ?').get(gameId).status;
      db.prepare('UPDATE games SET status = ?, updated_at = ? WHERE id = ?').run(b.status, now, gameId);
      // ("Beat it" with the session: that session dates it)
      if (was !== b.status) stampStatusDate(db, gameId, b.status, { now });
      if (was !== b.status && b.status === 'playing') markPlayingNow(db, gameId, now);
    }
    // play logged after you set a status (it ended before you did): the date the status gave moves up to it
    restampStatusDates(db, { now });
    // (logged play on a wish: you have it now)
    fulfilWishes(db, { now });
    return Number(r2.lastInsertRowid);
  };
  return {gameId, minutes, save, started, ended};
}

/**
 * Sessions you logged by hand at the same time as these new ones: a play typed twice counts twice, so
 * the preview says so. rows: prepareSession's answers.
 */
export function loggedAlready(db, rows) {
  const start = 'COALESCE(s.started_at, s.window_start)'; const end = 'COALESCE(s.ended_at, s.window_end)';
  const read = db.prepare(`SELECT s.id, s.minutes, ${start} started_at, ${end} ended_at, s.started_at IS NULL day_only FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE e.game_id = ? AND s.source = 'manual' AND s.kind = 'play' AND ${start} < ? AND ${end} > ? ORDER BY ${start}`);
  const seen = new Map();
  for (const r of rows) for (const s of read.all(r.gameId, r.ended, r.started)) seen.set(s.id, s);
  return [...seen.values()].map(({ day_only: dayOnly, ...s }) => (dayOnly ? { ...s, day_confirmed: true } : s));
}

/** Registers this file's routes on r, in the order they have always had. */
export function register(r, app, ctx) {
  const { clamp, arr, db, sync, dry, gameTitle, entryLabel, fix, FIX_Q, FIX_RET, getGame } = ctx;

  // ---------- entries ----------
  r.patch('/api/v1/entries/:id', (c) => {
    const id = routeId(c.params.id);
    const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
    if (!e) throw new HttpError(404, 'Entry not found');
    checkSelectedGame(db, e.game_id, c.body?.expected_game);
    checkSelectedCopy(e, c.body?.expected_copy);
    if ('kept_playing' in c.body) {
      if (typeof c.body.kept_playing !== 'boolean' || Object.keys(c.body).some(k=>!['kept_playing','expected_game','expected_copy'].includes(k)))
        throw new HttpError(400,'Change this memory separately from hours or dates.');
      if (e.account_id != null || !e.ext_id?.startsWith('playthrough:') || e.excluded)
        throw new HttpError(400,'Choose a play you added yourself.');
      const keep = c.body.kept_playing;
      const meta = JSON.parse(e.meta || '{}');
      const game = db.prepare('SELECT status FROM games WHERE id=?').get(e.game_id);
      if (keep && !['beaten','completed'].includes(game.status))
        throw new HttpError(409,'Mark the game Beaten first, then check this play again.');
      const label = (keep ? 'Recorded play after the ending of ' : 'Removed the note about playing after the ending of ') + gameTitle(e.game_id);
      return fix(c,{kind:'playthroughs',label,scope:{games:[e.game_id]}},()=>{
        if (keep) meta.kept_playing = true;
        else delete meta.kept_playing;
        db.prepare('UPDATE entries SET meta=? WHERE id=?').run(JSON.stringify(meta),e.id);
        return getGame(e.game_id);
      });
    }
    if ('playtime_min' in c.body) {
      return fix(c, { kind: 'hours', label: 'Corrected hours for ' + gameTitle(e.game_id), scope: { games: [e.game_id] } }, () => {
        correctHours(db, e, c.body.playtime_min, ctx.settings.all());
        return getGame(e.game_id);
      });
    }
    // the console of a play you added yourself ("I played it on PS2, not PS3"): an account's copy is
    // on the account's platform, and says so; a time you played it, or play logged by hand, names its own
    if ('played_on' in c.body) {
      if (e.account_id != null) throw new HttpError(400, 'This copy comes from an account: its platform is the account’s. Add a time you played it on another console instead');
      const on = playedOn(c.body.played_on);
      const meta = (() => { try { return JSON.parse(e.meta || '{}') || {}; } catch { return {}; } })();
      const pt = meta.kind === 'playthrough';
      if (!pt && e.platform !== 'manual') throw new HttpError(400, 'Only a play you added yourself can name its console');
      const changed=copyPlatform(e,meta)!==on.platform;
      if (changed) {
        // The same rule as adding the play there: an account that tracks this console counts it already
        if (pt && !e.excluded && e.playtime_min > 0 && familyOf(on.platform) !== familyOf(e.platform)) checkTracked(db, e.game_id, {platform:on.platform, start:e.first_played_at, end:e.last_played_at});
        const {name,system}=splitSystem(e.title);
        const dest=shelfGame(on.platform,yearless(name));
        const floor=dest?.release_on || (dest && String(dest.year));
        const first=db.prepare('SELECT MIN(started_at) t FROM sessions WHERE entry_id=? AND kind=?').get(id,'play').t;
        const dates=[meta.memory?.year, meta.memory?.gift_year && meta.memory.gift_year+'-12-25', e.first_played_at && dayOf(e.first_played_at),
          e.last_played_at && dayOf(e.last_played_at), first && dayOf(first)].filter(Boolean);
        if (floor && dates.some(date=>compareDates(String(date),floor)<0))
          throw new HttpError(400,dest.title+' came out on '+on.label+' in '+dest.year+'. Check the play dates or choose the earlier system.');
        if ((system && playedOn(system).platform!==on.platform) ||
            (dest?.release && yearless(name)!==name && name!==dest.library_title))
          throw new HttpError(409,'This game is saved as '+e.title+'. Open Remember old games to add the other release separately.');
        if (meta.memory) {
          if (dest && meta.memory.year===dest.year && !dest.release_on && e.first_played_at)
            throw new HttpError(400,'The release day on '+on.label+' is unknown. Clear the play year before changing systems, then add it back.');
          meta.memory=moveMemory(meta.memory,{platform:on.platform,release_on:dest?.release_on ?? null,release_year:dest?.year ?? null});
        }
      }
      const label = `Played on ${on.label}: ${gameTitle(e.game_id)}${meta.played_on && meta.played_on !== on.label ? ` (was ${meta.played_on})` : ''}`;
      return fix(c, { kind: 'played_on', label, scope: { games: [e.game_id] } }, () => tx(db, () => {
        // (a play's platform is its console; play logged by hand stays on the game's own copy, and names the console)
        if (pt && on.platform !== e.platform) {
          let ext = e.ext_id;
          const taken = db.prepare('SELECT 1 FROM entries WHERE platform = ? AND ext_id = ? AND id != ?');
          for (let i = 2; taken.get(on.platform, ext, id); i++) ext = `${e.ext_id}:${i}`;
          db.prepare('UPDATE entries SET platform = ?, ext_id = ? WHERE id = ?').run(on.platform, ext, id);
        }
        // A disconnected store copy may now describe a different console.
        // A later reconnect must respect this explicit correction.
        if (changed) delete meta.catalog_copies;
        db.prepare('UPDATE entries SET meta=? WHERE id=?').run(JSON.stringify({...meta,played_on:on.label}),id);
        return getGame(e.game_id);
      }));
    }
    if (!('excluded' in c.body)) return getGame(e.game_id);
    const ex = flag(c.body.excluded);
    const label = `${ex ? 'Stopped counting' : 'Counted'} ${entryLabel(e)} of ${gameTitle(e.game_id)}${ex ? '' : ' again'}`;
    return fix(c, { kind: ex ? 'exclude' : 'include', label, scope: { games: [e.game_id] } }, () => {
      if (c.body.review !== undefined) {
        checkDuplicate(db,c.body.review,x => ex && x.suggest_exclude === id && x.game.id === e.game_id &&
          x.entries[0].imported !== x.entries[1].imported && x.entries[0].playtime_min === x.entries[1].playtime_min);
      }
      db.prepare('UPDATE entries SET excluded = ? WHERE id = ?').run(ex, id);
      return getGame(e.game_id);
    });
  }, { summary: 'Exclude/include an entry from totals (mirrored duplicates), or name the console of a play you added yourself', body: '{ playtime_min: corrected lifetime minutes } or { excluded: boolean } or { played_on: "PS2" } (a playthrough or play logged by hand only)', query: FIX_Q, returns: `the game.${FIX_RET}` });

  r.post('/api/v1/entries/:id/split', (c) => {
    const id = routeId(c.params.id);
    const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
    if (!e) throw new HttpError(404, 'Entry not found');
    checkSelectedGame(db, e.game_id, c.body?.expected_game);
    checkSelectedCopy(e, c.body?.expected_copy);
    return fix(c, { kind: 'split', label: `Made ${entryLabel(e)} of ${gameTitle(e.game_id)} its own game`, scope: { games: [e.game_id] } }, () => {
      if (c.body?.review !== undefined) {
        checkDuplicate(db,c.body.review,x => x.game?.id === e.game_id && x.copies?.some(copy => copy.id === id));
      }
      return getGame(splitEntry(db,id));
    });
  }, { summary: 'Detach an entry into its own game (undo a wrong merge)', query: FIX_Q, returns: `the new game.${FIX_RET}` });

  r.post('/api/v1/entries/:id/move', (c) => {
    const id = routeId(c.params.id);
    const target = recordId(c.body.game_id);
    const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
    if (!e) throw new HttpError(404, 'Entry not found');
    checkSelectedGame(db, e.game_id, c.body?.expected_game);
    checkSelectedCopy(e, c.body?.expected_copy);
    if (!db.prepare('SELECT id FROM games WHERE id = ?').get(target)) throw new HttpError(404, 'Target game not found');
    checkSelectedGame(db, target, c.body.expected_target);
    return fix(c, { kind: 'move', label: `Moved ${entryLabel(e)} of ${gameTitle(e.game_id)} to ${gameTitle(target)}`, scope: { games: [e.game_id, target] } }, () => {
      db.prepare('UPDATE entries SET game_id = ? WHERE id = ?').run(target, id); pruneEmptyGames(db);
      return getGame(target);
    });
  }, { summary: 'Move an entry to another game', body: '{ game_id }', query: FIX_Q, returns: `the game it moved to.${FIX_RET}` });

  r.post('/api/v1/entries/:id/playtime', async (c) => {
    const id = routeId(c.params.id);
    const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
    if (!e) throw new HttpError(404, 'Entry not found');
    checkSelectedGame(db, e.game_id, c.body?.expected_game);
    checkSelectedCopy(e, c.body?.expected_copy);
    const total = wholeMinutes(c.body.playtime_minutes, 'playtime_minutes');
    const note = textField(c.body, 'note', MAX_NOTE);
    if (total > MAX_PLAYTIME_MIN) throw new HttpError(400, `playtime_minutes cannot be more than ${MAX_PLAYTIME_MIN} (a hundred years)`);
    if (e.account_id) {
      // ENGINE-8: a Steam/Xbox/PlayStation/Nintendo copy's total is what the platform says. A total
      // typed here acted as a platform reading (no Undo), and the next real session vanished under it
      const acct = sync.account(e.account_id);
      // (a tool that reads the platform itself, and says so with as_platform: true, still reports as before)
      requireReportAccount(acct);
      if (!providers[acct.platform]?.push && c.body.as_platform !== true) {
        throw new HttpError(409, `${providers[acct.platform]?.label || acct.platform} reports this copy's total, so it can't be set here. Add play by hand to the game (POST /sessions), or fix the hours on the game's page.`);
      }
      const res = await sync.report(e.account_id, [{ extId: e.ext_id, title: e.title, playtimeMin: total, lastPlayedAt: toTime(c.body.last_played_at) }]);
      return res;
    }
    // local entry: record the delta directly
    const now = Date.now();
    const delta = total - e.playtime_min;
    // A reported play date and the timestamp of the API request can be years apart.
    // Keep the reported date independently when the same entry also holds manual sessions.
    // (never ahead of now: a date in the year 9999 stood as last played for good)
    const saidAt = toTime(c.body.last_played_at);
    const reportedAt = saidAt && saidAt <= now + 86_400_000 ? Math.min(saidAt, now) : null;
    // An older report may correct the API date, but cannot erase a later play logged here.
    const manualEnd = e.platform === 'manual' && reportedAt != null
      ? db.prepare("SELECT MAX(COALESCE(ended_at, window_end)) AS latest FROM sessions WHERE entry_id = ? AND source = 'manual'").get(id).latest
      : null;
    const lastPlayed = manualEnd != null && manualEnd > reportedAt ? manualEnd : reportedAt;
    const rememberReportedDate = () => {
      if (e.platform !== 'manual' || reportedAt == null) return;
      db.prepare(`UPDATE entries SET meta = json_set(COALESCE(NULLIF(meta, ''), '{}'), '$.reported_last_played_at', ?)
        WHERE id = ?`).run(reportedAt, id);
    };
    if (delta < 0) {
      // like a synced total (sync.report): a lower total keeps the high-water mark, so the
      // total and the entry's sessions keep adding up and nothing is counted twice later
      tx(db, () => {
        rememberReportedDate();
        db.prepare('UPDATE entries SET last_played_at = COALESCE(?, last_played_at) WHERE id = ?').run(lastPlayed, id);
      });
      return { ok: true, delta: 0, ignored: 'lower than the current total' };
    }
    tx(db, () => {
      rememberReportedDate();
      if (delta > 0) {
        db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, note, created_at) VALUES (?, 'api', 'play', ?, ?, ?, ?, ?)")
          .run(id, delta, e.last_synced_at || e.first_seen_at, now, note, now);
      }
      db.prepare('UPDATE entries SET playtime_min = ?, last_synced_at = ?, last_played_at = COALESCE(?, last_played_at) WHERE id = ?').run(total, now, lastPlayed, id);
      db.prepare('INSERT INTO snapshots(entry_id, taken_at, playtime_min) VALUES (?, ?, ?)').run(id, now, total);
    });
    return { ok: true, delta };
  }, { summary: 'Report a new lifetime total for one entry. The delta becomes a session. A paused custom tracker returns 409. A Steam/Xbox/PlayStation/Nintendo copy is refused (409) unless as_platform: true (a tool reading that platform itself)', body: '{ playtime_minutes, last_played_at?, note?, as_platform? }' });

  // ---------- sessions ----------
  r.get('/api/v1/sessions', (c) => {
    const q = c.query;
    const where = []; const args = [];
    const kind = q.kind || 'play';
    if (kind !== 'all') { where.push('s.kind = ?'); args.push(kind); }
    if (q.include_excluded !== 'true') where.push('s.entry_id NOT IN (SELECT id FROM entries WHERE excluded = 1)');
    // Calendar needs the visible page itself. A separately paged hidden list can
    // omit titles, and a hidden session must not consume a slot in this page.
    const visibleOnly = q.visible_only === 'true';
    if (visibleOnly) where.push('s.entry_id NOT IN (SELECT e.id FROM entries e JOIN games g ON g.id = e.game_id WHERE g.hidden = 1)');
    if (q.game_id) { where.push('s.entry_id IN (SELECT id FROM entries WHERE game_id = ?)'); args.push(toInt(q.game_id)); }
    if (q.platform) { where.push('s.entry_id IN (SELECT id FROM entries WHERE platform = ?)'); args.push(q.platform); }
    if (q.account_id) { where.push('s.entry_id IN (SELECT id FROM entries WHERE account_id = ?)'); args.push(toInt(q.account_id)); }
    if (q.source) { where.push('s.source = ?'); args.push(q.source); }
    if (q.sync_id) { where.push('s.sync_id = ?'); args.push(toInt(q.sync_id)); }
    if (q.from) { where.push('s.sort_time >= ?'); args.push(dayBound(q.from, false)); }
    if (q.to) { where.push('COALESCE(s.started_at, s.window_start, s.window_end) <= ?'); args.push(dayBound(q.to, true)); }
    if (q.q) {
      const named = titleHas(q.q, 'g2');
      where.push(`s.entry_id IN (SELECT e2.id FROM entries e2 JOIN games g2 ON g2.id = e2.game_id WHERE ${named.sql})`); args.push(...named.args);
    }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(1000, Math.max(1, toInt(q.limit, 100)));
    const offset = clamp(q.offset, 0, 0, 1e9);
    const total = memo(db, `sess-count:${w}:${JSON.stringify(args)}`, () => db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(s.minutes),0) m FROM sessions s ${w}`).get(...args));
    // Keyset pagination: pass back `next` as ?before= to page deep into huge histories cheaply.
    const pw = [...where]; const pargs = [...args];
    const cur = /^(\d+):(\d+)$/.exec(q.before || '');
    if (cur) { pw.push('(s.sort_time < ? OR (s.sort_time = ? AND s.id < ?))'); pargs.push(Number(cur[1]), Number(cur[1]), Number(cur[2])); }
    // the achievements unlocked during each session of the page (two queries for the page)
    const select = q.versions === '1' ? VERSIONED_SESSION_SELECT : SESSION_SELECT;
    const items = withSessionAchievements(db, db.prepare(`${select} ${pw.length ? `WHERE ${pw.join(' AND ')}` : ''} ORDER BY s.sort_time DESC, s.id DESC LIMIT ? OFFSET ?`)
      .all(...pargs, limit, cur ? 0 : offset).map(s => q.versions === '1'
        ? { ...sessionRow(s), version: version(s) } : sessionRow(s)));
    const last = items.at(-1);
    const sortTime = (x) => x.ended_at || x.window_end || x.created_at;
    return { total: total.n, total_minutes: total.m, limit, offset, items, ...(visibleOnly ? { visible_only: true } : {}), next: items.length === limit && last ? `${sortTime(last)}:${last.id}` : null };
  }, {
    summary: 'List sessions (newest first). Use `before` = previous `next` for fast deep paging.',
    query: { visible_only: 'true omits hidden games before counting and paging, returning visible_only: true', versions: '1 to include versions for bulk edits', from: 'date/ISO/epoch', to: '', game_id: '', platform: '', account_id: '', source: 'sync|manual|import|api', kind: 'play|baseline|estimate|all', sync_id: '', q: 'title search', limit: 'max 1000', offset: '', before: 'cursor from `next`' },
    returns: `{ total, total_minutes, limit, offset, next, items: [session] }. session: ${SESSION_DOC}; items holds the first 5 unlocks in unlock order.`,
  });

  // SQLite can reuse a session number after a deletion or restore. A sheet
  // opened on another device must never modify its replacement. Include
  // personal edits, but keep notes and titles out of the request URL.
  const readSession = id => db.prepare(`${VERSIONED_SESSION_SELECT} WHERE s.id = ?`).get(id);
  const version = s => createHash('sha256').update(JSON.stringify([
    s.id, s.game_id, s.entry_id, s.account_id, s.sync_id, s.created_at, s.title, s.source, s.kind,
    s.game_created_at, s.account_created_at, s.account_name, s.first_seen_at, s.ext_id,
    s.platform, s.played_on, s.device, s.excluded,
    s.minutes, s.window_start, s.window_end, s.started_at, s.ended_at, s.confidence, s.basis, s.note
  ])).digest('hex');
  const sessionQuery = { ...FIX_Q, if_version: 'Version returned when opening this session. Reject a stale edit with 409.' };
  const checkVersion = (c, id) => {
    if (c.query.if_version === undefined) return;
    const s = readSession(id);
    if (!s || version(s) !== c.query.if_version) {
      throw new HttpError(409, 'This session changed or was removed. Close this editor and open the session again.');
    }
  };
  const sessionOut = (id) => {
    const s = readSession(id);
    if (!s) throw new HttpError(404, 'Session not found');
    const daily = s.platform === 'steam' && s.source === 'sync' && steamDays(db, id);
    return { ...(daily && { steam_days:daily.lump }), ...withSessionAchievements(db, [sessionRow(s)], { limit: null })[0], version: version(s) };
  };

  r.get('/api/v1/sessions/:id', (c) => sessionOut(routeId(c.params.id)),
    { summary: 'Get one session', returns: `session: ${SESSION_DOC} plus version for editing or removing it. Eligible Steam sessions include steam_days with a versioned key and two dates for POST /which-days. day_confirmed means a saved date with no clock time. items holds every unlock of the session in unlock order.` });

  r.post('/api/v1/sessions', (c) => {
    const row = prepareSession(ctx, c.body);
    const {gameId, minutes, save} = row;
    const already = dry(c) ? loggedAlready(db, [row]) : [];
    const out = fix(c, { kind: 'log_session', label: `Logged ${fmtMins(minutes)} of ${gameTitle(gameId)}`, scope: { games: [gameId] } },
      () => tx(db, save), (id, change) => ({ ...sessionOut(id), change }));
    return already.length ? { ...out, already } : out;
  }, { summary: 'Log a manual session. A date alone (YYYY-MM-DD) keeps the day and claims no time: day_confirmed', body: '{ game_id, expected_game?: { title, created_at? }, minutes|hours, started_at?|ended_at?|date?, note?, status? }', query: FIX_Q, returns: `the session, as GET /sessions/{id}. A preview lists the sessions you logged by hand at the same time: already: [{ id, minutes, started_at, ended_at }].${FIX_RET}` });

  // Only manual play owns this timestamp. Preserve independent dates reported by an account or API.
  function updateManualLastPlayed(s) {
    if (s.source !== 'manual' || s.account_id != null) return;
    db.prepare(`UPDATE entries SET last_played_at = (
      SELECT MAX(played) FROM (
        SELECT COALESCE(ended_at, window_end) AS played FROM sessions WHERE entry_id = entries.id AND source = 'manual'
        UNION ALL SELECT json_extract(NULLIF(entries.meta, ''), '$.reported_last_played_at')
      )
    ) WHERE id = ? AND platform = 'manual' AND (
      last_played_at IS NULL OR last_played_at = ? OR last_played_at < (SELECT COALESCE(ended_at, window_end) FROM sessions WHERE id = ?)
    )`).run(s.entry_id, s.ended_at ?? s.window_end, s.id);
  }

  // Imported sessions attached to an account explain part of its total.
  // A shorter session leaves more undated time. A longer one can only
  // use the time still available. Keep independent manual logs additive.
  function changeDuration(s, delta, pending = null) {
    if (!delta) return;
    if (s.account_id == null || s.source !== 'import') {
      db.prepare('UPDATE entries SET playtime_min = MAX(0, playtime_min + ?) WHERE id = ?').run(delta, s.entry_id);
      return;
    }
    const result = db.prepare('UPDATE entries SET baseline_min = baseline_min - ? WHERE id = ? AND baseline_min >= ?')
      .run(delta, s.entry_id, delta);
    if (!result.changes) throw new HttpError(409, 'That session would exceed the account total. Review the game’s hours first.');
    if (pending) pending.add(s.entry_id);
    else reinferMany(db, [s.entry_id], { settings: ctx.settings.all() });
  }

  function changeSession(id, patch) {
    const s = db.prepare('SELECT s.*, e.platform, e.game_id, e.account_id FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.id = ?').get(id);
    if (!s) throw new HttpError(404, 'Session not found');
    const local = s.source === 'manual' || s.source === 'import' || s.source === 'api';
    const sets = []; const args = [];
    const note = 'note' in patch ? textField(patch, 'note', MAX_NOTE) : s.note;
    if (note !== s.note) { sets.push('note = ?'); args.push(note); }
    if ('kind' in patch) {
      if (!['play', 'baseline'].includes(patch.kind)) throw new HttpError(400, 'kind must be play or baseline');
      // history is never recorded as play: it can only leave the stats
      if (patch.kind === 'play' && s.source === 'inferred') throw new HttpError(400, 'pre-tracking history cannot be counted as tracked play');
      if (patch.kind === 'baseline') leaveOut(db, s);
      sets.push('kind = ?'); args.push(patch.kind);
    }
    let st = 'started_at' in patch ? timeField(patch, 'started_at') : s.started_at;
    let en = 'ended_at' in patch ? timeField(patch, 'ended_at') : s.ended_at;
    // (only its day was known, and now one of its times: its minutes give the other)
    const dayAlone = local && s.basis === 'steam-day' && !s.started_at;
    const m = 'minutes' in patch ? wholeMinutes(patch.minutes) : s.minutes;
    if (dayAlone && !st !== !en) {
      const long = m * MIN;
      if (st) en = st + long; else st = en - long;
    }
    // times sent back as they are (a client echoing the session) are no change
    let times = st !== s.started_at || en !== s.ended_at;
    if (times && st && en && en <= st) throw new HttpError(400, 'ended_at must be after started_at');
    // as when it is logged: an edit must not move a session into days that have not happened
    if (times && Math.max(st || 0, en || 0) > Date.now() + 5 * MIN) throw new HttpError(400, 'A session cannot end in the future');
    if (times && s.source === 'manual' && (st == null || en == null)) {
      throw new HttpError(400, 'A manual session needs both started_at and ended_at');
    }
    if (times && (!st || !en)) {
      throw new HttpError(400, 'Choose both a start and an end time, or leave the original times unchanged.');
    }
    if (times && !('minutes' in patch) && s.minutes * MIN > en - st) {
      throw new HttpError(400, local ? 'minutes do not fit between started_at and ended_at'
        : 'This session has ' + fmtMins(s.minutes) + ' of play. Choose a longer time range.');
    }
    if ('minutes' in patch) {
      if (!m || m <= 0 || m > 7 * 1440) throw new HttpError(400, 'minutes must be between 1 and 10080');
      if (!local) throw new HttpError(400, 'Minutes of synced sessions come from the platform; change kind to "baseline" to drop it from stats instead');
      // an exact session spans its minutes: new minutes alone keep the end and move the start
      // (a wider span, e.g. from an import, is kept while they fit in it); times changed with
      // them must leave room for them
      if (st && en && !times && m !== s.minutes && (en - st === s.minutes * MIN || m * MIN > en - st)) { st = en - m * MIN; times = true; }
      else if (st && en && times && m * MIN > en - st) throw new HttpError(400, 'minutes do not fit between started_at and ended_at');
      // (only the day is known: the new length takes the old one's place in it)
      if (dayAlone && !times && m !== s.minutes) {
        const [a, z] = placeInDay(dayKey(s.window_start), m, Date.now());
        if (z > Date.now() + 5 * MIN) throw new HttpError(400, 'A session cannot end in the future');
        sets.push('window_start = ?', 'window_end = ?'); args.push(a, z);
      }
      sets.push('minutes = ?'); args.push(m);
      changeDuration(s, m - s.minutes);
    }
    // A play from an import or linked account is subject to the same release
    // floor as a new manual session. Also recheck starts moved by a duration edit.
    if (times) checkSessionDay(ctx, s.game_id, st, s.entry_id);
    // Answering a multi-day question replaces the estimated rows. Preserve
    // individual edits without treating a note as proof of an exact clock.
    if (((s.basis === 'gap' || s.basis === 'spread') && (times || note !== s.note)) || (dayAlone && times)) sets.push('basis = NULL');
    if (times) {
      sets.push('started_at = ?', 'ended_at = ?'); args.push(st, en);
      if (local) { sets.push('window_start = ?', 'window_end = ?'); args.push(st, en); }
      // A user correction replaces the estimated clock time. Editing a
      // note alone should never make a platform estimate appear exact.
      // Nor is a day you gave without a time, once you say when.
      if ((s.source === 'sync' || dayAlone) && st && en) sets.push("confidence = 'exact'");
      // Moving both ends together can leave the old and new clocks overlapping.
      // Remember that choice separately from a one-sided trim or polling drift.
      if (s.source === 'sync' && s.kind === 'play' && s.basis == null && s.started_at != null && s.ended_at != null &&
          ((st < s.started_at - 5 * MIN && en < s.ended_at - 5 * MIN) ||
           (st > s.started_at + 5 * MIN && en > s.ended_at + 5 * MIN))) {
        sets.push('basis = ?'); args.push(`moved:${s.started_at}:${s.ended_at}`);
      } else if (s.basis?.startsWith('moved:')) {
        // Put back by hand where it was recorded, it is the sitting's own again.
        const [, a, z] = s.basis.split(':').map(Number);
        if (Math.abs(st - a) <= 5 * MIN && Math.abs(en - z) <= 5 * MIN) sets.push('basis = NULL');
      }
    }
    if (sets.length) db.prepare(`UPDATE sessions SET ${sets.join(', ')} WHERE id = ?`).run(...args, id);
    if (s.source === 'inferred') keepRowEdit(db, s, { ...(note !== s.note ? { note: note ?? '' } : {}), ...(times ? { started_at: st, ended_at: en } : {}) });
    if (local && (times || 'minutes' in patch || 'kind' in patch)) {
      rememberSessionEdit(db,s,db.prepare('SELECT * FROM sessions WHERE id=?').get(id));
    }
    if (times || (dayAlone && 'minutes' in patch)) updateManualLastPlayed(s);
  }

  function removeSession(id, pending = null) {
    const s = db.prepare('SELECT s.*, e.account_id FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.id = ?').get(id);
    if (!s) throw new HttpError(404, 'Session not found');
    if (s.source === 'sync' || (s.source === 'inferred' && s.account_id != null)) {
      // Lifetime playtime comes from the platform, so a synced session (or the dated history
      // of a synced game) can only be dropped from period stats (converted to baseline), not
      // truly deleted: a lower total would come back as new play on the next sync.
      leaveOut(db, s);
      db.prepare("UPDATE sessions SET kind = 'baseline', note = COALESCE(note, 'Removed from stats') WHERE id = ?").run(id);
      return 'baseline';
    }
    rememberSessionEdit(db,s,null);
    db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    changeDuration(s, -s.minutes, pending);
    // (these minutes were history too: left in it, the next time it is dated they would be back.
    // Its days are remembered, or the rest of the history would be spread over them again)
    forgetRow(db, s);
    if (s.source === 'inferred') db.prepare('UPDATE entries SET baseline_min = MAX(0, baseline_min - ?) WHERE id = ?').run(s.minutes, s.entry_id);
    updateManualLastPlayed(s);
    return 'deleted';
  }

  const sessionName = (id) => {
    const s = db.prepare('SELECT s.minutes, e.game_id FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.id = ?').get(id);
    if (!s) throw new HttpError(404, 'Session not found');
    return `the ${fmtMins(s.minutes)} session of ${gameTitle(s.game_id)}`;
  };
  r.patch('/api/v1/sessions/:id', (c) => {
    const id = routeId(c.params.id);
    checkVersion(c, id);
    const name = sessionName(id);
    const k = c.body.kind;
    const label = k === 'baseline' ? `Counted ${name} in the lifetime total only` : k === 'play' ? `Counted ${name} in charts again` : `Edited ${name}`;
    return fix(c, { kind: 'edit_session', label, scope: { sessions: [id] } }, () => { changeSession(id, c.body); return id; }, (sid, change) => ({ ...sessionOut(sid), change }));
  }, { summary: 'Edit a session (note, times, kind; minutes for manual sessions)', body: '{ note?, started_at?, ended_at?, kind?, minutes? }', query: sessionQuery, returns: `the session, as GET /sessions/{id} (its unlocks follow its new times).${FIX_RET}` });

  r.delete('/api/v1/sessions/:id', (c) => {
    const id = routeId(c.params.id);
    checkVersion(c, id);
    const name = sessionName(id);
    return fix(c, { kind: 'delete_session', label: (res) => (res === 'baseline' ? `Took ${name} out of charts` : `Deleted ${name}`), scope: { sessions: [id] } }, () => removeSession(id));
  }, { summary: 'Delete a manual session, or drop a synced one from stats (becomes baseline)', query: sessionQuery, returns: `{ ok, result: deleted | baseline }.${FIX_RET}` });

  r.post('/api/v1/sessions/bulk', (c) => {
    const ids = [...new Set(arr(c.body.ids, 'ids').map(recordId))]; // a repeated id acts once
    if (c.body.versions !== undefined) {
      const read = db.prepare(`${VERSIONED_SESSION_SELECT} WHERE s.id = ?`);
      for (const id of ids) {
        const row = read.get(id);
        if (!row || c.body.versions?.[id] !== version(row)) {
          throw new HttpError(409, 'A selected session changed or was removed. Refresh Sessions and select the plays again.');
        }
      }
    }
    const action = c.body.action;
    if (!['baseline', 'play', 'delete'].includes(action)) throw new HttpError(400, 'action must be baseline, play or delete');
    const n = `${ids.length} session${ids.length === 1 ? '' : 's'}`;
    const label = action === 'delete' ? `Deleted or took ${n} out of charts` : action === 'baseline' ? `Counted ${n} in the lifetime total only` : `Counted ${n} in charts again`;
    return fix(c, { kind: 'bulk_sessions', label, scope: { sessions: ids } }, () => {
      const pending = new Set();
      for (const id of ids) action === 'delete' ? removeSession(id, pending) : changeSession(id, { kind: action });
      if (pending.size) reinferMany(db, pending, { settings: ctx.settings.all() });
      return { ok: true, count: ids.length };
    });
  }, { summary: 'Bulk convert sessions to baseline/play or delete', body: '{ ids: number[], versions?: { [id]: version }, action: "baseline"|"play"|"delete" }', query: FIX_Q, returns: `{ ok, count }.${FIX_RET}` });
}
