import { yearQuestion, yearAnswer, yearSummary } from '../memories.js';
import { navigate, plural, $, esc, fmtMin, fmtDate, plat, platDot, cover, icon, api, toast, fail, fieldProblem, rerender } from '../app.js';
import { uncertainSave, verifyFixes, changeToast, changesToast, effectHtml, playedOnList } from './fix.js';
import { MEMORY_PARTS, REVIEW_PARTS, reviewPeriod } from '../memory-periods.js';
import { periodPicker, periodChange, evidenceLine, whenDialog, conflictList, sureWord } from './when.js';
import { BRAND } from '../brand.js';
import { cssColor } from '../older.js';

// =====================================================================
// Improve history: answer "when did you play this?" for the least certain games, with what is
// known about each beside it; and a second look at your dates that the evidence disagrees with
// =====================================================================
export async function historyPage(view, stale) {
  const [rev, accts] = await Promise.all([api('/history/review?limit=30'), api('/accounts')]);
  if (stale()) return;
  const steam = (accts.items || accts).filter((a) => a.platform === 'steam');
  const m = rev.meter;
  const all = Object.values(m).reduce((a, x) => a + x, 0);
  const seg = [['high', 'var(--good)', 'Strong clues'], ['manual', 'var(--accent-mark)', 'Set by you'], ['medium', cssColor('color-mix(in srgb, var(--good) 45%, var(--panel))'), 'Some clues'], ['low', 'var(--guess-fill)', 'Rough guess'], ['undated', 'var(--line)', 'Undated']];
  // An unlock suggests a year. It cannot rule out earlier play.
  const review = new Map();
  const years = (it) => {
    const hi = new Date(Math.min(Date.now(), it.evidence.tracking_start || Date.now())).getFullYear();
    const lo = Math.max(1970, Number(it.evidence.copy_launch?.slice(0,4)) || 1970);
    const at = (k) => it.marks?.find((x) => x.key === k)?.at;
    const hint = it.window ? (it.window[0] + it.window[1]) / 2 : at('first_unlock') ?? at('first_played') ?? at('last_played');
    return { hi, lo, guess: hint ? Math.min(hi, Math.max(lo, new Date(hint).getFullYear())) : null };
  };
  // the likely years as chips (one tap answers: the whole year, spread evenly); the rest under "More choices"
  const chipYears = (it) => {
    const y = years(it);
    if (y.guess == null) return [];
    const fromWin = it.window ? [new Date(it.window[0]).getFullYear(), new Date(it.window[1]).getFullYear()] : null;
    let list = fromWin && fromWin[1] - fromWin[0] <= 2 ? Array.from({ length: fromWin[1] - fromWin[0] + 1 }, (_, i) => fromWin[0] + i) : [y.guess - 1, y.guess, y.guess + 1];
    list = list.filter((v) => v >= y.lo && v <= y.hi);
    return list.filter(year => !range(it,year).error);
  };
  const range = (it,year,part='year',until=year) => reviewPeriod({
    year,part,until,release:it.evidence.copy_launch,limit:it.evidence.tracking_start || Date.now(),
  });
  const shortDay = time => fmtDate(time,{year:'numeric',month:'short',day:'numeric'});
  const preview = el => {
    const it = review.get(el.dataset.entry);
    const field = name => el.querySelector('[name='+name+']');
    const year = Number(field('y').value);
    const part = field('p').value;
    const span = field('span');
    const fixed = REVIEW_PARTS.includes(part) || part.startsWith('launch-');
    span.disabled = fixed;
    span.closest('label').hidden = fixed;
    field('y2').classList.toggle('hide', fixed || !span.checked);
    const result = year ? range(it,year,part,!fixed && span.checked ? Number(field('y2').value) : year)
      : {error:'Choose a year to see the dates. If you’re unsure, you can leave the hours undated.'};
    el.querySelector('[data-preview]').textContent = result.error ||
      `${shortDay(result.start)} – ${shortDay(result.end)} · Spread ${fmtMin(it.minutes)} across this period. Your total stays the same.`;
    el.querySelector('[data-answer]').disabled = !!result.error;
    return result;
  };
  const row = (it) => {
    review.set(String(it.entry_id),it);
    const ev = evidenceLine(it);
    const chips = chipYears(it);
    return `<div class="item hist-row" data-entry="${it.entry_id}" data-copy="${esc(it.copy_version || '')}" data-period style="align-items:flex-start;padding:14px 4px">
      ${cover({ title: it.title, cover_url: it.cover_url }, 'sm')}
      <div class="grow stack" style="gap:6px;min-width:0">
        <div class="row between wrap"><a class="ttl" href="/game/${it.game_id}" data-link>${esc(it.title)}</a><b class="nowrap">${fmtMin(it.minutes, { short: it.minutes >= 600 })}</b></div>
        <div class="tiny">${platDot(it.platform)} ${esc(it.account_name || plat(it.platform).label)} · ${it.window
          ? `${BRAND.name}’s guess: <b><span class="whole">${fmtDate(it.window[0], { year: 'numeric', month: 'short' })} –</span> <span class="whole">${fmtDate(it.window[1], { year: 'numeric', month: 'short' })}</span></b>, <span class="conf-${it.confidence}">${sureWord(it.confidence)}</span>`
          : 'Included in your total. Choose a date to include this play in charts.'}${it.window && it.undated ? ` · ${fmtMin(it.undated)} undated` : ''}</div>
        ${ev ? `<div class="tiny muted">${esc(ev)}</div>` : ''}
        ${it.enrich_pending ? '<div class="tiny" style="color:var(--warn-ink)">Achievement times are still being read: the guess may move.</div>' : ''}
        <div class="row wrap hist-q" style="gap:6px">${chips.length ? '<span class="small">Mostly played in</span>' : '<span class="small">Do you remember when?</span>'}${chips.map((y) => `<button type="button" class="chip" data-year="${y}">${y}</button>`).join('')}
          <span class="grow"></span>${it.window && !it.enrich_pending ? `<button class="btn sm" data-confirm>${icon('check')}The guess is right</button>` : ''}
          <button type="button" class="btn sm ghost" data-more aria-expanded="false">${chips.length ? 'More choices' : 'Choose dates'}</button>
          <button type="button" class="btn sm ghost" data-skip>Not now</button></div>
        <div class="row wrap hist-more" style="gap:6px" hidden>
          <output data-preview class="small" aria-live="polite" style="width:100%"></output>
          <button class="btn sm primary" data-answer>${icon('check')}Use this</button>
          <button class="btn sm ghost" data-exact>${icon('edit')}Exact dates…</button>
          <button class="btn sm ghost" data-undated>Leave out of charts</button></div>
      </div></div>`;
  };
  // your dates (or estimates you confirmed) that the evidence disagrees with
  const checkRow = (it) => `<div class="item hist-check" data-entry="${it.entry_id}" data-copy="${esc(it.copy_version || '')}" style="align-items:flex-start;padding:14px 4px">
      ${cover({ title: it.title, cover_url: it.cover_url }, 'sm')}
      <div class="grow stack" style="gap:6px;min-width:0">
        <div class="row between wrap"><a class="ttl" href="/game/${it.game_id}" data-link>${esc(it.title)}</a><b class="nowrap">${fmtMin(it.minutes, { short: it.minutes >= 600 })}</b></div>
        <div class="tiny muted">${platDot(it.platform)} ${esc(it.account_name || plat(it.platform).label)} · ${it.manual.confirmed ? 'you confirmed' : 'you set'} <b><span class="whole">${it.manual.start ? fmtDate(it.manual.start, { year: 'numeric', month: 'short' }) : '…'} –</span> <span class="whole">${it.manual.end ? fmtDate(it.manual.end, { year: 'numeric', month: 'short' }) : '…'}</span></b></div>
        ${evidenceLine(it) ? `<div class="tiny">${esc(evidenceLine(it))}</div>` : ''}
        ${conflictList(it.conflicts)}
        <div class="row wrap" style="gap:6px"><button class="btn sm primary" data-exact>${icon('edit')}Check dates</button>
          <button class="btn sm ghost" data-auto>Use ${BRAND.name}’s guess</button>
          <button class="btn sm ghost" data-keep>Keep mine</button></div>
      </div></div>`;
  const eligible = new Map();
  const unchecked = new Set();
  const selected = () => [...eligible.values()].filter(it => !unchecked.has(it.entry_id));
  function include(items) {
    const reviewing = eligible.size > 1;
    for (const it of items) {
      if (!it.window || !['high','medium'].includes(it.confidence) || it.enrich_pending || eligible.has(it.entry_id)) continue;
      eligible.set(it.entry_id, it);
      // Show more must never silently expand a group someone has reviewed.
      if (reviewing) unchecked.add(it.entry_id);
    }
    renderGroup();
  }
  function removeGuess(el) {
    if (eligible.delete(Number(el.dataset.entry))) renderGroup();
  }
  function countGroup() {
    const button = view.querySelector('#hist-keep-good');
    if (!button) return;
    const count = selected().length;
    button.disabled = !count;
    button.textContent = 'Keep ' + plural(count,'guess','guesses');
  }
  function renderGroup() {
    const box = view.querySelector('#hist-group');
    if (eligible.size < 2) { box.replaceChildren(); return; }
    const open = box.querySelector('details')?.open;
    const month = t => fmtDate(t, {year:'numeric',month:'short'});
    const lines = [...eligible.values()].map(it => `<label class="row">
      <input type="checkbox" data-guess="${it.entry_id}" ${unchecked.has(it.entry_id) ? '' : 'checked'}>
      <span class="grow small"><strong>${esc(it.title)}</strong><br><span class="muted">${esc(it.account_name || plat(it.platform).label)} · ${month(it.window[0])} – ${month(it.window[1])}</span></span>
    </label>`).join('');
    box.innerHTML = `<div class="card hist-good" style="margin-top:16px">
      <h2>Keep estimated dates</h2>
      <p class="small">Choose which dates look right. They’ll stay in place even if new clues arrive. Your hours stay the same.</p>
      <details ${open ? 'open' : ''}><summary class="link">Review ${eligible.size} estimates</summary>${lines}</details>
      <button class="btn sm primary" style="margin-top:12px" id="hist-keep-good"></button>
      <p class="tiny muted">Undo will reverse only this group.</p></div>`;
    countGroup();
  }
  const tabs = [['dates','Review dates'],['add','Add by hand'],...(steam.length ? [['steam','Steam dates']] : [])];
  const params = new URLSearchParams(location.search);
  view.innerHTML = `
    <div class="page-h"><div><h1>Date old games</h1><p>Place earlier play on your timeline. A rough year is enough.</p></div></div>
    <div class="lr-switches" role="group" aria-label="Date tools">${tabs.map(([id,name]) =>
      `<button class="btn sm" data-tool="${id}">${name}</button>`).join('')}</div>
    ${all ? `    <div class="card" data-panel="dates"><div class="card-h"><h2>Playtime by date confidence</h2><span class="small muted"><b class="hist-sure" data-sure="${m.high + m.manual + m.medium}" data-all="${all}">${fmtMin(m.high + m.manual + m.medium)}</b> of ${fmtMin(all)} placed with confidence</span></div>
      <div class="meter" style="height:12px;display:flex">${seg.map(([k, c]) => (m[k] ? `<i style="width:${(m[k] / all) * 100}%;background:${c}" title="${k}"></i>` : '')).join('')}</div>
      <div class="row wrap" style="margin-top:10px;gap:14px">${seg.filter(([k]) => m[k]).map(([k, c, l]) => `<span class="tiny"><span class="dot" style="background:${c}"></span> ${l} ${fmtMin(m[k])}</span>`).join('')}</div>
      <details class="hist-how"><summary class="small link">How the dates are guessed</summary>
        <p class="small muted">Release dates, achievements and first sessions help place earlier play. Changing the dates moves hours between years without changing your lifetime total.</p>
        ${rev.style ? `<p class="small muted">Your estimates also use your play pattern from ${plural(rev.style.games,'game')} tracked from start to finish.</p>` : ''}</details></div>` : ''}
    <div class="card" data-panel="add" id="played-before"><div class="card-h"><h2>Add past play</h2></div>
      <p class="small muted">One game per line. Leave anything you don’t know blank. You can undo all these games together.</p>
      <p class="small"><a class="link" href="/librarian/remember" data-link>Browse games by system</a></p>
      <datalist id="ptb-plats"></datalist>
      <div class="ptb-rows stack" style="gap:8px">${Array.from({ length: 3 }, (_, i) => ptbRow(i === 0)).join('')}</div>
      <div class="row wrap" style="margin-top:10px;gap:8px"><button class="btn sm ghost" id="ptb-more">${icon('plus')}Another line</button><span class="grow"></span><button class="btn sm" id="ptb-preview">See what changes</button><button class="btn sm primary" id="ptb-save" disabled>Add them</button></div>
      <section class="fx-preview" id="ptb-out" aria-live="polite" hidden></section></div>
    ${steam.length ? `<div class="card" data-panel="steam"><div class="card-h"><h2>Steam purchase dates</h2><a class="small link" href="https://store.steampowered.com/account/licenses/" target="_blank" rel="noopener">Open your licenses page${icon('external', 'ic-inline')}</a></div>
      <p class="small muted" style="margin-top:0">Steam never shares when you got a game, but its licenses page lists it. Select the whole table there${window.vestigoApp ? ' (easiest on a computer)' : ' (Ctrl+A works)'}, copy, and paste it here — every matched game gets a start date for its history.</p>
      <div class="field"><textarea class="input" id="lic-text" aria-label="Steam licenses table" rows="4" style="height:auto;padding:10px 12px;font-family:var(--mono, monospace);font-size:12.5px" placeholder="20 Nov, 2015	Counter-Strike: Global Offensive	Steam Store"></textarea></div>
      <div class="row wrap" style="margin-top:10px">${steam.length > 1 ? `<select class="input sm" id="lic-acc" style="width:auto" aria-label="Steam account">${steam.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select>` : `<input type="hidden" id="lic-acc" value="${steam[0].id}">`}
        <button class="btn primary sm" id="lic-go">Import purchase dates</button><span class="tiny muted" id="lic-res"></span></div></div>` : ''}
    ${rev.check?.length ? `<div class="card" style="margin-top:16px" data-panel="dates" id="hist-check"><div class="card-h"><h2>Check your dates</h2><span class="tiny muted">${rev.check.length} game${rev.check.length === 1 ? '' : 's'}</span></div>
      <p class="small muted" style="margin-top:-6px">Dates you set (or estimates you confirmed) that achievements or the platform's own dates disagree with. Check them against what is known, let ${BRAND.name} date them from the evidence, or keep yours.</p>
      ${rev.check.map(checkRow).join('')}</div>` : ''}
    <div id="hist-group" data-panel="dates"></div>
    <div class="card" data-panel="dates" style="margin-top:16px"><div class="card-h"><h2>Least certain first</h2><span class="tiny muted">${plural(rev.total,'entry','entries')}${rev.uncertain_minutes ? ' · ' + fmtMin(rev.uncertain_minutes) + ' uncertain' : ''}</span></div>
      <div id="hist-list">${rev.items.map(row).join('') || `<div class="empty" style="padding:24px"><div class="em-ic">${icon('check')}</div><h2>No dates waiting</h2><p>There are no more dates to estimate. <a class="link" href="/librarian/remember" data-link>Remember old games</a></p></div>`}</div>
      ${rev.total > rev.items.length ? '<button class="btn sm ghost" id="hist-more" style="margin-top:10px">Show more</button>' : ''}</div>`;
  include(rev.items);
  view.querySelector('#hist-group').onchange = e => {
    const box = e.target.closest('[data-guess]');
    if (!box) return;
    const id = Number(box.dataset.guess);
    if (box.checked) unchecked.delete(id); else unchecked.add(id);
    countGroup();
  };
  const choose = id => {
    for (const tab of view.querySelectorAll('[data-tool]')) tab.setAttribute('aria-pressed', String(tab.dataset.tool === id));
    for (const panel of view.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== id;
  };
  for (const tab of view.querySelectorAll('[data-tool]')) tab.onclick = () => choose(tab.dataset.tool);
  choose(params.has('add') || !(all || rev.total || rev.check?.length) ? 'add' : 'dates');
  bindBulk(view, params.get('system'),params.get('title'));
  let offset = rev.items.length;
  // a row answered fades; its toast can take the answer back (and the page then shows it again)
  const done = (el, msg, r) => {
    if (el.matches('.hist-row') && !el.dataset.done) { el.dataset.done = '1'; offset--; removeGuess(el); }
    el.style.opacity = '.45'; el.querySelectorAll('button,select,input').forEach((x) => { x.disabled = true; }); if (msg) changeToast(r?.change, rerender, msg); };
  const lockDates = busy => {
    for (const panel of view.querySelectorAll('[data-panel=dates]')) panel.inert = busy;
  };
  const patch = async (row, body) => {
    const id = row.dataset?.entry ?? row.entry_id;
    const expected_copy = row.dataset?.copy || row.copy_version;
    lockDates(true);
    try {
      const result = await api(`/entries/${id}/history`, { method:'PATCH', body:{ ...body, expected_copy } });
      const change = result?.change;
      if (change?.kind !== 'history' || !Number.isSafeInteger(change.id) || change.id <= 0)
        throw new Error('Unconfirmed date change');
      return result;
    } finally { lockDates(false); }
  };
  function dateError(err, kept = 0) {
    const uncertain = uncertainSave(err);
    if (!uncertain && !kept && err.status !== 409) return fail(err);
    const message = (kept ? 'Kept ' + plural(kept,'guess','guesses') + '. ' : '') +
      (uncertain ? 'Couldn’t confirm the ' + (kept ? 'next ' : '') + 'date change. Check recent fixes before trying again.' : kept ? 'Stopped at the next game. Review the saved dates before continuing.' : err.message);
    const check = uncertain || kept > 0;
    const label = check ? 'Check recent fixes' : 'Review dates again';
    const run = () => check ? navigate(verifyFixes) : rerender();
    if (stale()) return toast(message, {bad:true,action:{label,run}});
    const panels = view.querySelectorAll('[data-panel=dates]');
    const panel = document.createElement('section');
    panel.className = 'card';
    panel.dataset.panel = 'dates';
    panel.hidden = panels[0].hidden;
    panel.innerHTML = `<p role="alert">${esc(message)}</p><button class="btn primary">${label}</button>`;
    panels[0].before(panel);
    for (const old of panels) {
      old.inert = true;
      old.hidden = true;
      old.removeAttribute('data-panel');
    }
    panel.querySelector('button').onclick = run;
    if (panel.hidden) toast(message, {bad:true,action:{label,run}});
    else panel.querySelector('button').focus();
  }
  let revision = 0;
  const invalidateSteam = () => { ++revision; view.querySelector('#lic-res').textContent = ''; };
  view.querySelector('#lic-text')?.addEventListener('input',invalidateSteam);
  view.querySelector('#lic-acc')?.addEventListener('change',invalidateSteam);
  view.addEventListener('change', e => {
    periodChange(e);
    const el = e.target.closest('.hist-row');
    if (!el || !e.target.closest('.hist-more')) return;
    const field = name => el.querySelector('[name='+name+']');
    if ((e.target.name === 'span' && e.target.checked && Number(field('y2').value) < Number(field('y').value)) ||
        (e.target.name === 'y' && !field('span').checked)) field('y2').value = field('y').value;
    if (e.target.name === 'p' && e.target.value.startsWith('launch-')) field('y').value = review.get(el.dataset.entry).evidence.copy_launch.slice(0,4);
    preview(el);
  });
  view.addEventListener('click', async (e) => {
    const ck = e.target.closest('.hist-check');
    if (ck && e.target.closest('[data-exact]')) return whenDialog(Number(ck.dataset.entry), { expectedCopy:ck.dataset.copy, onDone: rerender });
    if (ck && e.target.closest('[data-auto]')) {
      try { done(ck, `Back to ${BRAND.name}’s guess`, await patch(ck, { reset: true })); } catch (err) { dateError(err); }
      return undefined;
    }
    if (ck && e.target.closest('[data-keep]')) {
      try { done(ck, 'Your dates are kept', await patch(ck, { acknowledge: true })); } catch (err) { dateError(err); }
      return undefined;
    }
    const el = e.target.closest('.hist-row');
    const more = e.target.closest('[data-more]');
    if (el && more) {
      const box = el.querySelector('.hist-more');
      if (!box.querySelector('[name=y]')) {
        const it = review.get(el.dataset.entry);
        const launch = it.evidence.copy_launch;
        const parts = launch?.length === 10 ? ['launch-1','launch-3','launch-6',...REVIEW_PARTS] : REVIEW_PARTS;
        const extra = parts.map(key => [key, MEMORY_PARTS[key][2]]);
        box.insertAdjacentHTML('afterbegin', periodPicker({...years(it),extra}));
        box.querySelector('[name=p]').style.maxWidth = '100%';
        if (launch) box.insertAdjacentHTML('afterbegin', `<span class="tiny muted" style="width:100%">Released ${esc(launch.length === 4 ? launch : shortDay(new Date(launch+'T12:00:00').getTime()))}</span>`);
      }
      box.hidden = !box.hidden;
      if (!box.hidden) preview(el);
      more.setAttribute('aria-expanded', String(!box.hidden));
      return undefined;
    }
    const chip = e.target.closest('[data-year]');
    if (el && chip) {
      const y = Number(chip.dataset.year);
      const {start,end,error} = range(review.get(el.dataset.entry),y);
      if (error) return toast(error);
      try {
        const r = await patch(el, { first_played_at: new Date(start).toISOString(), last_played_at: new Date(end).toISOString(), coarse: true, mode: 'auto' });
        done(el, `Dated to ${y}`, r);
      } catch (err) { dateError(err); }
      return undefined;
    }
    if (el && e.target.closest('[data-skip]')) { removeGuess(el); el.remove(); return undefined; }
    if (el && e.target.closest('[data-exact]')) return whenDialog(Number(el.dataset.entry), { expectedCopy:el.dataset.copy, onDone: () => done(el) });
    if (el && e.target.closest('[data-confirm]')) {
      try { done(el, `Kept ${BRAND.name}’s guess`, await patch(el, { confirm: true })); } catch (err) { dateError(err); }
      return;
    }
    if (el && e.target.closest('[data-undated]')) {
      try { done(el, 'Left out of charts. Its hours still count', await patch(el, { mode: 'undated' })); } catch (err) { dateError(err); }
      return;
    }
    if (el && e.target.closest('[data-answer]')) {
      // a period: spread evenly over it (coarse), not front-loaded on its first day
      const {start,end,error} = preview(el);
      if (error) return;
      try {
        const r = await patch(el, { first_played_at: new Date(start).toISOString(), last_played_at: new Date(end).toISOString(), coarse: true, mode: 'auto' });
        done(el, `Re-dated to ${fmtDate(start, { year: 'numeric', month: 'short' })} – ${fmtDate(end, { year: 'numeric', month: 'short' })}`, r);
      } catch (err) { dateError(err); }
      return undefined;
    }
    if (e.target.closest('#hist-keep-good')) {
      const choices = selected();
      const made = [];
      try {
        for (const it of choices) {
          if (stale()) break;
          made.push((await patch(it, { confirm: true })).change);
        }
        if (made.length) changesToast(made, 'Kept ' + plural(made.length,'guess','guesses'));
        if (!stale()) rerender();
      } catch (err) { dateError(err, made.length); }
      return undefined;
    }
    if (e.target.closest('#hist-more')) {
      const control = e.target.closest('#hist-more');
      control.disabled = true;
      try {
        const start = offset;
        const more = await api(`/history/review?limit=30&offset=${start}`);
        if (stale() || start !== offset) return;
        offset += more.items.length;
        view.querySelector('#hist-list').insertAdjacentHTML('beforeend', more.items.map(row).join(''));
        include(more.items);
        if (offset >= more.total || !more.items.length) control.remove();
      } catch (err) { fail(err); }
      finally { control.disabled = false; }
      return;
    }
    if (e.target.closest('#lic-go')) {
      const text = $('#lic-text').value.trim();
      if (!text) return fieldProblem($('#lic-text').closest('.field'), $('#lic-text'), 'Paste the licenses table first');
      invalidateSteam();
      const request = revision;
      const account = $('#lic-acc').value;
      const url = (dry) => `/accounts/${account}/licenses${dry ? '?dry_run=true' : ''}`;
      try {
        const p = await api(url(true), { method: 'POST', body: { text } });
        if (stale() || request !== revision) return;
        $('#lic-res').innerHTML = `Preview: ${plural(p.licenses, 'license')} · ${plural(p.matched, 'game')} matched · ${p.history_redated} would be re-dated${p.unmatched ? ` · ${p.unmatched} not in library (bundles, DLC, removed)` : ''} <button class="btn sm primary" id="lic-apply">Apply</button>`;
        $('#lic-apply').addEventListener('click', async ev => {
          const apply = ev.currentTarget;
          if (request !== revision || apply.disabled) return;
          apply.disabled = true;
          try {
            const r = await api(url(false), { method: 'POST', body: { text } });
            if (stale() || request !== revision) return;
            $('#lic-res').textContent = `${plural(r.licenses, 'license')} read · ${plural(r.matched, 'game')} matched · ${r.history_redated} re-dated`;
            toast(`Purchase dates added to ${plural(r.matched, 'game')}`);
          } catch (err) { apply.disabled = false; fail(err); }
        });
      } catch (err) { fail(err); }
    }
  });
}

// ---------------------------------------------------------------------
// Games you played before Vestigo: many playthroughs in one go (POST /playthroughs/bulk)
// ---------------------------------------------------------------------
function ptbRow(example = false) {
  const yr = new Date().getFullYear();
  return `<div class="ptb-row">
    <input class="input sm" name="title" placeholder="${example ? 'Super Mario Bros. 3' : 'Game'}" aria-label="Game">
    <input class="input sm" name="on" list="ptb-plats" placeholder="${example ? 'NES' : 'Console'}" aria-label="Played on">
    <input class="input sm" name="year" type="number" inputmode="numeric" min="1950" max="${yr}" placeholder="${example ? '1990' : 'Year'}" aria-label="Year">
    <input class="input sm" name="hours" type="number" inputmode="decimal" min="0.01" step="any" placeholder="Hours" aria-label="Hours, roughly (optional)">
    <select class="input sm" name="status" aria-label="Status"><option value="">Just played</option><option value="beaten">Beaten</option><option value="kept">Beat it and kept playing</option><option value="playing">Still playing</option><option value="paused">Taking a break</option><option value="completed">Completed (100%)</option><option value="dropped">Dropped</option></select>
    <button class="btn sm ghost icon-only" data-ptb-del aria-label="Remove this line">${icon('x')}</button>
    <div class="ptb-milestone"></div></div>`;
}

function bindBulk(view, system, title) {
  const box = view.querySelector('#played-before');
  if (!box) return;
  if (title) box.querySelector('[name=title]').value = title.slice(0,200);
  // the page may be left or redrawn before the list arrives (as fix.js does)
  playedOnList().then((items) => {
    const input = box.querySelector('[name=on]');
    const match = items?.find(x => x.platform === system);
    if (input && match && !input.value) { input.value = match.label; stale(); }
    const dl = box.querySelector('#ptb-plats'); if (dl) dl.innerHTML = (items || []).map((x) => `<option value="${esc(x.label)}">`).join(''); });
  const out = box.querySelector('#ptb-out'); const save = box.querySelector('#ptb-save');
  const rows = () => [...box.querySelectorAll('.ptb-row')].map((r) => {
    const v = (n) => r.querySelector(`[name=${n}]`).value.trim();
    if (!v('title')) return null;
    const h = Number(v('hours'));
    const status = v('status') === 'kept' ? 'beaten' : v('status');
    const confirmed = r.querySelector('[data-confirm-year]')?.checked;
    // (not played on after the ending: the result is dated where the play ends, which only the server
    // knows when many hours run on from a launch day into the next year)
    const dated = yearAnswer(status,v('year'),confirmed);
    if (dated.status_year && v('status') !== 'kept') dated.status_year = 'end';
    return { ...dated, title: v('title'), platform: v('on') || 'other', ...(v('year') ? { year: Number(v('year')) } : {}), ...(h > 0 ? { minutes: Math.round(h * 60) } : {}), ...(v('status') === 'kept' ? {status:'beaten',kept_playing:true} : v('status') ? { status: v('status') } : {}) };
  }).filter(Boolean);
  let revision = 0, approved;
  const stale = () => { ++revision; approved = null; save.disabled = true; out.hidden = true; };
  box.addEventListener('input',e=>{
    e.target.setCustomValidity?.('');
    stale();
    const row=e.target.closest('.ptb-row');
    if (!row || !e.target.matches('[name=status],[name=year],[name=title],[name=on]')) return;
    const status=row.querySelector('[name=status]').value;
    const year=row.querySelector('[name=year]');
    const asked=year.validity.valid && yearQuestion(status==='kept'?'beaten':status,year.value);
    // (ticked unless you untick it; "when this play ended", because many hours of a game out late in a year run on)
    const label=asked && (status==='kept' ? asked : ({beaten:'I beat it when this play ended',completed:'I got 100% when this play ended',dropped:'I stopped when this play ended'})[status]);
    const was=row.querySelector('[data-confirm-year]');
    row.querySelector('.ptb-milestone').innerHTML=label ? `<label><input type="checkbox" data-confirm-year ${!was || was.checked ? 'checked' : ''}> ${esc(label)}</label>` : '';
  });
  box.addEventListener('click', async (e) => {
    if (e.target.closest('#ptb-more')) { box.querySelector('.ptb-rows').insertAdjacentHTML('beforeend', ptbRow()); box.querySelector('.ptb-row:last-child [name=title]').focus(); return; }
    const del = e.target.closest('[data-ptb-del]');
    if (del) { del.closest('.ptb-row').remove(); stale(); return; }
    if (e.target.closest('#ptb-preview')) {
      stale();
      const request = revision;
      for (const row of box.querySelectorAll('.ptb-row')) {
        const title = row.querySelector('[name=title]');
        const hasPlay = [...row.querySelectorAll('[name=year],[name=hours],[name=status]')].some(input=>input.value);
        title.setCustomValidity(hasPlay && !title.value.trim() ? 'Add the game title for this play or remove the line.' : '');
        if (!title.reportValidity()) return;
        for (const input of row.querySelectorAll('input[type=number]')) if (!input.reportValidity()) return;
      }
      const list = rows();
      if (!list.length) { toast('Type a game on the first line', { bad: true }); return; }
      out.hidden = false; out.innerHTML = '<h3>What changes</h3><p class="fx-note pulse">Working it out…</p>';
      try {
        const p = await api('/playthroughs/bulk?dry_run=true', { method: 'POST', body: { rows: list } });
        if (request !== revision) return;
        approved = list;
        const memories = list.filter(x=>x.kept_playing || yearSummary(x)).map(x=>{
          const note=x.kept_playing ? 'Beat it and kept playing. '+(x.minutes ? 'Hours include all your play.' : 'Hours unknown.')+' ' : '';
          const dated=x.status_year==='end' ? ({beaten:'You beat it when this play ended.',completed:'You got 100% when this play ended.',dropped:'You stopped when this play ended.'})[x.status] : yearSummary(x);
          return `<p><b>${esc(x.title)}</b> · ${note}${dated || 'No finish date added.'}</p>`;
        }).join('');
        out.innerHTML = `<h3>What changes</h3>${memories}${effectHtml(p.effect, p.kind)}`;
        save.disabled = false; save.textContent = list.length === 1 ? 'Add it' : `Add ${list.length} plays`;
      } catch (err) { if (request !== revision) return; out.innerHTML = `<h3>What changes</h3><p class="fx-warn">${icon('info', 'ic-inline')}${esc(err.message)}</p>`; }
      return;
    }
    if (e.target.closest('#ptb-save') && !save.disabled && approved) {
      box.inert = true;
      save.disabled = true;
      try {
        const r = await api('/playthroughs/bulk', { method: 'POST', body: { rows: approved } });
        if (title) {
          const url = new URL(location.href);
          url.searchParams.delete('title');
          history.replaceState(history.state,'',url);
        }
        changeToast(r.change, rerender);
        rerender();
      } catch (err) { fail(err); box.inert = false; save.disabled = false; }
    }
  });
}
