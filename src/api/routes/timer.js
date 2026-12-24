// The play timer: one at a time, kept by the server so any device can start or stop it.
import { tx } from '../../db.js';
import { HttpError, recordId, toInt, fmtMinutes } from '../../util.js';
import { timerState, startTimer, pauseTimer, resumeTimer, discardTimer, timedPlay, finishTimer, countedBy } from '../../services/timer.js';
import { checkSelectedGame, timeField } from './common.js';
import { prepareSession } from './sessions.js';

const STATE = '{ running: false } | { running: true, id, paused, started_at, seconds (played so far, without pauses), forgotten (over 12 hours), game: { id, title, cover_url, created_at } | null (deleted since), title }';
const ID = 'id: the timer you mean (from GET /timer): refused with 409 when it was stopped or replaced since';

export function register(r, app, ctx) {
  const { db, dry, fix, gameTitle, FIX_Q, FIX_RET } = ctx;
  // (Home Assistant and the like show the timer as it runs)
  const told = (out) => { app.reporting?.presence(); return out; };
  const idOf = (c) => c.body?.id ?? c.query.id ?? null;

  r.get('/api/v1/timer', () => timerState(db), { summary: 'The play timer that is running, if any', returns: STATE });

  r.post('/api/v1/timer/start', (c) => told(tx(db, () => {
    const gameId = recordId(c.body?.game_id);
    const game = gameId && db.prepare('SELECT id, title, created_at FROM games WHERE id = ?').get(gameId);
    if (!game) throw new HttpError(400, 'Valid game_id is required');
    checkSelectedGame(db, gameId, c.body.expected_game);
    const now = Date.now();
    const startedAt = timeField(c.body, 'started_at');
    const by = c.body.anyway === true ? [] : countedBy(db, gameId);
    if (by.length && !timerState(db, now).running) {
      const err = new HttpError(409, `${[...new Set(by.map((a) => a.label))].join(' and ')} already counts your hours in ${game.title}. Timing the same play would count it twice.`);
      err.body = { code: 'already_counted', counted_by: by };
      throw err;
    }
    const out = startTimer(db, game, { startedAt, now });
    // (a game that is not out yet is refused now, not when hours are waiting to be saved)
    prepareSession(ctx, { game_id: gameId, minutes: 1, started_at: out.started_at - 60_000, ended_at: out.started_at }, now);
    return out;
  })), {
    summary: 'Start the play timer on a game. 409 timer_running when one is running, 409 already_counted when a linked account already counts the game’s hours (send anyway: true to time it all the same)',
    body: '{ game_id, expected_game?: { title, created_at? }, started_at? (up to 12 hours ago), anyway? }', returns: STATE,
  });
  r.post('/api/v1/timer/pause', (c) => told(tx(db, () => pauseTimer(db, idOf(c)))), { summary: 'Pause the play timer', body: `{ id? } ${ID}`, returns: STATE });
  r.post('/api/v1/timer/resume', (c) => told(tx(db, () => resumeTimer(db, idOf(c)))), { summary: 'Carry on after a pause', body: `{ id? } ${ID}`, returns: STATE });

  r.post('/api/v1/timer/stop', (c) => {
    const b = c.body || {};
    const now = Date.now();
    const minutes = b.minutes == null ? null : toInt(b.minutes) ?? NaN;
    const play = timedPlay(db, { id: idOf(c), minutes, now });
    if (play.minutes == null) {
      if (!dry(c)) { finishTimer(db); told(); }
      return { saved: false, reason: 'short', session: null };
    }
    // the timer's game, or the one you name when that was deleted
    const gameId = b.game_id != null ? recordId(b.game_id) : play.game?.id;
    if (!gameId) {
      const err = new HttpError(409, `${play.timer.title} is no longer in your library. Choose the game this time belongs to.`);
      err.body = { code: 'timer_game_gone', timer: timerState(db, now) };
      throw err;
    }
    const row = prepareSession(ctx, { game_id: gameId, expected_game: b.expected_game, minutes: play.minutes, started_at: play.started_at, ended_at: play.ended_at, note: b.note, status: b.status }, now);
    return fix(c, { kind: 'log_session', label: `Logged ${fmtMinutes(row.minutes)} of ${gameTitle(gameId)}`, scope: { games: [gameId] } }, () => {
      const sessionId = row.save();
      finishTimer(db);
      told();
      return sessionId;
    }, (sessionId, change) => ({ saved: true, session: { id: sessionId, game_id: gameId, title: gameTitle(gameId), minutes: row.minutes, started_at: row.started, ended_at: row.ended }, change }));
  }, {
    summary: 'Stop the play timer and save its time as a session. Under a minute saves nothing. A timer over 12 hours needs minutes (409 timer_forgotten)',
    body: `{ id?, minutes? (how long you really played), game_id? (another game than the timer’s), expected_game?, note?, status? } ${ID}`, query: FIX_Q,
    returns: `{ saved, reason? ("short"), session: { id, game_id, title, minutes, started_at, ended_at } | null }.${FIX_RET}`,
  });
  r.delete('/api/v1/timer', (c) => told(tx(db, () => discardTimer(db, idOf(c)))), { summary: 'Throw the timer away: nothing is saved', query: { id: ID }, returns: '{ ok }' });
}
