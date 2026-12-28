import { exactPlaytime } from '../playtext.js';
import { api, cover, esc, icon, navigate, plural, rerender, state } from '../app.js';
import { changeToast, effectHtml, uncertainSave } from './fix.js';
import { finishQuestion, lastYear, MEMORY_PARTS, memoryFinish, memoryKey as fold, memoryMonth, memorySearch, memoryRows, memorySpan, memoryWindow, retroClues, yearQuestion, yearSummary } from '../memories.js';
import { BRAND } from '../brand.js';

const titles = g => [g.title,...g.aliases].map(fold).filter(Boolean);
const key = g => g.platform + ':' + (g.igdb_id ? '#'+g.igdb_id : fold(g.library_title || g.title));
const releaseLabel = g => g.release_on ? new Date(g.release_on+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : String(g.year);
// The text carries the entire meaning. The strip is an overview of months,
// not a claim to know which specific days were played.
const finished = status => status==='beaten' || status==='completed';
const progress = status => ({beaten:'Beaten',completed:'100% complete',playing:'Still playing',paused:'Taking a break',dropped:'Stopped playing'})[status] || 'Played';
function outcome(r) {
  if (r.status_year) return yearSummary(r).slice(0,-1)+(r.kept_playing ? ' and kept playing.' : '.');
  if (r.status==='completed') return r.kept_playing ? 'You got 100% and kept playing.' : 'You got 100%.';
  if (r.status==='beaten') return r.kept_playing ? 'You beat it and kept playing.' : 'You beat it.';
  return ({playing:'You’re still playing.',paused:'You took a break.',dropped:'You stopped playing.'})[r.status] || 'You played it.';
}
function totals(r) {
  if (!r.year && !r.minutes) return 'No dates or hours added.';
  // (with both, the sentence about where the hours go says the year and the hours)
  if (r.year && r.minutes) return [r.kept_playing ? 'Includes your time after the ending.' : '',r.status_year===null ? yearSummary(r) : ''].filter(Boolean).join(' ');
  const time = r.minutes ? exactPlaytime(r.minutes) + (r.kept_playing ? ' in all, including time after the ending' : ' in all') : 'No hours added';
  return r.year ? r.year+' · '+time+(r.status_year===null ? '. '+yearSummary(r) : '') : time+'. No dates added.';
}
// One plain sentence: what will be saved, and where the hours go.
const minutesOf = hours => { const m = Math.round(Number(hours)*60); return Number.isFinite(m) && m > 0 ? m : 0; };
function timing(g,year,minutes,until,part) {
  const last = lastYear(year,until);
  if (!minutes) return year ? 'Saved under '+esc(year)+(last===year ? '' : ' to '+esc(last))+'. No hours added.' : 'Not sure when or how long? Leave these as they are.';
  const time = exactPlaytime(minutes);
  if (!year) return time+' goes in your total, with no dates.';
  const w = memoryWindow(g,year,minutes,new Date(),until,part);
  const span = memorySpan(w,year);
  return time+(span.startsWith('in ') ? ', all ' : ', spread ')+esc(span)+'.';
}
const otherCopy = (g,labels) => g.also_on?.length ? `<p class="mem-copy">Adds a separate ${esc(labels[g.platform])} copy. Your ${esc(g.also_on.join(', '))} hours stay the same.</p>` : '';
// Decorative media behind the actual cover. If artwork is unavailable,
// the built-in selection still has a distinct cartridge or disc sleeve.
const cartridge = new Set(['nes','snes','n64','gb','gbc','gba','nds','3ds','switch','switch2','vita','genesis','sms','atari2600',
  'atari5200','atari7800','lynx','jaguar','gamegear','sega32x','sg1000','tg16','neogeo','ngp','virtualboy','pokemonmini','wonderswan','supervision','gamecom','ngage','intellivision','colecovision','vectrex','odyssey2','channelf','astrocade','arcadia2001','msx','vic20','ti99','evercade']);
const sleeve = platform => cartridge.has(platform) ? 'mem-cart' :
  ['mobile','arcade','pc','odyssey','gamewatch','stadia','playdate','ouya','zeebo','quest'].includes(platform) ? 'mem-poster' : 'mem-disc';
const option = (value, text, selected) => `<option value="${esc(String(value))}"${selected ? ' selected' : ''}>${esc(String(text))}</option>`;

export async function rememberGames(view, stale) {
  // A return during Save must see the result before fetching missing games.
  if (state.memoryDraft?.saving) {
    await state.memoryDraft.saving.catch(() => {});
    if (stale()) return;
  }
  const {items,systems:all,igdb,owned=[]} = await api('/librarian/classics');
  // (without IGDB, a system with no built-in games would only show an empty list)
  const systems = all.filter(s => igdb || [...items,...owned].some(g => g.platform === s.key));
  if (stale()) return;
  const labels = Object.fromEntries(systems.map(s => [s.key, s.label]));
  // Retain unfinished choices in memory during navigation. Neither imported
  // RetroAchievements files nor permission to save survive a page change.
  const draft = state.memoryDraft ??= { picks: new Map(), skipped: new Set() };
  const { picks, skipped } = draft;
  let platform = systems.some(s => s.key === draft.platform) ? draft.platform : 'n64', query = '', year = '', reviewing = false, busy = false, approved = null;
  let records = [], page = 0, more = false, token = 0, loading = false, failed = false, timer, browseY = 0;
  let retro = null, clues = new Map(), visible = [];
  const current = new Date().getFullYear();
  const q = s => view.querySelector(s);
  const systemOptions = [...new Set(systems.map(s => s.family))].map(family =>
    `<optgroup label="${esc(family)}">${systems.filter(s => s.family === family).map(s => option(s.key,s.label,s.key === platform)).join('')}</optgroup>`).join('');
  view.innerHTML = `<div class="page-h mem-title"><h1>Remember old games</h1></div>
    <div class="memories">
      <button type="button" class="btn sm mem-more-systems" hidden>Browse other games</button>
      <section class="mem-browse">
        <div class="card mem-controls">
          <div class="mem-tools">
            <label>System<select id="mem-system" class="input">${systemOptions}</select></label>
            <label>Release year<select id="mem-era" class="input"></select></label>
            <label><span class="mem-search-label">Find a game</span>${window.vestigoApp ? `<span class="search">${icon('search')}` : ''}<input id="mem-find" class="input" type="search" maxlength="90" aria-label="Find a game" placeholder="Search by title">${window.vestigoApp ? '</span>' : ''}</label>
          </div>
          <div class="mem-quick" role="group" aria-label="Quick system picks">${[['atari2600','Atari'],['nes','NES'],['genesis','Genesis'],['snes','SNES'],['gb','Game Boy'],['n64','N64'],['ps1','PS1'],['ps2','PS2'],['gamecube','GameCube'],['xbox_og','Xbox'],['x360','Xbox 360'],['ps3','PS3']].filter(([k]) => systems.some(s => s.key === k)).map(([k,l]) =>
            `<button class="btn sm" data-system="${k}">${l}</button>`).join('')}</div>
        </div>
        <div class="mem-sources">
          <div class="mem-info">${igdb ? `IGDB + ${BRAND.name}` : '<a class="link" href="/settings#metadata" data-link>Find more games with IGDB</a>'}</div>
          <details class="mem-retro"><summary>RetroAchievements</summary>
          <p>Choose your User Completion Progress JSON to highlight games on this system. The file stays on this device. You choose what to add.</p>
          <input type="file" accept="application/json,.json" aria-label="RetroAchievements progress file">
          <div role="status"></div></details>
        </div>
        <div class="mem-heading"><h2></h2><span class="mem-result" role="status"></span>
          <button class="link linkbtn" data-restore hidden></button></div>
        <div class="mem-network"></div><div class="mem-list"></div>
        <div class="mem-owned"></div><div class="mem-elsewhere"></div>
        <div class="mem-end"></div>
      </section>
      <section class="mem-review" hidden></section>
      <div class="mem-tray" hidden>
        <p role="alert" class="mem-error" id="mem-error"></p>
        <div class="mem-tray-row"><button class="btn" data-mem-back>Selected</button><button class="btn primary" data-go>Review</button></div>
      </div>
    </div>`;
  const browse = q('.mem-browse'), list = q('.mem-list'), review = q('.mem-review');
  const go = q('[data-go]'), back = q('[data-mem-back]'), error = q('.mem-error');
  const system = q('#mem-system'), filter = q('#mem-era'), search = q('#mem-find');
  let inspectSave = false;
  let stalePick = null;
  let onlyPicked = false, hiddenMatches = [], resultCount = '';
  function showCount() {
    q('.mem-result').textContent = resultCount + (loading && !onlyPicked ? ' · Checking IGDB…' : '');
  }
  const expand = q('.mem-more-systems');
  function actions() {
    expand.hidden = !browse.classList.contains('mem-target') || onlyPicked || reviewing;
    q('.mem-tray').hidden = !picks.size && !onlyPicked && !error.textContent;
    go.disabled = busy || !picks.size;
    back.disabled = busy;
    back.hidden = !reviewing && !onlyPicked && picks.size===1 && browse.classList.contains('mem-target') && visible.length===1 && picks.has(key(visible[0]));
    back.textContent = reviewing ? 'Back' : onlyPicked ? 'Browse' : 'View picks';
    go.textContent = inspectSave ? 'Check recent fixes' : busy ? 'Working…' : (reviewing ? 'Save ' : 'Review ') + plural(picks.size,'game');
  }
  const partOf = pick => `<label class="mem-progress">What part of ${esc(pick.year)}?<select class="input" data-part>
    ${option('','The whole year',!pick.part)}${Object.entries(MEMORY_PARTS).map(([k,v])=>option(k,v[2],k===pick.part)).join('')}</select></label>`;
  // The usual time to beat it, offered as a start when you beat it and don't remember the hours.
  function typical(g,pick) {
    const n = (String(g.hours || '').match(/\d+(?:\.\d+)?/g) || []).map(Number);
    if (!n.length || !finished(pick.status)) return '';
    const mid = n.reduce((a,x)=>a+x,0)/n.length, h = mid < 5 ? Math.round(mid*2)/2 : Math.round(mid);
    return `<button type="button" class="link linkbtn mem-typical" data-typical="${h}" ${pick.hours ? 'hidden' : ''}>Not sure? Use about ${h} ${h===1?'hour':'hours'}, the usual time to beat it</button>`;
  }
  // Your own rating, in the stars the game page uses (2 to 10 in steps of 2). Optional.
  function stars(g,pick) {
    const r = Number(pick.rating) || 0;
    return `<div class="mem-rate"><span>Your rating</span><div class="stars" role="radiogroup" aria-label="Your rating for ${esc(g.title)}">${[1,2,3,4,5].map(i =>
      `<button type="button" data-rate="${i*2}" class="${r >= i*2 ? 'on' : ''}" role="radio" aria-checked="${r === i*2}" aria-label="Rate ${i} of 5">${icon('star')}</button>`).join('')}</div></div>`;
  }
  // The year the result is dated in follows the play, already ticked: untick it for "not sure".
  // A play that covers several years by your own word asks which of them (memoryFinish).
  function confirmation(pick) {
    const f = memoryFinish(pick);
    if (!f) return '';
    if (!f.choose) return `<div class="mem-finish"><label><input type="checkbox" data-confirm-year value="${f.years[0]}" ${f.value?'checked':''}>${esc(yearQuestion(pick.status,f.years[0]))}</label></div>`;
    return `<label class="mem-progress">${esc(finishQuestion(pick.status))}<select class="input" data-finish-year>
      ${f.years.map(y=>option(y,y,y===f.value)).join('')}${option('','Not sure',f.value===null)}</select></label>`;
  }
  const said = pick => { const f = memoryFinish(pick); return outcome({status:pick.status,kept_playing:pick.kept,...(f?.value ? {status_year:f.value} : {})}); };
  // "Played it until": the last year of the play. Where many hours run on from a launch day into
  // the next year, the question is on the card with our guess chosen, so the year that will show is
  // one you can see and change. Otherwise it waits under More.
  function untilField(g,pick) {
    const year = Number(pick.year);
    if (!year || year >= current) return {front:'',more:''};
    const auto = memoryWindow(g,year,minutesOf(pick.hours),new Date(),null,pick.part);
    const runs = !!auto?.ran && auto.end.getFullYear() > year;
    const html = `<label class="mem-progress">Played it until<select class="input" data-until>
      ${option('',runs ? 'About '+memoryMonth(auto.end) : 'The same year',true)}${runs ? option(year,'The end of '+year,Number(pick.until)===year) : ''}
      ${Array.from({length:current-year},(_,n)=>year+n+1).map(y=>option(y,y,String(y)===String(pick.until))).join('')}</select></label>`;
    return runs ? {front:html,more:''} : {front:'',more:html};
  }
  function describe(row,pick) {
    row.querySelector('[data-typical]')?.toggleAttribute('hidden',!!pick.hours);
    // (rewritten only when it changes, and never under the hand that is choosing in it)
    const u = untilField(pick.game,pick);
    for (const [sel,html] of [['.mem-until-front',u.front],['.mem-until-more',u.more]]) {
      const el = row.querySelector(sel);
      if (el && el.dataset.html !== html && !el.contains(document.activeElement)) { el.innerHTML = html; el.dataset.html = html; }
    }
    row.querySelector('.mem-milestone').innerHTML=confirmation(pick);
    row.querySelector('.mem-result-note').textContent=said(pick);
    row.querySelector('.mem-window').innerHTML=timing(pick.game,pick.year,minutesOf(pick.hours),pick.until,pick.part);
  }
  function card(g, i) {
    const pick = picks.get(key(g));
    const years = Array.from({length:Math.max(0,current - g.year)},(_,n) => g.year + n + 1);
    const year = pick?.year;
    const until = pick ? untilField(g,pick) : {front:'',more:''};
    // (no launch day to start from: ask which part of the year, the whole year unless they say)
    const dayUnknown = !!year && Number(year)===g.year && !g.release_on;
    const clue = clues.get(g.platform + ':' + g.title);
    const meta = [labels[g.platform],releaseLabel(g),g.igdb_id ? 'IGDB' : ''].filter(Boolean).join(' · ');
    return `<article class="mem-game" data-i="${i}" aria-label="${esc(g.title)}">
      <div class="mem-card"><div aria-hidden="true">${cover({title:g.title,cover_url:g.cover_url},sleeve(g.platform))}</div>
        <div><div class="mem-meta">${esc(meta)}</div>
          <h3>${esc(g.title)}</h3>
          ${g.cue ? `<p>${esc(g.cue)}</p>` : ''}
          ${g.hours ? `<small>Main story · about ${esc(g.hours)} hours</small>` : ''}
          ${clue ? `<strong>${esc(clue)}</strong>` : ''}
        </div>
      </div>
      ${otherCopy(g,labels)}
      ${g.possible?.length ? `<div class="mem-copy"><b>Is this the copy you already have?</b>
        <p>We don’t know its exact system. Check your saved game before adding another.</p>
        ${g.possible.map(x=>`<a class="lr-hit" data-link href="/librarian/review?game=${x.id}"><span><b>Check ${esc(x.title)}</b><small>${esc(x.system || 'System unknown')}</small></span>${icon('chevR','ic-inline')}</a>`).join('')}
        <label class="mem-finish"><input type="checkbox" data-separate ${pick?.separate?'checked':''}> This is a different copy on ${esc(labels[g.platform])}. Keep its hours separate.</label></div>` : ''}
      <div class="mem-choices" role="group" aria-label="${esc(g.title + ' · ' + labels[g.platform])}">
        <button class="btn sm" data-pick="played" aria-pressed="${!!pick && !finished(pick.status)}">Played</button>
        <button class="btn sm" data-pick="beaten" aria-pressed="${finished(pick?.status)}">Beat it</button>
        <button class="btn sm ghost" data-skip>${pick ? 'Remove' : 'Skip'}</button></div>
      ${pick ? `<div class="mem-edit">
        <div class="mem-inputs">
          <label>When did you play?<select class="input" data-when>
            ${option('','Not sure',!year)}${option(g.year,'When it came out',year === String(g.year))}
            ${years.map(y => option(y,y,year === String(y))).join('')}</select></label>
          <label>How many hours?<input type="number" class="input" data-hours inputmode="decimal" min="0.01" step="any" placeholder="Not sure" value="${esc(pick.hours)}"></label>
        </div>
        ${dayUnknown ? partOf(pick) : ''}
        <div class="mem-until-front" data-html="${esc(until.front)}">${until.front}</div>
        <div class="mem-milestone">${confirmation(pick)}</div>
        ${stars(g,pick)}
        <div class="mem-result-note" role="status">${said(pick)}</div>
        ${typical(g,pick)}
        <p class="mem-window" role="status">${timing(g,year,minutesOf(pick.hours),pick.until,pick.part)}</p>
        <details class="mem-details" ${pick.open ? 'open' : ''}>
          <summary><span>More</span> <small>Optional</small></summary>
          ${year && !dayUnknown && !(Number(year)===g.year && g.release_on) ? partOf(pick) : ''}
          <div class="mem-until-more" data-html="${esc(until.more)}">${until.more}</div>
          ${finished(pick.status) ? `<div class="mem-finish">
            <label><input type="checkbox" data-after ${pick.kept?'checked':''}>I kept playing after I beat it</label>
            <label><input type="checkbox" data-complete ${pick.status==='completed'?'checked':''}>I got 100%</label>
          </div>` : `<label class="mem-progress">Where I left off<select class="input" data-progress>
            ${['','playing','paused','dropped'].map(s=>option(s,s ? progress(s) : 'Not sure',s===(pick.status||''))).join('')}</select></label>`}
        </details></div>` : ''}
    </article>`;
  }
  function draw() {
    const needle = fold(query);
    const match=memorySearch(query,systems);
    const focused=browse.classList.contains('mem-target');
    const accepts=g=>focused ? g.title===query : match.test(g);
    const local = items.filter(g => g.platform === platform && (!year || String(g.year) === year) &&
      (query ? accepts(g) : !g.possible?.length));
    // Keep the originally chosen release stable while a slower response arrives.
    const seen = new Set(), ids = new Set();
    const games = [];
    const selectedLocal=[...picks.values()].filter(p=>!p.game.igdb_id);
    for (const g of [...records,...local]) {
      if (focused && !accepts(g)) continue;
      const keys = titles(g).map(t => t + ':' + g.year);
      if (g.igdb_id ? ids.has(g.igdb_id) : keys.some(t=>seen.has(t))) continue;
      if (g.igdb_id) ids.add(g.igdb_id);
      keys.forEach(t => seen.add(t));
      // A local selection made before IGDB answered retains its identity.
      const picked = picks.get(key(g)) || selectedLocal.find(x=>x.game.platform===platform &&
        x.game.year===g.year && fold(x.game.title)===fold(g.title));
      games.push(picked?.game.platform === platform ? picked.game : g);
    }
    const selected = [...picks.values()].map(p => p.game);
    visible = onlyPicked ? selected : games.filter(g => !skipped.has(g.platform + ':' + key(g)));
    clues = retro ? retroClues(retro,visible,labels) : new Map();
    if (retro) q('.mem-retro [role=status]').textContent = plural(clues.size,'match','matches') + ' in this list.';
    if (!onlyPicked) visible.sort((a,b) => Number(clues.has(b.platform + ':' + b.title)) - Number(clues.has(a.platform + ':' + a.title)));
    hiddenMatches = games.filter(g => skipped.has(g.platform + ':' + key(g)));
    const restore = q('[data-restore]');
    restore.hidden = onlyPicked || !hiddenMatches.length;
    restore.textContent = 'Show skipped (' + hiddenMatches.length + ')';
    q('.mem-heading h2').textContent = onlyPicked ? 'Your selections' : labels[platform];
    q('.mem-network').innerHTML = failed && !onlyPicked ? '<p role="status">IGDB couldn’t load. Showing built-in picks. <button class="link linkbtn" data-retry>Try again</button></p>' : '';
    const found = onlyPicked || !needle ? [] : owned.filter(g=>g.platform===platform && (!year || String(g.year)===year) && accepts(g));
    resultCount = found.length ? (visible.length ? visible.length+' to add · ' : '')+found.length+' in your library' : plural(visible.length,'game');
    showCount();
    q('.mem-owned').innerHTML = found.length ? '<h3>Already in your library</h3>'+found.map(g=>`<a class="card mem-match" data-link href="/librarian/review?game=${g.id}"><span><b>${esc(g.library_title || g.title)}</b><small>${esc(labels[g.platform])} · ${g.year}</small></span><span>Edit plays and dates ${icon('chevR','ic-inline')}</span></a>`).join('') : '';
    list.innerHTML = visible.map(card).join('') || (found.length ? '' : `<div class="card mem-empty">${onlyPicked ? 'No games selected.' : loading ? 'Looking for releases…' : hiddenMatches.length ? 'You skipped the remaining matches. Choose Show skipped to bring them back.' : needle ? 'No matches on this system with these filters.' : 'Try another year or search by title.'}</div>`);
    const alternatives = new Map();
    if (needle && !onlyPicked) {
      for (const g of [...items,...owned]) {
        if (match.test(g) && (g.platform!==platform || (year && String(g.year)!==year))) {
          const names = alternatives.get(g.platform) || [];
          names.push(g.title);
          alternatives.set(g.platform,names);
        }
      }
    }
    q('.mem-elsewhere').innerHTML = alternatives.size ? '<h3>More matches</h3>' + [...alternatives].map(([k,names]) =>
      `<button type="button" class="lr-hit" data-other="${esc(k)}"><span><b>${k===platform ? 'All years on ' : ''}${esc(labels[k])}</b><small>${esc(names[0])}${names.length>1 ? ' + '+(names.length-1)+' more' : ''}</small></span>${icon('chevR','ic-inline')}</button>`).join('') : '';
    q('.mem-end').innerHTML = onlyPicked ? '' : `
      ${more ? `<button class="btn" data-more ${loading ? 'disabled' : ''}>Show more games</button>` : ''}
      ${browse.classList.contains('mem-target') || found.length ? '' : `<a class="link" data-link href="/librarian/dates?add=1&amp;system=${platform}&amp;title=${encodeURIComponent(match.title)}">Add a game by hand</a>`}
      <details><summary>About dates and hours</summary><p>Story times are a guide. Only the hours you enter count. Release dates are for this system in North America. When that date is missing, IGDB uses the worldwide date or the earliest region it knows.</p></details>`;
    actions();
  }
  async function load(next = false) {
    const mine = ++token;
    const want = next ? page + 1 : 0;
    if (!next) { records = []; page = 0; more = false; }
    failed = false;
    const match=memorySearch(query,systems);
    loading = igdb && (!match.platform || match.platform===platform) && !browse.classList.contains('mem-target');
    draw();
    if (!loading) return;
    try {
      const params = new URLSearchParams({platform,year,q:match.title,page:String(want)});
      const r = await api('/librarian/discover?' + params);
      if (mine !== token || stale()) return;
      records = next ? records.concat(r.items) : r.items;
      page = want;
      more = r.more;
    } catch { if (mine === token) failed = true; }
    finally {
      if (mine === token && !stale()) {
        loading = false;
        // Never replace an input while the user is editing it.
        if (list.contains(document.activeElement) || reviewing || onlyPicked || busy) {
          showCount();
          q('.mem-network').innerHTML = '<button class="btn sm" data-refresh>' + (failed ? 'IGDB unavailable' : 'Show updated list') + '</button>';
        } else draw();
      }
    }
  }
  function switchSystem(k, resume = false) {
    clearTimeout(timer);
    platform = k;
    system.value = k;
    draft.platform = k;
    draft.query = search.value = resume ? draft.query || '' : '';
    query = search.value.trim();
    const def = systems.find(s => s.key === platform);
    const last = Math.min(current,def.end || current);
    const available = [...new Set([...items,...owned].filter(g => g.platform === k).map(g => g.year))].sort((a,b) => a-b);
    const years = igdb ? Array.from({length:last-def.start+1},(_,n)=>def.start+n) : available;
    filter.innerHTML = option('','All years',true) + years.map(y => option(y,y)).join('');
    if (resume && years.some(y => String(y) === draft.year)) filter.value = draft.year;
    draft.year = year = filter.value;
    for (const b of view.querySelectorAll('[data-system]')) b.setAttribute('aria-pressed',String(b.dataset.system === k));
    load();
  }
  function changeSystem(k) {
    draft.query=memorySearch(search.value,systems).title;
    draft.year='';
    switchSystem(k,true);
  }
  system.onchange = () => changeSystem(system.value);
  filter.onchange = () => { clearTimeout(timer); loadWithFilters(); };
  function loadWithFilters() {
    query = search.value.trim();
    const match=memorySearch(query,systems);
    if (match.platform && match.platform!==platform) {
      draft.query=search.value;
      draft.year='';
      switchSystem(match.platform,true);
      return;
    }
    draft.year = year = filter.value;
    load();
  }
  search.oninput = () => {
    draft.query = search.value;
    ++token;
    clearTimeout(timer);
    timer = setTimeout(() => { if (!stale()) loadWithFilters(); }, 300);
  };
  q('input[type=file]').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    const status = q('.mem-retro [role=status]');
    try {
      if (file.size > 5000000) throw new Error('Choose a file under 5 MB.');
      const data = JSON.parse(await file.text());
      retroClues(data,[],labels);
      retro = data;
      draw();
    } catch (err) {
      retro = null;
      draw();
      status.textContent = err instanceof SyntaxError ? 'This file is not valid JSON.' : err.message;
    }
    e.target.value = '';
  };
  list.addEventListener('toggle',e=>{
    if (!e.target.matches('.mem-details') || !list.contains(e.target)) return;
    const row=e.target.closest('[data-i]');
    const pick=picks.get(key(visible[row.dataset.i]));
    if (pick) pick.open=e.target.open;
    if (e.target.open && e.isTrusted) e.target.scrollIntoView({block:'nearest'});
  },true);
  list.addEventListener('input', e => {
    const row = e.target.closest('[data-i]');
    if (!row || busy) return;
    const pick = picks.get(key(visible[row.dataset.i]));
    if (e.target.matches('[data-separate]')) {
      if (pick) pick.separate=e.target.checked;
      error.textContent='';
      actions();
      return;
    }
    if (e.target.matches('[data-confirm-year]')) pick.finish = e.target.checked ? e.target.value : '';
    if (e.target.matches('[data-finish-year]')) pick.finish = e.target.value;
    if (e.target.matches('[data-after]')) pick.kept = e.target.checked;
    if (e.target.matches('[data-complete]')) pick.status = e.target.checked ? 'completed' : 'beaten';
    if (e.target.matches('[data-progress]')) pick.status = e.target.value || null;
    if (e.target.matches('[data-until]')) pick.until = e.target.value;
    if (e.target.matches('[data-part]')) pick.part = e.target.value;
    if (e.target.matches('[data-when]')) { pick.year = e.target.value; pick.until = pick.part = ''; }
    if (e.target.matches('[data-hours]')) {
      e.target.removeAttribute('aria-invalid');
      e.target.removeAttribute('aria-describedby');
      pick.hours = e.target.value;
      pick.invalid = !e.target.validity.valid;
    }
    // (the list of later years and the question about the part of the year follow the year)
    if (e.target.matches('[data-when]')) {
      const i = Number(row.dataset.i);
      // (read from the page: the toggle event that records it can still be on its way)
      pick.open = row.querySelector('.mem-details')?.open ?? pick.open;
      row.outerHTML = card(pick.game,i);
      q(`[data-i="${i}"] [data-when]`)?.focus({preventScroll:true});
      return void (error.textContent = '');
    }
    describe(row,pick);
    error.textContent = '';
  });
  browse.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || busy) return;
    if (b.dataset.other) {
      browse.classList.remove('mem-target');
      draft.query = search.value;
      draft.year = '';
      switchSystem(b.dataset.other,true);
      const heading = q('.mem-heading h2');
      heading.tabIndex = -1;
      heading.focus({preventScroll:true});
      heading.scrollIntoView({block:'center'});
      return;
    }
    if (b.dataset.system) return changeSystem(b.dataset.system);
    if (b.hasAttribute('data-retry')) return load(more);
    if (b.hasAttribute('data-more')) return load(true);
    if (b.hasAttribute('data-refresh')) return draw();
    if (b.hasAttribute('data-restore')) {
      for (const g of hiddenMatches) skipped.delete(g.platform + ':' + key(g));
      draw();
      (list.querySelector('button') || search).focus();
      return;
    }
    const row = b.closest('[data-i]');
    if (!row) return;
    const i = Number(row.dataset.i), game = visible[i], id = key(game), previous = picks.get(id);
    if (previous) previous.open = row.querySelector('.mem-details')?.open ?? previous.open;
    // (a star: your rating, saved with the game. The same star again takes it off)
    if (b.dataset.rate && previous) {
      previous.rating = previous.rating === b.dataset.rate ? '' : b.dataset.rate;
      row.querySelector('.mem-rate').outerHTML = stars(game,previous);
      row.querySelector(`[data-rate="${b.dataset.rate}"]`)?.focus({preventScroll:true});
      return;
    }
    if (b.dataset.typical) {
      previous.hours = b.dataset.typical;
      previous.invalid = false;
      row.outerHTML = card(game,i);
      q(`[data-i="${i}"] [data-hours]`).focus({preventScroll:true});
      error.textContent = '';
      return;
    }
    if (b.dataset.pick) {
      const check=row.querySelector('[data-separate]');
      if (check && !check.checked) {
        error.textContent='Check your saved game or confirm this is a different copy first.';
        actions();
        check.focus();
        check.scrollIntoView({block:'center'});
        return;
      }
      const win = b.dataset.pick === 'beaten';
      const same = win === finished(previous?.status);
      picks.set(id, {game,separate:!!check?.checked,status:same ? previous?.status || null : win ? 'beaten' : null,kept:win && !!previous?.kept,open:previous?.open,finish:same ? previous?.finish : undefined,rating:previous?.rating || '',
        year:previous?.year || '',until:previous?.until || '',part:previous?.part || '',hours:previous?.hours || '',invalid:previous?.invalid || false});
    } else if (previous) {
      picks.delete(id);
      if (stalePick===id) return rerender();
    }
    else {
      skipped.add(game.platform + ':' + id);
      if (browse.classList.contains('mem-target')) { expand.click(); return; }
    }
    error.textContent = '';
    if ((!previous && !b.dataset.pick) || (onlyPicked && !picks.has(id))) {
      draw();
      (q(`[data-i="${Math.min(i,visible.length-1)}"] button`) || (onlyPicked ? back : q('[data-restore]'))).focus();
      return;
    }
    row.outerHTML = card(game,i);
    // Keep focus on the tapped action. Do not open the native date picker automatically.
    q(`[data-i="${i}"] ${b.dataset.pick ? '[data-pick="' + b.dataset.pick + '"]' : 'button'}`)?.focus({preventScroll:true});
    actions();
    if (b.dataset.pick && (!previous || finished(previous.status) !== finished(picks.get(id).status))) {
      const card = q(`[data-i="${i}"]`);
      const top = Math.max(0,document.querySelector('.topbar')?.getBoundingClientRect().bottom || 0) + 10;
      const bottom = Math.min(innerHeight,q('.mem-tray').getBoundingClientRect().top) - 12;
      // Scroll only the part that is covered. On short screens, always
      // leave the selected action visible above the date and hours.
      const delta = Math.min(card.getBoundingClientRect().bottom - bottom,
        card.querySelector('.mem-choices').getBoundingClientRect().top - top);
      if (delta > 0) window.scrollBy(0,Math.ceil(delta));
    }
  });
  back.onclick = () => {
    if (reviewing) {
      inspectSave = false;
      reviewing = false;
      approved = null;
      review.hidden = true;
      browse.hidden = false;
      actions();
      window.scrollTo(0,browseY);
      go.focus({preventScroll:true});
    } else {
      onlyPicked = !onlyPicked;
      q('.mem-controls').hidden = onlyPicked;
      q('.mem-sources').hidden = onlyPicked;
      draw();
      window.scrollTo(0,0);
    }
    error.textContent = '';
  };
  function editPick(index,field) {
    if (reviewing) back.click();
    onlyPicked = true;
    q('.mem-controls').hidden = q('.mem-sources').hidden = true;
    draw();
    const card = q(`[data-i="${index}"]`);
    const target = card?.querySelector(field || '[aria-pressed="true"]');
    if (target?.closest('details')) target.closest('details').open=true;
    if (field && target && field==='[data-hours]') {
      target.setAttribute('aria-invalid','true');
      target.setAttribute('aria-describedby',error.id);
    }
    target?.scrollIntoView({block:'center'});
    target?.focus({preventScroll:true});
  }
  review.onclick = e => {
    const edit = e.target.closest('[data-edit]');
    if (!edit || busy || !reviewing) return;
    editPick(Number(edit.dataset.edit));
  };
  go.onclick = async () => {
    if (busy || !picks.size) return;
    if (inspectSave) { navigate('/librarian/fixes'); return; }
    busy = true;
    actions();
    browse.inert = true;
    error.textContent = '';
    try {
      if (!reviewing) {
        const rows = memoryRows(picks);
        const body = { remember:true, rows };
        const p = await api('/playthroughs/bulk?dry_run=true',{method:'POST',body});
        if (stale()) return;
        const delta = p.effect.total.after - p.effect.total.before;
        const chosen = Array.from(picks.values(), p => p.game);
        review.innerHTML = '<h2 tabindex="-1">Check your memories</h2>' + rows.map((r,i) =>
          `<div class="mem-line mem-card"><div aria-hidden="true">${cover(chosen[i],sleeve(r.platform))}</div>
            <div><b>${esc(r.title)}</b><p><span>${esc(labels[r.platform])}</span> · ${chosen[i].year}</p>${r.confirm_separate ? '<p>New copy. Your saved game stays as it is.</p>' : ''}</div>
            <button type="button" data-edit="${i}" class="btn sm ghost" aria-label="Edit ${esc(r.title)}">Edit</button>
            <div class="mem-sentence"><strong>${outcome(r)}</strong>${totals(r) ? `<span>${esc(totals(r))}</span>` : ''}${r.rating ? `<span>You rated it ${r.rating/2} of 5.</span>` : ''}</div>
            ${otherCopy(chosen[i],labels)}${r.minutes && r.year ? '<p class="mem-window">'+timing(chosen[i],r.year,r.minutes,r.until,r.part)+'</p>':''}</div>`
        ).join('') + `<div class="mem-impact"><b>${delta ? exactPlaytime(delta) + ' added to your lifetime total' : 'Your total playtime won’t change'}</b>
          <p>You can undo this in Recent fixes.</p>
          <details><summary class="link">Before and after</summary>${effectHtml(p.effect,p.kind)}</details></div>`;
        approved = body;
        reviewing = true;
        browseY = window.scrollY;
        browse.hidden = true;
        review.hidden = false;
        review.querySelector('h2').focus({preventScroll:true});
        window.scrollTo(0,0);
      } else if (approved) {
        draft.saving = api('/playthroughs/bulk',{method:'POST',body:approved});
        const result = await draft.saving;
        if (!Array.isArray(result?.game_ids) || !result.game_ids.length || result.items?.length !== approved.rows.length) {
          throw new Error('Missing memory receipt');
        }
        if (state.memoryDraft === draft) delete state.memoryDraft;
        const rows=approved.rows;
        approved = null;
        if (stale()) return;
        const r=rows[0];
        state.savedMemory=rows.length===1 ? {id:result.game_ids[0],title:r.title,platform:labels[r.platform],story:outcome(r),time:totals(r)} : {count:rows.length};
        if (history.state?.lrHome) history.back();
        else navigate('/librarian', { replace:true });
        changeToast(result.change, rerender);
      }
    } catch (err) {
      if (stale()) return;
      if (reviewing && approved && uncertainSave(err)) {
        approved = null;
        inspectSave = true;
        error.textContent = 'Couldn’t confirm the save. Check recent fixes before adding these games again.';
        return;
      }
      const index = err.pickIndex ?? err.data?.details?.pickIndex;
      if (Number.isInteger(index) && index >= 0 && index < picks.size) {
        busy = false;
        browse.inert = false;
        actions();
        if (err.status===409) stalePick = key([...picks.values()][index].game);
        editPick(index,err.field || (err.status === 409 ? '[data-skip]' : '[data-hours]'));
      }
      error.textContent = err.message;
    }
    finally { delete draft.saving; busy = false; browse.inert = false; actions(); }
  };
  const params = new URLSearchParams(location.search);
  const requested = params.get('system');
  const initial = systems.some(s => s.key === requested) ? requested : platform;
  // Only accept a local catalog title. Never pass arbitrary URL text to IGDB.
  const target = params.get('title');
  const match = target && [...items,...owned].find(g=>g.platform===initial && g.title===target);
  expand.onclick = () => {
    browse.classList.remove('mem-target');
    switchSystem(platform);
    search.focus();
  };
  if (match) {
    browse.classList.add('mem-target');
    draft.query = target;
    draft.year = '';
    skipped.delete(match.platform + ':' + key(match));
  }
  switchSystem(initial, !!match || initial === platform);
  if (picks.size && params.has('draft')) back.click();
}
