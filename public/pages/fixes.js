import { modal, toast, esc, searchText, fmtDate, fmtTime, icon, api, fail, cover, rerender, navigate } from '../app.js';
import { changeToast, effectHtml, reverseChange, checkReversal, offersRedo, uncertainSave, verifyFixes } from './fix.js';
import { exactPlaytime } from '../playtext.js';
import { emptyState } from './shared.js';

// =====================================================================
// Recent fixes: every correction you made, newest first, what it did to your hours, and Undo.
// =====================================================================
const hrs = m => exactPlaytime(Math.abs(m));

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
  ['librarian', 'Tidy up', ['librarian']],
  ['dates', 'Dates', ['dates', 'history', 'which_days', 'checkup', 'playthrough', 'playthroughs']],
  ['status', 'Statuses', ['statuses', 'still_playing', 'edit_game']],
  ['merge', 'Merges', ['merge', 'split', 'move', 'merge-accounts', 'match', 'unmatch']],
  ['count', 'Counting', ['same_play', 'dismiss', 'delete_game', 'add_game', 'log_session', 'edit_session', 'delete_session', 'bulk_sessions', 'played_on']],
];


export async function fixesPage(view, stale) {
  const checking=new URLSearchParams(location.search).get('verify')==='1';
  // An old phone snapshot cannot tell whether a write reached the server.
  const load=async path=>{
    const page=await api(path,checking ? {live:true,opening:true} : {});
    if (!Array.isArray(page?.items)) throw new Error('Couldn’t read the recent fixes.');
    return page;
  };
  const showCheck = action => {
    const message = action
      ? `Couldn’t confirm ${action}. Check what changed before trying again.`
      : 'Couldn’t load the latest fixes. Your change may have gone through. Reconnect and check again before repeating it.';
    const nav = view.querySelector('.lr-nav');
    view.innerHTML = `<div class="page-h"><h1>Recent fixes</h1></div>
      <section class="card"><p role="alert">${message}</p>
      <button class="btn primary" id="fix-check-again">${action ? 'Check recent fixes' : 'Check again'}</button></section>`;
    if (nav) view.prepend(nav);
    const check = view.querySelector('#fix-check-again');
    check.onclick = action ? () => navigate(verifyFixes, {replace:true}) : rerender;
    if (view.isConnected) check.focus();
  };
  const retry = err => {
    if (stale()) return;
    if (!checking || err.status === 401) throw err;
    showCheck();
  };
  let r,settings;
  try {
    [r,settings]=await Promise.all([load('/changes?limit=200'),api('/settings',{opening:checking})]);
  } catch(err) { return retry(err); }
  if (stale()) return;
  view.innerHTML = `<div class="page-h"><div><h1>Recent fixes</h1><p>${checking ? 'Look for your change at the top. Open “Before and after” to check the totals.' : 'See how your totals changed and reverse a correction.'}</p></div></div>
    <div class="search">${icon('search')}<input class="input" id="fix-search" type="search" aria-label="Search fixes" placeholder="Search fixes by game or action"></div>
    <div class="lr-switches lr-log-filter" role="group" aria-label="Filter fixes"></div>
    <section class="card" id="fix-log"></section>
    <details class="lr-retain"><summary>Keep up to ${settings.fixes_keep} fixes for ${settings.fixes_days} days</summary>
      <form><div class="lr-fields"><label>Fixes<input required class="input" name="fixes_keep" type="number" inputmode="numeric" min="20" max="2000" value="${settings.fixes_keep}"></label>
      <label>Days<input required class="input" name="fixes_days" type="number" inputmode="numeric" min="7" max="3650" value="${settings.fixes_days}"></label></div>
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
    x.can_undo && !x.repair && (scope === 'redo') === offersRedo(x));
  // Filtering replaces the buttons. Keep the pending action on the view.
  const log = view.querySelector('#fix-log');
  let busy = false;
  function setBusy(value) {
    busy = value;
    for (const button of log.querySelectorAll('[data-undo]')) button.disabled = busy;
  }
  input.oninput = paint;
  function paint() {
    const query = searchText(input.value);
    if (stale()) return;
    let lastDay = '';
    const kinds = KINDS.find(([key]) => key === kind.value)?.[2];
    // The type belongs to the initial edit. Each reversal references the previous row.
    const original=new Map();
    if (kinds) for (let i=r.items.length-1;i>=0;i--) {
      const item=r.items[i];
      original.set(item.id,item.kind==='undo' ? original.get(item.reverts) : item.kind);
    }
    const rows = r.items.filter(x => !kinds || kinds.includes(original.get(x.id))).filter(matches).filter(x => !repairsOnly || x.repair).filter(x => searchText([x.label,x.kind,...x.games.map(g => g.title),...(x.effect?.games || []).map(g => g.title)].join(' ')).includes(query)).map((x) => {
      const day = dayLabel(x.at);
      const head = day !== lastDay ? `<div class="day-h">${day}</div>` : '';
      lastDay = day;
      const g = x.games[0];
      const redo = offersRedo(x);
      const btn = x.repair?.blocked ? '<a class="btn sm" data-link href="/librarian/review?restore=1">Compare restore points</a>'
        : x.repair ? `<button class="btn sm" data-undo="${x.id}" data-repair>Review repair</button>`
        : x.can_undo ? `<button class="btn sm" data-undo="${x.id}" data-kind="${redo ? 'undo' : 'edit'}">${icon(redo ? 'redo' : 'undo')}${redo ? 'Redo' : 'Undo'}</button>`
        : x.undone_at ? '<span class="badge">Undone</span>' : '';
      return `${head}<div class="item fx-log${x.undone_at ? ' undone' : ''}">
        ${g ? `<a href="/game/${g.id}" data-link tabindex="-1" aria-hidden="true">${cover(g)}</a>` : `<span class="fx-log-ic" aria-hidden="true">${icon(x.kind === 'undo' ? 'undo' : 'edit')}</span>`}
        <div class="grow">${x.repair ? '<strong>Earlier transfer changed your total</strong>' : ''}<div class="ttl">${esc(x.label)}</div><div class="sub"><span><span class="whole">${fmtTime(x.at)}</span> · ${effectLine(x)}</span></div>${x.games.length > 1 ? `<details><summary class="small">${x.games.length} games</summary><ul>${x.games.map(game => `<li>${esc(game.title)}</li>`).join('')}</ul></details>` : ''}${x.effect ? `<details><summary class="small">Before and after</summary>${effectHtml(x.effect,x.kind)}</details>` : ''}</div>${btn}</div>`;
    }).join('');
    log.innerHTML = rows ? `<div class="list dated">${rows}</div>` : query || kinds || scope !== 'all' ? 'No matching fixes' : repairsOnly ? '<a href="/librarian/fixes" data-link>No transfer repairs pending. View all fixes</a>' : emptyState('undo', 'No fixes yet', 'Your changes will appear here.');
    if (busy) setBusy(true);
  }
  paint();
  while (r.next && !stale()) {
    let page;
    try { page=await load('/changes?limit=200&before='+r.next); }
    catch(err) { return retry(err); }
    r.items.push(...page.items);
    r.next = page.next;
  }
  if (stale()) return;
  paint();
  log.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-undo]');
    if (!b || busy || stale()) return;
    setBusy(true);
    try {
      if (b.hasAttribute('data-repair')) {
        const path = '/changes/' + b.dataset.undo + '/undo';
        const p = await api(path + '?dry_run=true',{method:'POST',body:{}});
        setBusy(false);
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
      const u = await reverseChange(b.dataset.undo);
      changeToast(u.change, rerender, b.dataset.kind === 'undo' ? 'Done again' : `Undone${u.kept ? '. Play added since was kept' : ''}`);
      rerender();
    } catch (err) {
      const redo = b.dataset.kind === 'undo';
      if (!b.hasAttribute('data-repair') && uncertainSave(err)) {
        if (stale()) checkReversal(err, redo);
        else showCheck(redo ? 'Redo' : 'Undo');
        return;
      }
      setBusy(false);
      const row = log.querySelector(`[data-undo="${b.dataset.undo}"]`)?.closest('.fx-log');
      if (err.status === 409 && row) {
        const hint = row.querySelector('[role="alert"]') || document.createElement('p');
        hint.setAttribute('role','alert');
        hint.textContent = err.message;
        row.append(hint);
      } else fail(err);
    }
  });
}
