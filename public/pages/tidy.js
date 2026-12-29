import { esc, fmtMin, fmtHours, fmtDate, plat, platDot, cover, icon, api, fail, rerender, plural, navigate, ago, state, applyBadges, stillWanted } from '../app.js';
import { fixSheet, fixCall, changeToast, statusSuggestSheet, REVIEW_PAGE_SIZE, stillPlayingSheet, playthroughSheet } from './fix.js';
import { dateWords } from './statusdates.js';
import { whenDialog } from './when.js';
import { dayKey } from './shared.js';
import { BRAND } from '../brand.js';

// =====================================================================
// Checkup (Tidy up): the whole library at a glance. Fix in one go (dates and statuses Vestigo can
// fill in, each reviewed as a ticked list with one Undo), Worth a look (things that may be wrong),
// and one game's checkup (everything known about it, where each fact comes from, what to fix).
// GET /librarian/checkup, /librarian/checks/:id, /games/:id/checkup (services/librarian.js).
// =====================================================================

/** Each check in words: what it does, why, its button, and the date it fills. */
const FILLS = {
  'start-dates': { ic: 'play', title: 'Review start dates', what: 'start date', cta: (n) => `Add ${plural(n, 'start date')}`,
    why: 'See when you first played each game and where the date came from.',
    lead: 'Select the dates you want to add. A year or month is enough.' },
  'completed-dates': { ic: 'trophy', title: 'Add 100% dates from achievements', what: '100% date', cta: (n) => `Add ${plural(n, '100% date')}`,
    why: 'Completed games with every achievement: the day the last one unlocked is the day you finished.',
    lead: 'These games are Completed and every achievement is unlocked, so the day of the last one is the day you got to 100%.' },
  'dropped-dates': { ic: 'clock', title: 'Add dropped dates', what: 'dropped date', cta: (n) => `Add ${plural(n, 'dropped date')}`,
    why: 'Dropped games with no date: the last day you played them is likely when you stopped.',
    lead: 'The last day you played each of these is likely when you stopped. Tick the ones that are right.' },
  'beaten-dates': { ic: 'trophy', title: 'Add finish dates', what: 'finish date', cta: (n) => `Add ${plural(n, 'finish date')}`,
    why: 'Beaten games with no date: when you last played them is likely when you finished. With a date they count in that year’s review.',
    lead: 'You last played each of these then, which is likely when you beat it. Tick the ones that are right, and leave out games you went back to.' },
};
const FINDINGS = {
  'before-release': { title: 'Check release dates', why: 'Compare the play with its edition. Early access and imported copies can have different dates.' },
  'start-after-play': { title: 'Started after you played it', why: 'Your start date is later than your first play or first achievement.' },
  'finished-no-play': { title: 'Finished, but no play at all', why: 'Marked Beaten or Completed with no hours and no achievements.' },
  gone: { title: 'Gone from your account', why: 'Your playtime still counts. Only exclude a copy if the hours are wrong or counted twice.' },
  'too-long': { title: 'Far longer than the game takes', why: 'Five times a full playthrough or more: left running, or counted twice.' },
  'no-details': { title: 'No game details', why: 'Not matched, so no release date or time to beat.', quiet: true },
};
/** "Nov 19, 2025", which stays on one line in a sentence. */
const wholeDay = (t) => fmtDate(t, { day: 'numeric', month: 'short', year: 'numeric' }).replace(/ /g, '\u00a0');
/** Where a fill's value comes from, in words. */
const fromWords = (x) => ({
  platform: x.sure === false ? `${plat(x.platform).label} says ${x.at ? wholeDay(x.at) : 'then'}, but another copy was played before ${BRAND.name} was watching` : `${plat(x.platform).label} says you first played it then`,
  yours: 'From a play you added',
  file: x.value?.length === 4 ? 'Your file gives only the year. No day will be added' : x.value?.length === 7 && x.sure ? 'Your file gives only the month. No day will be added' : 'From the file you imported',
  tracked: `${BRAND.name} saw your very first session`,
  first_achievement: `Your first achievement came ${x.at ? wholeDay(x.at) : 'then'}`,
  achievements: 'The day your last achievement unlocked',
  last_play: x.value?.length === 10 ? 'The last day you played it' : 'When you last played it',
}[x.from] || '');
const covers = (list) => `<span class="tidy-covers" aria-hidden="true">${(list || []).map((g) => `<span>${cover({ title: g.title, cover_url: g.cover_url, id: g.game_id })}</span>`).join('')}</span>`;
const pill = (n, cls = '') => `<span class="badge ${cls}">${Number(n).toLocaleString()}</span>`;

/** The sidebar badge: what may be wrong (findings that need you, not the quiet ones) and "Still playing?". */
export const waitingCount = (c) => c.findings.filter((f) => !FINDINGS[f.id]?.quiet).reduce((a, f) => a + f.count, 0) + c.still_playing.count;

// ---------------------------------------------------------------------
// The Checkup page
// ---------------------------------------------------------------------
export async function tidyPage(view, stale) {
  const [c, rev] = await Promise.all([api('/librarian/checkup'), api('/history/review?limit=1').catch(() => null)]);
  if (stale()) return;
  state.badges = { ...state.badges, tidy: waitingCount(c) };
  applyBadges();
  const m = c.meters;
  const hist = rev?.meter ? Object.values(rev.meter).reduce((a, x) => a + x, 0) : 0;
  const good = rev?.meter ? rev.meter.high + rev.meter.manual + rev.meter.medium : 0;
  const meter = (label, have, of, sub, href, unit = '') => `<a class="kpi tidy-meter" href="${href}" data-link>
      <div class="label">${label}</div><div class="value">${unit ? fmtHours(have, 0) : have.toLocaleString()} <small>of ${unit ? `${fmtHours(of, 0)}h` : of.toLocaleString()}</small></div>
      <div class="tidy-bar" aria-hidden="true"><i style="width:${of ? Math.round((have / of) * 100) : 0}%"></i></div><div class="sub">${sub}</div></a>`;
  const quick = (id, ic, title, why, n, sample, cta = `Review ${n.toLocaleString()}`) => `<div class="item tidy-quick" data-quick="${id}">
      <span class="tidy-ic" aria-hidden="true">${icon(ic)}</span>
      <div class="grow"><div class="ttl">${title} ${pill(n, 'accent')}</div><div class="small muted">${why}</div>${covers(sample)}</div>
      <button class="btn sm" data-quick="${id}">${cta}</button></div>`;
  const quicks = [
    c.statuses.count && quick('statuses', 'library', 'Choose game statuses', 'Review suggestions based on recent play, achievements and games with no play recorded.', c.statuses.count, c.statuses.sample),
    ...c.fills.filter((f) => f.count).map((f) => quick(f.id, FILLS[f.id].ic, FILLS[f.id].title, `${FILLS[f.id].why}${f.sure < f.count ? ` ${f.sure ? `${f.sure.toLocaleString()} recorded, ` : ''}${(f.count - f.sure).toLocaleString()} likely.` : ''}`, f.count, f.sample)),
    c.still_playing.count && quick('still', 'clock', 'Playing, but not touched in 3 months', 'Pause them, mark them beaten or keep playing.', c.still_playing.count, c.still_playing.sample),
  ].filter(Boolean);
  const looks = c.findings.filter((f) => f.count);
  const dupN = m.duplicates.counted_twice + m.duplicates.suggestions + m.duplicates.different_games;
  const look = (id, n, sample) => `<a class="fix-item${FINDINGS[id].quiet ? '' : ' warn'}" href="/librarian/checkup/check/${id}" data-link>
      <span class="fix-ic" aria-hidden="true">${icon(FINDINGS[id].quiet ? 'search' : 'info')}</span>
      <span class="grow"><span class="t">${FINDINGS[id].title}</span><span class="d">${n === 1 && sample?.[0] ? esc(sample[0].title) : FINDINGS[id].why}</span></span>
      ${pill(n, FINDINGS[id].quiet ? '' : 'warn')}<span class="fix-chev" aria-hidden="true">${icon('chevR')}</span></a>`;
  const tool = (href, ic, t, d, n = 0) => `<a class="fix-item" href="${href}" data-link><span class="fix-ic" aria-hidden="true">${icon(ic)}</span><span class="grow"><span class="t">${t}</span><span class="d">${d}</span></span>${n ? pill(n, 'warn') : ''}<span class="fix-chev" aria-hidden="true">${icon('chevR')}</span></a>`;
  view.innerHTML = `<div class="page-h"><div><h1>Fill in dates and statuses</h1><p>${BRAND.name} looks over your whole library for what is missing or looks wrong. You see every change before it is made, and one Undo takes a whole batch back.</p></div></div>
    <div class="stack">
      <div class="tidy-find" role="search"><label class="tidy-search">${icon('search')}<span class="sr-only">Check one game</span>
        <input id="tidy-q" type="search" autocomplete="off" placeholder="Check one game" aria-controls="tidy-hits"></label>
        <div class="tidy-hits list" id="tidy-hits" hidden></div></div>
      <div class="kpis k4 tidy-meters">
        ${meter('Games with a status', m.statuses.have, m.statuses.of, m.statuses.can_fill ? `${m.statuses.can_fill.toLocaleString()} more your platforms can tell` : m.statuses.of ? 'Nothing to suggest' : 'No games yet', m.statuses.can_fill ? '/librarian/checkup/check/statuses' : '/library')}
        ${meter('Start dates known', m.start_dates.have, m.start_dates.of, m.start_dates.can_fill ? `${m.start_dates.can_fill.toLocaleString()} ready to review` : m.start_dates.likely ? `${m.start_dates.likely.toLocaleString()} likely` : m.start_dates.of ? 'Of the games you played' : 'No games played yet', '/librarian/checkup/check/start-dates')}
        ${meter('Hours on good dates', good, hist, rev?.total ? `${plural(rev.total, 'entry', 'entries')} to date` : hist ? 'All dated from clues or by you' : `None from before ${BRAND.name}`, '/librarian/dates', 'h')}
        ${meter('Games counted once', Math.max(0, m.statuses.of - m.duplicates.counted_twice), m.statuses.of, dupN ? `${plural(dupN, 'pair')} to look at` : m.statuses.of ? 'Nothing counted twice' : 'No games yet', '/librarian/duplicates')}
      </div>
      <section class="card" aria-labelledby="tidy-quick-h"><div class="card-h"><h2 id="tidy-quick-h">Fix in one go</h2><span class="small muted">You check the list first</span></div>
        <div class="list">${quicks.join('') || `<p class="muted row" style="gap:8px">${icon('check', 'ic-inline')}Nothing to fill in right now.</p>`}</div></section>
      <section class="card fix-card" aria-labelledby="tidy-look-h"><div class="card-h"><h2 id="tidy-look-h">Worth a look</h2><span class="small muted">May be wrong: open one to see why</span></div>
        ${looks.length ? `<div class="fix-list">${looks.map((f) => look(f.id, f.count, f.sample)).join('')}</div>` : `<p class="muted row" style="gap:8px">${icon('check', 'ic-inline')}Nothing looks wrong.</p>`}</section>
      <section class="card fix-card" aria-labelledby="tidy-tools-h"><div class="card-h"><h2 id="tidy-tools-h">Tools</h2></div><div class="fix-list">
        ${tool('/librarian/duplicates', 'dupes', 'Duplicates', 'Games counted twice and names to merge', dupN)}
        ${tool('/librarian/dates', 'history', 'Dates of old play', rev?.total ? `${plural(rev.total, 'entry', 'entries')} played before ${BRAND.name}: say roughly when` : `Say roughly when you played games from before ${BRAND.name}`)}
        ${tool('/librarian/fixes', 'undo', 'Recent fixes', 'Everything you changed, with Undo')}
      </div></section>
    </div>`;
  bindSearch(view);
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-quick]');
    if (!b) return;
    const id = b.dataset.quick;
    try { navigate(`/librarian/checkup/check/${id}`);
    } catch (err) { fail(err); }
  });
}

/** "Check one game": your library's titles as you type; Enter or a tap opens the checkup. */
function bindSearch(view) {
  const q = view.querySelector('#tidy-q'); const out = view.querySelector('#tidy-hits');
  let names = null; let t = 0;
  const fold = value => value.normalize('NFKD').toLowerCase().replace(/[\p{M}\s\p{P}]/gu,'');
  const show = async () => {
    const s = fold(q.value);
    if (s.length < 2) { out.hidden = true; return; }
    names ||= await api('/games/names').then((r) => r.items || r).catch(() => []);
    if (s !== fold(q.value)) return;
    const hits = names.filter(g=>fold(g.title || '').includes(s)).sort((a,b)=>Number(fold(b.title)===s)-Number(fold(a.title)===s)).slice(0,8);
    out.hidden = false;
    out.innerHTML = hits.map((g) => `<a class="item" href="/librarian/checkup/game/${g.id}" data-link>${cover({ title: g.title, cover_url: g.cover_url, id: g.id })}<span class="grow ttl ellipsis">${esc(g.title)}</span>${icon('chevR', 'ic-16')}</a>`).join('') || '<p class="small muted" style="padding:10px 0">No game by that name.</p>';
  };
  q.addEventListener('input', () => { clearTimeout(t); out.replaceChildren(); out.hidden=true; t = setTimeout(show, 120); });
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const a = !out.hidden && out.querySelector('a'); if (a) { e.preventDefault(); navigate(a.getAttribute('href')); } } });
}

// ---------------------------------------------------------------------
// One check: a fill (ticked list, What changes, one button) or a finding (each game with its fix)
// ---------------------------------------------------------------------
function reviewSelection(id, rows) {
  const game_ids = [...new Set(rows.map(x=>x.game_id))];
  if (id !== 'gone' || rows.some(x=>!x.why.copy_version)) return { game_ids };
  return { game_ids, copies:rows.map(x=>({
    game_id:x.game_id, entry_id:x.why.entry_id, copy_version:x.why.copy_version,
  })) };
}

const copySource = w => [...new Set([w.account_name, w.system || plat(w.platform).label].filter(Boolean))].join(' · ');
const findingName = (id,x) => id === 'gone'
  ? x.title + ' · ' + copySource(x.why) + ' · ' + fmtMin(x.why.minutes)
  : x.title;

export async function checkPage(view, id, stale) {
  const r = await api('/librarian/checks/'+encodeURIComponent(id));
  if (stale()) return;
  const back = '<a class="small link tidy-back" href="/librarian/checkup" data-link>'+icon('back','ic-inline')+'Dates and statuses</a>';
  const {items,kind} = r, fill = kind==='fill', finding = kind==='finding';
  const statuses = kind === 'statuses';
  const backlogOnly = statuses && items.length && items.every(x => x.status === 'backlog');
  const F = FILLS[id] || FINDINGS[id] || (kind==='still'
    ? {title:'Still playing?',lead:'Choose the games you want to update together. Keep the rest for later.'}
    : backlogOnly ? {title:'Build your backlog',lead:'Pick games you want to play later. You can search for more, then review your choices before saving.'}
    : {title:'Review suggested statuses',lead:'Pick games across pages and searches. Review your choices before saving.'});
  const heading = `<div class="page-h"><div>${back}<h1>${esc(F.title)}</h1><p>${esc(F.lead || F.why)}</p></div></div>`;
  if (!items.length) {
    view.innerHTML = heading + '<section class="empty"><div class="em-ic">'+icon('check')+'</div><h2>All caught up</h2><p>No games need this check.</p><a class="btn" href="/librarian/checkup" data-link>Back to dates and statuses</a></section>';
    return;
  }
  const size = REVIEW_PAGE_SIZE;
  const single = items.length === 1;
  const label = x => fill ? (x.sure ? 'Recorded' : 'Likely') : kind==='statuses'
    ? ({playing:'Playing',completed:'Completed',backlog:'Backlog'})[x.status]
    : kind==='still' ? (x.days_idle == null ? 'No play date' : x.days_idle >= 365 ? 'Over a year' : 'Under a year')
    : ({year:'Launch window',yours:'Your play',first_achievement:'Achievement',file:'Import',platform:'Platform',tracked:'Tracked'})[x.why?.from] || '';
  const date = x => x.value || x.why?.first_play || (x.last_played_at || x.why?.since ? dayKey(x.last_played_at || x.why.since) : '');
  const systems = x => x.systems || (x.platform ? [plat(x.platform).label] : []);
  const all = fn => [...new Set(items.flatMap(fn).filter(Boolean))].sort();
  const source = x => ({file:'Imported file',yours:'Your plays',platform:'Platform',tracked:'Tracked play',first_achievement:'Achievement',achievements:'Achievement',last_play:'Last play'})[x.from] || '';
  const sources = fill ? all(source) : [];
  const accounts = id==='gone' ? all(x=>x.why.account_name) : [];
  const facets = all(label), hardware = all(systems), years = all(x=>date(x).slice(0,4)).reverse();
  const options = (list,any) => '<option value="">'+any+'</option>'+list.map(v=>`<option>${esc(v)}</option>`).join('');
  const prefs = history.state?.checkup;
  const saved = !single && prefs?.id===id ? prefs : {};
  const hasDates = years.length>0;
  const choices = new Set();
  let offset = saved.offset || 0, shown = [], filtered = [], busy = false;
  // fills are picked a page at a time, unless every recorded one was picked in one go
  let wide = false;
  // what one tap can pick: every suggested status, every recorded date (a likely date is a guess, looked at page by page)
  const every = () => (statuses ? filtered : fill ? filtered.filter(x=>x.sure) : []);
  const fold = text => String(text || '').normalize('NFKD').toLowerCase().replace(/[\p{M}\s\p{P}]/gu,'');
  view.innerHTML = heading + `<div class="check-desk">
    <div class="card check-controls" ${single?'hidden':''}>
      <div class="check-search"><input type="search" class="input" aria-label="Search these games" placeholder="${id==='gone'?'Game or account':'Search these games'}" maxlength="120"><button type="button" class="btn sm" data-filters aria-expanded="false" aria-controls="check-options">Filters</button></div>
      <div id="check-options" hidden>
      <div class="check-filters">
        ${accounts.length>1 ? '<label>Account<select class="input" data-for="account">'+options(accounts,'All accounts')+'</select></label>' : ''}
        ${hardware.length>1 ? '<label>Platform<select class="input" data-for="system">'+options(hardware,'All platforms')+'</select></label>' : ''}
        ${sources.length>1 ? '<label>Date source<select class="input" data-for="source">'+options(sources,'All sources')+'</select></label>' : ''}
        ${years.length>1 ? '<label>Year<select class="input" data-for="year">'+options(years,'All years')+'</select></label>' : ''}
        <label>Sort by<select class="input" data-for="sort"><option value="">Suggested</option><option value="az">Title A–Z</option><option value="za">Title Z–A</option>${hasDates ? '<option value="recent">Newest first</option><option value="early">Oldest first</option>' : ''}</select></label>
      </div>
      ${facets.length>1 ? '<div class="check-chips" role="group" aria-label="Narrow results">'+['',...facets].map(f=>`<button type="button" class="btn sm" data-facet="${esc(f)}">${esc(f || 'All')} <span>${f ? items.filter(x=>label(x)===f).length : items.length}</span></button>`).join('')+'</div>' : ''}
      </div>
      <div class="check-active" hidden><span></span><button type="button" class="btn ghost sm" data-reset>Clear filters</button></div>
    </div>
    <div class="check-summary" ${single && finding?'hidden':''}><span role="status" aria-live="polite"></span><button type="button" class="btn ghost sm" data-page-all>Select page</button><button type="button" class="btn ghost sm" data-every hidden></button></div>
    <div class="check-rows"></div>
    <div class="check-pages"></div>
    <section class="card tidy-apply"><div class="check-summary"><span id="tidy-say" aria-live="polite"></span>${finding ? '' : '<button class="btn ghost sm" type="button" data-clear-picks aria-label="Clear all selections">Clear</button>'}<button type="button" class="btn primary" id="tidy-go"><span></span></button></div></section>
  </div>`;
  const q = s => view.querySelector(s);
  const fields = [...view.querySelectorAll('[data-for]')];
  const search = q('input[type=search]');
  search.value = saved.query || '';
  for (const field of fields) field.value = saved[field.dataset.for] || '';
  let facet = facets.includes(saved.facet) ? saved.facet : '';
  function line(x,index) {
    const title = esc(x.title), devices = esc(systems(x).join(' · '));
    const why = finding ? findingWhy(id,x) : fill ? esc(fromWords(x)) : statuses ? (x.status === 'backlog' ? 'No play recorded' : esc(x.why))
      : x.last_played_at ? 'Last played '+esc(ago(x.last_played_at)) : 'No recorded play date';
    const badge = fill && x.from==='file' && x.sure ? 'From file' : label(x);
    const controls = finding ? `<div class="check-buttons">${findingActs(id,x).map(([l,a],i)=>`<button type="button" class="btn sm${i?' ghost':' primary'}" data-act="${a}">${esc(l)}</button>`).join('')}</div>` : '';
    return `<div class="item check-row ${finding?'tidy-finding':'tidy-pick'}" data-g="${x.game_id}" data-idx="${index}">
      <label class="check-select" ${single && finding?'hidden':''}><input type="checkbox" aria-label="Select ${esc(findingName(id,x))}" data-g="${x.game_id}" ${choices.has(x)?'checked':''}></label>
      ${cover({title:x.title,cover_url:x.cover_url,id:x.game_id})}
      <div class="grow"><a class="ttl" href="/librarian/checkup/game/${x.game_id}" data-link>${title}</a>
        ${id==='gone' ? '' : `<div class="check-meta">${devices}${badge?` <span class="badge${x.sure?' good':''}">${esc(badge)}</span>`:''}</div>`}
        ${fill?'<b class="check-date">'+esc(dateWords(x.value))+'</b>':''}
        <div class="small muted">${why}</div>${controls}</div>
      </div>`;
  }
  const selected = () => statuses || wide ? [...choices] : shown.filter(x=>choices.has(x));
  const pageSelected = () => shown.every(x=>choices.has(x));
  function say() {
    const picks = selected();
    const n = picks.length;
    const all = q('[data-page-all]');
    all.hidden = shown.length < 2;
    all.textContent = pageSelected() ? 'Clear page' : 'Select page';
    const list = every(), many = q('[data-every]');
    many.hidden = filtered.length <= size || list.length <= 1 || list.every(x=>choices.has(x));
    many.textContent = 'Select all '+list.length.toLocaleString()+(fill && list.length < filtered.length ? ' recorded' : '');
    if (q('[data-clear-picks]')) q('[data-clear-picks]').hidden = !statuses && !wide;
    const go = q('#tidy-go');
    q('.tidy-apply').hidden = !n;
    go.disabled = !n || busy;
    q('#tidy-say').textContent = n===1 ? (id==='gone' ? picks[0].why.account_name || picks[0].title : picks[0].title) : n.toLocaleString()+(statuses || wide ? ' selected' : ' selected on this page');
    go.querySelector('span').textContent = !n ? 'Select games' : fill ? F.cta(n) : (id==='gone'?'Keep hours':finding?'Mark reviewed':'Review')+' ('+n+')';
  }
  function draw() {
    const params = Object.fromEntries(fields.map(f=>[f.dataset.for,f.value]));
    const {year,system,sort,source:origin,account} = params;
    const active = [account,system,year,origin,facet,sort && q('[data-for=sort]').selectedOptions[0].text].filter(Boolean);
    q('[data-filters]').textContent = active.length ? 'Filters ('+active.length+')' : 'Filters';
    q('.check-active').hidden = !active.length;
    q('.check-active span').textContent = active.join(' · ');
    const term = fold(search.value);
    filtered = items.filter(x=>(!term || fold(findingName(id,x)).includes(term)) && (!account || x.why.account_name===account) && (!system || systems(x).includes(system)) && (!year || date(x).startsWith(year)) && (!origin || source(x)===origin) && (!facet || label(x)===facet));
    if (sort==='az' || sort==='za') filtered.sort((a,b)=>a.title.localeCompare(b.title,undefined,{numeric:true})*(sort==='az'?1:-1));
    if (sort==='recent' || sort==='early') filtered.sort((a,b)=>!date(a)-!date(b) || date(a).localeCompare(date(b))*(sort==='early'?1:-1));
    offset = Math.min(offset,Math.max(0,Math.floor((filtered.length-1)/size)*size));
    history.replaceState({...history.state,checkup:{id,offset,facet,query:search.value,...params}},'');
    shown = filtered.slice(offset,offset+size);
    if (!statuses && !wide) choices.clear();
    for (const b of view.querySelectorAll('[data-facet]')) b.setAttribute('aria-pressed',String(b.dataset.facet===facet));
    const range = filtered.length>size ? (offset+1)+'–'+(offset+shown.length)+' of ' : '';
    q('.check-summary [role=status]').textContent = range+(filtered.length===items.length ? (id==='gone' ? plural(items.length,'copy','copies') : plural(items.length,'game')) : plural(filtered.length,'match','matches')+' · '+items.length+' total');
    q('.check-rows').innerHTML = shown.length ? '<div class="card list">'+shown.map((x,i)=>`<div data-group="${x.sure?'sure':'likely'}">${line(x,i)}</div>`).join('')+'</div>'
      : '<div class="card empty"><h2>No matches</h2><p>Try another title or clear your filters.</p><button type="button" class="btn" data-reset>Show all games</button></div>';
    q('.check-pages').innerHTML = filtered.length<=size?'':`<button class="btn" data-page="-1" ${!offset?'disabled':''}>Previous</button><span>${1+offset/size} / ${Math.ceil(filtered.length/size)}</span><button class="btn" data-page="1" ${offset+size>=filtered.length?'disabled':''}>Next</button>`;
    say();
  }
  const filter = () => {offset=0;draw();};
  search.oninput = filter;
  for (const f of fields) f.onchange = filter;
  const desk=q('.check-desk');
  desk.onchange=e=>{
    if (!e.target.matches('input[type=checkbox]')) return;
    const x=shown[Number(e.target.closest('[data-idx]').dataset.idx)];
    if(e.target.checked) choices.add(x); else choices.delete(x);
    say();
    // The newly visible action bar should never cover the date just chosen.
    if (e.target.checked) {
      const row = e.target.closest('.check-row').getBoundingClientRect();
      const bar = q('.tidy-apply').getBoundingClientRect();
      const overlap = Math.min(row.bottom - bar.top + 10,row.top - 75);
      if (overlap>0 && bar.top<innerHeight) window.scrollBy(0,Math.ceil(overlap));
    }
  };
  desk.onclick = async e=>{
    if (busy) return;
    const b=e.target.closest('button');
    if (!b) {
      if (!finding && !e.target.closest('a,label,input,select') && e.target.closest('.check-row')) e.target.closest('.check-row').querySelector('input').click();
      return;
    }
    if (b.hasAttribute('data-filters')) {
      const panel = q('#check-options');
      panel.hidden = !panel.hidden;
      b.setAttribute('aria-expanded',String(!panel.hidden));
      return;
    }
    if (b.hasAttribute('data-reset')) {if (!b.closest('.check-active')) search.value='';facet='';fields.forEach(f=>f.value='');filter();search.focus();return;}
    if (b.hasAttribute('data-facet')) {facet=b.dataset.facet;filter();return;}
    if (b.dataset.page) {
      offset+=Number(b.dataset.page)*size;draw();
      (shown.length>1 ? q('[data-page-all]') : q('.check-row input'))?.focus({preventScroll:true});
      q('.check-controls').scrollIntoView({block:'start'});
      return;
    }
    if (b.hasAttribute('data-clear-picks')) {
      choices.clear();wide=false;
      for (const box of desk.querySelectorAll('input[type=checkbox]')) box.checked=false;
      say();search.focus();return;
    }
    if (b.hasAttribute('data-every')) {
      wide = true;
      for (const x of every()) choices.add(x);
      for (const box of desk.querySelectorAll('input[type=checkbox]')) box.checked=choices.has(shown[Number(box.closest('[data-idx]').dataset.idx)]);
      say();q('#tidy-go').focus({preventScroll:true});return;
    }
    if (b.hasAttribute('data-page-all')) {
      const on=!pageSelected();
      for (const x of shown) { if (on) choices.add(x); else choices.delete(x); }
      for (const box of desk.querySelectorAll('input[type=checkbox]')) box.checked=on;
      say();return;
    }
    try {
      if (b.dataset.act) {
        const x=shown[Number(b.closest('[data-idx]').dataset.idx)];
        b.disabled=true;
        try {await findingAct(id,b.dataset.act,x,x.game_id);} finally {b.disabled=false;}
        return;
      }
      if (b.id!=='tidy-go') return;
      const picked=selected();
      if(!picked.length) return;
      if (kind==='still') return stillPlayingSheet(picked);
      if (kind==='statuses') return statusSuggestSheet({items:picked},{selected:true});
      if (finding) {
        const count = id === 'gone' ? (picked.length === 1 ? '1 copy' : picked.length + ' copies') : plural(picked.length,'game');
        return fixSheet({onRefresh:rerender,title:id==='gone' ? 'Keep hours for '+count+'?' : 'Mark '+count+' as right?',lead:id === 'gone' ? 'These copies will leave this list. Their hours will still count.' : 'These games will leave this check. No play history will change.',
          intro:'<ul>'+picked.map(x=>'<li>'+esc(findingName(id,x))+'</li>').join('')+'</ul>',
          choices:[{id:'keep',label:'',cta:id==='gone'?'Keep hours':'Mark reviewed',request:fixCall('/librarian/checks/'+id+'/dismiss',{body:reviewSelection(id,picked)})}]});
      }
      busy=true;desk.inert=true;say();
      const res=await api('/librarian/checks/'+id+'/apply',{method:'POST',body:{items:picked.map(x=>({game_id:x.game_id,value:x.value}))}});
      if (stale()) return;
      changeToast(res.change,rerender,res.count ? 'Added '+plural(res.count,F.what)+(res.stale?' · '+res.stale+' changed and were skipped':'') : 'No dates changed');
      if (r.items.length>size) rerender(); else navigate('/librarian/checkup',{replace:true});
    } catch(err) {busy=false;desk.inert=false;say();fail(err);}
  };
  draw();
}


/** A finding's line for one game, in words. */
function findingWhy(id, x) {
  const w = x.why || {};
  if (id === 'before-release' && w.from === 'year') return `Your ${w.released.slice(0,4)} estimate starts in January. This release arrived ${esc(dateWords(w.released))}. Keep your hours and move the start.`;
  if (id === 'before-release' && w.catalog_day) return `You started on ${esc(dateWords(w.first_play))}. The catalog lists ${esc(dateWords(w.catalog_day))}, and the North American release was ${esc(dateWords(w.released))}. Keep your dates if you played the earlier version.`;
  if (id === 'before-release' && w.from === 'file') return `Your file says ${esc(dateWords(w.first_play))}. The matched edition is dated ${esc(dateWords(w.released))}. Check which version you played.`;
  if (id === 'before-release') return `First played ${esc(dateWords(w.first_play))}${w.from === 'first_achievement' ? ' (an achievement)' : ''}, and the matched release is dated ${esc(dateWords(w.released))}.`;
  if (id === 'start-after-play') return `You set Started ${esc(dateWords(w.started_on))}, but you played it by ${esc(dateWords(w.first_play))}.`;
  if (id === 'finished-no-play') return `Marked ${w.status === 'completed' ? 'Completed' : 'Beaten'}, with no hours and no achievements.`;
  if (id === 'gone') return `<span class="missing-source">${esc(copySource(w))}</span>
    <span class="missing-since"><b>${w.minutes ? fmtMin(w.minutes)+' counted' : 'No hours recorded'}</b> · Missing since ${esc(fmtDate(w.since))}</span>`;
  if (id === 'too-long') return `${fmtMin(w.minutes, { short: true })} counted, about ${w.times} times a full playthrough (${fmtMin(w.typical, { short: true })}).`;
  if (id === 'no-details') return 'Not matched: no release date or time to beat.';
  return '';
}
/** A finding's own fix for one game: [label, data-act]. */
function findingActs(id, x) {
  if (id==='gone') return x.why.minutes ? [['Keep hours','right'],['Exclude copy','stop-count']] : [['Keep copy','right'],['Exclude copy','stop-count']];
  return [...findingFixes(id,x),['This is right','right']];
}
function findingFixes(id, x) {
  const w = x.why || {};
  if (id === 'before-release' && w.from === 'year') return [['Review dates','repair-launch'],['Open game','open']];
  if (id === 'before-release') return [['Check edition and dates','tools'],['Open game','open']];
  if (id === 'start-after-play' && w.value) return [[`Use ${dateWords(w.value)}`, 'use-start']];
  if (id === 'finished-no-play') return [['Add the play', 'add-play']];
  return [['Open the game', 'open']];
}

/** Run a finding's fix (shared by its page and a game's checkup). */
async function findingAct(id, act, x, gid) {
  const title = esc(x.title);
  if (act === 'repair-launch') {
    const w = x.why;
    const dates = start => esc(dateWords(start))+' – '+esc(dateWords(w.released.slice(0,4)+'-12-31'));
    const preview = () => `<div class="launch-diff"><span>Before</span><span>${dates(w.first_play)}</span><span>After</span><strong>${dates(w.released)}</strong></div><p class="small">${fmtMin(w.minutes)} of play · Total unchanged</p>`;
    fixSheet({ title:'Start at release?', lead:`${title} · Move only this play into the months it was available.`,
      choices:[{id:'repair',label:'',preview,cta:'Move start to release',request:fixCall('/librarian/repair-launch',{body:{game_id:gid,entry_id:w.entry_id,released:w.released,end:w.end,minutes:w.minutes}})}] });
  } else if (act === 'right') {
    const res = await api(`/librarian/checks/${id}/dismiss`, { method: 'POST', body: reviewSelection(id,[x]) });
    changeToast(res.change, rerender, id==='gone' ? 'Kept '+findingName(id,x) : `${findingName(id,x)}: marked as right`);
    rerender();
  } else if (act === 'tools') {
    navigate('/librarian/review?game='+gid);
  } else if (act === 'open') {
    navigate(`/game/${gid}`);
  } else if (act === 'use-start') {
    fixSheet({ title: `Start ${title} ${x.why.value.length === 10 ? 'on' : 'in'} ${esc(dateWords(x.why.value))}?`, lead: `You set ${esc(dateWords(x.why.started_on))}, but you were playing it by ${esc(dateWords(x.why.first_play))}.`,
      choices: [{ id: 'use', label: '', cta: `Use ${esc(dateWords(x.why.value))}`, request: fixCall(`/games/${gid}/dates`, { method: 'PATCH', body: { started_on: x.why.value } }) }] });
  } else if (act === 'stop-count') {
    fixSheet({ onRefresh:rerender, title: 'Exclude this copy?', lead: `<b>${title}</b> · ${esc(copySource(x.why))}<br>${x.why.minutes ? 'Your total will drop by '+fmtMin(x.why.minutes)+'.' : 'Future play on this copy won’t count.'} Your history stays saved.`,
      choices: [{ id: 'stop', label: '', cta: 'Exclude copy', request: fixCall(`/entries/${x.why.entry_id}`, { method: 'PATCH', body: { excluded: true, expected_copy:x.why.copy_version } }) }] });
  } else if (act === 'add-play') {
    const wanted = stillWanted();
    const g = await api(`/games/${gid}`);
    if (wanted()) playthroughSheet(g);
  }
}

// ---------------------------------------------------------------------
// One game's checkup
// ---------------------------------------------------------------------
const MARK = { released: 'Matched edition', first_platform: 'First played (platform)', first_yours: 'Your play', first_file: 'First played (file)', first_tracked: 'First session', first_achievement: 'First achievement', tracking_start: `${BRAND.name} started`, last_played: 'Last played' };

export async function gameCheckupPage(view, idStr, stale) {
  const id = Number(idStr);
  const [g, k] = await Promise.all([api(`/games/${id}`), api(`/games/${id}/checkup`)]);
  if (stale()) return;
  const s = k.suggestions;
  const editionDay = t => dateWords(new Date(t).toISOString().slice(0,10));
  const day = (t) => (t ? wholeDay(t) : '');
  // what to fix: each a sentence, why, and the fix as the first button
  const todo = [];
  const sug = (sev, t, why, acts) => todo.push(`<div class="item tidy-todo" style="align-items:flex-start"><span class="badge ${sev === 'warn' ? 'warn' : 'accent'}">${sev === 'warn' ? 'Check' : 'Suggestion'}</span>
      <div class="grow"><div class="ttl">${t}</div><div class="small muted" style="margin:2px 0 8px">${why}</div><div class="row wrap" style="gap:8px">${acts.map(([l, a, extra = ''], i) => `<button class="btn sm${i ? ' ghost' : ' primary'}" data-act="${a}" ${extra}>${esc(l)}</button>`).join('')}</div></div></div>`);
  for (const [index,f] of s.findings.entries()) sug('warn', FINDINGS[f.id].title, findingWhy(f.id, f), findingActs(f.id, f).map(([l, a]) => [l, a, `data-finding="${f.id}" data-finding-index="${index}"`]));
  for (const f of s.fills) {
    const v = esc(dateWords(f.value));
    sug('accent', `Add a ${FILLS[f.id].what}: ${v}?`, `${esc(fromWords(f))}.${f.sure ? '' : ' Only the month is used: you may have started a little earlier.'}`, [[`Use ${dateWords(f.value)}`, 'fill', `data-fill="${f.id}"`], ['Not this', 'skip-fill', `data-fill="${f.id}"`]]);
  }
  if (s.status) sug('accent', `Set it to ${esc({ completed: 'Completed', playing: 'Playing', backlog: 'Backlog' }[s.status.status] || s.status.status)}?`, `${esc(s.status.why)}. It has no status yet.`, [['Set it', 'status'], ['Not this', 'skip-status']]);
  if (s.still_playing) sug('accent', 'Still playing?', `Marked Playing, ${s.still_playing.last_played_at ? `last played ${ago(s.still_playing.last_played_at)}` : 'with no play in 3 months'}.`, [['Answer', 'still']]);
  const rough = g.entries.filter((e) => e.history && !e.excluded && e.history.confidence === 'low' && !e.history.manual && e.history.mode === 'auto');
  for (const e of rough) sug('warn', `${fmtMin(e.history.minutes, { short: e.history.minutes >= 600 })} on rough dates`, `Played before ${BRAND.name} was watching${e.account_name ? ` on ${esc(e.account_name)}` : ''}. ${e.history.window ? `Spread over ${esc(fmtDate(e.history.window[0], { month: 'short', year: 'numeric' }))} – ${esc(fmtDate(e.history.window[1], { month: 'short', year: 'numeric' }))} by a rough guess.` : 'On no date yet.'} The hours are real and always count; only the dates are a guess.`, [['Say when you played', 'when', `data-entry="${e.id}"`], ['The guess is fine', 'confirm', `data-entry="${e.id}"`]]);
  if (s.duplicates.counted_twice) sug('warn', 'Maybe counted twice', 'Two copies may report the same play.', [['Open Duplicates', 'dupes']]);
  for (const p of s.duplicates.merge) sug('warn', 'Maybe the same game twice', `${esc(g.title)} and ${esc(p.other.title)} look like one game.`, [['Open Duplicates', 'dupes']]);
  // what Vestigo knows, each with where it comes from
  const fp = k.first_play;
  const firstText = fp?.sure ? [esc(dateWords(fp.sure.on)), esc(fromWords({ ...fp.sure, at: fp.sure.t }))] : fp?.likely ? [`Likely ${esc(dateWords(fp.likely.on))}`, esc(fromWords({ ...fp.likely, at: fp.likely.t, sure: false }))] : ['Not known', 'No first play recorded'];
  const ach = g.achievements;
  const D = g.dates || {};
  const dateCell = (r) => (D[r]?.on ? esc(dateWords(D[r].on)) : '—');
  const facts = [
    ['Hours', fmtMin(g.minutes), g.entries.length > 1 ? `${g.entries.filter((e) => !e.excluded).length} copies together` : esc(g.entries[0]?.account_name || plat(g.entries[0]?.platform).label || '')],
    [`Tracked by ${BRAND.name}`, g.summary?.tracked_minutes ? `${fmtMin(g.summary.tracked_minutes)} in ${plural(g.summary.sessions, 'session')}` : 'None yet', g.summary?.tracking_since ? `since ${day(g.summary.tracking_since)}` : ''],
    [`Before ${BRAND.name}`, g.summary?.baseline_minutes || g.summary?.estimated_minutes ? fmtMin((g.summary.baseline_minutes || 0) + (g.summary.estimated_minutes || 0)) : 'None', `What the platforms reported when ${BRAND.name} started`],
    ['First played', firstText[0], firstText[1]],
    ['Last played', k.last_played_on || (k.last_played_at ? day(k.last_played_at) : 'Not known'), ''],
    ['Achievements', ach?.total ? `${ach.unlocked} of ${ach.total}${fp?.first_unlock ? ` · first ${day(fp.first_unlock)}` : ''}` : 'None read', ach?.total ? 'From your platforms' : ''],
    ['Matched edition', k.release ? editionDay(k.release.at) : 'Not known', k.release ? esc(k.details?.name || 'Game details') : (k.details ? 'Not matched' : 'Game details are off')],
    ['Status', esc({ unset: 'No status', backlog: 'Backlog', playing: 'Playing', paused: 'Paused', completed: 'Completed (100%)', beaten: 'Beaten', dropped: 'Dropped', wishlist: 'Wishlist' }[g.status] || g.status), g.status === 'unset' ? '' : 'You set it'],
    ['Started · Beaten · 100%', ...(['started', 'beaten', 'completed'].some((r) => D[r]?.on) ? [`${dateCell('started')} · ${dateCell('beaten')} · ${dateCell('completed')}`, 'Your dates'] : ['No dates yet', ''])],
    ...(g.franchise?.name ? [['Series', `${esc(g.franchise.name)}${g.franchise.position ? ` · ${g.franchise.position} of ${g.franchise.of}` : ''}`, 'Series guide']] : []),
  ];
  const marks = k.marks.filter((x) => MARK[x.key]);
  const lo = marks[0]?.at; const hi = Math.max(Date.now(), marks.at(-1)?.at || 0);
  const pos = (t) => (hi > lo ? ((t - lo) / (hi - lo)) * 100 : 50);
  view.innerHTML = `<div class="page-h"><div><a class="small link tidy-back" href="/librarian/checkup" data-link>${icon('back', 'ic-inline')}Dates and statuses</a></div></div>
    <div class="tidy-gh">${cover(g)}<div class="grow"><h1>${esc(g.title)}</h1><p class="muted">Everything ${BRAND.name} knows about this game, where it comes from, and what to fix.</p>
      <div class="row wrap" style="gap:6px">${[...new Set(g.entries.filter((e) => !e.excluded).map((e) => e.platform))].map((p) => `<span class="badge">${platDot(p)} ${esc(plat(p).label)}</span>`).join('')}<span class="badge">${fmtMin(g.minutes)}</span>${todo.length ? `<span class="badge warn">${plural(todo.length, 'thing')} to look at</span>` : '<span class="badge good">All good</span>'}</div></div>
      <a class="btn sm" href="/game/${g.id}" data-link>Open game page</a></div>
    <div class="tidy-gcols">
      <div class="stack">
        <section class="card"><div class="card-h"><h2>What to fix</h2></div>
          <div class="list">${todo.join('') || `<p class="muted row" style="gap:8px">${icon('check', 'ic-inline')}Nothing to fix. Something still wrong? “Fix this game” on its page has every fix.</p>`}</div></section>
        ${marks.length > 1 ? `<section class="card"><div class="card-h"><h2>When it was played</h2><span class="tiny muted">Every clue, oldest first</span></div>
          <ol class="tidy-marks">${marks.map((x) => `<li style="--x:${pos(x.at).toFixed(1)}%"><b>${MARK[x.key]}</b><span>${x.on ? esc(dateWords(x.on)) : x.key==='released' ? editionDay(x.at) : day(x.at)}</span></li>`).join('')}</ol></section>` : ''}
      </div>
      <section class="card"><div class="card-h"><h2>What ${BRAND.name} knows</h2></div>
        <dl class="tidy-facts">${facts.map(([a, b, c]) => `<div><dt>${a}</dt><dd><b>${b}</b>${c ? `<span>${c}</span>` : ''}</dd></div>`).join('')}</dl></section>
    </div>`;
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    try {
      if (b.dataset.finding) { const f = s.findings[Number(b.dataset.findingIndex)]; return findingAct(f.id, act, f, id); }
      if (act === 'fill' || act === 'skip-fill') {
        const f = s.fills.find((x) => x.id === b.dataset.fill);
        const body = act === 'fill' ? { items: [{ game_id: id, value: f.value }] } : { items: [], skip: [{ game_id: id }] };
        if (act === 'skip-fill') { const res = await api(`/librarian/checks/${f.id}/apply`, { method: 'POST', body }); changeToast(res.change, rerender, 'Won’t suggest it again'); return rerender(); }
        return fixSheet({ title: `${FILLS[f.id].what[0].toUpperCase()}${FILLS[f.id].what.slice(1)}: ${esc(dateWords(f.value))}?`, lead: `${esc(fromWords(f))}. Hours and charts stay the same.`,
          choices: [{ id: 'fill', label: '', cta: `Use ${esc(dateWords(f.value))}`, request: fixCall(`/librarian/checks/${f.id}/apply`, { body }) }] });
      }
      if (act === 'status' || act === 'skip-status') {
        const body = act === 'status' ? { items: [{ game_id: id, status: s.status.status }] } : { items: [], skip: [{ game_id: id, status: s.status.status }] };
        const res = await api('/statuses/suggestions/apply', { method: 'POST', body });
        changeToast(res.change, rerender); return rerender();
      }
      if (act === 'still') return stillPlayingSheet([s.still_playing]);
      const roughCopy = rough.find(e => e.id === Number(b.dataset.entry));
      if (act === 'when') return whenDialog(roughCopy.id, { entry:roughCopy, game:g, onDone:rerender });
      if (act === 'confirm') { const res = await api(`/entries/${b.dataset.entry}/history`, { method: 'PATCH', body: { confirm:true, expected_copy:roughCopy.copy_version } }); changeToast(res.change, rerender, `Kept ${BRAND.name}’s guess`); return rerender(); }
      if (act === 'dupes') return navigate('/librarian/duplicates');
    } catch (err) { fail(err); }
    return undefined;
  });
}
