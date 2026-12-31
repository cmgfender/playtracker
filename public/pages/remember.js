import { draftWriter, draftPath, draftPick, draftRef, copyEvidence } from '../memory-draft.js';
import { systemArt } from '../console-art.js';
import { MEMORY_PARTS, fixedPart, isGift, launchPart, partLabel, validPart } from '../memory-periods.js';
import { exactPlaytime } from '../playtext.js';
import { api, cover, esc, gameIdentity, icon, navigate, plural, rerender, state } from '../app.js';
import { changeToast, effectHtml, uncertainSave } from './fix.js';
import { consoleResults, memorySpelling, memoryConnections, memoryExtras, memoryArtwork, memoryGroups, memoryPage, memorySlot, memorySystems, finishQuestion, lastYear, memoryGuides, routineMinutes, memoryFinish, memoryKey as fold, memoryMonth, memorySearch, memoryShelf, memoryYearHints, memoryRows, memorySpan, memoryWindow, retroClues, yearQuestion, yearSummary } from '../memories.js';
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
  if (r.gift_year) return partLabel('gift',r.gift_year)+'. '+totals({...r,gift_year:null});
  if (r.part==='gift' || (r.part && !r.year)) {
    const time=r.minutes ? exactPlaytime(r.minutes)+' in lifetime playtime only.' : 'No hours added.';
    return partLabel(r.part,r.year)+'. '+time+' No play dates added.';
  }
  if (!r.year && !r.minutes) return 'No dates or hours added.';
  // (with both, the sentence about where the hours go says the year and the hours)
  if (r.year && r.minutes) return [r.kept_playing ? 'Includes your time after the ending.' : '',r.status_year===null ? yearSummary(r) : ''].filter(Boolean).join(' ');
  const time = r.minutes ? exactPlaytime(r.minutes) + (r.kept_playing ? ' in all, including time after the ending' : ' in all') : 'No hours added';
  return r.year ? (r.part ? partLabel(r.part,r.year) : r.year)+(r.until>r.year ? ' to '+r.until : '')+' · '+time+(r.status_year===null ? '. '+yearSummary(r) : '') : time+'. No dates added.';
}
// One plain sentence: what will be saved, and where the hours go.
const minutesOf = hours => { const m = Math.round(Number(hours)*60); return Number.isFinite(m) && m > 0 ? m : 0; };
const rangeDay = d=>d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
function timing(g,year,minutes,until,part,finishBy,playYear) {
  if (playYear) return 'Got it for Christmas '+esc(year)+'. '+timing(g,playYear,minutes);
  if (part==='gift' || (part && !year)) return esc(partLabel(part,year))+'. '+
    (minutes ? exactPlaytime(minutes)+' in lifetime playtime only.' : 'No hours added.')+' No play dates added.';
  if (fixedPart(part) && year) {
    const w=memoryWindow(g,year,minutes,new Date(),until,part,finishBy);
    if (!w) return 'Choose another period or year.';
    const span=rangeDay(w.start)+' – '+rangeDay(w.end);
    return (minutes ? exactPlaytime(minutes)+' spread over ' : 'No hours added. ')+span+'.';
  }
  const last = lastYear(year,until);
  if (!minutes) return year ? 'Saved under '+esc(year)+(last===year ? '' : ' to '+esc(last))+'. No hours added.' : 'No hours or dates added. You can leave both blank.';
  const time = exactPlaytime(minutes);
  if (!year) return time+' goes in your total, with no dates.';
  const w = memoryWindow(g,year,minutes,new Date(),until,part,finishBy);
  const span = memorySpan(w,year);
  return time+(span.startsWith('in ') ? ', all ' : ', spread ')+esc(span)+'.';
}
// A game you already have on another system: the play joins its page.
const otherCopy = (g,labels,apart=false) => g.same && apart ? `<p class="mem-copy">This gets a page of its own, apart from the one you have for ${esc(g.same.title)}.</p>` :
  g.same ? `<p class="mem-copy">You have ${esc(g.same.title)}${g.same.systems.length ? ' on '+esc(g.same.systems.join(' and ')) : ' already'}. This adds your ${esc(labels[g.platform])} play to the same page.</p>` :
  g.also_on?.length ? `<p class="mem-copy">Adds a separate ${esc(labels[g.platform])} copy. Your ${esc(g.also_on.join(', '))} hours stay the same.</p>` : '';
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
  const prior=state.memoryDraft;
  if (prior?.writer?.pending) await prior.writer.flush().catch(()=>{});
  if (stale()) return;
  const {items,systems:all,calendar_parts:calendar,igdb,owned=[],across_systems:across,draft:summary} = await api('/librarian/classics');
  if (stale()) return;
  const local=prior?.writer?.error || prior?.writer?.pending;
  const checkpoint=!local && summary?.saved_at ? await api(draftPath,{live:true}) : null;
  if (stale()) return;
  const place=local ? prior.place : checkpoint?.data;
  const revision=checkpoint?.revision || summary?.revision;
  const refs=new Map([...items,...(checkpoint?.games || [])].map(g=>[draftRef(g),g]));
  for (const g of checkpoint?.catalog || []) {
    if (!refs.has(draftRef(g))) refs.set(draftRef(g),{...g,unavailable:true});
  }
  let changed=0;
  if (revision && !local) {
    state.memoryDraft={picks:new Map(),skipped:new Set(place?.skipped || [])};
    state.memoryLater=new Map();
    // An empty library draft also wins over this tab’s last visit. Another
    // device may have cleared the list or replaced the library.
    state.memorySystems=place?.route;
    if (place) {
      Object.assign(state.memoryDraft,{platform:place.platform,query:place.query,year:place.year,
        by:place.by,touring:place.touring,deciding:place.deciding});
      for (const answer of place.picks) {
        const game=refs.get(answer.ref);
        if (!game) { changed++; continue; }
        const pick={...answer,game};
        if (game.unavailable || answer.copies!==copyEvidence(game)) { pick.separate=false; changed++; }
        state.memoryDraft.picks.set(key(game),pick);
      }
      for (const ref of place.maybes) {
        const game=refs.get(ref);
        if (game) {
          if (game.unavailable || game.possible?.length) changed++;
          state.memoryLater.set(memorySlot(game),game);
        }
        else changed++;
      }
    }
  }
  // (without IGDB, a system with no built-in games would only show an empty list)
  const systems = all.filter(s => igdb || [...items,...owned,...(checkpoint?.games || [])].some(g => g.platform === s.key));
  if (stale()) return;
  const titlesInCatalog=new Set([...items,...owned].map(g=>fold(g.title)));
  const findTitle=text=>memorySearch(text,systems,titlesInCatalog);
  const labels = {all:'All systems',...Object.fromEntries(systems.map(s => [s.key, s.label]))};
  // Retain unfinished choices in memory during navigation. Neither imported
  // RetroAchievements files nor permission to save survive a page change.
  const draft = state.memoryDraft ??= { picks: new Map(), skipped: new Set() };
  const { picks, skipped } = draft;
  const writer=draft.writer ??= revision && !window.vestigoApp?.readOnly
    ? draftWriter(api,revision,()=>state.memoryDraft===draft) : null;
  let platform = draft.platform==='all' || systems.some(s => s.key === draft.platform) ? draft.platform : 'all', query = '', year = '', reviewing = false, busy = false, approved = null;
  let records = [], batches = [], page = 0, more = false, token = 0, loading = false, failed = false, timer, browseY = 0;
  let saved = [], lookupFailed = false, limit = 24, by = !!draft.by;
  let retro = null, clues = new Map(), visible = [];
  const current = new Date().getFullYear();
  const q = s => view.querySelector(s);
  // The legacy device bookmark remembers only systems and positions.
  // The library draft is authoritative for answers and the current view.
  const bookmark = 'vestigo.remember.systems';
  let storage;
  if (!state.household) {
    try { storage = window.localStorage; } catch { /* private browsing */ }
  }
  let previousList = state.memorySystems;
  if (revision && !local && !place) {
    try { storage?.removeItem(bookmark); } catch { /* unavailable */ }
  }
  if (!revision && !previousList && storage) {
    try { previousList = JSON.parse(storage.getItem(bookmark)); } catch { /* missing or corrupt bookmark */ }
  }
  let route = memorySystems(systems,previousList);
  const later = state.memoryLater ??= new Map();
  const candidates = new Map(items.filter(g=>!g.possible?.length && !g.hidden).map(g=>[memorySlot(g),g]));
  const already = new Set(owned.map(memorySlot));
  for (const [id,g] of later) {
    if (g.unavailable || g.possible?.length) continue;
    if (already.has(id) || (!candidates.has(id) && !g.igdb_id)) later.delete(id);
  }
  const groups = new Map();
  function sets(id) {
    if (!groups.has(id)) groups.set(id,memoryGroups(id,items,owned));
    return groups.get(id);
  }
  let touring = false, deciding = false, choosing = false, chosen = new Set(), expandedSystems = false;
  let pageOfGames, activeGroup, removed, returnTo;
  let decisionOrder=[];
  expandedSystems=!!place?.expanded;
  if (place?.removed) {
    const answer=place.removed.pick;
    const game=refs.get(answer.ref);
    if (game && !game.unavailable && !picks.has(key(game)) && !later.has(memorySlot(game))) {
      const pick={...answer,game,separate:answer.separate && answer.copies===copyEvidence(game)};
      removed={id:key(game),index:place.removed.index,game,pick};
    }
  }
  // Only keep catalog pages in this view. Never persist provider records,
  // titles, picks or history in the device bookmark.
  const visits=new Map();
  // No prefetch for a player's other systems. Opening a system looks up
  // only that system, and the next provider page needs an explicit tap.
  function extendSets() {
    if (!touring || query || year) return;
    const base=sets(platform);
    pageOfGames = base.concat(memoryExtras(platform,[...items,...owned],batches));
    activeGroup = pageOfGames[route.positions[platform]];
  }
  function rememberPlace() {
    if (stale() || state.memoryDraft!==draft) return;
    // External results can reorder between visits. Bookmark only the
    // last built-in page, never an offset into yesterday's provider data.
    state.memorySystems = memorySystems(systems,route);
    for (const id of route.ids) state.memorySystems.positions[id] = Math.min(route.positions[id],Math.max(0,sets(id).length-1));
    if (state.household || !storage) return;
    try {
      if (route.ids.length) storage.setItem(bookmark,JSON.stringify(state.memorySystems));
      else storage.removeItem(bookmark);
    } catch { storage = null; }
  }
  const systemOptions = option('all',labels.all,platform==='all') + [...new Set(systems.map(s => s.family))].map(family =>
    `<optgroup label="${esc(family)}">${systems.filter(s => s.family === family).map(s => option(s.key,s.label,s.key === platform)).join('')}</optgroup>`).join('');
  view.innerHTML = `<div class="page-h mem-title"><h1>Remember old games</h1></div>
    <div class="memories">
      <section class="mem-draft" hidden aria-label="Remember old games draft">
        <div><strong role="status"></strong><small></small></div>
        <button type="button" class="link linkbtn" data-retry-draft hidden>Retry</button>
        <button type="button" class="link linkbtn" data-open-maybes hidden>View Maybes</button>
        <button type="button" class="btn sm" data-pause>Pause &amp; leave</button>
        <details><summary>Clear draft</summary><p>Remove your picks, Maybes and browsing progress? Your saved games won’t change.</p>
          <button type="button" class="btn sm" data-discard>Yes, clear draft</button>
          <button type="button" class="link linkbtn" data-keep>Keep draft</button>
        </details>
      </section>
      <button type="button" class="btn sm mem-more-systems" hidden>Browse other games</button>
      <section class="mem-select" hidden aria-labelledby="mem-which">
        <div class="mem-selector-top">
          <h2 id="mem-which" tabindex="-1">Which systems did you play on?</h2>
          <p>Pick a few, or paste a list. <span class="mem-storage"></span></p>
          <input class="input" type="search" aria-label="Find a system" placeholder="Try N64, GameCube, PS2" maxlength="1200" data-filter-consoles>
          <p class="mem-list-limit" role="status" hidden>That list is too long. Paste it in smaller groups.</p>
          <div class="mem-selected" hidden></div>
          <div class="mem-filter-actions" hidden></div>
          <div class="mem-families" role="group" aria-label="Jump to a group"></div>
        </div>
        <div class="mem-console-grid"></div>
        <div class="mem-selector-actions">
          <p role="status"></p>
          <div class="mem-tray-row"><button type="button" class="btn" data-cancel-systems>Cancel</button>
          <button type="button" class="btn primary" data-start-systems>Show games</button></div>
        </div>
      </section>
      <section class="mem-browse">
        <div class="mem-intro"></div><div class="mem-trail" hidden></div>
        <div class="card mem-controls">
          <div class="mem-kicker"><h2>Search or browse</h2><button type="button" class="link linkbtn" data-reset hidden>Clear filters</button></div>
          <div class="mem-tools">
            <label class="mem-find"><span class="mem-search-label">Find a game</span>${window.vestigoApp ? `<span class="search">${icon('search')}` : ''}<input id="mem-find" class="input" type="search" maxlength="90" aria-label="Find a game" placeholder="Search by title or clue">${window.vestigoApp ? '</span>' : ''}</label>
            <label>Browse a system<select id="mem-system" class="input">${systemOptions}</select></label>
          </div>
          <div class="mem-quick" role="group" aria-label="Quick system picks">${[['all','All systems'],['n64','N64'],['gba','Game Boy Advance'],['gamecube','GameCube'],['ps1','PS1'],['ps2','PS2'],['ps3','PS3'],['nes','NES'],['snes','SNES'],['gb','Game Boy'],['nds','DS'],['genesis','Genesis'],['xbox_og','Xbox'],['x360','Xbox 360'],['atari2600','Atari']].filter(([k]) => labels[k]).map(([k,l]) =>
            `<button type="button" class="btn sm" data-system="${k}">${systemArt(k)}<span>${l}</span></button>`).join('')}</div>
        </div>
        <div class="mem-heading"><h2></h2><label class="mem-year"><span id="mem-year-label" class="sr-only">Release year</span><select id="mem-era" class="input"></select></label><span class="mem-result" role="status"></span>
          <button class="link linkbtn" data-restore hidden></button></div>
        <div class="mem-range" hidden><label><input type="checkbox" id="mem-by" ${by?'checked':''}>Include earlier releases</label></div>
        <div class="mem-history"></div><p class="mem-guide"></p><div class="mem-network"></div><div class="mem-owned"></div>
        <div class="mem-pick-tools" hidden>
          <label>Find a pick<input type="search" class="input" maxlength="90" data-find-pick placeholder="Game or system"></label>
          <button class="link linkbtn" type="button" data-clear-picks-search>Show all picks</button>
          <p role="status"></p>
        </div>
        <div class="mem-list"></div><div class="mem-elsewhere"></div>
        <div class="mem-end"></div><div class="mem-related"></div>
        <div class="mem-sources">
          <div class="mem-info">${igdb ? `IGDB + ${BRAND.name}` : '<a class="link" href="/settings#metadata" data-link>Find more games with IGDB</a>'}</div>
          <details class="mem-retro"><summary>RetroAchievements</summary>
          <p>Choose your User Completion Progress JSON to highlight games on this system. The file stays on this device. You choose what to add.</p>
          <input type="file" accept="application/json,.json" aria-label="RetroAchievements progress file">
          <div role="status"></div></details>
        </div>

      </section>
      <section class="mem-review" hidden></section>
      <div class="mem-tray" hidden>
        <div class="mem-undo" hidden><span role="status"></span><button type="button" class="link linkbtn" data-undo-remove>Undo removal</button></div>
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
  const chooser = q('.mem-select'), selector = q('[data-filter-consoles]');
  const grid = q('.mem-console-grid'), intro = q('.mem-intro'), trail = q('.mem-trail');
  const families = [...new Set(systems.map(s=>s.family))];
  const focusOn = element => {
    element?.focus({preventScroll:true});
    element?.scrollIntoView({block:'start'});
  };
  function selectionStatus(added=false) {
    const bar=q('.mem-selected');
    bar.hidden=!chosen.size;
    bar.innerHTML=Array.from(chosen,id=>`<button class="btn sm" type="button" data-unpick="${esc(id)}" aria-label="Remove ${esc(labels[id])} from my systems">${esc(labels[id])} <span aria-hidden="true">×</span></button>`).join('');
    if (added && chosen.size) {
      bar.scrollLeft=bar.scrollWidth;
      bar.scrollTop=bar.scrollHeight;
    }
    const button = q('[data-start-systems]');
    button.disabled = !chosen.size && !route.ids.length;
    button.textContent = chosen.size ? 'Show games' : route.ids.length ? 'Clear my systems' : 'Show games';
    const first = labels[chosen.values().next().value];
    q('.mem-storage').textContent = writer ? 'Your place, picks and Maybes save automatically.' : 'Save your picks before you close or reload.';
    q('.mem-selector-actions p').innerHTML = chosen.size
      ? esc(plural(chosen.size,'system')) + `<span> · ${esc(chosen.has(route.active) ? 'Continue with '+labels[route.active] : 'Start with '+first)}</span>`
      : route.ids.length ? 'Your games and picks will stay.' : 'Pick a system.';
  }
  function drawGrid() {
    const {matches,exact,unresolved}=consoleResults(systems,selector.value);
    const multiple=/[,;]/.test(selector.value);
    const free=exact.filter(id=>!chosen.has(id));
    const bar=q('.mem-filter-actions');
    bar.hidden=!selector.value.trim();
    bar.innerHTML=(multiple && free.length ? `<button type="button" class="btn sm" data-use-list>Add ${plural(free.length,'matching system')}</button>` : '')+
      '<button type="button" class="link linkbtn" data-show-systems>Show all systems</button>'+
      (multiple && unresolved.length ? '<small>Check these names separately · '+esc(unresolved.join(', '))+'</small>' : '');
    grid.innerHTML = families.map((family,i)=>{
      const consoles=matches.filter(s=>s.family===family);
      if (!consoles.length) return '';
      return `<section><h3 tabindex="-1" id="mem-family-${i}">${esc(family)}</h3><div>${consoles.map(s=>
        `<button type="button" class="mem-console" data-console="${esc(s.key)}" aria-pressed="${chosen.has(s.key)}">
          ${systemArt(s.key)}<span>${esc(s.label)}</span><b aria-hidden="true">✓</b></button>`).join('')}</div></section>`;
    }).join('') || '<p>No matching systems. Try a shorter name.</p>';
    q('.mem-families').hidden = !!selector.value;
  }
  function chooseSystems() {
    choosing = true;
    chosen = new Set(route.ids);
    selector.value = '';
    limitWarning.hidden=true;
    q('.mem-families').innerHTML = families.map((f,i)=>`<button type="button" class="btn sm" data-family="${i}">${esc(f)}</button>`).join('');
    drawGrid();
    selectionStatus();
    chooser.hidden = false;
    browse.hidden = true;
    actions();
    focusOn(q('#mem-which'));
  }
  function closeChooser() {
    choosing = false;
    chooser.hidden = true;
    grid.replaceChildren();
    browse.hidden = false;
    actions();
  }
  const limitWarning=q('.mem-list-limit');
  selector.oninput = () => { limitWarning.hidden=true; drawGrid(); };
  selector.onpaste = e => {
    // Search inputs normally remove line breaks, joining "NES" and
    // "SNES" into one word when someone pastes their list from Notes.
    const text=e.clipboardData?.getData('text/plain');
    if (!text) return;
    const list=text.replace(/[\r\n\t]+/g,', ').replace(/,\s*,/g,',').trim().replace(/,\s*$/,'');
    const {selectionStart:start,selectionEnd:end}=selector;
    if (list.length+selector.value.length-(end-start)>selector.maxLength) {
      e.preventDefault();
      limitWarning.hidden=false;
      return;
    }
    if (text===list) return;
    e.preventDefault();
    selector.setRangeText(list,start,end,'end');
    selector.dispatchEvent(new Event('input',{bubbles:true}));
  };
  selector.onkeydown = e => {
    if (e.isComposing || e.key!=='Enter') return;
    const addList=q('[data-use-list]');
    if (addList) {
      e.preventDefault();
      addList.click();
      return;
    }
    if (grid.querySelectorAll('[data-console]').length===1) {
      e.preventDefault();
      const hit=grid.querySelector('[data-console]');
      if (!chosen.has(hit.dataset.console)) hit.click();
      selector.select();
    }
  };
  chooser.onclick = e => {
    const b = e.target.closest('button');
    if (!b || !choosing || busy) return;
    if (b.dataset.unpick || b.hasAttribute('data-use-list')) {
      if (b.dataset.unpick) chosen.delete(b.dataset.unpick);
      else for (const id of consoleResults(systems,selector.value).exact) chosen.add(id);
      drawGrid();
      selectionStatus(!b.dataset.unpick);
      selector.focus({preventScroll:true});
      if (!b.dataset.unpick) selector.select();
    } else if (b.dataset.console) {
      const id = b.dataset.console;
      if (chosen.has(id)) chosen.delete(id); else chosen.add(id);
      b.setAttribute('aria-pressed',String(chosen.has(id)));
      selectionStatus(chosen.has(id));
      if (/[,;]/.test(selector.value)) {
        drawGrid();
        grid.querySelector('[data-console="'+id+'"]')?.focus({preventScroll:true});
      }
    } else if (b.dataset.family) focusOn(q('#mem-family-'+b.dataset.family));
    else if (b.hasAttribute('data-show-systems')) {
      selector.value = '';
      limitWarning.hidden=true;
      drawGrid();
      selector.focus();
    } else if (b.hasAttribute('data-cancel-systems')) {
      closeChooser();
      focusOn(q('[data-edit-systems]'));
    } else if (b.hasAttribute('data-start-systems')) {
      closeChooser();
      route = memorySystems(systems,{...route,ids:[...chosen]});
      if (route.active) visit(route.active);
      else {
        rememberPlace();
        leaveTour('all');
      }
    }
  };
  function visit(id, number, maybe=false) {
    if (!route.ids.includes(id)) return;
    if (touring && id!==platform) cacheVisit();
    const change = !touring || id!==platform;
    const prior=change ? visits.get(id) : null;
    const pages = change ? prior?.pages || sets(id) : pageOfGames;
    const index = memoryPage(pages,number ?? route.positions[id]);
    returnTo=null;
    route.active = id;
    route.positions[id] = index;
    draft.touring = touring = true;
    if (maybe && !deciding) {
      // A Maybe promoted to a pick stays in place while the player adds
      // its hours. The order is presentation only, never another pick.
      const priorOrder=restoring && place?.deciding ? place.decisionOrder || [] : [];
      decisionOrder=[...new Set([...priorOrder,...later.keys()])];
    }
    draft.deciding = deciding = maybe;
    pageOfGames = pages;
    activeGroup = pages[index];
    rememberPlace();
    if (change) {
      draft.by = by = q('#mem-by').checked = false;
      switchSystem(id,false,prior);
    } else draw();
    focusOn(q('.mem-trail h2'));
    if (!expandedSystems) q('.mem-steps [aria-current]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function cacheVisit() {
    if (!loading && !failed && pageOfGames && route.ids.includes(platform))
      visits.set(platform,{pages:pageOfGames,records,batches,page,more});
  }
  function leaveTour(id) {
    if (touring) cacheVisit();
    draft.touring = touring = draft.deciding = deciding = false;
    switchSystem(id);
    focusOn(search);
  }
  function showLater() {
    const button = q('[data-see-later]');
    if (!button) return;
    button.hidden = !deciding && !later.size;
    button.textContent = deciding ? 'Back to games' : 'Maybes ('+later.size+')';
    if (deciding) {
      q('.mem-topline p').textContent=later.size ? 'Remove anything you don’t recognize.' : 'All decided. Review your picks or return to games.';
      q('.mem-trail h2').textContent=later.size ? 'Maybe I played these' : 'No Maybes left';
    }
    if (!deciding) q('.mem-topline p').textContent = later.size ? (writer ? 'Maybes stay in your draft until you decide.' : 'Maybes last until you close or reload.') : 'Unsure? Mark it Maybe and decide later.';
    q('.mem-later-note').hidden = !deciding || !later.size;
  }
  function drawTrail() {
    const active = touring && !onlyPicked;
    list.classList.toggle('mem-guided',active);
    trail.hidden = !active;
    intro.hidden = onlyPicked || touring || browse.classList.contains('mem-target');
    q('.mem-controls').hidden = onlyPicked || touring;
    q('.mem-sources').hidden = onlyPicked || touring;
    if (!active) {
      trail.replaceChildren();
      if (!intro.hidden) {
        intro.innerHTML = route.active
          ? `<button type="button" class="mem-resume" data-visit="${esc(route.active)}">${systemArt(route.active)}
            <span><small>My systems · ${route.ids.length}</small>Continue with ${esc(labels[route.active])}</span>${icon('chevR','ic-inline')}</button>
            <button type="button" class="link linkbtn" data-edit-systems>Edit systems</button>`
          : `<div><strong>Remember the consoles?</strong><p>Pick yours and browse their games six at a time. No dates needed.</p></div>
            <button type="button" class="btn primary" data-edit-systems>Choose my systems ${icon('chevR','ic-inline')}</button>`;
      }
      return;
    }
    intro.replaceChildren();
    const {ids,positions} = route, index = ids.indexOf(platform), n = positions[platform];
    if (ids.length<=4) expandedSystems=false;
    const label = esc(labels[platform]), groupCount = sets(platform).length;
    const groupNumbers=sets(platform).flatMap((g,i)=>g.games.length ? [i] : []);
    const note = deciding ? 'Only Played and Beat it go into your review.' :
      activeGroup?.extra ? `More from IGDB · Set ${n+1-groupCount}` :
      activeGroup?.games.length ? `Released ${activeGroup.years} · Set ${groupNumbers.indexOf(n)+1} of ${groupNumbers.length}` :
        activeGroup ? 'You already have every game in this starter list.' : 'No suggestions on this system yet.';
    trail.innerHTML = `<div class="mem-topline"><button type="button" class="link linkbtn" data-edit-systems>Change systems</button>
        ${ids.length>4 ? '<button type="button" class="link linkbtn" data-expand-steps aria-expanded="'+expandedSystems+'">'+(expandedSystems ? 'Collapse systems' : 'Show all '+ids.length+' systems')+'</button>' : ''}
        <button type="button" class="link linkbtn" data-browse-all>Search all games</button></div>
      <div class="mem-steps${expandedSystems?' mem-wrap':''}" role="group" aria-label="My systems" ${ids.length===1 ? 'hidden' : ''}>${ids.map(id=>
        `<button type="button" class="btn sm" data-visit="${esc(id)}"${id===platform && !deciding ? ' aria-current="step"' : ''}>${systemArt(id)}${esc(labels[id])}</button>`).join('')}</div>
      <header class="mem-feature">
        <div><small>${deciding ? 'All my systems' : ids.length===1 ? 'My system' : 'System '+(index+1)+' of '+ids.length}</small>
          <h2 tabindex="-1">${deciding ? 'Maybe I played these' : label}</h2>
          ${!deciding && !activeGroup?.extra && groupNumbers.length>1 ? `<select class="input mem-jump" data-jump-set aria-label="Browse games by release year">${groupNumbers.map(i=>option(i,'Released '+pageOfGames[i].years+' · Set '+(groupNumbers.indexOf(i)+1)+' of '+groupNumbers.length,i===n)).join('')}</select>` : `<p>${note}</p>`}</div>
        <div class="mem-console-art" aria-hidden="true">${systemArt(deciding ? 'all' : platform)}</div>
      </header>
      ${returnTo ? `<button type="button" class="link linkbtn mem-link-back" data-source-set>← Back to ${esc(labels[returnTo.id])} · ${esc(returnTo.title)}</button>` : ''}
      <div class="mem-topline">
        <p>${deciding ? 'Remove anything you don’t recognize.' : ''}</p>
        <button type="button" class="link linkbtn" data-see-later></button>
      </div>
      <p class="mem-later-note">${writer?'Come back to these whenever you like.':'Maybes stay here until you close or reload the app.'}</p>`;
    showLater();
  }
  function suggestions() {
    const block = q('.mem-related');
    block.replaceChildren();
    if (!touring || deciding || onlyPicked) return;
    const selected = [...picks.values()].map(p=>p.game);
    const omitted = new Set(items.filter(g=>skipped.has(g.platform+':'+key(g))).map(memorySlot));
    const result = memoryConnections({ids:route.ids,items,owned,selected,visible,later,skipped:omitted});
    if (!result) return;
    block.innerHTML = `<small>From the same series as ${esc(result.source.title)}</small>
      <h3>${result.games.length===1 ? 'Did you play this too?' : 'Did you play these too?'}</h3>
      <div>${result.games.map(g=>`<button type="button" class="mem-relative" data-relative="${esc(memorySlot(g))}">
        ${systemArt(g.platform)}<span>${esc(g.title)}<small>${esc(labels[g.platform])} · ${g.year}</small></span>${icon('chevR','ic-inline')}
      </button>`).join('')}</div>`;
  }
  function turnPage() {
    if (deciding) return '<button class="btn" data-return-games>Back to '+esc(labels[platform])+'</button>';
    const i = route.ids.indexOf(platform), next = route.ids[i+1], n = route.positions[platform];
    const ahead=memoryPage(pageOfGames,n,1);
    const forward=ahead>=0;
    const extras = pageOfGames[ahead]?.extra;
    const showSystem = !forward || extras;
    const older = memoryPage(pageOfGames,n,-1)>=0 || i>0;
    return `<div class="mem-turn">
      ${older ? '<button class="btn" data-prev-set>Previous</button>' : ''}
      ${forward ? '<button class="btn primary" data-next-set>'+(extras && !activeGroup.extra ? 'More from IGDB' : 'Next games')+' '+icon('chevR','ic-inline')+'</button>' :
        more ? '<button class="btn primary" data-more '+(loading ? 'disabled' : '')+'>'+(loading ? 'Looking…' : 'Find more games')+'</button>' : ''}
      ${!showSystem ? '' : next ? '<button class="btn'+(forward || more ? '' : ' primary')+'" data-visit="'+esc(next)+'">Next · '+esc(labels[next])+icon('chevR','ic-inline')+'</button>' :
        '<button class="btn" data-edit-systems>Add another system</button>'}
      </div>${!forward && !next && later.size ? '<button class="btn" data-finish-maybes>Review maybes ('+later.size+')</button>' : ''}
      <button class="link linkbtn" data-browse-system>Browse all ${esc(labels[platform])} games</button>`;
  }
  function showCount() {
    q('.mem-result').textContent = resultCount + (loading && !onlyPicked ? ' · Checking IGDB…' : '');
  }
  const expand = q('.mem-more-systems');
  function actions() {
    // A preview or save can finish after navigation replaced this view.
    // Never query the next page for this sheet's controls.
    if (stale() || !view.contains(browse)) return;
    expand.hidden = !browse.classList.contains('mem-target') || onlyPicked || reviewing;
    q('.mem-tray').hidden = choosing || (!picks.size && !onlyPicked && !error.textContent && !removed);
    const undo=q('.mem-undo');
    undo.hidden=!removed || reviewing || !!error.textContent;
    if (removed) undo.querySelector('span').textContent=removed.game.title+' removed';
    go.hidden=!!removed && !picks.size && !onlyPicked;
    go.disabled = busy || !picks.size;
    back.disabled = busy;
    back.hidden = !picks.size && !onlyPicked || !reviewing && !onlyPicked && picks.size===1 && browse.classList.contains('mem-target') && visible.length===1 && picks.has(key(visible[0]));
    back.textContent = reviewing ? 'Back' : onlyPicked ? 'Browse' : 'View picks';
    go.textContent = inspectSave ? 'Check recent fixes' : busy ? 'Working…' : (reviewing ? 'Save ' : 'Review ') + plural(picks.size,'game');
  }
  function partOf(g,pick) {
    const {year,part}=pick;
    if (!calendar && (!year || (Number(year)===g.year && g.release_on))) return '';
    const allow=k=>validPart(k,year,g.release_on) && (calendar || !fixedPart(k));
    if (isGift(part)) {
      const later=Array.from({length:year ? Math.max(0,current-Number(year)) : 0},(_,i)=>Number(year)+1+i);
      return year ? `<label>Other lengths or a later year<select class="input" data-part>
        ${option('gift','Not sure when I played',part==='gift' && !pick.playYear)}
        <optgroup label="Started at Christmas">${Object.keys(MEMORY_PARTS).filter(k=>isGift(k) && k!=='gift' && allow(k)).map(k=>option(k,MEMORY_PARTS[k][2],part===k)).join('')}</optgroup>
        ${later.length ? `<optgroup label="I played in a later year">${later.map(y=>option('later-'+y,'Played in '+y,Number(pick.playYear)===y)).join('')}</optgroup>` : ''}
      </select></label>` : '<p>Leave the year blank if you only remember the gift.</p>';
    }
    const options=(title,ids)=>{
      const entries=ids.filter(allow).map(k=>option(k,MEMORY_PARTS[k][2],k===part));
      return entries.length ? '<optgroup label="'+title+'">'+entries.join('')+'</optgroup>' : '';
    };
    const periods=Object.keys(MEMORY_PARTS);
    return `<label class="mem-progress">When in the year?
      <select class="input" data-part>
        ${option('',year ? 'Use the year' : 'Month, season or holiday',!part)}
        ${options('Played from release',periods.filter(launchPart))}
        ${options('Played during',['jan-feb','mar-may','jun-aug','sep-nov','dec-feb','christmas','holidays'])}
        ${options('Month',periods.filter(k=>k.length===3 && k!=='mid'))}
        ${options('Approximate',['early','mid','late'])}
      </select></label>`;
  }
  const hoursText=m=>String(Number((m/60).toFixed(4)));
  function spanButtons(g,pick) {
    if (!calendar || !pick.year) return '';
    const gift=isGift(pick.part);
    if (!gift && (pick.part && !launchPart(pick.part) || !validPart('launch-1',pick.year,g.release_on))) return '';
    return `<div class="mem-tips mem-length">
      <p>${gift?'Started at Christmas?':'Played from launch?'} Pick a duration.</p>
      <div>${[1,3,6].map(n=>{
        const key=(gift?'gift-':'launch-')+n;
        return `<button type="button" class="btn sm" data-period="${key}" aria-pressed="${pick.part===key}">${n===1?'1 month':n+' months'}</button>`;
      }).join('')}</div></div>`;
  }
  function quickTime(g,pick) {
    if (pick.hours || pick.invalid || !finished(pick.status)) return '';
    const {main,extra,complete}=memoryGuides(g);
    const n=pick.status==='completed' ? complete : pick.kept ? extra : main;
    if (!n) return '';
    const label=pick.status==='completed' ? '100%' : pick.kept ? 'story and extras' : 'main story';
    return `<button class="btn sm" type="button" data-quick-time="${n}" aria-label="Use ${exactPlaytime(n)} ${label} estimate">Use ${exactPlaytime(n)}</button>`;
  }
  const useLabel=(n,total)=>(n===total?'✓ ':total?'Replace with ':'Use ')+exactPlaytime(n);
  function guides(g,pick) {
    if (!finished(pick.status)) return '';
    const {main,extra,complete}=memoryGuides(g);
    const choices=[[main,'Main story'],[extra,'Story + extras'],[complete,'100%']];
    const list=choices.filter(([m])=>m);
    if (!list.length) return '';
    const preferred=pick.status==='completed' ? complete : pick.kept ? extra : main;
    return `<div class="mem-guides"><span>${preferred ? 'Suggested total' : 'Starting point'} · optional</span>
      <div>${list.sort(([a],[b])=>Number(b===preferred)-Number(a===preferred)).map(([m,label])=>
        `<button type="button" data-typical="${m}" aria-pressed="${minutesOf(pick.hours)===m}"><span>${label}</span><b>${useLabel(m,minutesOf(pick.hours))}</b></button>`).join('')}</div></div>`;
  }
  function routine(pick) {
    const r=pick.routine || {};
    const field=(name,label,sample)=>`<label>${label}<input class="input" type="number" inputmode="numeric" min="1" step="1" placeholder="${sample}" data-routine="${name}" value="${esc(r[name] || '')}"></label>`;
    return `<div class="mem-routine">
      <button type="button" class="link linkbtn" data-calc aria-expanded="${!!r.open}">Estimate from my routine</button>
      <div class="mem-calculator" ${r.open?'':'hidden'}>
        ${field('times','Times a week','e.g. 3')}${field('minutes','Minutes each','e.g. 45')}
        ${field('length','For how long?','e.g. 2')}
        <label>Duration<select class="input" data-routine="unit">${option('weeks','Weeks',r.unit!=='months')}${option('months','Months',r.unit==='months')}</select></label>
        <p class="mem-math" role="status"></p>
        <button type="button" class="btn sm" data-apply disabled>Use this total</button>
      </div></div>`;
  }
  function updateRoutine(row,pick) {
    const r=pick.routine;
    if (!r?.open) return;
    const n=routineMinutes(r);
    const btn=row.querySelector('[data-apply]');
    btn.disabled=!n;
    btn.textContent=n ? (pick.hours ? 'Replace total with ' : 'Use ')+exactPlaytime(n) : 'Use this total';
    row.querySelector('.mem-math').textContent=n
      ? r.times+' × '+r.minutes+' min a week for '+r.length+' '+r.unit+' ≈ '+exactPlaytime(n)+' including the story. Dates stay separate.'
      : r.times && r.minutes && r.length ? 'Check the numbers. A week only has 168 hours.' : 'Include all sessions, even after the ending.';
  }
  function shortDetails(pick) {
    return [pick.invalid ? 'Check hours' : pick.hours ? exactPlaytime(minutesOf(pick.hours)) : '',
      pick.part ? partLabel(pick.part,pick.year) : pick.year ? pick.year+(pick.until && pick.until!==pick.year ? '–'+pick.until : '') : '',
      pick.playYear ? 'Played in '+pick.playYear : '',pick.kept ? 'Kept playing' : '',pick.status==='completed' ? '100%' : pick.status && !finished(pick.status) ? progress(pick.status) : '',pick.rating ? pick.rating/2+' ★' : ''].filter(Boolean).join(' · ');
  }
  function duration(pick) {
    return `<div class="mem-duration">
      <h4>How long did you play?</h4>
      <div class="mem-guide-options">${guides(pick.game,pick)}</div>
      <div class="mem-total">
        <label>Total hours<input type="number" class="input" aria-label="How many hours?" data-hours inputmode="decimal" min="0.01" step="any" placeholder="Not sure" value="${esc(pick.hours)}"></label>
        <div class="mem-adjust">
          ${[[-60,'−1h'],[60,'+1h'],[300,'+5h']].map(([n,label])=>`<button type="button" class="btn sm" data-adjust="${n}" aria-label="${n<0?'Subtract':'Add'} ${Math.abs(n)/60} ${Math.abs(n)===60?'hour':'hours'}">${label}</button>`).join('')}
          <button type="button" class="link linkbtn" data-clear-time>Clear</button>
        </div>
      </div>
      <p class="mem-extra"></p>
      ${routine(pick)}
    </div>`;
  }
  function updateTime(row,pick) {
    const total=minutesOf(pick.hours);
    row.querySelector('[data-clear-time]').disabled=!pick.hours && !pick.invalid;
    for (const b of row.querySelectorAll('[data-adjust]')) {
      const next=total+Number(b.dataset.adjust);
      b.disabled=pick.invalid || next<=0 || next>10000000;
    }
    for (const b of row.querySelectorAll('[data-typical]')) {
      const n=Number(b.dataset.typical);
      b.setAttribute('aria-pressed',String(n===total));
      b.querySelector('b').textContent=useLabel(n,total);
    }
    row.querySelector('.mem-quick-time').innerHTML=quickTime(pick.game,pick);
    const summary=row.querySelector('.mem-details summary');
    const facts=shortDetails(pick);
    const note=row.querySelector('.mem-result-note');
    const dest=summary.parentElement.open ? row.querySelector('.mem-feedback [role=status]') : summary;
    if (note.parentElement!==dest) dest.prepend(note);
    summary.querySelector('span').textContent=facts ? 'Edit details' : 'Add time & details';
    summary.querySelector('small').textContent=facts || 'Optional';
    row.querySelector('.mem-extra').textContent=pick.invalid ? 'Enter a positive number or clear the hours.' :
      pick.kept ? 'Include the story once. Add any time you played after the ending.' :
      total ? exactPlaytime(total)+' in total. Clear to leave hours unknown.' : 'Type your own total or leave it blank.';
    updateRoutine(row,pick);
  }
  // Your own rating, in the stars the game page uses (2 to 10 in steps of 2). Optional.
  function stars(g,pick) {
    const r = Number(pick.rating) || 0;
    return `<div class="mem-rate"><span>Your rating</span><div class="stars" role="radiogroup" aria-label="Your rating for ${esc(g.title)}">${[1,2,3,4,5].map(i =>
      `<button type="button" data-rate="${i*2}" class="${r >= i*2 ? 'on' : ''}" role="radio" aria-checked="${r === i*2}" aria-label="Rate ${i} of 5">${icon('star')}</button>`).join('')}</div></div>`;
  }
  // An estimated spill into another year doesn't date a finish.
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
    if (!year || year >= current || fixedPart(pick.part)) return {front:'',more:''};
    const auto = memoryWindow(g,year,minutesOf(pick.hours),new Date(),null,pick.part);
    const runs = !!auto?.ran && auto.end.getFullYear() > year;
    const stop = !pick.kept && Number(pick.finish) >= year && !pick.until && runs && Number(pick.finish) < auto.end.getFullYear();
    const html = `<label class="mem-progress">Played it until<select class="input" data-until>
      ${option('',stop ? 'By the end of '+pick.finish : runs ? 'About '+memoryMonth(auto.end) : 'The same year',!pick.until)}${runs ? option(year,'The end of '+year,Number(pick.until)===year) : ''}
      ${Array.from({length:current-year},(_,n)=>year+n+1).map(y=>option(y,y,String(y)===String(pick.until))).join('')}</select></label>`;
    const note = !pick.until && !stop && !finishBy(pick) ? '<small class="mem-estimate">We estimated the end from your hours. You can leave the finish year blank.</small>' : '';
    return runs ? {front:html+note,more:''} : {front:'',more:html};
  }
  function finishBy(pick) {
    return pick.kept ? null : memoryFinish(pick)?.value;
  }
  function describe(row,pick) {
    updateTime(row,pick);
    // (rewritten only when it changes, and never under the hand that is choosing in it)
    const u = untilField(pick.game,pick);
    for (const [sel,html] of [['.mem-until-front',u.front],['.mem-until-more',u.more]]) {
      const el = row.querySelector(sel);
      if (!el || el.dataset.html===html) continue;
      if (el.contains(document.activeElement)) {
        // Preserve focus on this select while its surrounding hint changes.
        const hint=el.querySelector('.mem-estimate');
        if (hint) hint.hidden=!!pick.until;
        continue;
      }
      el.innerHTML = html;
      el.dataset.html = html;
    }
    const milestone = row.querySelector('.mem-milestone');
    if (!milestone.contains(document.activeElement)) milestone.innerHTML=confirmation(pick);
    row.querySelector('.mem-result-note').textContent=said(pick);
    row.querySelector('.mem-window').innerHTML=pick.invalid ? 'Check the hours before review.' : timing(pick.game,pick.year,minutesOf(pick.hours),pick.until,pick.part,finishBy(pick),pick.playYear);
  }
  // A dated game on the same hardware can jog a memory. Never derive a
  // year from a release, an achievement, a sync or another person's play.
  const remembered = owned.filter(g=>Number.isInteger(g.played_year) && !g.hidden).sort((a,b)=>a.played_year-b.played_year);
  function datesInPicks(g) {
    return [...picks.values()].reverse().filter(p=>p.game.platform===g.platform && p.game.title!==g.title &&
      (p.part!=='gift' || p.playYear) && Number(p.playYear || p.year)>=p.game.year && Number(p.playYear || p.year)<=current)
      .map(p=>({title:p.game.title,platform:p.game.platform,year:p.game.year,played_year:Number(p.playYear || p.year),draft:true}));
  }
  function hints(g,pick) {
    if (isGift(pick.part)) return '<p class="mem-gift">'+(pick.playYear ? 'Only '+esc(pick.playYear)+' gets playtime. The finish date stays unknown.' : pick.part==='gift' ?
      'This saves the gift. Hours count toward your total. Play and finish dates stay unknown.' : 'Play starts on Dec 25. You can leave the finish year blank.')+'</p>';
    const near=datesInPicks(g).find(x=>x.played_year>=g.year) ||
      remembered.find(x=>x.platform===g.platform && x.played_year>=g.year && x.id && x.title!==g.title);
    const earlier=remembered.filter(x=>x.platform===g.platform && x.played_year<g.year).at(-1);
    const memory=near || earlier;
    return `<div class="mem-tips">
      ${memory ? `<p>${memory.draft ? 'You picked '+memory.played_year+' for '+esc(memory.title) : 'You played '+esc(memory.library_title || memory.title)+' in '+memory.played_year}.</p>` : ''}
      <div><button type="button" class="btn sm" data-past="${g.year}">${g.release_on?'At launch':'Release year'} · ${g.year}</button>
      ${calendar && validPart('gift',pick.year,g.release_on) ? '<button type="button" class="btn sm" data-gift>Got it for Christmas</button>' : ''}
      ${near && near.played_year!==g.year ? `<button type="button" class="btn sm" data-past="${near.played_year}">Same year · ${near.played_year}</button>` : ''}</div></div>`;
  }
  function yearChoices(g,pick) {
    const {year,part}=pick;
    const years=Array.from({length:Math.max(0,current-g.year+1)},(_,n)=>g.year+n);
    const landmarks=memoryYearHints(g,items,owned);
    for (const x of datesInPicks(g)) if (x.played_year>g.year) landmarks.set(x.played_year,'You picked this for '+x.title);
    const valid=y=>(!pick.playYear || y<Number(pick.playYear)) && (!part || launchPart(part) || validPart(part,y,g.release_on));
    const title=y=>y===g.year && !part ? 'When it came out' : !isGift(part) && landmarks.has(y) ? y+' · '+landmarks.get(y) : y;
    return option('','Not sure',!year)+years.filter(valid).map(y=>option(y,title(y),String(year)===String(y))).join('');
  }
  function card(g, i) {
    const pick = picks.get(key(g));
    const year = pick?.year;
    const until = pick ? untilField(g,pick) : {front:'',more:''};
    // (no launch day to start from: ask which part of the year, the whole year unless they say)

    const clue = clues.get(g.platform + ':' + g.title);
    const uncertain = touring && !onlyPicked && !pick;
    const savedForLater = later.has(memorySlot(g));
    const meta = touring && !onlyPicked && !deciding ? 'Released '+releaseLabel(g) : [labels[g.platform],releaseLabel(g)].filter(Boolean).join(' · ');
    const gift=isGift(pick?.part);
    const yearTitle=gift?'Which Christmas?':'When did you play?';
    const tag=pick && shortDetails(pick);
    const note=pick ? `<strong class="mem-result-note">${said(pick)}</strong>` : '';
    const main=memoryGuides(g).main;
    return `<article class="mem-game" data-i="${i}" aria-label="${esc(g.title)}">
      <div class="mem-card"><div aria-hidden="true">${cover({title:g.title,cover_url:g.cover_url},sleeve(g.platform))}</div>
        <div><div class="mem-meta">${esc(meta)}</div>
          <h3>${esc(g.title)}</h3>
          ${g.cue ? `<p>${esc(g.cue)}</p>` : ''}
          ${main ? `<small>Main story · about ${g.story_minutes ? exactPlaytime(main) : esc(g.hours)+' hours'}</small>` : ''}
          ${clue ? `<strong>${esc(clue)}</strong>` : ''}
        </div>
      </div>
      ${otherCopy(g,labels,!!pick?.separate)}
      ${g.same && pick ? `<label class="mem-finish"><input type="checkbox" data-separate ${pick.separate?'checked':''}> It’s a different game</label>` : ''}
      ${g.unavailable ? '<p class="mem-copy">This copy is already in your library. Your answers are still here. Remove it from the draft to continue.</p>' : ''}
      ${g.possible?.length ? `<div class="mem-copy"><b>Is this the copy you already have?</b>
        <p>We don’t know its exact system. Check your saved game before adding another.</p>
        ${g.possible.map(x=>`<a class="lr-hit" data-link href="/librarian/review?game=${x.id}"><span><b>Check ${esc(x.title)}</b><small>${esc(x.system || 'System unknown')}</small></span>${icon('chevR','ic-inline')}</a>`).join('')}
        <label class="mem-finish"><input type="checkbox" data-separate ${pick?.separate?'checked':''}> This is a different copy on ${esc(labels[g.platform])}. Keep its hours separate.</label></div>` : ''}
      <div class="mem-choices" role="group" aria-label="${esc(g.title + ' · ' + labels[g.platform])}">
        <button class="btn sm" data-pick="played" ${g.unavailable?'disabled':''} aria-pressed="${!!pick && !finished(pick.status)}">Played</button>
        <button class="btn sm" data-pick="beaten" ${g.unavailable?'disabled':''} aria-pressed="${finished(pick?.status)}">Beat it</button>
        ${uncertain ? `<button class="btn sm ghost" data-maybe aria-pressed="${savedForLater}">${deciding ? 'Remove' : savedForLater ? 'Maybe ✓' : 'Maybe'}</button>`
          : `<button class="btn sm ghost" data-skip>${pick ? 'Remove' : 'Skip'}</button>`}</div>
      ${pick ? `<div class="mem-edit">
        <div class="mem-quick-time">${quickTime(g,pick)}</div>
        <details class="mem-details" ${pick.open ? 'open' : ''}>
          <summary>${pick.open?'':note}<span>${tag?'Edit details':'Add time &amp; details'}</span> <small>${esc(tag || 'Optional')}</small></summary>
          <div class="mem-fields">
            ${finished(pick.status) ? `<div class="mem-finish">
              <label><input type="checkbox" data-after ${pick.kept?'checked':''}>I kept playing after I beat it</label>
              <label><input type="checkbox" data-complete ${pick.status==='completed'?'checked':''}>I got 100%</label></div>` :
              `<label class="mem-progress">Where I left off<select class="input" data-progress>
                ${['','playing','paused','dropped'].map(s=>option(s,s ? progress(s) : 'Not sure',s===(pick.status||''))).join('')}</select></label>`}
            <div class="mem-columns">
              ${duration(pick)}
              <div class="mem-dates">
                <h4>${yearTitle}</h4>
                ${hints(g,pick)}
                <label>${gift?'Gift year':'Start year'}<select class="input" aria-label="${yearTitle}" data-when>
                  ${yearChoices(g,pick)}</select></label>
                ${spanButtons(g,pick)}
                ${partOf(g,pick)}
                ${gift ? '<button type="button" class="link linkbtn" data-not-gift>Choose different dates</button>' : ''}
                <div class="mem-until-front" data-html="${esc(until.front)}">${until.front}</div>
                <div class="mem-until-more" data-html="${esc(until.more)}">${until.more}</div>
                <div class="mem-milestone">${confirmation(pick)}</div>
              </div>
            </div>
            ${stars(g,pick)}
            <div class="mem-feedback">
              <div role="status">${pick.open?note:''}
              <p class="mem-window">${timing(g,year,minutesOf(pick.hours),pick.until,pick.part,finishBy(pick),pick.playYear)}</p></div>
              <button type="button" class="btn sm" data-done>Done</button>
            </div>
          </div>
        </details></div>` : ''}
    </article>`;
  }
  const pickTools=q('.mem-pick-tools'), pickSearch=q('[data-find-pick]');
  const perPage=12;
  let pickOffset=0;
  function showPicks() {
    const phrase=fold(pickSearch.value);
    // Use the same names here that worked in the picker. In particular
    // "NES" must not select SNES, and "GBA SP" still means Game Boy Advance.
    const hardware=phrase ? consoleResults(systems,pickSearch.value) : null;
    const exact=hardware?.exact.length && !hardware.unresolved.length && !titlesInCatalog.has(phrase) && !/^\d+$/.test(phrase);
    const search=phrase && !exact ? findTitle(pickSearch.value) : null;
    const rows=visible.map((game,i)=>({game,i})).filter(({game})=>{
      if (!phrase) return true;
      if (exact) return hardware.exact.includes(game.platform);
      return search.test(game) || hardware.matches.some(s=>s.key===game.platform);
    });
    pickOffset=Math.min(pickOffset,Math.floor(Math.max(0,rows.length-1)/perPage)*perPage);
    const pageRows=rows.slice(pickOffset,pickOffset+perPage);
    const last=pickOffset+pageRows.length;
    pickTools.hidden=!phrase && visible.length<=6;
    q('[data-clear-picks-search]').hidden=!phrase;
    pickTools.querySelector('p').textContent=(rows.length>perPage ? (pickOffset+1)+'–'+last+' of '+rows.length+'. ' : '')+
      (phrase ? 'Review includes all '+plural(visible.length,'pick')+'.' : '');
    list.innerHTML=pageRows.map(({game,i})=>card(game,i)).join('') ||
      '<div class="card mem-empty">'+(phrase ? 'No picks match your search.' : 'No games selected.')+'</div>';
    q('.mem-end').innerHTML=rows.length<=perPage ? '' : `<div class="mem-turn">
      ${pickOffset ? '<button class="btn" type="button" data-pick-page="-1">Previous picks</button>' : ''}
      ${last<rows.length ? '<button class="btn primary" type="button" data-pick-page="1">Next picks</button>' : ''}</div>`;
  }
  pickSearch.oninput=()=>{
    if (!onlyPicked || busy) return;
    pickOffset=0;
    showPicks();
  };
  function draw() {
    drawTrail();
    pickTools.hidden=true;
    const guided = touring && !onlyPicked;
    const needle = fold(query);
    const match=findTitle(query);
    const focused=browse.classList.contains('mem-target');
    const remote=records.filter(g=>(platform==='all' || g.platform===platform) &&
      (!year || (by ? g.year<=Number(year) : g.year===Number(year))));
    const {choices,found:library,elsewhere,fromClues} = memoryShelf({items,owned,match,platform,year,by,query,focused,remote});
    if (!needle && platform==='all' && !year && !onlyPicked) {
      // A few familiar starting points before the mixed shelf. A saved
      // game still stays off the shelf, as do skipped and uncertain copies.
      const starters=['Super Mario 64','Golden Sun','Final Fantasy VII','GoldenEye 007','Metroid Fusion','Super Smash Bros. Melee','Sonic the Hedgehog','Super Mario World','Halo: Combat Evolved'];
      const order=g=>starters.includes(g.title) ? starters.indexOf(g.title) : starters.length;
      choices.sort((a,b)=>order(a)-order(b));
    }
    const widened = elsewhere && !!(choices.length || library.length);
    const selected = [...picks.values()].map(p => p.game);
    // Keep the actual release the player chose, even if the provider replies
    // later or the player changes to All systems before reviewing it.
    const seen = new Set(), ids = new Set(), games = [];
    for (const g of [...remote,...choices]) {
      const keys = titles(g).map(t => g.platform + ':' + t + ':' + g.year);
      const id = g.platform+':'+g.igdb_id;
      if (g.igdb_id ? ids.has(id) : keys.some(t=>seen.has(t))) continue;
      if (g.igdb_id) ids.add(id);
      keys.forEach(t => seen.add(t));
      const picked = picks.get(key(g))?.game || selected.find(x=>x.platform===g.platform &&
        (!g.igdb_id || !x.igdb_id) && x.year===g.year && fold(x.title)===fold(g.title));
      games.push(picked || g);
    }
    if (needle && remote.length) {
      // A fuzzy provider hit must never push a typed title or exact alias
      // off the first page, even with dozens of versions on other systems.
      const typed = fold(match.title);
      const priority = g => fold(g.title)===typed ? 0 : titles(g).includes(typed) ? 1 : match.test(g) ? 2 : 3;
      games.sort((a,b)=>priority(a)-priority(b));
    }
    const available = games.filter(g => !skipped.has(g.platform + ':' + key(g)));
    if (guided) {
      const decisions=deciding ? new Map([...selected.map(g=>[memorySlot(g),g]),...later]) : null;
      const group = deciding ? decisionOrder.map(id=>decisions.get(id)).filter(Boolean) : activeGroup?.games || [];
      visible = group.map(g=>picks.get(key(g))?.game ||
        selected.find(x=>(!g.igdb_id || !x.igdb_id) && memorySlot(x)===memorySlot(g)) || memoryArtwork(g,records));
      hiddenMatches = [];
    } else visible = onlyPicked ? selected : platform==='all' || widened ? available.slice(0,limit) : available;
    clues = retro ? retroClues(retro,visible,labels) : new Map();
    if (retro) q('.mem-retro [role=status]').textContent = plural(clues.size,'match','matches') + ' in this list.';
    if (!onlyPicked) visible.sort((a,b) => Number(clues.has(b.platform + ':' + b.title)) - Number(clues.has(a.platform + ':' + a.title)));
    q('.mem-heading').hidden = guided;
    if (!guided) hiddenMatches = games.filter(g => skipped.has(g.platform + ':' + key(g)));
    const restore = q('[data-restore]');
    q('.mem-year').hidden = onlyPicked || focused;
    q('.mem-range').hidden = guided || onlyPicked || focused || (!year && !by);
    restore.hidden = onlyPicked || !hiddenMatches.length;
    restore.textContent = 'Show skipped (' + hiddenMatches.length + ')';
    q('.mem-heading h2').textContent = onlyPicked ? 'Your selections' : widened ? labels.all : platform==='all' && !needle ? 'Remember these?' : labels[platform];
    q('[data-reset]').hidden = !year && !query && !by;
    q('.mem-guide').textContent = guided || onlyPicked || focused ? '' : [
      widened ? (remote.length ? 'Also showing built-in matches from other systems.' : 'No built-in matches on '+labels[platform]+'. Here are games on other systems.') : '',
      fromClues && choices.length ? 'Matched by clues in the game descriptions.' : '',
      platform==='all' && igdb && !across ? 'Choose one system to search IGDB too.' : '',
      !needle && !picks.size ? 'Mark the games you remember. You can add the details later.' : '',
    ].filter(Boolean).join(' ');
    q('.mem-network').innerHTML = !onlyPicked && (failed || lookupFailed) ? '<p role="status">'+
      (failed ? 'IGDB couldn’t load. ' : '')+(lookupFailed ? 'Couldn’t check your whole library. ' : '')+
      '<button class="link linkbtn" data-retry>Try again</button></p>' : '';
    // A game added by hand or sourced only from IGDB can be absent from
    // the built-in catalog. Let people open its play history here, too.
    const known = !needle && !(touring && deciding) && !onlyPicked && platform!=='all' ? owned.filter(g=>g.platform===platform) : [];
    q('.mem-history').innerHTML = !known.length ? '' : `<details><summary>${plural(known.length,'game')} you already have on ${esc(labels[platform])}</summary>
      <div>${known.map(g=>`<a class="lr-hit" data-link href="/librarian/review?game=${g.id}"><span><b>${esc(g.library_title || g.title)}</b><small>${g.played_year ? 'You played in '+g.played_year : 'Released in '+g.year}</small></span>${icon('chevR','ic-inline')}</a>`).join('')}</div></details>`;
    const matches = new Map(library.map(g=>[g.id,g]));
    for (const g of saved) if (!g.hidden && (matches.has(g.id) || !owned.some(o=>o.id===g.id))) matches.set(g.id,g);
    const found = onlyPicked || !needle ? [] : [...matches.values()];
    const count = onlyPicked ? visible.length : available.length;
    resultCount = found.length ? (count ? count+' to add · ' : '')+found.length+' in your library' : plural(count,'game');
    showCount();
    q('.mem-owned').innerHTML = found.length ? '<h3>Already in your library</h3>'+found.map(g=>`<a class="card mem-match" data-link href="/librarian/review?game=${g.id}"><span><b>${esc(g.library_title || g.title)}</b><small>${esc(g.platforms ? gameIdentity(g) : labels[g.platform]+' · '+g.year)}</small></span><span>Edit plays and dates ${icon('chevR','ic-inline')}</span></a>`).join('') : '';
    if (onlyPicked) {
      q('.mem-elsewhere').replaceChildren();
      showPicks();
      suggestions();
      actions();
      return;
    }
    function emptyList() {
      if (guided) {
        if (deciding) return 'No more maybes. You can keep browsing or review the games you picked.';
        return activeGroup ? 'These games are already in your library.' : 'Browse all games to look for more releases.';
      }
      if (loading) return 'Looking for releases…';
      if (hiddenMatches.length) return 'You skipped the remaining matches. Choose Show skipped to bring them back.';
      if (!focused && year) {
        const period=(by ? 'by ' : 'in ')+esc(year);
        return `No matches released ${period}. The filter uses the release year. You can add the year you played later.
          <div><button class="link linkbtn" data-all-years type="button">${needle ? 'Search' : 'Browse'} all years</button></div>`;
      }
      if (!needle) return 'Try another year or search by title.';
      if (!focused && platform!=='all') return `No matches on ${esc(labels[platform])}.
        <div><button class="link linkbtn" type="button" data-other="all">Search all systems</button></div>`;
      return failed || lookupFailed ? 'No matches so far.' : 'No matches. Try part of the title or a clue from the game.';
    }
    list.innerHTML = visible.map(card).join('') || (found.length ? '' : `<div class="card mem-empty">${emptyList()}</div>`);
    const spelling=needle && !guided && !onlyPicked && !focused && !loading && !found.length && !games.length && !year
      ? memorySpelling(match.title,items.filter(g=>!match.platform || g.platform===match.platform)) : [];
    const alternatives = new Map();
    if (needle && !onlyPicked && !widened && !focused) {
      for (const g of [...items,...owned]) {
        if (match.test(g) && ((platform!=='all' && g.platform!==platform) || (year && (by ? g.year>Number(year) : String(g.year)!==year)))) {
          const names = alternatives.get(g.platform) || [];
          names.push(g.title+(g.year ? ' · '+g.year : ''));
          alternatives.set(g.platform,names);
        }
      }
    }
    q('.mem-elsewhere').innerHTML = !alternatives.size && spelling.length
      ? '<h3>Did you mean…</h3>'+spelling.map(name=>`<button type="button" class="lr-hit" data-spelling="${esc(name)}">${esc(name)} ${icon('chevR','ic-inline')}</button>`).join('')
      : alternatives.size ? '<h3>More matches</h3>' + [...alternatives].map(([k,names]) =>
      `<button type="button" class="lr-hit" data-other="${esc(k)}"><span><b>${k===platform ? 'All years on ' : ''}${esc(labels[k])}</b><small>${esc(names[0])}${names.length>1 ? ' + '+(names.length-1)+' more' : ''}</small></span>${icon('chevR','ic-inline')}</button>`).join('') : '';
    q('.mem-end').innerHTML = guided ? turnPage() : `
      ${available.length>visible.length ? `<button class="btn" data-local>${more ? 'Show more games' : 'Show more · '+(available.length-visible.length)+' left'}</button>` :
        more ? `<button class="btn" data-more ${loading ? 'disabled' : ''}>Show more games</button>` : ''}
      ${browse.classList.contains('mem-target') || found.length ? '' : `<a class="link" data-link href="/librarian/dates?add=1${platform==='all' || widened ? '' : '&amp;system='+platform}&amp;title=${encodeURIComponent(match.title)}">Add a game by hand</a>`}
      <details><summary>About dates and hours</summary><p>Story times are a guide. Only the hours you enter count. Release dates are for this system in North America. When that date is missing, IGDB uses the worldwide date or the earliest region it knows.</p></details>`;
    suggestions();
    actions();
  }
  async function load(next = false, retained = null) {
    const mine = ++token;
    const want = next ? page + 1 : 0;
    if (!next) {
      records=retained?.records || [];
      batches=retained?.batches || [];
      page=retained?.page || 0;
      more=!!retained?.more;
      saved=[];
      limit=24;
      lookupFailed=false;
    }
    failed = false;
    const match=findTitle(query);
    const focused=browse.classList.contains('mem-target');
    loading = !retained && igdb && (platform!=='all' || (across && fold(match.title).length>=2)) && (!match.platform || match.platform===platform) && !focused;
    draw();
    function refresh() {
      if (mine !== token || stale() || !view.contains(browse)) return;
      // Keep active fields, taps and selections stable when results arrive.
      if (list.querySelector('.mem-details[open]') || list.contains(document.activeElement) || reviewing || onlyPicked || busy || choosing) {
        showCount();
        q('.mem-network').innerHTML = '<button class="btn sm" data-refresh>Show updated list</button>';
      } else draw();
    }
    if (!next && !focused && !year && fold(match.title).length>=2) {
      const params = new URLSearchParams({q:match.title,limit:8,sort:'match',identify:true});
      api('/games?'+params).then(r=>{
        if (mine === token && !stale()) { saved = r.items || []; refresh(); }
      }).catch(()=>{
        if (mine === token && !stale()) { lookupFailed = true; refresh(); }
      });
    }
    if (!loading) return;
    try {
      const params = new URLSearchParams({platform,year:by ? '' : year,q:match.title,page:String(want)});
      const r = await api('/librarian/discover?' + params);
      if (mine !== token || stale()) return;
      records = next ? records.concat(r.items) : r.items;
      batches.push(r.items);
      if (next && !touring) limit=Math.max(limit,visible.length+24);
      extendSets();
      page = want;
      more = r.more;
    } catch { if (mine === token) failed = true; }
    finally {
      if (mine === token && !stale()) {
        loading = false;
        refresh();
        if (!touring && next && !failed) trackVisit();
      }
    }
  }
  function switchSystem(k, resume = false, prior = null) {
    clearTimeout(timer);
    platform = k;
    system.value = k;
    draft.platform = k;
    draft.query = search.value = resume ? draft.query || '' : '';
    query = search.value.trim();
    const def = systems.find(s => s.key === platform);
    const last = by ? current : Math.min(current,def?.end || current);
    const available = [...new Set([...items,...owned].filter(g => k==='all' || g.platform === k).map(g => g.year))].sort((a,b) => a-b);
    const start = def?.start || available[0] || current;
    const years = (igdb && def) || by ? Array.from({length:last-start+1},(_,n)=>start+n) : available;
    q('#mem-year-label').textContent = by ? 'Released by' : 'Release year';
    filter.innerHTML = option('','All years',true) + years.map(y => option(y,y)).join('');
    if (resume && years.some(y => String(y) === draft.year)) filter.value = draft.year;
    draft.year = year = filter.value;
    for (const b of view.querySelectorAll('[data-system]')) b.setAttribute('aria-pressed',String(b.dataset.system === k));
    load(false,prior);
  }
  function changeSystem(k) {
    draft.query=findTitle(search.value).title;
    draft.year='';
    switchSystem(k,true);
  }
  q('#mem-by').onchange = e => {
    draft.by = by = e.target.checked;
    switchSystem(platform,true);
  };
  system.onchange = () => changeSystem(system.value);
  filter.onchange = () => { clearTimeout(timer); loadWithFilters(); };
  function loadWithFilters() {
    query = search.value.trim();
    const match=findTitle(query);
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
    timer = setTimeout(() => {
      if (stale() || !view.contains(browse)) return;
      loadWithFilters();
      trackVisit();
    }, 300);
  };
  q('input[type=file]').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    const status = q('.mem-retro [role=status]');
    try {
      if (file.size > 5000000) throw new Error('Choose a file under 5 MB.');
      const data = JSON.parse(await file.text());
      if (stale() || !view.contains(browse)) return;
      retroClues(data,[],labels);
      retro = data;
      draw();
    } catch (err) {
      if (stale() || !view.contains(browse)) return;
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
    if (!pick) return;
    const changed=!!pick.open!==e.target.open;
    const opening=e.target.open && !pick.open;
    pick.open=e.target.open;
    updateTime(row,pick);
    if (pick.open) {
      if (opening) {
        const tips=row.querySelector('.mem-tips:not(.mem-length)');
        if (tips) tips.outerHTML=hints(pick.game,pick);
        row.querySelector('[data-when]').innerHTML=yearChoices(pick.game,pick);
        if (e.isTrusted) row.scrollIntoView({block:'start'});
      }
    } else if (e.isTrusted && row.contains(document.activeElement)) {
      row.scrollIntoView({block:'nearest'});
    }
    // Native details toggles do not bubble.
    if (changed && writer) trackVisit();
  },true);
  function replaceEditor(row,pick,field) {
    const i=Number(row.dataset.i);
    pick.open = row.querySelector('.mem-details')?.open ?? pick.open;
    row.outerHTML=card(pick.game,i);
    const next=list.querySelector('[data-i="'+i+'"]');
    updateTime(next,pick);
    (next.querySelector(field) || next.querySelector('summary')).focus({preventScroll:true});
    error.textContent='';
  }
  function changeHours(row,pick,n) {
    const field=row.querySelector('[data-hours]');
    field.value=n ? hoursText(n) : '';
    field.dispatchEvent(new Event('input',{bubbles:true}));
  }
  list.addEventListener('input', e => {
    const row = e.target.closest('[data-i]');
    if (!row || busy) return;
    const pick = picks.get(key(visible[row.dataset.i]));
    e.target.removeAttribute('aria-invalid');
    e.target.removeAttribute('aria-describedby');
    if (e.target.matches('[data-separate]')) {
      if (pick) {
        pick.separate=e.target.checked;
        const note=row.querySelector('p.mem-copy');
        if (note && pick.game.same) note.outerHTML=otherCopy(pick.game,labels,pick.separate);
      }
      error.textContent='';
      actions();
      return;
    }
    if (!pick) return;
    if (e.target.matches('[data-routine]')) {
      pick.routine[e.target.dataset.routine]=e.target.value;
      updateRoutine(row,pick);
      return;
    }
    if (e.target.matches('[data-confirm-year]')) pick.finish = e.target.checked ? e.target.value : '';
    if (e.target.matches('[data-finish-year]')) pick.finish = e.target.value;
    if (e.target.matches('[data-after]')) pick.kept = e.target.checked;
    if (e.target.matches('[data-complete]')) pick.status = e.target.checked ? 'completed' : 'beaten';
    if (e.target.matches('[data-progress]')) pick.status = e.target.value || null;
    if (e.target.matches('[data-when],[data-until],[data-part]') && pick.finish) delete pick.finish;
    if (e.target.matches('[data-until]')) pick.until = e.target.value;
    if (e.target.matches('[data-part]')) {
      pick.playYear=e.target.value.startsWith('later-') ? e.target.value.slice(6) : '';
      pick.part=pick.playYear ? 'gift' : e.target.value;
      if (fixedPart(pick.part)) pick.until='';
      return replaceEditor(row,pick,'[data-part]');
    }
    if (e.target.matches('[data-when]')) {
      pick.year=e.target.value;
      pick.until='';
      if (isGift(pick.part) && !pick.year) pick.part='gift';
      if (!pick.year || Number(pick.playYear)<=Number(pick.year)) pick.playYear='';
      if (!validPart(pick.part,pick.year,pick.game.release_on)) pick.part='';
      return replaceEditor(row,pick,'[data-when]');
    }
    if (e.target.matches('[data-hours]')) {
      pick.hours = e.target.value;
      pick.invalid = !e.target.validity.valid || minutesOf(pick.hours)>10000000;
    }
    if (e.target.matches('[data-after],[data-complete]')) row.querySelector('.mem-guide-options').innerHTML=guides(pick.game,pick);
    describe(row,pick);
    error.textContent = '';
  });
  trail.addEventListener('change',e=>{
    if (!busy && e.target.hasAttribute('data-jump-set')) visit(platform,Number(e.target.value));
  });
  browse.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || busy) return;
    if (onlyPicked && b.hasAttribute('data-clear-picks-search')) {
      pickSearch.value='';
      pickSearch.oninput();
      if (pickTools.hidden) (list.querySelector('button') || back).focus();
      else pickSearch.focus();
      return;
    }
    if (onlyPicked && b.dataset.pickPage) {
      pickOffset+=Number(b.dataset.pickPage)*perPage;
      showPicks();
      focusOn(list.querySelector('button'));
      return;
    }
    if (b.hasAttribute('data-edit-systems')) return chooseSystems();
    if (b.dataset.visit) return visit(b.dataset.visit);
    if (b.hasAttribute('data-expand-steps')) {
      expandedSystems=q('.mem-steps').classList.toggle('mem-wrap');
      b.setAttribute('aria-expanded',String(expandedSystems));
      b.textContent=expandedSystems ? 'Collapse systems' : 'Show all '+route.ids.length+' systems';
      return;
    }
    if (b.hasAttribute('data-source-set') && returnTo) return visit(returnTo.id,returnTo.number);
    if (b.dataset.relative) {
      const slot = b.dataset.relative;
      const game = candidates.get(slot);
      if (!game) return;
      const index = sets(game.platform).findIndex(group=>group.games.some(g=>memorySlot(g)===slot));
      if (index<0) return;
      const from={id:platform,number:route.positions[platform],title:activeGroup?.years || 'More games'};
      visit(game.platform,index);
      returnTo=from;
      drawTrail();
      const card = q('[data-i="'+visible.findIndex(g=>memorySlot(g)===slot)+'"]');
      if (card) {
        card.tabIndex = -1;
        card.classList.add('mem-located');
        card.focus({preventScroll:true});
        card.scrollIntoView({block:'center'});
      }
      return;
    }
    if (b.hasAttribute('data-browse-all')) return leaveTour('all');
    if (b.hasAttribute('data-browse-system')) return leaveTour(platform);
    if (b.hasAttribute('data-see-later') || b.hasAttribute('data-finish-maybes')) return visit(platform,undefined,!deciding);
    if (b.hasAttribute('data-return-games')) return visit(platform);
    if (b.hasAttribute('data-next-set')) return visit(platform,memoryPage(pageOfGames,route.positions[platform],1));
    if (b.hasAttribute('data-prev-set')) {
      const n=memoryPage(pageOfGames,route.positions[platform],-1);
      if (n>=0) return visit(platform,n);
      return visit(route.ids[route.ids.indexOf(platform)-1]);
    }
    if (b.dataset.spelling) {
      search.value = draft.query = b.dataset.spelling;
      clearTimeout(timer);
      loadWithFilters();
      focusOn(search);
      return;
    }
    if (b.hasAttribute('data-all-years')) {
      // Keep the title and the selected system, including any explicit
      // system in the query. A guessed release date is not a play date.
      draft.by = by = q('#mem-by').checked = false;
      draft.query=search.value;
      draft.year='';
      switchSystem(platform,true);
      focusOn(search);
      return;
    }
    if (b.dataset.other) {
      browse.classList.remove('mem-target');
      draft.query = findTitle(search.value).title;
      draft.year = '';
      switchSystem(b.dataset.other,true);
      const heading = q('.mem-heading h2');
      heading.tabIndex = -1;
      heading.focus({preventScroll:true});
      heading.scrollIntoView({block:'center'});
      return;
    }
    if (b.dataset.system) return changeSystem(b.dataset.system);
    if (b.hasAttribute('data-retry')) return load(!lookupFailed && more);
    if (b.hasAttribute('data-local')) {
      const next = visible.length;
      limit += 24;
      draw();
      q('[data-i="'+next+'"] button')?.focus();
      return;
    }
    if (b.hasAttribute('data-reset')) {
      draft.by = by = q('#mem-by').checked = false;
      switchSystem(platform);
      search.focus();
      return;
    }
    if (b.hasAttribute('data-more')) {
      if (!touring) return load(true);
      const before = route.positions[platform], id = platform;
      const task = load(true), mine = token;
      return task.then(()=>{
        if (stale() || mine!==token || !touring || route.active!==id || route.positions[id]!==before ||
            deciding || onlyPicked || busy || choosing || reviewing || failed) return;
        if (pageOfGames[before+1]) visit(id,before+1);
        else draw();
        trackVisit();
      });
    }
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
      updateTime(row,previous);
      return;
    }
    if (b.dataset.past && previous) {
      previous.part='';
      previous.year=b.dataset.past;
      previous.until='';
      delete previous.finish;
      return replaceEditor(row,previous,'[data-when]');
    }
    if (previous && b.dataset.period) {
      const part=row.querySelector('[data-part]');
      part.value=previous.part===b.dataset.period ? (isGift(previous.part)?'gift':'') : b.dataset.period;
      part.dispatchEvent(new Event('input',{bubbles:true}));
      return;
    }
    if (previous && b.dataset.quickTime) {
      changeHours(row,previous,Number(b.dataset.quickTime));
      row.querySelector('summary').focus({preventScroll:true});
      return;
    }
    if (previous && b.matches('[data-gift],[data-not-gift]')) {
      const gift=b.hasAttribute('data-gift');
      previous.part=gift ? 'gift' : '';
      previous.playYear='';
      if (!gift) previous.year='';
      previous.until='';
      delete previous.finish;
      return replaceEditor(row,previous,'[data-when]');
    }
    if (previous && b.hasAttribute('data-done')) {
      const details=row.querySelector('.mem-details');
      details.open=false;
      previous.open=false;
      details.querySelector('summary').focus({preventScroll:true});
      row.scrollIntoView({block:'nearest'});
      return;
    }
    if (previous && b.hasAttribute('data-calc')) {
      const r=previous.routine ??= {unit:'weeks'};
      r.open=!r.open;
      row.querySelector('.mem-calculator').hidden=!r.open;
      b.setAttribute('aria-expanded',String(r.open));
      updateRoutine(row,previous);
      return;
    }
    if (previous && b.matches('[data-apply],[data-typical],[data-clear-time],[data-adjust]')) {
      const apply=b.hasAttribute('data-apply');
      const total=apply ? routineMinutes(previous.routine) : b.dataset.typical ? Number(b.dataset.typical)
        : b.dataset.adjust ? minutesOf(previous.hours)+Number(b.dataset.adjust) : 0;
      if (total===null || total<0 || total>10000000) return;
      if (apply) row.querySelector('[data-calc]').click();
      changeHours(row,previous,total);
      if (apply || b.disabled) row.querySelector('[data-calc]').focus({preventScroll:true});
      return;
    }
    // Only Remove or Skip can discard a pick. Other controls must never fall through.
    if (!b.matches('[data-maybe],[data-pick],[data-skip]')) return;
    if (b.hasAttribute('data-maybe')) {
      const slot = memorySlot(game);
      if (removed && memorySlot(removed.game)===slot) removed=null;
      if (later.has(slot)) later.delete(slot); else later.set(slot,game);
      if (deciding) {
        draw();
        (list.querySelector('button') || q('[data-return-games]')).focus();
      } else {
        row.outerHTML = card(game,i);
        actions();
        q('[data-i="'+i+'"] [data-maybe]').focus({preventScroll:true});
        showLater();
        suggestions();
      }
      return;
    }
    if (b.dataset.pick) {
      const check=row.querySelector('[data-separate]');
      if (check && !check.checked && game.possible?.length) {
        error.textContent='Check your saved game or confirm this is a different copy first.';
        actions();
        check.focus();
        check.scrollIntoView({block:'center'});
        return;
      }
      later.delete(memorySlot(game));
      showLater();
      if (removed && memorySlot(removed.game)===memorySlot(game)) removed=null;
      const win = b.dataset.pick === 'beaten';
      const same = win === finished(previous?.status);
      picks.set(id, {game,separate:!!check?.checked,status:same ? previous?.status || null : win ? 'beaten' : null,kept:win && !!previous?.kept,open:previous?.open,finish:same ? previous?.finish : undefined,rating:previous?.rating || '',
        routine:previous?.routine,playYear:previous?.playYear,year:previous?.year || '',until:previous?.until || '',part:previous?.part || '',hours:previous?.hours || '',invalid:previous?.invalid || false});
    } else if (previous) {
      const index=Array.from(picks.keys()).indexOf(id);
      picks.delete(id);
      if (stalePick===id) {
        // The next view reads the library draft. Start this write before
        // rerender detaches the row and its deferred event handler.
        trackVisit();
        return rerender();
      }
      removed={id,index,game,pick:previous};
    }
    else {
      skipped.add(game.platform + ':' + id);
      if (browse.classList.contains('mem-target')) { expand.click(); return; }
    }
    error.textContent = '';
    if (touring && deciding && !onlyPicked && previous && !picks.has(id)) {
      draw();
      (list.querySelector('button') || q('[data-return-games]')).focus();
      return;
    }
    if ((!previous && !b.dataset.pick) || (onlyPicked && !picks.has(id))) {
      draw();
      (q(`[data-i="${Math.min(i,visible.length-1)}"] button`) || (onlyPicked ? (list.querySelector('button') || back) : q('[data-restore]'))).focus();
      return;
    }
    row.outerHTML = card(game,i);
    if (picks.get(id)?.open) updateTime(q('[data-i="'+i+'"]'),picks.get(id));
    if (touring) suggestions();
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
  q('[data-undo-remove]').onclick = () => {
    if (!removed || busy || reviewing || choosing) return;
    const {id,index,game,pick}=removed;
    removed=null;
    const entries=Array.from(picks);
    entries.splice(index,0,[id,pick]);
    picks.clear();
    for (const [k,v] of entries) picks.set(k,v);
    if (onlyPicked) {
      pickSearch.value='';
      pickOffset=Math.floor(index/perPage)*perPage;
    }
    skipped.delete(game.platform+':'+id);
    later.delete(memorySlot(game));
    error.textContent='';
    draw();
    const i=visible.findIndex(g=>key(g)===id);
    const target=i<0 ? go : q('[data-i="'+i+'"] [data-pick][aria-pressed=true]');
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'nearest'});
  };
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
      pickSearch.value='';
      pickOffset=0;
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
    pickSearch.value='';
    pickOffset=Math.floor(index/perPage)*perPage;
    q('.mem-controls').hidden = q('.mem-sources').hidden = true;
    draw();
    const card = q(`[data-i="${index}"]`);
    const details = card?.querySelector('.mem-details');
    if (details && !field) details.open=true;
    const target = (field && card?.querySelector(field)) || card?.querySelector('[aria-pressed="true"]');
    if (target?.closest('details')) target.closest('details').open=true;
    if (field && target && !target.matches('button')) {
      target.setAttribute('aria-invalid','true');
      target.setAttribute('aria-describedby',error.id);
    }
    target?.scrollIntoView({block:'center'});
    target?.focus({preventScroll:true});
  }
  review.onchange = e => {
    if (!e.target.matches('[data-review-jump]') || !reviewing || busy || e.target.value==='') return;
    const dest=review.querySelector('[data-edit="'+Number(e.target.value)+'"]');
    e.target.value='';
    dest?.focus({preventScroll:true});
    dest?.closest('.mem-line')?.scrollIntoView({block:'center'});
  };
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
        const duplicate=[...picks.values()].findIndex(p=>p.game.unavailable);
        if (duplicate>=0) {
          const game=[...picks.values()][duplicate].game;
          throw Object.assign(new Error(game.title+' is already in your library. Remove this pick to continue.'),{pickIndex:duplicate,field:'[data-skip]'});
        }
        const rows = memoryRows(picks);
        const body = { remember:true, rows };
        if (writer) body.draft_revision=restoring ? writer.revision : await checkpointNow();
        if (stale()) return;
        const p = await api('/playthroughs/bulk?dry_run=true',{method:'POST',body});
        if (stale()) return;
        const delta = p.effect.total.after - p.effect.total.before;
        const chosen = Array.from(picks.values(), p => p.game);
        const distinct=new Set(), repeated=new Set();
        for (const {title} of rows) {
          if (distinct.has(title)) repeated.add(title);
          distinct.add(title);
        }
        const edition=(r,i)=>r.title+' · '+labels[r.platform]+' · '+chosen[i].year;
        const jump=rows.length>6 ? `<div class="mem-review-tools">
          <p>${plural(rows.length,'game')} · ${plural(new Set(rows.map(r=>r.platform)).size,'system')} · ${delta ? exactPlaytime(delta)+' added' : 'No hours added'}</p>
          <select class="input" data-review-jump aria-label="Jump to a game">
            <option value="">Jump to a game</option>
            ${rows.map((r,i)=>({i,name:edition(r,i)})).sort((a,b)=>a.name.localeCompare(b.name)).map(x=>option(x.i,x.name)).join('')}
          </select></div>` : '';
        review.innerHTML = '<h2 tabindex="-1">Check your memories</h2>' + jump + rows.map((r,i) =>
          `<div class="mem-line mem-card"><div aria-hidden="true">${cover(chosen[i],sleeve(r.platform))}</div>
            <div><b>${esc(r.title)}</b><p><span>${esc(labels[r.platform])}</span> · Released ${chosen[i].year}</p>${r.confirm_separate ? '<p>New copy. Your saved game stays as it is.</p>' : ''}</div>
            <button type="button" data-edit="${i}" class="btn sm ghost" aria-label="Edit ${esc(repeated.has(r.title) ? edition(r,i) : r.title)}">Edit</button>
            <div class="mem-sentence"><strong>${outcome(r)}</strong>${totals(r) ? `<span>${esc(totals(r))}</span>` : ''}${r.rating ? `<span>You rated it ${r.rating/2} of 5.</span>` : ''}</div>
            ${otherCopy(chosen[i],labels,r.same_game===false)}${r.minutes && r.year && r.part!=='gift' ? '<p class="mem-window">'+timing(chosen[i],r.year,r.minutes,r.until,r.part,r.kept_playing ? null : r.status_year)+'</p>':''}</div>`
        ).join('') + `<div class="mem-impact"><b>${delta ? exactPlaytime(delta) + ' added to your lifetime total' : 'Your total playtime won’t change'}</b>
          <p>You can undo this in Recent fixes.</p>
          <details><summary class="link">Before and after</summary>${effectHtml(p.effect,p.kind)}</details></div>`;
        approved = body;
        reviewing = true;
        browseY = restoring ? place.browseY || 0 : window.scrollY;
        browse.hidden = true;
        review.hidden = false;
        review.querySelector('h2').focus({preventScroll:true});
        window.scrollTo(0,0);
      } else if (approved) {
        if (writer) approved.draft_revision=await checkpointNow();
        if (stale()) return;
        draft.saving = api('/playthroughs/bulk',{method:'POST',body:approved});
        const result = await draft.saving;
        if (!Array.isArray(result?.game_ids) || !result.game_ids.length || result.items?.length !== approved.rows.length) {
          throw new Error('Missing memory receipt');
        }
        if (state.memoryDraft === draft) delete state.memoryDraft;
        const rows=approved.rows;
        approved = null;
        if (stale()) return;
        const chosen = [...picks.values()];
        const receipts = rows.map((r,i)=>({
          id:result.items[i].game_id,title:r.title,system:r.platform,platform:labels[r.platform],story:outcome(r),
          time:[totals(r),r.year && r.minutes && r.part!=='gift' ? timing(chosen[i].game,r.year,r.minutes,r.until,r.part,r.kept_playing ? null : r.status_year) : ''].filter(Boolean).join(' '),
        }));
        state.savedMemory=receipts.length===1 ? receipts[0] : {count:receipts.length,receipts};
        if (receipts.every(x=>x.system===receipts[0].system)) state.savedMemory.again=receipts[0].system;
        if (touring) state.savedMemory.systems = labels[route.active];
        if (history.state?.lrHome) history.back();
        else navigate('/librarian', { replace:true });
        changeToast(result.change, rerender);
      }
    } catch (err) {
      if (stale()) return;
      if (reviewing && approved && draft.saving && uncertainSave(err)) {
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
        const fields = new Map([['hours','[data-hours]'],['year','[data-when]'],['part','[data-part]'],
          ['finish','[data-finish-year], [data-confirm-year]'],['until','[data-until]'],['rating','[data-rate]']]);
        editPick(index,err.field || fields.get(err.data?.details?.field) || (err.status === 409 ? '[data-skip]' : '[data-hours]'));
      }
      error.textContent = err.message;
    }
    finally {
      delete draft.saving;
      busy = false;
      browse.inert = false;
      actions();
      if (!stale() && !inspectSave && !writer?.error && state.memoryDraft===draft) trackVisit();
    }
  };
  // Keep only answers and a position, never the preview response or a
  // pending Save action. Reopening review always runs a fresh dry run.
  const panel=q('.mem-draft');
  let restoring=true, leaving=false, scrollTimer, started=!!place, savedScroll=0;
  const activeDraft=()=>!stale() && view.contains(browse) && !leaving && state.memoryDraft===draft;
  function position() {
    const scroll=Math.max(0,Math.round(window.scrollY || 0));
    if (!scroll || choosing) return {scroll};
    const cards=reviewing ? review.querySelectorAll('.mem-line') : list.querySelectorAll('[data-i]');
    for (const card of cards) {
      const rect=card.getBoundingClientRect();
      if (rect.bottom<=0) continue;
      if (rect.top>0) break;
      const game=reviewing ? [...picks.values()][Number(card.querySelector('[data-edit]').dataset.edit)]?.game : visible[card.dataset.i];
      if (game) return {scroll,anchor:draftRef(game),inset:Math.round(-rect.top)};
    }
    return {scroll};
  }
  function snapshot() {
    const stage=choosing ? 'systems' : reviewing ? 'review' : onlyPicked ? 'picks' : 'browse';
    // A paste or a background event can precede the delayed search. Do
    // not bind the new title to the old console, year or result pages.
    const focused=browse.classList.contains('mem-target');
    const typing=!touring && !focused && search.value.trim()!==query;
    const named=typing && findTitle(search.value).platform;
    const keepPages=!typing && (touring ? pageOfGames?.[route.positions[platform]]?.extra : page>0);
    const pages=keepPages ? batches.map(batch=>batch.map(draftRef)) : [];
    return {v:1,picks:[...picks.values()].map(draftPick),maybes:[...later.values()].map(draftRef),skipped:[...skipped],
      stage,platform:named || platform,query:search.value,year:named && named!==platform ? '' : filter.value,
      by,touring,deciding,expanded:expandedSystems,decisionOrder:deciding ? decisionOrder : [],
      ...(removed ? {removed:{index:removed.index,pick:draftPick(removed.pick)}} : {}),
      fromPicks:onlyPicked,browseY:reviewing ? Math.max(0,Math.round(browseY || 0)) : 0,
      focused,
      route:{ids:[...route.ids],active:route.active,positions:{...route.positions}},
      filter:pickSearch.value,offset:pickOffset,limit:typing ? 24 : limit,pages,more,source:returnTo,
      ...(choosing ? {choosing:[...chosen],selector:selector.value} : {}),
      ...(typing && stage==='browse' ? {scroll:0} : position())};
  }
  function draftStatus() {
    if (!activeDraft()) return;
    panel.hidden=!writer && !started;
    q('[data-open-maybes]').hidden=!later.size || reviewing || choosing || (touring && !onlyPicked) || busy;
    const issue=writer?.error,conflict=issue?.status===409;
    const total=[picks.size && plural(picks.size,'pick'),later.size && plural(later.size,'Maybe')].filter(Boolean).join(' · ');
    const status=panel.querySelector('strong');
    const label=!writer ? 'Only here for this visit' :
      !started ? 'Saves automatically' : issue ? (conflict?'Draft changed elsewhere':'Draft not saved') : writer.pending ? 'Saving draft…' : 'Draft saved';
    if (status.textContent!==label) status.textContent=label;
    panel.querySelector('small').textContent=issue ? (conflict ? 'Your edits here are still on this screen. Reload to use the newer draft.' :
      'Keep this page open. '+issue.message) : changed ? 'Your library changed. Please check your picks.' :
      total || (started ? 'Your place is saved. Games are added only after review.' : 'Come back anytime. Picks and Maybes stay in this library.');
    const retryButton=q('[data-retry-draft]');
    const retryLabel=conflict ? 'Reload newer draft' : 'Retry';
    retryButton.hidden=!issue;
    // Blurring an edited search fires change between pointerdown and
    // pointerup. Replacing the text under the pointer loses the click.
    if (retryButton.textContent!==retryLabel) retryButton.textContent=retryLabel;
    q('[data-pause]').hidden=!writer || !started;
    q('[data-pause]').disabled=!started || !!issue || busy;
    panel.querySelector('details').hidden=!writer || !started || !!issue || busy;
  }
  async function checkpointNow() {
    clearTimeout(scrollTimer);
    started=true;
    if (!writer) { draftStatus(); return; }
    const data=snapshot();
    draft.place=data;
    savedScroll=data.scroll;
    const result=writer.flush(data);
    draftStatus();
    return result;
  }
  function trackVisit() {
    if (!activeDraft() || restoring || busy || inspectSave) return;
    if (!started && !choosing && !touring && !picks.size && !later.size && !skipped.size && !search.value && !filter.value && platform==='all') return;
    checkpointNow().catch(draftStatus);
  }
  function moved() {
    if (!started || !activeDraft() || restoring || busy) return;
    clearTimeout(scrollTimer);
    if (Math.abs(window.scrollY-savedScroll)>8) scrollTimer=setTimeout(trackVisit,350);
  }
  const hide=()=>{ if (document.visibilityState==='hidden' && started) trackVisit(); };
  const leave=()=>{ if (started) trackVisit(); };
  const retry=()=>{ if (writer?.error && writer.error.status!==409) trackVisit(); };
  if (writer) {
    writer.notify=draftStatus;
    const root=q('.memories');
    const record=e=>{
      if (restoring || busy || panel.contains(e.target) || e.target.matches('input[type=file]')) return;
      trackVisit();
    };
    // A trusted browser event can run microtasks between listeners. Capture
    // would save the previous answer. Bubble after the field, card or tray
    // has finished, even if the handler replaced the original element.
    for (const name of ['input','change','click']) root.addEventListener(name,record);
    window.addEventListener('scroll',moved,{passive:true});
    window.addEventListener('pagehide',leave);
    document.addEventListener('visibilitychange',hide);
    window.addEventListener('online',retry);
    state.onLeave=()=>{
      draft.reopenPicks=busy && !reviewing;
      leave();
      leaving=true;
      clearTimeout(scrollTimer);
      writer.notify=null;
      window.removeEventListener('scroll',moved);
      window.removeEventListener('pagehide',leave);
      document.removeEventListener('visibilitychange',hide);
      window.removeEventListener('online',retry);
    };
  }
  q('[data-open-maybes]').onclick=()=>{
    const id=route.active || later.values().next().value?.platform;
    if (!id || busy) return;
    if (!route.active) route=memorySystems(systems,{ids:[id]});
    if (onlyPicked) back.click();
    visit(id,undefined,true);
    trackVisit();
  };
  q('[data-keep]').onclick=()=>{ panel.querySelector('details').open=false; };
  q('[data-retry-draft]').onclick=()=>{
    if (writer.error?.status===409) {
      delete state.memoryDraft;
      delete state.memoryLater;
      delete state.memorySystems;
      // A normal refresh restores typed searches and scroll. Here they
      // belong to the stale tab and could overwrite a newer or empty draft.
      navigate('/librarian/remember',{replace:true});
    } else trackVisit();
  };
  async function finishVisit(clear) {
    if (!writer || busy || !activeDraft()) return;
    busy=true;
    browse.inert=chooser.inert=review.inert=true;
    actions();
    draftStatus();
    try {
      if (clear) await writer.flush(null);
      else await checkpointNow();
      if (!activeDraft()) return;
      if (clear) {
        delete state.memorySystems;
        delete state.memoryLater;
        try { storage?.removeItem(bookmark); } catch { /* unavailable */ }
      }
      delete state.memoryDraft;
      if (clear) navigate('/librarian/remember',{replace:true});
      else navigate('/librarian',{replace:true});
    } catch { /* Keep the editable draft visible with the retry action. */ }
    finally {
      busy=false;
      if (activeDraft()) {
        browse.inert=chooser.inert=review.inert=false;
        actions();
        draftStatus();
      }
    }
  }
  q('[data-pause]').onclick=()=>finishVisit(false);
  q('[data-discard]').onclick=()=>finishVisit(true);
  // A link to a particular game or console is a one-time starting point.
  // Reloading after moving on should open the current draft instead.
  const params = new URLSearchParams(place && history.state?.rememberStarted ? '' : location.search);
  if (location.search && !history.state?.rememberStarted)
    history.replaceState({...history.state,rememberStarted:true},'');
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
  const resume=place && !requested && !target && (!params.has('systems') || place.touring);
  if (resume && place.focused && items.some(g=>g.platform===platform && g.title===place.query))
    browse.classList.add('mem-target');
  let searchPages=null;
  if (resume && place.pages?.length && platform===place.platform) {
    const savedPages=place.pages.map(batch=>batch.map(ref=>refs.get(ref)).filter(Boolean));
    const prior={batches:savedPages,records:savedPages.flat().filter(g=>!g.unavailable),
      page:savedPages.length-1,more:igdb && place.more};
    if (draft.touring && route.active===platform) {
      visits.set(platform,{...prior,pages:sets(platform).concat(memoryExtras(platform,[...items,...owned],savedPages))});
    } else if (!draft.touring && prior.records.length) searchPages=prior;
  }
  if (!requested && !target && route.active && (draft.touring || params.has('systems'))) {
    visit(route.active,undefined,!!draft.deciding);
  } else {
    draft.touring = draft.deciding = false;
    switchSystem(initial, !!match || initial === platform, searchPages);
  }
  if (resume) {
    if (place.source && route.ids.includes(place.source.id)) { returnTo=place.source; drawTrail(); }
    if (place.limit>limit) { limit=place.limit; draw(); }
    if (place.stage==='systems') {
      chooseSystems();
      chosen=new Set(place.choosing);
      selector.value=place.selector;
      drawGrid();
      selectionStatus();
    } else if ((place.stage==='picks' || place.fromPicks) && (picks.size || removed)) {
      onlyPicked=true;
      q('.mem-controls').hidden=q('.mem-sources').hidden=true;
      pickSearch.value=place.filter;
      pickOffset=place.offset;
      draw();
    }
    if (place.stage==='review' && picks.size && !changed) {
      await go.onclick();
      if (stale()) return;
    }
  }
  if (params.has('maybes') && later.size && !deciding && !reviewing && !choosing) {
    const id=route.active || later.values().next().value.platform;
    if (!route.active) route=memorySystems(systems,{ids:[id]});
    visit(id,undefined,true);
  }
  if (picks.size && params.has('draft') && !onlyPicked && !reviewing && !choosing) back.click();
  draftStatus();
  // The router builds #view hidden. Measuring a card before it is shown
  // yields zero, and an iPhone page transition would reset the position.
  const restorePosition=()=>{
    if (!activeDraft()) return;
    restoring=false;
    if (params.has('maybes') || params.has('draft')) { trackVisit(); return; }
    if (!resume) return;
    const lines=reviewing ? Array.from(review.querySelectorAll('.mem-line')) : [];
    const cards=reviewing ? Array.from(picks.values(),p=>p.game) : visible;
    const index=cards.findIndex(g=>draftRef(g)===place.anchor);
    const node=reviewing ? lines[index] : list.querySelector('[data-i="'+index+'"]');
    const y=node ? window.scrollY+node.getBoundingClientRect().top+place.inset : place.scroll;
    savedScroll=y;
    window.scrollTo(0,y);
  };
  if (view.hidden || view.hasAttribute('aria-busy')) view.restoreRemember=restorePosition;
  else restorePosition();
}
