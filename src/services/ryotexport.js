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
// Imported twice, Ryot adds the history twice: the page says so.
import { GAME_PLAYED } from './stats.js';
import { DATE_FIELDS, completedByAchievements, dayOf } from './statusdates.js';
import { playedOn } from './playedon.js';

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
function eventsOf(g, now) {
  const state = STATES[g.status] || (g.played || g.minutes ? { slug: g.recent ? 'progress' : 'on_hold' } : null);
  const ended = state?.date ? midnight(g[state.date]) : null;
  const occurredAt = ended || now;
  const events = [];
  if (state?.slug === 'backlog') events.push({ eventSchemaSlug: 'backlog', occurredAt, properties: {} });
  else if (state) {
    const started = midnight(g.started_on);
    const minutes = Math.round(g.minutes);
    events.push({
      eventSchemaSlug: state.slug, occurredAt,
      properties: {
        ...(ended ? { calendarDate: g[state.date] } : state.date ? { dateUnknown: true } : {}),
        ...(minutes > 0 ? { timeSpent: minutes } : {}),
        ...(started && started <= occurredAt ? { startedOn: started } : {}),
        ...(g.system ? { platform: g.system } : {}),
        ...(state.completionExtent ? { completionExtent: state.completionExtent } : {}),
      },
    });
  }
  const text = String(g.notes ?? '').trim();
  if (g.rating || text) {
    // (out of 100 there, whatever scale Ryot shows)
    events.push({ eventSchemaSlug: 'review', occurredAt, properties: { ...(text ? { text } : {}), ...(g.rating ? { rating: Math.min(100, Math.round(g.rating * 10)) } : {}) } });
  }
  return events.length ? events : null;
}

/**
 * { items, unmatched }: the file's entries, and how many games were left out for want of an IGDB match.
 * recentFrom: the first day ('YYYY-MM-DD') that counts as playing it now, for games without a status.
 */
export function ryotHistory(db, { recentFrom, now = Date.now() }) {
  const games = db.prepare(`SELECT g.id, g.title, g.status, g.rating, g.notes, ${DATE_FIELDS.map((f) => `g.${f}`).join(', ')}, m.igdb_id, ${GAME_PLAYED} played
    FROM games g LEFT JOIN game_meta m ON m.game_id = g.id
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
  const at = new Date(now).toISOString();
  const unlocked = completedByAchievements(db);
  const kept = new Map();
  let unmatched = 0;
  for (const g of games) {
    const c = copies.get(g.id);
    const minutes = c?.minutes || 0;
    const system = c?.systems.size === 1 ? [...c.systems][0] : null;
    const events = eventsOf({ ...g, completed_on: g.completed_on || (unlocked.has(g.id) ? dayOf(unlocked.get(g.id).at) : null), minutes, system, recent: recent.has(g.id) }, at);
    if (!events) continue;
    if (!g.igdb_id) { unmatched++; continue; }
    // two games of yours can be one game on IGDB: the one played most speaks for it
    const id = String(g.igdb_id);
    if (kept.has(id) && kept.get(id).minutes >= minutes) continue;
    kept.set(id, { minutes, item: { title: g.title, entitySchemaSlug: 'video-game', providerSlug: 'video-game.igdb', externalId: id, events } });
  }
  return { items: [...kept.values()].map((k) => k.item), unmatched };
}
