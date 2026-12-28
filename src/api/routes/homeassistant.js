// Home Assistant: the integration's own part of the API (github.com/cmgfender/vestigo-homeassistant).
// Its key (scope home) opens these paths and nothing else. What changes the library asks for the
// switch in Settings first, and goes through the same routes a tap in the app does, so it lands in
// Recent fixes and can be undone.
import { ReportError } from '../../reporting/common.js';
import { libraryId } from '../../reporting/library.js';
import { providers } from '../../providers/index.js';
import { HttpError, fmtMinutes, recordId } from '../../util.js';
import { endHomeKey, findGames, deviceChanged, forgetPlay, homeCalendar, homeSettings, homeState, loggedOver, saveHome, trackedDays, visibleGame, waitingPlay, waitingPlays } from '../../services/homeassistant.js';
import { familyOf } from '../../services/platforms.js';
import { consoleKey, playedOnList } from '../../services/playedon.js';
import { countedBy, timerState } from '../../services/timer.js';
import { STATUSES, dayBound } from './common.js';
import { prepareSession } from './sessions.js';

const TARGET = 'homeassistant';
const DAY = 86_400_000;

/** Registers this file's routes on r. */
export function register(r, app, ctx) {
  const { db, settings, sync, version, fix, gameTitle, FIX_RET } = ctx;
  const { reporting } = app;

  const state = () => homeState(db, { playing: ctx.nowPlaying(), from: app.runtime === 'ios' ? 'iphone' : 'server', weekStartsOn: settings.get('week_starts_on'), id: settings.get('reporting_library') || null, version });
  const quiet = () => reporting.sending.get(TARGET)?.catch(() => {}); // (a send under way holds its settings)
  /** Changes asked for with Home Assistant's key wait for the switch. */
  const may = (c) => {
    if (c.auth?.scope !== 'home' || homeSettings(db).changes) return;
    throw new HttpError(403, 'Vestigo does not let Home Assistant make changes. Turn it on in Vestigo under Settings › Home Assistant.', { code: 'changes_off' });
  };
  const pass = (c, method, path, body = {}) => {
    const m = r.match(method, path);
    return m.route.handler({ ...c, params: m.params, body, query: {} });
  };
  /** A game by number, or by the name someone said: one answer or a question, never a guess between two. */
  const named = (b) => {
    if (b?.game_id != null) return visibleGame(db, recordId(b.game_id));
    if (typeof b?.game !== 'string' || !b.game.trim()) throw new HttpError(400, 'game or game_id is required');
    const found = findGames(db, b.game.slice(0, 200), 5);
    if (!found.length) throw new HttpError(404, `No game called “${b.game.trim().slice(0, 80)}” is in your library.`, { code: 'game_unknown' });
    if (found.length > 1 && !(found[0].exact && !found[1].exact)) {
      throw new HttpError(409, `Several games match “${b.game.trim().slice(0, 80)}”: ${found.map((g) => g.title).join(', ')}.`, { code: 'game_unclear', games: found.map(({ game_id, title }) => ({ game_id, title })) });
    }
    return visibleGame(db, found[0].game_id);
  };

  // ---------- Settings › Home Assistant ----------
  const status = () => {
    const home = homeSettings(db);
    const keys = db.prepare("SELECT id, name, created_at, last_used_at FROM api_tokens WHERE scope = 'home' ORDER BY id").all();
    return { keys, link: home.link && { at: home.link.at, name: home.link.name, version: home.link.version }, changes: home.changes, plays: waitingPlays(db), report: reporting.targets.some((t) => t.id === TARGET) ? reporting.status(TARGET) : null };
  };
  const STATUS = '{ keys: [{ id, name, created_at, last_used_at }], link: { at, name, version } | null, changes, plays: [play], report: as GET /reporting }';
  r.get('/api/v1/homeassistant', status, { summary: 'The Home Assistant connection: its keys, whether it may make changes, and console play waiting for its game', returns: STATUS });
  r.put('/api/v1/homeassistant', (c) => {
    if (typeof c.body.changes !== 'boolean') throw new HttpError(400, 'changes must be true or false');
    saveHome(db, { changes: c.body.changes });
    reporting.presence();
    return status();
  }, { summary: 'Let Home Assistant use the timer, log play and set a status or rating, or stop it', body: '{ changes: boolean }', returns: STATUS });
  r.delete('/api/v1/homeassistant', () => {
    reporting.remove(TARGET, { disconnect: true });
    db.prepare("DELETE FROM api_tokens WHERE scope = 'home'").run();
    saveHome(db, { link: null, changes: false, plays: [] });
    return status();
  }, { summary: 'Disconnect Home Assistant: its keys stop working and nothing more is sent', returns: STATUS });

  // ---------- what the integration reads ----------
  const PLAY = '{ id, name, console, start, end, minutes, games: [{ game_id, title }] }';
  r.get('/api/v1/homeassistant/state', state, {
    summary: 'Everything Home Assistant shows: what is being played, the timer, your figures, accounts and news',
    returns: `{ v, id, version, from, day, changes, playing: [{ title, platform, platform_id, since, cover, game_id, timer, forecast, account_id?, session_key? }], playing_seconds, today_minutes, week_minutes, usual_week_minutes, total_minutes, year_minutes, streak_days, longest_streak, streak_kept, last_played, timer, up_next, next_release, finished_this_year, trophies_week, backlog: { games, minutes }, platforms: [{ id, label, week_minutes, total_minutes }], accounts: [{ id, platform, name, ok, last_sync, sign_in_ends }], plays: [${PLAY}], news: [{ id, type, at, title, ... }] }`,
  });
  const checkDay = (day, field) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(day + 'T12:00:00').getDate() !== Number(day.slice(-2))) {
      throw new HttpError(400, `${field} must be a day like 2026-01-31`);
    }
  };
  r.get('/api/v1/homeassistant/days', (c) => {
    if (c.query.since != null) checkDay(c.query.since, 'since');
    return trackedDays(db, c.query.since || null);
  }, { summary: 'Tracked minutes a day, oldest first (no estimates)', query: { since: 'YYYY-MM-DD' }, returns: '[{ day, minutes }]' });
  r.get('/api/v1/homeassistant/calendar', (c) => {
    checkDay(c.query.from, 'from');
    checkDay(c.query.to, 'to');
    const from = dayBound(c.query.from, false); const to = dayBound(c.query.to, true);
    if (!(from <= to) || to - from > 800 * DAY) throw new HttpError(400, 'from and to must be days, at most two years apart');
    return homeCalendar(db, { from, to, sessions: c.query.sessions === 'true' });
  }, { summary: 'Releases you wait for, and sessions known to their time', query: { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', sessions: 'true to include play' }, returns: '{ releases: [{ id, title, on, url }], sessions: [{ id, title, start, end, minutes, platform }] }' });
  r.get('/api/v1/homeassistant/games', (c) => findGames(db, String(c.query.q || '').slice(0, 200)), { summary: 'Find a game by name', query: { q: '' }, returns: '[{ game_id, title, exact, status, rating, minutes, last_played, platforms, cover }]' });
  r.get('/api/v1/homeassistant/consoles', () => playedOnList().map(({ platform, label }) => ({ id: platform, label })), { summary: 'The consoles a device can be', returns: '[{ id, label }]' });

  // ---------- the connection ----------
  r.put('/api/v1/homeassistant/link', async (c) => {
    const { url, name, version: theirs } = c.body;
    libraryId(settings); // (a GET stores nothing, so it is made here and when the code is entered)
    await quiet();
    // A removal or new pairing may have happened while the previous reply
    // was pending. The numeric key ID alone can be reused by the database.
    if (c.auth?.scope === 'home') {
      const current = app.auth.identify(c.req, c.cookies, new URL(c.req.url, 'http://localhost'));
      if (!current.ok || current.scope !== 'home' || current.token_id !== c.auth.token_id) {
        throw new HttpError(401, 'The Home Assistant connection ended. Connect again in Settings.');
      }
    }
    try { reporting.configure(TARGET, { config: { url }, on: true }); } catch (err) {
      if (err instanceof ReportError) throw new HttpError(err.status, err.message, err.field ? { field: err.field } : undefined);
      throw err;
    }
    saveHome(db, { link: { at: Date.now(), name: String(name || 'Home Assistant').slice(0, 80), version: theirs == null ? null : String(theirs).slice(0, 20), key: c.auth?.token_id ?? null } });
    reporting.presence();
    return state();
  }, { summary: 'Where to send changes as they happen: the integration gives its own webhook', body: '{ url, name?, version? }', returns: 'the state' });
  r.delete('/api/v1/homeassistant/link', (c) => {
    if (c.auth?.scope === 'home') { endHomeKey(db, reporting, c.auth.token_id); return { ok: true }; } // (another Home Assistant may have linked since)
    reporting.remove(TARGET, { disconnect: true });
    saveHome(db, { link: null });
    return { ok: true };
  }, { summary: 'The integration was removed: stop sending, and its key ends', returns: '{ ok }' });

  // ---------- a console or plug went on or off ----------
  const DEVICE = '{ device (its own id), name, console?, state: on|off, at? }';
  r.post('/api/v1/homeassistant/device', (c) => {
    const b = c.body;
    // A device signal alone cannot identify a player in a household.
    if (app.consoleReport) return app.consoleReport(b);
    const key = consoleKey(b.console || b.name);
    const fam = key && familyOf(key);
    const linked = !fam ? [] : db.prepare('SELECT id, platform FROM accounts WHERE enabled = 1').all().filter((a) => familyOf(a.platform) === fam && !providers[a.platform]?.push);
    // an account that counts this console's play is the one to say what was played, and how long:
    // the device only tells it when to look
    if (linked.length) {
      if (b.state !== 'on' && b.state !== 'off') throw new HttpError(400, 'state must be on or off');
      return { ok: true, play: null, looked: linked.map((a) => sync.lookNow(a.id)).filter(Boolean).length };
    }
    const out = deviceChanged(db, b);
    if (out.play) reporting.presence();
    return out;
  }, {
    summary: 'A console went on or off. With an account that counts its play, that account is asked what is on at once; without one, going off leaves the question which game it was. Nothing counts until that is answered',
    body: DEVICE, returns: `{ ok, play: ${PLAY} | null, looked?, dropped? (short|long|logged) }`,
  });
  r.post('/api/v1/homeassistant/plays/:play', (c) => {
    may(c);
    const p = waitingPlay(db, c.params.play);
    const g = c.auth?.scope !== 'home' && c.body.game_id != null ? visibleGame(db, recordId(c.body.game_id), true) : named(c.body);
    const by = c.body.anyway === true ? [] : countedBy(db, g.id);
    if (by.length) throw new HttpError(409, `${[...new Set(by.map((a) => a.label))].join(' and ')} already counts your hours in ${g.title}.`, { code: 'already_counted' });
    // A timer may have been saved since this question appeared.
    if (c.body.anyway !== true && loggedOver(db, p.started_at, p.ended_at)) {
      throw new HttpError(409, 'You already logged play during this time.', { code: 'already_counted' });
    }
    const minutes = Math.max(1, Math.round((p.ended_at - p.started_at) / 60_000));
    const row = prepareSession(ctx, { game_id: g.id, minutes, started_at: Math.min(p.started_at, p.ended_at - minutes * 60_000), ended_at: p.ended_at });
    const out = fix({ ...c, query: {} }, { kind: 'log_session', label: `Logged ${fmtMinutes(minutes)} of ${gameTitle(g.id)}`, scope: { games: [g.id] } }, () => {
      const id = row.save();
      forgetPlay(db, p.id);
      return id;
    }, (id, change) => ({ saved: true, session: { id, game_id: g.id, title: g.title, minutes }, change }));
    reporting.presence();
    return out;
  }, { summary: 'Say which game a console play was: it becomes a session', body: '{ game_id | game (its name), anyway? }', returns: `{ saved, session: { id, game_id, title, minutes }, change }.${FIX_RET}` });
  r.delete('/api/v1/homeassistant/plays/:play', (c) => {
    may(c);
    forgetPlay(db, waitingPlay(db, c.params.play).id);
    reporting.presence();
    return { ok: true };
  }, { summary: 'It was no play: forget it', returns: '{ ok }' });

  // An older server ignores IDs on DELETE /homeassistant/timer. Use a
  // distinct action so clients talking to one cannot discard a newer timer.
  r.post('/api/v1/homeassistant/timer/discard', (c) => {
    may(c);
    const id = c.body?.id;
    if (typeof id !== 'string' || !id.trim()) throw new HttpError(400, 'Choose a timer to discard.');
    const timer = timerState(db);
    if (timer.running && (!timer.game || !db.prepare('SELECT 1 FROM games WHERE id=? AND hidden=0').get(timer.game.id))) {
      throw new HttpError(409, 'Review the current timer in Vestigo first.', { code: 'timer_unavailable' });
    }
    return pass(c, 'DELETE', '/api/v1/timer', { id });
  }, { summary: 'Discard only the timer shown in Home Assistant', body: '{ id }', returns: '{ ok }' });

  // ---------- what Home Assistant may do ----------
  r.post('/api/v1/homeassistant/sync', (c) => pass(c, 'POST', '/api/v1/sync'), { summary: 'Sync all accounts now', returns: '{ ok, started }' });
  // Match the timer shown in Home Assistant's state. The normal timer
  // routes can include the current game's details in successes and conflicts.
  const checkedTimer = (c) => {
    may(c);
    const timer = timerState(db);
    if (timer.running && (!timer.game || !db.prepare('SELECT 1 FROM games WHERE id=? AND hidden=0').get(timer.game.id))) {
      throw new HttpError(409, 'Review the current timer in Vestigo first.', { code: 'timer_unavailable' });
    }
    return timer;
  };
  const selectedTimer = (c) => {
    const id = c.body?.id ?? c.query.id;
    if (c.query.id != null && c.query.id !== id) throw new HttpError(400, 'Choose one timer.');
    return id;
  };
  r.post('/api/v1/homeassistant/timer/start', (c) => {
    checkedTimer(c);
    const g = named(c.body);
    return pass(c, 'POST', '/api/v1/timer/start', { game_id: g.id, anyway: c.body.anyway === true });
  }, { summary: 'Start the play timer', body: '{ game_id | game (its name), anyway? }', returns: 'as GET /timer' });
  for (const what of ['pause', 'resume', 'stop']) {
    r.post(`/api/v1/homeassistant/timer/${what}`, (c) => {
      checkedTimer(c);
      return pass(c, 'POST', `/api/v1/timer/${what}`, { id: selectedTimer(c), ...(what === 'stop' && c.body.minutes != null ? { minutes: c.body.minutes } : {}) });
    }, { summary: `${what[0].toUpperCase()}${what.slice(1)} the play timer`, body: `{ id?${what === 'stop' ? ', minutes?' : ''} }`, returns: `as POST /timer/${what}` });
  }
  r.delete('/api/v1/homeassistant/timer', (c) => {
    const timer = checkedTimer(c);
    const id = selectedTimer(c);
    if (timer.running || id != null) return pass(c, 'DELETE', '/api/v1/timer', { id: id ?? timer.id });
    return { ok: true };
  }, { summary: 'Throw the timer away: nothing is saved', query: { id: 'Optional timer ID from state. A stale ID returns 409.' }, returns: '{ ok }' });
  r.post('/api/v1/homeassistant/sessions', (c) => {
    may(c);
    const g = named(c.body);
    const by = c.body.anyway === true ? [] : countedBy(db, g.id);
    if (by.length) throw new HttpError(409, `${[...new Set(by.map((a) => a.label))].join(' and ')} already counts your hours in ${g.title}. Logging the same play would count it twice.`, { code: 'already_counted' });
    return pass(c, 'POST', '/api/v1/sessions', { game_id: g.id, minutes: c.body.minutes, ended_at: c.body.ended_at, note: c.body.note });
  }, { summary: 'Log play by hand', body: '{ game_id | game (its name), minutes, ended_at?, note?, anyway? }', returns: 'as POST /sessions' });
  r.patch('/api/v1/homeassistant/games', (c) => {
    may(c);
    const g = named(c.body);
    const change = {};
    if (c.body.status != null) {
      if (!STATUSES.includes(c.body.status)) throw new HttpError(400, `status must be one of ${STATUSES.join(', ')}`);
      change.status = c.body.status;
    }
    if (c.body.rating != null) {
      const raw = c.body.rating;
      const n = typeof raw === 'string' && /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw.trim()) ? Number(raw) : raw;
      if (!Number.isFinite(n) || n < 0 || n > 10) throw new HttpError(400, 'rating must be a number from 0 to 10');
      change.rating = n;
    }
    if (!Object.keys(change).length) throw new HttpError(400, 'status or rating is required');
    pass(c, 'PATCH', `/api/v1/games/${g.id}`, change);
    return { ok: true, game_id: g.id, title: g.title, ...change };
  }, { summary: 'Set a game’s status or rating', body: `{ game_id | game (its name), status?: ${STATUSES.join('|')}, rating?: 0 to 10 }`, returns: '{ ok, game_id, title, status?, rating? }' });
}
