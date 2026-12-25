// The menu iOS shows when a game is touched and held in the iPhone app. The app draws it; what it
// offers, and every change it makes, stays here: the same requests, checks and Undo as the game's page.
import { api, state, STATUSES, sessionGuard, navigate, rerender, undoToast, failOnGame, haptic } from '../app.js';
import { addPlaySheet } from './shared.js';
import { expectedGame } from './fix.js';
import { DATE_ROWS, dateWords } from './statusdates.js';

const readOnly = () => state.needLogin || state.offline || document.documentElement.classList.contains('read-only');
let held = null; // the game the open menu is about, as it was when it opened

async function patch(game, changes) {
  const r = await api(`/games/${game.id}`, { method: 'PATCH', body: { expected_game: expectedGame(game), delete_version: game.delete_version, ...changes } });
  if (r?.delete_version) game.delete_version = r.delete_version;
  return r;
}

async function favorite(g) {
  const on = !g.favorite;
  await patch(g, { favorite: on });
  undoToast(on ? 'Added to favorites' : 'Removed from favorites', () => patch(g, { favorite: !on }), rerender);
}

async function status(g, to) {
  if (!STATUSES[to] || to === g.status) return;
  const was = g.status;
  const before = Object.fromEntries(DATE_ROWS.map((r) => [r.col, g.dates?.[r.kind]?.on ?? null]));
  const res = await patch(g, { status: to });
  const row = DATE_ROWS.find((r) => r.col === res.stamped);
  // as on the game's page: Undo takes back a date the new status gave, and never dates the old one anew
  const old = DATE_ROWS.find((r) => r.col === `${was}_on` && r.kind !== 'started');
  undoToast(row ? `${STATUSES[to].label}, on ${dateWords(res.dates[row.kind].on)} (your last play)` : `Status: ${STATUSES[to].label}`,
    () => patch(g, { status: was, ...(row ? { [row.col]: before[row.col] } : {}), ...(old ? { [old.col]: before[old.col] } : {}) }), rerender);
}

/**
 * { action: 'show', id } answers what the menu offers; 'open', 'play', 'favorite' and 'status'
 * (with `value`) do it, for the game the menu was opened on.
 */
export async function gameMenu({ action, id, value } = {}) {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  if (action === 'show') {
    held = null;
    const current = sessionGuard();
    const g = await api(`/games/${id}`).catch(() => null);
    if (!g || !current()) return null;
    held = { g, current };
    return { title: g.title, favorite: !!g.favorite, status: g.status, canChange: !readOnly(),
      statuses: Object.entries(STATUSES).map(([key, s]) => ({ key, label: s.long || s.label })) };
  }
  if (action === 'open') { navigate(`/game/${id}`); return true; }
  const { g, current } = held || {};
  if (!g || g.id !== id || !current() || readOnly()) return false;
  try {
    if (action === 'play') { addPlaySheet(g); return true; }
    if (action === 'favorite') await favorite(g);
    else if (action === 'status') await status(g, value);
    else return false;
  } catch (e) { failOnGame(e); return false; }
  haptic('success');
  await rerender();
  return true;
}
