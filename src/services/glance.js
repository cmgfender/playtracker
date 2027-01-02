// What the iPhone widgets show, in one small answer (GET /api/v1/glance): the last 7 days, the
// streak, the next milestones, the game being played (or the one to play next) with its finish
// forecast, this week in years before, the year so far, and the games played lately (the "Pick a
// game" widget's list). A paired widget reads it with a read-only token, so everything in it is
// figures the read-only paths already show. Covers come at a widget's size, not a TV's.
import { facts, playedOnThisDay, PLAYED_MIN } from './facts.js';
import { brief, textOf } from './brief.js';
import { hiddenKinds, showsFact, showsTrophy, trimGlance } from './show.js';
import { computeStats, filter, hiddenGames, computeStreaks, streakDays, heatmap, lifetime, memo, dayKey, parseDay } from './stats.js';
import { milestones } from './milestones.js';
import { finishedIn } from './statusdates.js';
import { finishForecast } from './forecast.js';
import { suggest } from './suggest.js';
import { lookback, secure } from './showcase.js';

const IGDB = (size, id) => `https://images.igdb.com/igdb/image/upload/${size}/${id}.jpg`;
const DAY = 86_400_000;

/**
 * A cover a widget can load and decode cheaply (widgets get a few tens of MB): IGDB's 264x374, Steam's
 * 600x900, store art asked for at 300 wide, and only https.
 */
export function widgetCover(raw, igdbId = null) {
  if (raw) {
    const url = secure(String(raw));
    if (/images\.igdb\.com\/igdb\/image\/upload\/t_[a-z_0-9]+\//.test(url)) return url.replace(/\/t_[a-z_0-9]+\//, '/t_cover_big/');
    if (/^https?:\/\/(store-images\.s-microsoft\.com|images-eds(-ssl)?\.xboxlive\.com|image\.api\.playstation\.com)\//.test(url) && !/[?&]w=\d/.test(url)) {
      return `${url}${url.includes('?') ? '&' : '?'}w=300`;
    }
    if (url.startsWith('https://')) return url;
  }
  return igdbId ? IGDB('t_cover_big', igdbId) : null;
}

/** The best calendar week of the year so far (weeks start on weekStartsOn), from the heatmap's days. */
export function bestWeek(days, weekStartsOn = 1) {
  const weeks = new Map();
  for (const [day, m] of Object.entries(days)) {
    const t = parseDay(day);
    const back = (new Date(t).getDay() - weekStartsOn + 7) % 7;
    const start = dayKey(t - back * DAY);
    weeks.set(start, (weeks.get(start) || 0) + m);
  }
  let best = null;
  for (const [from, minutes] of weeks) if (minutes > 0 && (!best || minutes > best.minutes)) best = { from, minutes: Math.round(minutes) };
  return best;
}

// WidgetKit may show a saved timeline for several days before iOS grants the
// app another run. One indexed lookup, with no additional facts or forecast
// calculations. Only dated play qualifies for these offline fallback cards.
function savedWeek(db, today) {
  const dates = new Map();
  const start = new Date(parseDay(today));
  const earliest = db.prepare('SELECT MIN(day) AS first FROM play_days WHERE excluded=0 AND estimated=0').get().first;
  if (!earliest) return {};
  const out = {};
  for (let i=1;i<=7;i++) {
    const next = new Date(start);
    next.setDate(next.getDate()+i);
    const key = dayKey(next.getTime()), year = next.getFullYear();
    for (let y=Math.max(year-100,Number(earliest.slice(0,4)));y<year;y++) {
      const past = y + key.slice(4);
      if (past <= today) dates.set(past,key);
    }
  }
  if (!dates.size) return out;
  const rows = db.prepare(`SELECT p.day, p.game_id, g.title, SUM(p.minutes) minutes FROM play_days p
    JOIN games g ON g.id=p.game_id AND g.hidden=0
    WHERE p.excluded=0 AND p.estimated=0 AND p.day IN (${[...dates].map(()=>'?').join(',')})
    GROUP BY p.day,p.game_id HAVING SUM(p.minutes)>=? ORDER BY p.day DESC, SUM(p.minutes) DESC, p.game_id`)
    .all(...dates.keys(), PLAYED_MIN);
  for (const row of rows) {
    const target = dates.get(row.day);
    if (!out[target] && row.title?.trim()) out[target] = { ...row, event:'played' };
  }
  return out;
}

/** A cover at a widget's size for a game's id, or null. */
function coversOf(db) {
  const cover = db.prepare('SELECT g.cover_url, m.cover_image FROM games g LEFT JOIN game_meta m ON m.game_id = g.id WHERE g.id = ?');
  return (id) => { const c = id == null ? null : cover.get(id); return c ? widgetCover(c.cover_url, c.cover_image) : null; };
}

/** The games finished in a year, by the rule Year in review counts them by, or a widget and the page disagree. */
const finishedCount = (db, year) => new Set(finishedIn(db, `${year}-01-01`, `${year}-12-31`).map((x) => x.game_id)).size;

/** The year so far and the game to play next: what Home Assistant asks for too (homeGlance), without the slower rest. */
function yearAndNext(db, weekStartsOn, now) {
  const today = dayKey(now);
  return memo(db, `glance-year:${today}:${weekStartsOn}`, () => {
    const year = Number(today.slice(0, 4));
    const ys = computeStats(db, { range: 'year', weekStartsOn, estimates: 'exclude', now, named: true });
    const finished = finishedCount(db, year);
    let next = null;
    try {
      const pick = suggest(db, { mode: 'auto', count: 1, now }).picks?.[0];
      if (pick) next = { game_id: pick.game_id, title: pick.title, reason: pick.reasons?.[0]?.text || null };
    } catch { /* an empty library has nothing to suggest */ }
    return { year, minutes: ys.total_minutes, games: ys.games_played, finished, top: ys.top_games || [], next };
  });
}

/**
 * The year the Your year widget shows: the running one, or in January, until its first tracked play, the
 * one just over (else the widget is a zero over an empty grid). The widget names the year it is given.
 * Home Assistant's "this year" stays the running year (homeGlance).
 */
function yearShown(db, sofar, weekStartsOn, now) {
  if (sofar.minutes || new Date(now).getMonth() !== 0) return sofar;
  const year = sofar.year - 1;
  const ys = computeStats(db, { range: `year:${year}`, weekStartsOn, estimates: 'exclude', now, named: true });
  return ys.total_minutes ? { year, minutes: ys.total_minutes, games: ys.games_played, finished: finishedCount(db, year), top: ys.top_games || [] } : sofar;
}

/** The game to play next with its cover, unless it is the one in hand already. */
const upNext = (next, playingId, coverOf) => (next && next.game_id !== playingId ? { ...next, cover: coverOf(next.game_id) } : null);

/** The part of glance() Home Assistant shows, asked for after every change: { today, week, year, up_next }, the same figures. */
export function homeGlance(db, { weekStartsOn = 1, now = Date.now() } = {}) {
  const b = brief(db, { now });
  const { minutes, finished, next } = yearAndNext(db, weekStartsOn, now);
  return {
    today: { minutes: b?.today?.minutes ?? 0 },
    week: { minutes: b?.minutes ?? 0, usual_minutes: b?.usual_week_minutes ?? null },
    year: { minutes, finished },
    up_next: upNext(next, b?.games?.[0]?.game_id, coversOf(db)),
  };
}

/**
 * { generated_at, day, week, today, streak, milestones, playing, up_next, lookback, year, lifetime, games }
 * (the shape is in the route's docs). `nowPlaying` is the sync service's live presence (a list).
 */
export function glance(db, { nowPlaying = [], weekStartsOn = 1, now = Date.now(), hide = '' } = {}) {
  const hidden = hiddenKinds(hide);
  const today = dayKey(now);
  const coverOf = coversOf(db);
  const b = brief(db, { now });
  const live = nowPlaying.find((p) => p.game_id != null && !hiddenGames(db).has(p.game_id)) || null;

  // the slower parts change only with the data or the day
  const daily = memo(db, `glance:${today}:${weekStartsOn}`, () => {
    const { next, ...sofar } = yearAndNext(db, weekStartsOn, now);
    const { year, minutes, games, finished, top } = yearShown(db, sofar, weekStartsOn, now);
    const heat = heatmap(db, { year, estimates: 'exclude' });
    const ms = milestones(db, { now, limit: 1, named: true });
    const lb = lookback(db, { now });
    // Match the TV's priority. A trophy can stand on its own without inventing minutes.
    const anniversaries = facts(db, { now, weekStartsOn }).on_this_day.filter(f => f.title?.trim());
    const memories = anniversaries.length ? anniversaries : playedOnThisDay(db, { now });
    const recent = db.prepare(`SELECT p.game_id, g.title, SUM(p.minutes) m, MAX(p.day) last FROM play_days p JOIN games g ON g.id = p.game_id
      WHERE p.excluded = 0 AND g.hidden = 0 AND p.day >= ? GROUP BY p.game_id ORDER BY last DESC, m DESC LIMIT 12`).all(dayKey(now - 90 * DAY));
    const ids = recent.map((r) => r.game_id);
    const marks = ids.map(() => '?').join(',') || 'NULL';
    const total = new Map(db.prepare(`SELECT g.id, g.status, (SELECT COALESCE(SUM(e.playtime_min), 0) FROM entries e WHERE e.game_id = g.id AND e.excluded = 0) m FROM games g WHERE g.id IN (${marks})`).all(...ids).map((x) => [x.id, x]));
    const achieved = new Map(db.prepare(`SELECT e.game_id, SUM(a.unlocked) unlocked, COUNT(*) total FROM achievements a JOIN entries e ON e.id = a.entry_id
      WHERE e.excluded = 0 AND e.game_id IN (${marks}) GROUP BY e.game_id`).all(...ids).map((x) => [x.game_id, x]));
    return {
      savedWeek: savedWeek(db,today),
      memories: memories.map(({game_id, title, day, event, minutes, unlocks}) =>
        ({game_id, title, day, event, minutes, unlocks})),
      streak: (({ current, longest }) => ({ current, longest }))(computeStreaks(streakDays(db), now)),
      milestones: ms.coming.map((m) => ({ id: m.id, kind: m.kind, text: m.text, percent: m.percent, game_id: m.game_id ?? null })),
      next,
      lookback: {
        month: lb.month.name,
        years: lb.month.years.slice(0, 3).map((y) => ({ year: y.year, years_ago: y.years_ago, minutes: y.minutes, games: y.games, top: y.top[0] ? { game_id: y.top[0].game_id, title: y.top[0].title, minutes: y.top[0].minutes } : null })),
      },
      year: {
        year, minutes, games, finished,
        best_week: bestWeek(heat.days, weekStartsOn),
        days: heat.days,
        top: top.slice(0, 3).map((g) => ({ game_id: g.game_id, title: g.title, minutes: g.minutes })),
      },
      lifetime: (({ total_minutes: minutes, games }) => ({ minutes, games }))(lifetime(db)),
      games: recent.map((r) => {
        const t = total.get(r.game_id);
        const a = achieved.get(r.game_id);
        const f = finishForecast(db, r.game_id, { now });
        return {
          game_id: r.game_id, title: r.title, minutes: Math.round(r.m), last_day: r.last,
          total_minutes: Math.round(t?.m || 0), status: t?.status || null,
          achievements: a?.total ? { unlocked: a.unlocked, total: a.total } : null,
          forecast: f?.available ? { state: f.state, percent: f.percent, remaining_minutes: f.remaining_minutes, weeks: f.weeks, text: f.text } : null,
        };
      }),
    };
  });

  // the game in hand: being played now, else the most played of the last 7 days
  const weekGame = b?.games?.[0] || null;
  const pg = live ? { game_id: live.game_id, title: live.title, live: true, platform: live.platform, minutes_now: live.minutes }
    : weekGame ? { game_id: weekGame.game_id, title: weekGame.title, live: false } : null;
  let playing = null;
  if (pg) {
    const f = finishForecast(db, pg.game_id, { now });
    // The brief lists only five leaders. A live game outside that list can
    // still have tracked play. Use the brief's own seven calendar days.
    let weekMinutes = b?.games?.find((g) => g.game_id === pg.game_id)?.minutes;
    if (weekMinutes == null && b?.days?.length && pg.game_id) {
      const range = filter('p', { gameId: pg.game_id, fromDay: b.days[0].day, toDay: today, estimates: 'exclude' });
      weekMinutes = Math.round(db.prepare(`SELECT SUM(p.minutes) m ${range.sql}`).get(...range.args).m ?? 0);
    }
    playing = {
      ...pg, cover: coverOf(pg.game_id), week_minutes: weekMinutes ?? 0,
      forecast: f?.available ? { state: f.state, percent: f.percent, remaining_minutes: f.remaining_minutes, weeks: f.weeks, text: f.text } : null,
    };
  }
  const lastYear = b?.last_year;
  return trimGlance({
    generated_at: now, day: today,
    week: {
      minutes: b?.minutes ?? 0, usual_minutes: b?.usual_week_minutes ?? null, compare: b?.compare ?? null, text: b ? (hidden.has('comparisons') ? textOf(b.plain_parts) : b.text) : null,
      days: b?.days ?? [], games: (b?.games ?? []).slice(0, 3),
    },
    today: { minutes: b?.today?.minutes ?? 0, title: b?.today?.title ?? null },
    saved_memories: Object.fromEntries(Object.entries(daily.savedWeek).map(([key,m]) =>
      [key,{...m, cover:coverOf(m.game_id)}])),
    on_this_day: daily.memories.filter(showsFact(hidden)).slice(0, 3).map(m => ({ ...m, cover: coverOf(m.game_id) })),
    streak: daily.streak,
    milestones: daily.milestones.filter(showsTrophy(hidden)).slice(0, 2),
    playing,
    up_next: upNext(daily.next, playing?.game_id, coverOf),
    lookback: {
      last_year: lastYear ? { game_id: lastYear.game_id, title: lastYear.title, minutes: lastYear.game_minutes, estimated: lastYear.estimated, cover: coverOf(lastYear.game_id) } : null,
      month: daily.lookback.month,
      years: daily.lookback.years.map((y) => ({ ...y, top: y.top ? { ...y.top, cover: coverOf(y.top.game_id) } : null })),
    },
    year: { ...daily.year, top: daily.year.top.map((g) => ({ ...g, cover: coverOf(g.game_id) })) },
    lifetime: daily.lifetime,
    games: daily.games.map((g) => ({ ...g, cover: coverOf(g.game_id) })),
  }, hidden);
}
