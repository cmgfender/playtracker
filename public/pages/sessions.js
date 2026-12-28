import { $, $$, esc, fmtMin, fmtDate, dayLabel, plat, platDot, icon, api, fail, state, plural, outdated } from '../app.js';
import { sessionItem, sessionRows, sameLaunches, groupByDay, sessionStart, emptyState, addPlaySheet, bindSessionEdits, D, dayKey } from './shared.js';
import { fixSheet, fixCall, changeToast } from './fix.js';
import { haptic } from '../app.js';

// =====================================================================
// Sessions
// =====================================================================
// A rapid scroll can move a footer out and back in before an observer
// delivers its records. Recheck the current footer once per scroll frame.
// Detached pages are weak keys, so their loaded session rows can be collected.
const footers = new WeakMap();
let queued = false;
function checkScroll() {
  if (queued || !document.getElementById('s-more')) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    footers.get(document.getElementById('s-more'))?.();
  });
}
window.addEventListener('scroll', checkScroll, { passive:true });
window.addEventListener('scrollend', checkScroll, { passive:true });

const PERIODS_S = [['today', 'Today', 'Today'], ['week', 'This week', 'Week'], ['month', 'This month', 'Month'], ['custom', 'Custom', 'Custom'], ['all', 'All', 'All']];
const SOURCES = [['manual', 'Logged by me'], ['sync', 'From platforms'], ['import', 'Imported']];
const ymd = (t) => dayKey(t);
/** A period's from / to days (YYYY-MM-DD, local), the week starting on the day set in Settings. */
function periodRange(p, custom = {}) {
  const today = new Date(); today.setHours(12, 0, 0, 0);
  if (p === 'today') return { from: ymd(today), to: ymd(today) };
  if (p === 'week') {
    const back = (today.getDay() - (state.settings?.week_starts_on ?? 1) + 7) % 7;
    return { from: ymd(today.getTime() - back * D), to: ymd(today) };
  }
  if (p === 'month') return { from: ymd(new Date(today.getFullYear(), today.getMonth(), 1, 12)), to: ymd(today) };
  if (p === 'custom') return { from: custom.from || '', to: custom.to || '' };
  return { from: '', to: '' };
}
/** The first day of t's week (as a day timestamp), weeks starting on the day set in Settings. */
function weekOf(t) {
  const d = new Date(t); d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() - (state.settings?.week_starts_on ?? 1) + 7) % 7));
  return d.getTime();
}

const PAGE = 150; // sessions read at once
export async function sessions(view, stale) {
  const q0 = new URLSearchParams(location.search);
  // (a day that isn't one, in an address typed by hand, is no limit)
  const dayOf = (k) => { const d = q0.get(k) || ''; return /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d)) ? d : ''; };
  const f = {
    platform: q0.get('platform') || '', game_id: q0.get('game_id') || '',
    // the source chips, history and the search are in the URL like the rest: a reload or a link keeps them
    source: SOURCES.some(([k]) => k === q0.get('source')) ? q0.get('source') : '', q: q0.get('q') || '', kind: q0.get('kind') === 'baseline' ? 'baseline' : 'play',
    period: PERIODS_S.some(([k]) => k === q0.get('period')) ? q0.get('period') : 'all', from: dayOf('from'), to: dayOf('to'),
  };
  if ((f.from || f.to) && !q0.get('period')) f.period = 'custom';
  let cursor = null; let all = []; let total = 0; let totalMin = 0; let selecting = false; let lastPick = null; const sel = new Set();
  // Page cursors order sessions by time. An edit can move a row behind the
  // cursor, and a deletion can let another game reuse its id. Never replace
  // a version the user selected with one from a later page.
  const displayed = new Map();
  // (the later day typed under From is no empty range: the days between the two, whichever is which)
  const range = () => periodRange(f.period, f.period === 'custom' && f.from && f.to && f.from > f.to ? { from: f.to, to: f.from } : f);
  const fetchPage = (reset, limit = PAGE) => {
    const p = new URLSearchParams({ limit: String(limit), kind: f.kind, versions: '1' });
    if (!reset && cursor) p.set('before', cursor);
    const r0 = range();
    if (r0.from) p.set('from', r0.from);
    if (r0.to) p.set('to', r0.to);
    if (f.platform) p.set('platform', f.platform);
    if (f.source) p.set('source', f.source);
    if (f.q) p.set('q', f.q);
    if (f.game_id) p.set('game_id', f.game_id);
    return api(`/sessions?${p}`);
  };
  // Back to a list scrolled far down: as many sessions as it held, or your place isn't there to return to
  const kept = history.state?.y > 0 ? history.state.list?.rows || 0 : 0;
  const upTo = (n) => Math.min(1000, Math.max(PAGE, n)); // (the most the server gives at once)
  const firstPages = async () => {
    try {
      let r = await fetchPage(true, upTo(kept));
      while (r.next && r.items.length < kept) {
        cursor = r.next;
        const more = await fetchPage(false, upTo(kept - r.items.length));
        r = { ...more, items: [...r.items, ...more.items] };
      }
      return r;
    } catch (error) {
      if (kept <= PAGE) throw error;
      return fetchPage(true); // (offline, only the pages read as you scrolled are kept)
    }
  };
  const [lt, first] = await Promise.all([api('/stats/lifetime'), firstPages()]);
  if (stale()) return;
  // nothing played at all yet: no filters or Select to offer, only the way to add some
  const nothing = !lt.sessions && !lt.total_minutes;
  const chip = (attr, value, label, on, title = '') => `<button class="chip${on ? ' on' : ''}" ${attr}="${value}"${title ? ` title="${title}"` : ''}>${label}</button>`;
  view.innerHTML = `
    <div class="page-h"><div><h1>Sessions</h1><p id="s-count" aria-live="polite">&nbsp;</p></div>
      <div class="row h-acts"><button class="btn${nothing ? ' hide' : ''}" id="s-select">${icon('check')}Select</button><button class="btn primary desk-only" id="s-log">${icon('plus')}Add play</button></div></div>
    <div class="toolbar${nothing ? ' hide' : ''}">
      <div class="row wrap s-row1">
        <div class="search grow">${icon('search')}<input class="input" id="s-q" type="search" placeholder="Filter by game" aria-label="Filter sessions by game" value="${esc(f.q)}"></div>
        <select class="input mob-only" id="s-period-sel" aria-label="Period" style="width:auto">${PERIODS_S.map(([k, l]) => `<option value="${k}" ${f.period === k ? 'selected' : ''}>${l}</option>`).join('')}</select><div class="seg desk-only" id="s-period" aria-label="Period">${PERIODS_S.map(([k, l, sh]) => `<button data-period="${k}" class="${f.period === k ? 'on' : ''}"><span class="lg">${l}</span><span class="sm">${sh}</span></button>`).join('')}</div>
      </div>
      <div class="row wrap s-custom ${f.period === 'custom' ? '' : 'hide'}" id="s-custom">
        <label class="small row" style="gap:6px">From <input class="input sm" type="date" id="s-from" value="${esc(f.from)}"></label>
        <label class="small row" style="gap:6px">To <input class="input sm" type="date" id="s-to" value="${esc(f.to)}"></label>
      </div>
      <div class="chips" id="s-chips" role="group" aria-label="Filters">
        <button class="chip${f.platform ? '' : ' on'}" data-p="">All platforms</button>
        ${lt.platforms.map((p) => `<button class="chip${f.platform === p.platform ? ' on' : ''}" data-p="${esc(p.platform)}">${platDot(p.platform)}${esc(plat(p.platform).label)}</button>`).join('')}
        <span class="chip-sep" aria-hidden="true"></span>
        ${SOURCES.map(([k, l]) => chip('data-src', k, l, f.source === k)).join('')}
        ${chip('data-kind', 'baseline', 'Lifetime total only', f.kind === 'baseline', 'Play that counts in your lifetime total but is off the charts: undated history, and sessions you set this way')}
      </div>
    </div>
    <div id="s-bulk" class="card bulk-bar hide"><div class="row wrap"><b id="s-bulk-n">0 selected</b><span class="tiny muted desk-only">Shift-click to select a range</span><span class="grow"></span>
      <button class="btn sm" data-bulk="baseline" title="Keeps the hours in your lifetime total, off days, weeks and streaks">Lifetime total only</button><button class="btn sm" data-bulk="play" title="In your lifetime total and on their days in charts">Count everywhere</button><button class="btn sm danger" data-bulk="delete">${icon('trash')}Delete</button><button class="btn sm ghost" id="s-bulk-x">Done</button></div></div>
    <div class="card" style="padding-top:0"><div class="list" id="s-list"></div><div id="s-more" class="center" style="padding:14px"></div></div>
    <button class="fab" id="fab-log" aria-label="Add play">${icon('plus')}</button>`;
  const list = $('#s-list');
  // what Back needs: how many sessions were here, and which row was at the top of the screen
  const rowsNow = () => [...list.querySelectorAll(':scope > .item')];
  state.longList = {
    now: () => {
      if (stale() || !all.length) return undefined;
      const items = rowsNow();
      const at = items.findIndex((el) => el.getBoundingClientRect().bottom > 160);
      return at < 0 ? { rows: all.length } : { rows: all.length, at, top: Math.round(items[at].getBoundingClientRect().top) };
    },
    row: (at) => (stale() ? null : rowsNow()[at]),
  };
  const dayMin = new Map(); // minutes shown in each day header
  const weeks = new Map(); // week -> { minutes, n } shown in its subtotal row
  // a week subtotal row ahead of each week, once the period is longer than a week
  const spansWeeks = () => { const r = range(); return !r.from || !r.to || (new Date(`${r.to}T12:00`) - new Date(`${r.from}T12:00`)) / D >= 7; };
  const weekText = (w) => `Week of ${fmtDate(w)} · ${plural(weeks.get(w).n, 'session')} · ${fmtMin(weeks.get(w).minutes)}`;
  const dayHead = (grp) => `<div class="day-h" data-day="${grp.day}">${selecting ? `<input type="checkbox" class="check" data-day-sel="${grp.day}" aria-label="Select every session of ${esc(dayLabel(grp.day))}">` : ''}<span class="grow">${dayLabel(grp.day)}</span><span>${fmtMin(grp.minutes)}</span></div>`;
  const rows = (items) => (selecting ? items.map((s) => sessionItem(s, { selectable: true, selected: sel.has(s.id) })).join('') : sessionRows(items));
  const shownWeeks = new Set();
  const html = (groups) => {
    let out = '';
    for (const grp of groups) {
      const w = weekOf(grp.day);
      if (spansWeeks() && !shownWeeks.has(w)) {
        shownWeeks.add(w);
        out += `<div class="week-h" data-week="${w}">${weekText(w)}</div>`;
      }
      out += dayHead(grp) + rows(grp.items);
    }
    return out;
  };
  const count = (items) => { for (const s of items) { const w = weekOf(sessionStart(s)); const x = weeks.get(w) || { minutes: 0, n: 0 }; x.minutes += s.minutes; x.n++; weeks.set(w, x); } };
  const draw = () => {
    const groups = groupByDay(all);
    dayMin.clear(); weeks.clear(); shownWeeks.clear(); count(all);
    for (const grp of groups) dayMin.set(grp.day, grp.minutes);
    list.innerHTML = '';
    list.innerHTML = all.length ? html(groups)
      : f.period !== 'all' || f.q || f.platform || f.source || f.game_id
        ? emptyState('sessions', 'No sessions in this view', 'Nothing matches these filters. Try a different period or clear the filters.', '<button class="btn" data-s-reset>Show all sessions</button>')
        : f.kind === 'baseline' ? emptyState('history', 'Nothing here', 'Undated play from before tracking, and sessions you set to count in the lifetime total only, show up here.', '<button class="btn" data-s-reset>Show all sessions</button>')
          : emptyState('sessions', 'No sessions yet', 'They appear after a sync spots new playtime. You can also add one yourself.', `<button class="btn primary" data-s-log>${icon('plus')}Add play</button>`);
    drawFoot();
  };
  // the next page is appended, not redrawn: the cost stays flat at thousands of rows
  const drawMore = (items) => {
    count(items);
    for (const w of new Set(items.map((s) => weekOf(sessionStart(s))))) { if (!shownWeeks.has(w)) continue; const h = list.querySelector(`.week-h[data-week="${w}"]`); if (h) h.textContent = weekText(w); }
    let batch = '';
    for (const grp of groupByDay(items)) {
      const head = dayMin.has(grp.day) && list.querySelector(`.day-h[data-day="${grp.day}"]`); // the last day continues
      dayMin.set(grp.day, (dayMin.get(grp.day) || 0) + grp.minutes);
      if (head) { head.lastElementChild.textContent = fmtMin(dayMin.get(grp.day)); batch += rows(grp.items); } else batch += html([grp]);
    }
    list.insertAdjacentHTML('beforeend', batch);
    drawFoot();
  };
  const periodName = () => {
    if (f.period === 'custom') { const r = range(); return r.from || r.to ? `${r.from ? fmtDate(new Date(`${r.from}T12:00`)) : '…'} – ${r.to ? fmtDate(new Date(`${r.to}T12:00`)) : 'today'}` : 'All time'; }
    return PERIODS_S.find(([k]) => k === f.period)[1].replace(/^All$/, 'All time');
  };
  const drawFoot = () => {
    $('#s-more').innerHTML = cursor && all.length < total ? '<span class="tiny dim">Loading more…</span>' : (all.length > 20 ? '<span class="tiny dim">That’s everything</span>' : '');
    $('#s-count').innerHTML = `${esc(periodName())} · ${plural(total, 'session')} · ${fmtMin(totalMin, { short: totalMin >= 6000 })}${f.game_id && all[0] ? ` · ${esc(all[0].title)} <a href="/sessions" data-link class="link">show all games</a>` : ''}`;
    $('#s-bulk-n').textContent = `${sel.size} selected`;
    if (retry !== null) { showRetry(); return; }
    // after the new rows have painted: a short list asks for the next page at once
    requestAnimationFrame(() => setTimeout(checkMore));
  };
  let seq = 0; let loading = false; let retry = null;
  const showRetry = () => {
    const more = $('#s-more');
    more.innerHTML = '<button class="btn sm">Try loading sessions again</button>';
    more.firstElementChild.onclick = () => load(retry);
  };
  const load = async (reset = true, initial = null) => {
    if (stale()) return;
    if (reset) clearTimeout(t);
    // only the latest request may draw (fast filter clicks / typing overlap)
    const my = ++seq;
    loading = true;
    let r;
    if (reset) {
      sel.clear();
      lastPick = null;
      cursor = null;
      if (selecting) $('#s-bulk-n').textContent = '0 selected';
      list.inert = true;
      if (all.length) outdated(true, list, $('#s-count'));
    }
    try {
      r = initial ?? await fetchPage(reset);
      if (my !== seq || stale()) return;
      if (reset) displayed.clear();
      for (const row of r.items) {
        if (displayed.has(row.id)) {
          // Includes restoring multiple pages on Back. Retry from one fresh
          // page only, even if the server keeps returning duplicate rows.
          if (reset && !initial) throw new Error('Could not load a consistent list of sessions.');
          fail(sel.size ? 'Sessions changed while you were scrolling. Select your plays again.' : 'Sessions changed. Reloading the list.');
          return load();
        }
        displayed.set(row.id, row);
      }
    } catch (err) {
      if (my !== seq || stale()) return;
      retry = reset;
      if (reset) {
        displayed.clear();
        all = []; total = 0; totalMin = 0;
        list.inert = false;
        list.replaceChildren();
        $('#s-count').textContent = 'Could not load these sessions.';
      }
      showRetry();
      fail(err);
      return;
    } finally { if (my === seq) { loading = false; outdated(false, list, $('#s-count')); } }
    if (my !== seq || stale()) return;
    const more = !reset && all.length;
    retry = null;
    list.inert = false;
    if (reset) all = [...r.items];
    else all.push(...r.items);
    total = r.total; totalMin = r.total_minutes; cursor = r.next;
    // a fold of launches that the page join cut in two is drawn again whole (rare: one redraw)
    const cut = more && !selecting && r.items.length && sameLaunches(all[all.length - r.items.length - 1], r.items[0]);
    if (more && !cut) drawMore(r.items); else draw();
    if (selecting && sel.size) dayBoxes();
  };
  // the next page loads as the end of the list comes near
  const checkMore = () => {
    const el = $('#s-more');
    if (!stale() && retry === null && !loading && cursor && all.length < total && el && !view.hidden && el.getBoundingClientRect().top < innerHeight + 600) load(false);
  };
  const footer = $('#s-more');
  footers.set(footer, checkMore);
  if (typeof IntersectionObserver === 'function') {
    const io = new IntersectionObserver(es => { if (es.at(-1)?.isIntersecting) checkMore(); }, { rootMargin: '600px' });
    io.observe(footer);
  }
  const syncUrl = () => {
    const p = new URLSearchParams();
    if (f.game_id) p.set('game_id', f.game_id);
    if (f.period !== 'all') p.set('period', f.period);
    if (f.period === 'custom') { if (f.from) p.set('from', f.from); if (f.to) p.set('to', f.to); }
    if (f.platform) p.set('platform', f.platform);
    if (f.source) p.set('source', f.source);
    if (f.kind !== 'play') p.set('kind', f.kind);
    if (f.q) p.set('q', f.q);
    history.replaceState(history.state, '', `/sessions${p.toString() ? `?${p}` : ''}`);
  };
  let t;
  $('#s-q').addEventListener('input', (e) => {
    const term = e.target.value.trim();
    if (term === f.q) return;
    clearTimeout(t);
    f.q = term;
    syncUrl();
    // Invalidate the old list immediately, including any page still in flight.
    // A repeated search for the same title must not clear a new selection.
    ++seq;
    loading = true;
    list.inert = true;
    lastPick = null;
    sel.clear();
    if (selecting) { draw(); dayBoxes(); }
    t = setTimeout(() => { if (!stale()) load(); }, 200);
  });
  // a segment on wide screens, a select on a phone; both stay in step
  const setPeriod = (k) => {
    f.period = k;
    $$('#s-period button').forEach((x) => x.classList.toggle('on', x.dataset.period === k));
    $('#s-period-sel').value = k;
    $('#s-custom').classList.toggle('hide', f.period !== 'custom');
    if (f.period === 'custom' && !f.from && !f.to) { const w = periodRange('month'); f.from = w.from; f.to = w.to; $('#s-from').value = f.from; $('#s-to').value = f.to; }
    syncUrl(); load();
  };
  $('#s-period').addEventListener('click', (e) => { const b = e.target.closest('[data-period]'); if (b) setPeriod(b.dataset.period); });
  $('#s-period-sel').addEventListener('change', (e) => setPeriod(e.target.value));
  for (const [id, k] of [['#s-from', 'from'], ['#s-to', 'to']]) $(id).addEventListener('change', (e) => { f[k] = e.target.value; syncUrl(); load(); });
  $('#s-chips').addEventListener('click', (e) => {
    const c = e.target.closest('.chip'); if (!c) return;
    if ('p' in c.dataset) { f.platform = c.dataset.p; $$('[data-p]', view).forEach((x) => x.classList.toggle('on', x === c)); }
    if (c.dataset.src) { f.source = f.source === c.dataset.src ? '' : c.dataset.src; $$('[data-src]', view).forEach((x) => x.classList.toggle('on', x.dataset.src === f.source)); }
    if (c.dataset.kind) { f.kind = f.kind === 'baseline' ? 'play' : 'baseline'; c.classList.toggle('on', f.kind === 'baseline'); }
    syncUrl(); load();
  });
  view.addEventListener('click', (e) => {
    if (e.target.closest('[data-s-log]')) addPlaySheet(null, { onDone: () => load() });
    if (e.target.closest('[data-s-reset]')) {
      clearTimeout(t);
      Object.assign(f, { q: '', platform: '', source: '', game_id: '', kind: 'play', from: '', to: '' });
      $('#s-from').value = $('#s-to').value = '';
      $('#s-q').value = '';
      $$('#s-chips .chip').forEach((x) => x.classList.toggle('on', x.dataset.p === '' || (x.dataset.kind && f.kind === 'baseline')));
      setPeriod('all');
    }
  });
  const toggleSelect = (on) => { selecting = on; sel.clear(); lastPick = null; $('#s-bulk').classList.toggle('hide', !on); list.classList.toggle('picking', on); draw(); };
  $('#s-select').addEventListener('click', () => toggleSelect(!selecting));
  // Done hides the bar it is in: focus goes back to Select, which opened it
  $('#s-bulk-x').addEventListener('click', () => { toggleSelect(false); $('#s-select').focus(); });
  const mark = (id, on) => {
    if (on) sel.add(id); else sel.delete(id);
    const box = list.querySelector(`[data-sel="${id}"]`);
    if (box) { box.checked = on; box.closest('.item').classList.toggle('sel', on); }
  };
  // Group once per selection, not once per row for every day header.
  const dayBoxes = () => {
    const byDay = new Map(groupByDay(all).map(g => [g.day,g.items]));
    for (const b of list.querySelectorAll('[data-day-sel]')) {
      const rows = byDay.get(Number(b.dataset.daySel)) || [];
      b.checked = rows.length > 0 && rows.every(x => sel.has(x.id));
      b.indeterminate = !b.checked && rows.some(x => sel.has(x.id));
    }
  };
  // while selecting, a session is picked wherever its row is pressed: its game's page would drop the selection
  // (before the page's own link handler; a press with Ctrl or Cmd still opens the game in a new tab)
  list.addEventListener('click', (e) => {
    const box = selecting && !e.ctrlKey && !e.metaKey && !e.target.closest('[data-sel]') && e.target.closest('.sess')?.querySelector('[data-sel]');
    if (!box) return;
    e.preventDefault(); e.stopPropagation();
    box.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: e.shiftKey }));
    haptic('selection');
  }, true);
  // shift-click: everything between the last ticked row and this one takes this one's state
  list.addEventListener('click', (e) => {
    const box = e.target.closest('[data-sel]');
    if (!box) return;
    const id = Number(box.dataset.sel);
    if (e.shiftKey && lastPick != null) {
      const ids = all.map((s) => s.id);
      const [a, b] = [ids.indexOf(lastPick), ids.indexOf(id)].sort((x, y) => x - y);
      if (a >= 0 && b >= 0) for (const x of ids.slice(a, b + 1)) mark(x, box.checked);
    }
    lastPick = id;
  });
  list.addEventListener('change', (e) => {
    const day = e.target.dataset.daySel;
    if (day) {
      const group = groupByDay(all).find(g => g.day === Number(day));
      for (const s of group?.items || []) mark(s.id, e.target.checked);
    } else {
      const id = Number(e.target.dataset.sel); if (!id) return;
      mark(id, e.target.checked);
    }
    dayBoxes();
    $('#s-bulk-n').textContent = `${sel.size} selected`;
  });
  $('#s-bulk').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-bulk]'); if (!b || !sel.size || list.inert) return;
    const action = b.dataset.bulk;
    const ids = [...sel];
    const picked = ids.map(id => displayed.get(id));
    const versions = Object.fromEntries(picked.map(x => [x.id, x.version]));
    const n = plural(ids.length, 'session');
    const done = () => { if (!stale()) { toggleSelect(false); load(); } };
    if (action === 'delete') {
      const synced = picked.filter(x => x.source === 'sync' || (x.source === 'inferred' && x.account_id != null)).length;
      const linked = picked.filter(x => x.source === 'import' && x.account_id != null).length;
      const independent = picked.length - synced - linked;
      fixSheet({
        title: `Delete ${n}?`,
        lead: [
          synced ? `${plural(synced, 'platform session')} will leave the charts. Your lifetime total stays the same for this play.` : '',
          linked ? `${plural(linked, 'imported session')} and any notes will be deleted. Your account still counts those minutes as play history.` : '',
          independent ? `${plural(independent, 'session')} will be deleted and the minutes removed from your totals.` : '',
        ].filter(Boolean).join(' '),
        choices: [{ id: 'del', danger: true, label: '', cta: `Delete ${n}`, request: fixCall('/sessions/bulk', { body: { ids, action, versions } }) }],
        onDone: done,
      });
      return;
    }
    try {
      const r = await api('/sessions/bulk', { method: 'POST', body: { ids, action, versions } });
      done();
      changeToast(r.change, () => load(), action === 'baseline' ? `${n}: lifetime total only` : `${n}: counted everywhere`);
    } catch (err) { fail(err); }
  });
  bindSessionEdits(view, () => load());
  $('#s-log').addEventListener('click', () => addPlaySheet(null, { onDone: () => load() }));
  $('#fab-log').addEventListener('click', () => addPlaySheet(null, { onDone: () => load() }));
  await load(true, first);
}
