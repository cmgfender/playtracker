// Your public GameTrack profile, read by its username (gametrack.app/developers): the games you finished
// there, with their dates and ratings, and the ones you are playing. No key and no sign-in; a private
// profile answers like one that doesn't exist. It is read about once an hour and after a sync.
//
//  - Only details come in, never hours or games: the profile says no platform a game's hours belong to.
//    A game Vestigo doesn't have is named, and the export's ZIP (gametrack.js) brings those
//  - A status, a date and a rating fill in only where there is none, by the ZIP's own rules: a game you are
//    playing here moves on when it was finished in GameTrack since, and was not played after that
//  - Each finish and rating is taken once. What you change or clear in Vestigo afterwards stays so, and a
//    rating changed in GameTrack comes along only while the one here is still GameTrack's
//  - The profile doesn't say whether a finish was the story or everything: it counts as beaten
//  - A game's start is not taken: GameTrack gives the day it was added where it has none
//  - A profile can go on listing games you stopped long ago, even ones the app itself has as abandoned:
//    one becomes Playing here only when it was started there, or played here, in the last PLAYING_DAYS
import { tx, libraryLease } from '../db.js';
import { httpJson, ProviderError } from '../providers/http.js';
import { unmemoized } from './stats.js';
import { gameTrackName } from './settings.js';
import { statusWriters, profileKey, dayIn, t } from './gametrack.js';
import { lastPlayOf, PLAYING_DAYS } from './status.js';
import { fillDates } from './statusdates.js';
import { normalizeTitle } from './titles.js';
import { HttpError } from '../util.js';

const MIN = 60_000;
const API = 'https://gametrack.app/api/v1/users';
const EVERY = 60 * MIN;
const AFTER_SYNC = 15 * MIN; // (GameTrack keeps an answer for five minutes)
const LIMIT = 50; // the most it lists
const TOGETHER = 5; // more finishes than this in one minute were stamped in bulk: no dates of play
const NAMED = 5;

/** The games of one of its lists that can be read. */
function gamesIn(data, list) {
  if (!Array.isArray(data?.[list])) throw new HttpError(502, 'gametrack.app answered in a way Vestigo doesn’t know. Try again later.');
  return data[list].filter((g) => g && typeof g === 'object' && typeof g.title === 'string' && g.title.trim()).map((g) => ({
    igdb: Number.isInteger(g.igdb_id) && g.igdb_id > 0 ? g.igdb_id : null,
    title: g.title.trim(),
    year: Number.isInteger(g.release_year) ? g.release_year : null,
    finished: t(g.finished_at),
    started: t(g.started_at),
    rating: Number(g.rating) > 0 ? Math.min(10, Number(g.rating)) : null,
  }));
}

const keyOf = (game) => profileKey(game.igdb, game.title);

/** Finds a profile's game here: by its IGDB entry, else the one game of its title that is no other release. */
function finder(db) {
  const byIgdb = db.prepare('SELECT g.id, g.hidden FROM games g JOIN game_meta m ON m.game_id = g.id WHERE m.igdb_id = ?');
  const byTitle = db.prepare('SELECT g.id, g.hidden, m.release_date FROM games g LEFT JOIN game_meta m ON m.game_id = g.id WHERE g.norm_title = ?');
  return (game) => {
    const same = game.igdb ? byIgdb.all(game.igdb) : [];
    if (same.length) return same;
    const named = byTitle.all(normalizeTitle(game.title))
      .filter((g) => !game.year || !g.release_date || Math.abs(new Date(g.release_date).getUTCFullYear() - game.year) <= 1);
    return named.length === 1 ? named : [];
  };
}


/**
 * Takes what is new on a profile into the library. seen: what was taken before, { game: { f, r, p, s } }
 * (its finish, its rating, that it was being played; s: Beaten here came from it). Returns the counts, and seen as it is now.
 */
export function takeProfile(db, { finished, playing }, { seen = {}, now = Date.now() } = {}) {
  const res = { games: 0, statuses: 0, dates: 0, ratings: 0, titles: [], missing: 0, missing_titles: [] };
  const next = Object.fromEntries(Object.entries(seen).map(([key, had]) => [key, { ...had }]));
  const find = finder(db);
  const { setStatus, moveStatus, finishedSince } = statusWriters(db);
  const gameOf = db.prepare('SELECT id, title, status, rating, created_at, beaten_on, completed_on, dropped_on FROM games WHERE id = ?');
  const held = db.prepare('SELECT 1 FROM entries WHERE game_id = ? LIMIT 1');
  const setRating = db.prepare('UPDATE games SET rating = ?, updated_at = ? WHERE id = ? AND rating IS ?');
  const minute = (g) => Math.floor(g.finished / MIN);
  const together = new Map();
  for (const g of finished) if (g.finished) together.set(minute(g), (together.get(minute(g)) || 0) + 1);

  const finish = (game, cur, before, had) => {
    const day = together.get(minute(game)) > TOGETHER ? null : dayIn(game.finished);
    // (finished once more since the last look: the date here is the earlier finish's, and says nothing about this one)
    const again = before.f && game.finished > before.f;
    const since = finishedSince(again ? { ...cur, beaten_on: null, completed_on: null, dropped_on: null } : cur, day);
    const moved = setStatus.run('beaten', now, cur.id, 'beaten').changes || (since ? moveStatus.run('beaten', now, cur.id).changes : 0);
    if (moved) had.s = 1;
    res.statuses += moved;
    // (a game you call Completed was finished in full; one you dropped here keeps no finish)
    const { status } = gameOf.get(cur.id);
    const col = status === 'dropped' ? null : status !== 'completed' ? 'beaten_on' : cur.beaten_on ? null : 'completed_on';
    const filled = day && col ? fillDates(db, cur.id, { [col]: day }, { now }) : 0;
    res.dates += filled;
    return moved + filled;
  };
  const rate = (game, cur, before) => {
    // (empty here, or once taken, still the one GameTrack gave: a rating you cleared stays cleared)
    const changed = setRating.run(game.rating, now, cur.id, before.r ?? null).changes;
    res.ratings += changed;
    return changed;
  };
  const play = (game, cur) => {
    if (now - Math.max(game.started || 0, lastPlayOf(db, cur.id) || 0) > PLAYING_DAYS * 24 * EVERY) return 0;
    const taken = setStatus.run('playing', now, cur.id, 'playing').changes;
    res.statuses += taken;
    return taken;
  };

  const changed = new Map();
  /** The copies here of a game on the profile, each with what `apply` changed on it noted. */
  const take = (game, apply) => {
    const here = find(game);
    if (!here.length) {
      res.missing++;
      if (res.missing_titles.length < NAMED) res.missing_titles.push(game.title);
      return;
    }
    const had = next[keyOf(game)] ??= {};
    const before = { ...had };
    for (const { id, hidden } of here) {
      const cur = gameOf.get(id);
      if (apply(cur, before, had) && !hidden) changed.set(id, cur.title);
    }
  };
  const listed = new Set();
  for (const game of finished) {
    // (a game finished twice counts by its newest finish, which comes first)
    if (listed.has(keyOf(game))) continue;
    listed.add(keyOf(game));
    take(game, (cur, before, had) => {
      let n = 0;
      if (game.finished && before.f !== game.finished) { n += finish(game, cur, before, had); had.f = game.finished; }
      if (game.rating && before.r !== game.rating) { n += rate(game, cur, before); had.r = game.rating; }
      return n;
    });
  }
  const live = new Set(playing.map(keyOf));
  // (stopped, and started again later, is playing anew)
  for (const [key, had] of Object.entries(next)) if (had.p && !live.has(key)) delete had.p;
  for (const game of playing) {
    if (listed.has(keyOf(game))) continue; // (played again after a finish: the finish is what is known for certain)
    take(game, (cur, before, had) => {
      // (a wish with no copy here: nothing says you have it yet)
      if (before.p || (cur.status === 'wishlist' && !held.get(cur.id))) return 0;
      const taken = play(game, cur);
      if (taken || cur.status !== 'unset') had.p = 1; // (an old one can still be played again)
      return taken;
    });
  }
  res.games = changed.size;
  res.titles = [...changed.values()].slice(0, NAMED);
  return { res, seen: next };
}

/** Reads the profile named in Settings, and keeps the library in step with it. */
export class GameTrackProfile {
  constructor({ db, settings, log, http = httpJson }) {
    this.db = db;
    this.settings = settings;
    this.log = log;
    this.http = http;
    this.busy = null;
    this.generation = 0;
    this.failures = 0;
    this.retryAt = 0;
    this.lookedAt = 0;
  }

  username() { return this.settings.get('gametrack_username') || ''; }

  /** What was taken and how the last look went, for this username only. */
  state() {
    const s = this.settings.get('gametrack_state');
    return s?.user && s.user === this.username().toLowerCase() ? s : { seen: {}, last: null };
  }

  #keep(state) {
    // (bookkeeping no page reads: noting it keeps the prepared ones)
    unmemoized(this.db, this.db.prepare("INSERT INTO settings(key, value) VALUES ('gametrack_state', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify({ user: this.username().toLowerCase(), ...state })));
    this.settings.cache = null;
  }

  status() {
    const user = this.username();
    const { last } = this.state();
    return { configured: !!user, username: user, profile_url: user ? `https://gametrack.app/user/${encodeURIComponent(user)}` : null, last, busy: !!this.busy?.current() };
  }

  async #read(user, current) {
    const get = async (path) => {
      try {
        return await this.http(`${API}/${encodeURIComponent(user)}/${path}`, { headers: { Accept: 'application/json', 'User-Agent': 'Vestigo' } }, { retries: 1 });
      } catch (err) {
        if (err?.status === 404) throw new HttpError(404, `GameTrack has no public profile named ${user}. If the name is right, your account is private: turn that off in GameTrack under Edit profile.`);
        if (err instanceof ProviderError) throw new HttpError(502, err.rateLimited ? 'GameTrack asked to slow down. Try again later.' : err.status ? 'GameTrack has a problem right now. Try again later.' : 'Could not reach gametrack.app. Check the connection and try again.');
        throw err;
      }
    };
    const finished = gamesIn(await get(`finished?limit=${LIMIT}`), 'finished');
    if (!current()) return null;
    return { finished, playing: gamesIn(await get('playing'), 'playing') };
  }

  /** What a profile would bring, with nothing changed: before its username is saved. */
  async check(raw) {
    const user = gameTrackName(raw);
    if (!user) throw new HttpError(400, 'Type your GameTrack username, such as joe');
    const generation = this.generation;
    const sameLibrary = libraryLease(this.db);
    const current = () => generation === this.generation && sameLibrary();
    const profile = await this.#read(user, current);
    if (!profile || !current()) throw new HttpError(409, 'Your library or profile changed. Check the username again.');
    const seen = user.toLowerCase() === this.username().toLowerCase() ? this.state().seen : {};
    const { res } = tx(this.db, () => takeProfile(this.db, profile, { seen }), { preview: true });
    return { username: user, finished: profile.finished.length, playing: profile.playing.length, ...res };
  }

  // Coalesce only while this exact connection owns the request. A reconnect
  // can have the same username, and a restore can reuse the same game ids.
  read() {
    if (this.busy?.current()) return this.busy.promise;
    const user = this.username();
    if (!user) return Promise.reject(new HttpError(400, 'Add your GameTrack username first'));
    const generation = this.generation;
    const sameLibrary = libraryLease(this.db);
    const current = () => generation === this.generation && sameLibrary() && this.username().toLowerCase() === user.toLowerCase();
    const job = { current };
    job.promise = this.#run(user, current).finally(() => {
      if (this.busy === job) this.busy = null;
    });
    this.busy = job;
    return job.promise;
  }

  async #run(user, mine) {
    this.lookedAt = Date.now();
    try {
      const profile = await this.#read(user, mine);
      if (!profile || !mine()) return;
      tx(this.db, () => {
        const { seen, last } = this.state();
        const got = takeProfile(this.db, profile, { seen });
        const { games, statuses, dates, ratings, titles, missing, missing_titles } = got.res;
        // (what came in last stays told while later looks find nothing new)
        const news = games ? { at: Date.now(), games, statuses, dates, ratings, titles } : last?.news ?? null;
        this.#keep({ seen: got.seen, last: { at: Date.now(), ok: true, finished: profile.finished.length, playing: profile.playing.length, missing, missing_titles, news } });
        if (games) this.log?.info(`GameTrack: details of ${games} game${games === 1 ? '' : 's'} filled in`);
      });
      this.failures = 0;
      this.retryAt = 0;
    } catch (err) {
      if (!mine()) return;
      this.failures++;
      this.retryAt = Date.now() + Math.min(12, 2 ** (this.failures - 1)) * EVERY;
      const { seen, last } = this.state();
      const error = err instanceof HttpError ? err.message : 'Something went wrong while reading GameTrack';
      this.#keep({ seen, last: { ...last, at: Date.now(), ok: false, error } });
      this.log?.warn(`Reading GameTrack failed: ${err.message}`);
      throw err;
    }
  }

  /** Another username, or none: looked at afresh. */
  changed() { this.generation++; this.busy = null; this.failures = 0; this.retryAt = 0; this.lookedAt = 0; }

  /** After a sync: what was just played may have been finished. */
  kick() { return this.tick(AFTER_SYNC); }

  async tick(every = EVERY) {
    const now = Date.now();
    // (a clock set back must not hold it off)
    const last = Math.max(this.lookedAt, this.state().last?.at || 0);
    if (!this.username() || this.busy?.current() || now < this.retryAt || (last <= now && now - last < every)) return;
    try { await this.read(); } catch { /* kept in the status, tried again later */ }
  }

  start() {
    this.timer = setInterval(() => this.tick(), 10 * MIN);
    this.timer.unref?.();
    this.first = setTimeout(() => this.tick(), MIN);
    this.first.unref?.();
  }

  stop() { clearInterval(this.timer); clearTimeout(this.first); }
}
