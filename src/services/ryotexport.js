// Your games as a file Ryot (github.com/IgnisDA/ryot) imports: its "Media history (JSON)" format, one
// entry per title with what happened to it. For moving a library there once; sending each finished
// game on its own is reporting/ryot.js.
//
//  - Ryot finds a game by its IGDB id, so a game without an IGDB match is left out.
//  - Only dates you set are given as dates, and the day a Completed game's last achievement unlocked,
//    which counts as its date everywhere here. A year or a month alone is no day, and a day only guessed
//    from play is not yours: Ryot is told that the date is unknown.
//  - Hours nobody measured (assumed ones) and copies you left out of your totals stay out.
//  - The format has no lists, so favorites can't go along.
// Imported twice, Ryot adds the history twice: the page says so. So a later file can hold only what is
// new since a day (`since`), that day included:
//  - a game added to the library since then goes whole, whenever it was played;
//  - any other game goes when it was finished or dropped since then, or played, with only the minutes
//    since that day: Ryot adds them to the ones it has;
//  - play on a game that was already finished or dropped goes as hours alone, dated before that end, so
//    the game stays finished there and is not finished twice;
//  - a rating goes when it was given since then, with the notes.
// A status or a note has no day of its own, so changing only that sends nothing.
//
// Ryot takes timeSpent as the total of one playthrough so far, and tells playthroughs apart by `sourceRun`
// and the game's place in the file. Two files with a game in the same place would be one playthrough, and
// the smaller number would add nothing: so each later file names its own (tried on Ryot, Dec 2026).
import { GAME_PLAYED } from './stats.js';
import { DATE_FIELDS, STAMP_DAYS, completedByAchievements, dayOf } from './statusdates.js';
import { playedOn } from './playedon.js';

const DAY = 86_400_000;

const STATES = {
  playing: { slug: 'progress' },
  paused: { slug: 'on_hold' },
  backlog: { slug: 'backlog' },
  wishlist: { slug: 'backlog' },
  dropped: { slug: 'dropped', date: 'dropped_on' },
  beaten: { slug: 'complete', date: 'beaten_on', completionExtent: 'mainStory' },
  completed: { slug: 'complete', date: 'completed_on', completionExtent: 'completionist' },
};

/** Midnight UTC of a full day ('2025-03-09'), as Ryot wants a day given, or null. */
function midnight(day) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day || '')) return null;
  const t = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().startsWith(day) ? new Date(t).toISOString() : null;
}

/** What Ryot is told about one game, or null for a game that is only owned. */
function eventsOf(g, now, since) {
  const state = STATES[g.status] || (g.played || g.minutes ? { slug: g.recent ? 'progress' : 'on_hold' } : null);
  const ended = state?.date ? midnight(g[state.date]) : null;
  const occurredAt = ended || now;
  const events = [];
  const whole = !since || g.added >= since;
  // a year or a month counts from its first day: '2026' is not surely after March 2026
  // a status set within STAMP_DAYS of play dates itself: without a day, only a change later than that can be the end
  const endedSince = !!state?.date && (g[state.date] ? `${g[state.date]}-01-01`.slice(0, 10) >= since : g.changed >= since && g.lastSince && g.lastSince < g.datedFrom);
  const run = since ? { sourceRun: `vestigo-${now}` } : {};
  const news = whole || (state?.date ? endedSince : state?.slug !== 'backlog' && g.minutesSince > 0);
  if (!news) {
    // Ryot has the rest from an earlier file
    const minutes = Math.round(Math.min(g.minutes, g.minutesSince));
    if (state?.date && minutes > 0) {
      const before = Date.parse(ended || midnight(since)) - (ended ? 1 : DAY);
      events.push({ eventSchemaSlug: 'progress', occurredAt: new Date(before).toISOString(), properties: { timeSpent: minutes, ...run, ...(g.system ? { platform: g.system } : {}) } });
    }
  } else if (state?.slug === 'backlog') events.push({ eventSchemaSlug: 'backlog', occurredAt, properties: {} });
  else if (state) {
    const started = midnight(g.started_on);
    const minutes = Math.round(whole ? g.minutes : Math.min(g.minutes, g.minutesSince));
    events.push({
      eventSchemaSlug: state.slug, occurredAt,
      properties: {
        ...(ended ? { calendarDate: g[state.date] } : state.date ? { dateUnknown: true } : {}),
        ...(minutes > 0 ? { timeSpent: minutes } : {}),
        ...run,
        ...(started && started <= occurredAt ? { startedOn: started } : {}),
        ...(g.system ? { platform: g.system } : {}),
        ...(state.completionExtent ? { completionExtent: state.completionExtent } : {}),
      },
    });
  }
  const text = String(g.notes ?? '').trim();
  if ((g.rating || text) && (whole || (g.rating && g.rated >= since))) {
    // (out of 100 there, whatever scale Ryot shows)
    events.push({ eventSchemaSlug: 'review', occurredAt, properties: { ...(text ? { text } : {}), ...(g.rating ? { rating: Math.min(100, Math.round(g.rating * 10)) } : {}) } });
  }
  return events.length ? events : null;
}

/**
 * { items, unmatched }: the file's entries, and how many games were left out for want of an IGDB match.
 * recentFrom: the first day ('YYYY-MM-DD') that counts as playing it now, for games without a status.
 * since: only what is new from this day on ('YYYY-MM-DD'); left out, everything.
 */
export function ryotHistory(db, { recentFrom, since = null, now = Date.now() }) {
  const games = db.prepare(`SELECT g.id, g.title, g.status, g.rating, g.notes, g.created_at, g.updated_at, r.rated_at, ${DATE_FIELDS.map((f) => `g.${f}`).join(', ')}, m.igdb_id, ${GAME_PLAYED} played
    FROM games g LEFT JOIN game_meta m ON m.game_id = g.id LEFT JOIN rating_dates r ON r.game_id = g.id
    WHERE g.hidden = 0 AND EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id)
    ORDER BY g.title COLLATE NOCASE, g.id`).all();
  const copies = new Map();
  for (const e of db.prepare(`SELECT game_id, platform, ext_id, playtime_min, CASE WHEN json_valid(meta) THEN json_extract(meta, '$.played_on') END played_on
    FROM entries WHERE excluded = 0 AND playtime_min > 0 AND ext_id NOT LIKE 'assumed:%'`).all()) {
    const c = copies.get(e.game_id) || copies.set(e.game_id, { minutes: 0, systems: new Set() }).get(e.game_id);
    c.minutes += e.playtime_min;
    // the console you named; a store or a service (Steam, Xbox) does not say which machine it was
    const named = (typeof e.played_on === 'string' && e.played_on.trim()) || (String(e.ext_id).startsWith('playthrough:') ? e.platform : '');
    const system = playedOn(named);
    c.systems.add(['other', 'steam'].includes(system.platform) ? null : system.label);
  }
  const recent = new Set(db.prepare('SELECT DISTINCT game_id FROM play_days WHERE excluded = 0 AND estimated IN (0, 1) AND minutes > 0 AND day >= ?').all(recentFrom).map((r) => r.game_id));
  const lately = new Map(!since ? [] : db.prepare(`SELECT p.game_id, SUM(p.minutes) minutes, MAX(p.day) last FROM play_days p JOIN entries e ON e.id = p.entry_id
    WHERE p.excluded = 0 AND p.estimated IN (0, 1) AND e.ext_id NOT LIKE 'assumed:%' AND p.day >= ? GROUP BY p.game_id`).all(since).map((r) => [r.game_id, r]));
  const at = new Date(now).toISOString();
  const unlocked = completedByAchievements(db);
  const kept = new Map();
  let unmatched = 0;
  for (const g of games) {
    const c = copies.get(g.id);
    const minutes = c?.minutes || 0;
    const system = c?.systems.size === 1 ? [...c.systems][0] : null;
    const events = eventsOf({ ...g, completed_on: g.completed_on || (unlocked.has(g.id) ? dayOf(unlocked.get(g.id).at) : null), minutes, system, recent: recent.has(g.id),
      added: dayOf(g.created_at), changed: dayOf(g.updated_at), rated: g.rated_at ? dayOf(g.rated_at) : '', minutesSince: lately.get(g.id)?.minutes || 0,
      lastSince: lately.get(g.id)?.last, datedFrom: dayOf(g.updated_at - STAMP_DAYS * DAY) }, at, since);
    if (!events) continue;
    if (!g.igdb_id) { unmatched++; continue; }
    // two games of yours can be one game on IGDB: the one played most speaks for it
    const id = String(g.igdb_id);
    if (kept.has(id) && kept.get(id).minutes >= minutes) continue;
    kept.set(id, { minutes, item: { title: g.title, entitySchemaSlug: 'video-game', providerSlug: 'video-game.igdb', externalId: id, events } });
  }
  return { items: [...kept.values()].map((k) => k.item), unmatched };
}
