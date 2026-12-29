// The menu iOS shows when a game is touched and held in the iPhone app. The app draws it; what it
// offers, and every change it makes, stays here: the same requests, checks and Undo as the game's page.
import { api, state, STATUSES, sessionGuard, navigate, rerender, undoToast, failOnGame, haptic, sized, coverHue, fmtMin, ago, platformNames } from '../app.js';
import { nativeMenu } from '../nativemenu.js';
import { addPlaySheet, shareGame } from './shared.js';
import { startTimer } from './timer.js';
import { expectedGame } from './fix.js';
import { DATE_ROWS, dateWords } from './statusdates.js';

const readOnly = () => state.needLogin || state.offline || document.documentElement.classList.contains('read-only');
let touched = null; // what the finger came down on, which the app can't say
document.addEventListener('touchstart', (e) => { touched = e.target; }, { passive: true, capture: true });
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

// ---------- a session held ----------
const editButton = (row) => row?.querySelector('[data-edit-session]');
/** What a session's row offers: the same two as when it is swiped. */
const sessionItems = (row) => (readOnly() || !editButton(row) ? [] : [
  { id: 'session-edit', title: 'Edit session', symbol: 'pencil', group: 'session' },
  { id: 'session-remove', title: `${editButton(row).dataset.takes || 'Remove'} session…`, symbol: 'trash', danger: true, group: 'session' },
]);
function sessionAct(row, act) {
  const edit = editButton(row);
  if (!row?.isConnected || !edit || readOnly()) return false;
  if (act === 'session-edit') { edit.click(); return true; }
  // (as the swipe's own button does it: the page listens for one)
  const b = Object.assign(document.createElement('button'), { type: 'button', hidden: true });
  b.dataset.removeSession = edit.dataset.editSession;
  row.append(b); b.click(); b.remove();
  return true;
}
/** iOS's menu for a session row without a game to hold (on the game's own page). */
export const sessionMenu = (row) => nativeMenu(row, sessionItems(row), (act) => { sessionAct(row, act); });

/** What the app's own menu doesn't know of: it draws these below its own, and sends back their id. */
const moreItems = (g, row) => [
  ...(readOnly() ? [] : [{ id: 'timer', title: 'Start a timer', symbol: 'timer', group: 'game' }]),
  { id: 'share', title: 'Share…', symbol: 'square.and.arrow.up', group: 'game' },
  ...sessionItems(row),
];

/**
 * { action: 'show', id } answers what the menu offers; 'open', 'play', 'favorite' and 'status'
 * (with `value`), or the id of one of `more`, do it, for the game the menu was opened on.
 */
export async function gameMenu({ action, id, value } = {}) {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  if (action === 'show') {
    held = null;
    const current = sessionGuard();
    const link = touched?.isConnected && touched.closest?.(`a[href="/game/${id}"]`);
    const row = link ? link.closest('#view .sess') : null;
    const g = await api(`/games/${id}?sessions=0`).catch(() => null);
    if (!g || !current()) return null;
    held = { g, current, row };
    return { title: g.title, favorite: !!g.favorite, status: g.status, canChange: !readOnly(),
      // the card the app lifts it on
      line: [g.minutes ? fmtMin(g.minutes) : 'No play recorded', g.last_played_at && `Played ${ago(g.last_played_at)}`].filter(Boolean).join(' · '),
      where: g.platforms?.length ? platformNames(g) : '', cover: sized(g.cover_url, 720), hue: coverHue(g.title), more: moreItems(g, row),
      statuses: Object.entries(STATUSES).map(([key, s]) => ({ key, label: s.long || s.label })) };
  }
  if (action === 'open') { navigate(`/game/${id}`); return true; }
  const { g, current, row } = held || {};
  if (action === 'share' && g?.id === id && current()) { shareGame(g, touched?.closest?.(`a[href="/game/${id}"]`)).catch(failOnGame); return true; }
  if (!g || g.id !== id || !current() || readOnly()) return false;
  try {
    if (action === 'timer') { await startTimer(g); return true; }
    if (action === 'session-edit' || action === 'session-remove') return sessionAct(row, action);
    if (action === 'play') { addPlaySheet(g); return true; }
    if (action === 'favorite') await favorite(g);
    else if (action === 'status') await status(g, value);
    else return false;
  } catch (e) { failOnGame(e); return false; }
  haptic('success');
  await rerender();
  return true;
}
