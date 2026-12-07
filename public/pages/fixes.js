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
    return `${head}<div class="item fx-log${x.undone_at ? ' undone' : ''}">
      ${g ? `<a href="/game/${g.id}" data-link tabindex="-1" aria-hidden="true">${cover(g)}</a>` : `<span class="fx-log-ic" aria-hidden="true">${icon(x.kind === 'undo' ? 'undo' : 'edit')}</span>`}
      <div class="grow"><div class="ttl">${esc(x.label)}</div><div class="sub"><span>${effectLine(x)} · ${fmtTime(x.at)}</span></div></div>${btn}</div>`;
  }).join('');
  view.innerHTML = `<div class="page-h"><div><h1>Recent fixes</h1><p>Every correction you made, and what it did to your hours. Anything here can be undone.</p></div></div>
    <div class="card">${rows ? `<div class="list dated">${rows}</div>` : emptyState('undo', 'No fixes yet', 'When you merge games, stop counting a copy, change a session or set dates, it shows up here so you can undo it.')}</div>
    ${r.next ? '<p class="small muted" style="text-align:center">The 100 most recent are shown. Older fixes are kept for 120 days.</p>' : ''}`;
  view.addEventListener('click', async (e) => {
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
