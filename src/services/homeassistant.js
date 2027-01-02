// What Home Assistant gets from Vestigo, and what it may ask for (api/routes/homeassistant.js).
//
// One picture of now (homeState), the same whether it is pushed to the integration's private link
// (reporting/homeassistant.js, also from the iPhone) or read by it. News is sent as a list of the last
// few days, each piece under a name that never changes: the integration tells each once, so a push
// that is lost or repeated neither loses news nor tells it twice. A game you hid is never named.
import { createHash, randomBytes } from 'node:crypto';
import { providers } from '../providers/index.js';
import { HttpError, recordId } from '../util.js';
import { roundedDays } from './chart-minutes.js';
import { newsSince, signInEnds } from './alerts.js';
import { finishForecast, backlogReality } from './forecast.js';
import { homeGlance, widgetCover } from './glance.js';
import { consoleKey, PLAYED_ON } from './playedon.js';
import { addDays, startOfDay, computeStreaks, dailyTotals, dayKey, lifetime, memo, streakDays, unmemoized } from './stats.js';
import { finishedIn } from './statusdates.js';
import { timerSince, timerState } from './timer.js';
import { normalizeTitle } from './titles.js';
import { span, upcomingReleases } from './upcoming.js';

const MIN = 60_000;
const DAY = 86_400_000;
export const BELIEVED = 25 * 60; // seconds a "playing" stands without being repeated
const NEWS_DAYS = 3;             // how long a piece of news is repeated (a Home Assistant that was off)
const NEWS_MOST = 60;

const iso = (t) => new Date(t).toISOString();
const OWN = { manual: 'Added by hand', custom: 'Imported' };
const label = (platform) => OWN[platform] || providers[platform]?.label || PLAYED_ON[platform] || platform;
const parse = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };

// ---------- what is kept: the switch, and console play waiting for its game ----------

const KEY = 'homeassistant';
/** { changes (may Home Assistant change anything), link: { at, name, version } | null, plays: [] } */
export function homeSettings(db) {
  const v = parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY)?.value);
  return { changes: v.changes === true, link: v.link || null, plays: Array.isArray(v.plays) ? v.plays : [] };
}
// (no cached answer reads it, so a write keeps them all)
export function saveHome(db, patch) {
  const next = { ...homeSettings(db), ...patch };
  unmemoized(db, db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(next)));
  return next;
}

/** One of its keys ended: what is sent goes to the Home Assistant that key belongs to, so that ends too. */
export function endHomeKey(db, reporting, id) {
  const ended = db.prepare("DELETE FROM api_tokens WHERE id = ? AND scope = 'home'").run(id).changes;
  if (!ended) return false;
  const last = !db.prepare("SELECT 1 FROM api_tokens WHERE scope = 'home'").get();
  const { link } = homeSettings(db);
  const unlink = link && (link.key === id || last);
  if (unlink) reporting.remove('homeassistant', { disconnect: true });
  if (unlink || last) saveHome(db, { ...(unlink && { link: null }), ...(last && { changes: false }) });
  return true;
}

// ---------- the picture ----------

/** Unlocks of the last days, newest first, of games that are not hidden. */
function unlocks(db, since, now) {
  return db.prepare(`SELECT a.ach_id, a.name, a.description, a.unlocked_at, a.rarity, a.points, a.grade, a.icon_url, e.platform, e.ext_id, e.account_id, g.id game_id, g.title, g.cover_url, m.cover_image
    FROM achievements a JOIN entries e ON e.id = a.entry_id JOIN games g ON g.id = e.game_id LEFT JOIN game_meta m ON m.game_id = g.id
    WHERE a.unlocked = 1 AND a.unlocked_at >= ? AND a.unlocked_at <= ? AND e.excluded = 0 AND g.hidden = 0 ORDER BY a.unlocked_at DESC LIMIT ?`).all(since, now, NEWS_MOST);
}

/** What happened lately: [{ id, type, at, title?, ... }], oldest first. */
export function homeNews(db, now = Date.now()) {
  return memo(db, `home-news:${dayKey(now)}:${Math.floor(now / (10 * MIN))}`, () => {
    const since = now - NEWS_DAYS * DAY;
    const cover = db.prepare('SELECT g.title, g.created_at, g.hidden, g.cover_url, m.cover_image FROM games g LEFT JOIN game_meta m ON m.game_id = g.id WHERE g.id = ?');
    const game = (id) => { const g = cover.get(id); return g && !g.hidden ? { title: g.title, cover: widgetCover(g.cover_url, g.cover_image), born: g.created_at } : null; };
    const noon = (day) => new Date(`${day}T12:00:00`).getTime();
    const out = unlocks(db, since, now).map((a) => ({
      // (whose copy it is belongs to it: two accounts can earn the same trophy, and both are news)
      id: `trophy:${a.platform}:${a.account_id ?? ''}:${a.ext_id}:${a.ach_id}`, type: 'trophy', at: iso(a.unlocked_at), title: a.title, game_id: a.game_id, cover: widgetCover(a.cover_url, a.cover_image),
      name: a.name || null, description: a.description || null, platform: label(a.platform), rarity: a.rarity ?? null, points: a.points ?? null, grade: a.grade || null,
      icon: a.icon_url?.startsWith('https://') ? a.icon_url : null,
    }));
    for (const f of finishedIn(db, dayKey(since), dayKey(now))) {
      const g = game(f.game_id);
      if (!g || f.on.length !== 10) continue;
      out.push({ id: `finished:${f.game_id}@${g.born}:${f.kind}:${f.on}`, type: 'finished', at: iso(Math.min(now, noon(f.on))), title: g.title, game_id: f.game_id, cover: g.cover, how: f.kind });
    }
    for (const n of newsSince(db, since, now)) {
      if (n.type === 'milestone') out.push({ id: n.key, type: 'milestone', at: iso(Math.min(now, noon(n.day))), title: null, text: n.text.replace(/^Milestone: /, '') });
    }
    const [today, tomorrow] = [dayKey(now), dayKey(noon(dayKey(now)) + DAY)];
    for (const r of upcomingReleases(db, now).releases) {
      if (r.on !== today && r.on !== tomorrow) continue;
      out.push({ id: `release:${normalizeTitle(r.title)}:${r.on}:${r.on === today ? 'day' : 'eve'}`, type: r.on === today ? 'release_today' : 'release_tomorrow', at: iso(Math.min(now, noon(today))), title: r.title, on: r.on, url: r.url || null });
    }
    return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(-NEWS_MOST);
  });
}

/**
 * The game played last (of those on that day, the one played longest over all), of those not hidden. Asked for with every
 * picture, every minute or so: the day comes from the end of the index, and only that day's games are added up.
 */
function lastPlayed(db) {
  const day = db.prepare(`SELECT p.day FROM play_days p CROSS JOIN games g ON g.id = p.game_id
    WHERE p.excluded = 0 AND p.estimated = 0 AND g.hidden = 0 ORDER BY p.day DESC LIMIT 1`).get()?.day;
  if (!day) return null;
  return { day, ...db.prepare(`SELECT g.id, g.title, g.cover_url, m.cover_image FROM games g LEFT JOIN game_meta m ON m.game_id = g.id
    WHERE g.hidden = 0 AND g.id IN (SELECT game_id FROM play_days WHERE excluded = 0 AND estimated = 0 AND day = ?)
    ORDER BY (SELECT SUM(p.minutes) FROM play_days p WHERE p.game_id = g.id AND p.excluded = 0 AND p.estimated = 0) DESC, g.id LIMIT 1`).get(day) };
}

/** The figures that change only with the library or the day. */
function figures(db, weekStartsOn, now) {
  const today = dayKey(now);
  return memo(db, `home-figures:${today}:${weekStartsOn}`, () => {
    const g = homeGlance(db, { weekStartsOn, now });
    const from = dayKey(addDays(now, -6));
    const week = new Map(db.prepare('SELECT platform, SUM(minutes) m FROM play_days WHERE excluded = 0 AND estimated = 0 AND day >= ? AND day <= ? GROUP BY platform').all(from, today).map((r) => [r.platform, r.m]));
    const all = db.prepare('SELECT platform, SUM(playtime_min) m FROM entries WHERE excluded = 0 GROUP BY platform HAVING m > 0 ORDER BY m DESC').all();
    const b = backlogReality(db, { now });
    const next = upcomingReleases(db, now).releases.find((r) => !r.out);
    const day0 = startOfDay(addDays(now, -6));
    const trophies = db.prepare(`SELECT COUNT(*) n FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE a.unlocked = 1 AND a.unlocked_at >= ? AND a.unlocked_at < ? AND e.excluded = 0`).get(day0, startOfDay(addDays(now, 1))).n;
    return {
      year_minutes: Math.round(g.year.minutes || 0), finished_this_year: g.year.finished, trophies_week: trophies,
      up_next: g.up_next ? { game_id: g.up_next.game_id, title: g.up_next.title, reason: g.up_next.reason, cover: g.up_next.cover } : null,
      next_release: next ? { title: next.title, on: span(next.on).first, exact: next.precision === 'day', about: next.date_text, url: next.url || null } : null,
      backlog: { games: b.games, minutes: b.remaining_minutes },
      platforms: all.map((r) => ({ id: r.platform, label: label(r.platform), week_minutes: Math.round(week.get(r.platform) || 0), total_minutes: Math.round(r.m) })),
    };
  });
}

/** The accounts and whether each still syncs, so a sign-in that ended is seen where you look. */
function accounts(db) {
  // Most providers have no sign-in expiry. Avoid copying their entire sync history into each snapshot.
  const date = t => Number.isFinite(t) && t > 0 && t <= 8.64e15 ? iso(t) : null;
  return db.prepare(`SELECT id, platform, name, last_status, last_sync_at,
    CASE WHEN instr(state, 'refresh_expires_at') THEN state END AS state
    FROM accounts WHERE enabled = 1 ORDER BY id`).all()
    .filter((a) => !providers[a.platform]?.push).map((a) => {
      const ends = a.state ? signInEnds({ state: parse(a.state) }) : null;
      return { id: a.id, platform: label(a.platform), name: a.name, ok: a.last_status !== 'error', last_sync: date(a.last_sync_at), sign_in_ends: date(ends) };
    });
}

/**
 * The whole picture. Integration 0.1.0 reads the first part and passes over the rest.
 * @param {any} db
 * @param {{ playing?: any[], from?: string, weekStartsOn?: number, id?: string | null, version?: string | null, now?: number }} [opts]
 */
export function homeState(db, { playing = [], from = 'server', weekStartsOn = 1, id = null, version = null, now = Date.now() } = {}) {
  const game = db.prepare('SELECT g.hidden, g.cover_url, m.cover_image FROM games g LEFT JOIN game_meta m ON m.game_id = g.id WHERE g.id = ?');
  const picture = (g) => (g ? widgetCover(g.cover_url, g.cover_image) : null);
  const forecast = (gameId) => { const f = gameId == null ? null : finishForecast(db, gameId, { now }); return f?.available ? { percent: f.percent, remaining_minutes: f.remaining_minutes, text: f.text } : null; };
  // a game added by hand is played on the console it says, or on none that is known
  const console = db.prepare("SELECT json_extract(meta, '$.played_on') name FROM entries WHERE game_id = ? AND platform = ? AND json_valid(meta) ORDER BY last_played_at DESC LIMIT 1");
  const where = (p) => (OWN[p.platform] ? (p.game_id == null ? null : console.get(p.game_id, p.platform)?.name || null) : label(p.platform));
  const on = [];
  for (const p of playing) {
    // Integration 1.0 rejects the entire snapshot beyond 20 visible items.
    if (on.length === 20) break;
    const g = p.game_id == null ? null : game.get(p.game_id);
    if (g?.hidden) continue; // hidden games are nobody else's business
    // The same game can be on for two people. Its library ID and display
    // title can change on first import. Keep the provider ID off the wire.
    const player = p.source !== 'timer' && p.account_id != null ? {
      account_id: p.account_id,
      session_key: createHash('sha256').update(JSON.stringify([p.account_id, p.ext_id ?? p.game_id ?? p.title, p.started_at])).digest('hex').slice(0, 32),
    } : {};
    on.push({ ...player, title: p.title, platform: where(p), platform_id: p.platform, since: iso(p.started_at), cover: picture(g), game_id: p.game_id ?? null, timer: p.source === 'timer', forecast: forecast(p.game_id) });
  }
  const t = timerState(db, now);
  const tg = t.running && t.game ? game.get(t.game.id) : null;
  const g = homeGlance(db, { weekStartsOn, now });
  const last = lastPlayed(db);
  const streak = computeStreaks(streakDays(db), now);
  const home = homeSettings(db);
  return {
    v: 1, from, day: dayKey(now),
    playing: on, playing_seconds: BELIEVED,
    today_minutes: g.today.minutes, week_minutes: g.week.minutes, usual_week_minutes: g.week.usual_minutes,
    total_minutes: Math.round(lifetime(db).total_minutes), streak_days: streak.current,
    last_played: last ? { title: last.title, day: last.day, game_id: last.id, cover: picture(last) } : null,
    // from here on: integration 1.0
    id, version, changes: from === 'server' && home.changes,
    timer: tg && !tg.hidden ? { id: t.id, title: t.game.title, game_id: t.game.id, cover: picture(tg), paused: t.paused, since: t.paused ? null : iso(timerSince(db)), minutes: t.paused ? Math.floor(t.seconds / 60) : null, forgotten: t.forgotten } : null,
    longest_streak: streak.longest, streak_kept: (streakDays(db).get(dayKey(now)) || 0) >= 1,
    ...figures(db, weekStartsOn, now),
    accounts: accounts(db), plays: waitingPlays(db, now), news: homeNews(db, now),
  };
}

// ---------- what it reads ----------

/** Tracked minutes a day since a day, oldest first: what Home Assistant's own long-term graphs are filled with. */
export function trackedDays(db, since = null) {
  // Round before filtering so polling since a day agrees with a full export.
  const days = [...dailyTotals(db)].filter(([, m]) => m > 0).sort(([a], [b]) => (a < b ? -1 : 1));
  return roundedDays(days).filter(({ day }) => !since || day >= since);
}

/** Releases, and the sessions known to their time, between two moments. */
export function homeCalendar(db, { from, to, sessions = false, now = Date.now() }) {
  const releases = upcomingReleases(db, now).releases.filter((r) => r.precision === 'day' && r.on >= dayKey(from) && r.on <= dayKey(to))
    .map((r) => ({ id: `release:${normalizeTitle(r.title)}`, title: r.title, on: r.on, url: r.url || null }));
  const played = !sessions ? [] : db.prepare(`SELECT s.id, s.minutes, s.started_at, s.ended_at, e.platform, g.title FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id
    WHERE s.kind = 'play' AND s.minutes > 0 AND e.excluded = 0 AND g.hidden = 0 AND s.started_at IS NOT NULL AND s.ended_at > s.started_at AND s.ended_at >= ? AND s.started_at <= ? ORDER BY s.started_at LIMIT 2000`).all(from, to)
    .map((s) => ({ id: `session:${s.id}`, title: s.title, start: iso(s.started_at), end: iso(s.ended_at), minutes: s.minutes, platform: label(s.platform) }));
  return { releases, sessions: played };
}

/** Games by name, the closest first: what a spoken or typed title stands for. */
export function findGames(db, q, limit = 8) {
  const want = normalizeTitle(q);
  if (!want) return [];
  const words = want.split(' ').filter(Boolean);
  const rows = db.prepare(`SELECT g.id, g.title, g.norm_title, g.status, g.rating, g.cover_url, m.cover_image, COALESCE(SUM(CASE WHEN e.excluded = 0 THEN e.playtime_min END), 0) minutes,
      MAX(CASE WHEN e.excluded = 0 THEN e.last_played_at END) last_played, GROUP_CONCAT(DISTINCT e.platform) platforms
    FROM games g LEFT JOIN entries e ON e.game_id = g.id LEFT JOIN game_meta m ON m.game_id = g.id
    WHERE g.hidden = 0 AND ${words.map(() => "instr(g.norm_title, ?) > 0").join(' AND ')} GROUP BY g.id`).all(...words);
  const rank = (r) => (r.norm_title === want ? 0 : r.norm_title.startsWith(`${want} `) ? 1 : ` ${r.norm_title} `.includes(` ${want} `) ? 2 : 3);
  return rows.sort((a, b) => rank(a) - rank(b) || (b.last_played || 0) - (a.last_played || 0) || b.minutes - a.minutes).slice(0, limit)
    .map((r) => ({ game_id: r.id, title: r.title, exact: r.norm_title === want, status: r.status === 'unset' ? null : r.status, rating: r.rating ?? null, minutes: Math.round(r.minutes),
      last_played: r.last_played ? iso(r.last_played) : null, platforms: (r.platforms || '').split(',').filter(Boolean).map(label), cover: widgetCover(r.cover_url, r.cover_image) }));
}

/** A game Home Assistant may name: hidden ones are answered as if they were not there (`all`: you, in the app). */
export function visibleGame(db, id, all = false) {
  const g = Number.isSafeInteger(id) && id > 0 ? db.prepare(`SELECT id, title, created_at FROM games WHERE id = ?${all ? '' : ' AND hidden = 0'}`).get(id) : null;
  if (!g) throw new HttpError(404, 'Game not found');
  return g;
}

/** A game by number, or by the name someone said: one answer or a question, never a guess between two. */
export function gameNamed(db, b) {
  if (b?.game_id != null) return visibleGame(db, recordId(b.game_id));
  if (typeof b?.game !== 'string' || !b.game.trim()) throw new HttpError(400, 'game or game_id is required');
  const found = findGames(db, b.game.slice(0, 200), 5);
  if (!found.length) throw new HttpError(404, `No game called “${b.game.trim().slice(0, 80)}” is in your library.`, { code: 'game_unknown' });
  if (found.length > 1 && !(found[0].exact && !found[1].exact)) {
    throw new HttpError(409, `Several games match “${b.game.trim().slice(0, 80)}”: ${found.map((g) => g.title).join(', ')}.`, { code: 'game_unclear', games: found.map(({ game_id, title }) => ({ game_id, title })) });
  }
  return visibleGame(db, found[0].game_id);
}

// ---------- a console Home Assistant saw on, with no account to say what was played ----------

const SHORTEST = 5 * MIN;       // less was no play: a menu, an update, a switch tried
const LONGEST = 12 * 60 * MIN;  // more was left on
const KEPT = 30 * DAY;
const MOST = 30;

/**
 * A device went on or off. Off closes what on began and leaves a question: which game? Nothing counts
 * until it is answered. A play you already timed or logged over the same hours is not asked about.
 */
export function deviceChanged(db, { device, name, console: on, state, at }, now = Date.now()) {
  if (typeof device !== 'string' || !device.trim() || device.length > 255) throw new HttpError(400, 'device is required');
  if (state !== 'on' && state !== 'off') throw new HttpError(400, 'state must be on or off');
  const stamp = at == null ? now : typeof at === 'number' ? at : typeof at === 'string' ? Date.parse(at) : NaN;
  if (!Number.isFinite(stamp) || stamp > now + 5 * MIN || stamp < now - 10 * DAY) throw new HttpError(400, 'at must be a time in the last ten days');
  const t = Math.min(stamp, now); // apply duration rules to the time we actually keep
  const plays = homeSettings(db).plays.filter((p) => p.started_at > now - KEPT);
  const open = plays.find((p) => p.device === device && p.ended_at == null);
  if (state === 'on') {
    // The device may resend both edges before the first question is answered.
    if (plays.some((p) => p.device === device && p.started_at === t)) return { ok: true, play: null };
    if (open) {
      if (t - open.started_at <= LONGEST) return { ok: true, play: null };
      // The earlier power-off never arrived and that span already exceeds
      // the limit for a play. Let the new power-on start a fresh one.
      plays.splice(plays.indexOf(open), 1);
    }
    plays.push({ id: randomBytes(6).toString('hex'), device, name: String(name || 'A console').slice(0, 80), console: consoleKey(on || name), started_at: t, ended_at: null });
    saveHome(db, { plays: plays.slice(-MOST) });
    return { ok: true, play: null };
  }
  if (!open || t < open.started_at) return { ok: true, play: null };
  const long = t - open.started_at;
  if (long < SHORTEST || long > LONGEST || loggedOver(db, open.started_at, t)) {
    saveHome(db, { plays: plays.filter((p) => p !== open) });
    return { ok: true, play: null, dropped: long < SHORTEST ? 'short' : long > LONGEST ? 'long' : 'logged' };
  }
  open.ended_at = t;
  saveHome(db, { plays });
  return { ok: true, play: waitingPlays(db, now).find((p) => p.id === open.id) || null };
}

/** Play timed or logged by hand over at least half of a stretch. */
export function loggedOver(db, from, to) {
  const rows = db.prepare(`SELECT s.started_at a, s.ended_at b, s.minutes FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE s.source = 'manual' AND s.kind = 'play' AND e.excluded = 0 AND s.started_at < ? AND s.ended_at > ?
    ORDER BY s.started_at`).all(to, from);
  // Count overlapping spans once. A paused timer can cover an hour on the
  // clock but contain only a few minutes of actual play.
  let total = 0;
  let start = from; let end = from; let played = 0;
  for (const r of rows) {
    const a = Math.max(from, r.a); const b = Math.min(to, r.b);
    if (b <= a) continue;
    if (a > end) {
      total += Math.min(end - start, played);
      start = a;
      played = 0;
    }
    end = Math.max(end, b);
    played += Math.min(b - a, r.minutes * MIN);
  }
  return total + Math.min(end - start, played) >= (to - from) / 2;
}

/** The questions still open, each with the games it most likely was: last played on that console by hand. */
export function waitingPlays(db, now = Date.now()) {
  const list = homeSettings(db).plays.filter((p) => p.ended_at != null && p.started_at > now - KEPT);
  if (!list.length) return [];
  const games = db.prepare(`SELECT g.id game_id, g.title, e.platform, json_extract(CASE WHEN json_valid(e.meta) THEN e.meta END, '$.played_on') played_on, MAX(COALESCE(e.last_played_at, 0)) last
    FROM entries e JOIN games g ON g.id = e.game_id WHERE e.account_id IS NULL AND e.excluded = 0 AND g.hidden = 0 AND g.status != 'wishlist' GROUP BY g.id ORDER BY last DESC`).all()
    .map((g) => ({ ...g, console: consoleKey(g.played_on || g.platform) }));
  return list.map((p) => ({
    id: p.id, name: p.name, console: p.console ? PLAYED_ON[p.console] : null, start: iso(p.started_at), end: iso(p.ended_at), minutes: Math.round((p.ended_at - p.started_at) / MIN),
    games: games.filter((g) => p.console && g.console === p.console).slice(0, 4).map(({ game_id, title }) => ({ game_id, title })),
  }));
}

export function waitingPlay(db, id) {
  const p = homeSettings(db).plays.find((x) => x.id === id && x.ended_at != null);
  if (!p) throw new HttpError(404, 'That play was already answered');
  return p;
}
export const forgetPlay = (db, id) => { saveHome(db, { plays: homeSettings(db).plays.filter((p) => p.id !== id) }); };
