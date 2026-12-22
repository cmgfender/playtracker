// The games of a library as the franchise pages see them: totals, state (finished, playing, played,
// dropped, owned, wanted: on your wish list), first and last day played, release year (the store's, else IGDB's), IGDB's name
// and franchises, and store ids; for a game of more than one entry, its entries too (see parts.js:
// they can be different releases of one series entry).

import { dayKey, libraryMemo, memo, ownedMemo, playMemo, playParts, SMALL } from '../stats.js';
import { achievementTotals } from '../ach-totals.js';

const DAY = 86_400_000;
// finished: marked Beaten or Completed, or with a date you beat or completed it (a replay, or a game
// put back in the backlog to play again, was still finished: statusdates.js everFinishedIds)
const FINISHED = new Set(['completed', 'beaten']);
const PLAYING_DAYS = 30;

/** Every game with what the franchise pages show of it. */
export function libraryGames(db, now) {
  // the library's rows, read once per data version: the series pages, Legends, milestones and the
  // TV's showcase each ask for them, often within one request; every call still gets its own objects
  const recent = dayKey(now - PLAYING_DAYS * DAY);
  if (!SMALL) return summaries(libraryMemo(db, 'library-games', () => readLibrary(db)), recent);
  // with very little memory only the games' summaries are kept, not the tables they are made from
  return memo(db, `library-games:${recent}`, () => summaries(readLibrary(db, true), recent)).map((g) => ({
    ...g, platforms: [...g.platforms], franchises: [...g.franchises], ids: [...g.ids],
    ...(g.entries ? { entries: g.entries.map((e) => ({ ...e })) } : {}),
  }));
}

function summaries({ games, meta, store, ids, days, ownFirst, sets, tags, entriesOf }, recent) {
  return games.map((g) => {
    const m = meta.get(g.id);
    // IGDB's release is a calendar day at midnight UTC
    const igdb = m?.release_date > 31536000000 ? (() => { const d = new Date(m.release_date); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12).getTime(); })() : null;
    const release = store.get(g.id) ?? igdb;
    const d = days.get(g.id);
    const set = sets.get(g.id);
    const complete = !!(set && ((set.total > 0 && set.unlocked === set.total) || set.plat));
    const lastDay = d?.last || (g.last_played > 31536000000 ? dayKey(g.last_played) : null);
    // played without a minute on record: an older console reports unlocks and a last played date, no time
    const seen = g.minutes > 0 || g.last_played > 0 || set?.unlocked > 0;
    const state = FINISHED.has(g.status) || g.finished_on || complete ? 'finished' : g.status === 'dropped' ? 'dropped'
      : seen && (g.status === 'playing' || (lastDay && lastDay >= recent)) ? 'playing' : seen ? 'played'
        // a game only on your wish list is not yours yet: wanted, not owned
        : g.status === 'wishlist' ? 'wanted' : 'owned';
    return {
      id: g.id, title: g.title, cover_url: g.cover_url, status: g.status, minutes: g.minutes, platforms: (g.platforms || '').split(',').filter(Boolean),
      first_day: d?.first || null, own_first_day: ownFirst.get(g.id) || null, last_day: lastDay, release_at: release || null, release_year: release ? new Date(release).getFullYear() : null,
      igdb_name: m?.name || null, franchises: [...(tags.get(g.id) || [])], complete, state, ids: [...(ids.get(g.id) || [])],
      ...(entriesOf.has(g.id) ? { entries: entriesOf.get(g.id).map((e) => ({ ...e })) } : {}),
    };
  });
}

/** Each copy's first and last day of play, and its first tracked one: Map entry id -> { f, l, tf }. */
function copyDays(db) {
  return playMemo(db, 'copy-days', () => {
    const out = new Map();
    const parts = playParts(db, 'copy-days', (where) => db.prepare(`SELECT entry_id, MIN(day) f, MAX(day) l, MIN(CASE WHEN estimated = 0 THEN day END) tf
      FROM play_days WHERE excluded = 0 AND ${where('play_days')} GROUP BY entry_id`).all());
    // (the parts come in order of time: the first says when it began, the last when it ended)
    for (const r of parts.flat()) { const x = out.get(r.entry_id); out.set(r.entry_id, x ? { f: x.f, l: r.l, tf: x.tf ?? r.tf } : { f: r.f, l: r.l, tf: r.tf }); }
    return out;
  });
}

function readLibrary(db, once = false) {
  const { totals, ...copies } = once ? readCopies(db) : ownedMemo(db, 'library-copies', () => readCopies(db));
  const games = [];
  for (const g of db.prepare('SELECT id, title, cover_url, status, COALESCE(beaten_on, completed_on) finished_on FROM games ORDER BY id').all()) { const t = totals.get(g.id); if (t) games.push({ ...g, ...t }); }
  const meta = new Map(db.prepare('SELECT game_id, name, release_date FROM game_meta WHERE igdb_id IS NOT NULL').all().map((m) => [m.game_id, m]));
  const tags = new Map();
  for (const t of db.prepare("SELECT game_id, name FROM game_tags WHERE kind = 'franchise'").all()) { if (!tags.has(t.game_id)) tags.set(t.game_id, []); tags.get(t.game_id).push(t.name); }
  return { games, meta, tags, ...copies };
}

/** What the copies say of their games, whatever the games' own rows hold: it stands when a status or a title changes. */
function readCopies(db) {
  const totals = new Map(db.prepare(`SELECT game_id, COALESCE(SUM(CASE WHEN excluded = 0 THEN playtime_min END), 0) minutes, GROUP_CONCAT(DISTINCT platform) platforms, MAX(last_played_at) last_played
    FROM entries GROUP BY game_id`).all().map(({ game_id, ...t }) => [game_id, t]));
  const store = new Map();
  for (const r of db.prepare("SELECT game_id, MIN(json_extract(hist, '$.release_at')) t FROM entries WHERE json_extract(hist, '$.release_at') > 31536000000 GROUP BY game_id").all()) store.set(r.game_id, r.t);
  const ids = new Map();
  for (const r of db.prepare('SELECT game_id, platform, ext_id FROM entries').all()) { if (!ids.has(r.game_id)) ids.set(r.game_id, []); ids.get(r.game_id).push(`${r.platform}:${r.ext_id}`); }
  const days = playMemo(db, 'game-days', () => new Map(db.prepare('SELECT game_id, MIN(day) first, MAX(day) last FROM play_days WHERE excluded = 0 GROUP BY game_id').all().map((r) => [r.game_id, r])));
  // the first day of a game's own release: a play you added of its original (MGS4 on PS3 in 2008, on
  // the Master Collection's page) is not when this release came out
  // (few games have such a play: for every other one it is the first day already read above, so the
  // copies' details are looked into once a copy, not once for every day ever played)
  const ownFirst = new Map([...days].map(([id, d]) => [id, d.first]));
  const added = db.prepare("SELECT DISTINCT game_id FROM entries WHERE json_extract(meta, '$.release') IS NOT NULL").all().map((r) => r.game_id);
  if (added.length) {
    for (const id of added) ownFirst.delete(id);
    for (const r of db.prepare(`SELECT d.game_id, MIN(d.day) first FROM play_days d JOIN entries e ON e.id = d.entry_id
      WHERE d.excluded = 0 AND d.game_id IN (SELECT value FROM json_each(?)) AND json_extract(e.meta, '$.release') IS NULL GROUP BY d.game_id`).all(JSON.stringify(added))) ownFirst.set(r.game_id, r.first);
  }
  const sets = new Map(); const unlockedIn = new Map();
  for (const a of achievementTotals(db)) {
    unlockedIn.set(a.entry_id, a.unlocked_n);
    if (a.excluded) continue;
    const s = sets.get(a.game_id);
    if (!s) sets.set(a.game_id, { total: a.total, unlocked: a.unlocked, plat: a.platinums > 0 ? 1 : 0 });
    else { s.total += a.total; s.unlocked += a.unlocked; if (a.platinums > 0) s.plat = 1; }
  }
  // the entries of games that have more than one: what each says of its hardware and its first play
  const entriesOf = new Map();
  const multi = `SELECT game_id FROM entries WHERE excluded = 0 GROUP BY game_id HAVING COUNT(*) > 1`;
  const entryDays = copyDays(db);
  for (const e of db.prepare(`SELECT id, game_id, platform, ext_id, title, playtime_min, last_played_at lp, json_extract(meta, '$.device') device, json_extract(meta, '$.played_on') played_on,
      json_extract(hist, '$.first_played_at') fp, json_extract(hist, '$.manual.start') ms FROM entries WHERE excluded = 0 AND game_id IN (${multi}) ORDER BY id`).all()) {
    const d = entryDays.get(e.id);
    if (!entriesOf.has(e.game_id)) entriesOf.set(e.game_id, []);
    entriesOf.get(e.game_id).push({
      id: e.id, platform: e.platform, ext_id: e.ext_id, title: e.title, minutes: e.playtime_min, seen: e.playtime_min > 0 || e.lp > 0 || unlockedIn.get(e.id) > 0, hardware: e.device || e.played_on || null,
      first_played_at: e.fp, manual_start: e.ms, first_tracked_at: d?.tf ? new Date(`${d.tf}T12:00:00`).getTime() : null, first_day: d?.f || null, last_day: d?.l || null,
    });
  }
  return { totals, store, ids, days, ownFirst, sets, entriesOf };
}
