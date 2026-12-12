import { esc, fmtMin, fmtDate, fmtTime, icon, api, fail, cover, rerender } from '../app.js';
import { changeToast } from './fix.js';
import { emptyState } from './shared.js';

// =====================================================================
// Recent fixes: every correction you made, newest first, what it did to your hours, and Undo.
// =====================================================================
const hrs = (m) => fmtMin(Math.abs(m), { short: Math.abs(m) >= 600 });

/** One line under a fix: what it did to your hours. */
function effectLine(x) {
  const e = x.effect;
  if (!e) return '';
  const t = e.total.after - e.total.before;
  if (t) return `${t < 0 ? 'Took' : 'Added'} <b>${hrs(t)}</b> ${t < 0 ? 'from' : 'to'} your lifetime total`;
  const moved = e.games.filter((g) => g.before && g.after && g.before.minutes !== g.after.minutes);
  if (moved.length || e.games.some((g) => !g.before || !g.after)) return 'Moved time between games; your lifetime total stayed the same';
  const charted = e.games.find((g) => g.before && g.after && Math.abs(g.before.charted - g.after.charted) >= 1);
  if (charted) return `${charted.after.charted < charted.before.charted ? 'Took' : 'Put'} ${hrs(charted.after.charted - charted.before.charted)} ${charted.after.charted < charted.before.charted ? 'out of' : 'into'} charts; totals unchanged`;
  return 'Your hours did not change';
}

const dayLabel = (t) => {
  const d = new Date(t); const now = new Date();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return fmtDate(t, { weekday: 'long', month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
};

/** The filters: which kinds of fix each shows. */
const KINDS = [
  ['all', 'All', null],
  ['dates', 'Dates', ['dates', 'history', 'which_days', 'checkup', 'playthrough', 'playthroughs']],
  ['status', 'Statuses', ['statuses', 'still_playing', 'edit_game']],
  ['merge', 'Merges', ['merge', 'split', 'move', 'merge-accounts', 'match', 'unmatch']],
  ['count', 'Counting', ['same_play', 'dismiss', 'delete_game', 'add_game', 'log_session', 'edit_session', 'delete_session', 'bulk_sessions', 'played_on']],
];
let kindOn = 'all';

export async function fixesPage(view, stale) {
  const r = await api('/changes?limit=100');
  if (stale()) return;
  let lastDay = '';
  const rows = r.items.map((x) => {
    const day = dayLabel(x.at);
    const head = day !== lastDay ? `<div class="day-h">${day}</div>` : '';
    lastDay = day;
    const g = x.games[0];
    const btn = x.can_undo ? `<button class="btn sm" data-undo="${x.id}" data-kind="${x.kind}">${icon(x.kind === 'undo' ? 'redo' : 'undo')}${x.kind === 'undo' ? 'Redo' : 'Undo'}</button>`
      : x.undone_at ? '<span class="badge">Undone</span>' : '';
    const many = x.games.length > 1;
    const kind = KINDS.find(([, , ks]) => ks?.includes(x.kind))?.[0] || 'other';
    const names = x.games.map((y) => y.title.toLowerCase()).join('\n');
    return `${head}<div class="item fx-log${x.undone_at ? ' undone' : ''}" data-kind="${kind}" data-names="${esc(names)}">
      ${g && !many ? `<a href="/game/${g.id}" data-link tabindex="-1" aria-hidden="true">${cover(g)}</a>` : `<span class="fx-log-ic" aria-hidden="true">${icon(x.kind === 'undo' ? 'undo' : many ? 'list' : 'edit')}</span>`}
      <div class="grow"><div class="ttl">${esc(x.label)}</div><div class="sub"><span>${effectLine(x)} · ${fmtTime(x.at)}</span></div>
        ${many ? `<details class="fx-games"><summary class="small link">${x.games.length} games</summary><div class="fx-games-list">${x.games.map((y) => `<a href="/game/${y.id}" data-link class="row small" style="gap:8px">${cover(y)}<span class="ellipsis">${esc(y.title)}</span></a>`).join('')}</div></details>` : ''}</div>${btn}</div>`;
  }).join('');
  view.innerHTML = `<div class="page-h"><div><h1>Recent fixes</h1><p>Every correction you made, and what it did to your hours. Anything here can be undone, one fix or a whole batch.</p></div></div>
    ${rows ? `<div class="row wrap fx-filter" style="gap:8px;margin-bottom:14px"><div class="chips" role="group" aria-label="Show">${KINDS.map(([k, l]) => `<button type="button" class="chip${k === kindOn ? ' on' : ''}" data-kind-on="${k}" aria-pressed="${k === kindOn}">${l}</button>`).join('')}</div>
      <span class="grow"></span><label class="tidy-search fx-find">${icon('search')}<span class="sr-only">Find a game</span><input type="search" id="fx-q" placeholder="Find a game" autocomplete="off"></label></div>` : ''}
    <div class="card">${rows ? `<div class="list dated">${rows}</div>` : emptyState('undo', 'No fixes yet', 'When you merge games, stop counting a copy, change a session or set dates, it shows up here so you can undo it.')}</div>
    ${r.next ? '<p class="small muted" style="text-align:center">The 100 most recent are shown. Older fixes are kept for 120 days.</p>' : ''}`;
  // filters: by kind and by a game's name; a day's heading shows while any of its fixes do
  const filter = () => {
    const q = (view.querySelector('#fx-q')?.value || '').trim().toLowerCase();
    let head = null; let any = false; let shown = 0;
    for (const el of view.querySelectorAll('.list.dated > *')) {
      if (el.classList.contains('day-h')) { if (head) head.hidden = !any; head = el; any = false; continue; }
      const on = (kindOn === 'all' || el.dataset.kind === kindOn) && (!q || el.dataset.names.includes(q));
      el.hidden = !on; any ||= on; if (on) shown++;
    }
    if (head) head.hidden = !any;
    let none = view.querySelector('.fx-none');
    if (!shown && !none) view.querySelector('.list.dated')?.insertAdjacentHTML('afterend', '<p class="muted fx-none">No fixes like that.</p>');
    else if (shown && none) none.remove();
  };
  if (kindOn !== 'all') filter();
  view.querySelector('#fx-q')?.addEventListener('input', filter);
  view.addEventListener('click', async (e) => {
    const k = e.target.closest('[data-kind-on]');
    if (k) {
      kindOn = k.dataset.kindOn;
      view.querySelectorAll('[data-kind-on]').forEach((c) => { const on = c === k; c.classList.toggle('on', on); c.setAttribute('aria-pressed', String(on)); });
      filter();
      return;
    }
    const b = e.target.closest('[data-undo]');
    if (!b) return;
    b.disabled = true;
    try {
      const u = await api(`/changes/${b.dataset.undo}/undo`, { method: 'POST' });
      changeToast(u.change, rerender, b.dataset.kind === 'undo' ? 'Done again' : `Undone${u.kept ? '. Play added since was kept' : ''}`);
      rerender();
    } catch (err) { fail(err); b.disabled = false; }
  });
}
