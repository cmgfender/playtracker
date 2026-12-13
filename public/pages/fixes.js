import { modal, toast, esc, fmtMin, fmtDate, fmtTime, icon, api, fail, cover, rerender } from '../app.js';
import { changeToast, effectHtml } from './fix.js';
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
  const [r, settings] = await Promise.all([api('/changes?limit=200'), api('/settings')]);
  if (stale()) return;
  view.innerHTML = `<div class="page-h"><h1>Recent fixes</h1><a class="btn sm" href="/librarian" data-link>${icon('book')}Librarian</a></div>
    <div class="search">${icon('search')}<input class="input" id="fix-search" type="search" aria-label="Search fixes" placeholder="Search fixes by game or action"></div>
    <details class="lr-retain"><summary>Keep up to ${settings.fixes_keep} fixes for ${settings.fixes_days} days</summary>
      <form><div class="lr-fields"><label>Fixes<input required class="input" name="fixes_keep" type="number" min="20" max="2000" value="${settings.fixes_keep}"></label>
      <label>Days<input required class="input" name="fixes_days" type="number" min="7" max="3650" value="${settings.fixes_days}"></label></div>
      <p class="small muted">Shortening these limits removes older undo records the next time you make a fix.</p><button class="btn">Save limits</button></form></details>
    <section class="card" id="fix-log"></section>`;
  view.querySelector('form').onsubmit = async ev => {
    ev.preventDefault();
    const body = Object.fromEntries([...new FormData(ev.target)].map(([k,v]) => [k,Number(v)]));
    try { await api('/settings', { method:'PUT', body }); rerender(); } catch (err) { fail(err); }
  };
  const input = view.querySelector('#fix-search');
  const repairsOnly = new URLSearchParams(location.search).get('review') === 'transfers';
  if (repairsOnly) input.placeholder = 'Search transfer repairs';
  input.oninput = paint;
  function paint() {
  const query = input.value.trim().toLowerCase();
    if (stale()) return;
    let lastDay = '';
    const rows = r.items.filter(x => !repairsOnly || x.repair).filter(x => [x.label,x.kind,...x.games.map(g => g.title),...(x.effect?.games || []).map(g => g.title)].join(' ').toLowerCase().includes(query)).map((x) => {
      const day = dayLabel(x.at);
      const head = day !== lastDay ? `<div class="day-h">${day}</div>` : '';
      lastDay = day;
      const g = x.games[0];
      const btn = x.repair?.blocked ? '<a class="btn sm" data-link href="/librarian">Compare restore points</a>'
        : x.repair ? `<button class="btn sm" data-undo="${x.id}" data-repair>Review repair</button>`
        : x.can_undo ? `<button class="btn sm" data-undo="${x.id}" data-kind="${x.kind}">${icon(x.kind === 'undo' ? 'redo' : 'undo')}${x.kind === 'undo' ? 'Redo' : 'Undo'}</button>`
        : x.undone_at ? '<span class="badge">Undone</span>' : '';
      return `${head}<div class="item fx-log${x.undone_at ? ' undone' : ''}">
        ${g ? `<a href="/game/${g.id}" data-link tabindex="-1" aria-hidden="true">${cover(g)}</a>` : `<span class="fx-log-ic" aria-hidden="true">${icon(x.kind === 'undo' ? 'undo' : 'edit')}</span>`}
        <div class="grow">${x.repair ? '<strong>Earlier transfer changed your total</strong>' : ''}<div class="ttl">${esc(x.label)}</div><div class="sub"><span>${effectLine(x)} · ${fmtTime(x.at)}</span></div>${x.effect ? `<details><summary class="small">Before and after</summary>${effectHtml(x.effect,x.kind)}</details>` : ''}</div>${btn}</div>`;
    }).join('');
    view.querySelector('#fix-log').innerHTML = rows ? `<div class="list dated">${rows}</div>` : query ? 'No matching fixes' : repairsOnly ? '<a href="/fixes" data-link>No transfer repairs pending. View all fixes</a>' : emptyState('undo', 'No fixes yet', 'Your changes will appear here.');
  }
  paint();
  while (r.next && !stale()) {
    const page = await api('/changes?limit=200&before=' + r.next);
    r.items.push(...page.items);
    r.next = page.next;
  }
  if (stale()) return;
  paint();
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-undo]');
    if (!b) return;
    b.disabled = true;
    try {
      if (b.hasAttribute('data-repair')) {
        const path = '/changes/' + b.dataset.undo + '/undo';
        const p = await api(path + '?dry_run=true',{method:'POST',body:{}});
        b.disabled = false;
        if (stale()) return;
        modal({title:'Repair this transfer?', body:`<p>Restore the two copies to their state just before the incorrect undo. The later transfer or correction stays in place.</p>
          <p>Lifetime total · <strong>${p.before} to ${p.after} minutes</strong></p>
          <p>A recovery copy will be saved first. Use that copy if you need to reverse this repair.</p>`,
          foot:'<button class="btn" data-close>Cancel</button><button class="btn solid" id="repair-transfer">Save copy and repair</button>',
          onMount(sheet,close) {
            const confirm = sheet.querySelector('#repair-transfer');
            confirm.onclick = async () => {
              confirm.disabled = true;
              try {
                const result = await api(path,{method:'POST',body:{repair:p.version}});
                close();
                toast('Transfer repaired. Recovery copy saved as ' + result.safety);
                rerender();
              } catch (error) { close(); fail(error); }
            };
          }});
        return;
      }
      const u = await api(`/changes/${b.dataset.undo}/undo`, { method: 'POST' });
      changeToast(u.change, rerender, b.dataset.kind === 'undo' ? 'Done again' : `Undone${u.kept ? '. Play added since was kept' : ''}`);
      rerender();
    } catch (err) {
      if (err.status === 409 && b.closest('.fx-log')) {
        const row = b.closest('.fx-log');
        const hint = row.querySelector('[role="alert"]') || document.createElement('p');
        hint.setAttribute('role','alert');
        hint.textContent = err.message;
        row.append(hint);
      } else fail(err);
      b.disabled = false;
    }
  });
}
