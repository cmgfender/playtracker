import { exactPlaytime } from '../playtext.js';
import { api, cover, esc, icon, navigate, plural, rerender, state } from '../app.js';
import { changeToast, effectHtml } from './fix.js';
import { memoryKey as fold, memoryRows, retroClues } from '../memories.js';

const titles = g => [g.title,...g.aliases].map(fold).filter(Boolean);
const key = g => g.platform + ':' + fold(g.library_title || g.title);
const releaseLabel = g => g.release_on ? new Date(g.release_on+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : String(g.year);
// The text carries the entire meaning. The strip is an overview of months,
// not a claim to know which specific days were played.
function timing(g,year) {
  if (!year) return 'Year unknown · Hours count toward your lifetime total only.';
  const launch = Number(year)===g.year;
  if (launch && !g.release_on) return 'Saved as '+esc(year)+'. Hours count toward your lifetime total until you add dates. The launch day is unknown.';
  const now = new Date(), current = Number(year)===now.getFullYear();
  const start = launch ? Number(g.release_on.slice(5,7))-1 : 0;
  const end = current ? now.getMonth() : 11;
  const dates = (launch ? releaseLabel(g) : 'Jan 1, '+year)+' – '+(current ? 'today' : 'Dec 31, '+year);
  const months = Array.from('JFMAMJJASOND',(m,i)=>`<span class="${i>=start && i<=end?'on':''}">${m}</span>`).join('');
  return `<b>Estimated play window</b><span>${esc(dates)}</span><span class="mem-months" aria-hidden="true">${months}</span>`;
}
const otherCopy = (g,labels) => g.also_on?.length ? `<p class="mem-copy">Separate ${esc(labels[g.platform])} copy · ${esc(g.also_on.join(', '))} stays unchanged</p>` : '';
// Decorative media behind the actual cover. If artwork is unavailable,
// the built-in selection still has a distinct cartridge or disc sleeve.
const cartridge = new Set(['nes','snes','n64','gb','gbc','gba','nds','3ds','switch','switch2','vita','genesis','sms','atari2600']);
const sleeve = platform => cartridge.has(platform) ? 'mem-cart' :
  ['mobile','arcade','pc'].includes(platform) ? 'mem-poster' : 'mem-disc';
const option = (value, text, selected) => `<option value="${esc(String(value))}"${selected ? ' selected' : ''}>${esc(String(text))}</option>`;

export async function rememberGames(view, stale) {
  // A return during Save must see the result before fetching missing games.
  if (state.memoryDraft?.saving) {
    await state.memoryDraft.saving.catch(() => {});
    if (stale()) return;
  }
  const {items,systems,igdb,owned=[]} = await api('/librarian/classics');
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
      <section class="mem-browse">
        <div class="card mem-controls">
          <div class="mem-tools">
            <label>System<select id="mem-system" class="input">${systemOptions}</select></label>
            <label>Release year<select id="mem-era" class="input"></select></label>
            <label><span class="mem-search-label">Find a game</span><input id="mem-find" class="input" type="search" maxlength="90" aria-label="Find a game" placeholder="Search by title"></label>
          </div>
          <div class="mem-quick" role="group" aria-label="Quick system picks">${[['n64','N64'],['gamecube','GameCube'],['ps1','PS1'],['ps2','PS2'],['ps3','PS3'],['x360','Xbox 360']].map(([k,l]) =>
            `<button class="btn sm" data-system="${k}">${l}</button>`).join('')}</div>
        </div>
        <div class="mem-sources">
          <div class="mem-info">${igdb ? 'IGDB + Vestigo' : '<a class="link" href="/settings#metadata" data-link>Connect IGDB</a>'}</div>
          <details class="mem-retro"><summary>RetroAchievements</summary>
          <p>Choose your User Completion Progress JSON to highlight games on this system. The file stays on this device. You choose what to add.</p>
          <input type="file" accept="application/json,.json" aria-label="RetroAchievements progress file">
          <div role="status"></div></details>
        </div>
        <div class="mem-heading"><h2></h2><span class="mem-result" role="status"></span>
          <button class="link linkbtn" data-restore hidden></button></div>
        <div class="mem-network"></div><div class="mem-list"></div>
        <div class="mem-owned"></div>
        <div class="mem-end"></div>
      </section>
      <section class="mem-review" hidden></section>
      <div class="mem-tray" hidden>
        <p role="alert" class="mem-error"></p>
        <div class="mem-tray-row"><button class="btn" data-mem-back>Selected</button><button class="btn primary" data-go>Review</button></div>
      </div>
    </div>`;
  const browse = q('.mem-browse'), list = q('.mem-list'), review = q('.mem-review');
  const go = q('[data-go]'), back = q('[data-mem-back]'), error = q('.mem-error');
  const system = q('#mem-system'), filter = q('#mem-era'), search = q('#mem-find');
  let onlyPicked = false, hiddenMatches = [], resultCount = '';
  function showCount() {
    q('.mem-result').textContent = resultCount + (loading && !onlyPicked ? ' · Checking IGDB…' : '');
  }
  function actions() {
    q('.mem-tray').hidden = !picks.size && !onlyPicked && !error.textContent;
    go.disabled = busy || !picks.size;
    back.disabled = busy;
    back.textContent = reviewing ? 'Back' : onlyPicked ? 'Browse' : 'Selected';
    go.textContent = busy ? 'Working…' : (reviewing ? 'Save ' : 'Review ') + plural(picks.size,'game');
  }
  function card(g, i) {
    const pick = picks.get(key(g));
    const years = Array.from({length:Math.max(0,current - g.year)},(_,n) => g.year + n + 1);
    const year = pick?.year;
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
      <div class="mem-choices" role="group" aria-label="${esc(g.title + ' · ' + labels[g.platform])}">
        <button class="btn sm" data-pick="played" aria-pressed="${pick?.status === null}">Played</button>
        <button class="btn sm" data-pick="beaten" aria-pressed="${pick?.status === 'beaten'}">Beat it</button>
        <button class="btn sm ghost" data-skip>${pick ? 'Remove' : 'Skip'}</button></div>
      ${pick ? `<div class="mem-edit">
        <div class="mem-when"><label>Year played<select class="input" data-when>
          ${option('','Year unknown',!year)}${option(g.year,String(g.year),year === String(g.year))}
          ${years.map(y => option(y,y,year === String(y))).join('')}</select></label>
          <button type="button" class="link linkbtn" data-launch aria-pressed="${year === String(g.year)}">Release year · ${g.year}</button></div>
        <label>Hours (optional)<input type="number" class="input" data-hours inputmode="decimal" min="0.01" step="any" placeholder="Unknown" value="${esc(pick.hours)}"></label><p class="mem-window" role="status">${timing(g,year)}</p></div>` : ''}
    </article>`;
  }
  function draw() {
    const local = items.filter(g => g.platform === platform && (!year || String(g.year) === year) &&
      (!query || titles(g).some(t => t.includes(fold(query)))));
    // Keep the originally chosen release stable while a slower response arrives.
    const seen = new Set();
    const games = [];
    for (const g of [...records,...local]) {
      const keys = titles(g).map(t => t + (g.release ? ':' + g.release : ''));
      if (keys.some(t => seen.has(t))) continue;
      keys.forEach(t => seen.add(t));
      const picked = picks.get(key(g));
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
    const found = onlyPicked || !fold(query) ? [] : owned.filter(g=>g.platform===platform && (!year || String(g.year)===year) && titles(g).some(t=>t.includes(fold(query))));
    resultCount = found.length ? (visible.length ? visible.length+' to add · ' : '')+found.length+' in your library' : plural(visible.length,'game');
    showCount();
    q('.mem-owned').innerHTML = found.length ? '<h3>Already in your library</h3>'+found.map(g=>`<a class="card mem-match" data-link href="/librarian/review?game=${g.id}"><b>${esc(g.title)}</b><span>Edit plays and dates ${icon('chevR','ic-inline')}</span></a>`).join('') : '';
    list.innerHTML = visible.map(card).join('') || (found.length ? '' : `<div class="card mem-empty">${onlyPicked ? 'No games selected.' : loading ? 'Looking for releases…' : hiddenMatches.length ? 'You skipped the remaining matches. Choose Show skipped to bring them back.' : 'No matches here. Try another year or search by title.'}</div>`);
    q('.mem-end').innerHTML = onlyPicked ? '' : `
      ${more ? `<button class="btn" data-more ${loading ? 'disabled' : ''}>Show more games</button>` : ''}
      <a class="link" data-link href="/librarian/dates?add=1&system=${platform}">Add a game by hand</a>
      <span>Story estimates never add hours to your playtime. Release years are for this system. Built-in dates use North America. IGDB uses North America when known, then worldwide or the earliest listed region.</span>`;
    actions();
  }
  async function load(next = false) {
    const mine = ++token;
    const want = next ? page + 1 : 0;
    if (!next) { records = []; page = 0; more = false; }
    failed = false;
    loading = igdb;
    draw();
    if (!igdb) return;
    try {
      const params = new URLSearchParams({platform,year,q:query,page:String(want)});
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
  system.onchange = () => switchSystem(system.value);
  filter.onchange = () => { clearTimeout(timer); loadWithFilters(); };
  function loadWithFilters() {
    query = search.value.trim();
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
  list.addEventListener('input', e => {
    const row = e.target.closest('[data-i]');
    if (!row || busy) return;
    const pick = picks.get(key(visible[row.dataset.i]));
    if (e.target.matches('[data-when]')) {
      pick.year = e.target.value;
      row.querySelector('.mem-window').innerHTML = timing(pick.game,pick.year);
      row.querySelector('[data-launch]').setAttribute('aria-pressed',String(pick.year === String(pick.game.year)));
    }
    if (e.target.matches('[data-hours]')) {
      pick.hours = e.target.value;
      pick.invalid = !e.target.validity.valid;
    }
    error.textContent = '';
  });
  browse.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || busy) return;
    if (b.dataset.system) return switchSystem(b.dataset.system);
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
    if (b.hasAttribute('data-launch')) {
      previous.year = previous.year === String(game.year) ? '' : String(game.year);
      row.querySelector('[data-when]').value = previous.year;
      row.querySelector('.mem-window').innerHTML = timing(game,previous.year);
      b.setAttribute('aria-pressed',String(!!previous.year));
      return;
    }
    if (b.dataset.pick) {
      picks.set(id, {game,status:b.dataset.pick === 'beaten' ? 'beaten' : null,
        year:previous?.year || '',hours:previous?.hours || '',invalid:previous?.invalid || false});
    } else if (previous) picks.delete(id);
    else skipped.add(game.platform + ':' + id);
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
    if (b.dataset.pick && !previous) {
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
  review.onclick = e => {
    const edit = e.target.closest('[data-edit]');
    if (!edit || busy || !reviewing) return;
    const index = Number(edit.dataset.edit);
    back.click();
    onlyPicked = true;
    q('.mem-controls').hidden = q('.mem-sources').hidden = true;
    draw();
    const card = q(`[data-i="${index}"]`);
    card?.scrollIntoView({block:'center'});
    card?.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
  };
  go.onclick = async () => {
    if (busy || !picks.size) return;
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
            <div><b>${esc(r.title)}</b><p>${esc(labels[r.platform])} · ${r.status ? 'Beaten' : 'Played'} · ${r.year || 'Year unknown'} · ${r.minutes ? exactPlaytime(r.minutes) : 'No hours added'}</p></div>
            <button type="button" data-edit="${i}" class="btn sm ghost" aria-label="Edit ${esc(r.title)}">Edit</button>
            ${otherCopy(chosen[i],labels)}${r.minutes ? '<p class="mem-window">'+timing(chosen[i],r.year)+'</p>':''}</div>`
        ).join('') + `<div class="mem-impact"><b>${delta ? exactPlaytime(delta) + ' added to your lifetime total' : 'Your lifetime hours stay the same'}</b>
          <p>Only your own hours count. You can undo this addition in Recent fixes.</p>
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
        if (state.memoryDraft === draft) delete state.memoryDraft;
        approved = null;
        if (stale()) return;
        if (history.state?.lrHome) history.back();
        else navigate('/librarian', { replace:true });
        changeToast(result.change, rerender);
      }
    } catch (err) { error.textContent = err.message; }
    finally { delete draft.saving; busy = false; browse.inert = false; actions(); }
  };
  const requested = new URLSearchParams(location.search).get('system');
  const initial = systems.some(s => s.key === requested) ? requested : platform;
  switchSystem(initial, initial === platform);
}
