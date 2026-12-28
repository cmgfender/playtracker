// The Checkup (Tidy up): library health, bulk fills of dates Vestigo knows, findings worth a look,
// and one game's checkup. services/librarian.js holds the rules.
import { libraryCheckup, fillItems, findingItems, gameCheckup, applyFill, readPicks, checkKey, FILLS, FINDINGS } from '../../services/librarian.js';
import { checkupPlatform, localDay } from '../../services/release-evidence.js';
import { statusSuggestions } from '../../services/statussuggest.js';
import { stillPlaying } from '../../services/status.js';
import { reinferMany } from '../../services/inference.js';
import { flushRollups } from '../../services/rollup.js';
import { scanRows, HttpError, recordId, routeId } from '../../util.js';
import { BRAND } from '../../brand.js';

const CHECKS = [...Object.keys(FILLS), ...FINDINGS];
const WORD = { 'start-dates': 'start date', 'completed-dates': '100% date', 'dropped-dates': 'dropped date', 'beaten-dates': 'finish date' };
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Registers this file's routes on r. */
export function register(r, app, ctx) {
  const { db, fix, FIX_Q, FIX_RET, settings } = ctx;
  const checkOf = (c) => {
    const id = String(c.params.id || '');
    if (!CHECKS.includes(id)) throw new HttpError(404, `No check "${id}". Checks: ${CHECKS.join(', ')}`);
    return id;
  };

  r.get('/api/v1/librarian/checkup', () => libraryCheckup(db), {
    summary: `The Checkup: library health, what ${BRAND.name} can fill in bulk and what may be wrong, each with a count and a few games`,
    returns: '{ meters: { statuses: { have, of, can_fill }, start_dates: { have, of (games played), can_fill (sure), likely }, duplicates: { counted_twice, suggestions, different_games } }, '
      + 'statuses: { count, counts, sample }, still_playing: { count, sample }, fills: [{ id: start-dates|completed-dates|dropped-dates|beaten-dates, count, sure, sample: [{ game_id, title, cover_url }] }], '
      + `findings: [{ id: ${FINDINGS.join('|')}, count, sample }], waiting }`,
  });

  r.get('/api/v1/librarian/checks/:id', (c) => {
    const id = ['statuses','still'].includes(c.params.id) ? c.params.id : checkOf(c);
    const kind = id === 'statuses' || id === 'still' ? id : FILLS[id] ? 'fill' : 'finding';
    const items = kind === 'statuses' ? statusSuggestions(db).items : kind === 'still' ? stillPlaying(db)
      : kind === 'fill' ? fillItems(db,id) : findingItems(db,id);
    // A missing copy is specific to one platform. Do not attribute the
    // other systems on the game to it, or offer those systems as filters.
    if (id === 'gone') return { id,kind,items:items.map(x=>({...x,systems:[x.why.system]})),total:items.length };
    // One indexed scan, no per-card fetches or hidden/excluded copies.
    const systems = new Map();
    for (const e of scanRows(db, 'SELECT game_id,title,meta,platform,account_id FROM entries WHERE excluded=0')) {
      const label = checkupPlatform(e);
      if (!systems.has(e.game_id)) systems.set(e.game_id,new Set());
      systems.get(e.game_id).add(label);
    }
    return { id,kind,items:items.map(x=>({...x,systems:[...(systems.get(x.game_id) || [])].sort()})),total:items.length };
  }, {
    summary: 'The games one check is about. A fill: the value it would set and where it comes from (sure: from the platforms or your own words; else likely). A finding: why the game is listed',
    returns: '{ id, kind: fill|finding, total, items: [{ game_id, title, cover_url, value?, sure?, from? (platform|yours|file|tracked|first_achievement|achievements|last_play), at?, why? }] }',
  });

  r.post('/api/v1/librarian/repair-launch', c => {
    const gid = recordId(c.body?.game_id);
    if (!(gid > 0)) throw new HttpError(400,'Choose a game to review.');
    const match = findingItems(db,'before-release',{gameId:gid}).find(x=>x.why.from==='year');
    const w = match?.why;
    if (!w || ['entry_id','released','minutes','end'].some(k=>w[k]!==c.body?.[k])) throw new HttpError(409,'This play changed. Review the dates again.');
    return fix(c,{kind:'checkup',label:'Moved '+match.title+' to its release window',scope:{games:[gid]}},()=>{
      const e = db.prepare('SELECT * FROM entries WHERE id=? AND game_id=?').get(w.entry_id,gid);
      const h = JSON.parse(e.hist);
      const start = localDay(w.released);
      h.manual = {...h.manual,start,year_only:true};
      db.prepare('UPDATE entries SET first_played_at=?,hist=? WHERE id=?').run(start,JSON.stringify(h),e.id);
      reinferMany(db,[e.id],{settings:settings.all()});
      flushRollups(db);
      return {ok:true,game_id:gid,start};
    });
  }, {summary:'Move a whole-year play to the verified launch window. Preview and undo supported.', query:FIX_Q,returns:FIX_RET});

  r.post('/api/v1/librarian/checks/:id/apply', (c) => {
    const id = checkOf(c);
    if (!FILLS[id]) throw new HttpError(400, 'Only a fill can be applied; a finding is fixed game by game');
    const picks = readPicks(c.body?.items ?? []);
    const skips = readPicks(c.body?.skip ?? [], { values: false });
    if (!picks || !skips) throw new HttpError(400, 'items must be [{ game_id, value }] and skip [{ game_id }]');
    if (!picks.length && !skips.length) throw new HttpError(400, 'items or skip must name at least one game');
    const keys = skips.filter((s) => !picks.some((p) => p.game_id === s.game_id)).map((s) => checkKey(id, s.game_id));
    const n = picks.length;
    const label = n ? `Added ${plural(n, WORD[id])} in one go` : `Kept ${plural(keys.length, 'game')} out of the ${WORD[id]} check`;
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
    if (!Array.isArray(c.body?.game_ids)) throw new HttpError(400, 'Choose one or more games.');
    const ids = readPicks(c.body.game_ids.map((g) => ({ game_id: g })), { values: false });
    if (!ids?.length) throw new HttpError(400, 'game_ids must name at least one game');
    let keys = ids.map(x => checkKey(id,x.game_id));
    const copies = c.body.copies;
    if (id === 'gone' && copies !== undefined) {
      const selected = new Set(ids.map(x => x.game_id));
      if (!Array.isArray(copies) || !copies.length || copies.length > 200)
        throw new HttpError(400, 'Choose between 1 and 200 missing copies.');
      // Validate the entire selection before writing even the first answer.
      const open = new Map(findingItems(db,id).map(x=>[x.why.entry_id,x]));
      keys = copies.map(copy => {
        const current = open.get(copy?.entry_id);
        if (!current || !selected.has(current.game_id) || copy.game_id !== current.game_id ||
            copy.copy_version !== current.why.copy_version)
          throw new HttpError(409, 'The missing copies changed. Nothing was marked. Review the current list.');
        open.delete(copy.entry_id);
        return checkKey(id,copy.game_id,current.why.absence_version);
      });
      if (new Set(copies.map(x=>x.game_id)).size !== selected.size)
        throw new HttpError(400, 'Select the missing copies for each game.');
    }
    const what = id === 'gone' && copies !== undefined ? (keys.length===1 ? '1 copy' : keys.length+' copies') : plural(keys.length,'game');
    const label = `Marked ${what} as right (Checkup)`;
    return fix(c, { kind: 'dismiss', label, scope: { keys } }, () => {
      const keep = db.prepare('INSERT INTO dismissed_duplicates(key, created_at) VALUES (?, ?) ON CONFLICT(key) DO NOTHING');
      for (const k of keys) keep.run(k, Date.now());
      return { ok: true, count: keys.length };
    });
  }, { summary: '"This is right": the games are left out of the check from now on. A fix, undoable', body: '{ game_ids: [id], copies?: [{game_id,entry_id,copy_version}] for missing copies }', query: FIX_Q, returns: `{ ok, count }.${FIX_RET}` });

  r.get('/api/v1/games/:id/checkup', (c) => {
    const out = gameCheckup(db, routeId(c.params.id));
    if (!out) throw new HttpError(404, 'Game not found');
    return out;
  }, {
    summary: 'One game\'s checkup: when it was first played and how sure that is, its clues in order, and every suggestion and finding for it',
    returns: '{ game_id, title, first_play: { sure, likely, first_unlock, unknown_copies, firsts: [{ on, t, from, entry_id }] } | null, last_played_at, release, typical_minutes, details, marks: [{ key, at }], suggestions: { status, still_playing, fills: [], findings: [], duplicates: { counted_twice, merge: [] } } }',
  });
}
