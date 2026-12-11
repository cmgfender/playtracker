// What every page should agree on about a game's status, whatever moved it (you, a sync, a logged
// session, a "Which days?" answer, an undo). Used by test/suite/status-switch*.test.js and the
// seeded fuzz (test/status-switch-fuzz.test.js).
//
// The rules (services/statusdates.js, Charles's status guide):
//  - a status says where a game stands now; its dates say when it got there and are history: they
//    stay when the status moves on, until you clear them
//  - "finished" = Beaten or Completed now, or a beaten / completed date (a replay was still finished)
//  - Year in review counts finished games by those dates; never by when a status was set
//  - a status never changes hours: totals only move with play
import { datesInOrder, everFinishedIds, DATE_FIELDS } from '../../../src/services/statusdates.js';
import { libraryGames } from '../../../src/services/franchises/library.js';
import { yamtrackRows } from '../../../src/services/yamtrack.js';
import { stillPlaying, STILL_PLAYING_DAYS } from '../../../src/services/status.js';
import { violations } from '../../helpers/tv-contract.js';
import { playedGameIds } from '../../../src/services/stats.js';

export const TO_YAMTRACK = { playing: 'In progress', completed: 'Completed', beaten: 'Completed', paused: 'Paused', dropped: 'Dropped', backlog: 'Planning', wishlist: 'Planning', unset: 'In progress' };
const DAY = 86_400_000;

/**
 * Every disagreement found, as sentences ([] = all agree). get(path): GET /api/v1/<path> body.
 * playingSince: Map game id -> when you last set it to Playing (Still playing? must wait 90 days).
 */
export async function statusDisagreements(db, get, { now = Date.now(), playingSince = new Map(), years = [] } = {}) {
  const out = [];
  const games = db.prepare(`SELECT id, title, status, hidden, ${DATE_FIELDS.join(', ')} FROM games`).all();
  const ever = everFinishedIds(db);
  for (const g of games) {
    if (!datesInOrder(g)) out.push(`${g.title}: dates out of order ${JSON.stringify(g)}`);
    if (g.status === 'wishlist' && db.prepare('SELECT 1 FROM entries WHERE game_id = ? AND excluded = 0 AND playtime_min > 0').get(g.id)) {
      out.push(`${g.title}: a wish with play on record`);
    }
  }
  // Legends, series, milestones and the TV: finished = ever finished (or every achievement)
  for (const lg of libraryGames(db, now)) {
    const want = ever.has(lg.id) || lg.complete;
    if ((lg.state === 'finished') !== want) out.push(`${lg.title}: series state ${lg.state}, finished ever ${want}`);
  }
  // the library filter shows each game under its status now
  for (const st of ['playing', 'beaten', 'completed', 'dropped', 'backlog', 'paused']) {
    const listed = new Set(((await get(`/games?status=${st}&limit=5000&hidden=true`)).items || []).map((x) => x.id));
    const want = new Set(games.filter((g) => g.status === st).map((g) => g.id));
    if (listed.size !== want.size || [...want].some((id) => !listed.has(id))) out.push(`library ?status=${st}: ${[...listed]} vs ${[...want]}`);
  }
  // Yamtrack: the status now, mapped
  for (const r of yamtrackRows(db)) {
    const g = games.find((x) => x.id === r.game_id);
    if (r.status !== TO_YAMTRACK[g.status]) out.push(`${g.title}: Yamtrack ${r.status} for ${g.status}`);
    if (r.end_date !== '') out.push(`${g.title}: Yamtrack end date sent`);
  }
  // Still playing? never asked within 90 days of setting Playing
  for (const s of stillPlaying(db, { now })) {
    const at = playingSince.get(s.game_id);
    if (at != null && now - at < STILL_PLAYING_DAYS * DAY) out.push(`${s.title}: asked "Still playing?" ${Math.round((now - at) / DAY)} days after you set Playing`);
  }
  // Year in review: by the dates, a game once
  for (const y of years) {
    const yr = await get(`/stats/year/${y}`);
    const inYear = (d) => !!d && d.slice(0, 4) === String(y);
    const want = new Set(games.filter((g) => inYear(g.beaten_on) || inYear(g.completed_on)).map((g) => g.id));
    const ach = (yr.finished_list || []).filter((x) => x.from === 'achievements').map((x) => x.game_id);
    for (const id of ach) want.add(id);
    if (yr.finished !== want.size) out.push(`Year in review ${y}: finished ${yr.finished}, dates say ${want.size}`);
    const beaten = games.filter((g) => inYear(g.beaten_on)).length;
    if (yr.beaten !== beaten) out.push(`Year in review ${y}: beaten ${yr.beaten}, dates say ${beaten}`);
  }
  // a game you finished (or started, or dropped) is a game you played, on every count
  const played = playedGameIds(db);
  for (const g of games) {
    if (DATE_FIELDS.some((f) => g[f]) && !played.has(g.id)) out.push(`${g.title}: dated ${JSON.stringify(Object.fromEntries(DATE_FIELDS.map((f) => [f, g[f]])))} but not counted as played`);
  }
  // the TV decodes /showcase whatever the statuses are
  const sc = await get('/showcase');
  const bad = violations(sc);
  if (bad.length) out.push(`showcase: ${bad.slice(0, 3).join('; ')}`);
  return out;
}

/** Lifetime minutes of every game (a status change must never move them). */
export const minutesOf = (db) => Object.fromEntries(db.prepare('SELECT game_id, SUM(CASE WHEN excluded = 0 THEN playtime_min ELSE 0 END) m FROM entries GROUP BY game_id').all().map((r) => [r.game_id, r.m]));
