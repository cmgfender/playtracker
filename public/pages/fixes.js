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
  if (moved.length || e.games.some((g) => !g.before || !g.after)) return moved.length ? 'Time moved between games · same total' : 'Library updated · same total';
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


export async function fixesPage(view, stale) {
  const [r, settings] = await Promise.all([api('/changes?limit=200'), api('/settings')]);
  if (stale()) return;
  view.innerHTML = `<div class="page-h"><div><h1>Recent fixes</h1><p>See how your totals changed and reverse a correction.</p></div></div>
    <div class="search">${icon('search')}<input class="input" id="fix-search" type="search" aria-label="Search fixes" placeholder="Search fixes by game or action"></div>
    <div class="lr-switches lr-log-filter" role="group" aria-label="Filter fixes"></div>
    <section class="card" id="fix-log"></section>
    <details class="lr-retain"><summary>Keep up to ${settings.fixes_keep} fixes for ${settings.fixes_days} days</summary>
      <form><div class="lr-fields"><label>Fixes<input required class="input" name="fixes_keep" type="number" min="20" max="2000" value="${settings.fixes_keep}"></label>
      <label>Days<input required class="input" name="fixes_days" type="number" min="7" max="3650" value="${settings.fixes_days}"></label></div>
      <p class="small muted">Shortening these limits removes older undo records the next time you make a fix.</p><button class="btn">Save limits</button></form></details>
    `;
  view.querySelector('form').onsubmit = async ev => {
    ev.preventDefault();
    const body = Object.fromEntries([...new FormData(ev.target)].map(([k,v]) => [k,Number(v)]));
    try { await api('/settings', { method:'PUT', body }); rerender(); } catch (err) { fail(err); }
  };
  const input = view.querySelector('#fix-search');
  const repairsOnly = new URLSearchParams(location.search).get('review') === 'transfers';
  if (repairsOnly) input.placeholder = 'Search transfer repairs';
  let scope = 'all';
  const kind = document.createElement('select');
  kind.className = 'input sm';
  kind.setAttribute('aria-label', 'Type of fix');
  kind.innerHTML = KINDS.map(([key,label]) => `<option value="${key}">${key === 'all' ? 'All types' : label}</option>`).join('');
  kind.onchange = paint;
  if (!repairsOnly) view.querySelector('.lr-log-filter').after(kind);
  const options = view.querySelector('.lr-log-filter');
  options.innerHTML = repairsOnly ? '<a href="/librarian/fixes" data-link class="link">See all fixes</a>' :
    [['all','All'],['undo','Can undo'],['redo','Can redo'],['undone','Undone']].map(([k,l]) =>
      `<button class="btn sm" data-scope="${k}" aria-pressed="${k === scope}">${l}</button>`).join('');
  options.onclick = e => {
    const b = e.target.closest('[data-scope]');
    if (!b) return;
    scope = b.dataset.scope;
    for (const tab of options.querySelectorAll('button')) tab.setAttribute('aria-pressed',String(b === tab));
    paint();
  };
  const matches = x => scope === 'all' || (scope === 'undone' ? x.undone_at :
    x.can_undo && !x.repair && (scope === 'redo') === (x.kind === 'undo'));
  input.oninput = paint;
  function paint() {
    const query = input.value.trim().toLowerCase();
    if (stale()) return;
    let lastDay = '';
    const kinds = KINDS.find(([key]) => key === kind.value)?.[2];
    const rows = r.items.filter(x => !kinds || kinds.includes(x.kind)).filter(matches).filter(x => !repairsOnly || x.repair).filter(x => [x.label,x.kind,...x.games.map(g => g.title),...(x.effect?.games || []).map(g => g.title)].join(' ').toLowerCase().includes(query)).map((x) => {
      const day = dayLabel(x.at);
      const head = day !== lastDay ? `<div class="day-h">${day}</div>` : '';
      lastDay = day;
      const g = x.games[0];
      const redo = x.redo ?? (x.kind === 'undo');
      const btn = x.repair?.blocked ? '<a class="btn sm" data-link href="/librarian/review?restore=1">Compare restore points</a>'
        : x.repair ? `<button class="btn sm" data-undo="${x.id}" data-repair>Review repair</button>`
        : x.can_undo ? `<button class="btn sm" data-undo="${x.id}" data-kind="${redo ? 'undo' : 'edit'}">${icon(redo ? 'redo' : 'undo')}${redo ? 'Redo' : 'Undo'}</button>`
        : x.undone_at ? '<span class="badge">Undone</span>' : '';
      return `${head}<div class="item fx-log${x.undone_at ? ' undone' : ''}">
        ${g ? `<a href="/game/${g.id}" data-link tabindex="-1" aria-hidden="true">${cover(g)}</a>` : `<span class="fx-log-ic" aria-hidden="true">${icon(x.kind === 'undo' ? 'undo' : 'edit')}</span>`}
        <div class="grow">${x.repair ? '<strong>Earlier transfer changed your total</strong>' : ''}<div class="ttl">${esc(x.label)}</div><div class="sub"><span>${effectLine(x)} · ${fmtTime(x.at)}</span></div>${x.games.length > 1 ? `<details><summary class="small">${x.games.length} games</summary><ul>${x.games.map(game => `<li>${esc(game.title)}</li>`).join('')}</ul></details>` : ''}${x.effect ? `<details><summary class="small">Before and after</summary>${effectHtml(x.effect,x.kind)}</details>` : ''}</div>${btn}</div>`;
    }).join('');
    view.querySelector('#fix-log').innerHTML = rows ? `<div class="list dated">${rows}</div>` : query || kinds || scope !== 'all' ? 'No matching fixes' : repairsOnly ? '<a href="/librarian/fixes" data-link>No transfer repairs pending. View all fixes</a>' : emptyState('undo', 'No fixes yet', 'Your changes will appear here.');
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
