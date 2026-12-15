// The Checkup (Tidy up): library health, bulk fills of dates Vestigo knows, findings worth a look,
// and one game's checkup. services/librarian.js holds the rules.
import { libraryCheckup, fillItems, findingItems, gameCheckup, applyFill, readPicks, checkKey, FILLS, FINDINGS } from '../../services/librarian.js';
import { HttpError, toInt } from '../../util.js';

const CHECKS = [...Object.keys(FILLS), ...FINDINGS];
const WORD = { 'start-dates': 'start date', 'completed-dates': '100% date', 'dropped-dates': 'dropped date' };
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Registers this file's routes on r. */
export function register(r, app, ctx) {
  const { db, fix, FIX_Q, FIX_RET } = ctx;
  const checkOf = (c) => {
    const id = String(c.params.id || '');
    if (!CHECKS.includes(id)) throw new HttpError(404, `No check "${id}". Checks: ${CHECKS.join(', ')}`);
    return id;
  };

  r.get('/api/v1/librarian/checkup', () => libraryCheckup(db), {
    summary: 'The Checkup: library health, what Vestigo can fill in bulk and what may be wrong, each with a count and a few games',
    returns: '{ meters: { statuses: { have, of, can_fill }, start_dates: { have, of (games played), can_fill (sure), likely }, duplicates: { counted_twice, suggestions, different_games } }, '
      + 'statuses: { count, counts, sample }, still_playing: { count, sample }, fills: [{ id: start-dates|completed-dates|dropped-dates, count, sure, sample: [{ game_id, title, cover_url }] }], '
      + `findings: [{ id: ${FINDINGS.join('|')}, count, sample }], waiting }`,
  });

  r.get('/api/v1/librarian/checks/:id', (c) => {
    const id = checkOf(c);
    const items = FILLS[id] ? fillItems(db, id) : findingItems(db, id);
    return { id, kind: FILLS[id] ? 'fill' : 'finding', items, total: items.length };
  }, {
    summary: 'The games one check is about. A fill: the value it would set and where it comes from (sure: from the platforms or your own words; else likely). A finding: why the game is listed',
    returns: '{ id, kind: fill|finding, total, items: [{ game_id, title, cover_url, value?, sure?, from? (platform|yours|file|tracked|first_achievement|achievements|last_play), at?, why? }] }',
  });

  r.post('/api/v1/librarian/checks/:id/apply', (c) => {
    const id = checkOf(c);
    if (!FILLS[id]) throw new HttpError(400, 'Only a fill can be applied; a finding is fixed game by game');
    const picks = readPicks(c.body?.items ?? []);
    const skips = readPicks(c.body?.skip ?? [], { values: false });
    if (!picks || !skips) throw new HttpError(400, 'items must be [{ game_id, value }] and skip [{ game_id }]');
    if (!picks.length && !skips.length) throw new HttpError(400, 'items or skip must name at least one game');
    const keys = skips.filter((s) => !picks.some((p) => p.game_id === s.game_id)).map((s) => checkKey(id, s.game_id));
    const n = picks.length;
    const label = n ? `Added ${plural(n, WORD[id])} from the Checkup` : `Kept ${plural(keys.length, 'game')} out of the ${WORD[id]} check`;
    return fix(c, { kind: 'checkup', label, scope: { games: picks.map((p) => p.game_id), keys } }, () => {
      const out = applyFill(db, id, picks);
      const keep = db.prepare('INSERT INTO dismissed_duplicates(key, created_at) VALUES (?, ?) ON CONFLICT(key) DO NOTHING');
      for (const k of keys) keep.run(k, Date.now());
      return { ok: true, ...out, skipped: keys.length };
    });
  }, {
    summary: 'Fill the picked games (only an empty date, only the value still offered) and keep the skipped ones out of this check. One fix: previewed with dry_run, one undo',
    body: '{ items: [{ game_id, value }], skip?: [{ game_id }] }', query: FIX_Q, returns: `{ ok, count, stale, skipped }.${FIX_RET}`,
  });

  r.post('/api/v1/librarian/checks/:id/dismiss', (c) => {
    const id = checkOf(c);
    const ids = readPicks((c.body?.game_ids ?? []).map((g) => ({ game_id: g })), { values: false });
    if (!ids?.length) throw new HttpError(400, 'game_ids must name at least one game');
    const keys = ids.map((x) => checkKey(id, x.game_id));
    const label = `Marked ${plural(keys.length, 'game')} as right (Checkup)`;
    return fix(c, { kind: 'dismiss', label, scope: { keys } }, () => {
      const keep = db.prepare('INSERT INTO dismissed_duplicates(key, created_at) VALUES (?, ?) ON CONFLICT(key) DO NOTHING');
      for (const k of keys) keep.run(k, Date.now());
      return { ok: true, count: keys.length };
    });
  }, { summary: '"This is right": the games are left out of the check from now on. A fix, undoable', body: '{ game_ids: [id] }', query: FIX_Q, returns: `{ ok, count }.${FIX_RET}` });

  r.get('/api/v1/games/:id/checkup', (c) => {
    const out = gameCheckup(db, toInt(c.params.id));
    if (!out) throw new HttpError(404, 'Game not found');
    return out;
  }, {
    summary: 'One game\'s checkup: when it was first played and how sure that is, its clues in order, and every suggestion and finding for it',
    returns: '{ game_id, title, first_play: { sure, likely, first_unlock, unknown_copies, firsts: [{ on, t, from, entry_id }] } | null, last_played_at, release, typical_minutes, details, marks: [{ key, at }], suggestions: { status, still_playing, fills: [], findings: [], duplicates: { counted_twice, merge: [] } } }',
  });
}
