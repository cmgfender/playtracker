import { exactPlaytime } from '../playtext.js';
import { api, cover, esc, gameIdentity, icon, navigate, plural, rerender, state } from '../app.js';
import { changeToast, effectHtml, uncertainSave } from './fix.js';
import { consoleMatches, memoryConnections, memoryExtras, memoryArtwork, memoryGroups, memorySlot, memorySystems, finishQuestion, lastYear, MEMORY_PARTS, memoryFinish, memoryKey as fold, memoryMonth, memorySearch, memoryShelf, memoryYearHints, memoryRows, memorySpan, memoryWindow, retroClues, yearQuestion, yearSummary } from '../memories.js';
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
function timing(g,year,minutes,until,part,finishBy) {
  const last = lastYear(year,until);
  if (!minutes) return year ? 'Saved under '+esc(year)+(last===year ? '' : ' to '+esc(last))+'. No hours added.' : 'Leave either blank if you’re not sure.';
  const time = exactPlaytime(minutes);
  if (!year) return time+' goes in your total, with no dates.';
  const w = memoryWindow(g,year,minutes,new Date(),until,part,finishBy);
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

// Small silhouettes are drawn entirely from local paths. No downloads or
// provider account are required to recognize a handheld or controller.
const pad = '<path d="M19 26h10m-5-5v10"/><circle cx="56" cy="23" r="2"/><circle cx="48" cy="29" r="2"/>';
const shell = '<path d="M18 15Q8 15 6 35q-2 17 9 8l9-8h32l9 8q11 9 9-8Q72 15 62 15Z"/>';
const screen = '<rect x="25" y="14" width="30" height="23" rx="2"/>';
function otherSystemArt(id) {
  // Distinguish a clamshell, tablet, keyboard, joystick or phone even
  // when the system is one of the less familiar options in the picker.
  const controls='<circle cx="15" cy="22" r="3"/><path d="M12 32h6m-3-3v6m46-15h6m-3-3v6"/><circle cx="64" cy="32" r="3"/>';
  const wide='<rect x="23" y="12" width="34" height="28" rx="2"/>';
  const portable='<rect x="7" y="9" width="66" height="34" rx="12"/>'+wide+'<path d="M10 26h10m-5-5v10"/><circle cx="68" cy="23" r="2"/><circle cx="61" cy="29" r="2"/>';
  const pocket='<path d="M25 4h30v39q-15 9-30 0Z"/><rect x="29" y="8" width="22" height="16" rx="2"/><path d="M29 33h8m-4-4v8m4 4h2m3 0h2"/><circle cx="50" cy="31" r="2"/><circle cx="44" cy="34" r="2"/>';
  const laptop='<rect x="18" y="4" width="44" height="30" rx="2"/><path d="M20 34 9 45q-1 3 4 3h54q5 0 4-3L60 34M30 42h20"/><rect x="23" y="8" width="34" height="21" rx="1"/>';
  const keyboard='<path d="M14 10h52l10 28v5H4v-5Zm-9 28h70M16 20h48M14 26h52m-39 6h26M56 15h4"/>';
  const stick='<path d="m7 37 8-14h50l8 14v6H7zm0 0h66M24 29V15"/><circle cx="24" cy="10" r="6"/><path d="M42 29h4m6 0h4m6 0h4"/>';
  const dual='<rect x="9" y="6" width="62" height="40" rx="7"/><rect x="22" y="11" width="36" height="30" rx="2"/>'+controls;
  const variations = {
    gbc:pocket, gamewatch:'<rect x="6" y="8" width="68" height="36" rx="3"/>'+screen+'<circle cx="15" cy="29" r="4"/><circle cx="65" cy="29" r="4"/>',
    '3ds':'<rect x="13" y="3" width="54" height="22" rx="4"/><rect x="11" y="26" width="58" height="23" rx="5"/><path d="M21 7h38v14H21zm8 23h22v15H29zm-12 11h6m-3-3v6m36-5 5-4 3 4-4 4Z"/><circle cx="20" cy="32" r="2"/>',
    pokemonmini:pocket, playdate:pocket+'<path d="M55 19h8v11h7"/>',
    switch:dual+'<path d="M21 8v36m38 0V8"/>',switch2:dual+'<path d="M21 8v36m38 0V8m5 31h2"/>',
    wii:'<g transform="rotate(14 40 26)"><rect x="30" y="3" width="19" height="46" rx="4"/><path d="M35 14h9m-4-5v10m-5 9h2m6 0h2m-10 6h9"/><circle cx="40" cy="23" r="2"/><circle cx="40" cy="41" r="2"/></g>',
    wiiu:dual,psp:portable,vita:portable+'<circle cx="15" cy="36" r="3"/><circle cx="65" cy="36" r="3"/>',
    ps4:shell+'<path d="M30 15h20v12H30zm-15 8h9m-4-4v8m38-5h6m-3-3v6"/><circle cx="31" cy="34" r="4"/><circle cx="49" cy="34" r="4"/>',
    ps5:'<path d="M26 2Q32 24 24 47h32Q48 24 54 2l-10 6h-8Zm10 6-2 38m10-38 2 38m4-21v12M20 48h40"/>',
    xone:'<path d="m7 24 16-11h50v20L57 43H7Zm0 0h50l16-11M57 24v19M12 30h21"/><circle cx="50" cy="33" r="3"/>',
    xsx:'<path d="M22 10 42 3l16 7v33l-19 6-17-6zm0 0 17 6 19-6M39 16v33M26 27v10"/><circle cx="34" cy="19" r="2"/>',
    dreamcast:'<path d="M13 15 47 5l20 11v24L33 49 13 38Zm0 0 20 12 34-11M33 27v22m5-17 23-7M38 40l23-7"/><ellipse cx="40" cy="16" rx="12" ry="5"/>',
    mobile:'<rect x="27" y="3" width="26" height="46" rx="6"/><path d="M37 8h6m-8 36h10"/>',
    arcade:'<path d="M20 3h40v7l-4 2v18l5 5v14H19V35l5-5V12l-4-2Zm4 9h32M24 30h32M19 36h42M32 20h16m-6 12h2m4 0h2"/>',
    quest:'<rect x="10" y="16" width="60" height="26" rx="12"/><path d="M18 17q0-11 22-11t22 11M31 24v10m9-10v10m9-10v10"/>',
    pc:laptop,virtualboy:'<rect x="12" y="5" width="56" height="26" rx="8"/><path d="M28 31 18 48m31-17 10 17M18 13h44"/>',
  };
  if (['ngp','lynx','gamegear','ngage','gizmondo','wonderswan','gamecom','supervision','evercade'].includes(id)) return portable;
  if (['amiga','atari8bit','c64','zxspectrum','atarist','x68000','msx','pc88','pc98','appleii','trs80','vic20','ti99','bbcmicro','amstradcpc','fmtowns'].includes(id)) return keyboard;
  if (['neogeo','colecovision','odyssey','astrocade','atari5200','atari7800','channelf','sg1000'].includes(id)) return stick;
  return variations[id];
}
function systemArt(id) {
  const designs = {
    gba:'<path d="M17 10Q40 6 63 10Q80 15 74 33Q70 44 57 42H23Q10 44 6 33Q0 15 17 10Z"/>'+screen+
      '<path d="M9 25h11m-5.5-5.5v11"/><circle cx="65" cy="22" r="2"/><circle cx="60" cy="28" r="2"/>',
    gb:'<path d="M24 3h32v35q0 10-10 10H24Z"/><rect x="29" y="8" width="22" height="17" rx="2"/><path d="M28 34h9m-4.5-4.5v9m8 4 4-2"/><circle cx="50" cy="31" r="2"/><circle cx="44" cy="35" r="2"/>',
    nds:'<rect x="15" y="3" width="50" height="22" rx="4"/><rect x="12" y="26" width="56" height="22" rx="4"/><path d="M28 7h24v14H28zm1 23h22v14H29zm-12 7h8m-4-4v8m37-1 4-5"/>',
    n64:'<path d="M25 14C9-4 4 23 10 41Q14 52 20 31H31L36 45Q40 51 44 45L49 31H60Q66 52 70 41C76 23 71-4 55 14Z"/><path d="M12 20h10m-5-5v10m41-5 4 4 4-4-4-4Z"/><circle cx="40" cy="31" r="4"/><circle cx="40" cy="21" r="1"/><circle cx="53" cy="24" r="2"/>',
    ps1:shell+pad+'<path d="m36 26 3-2v4zm7-2h3m10 5v2"/>',
    ps2:shell+pad+'<circle cx="32" cy="35" r="6"/><circle cx="48" cy="35" r="6"/>',
    ps3:'<path d="M13 32q-4-18 8-19l38-6q12-2 11 19l-2 9-44 9-11-6Z"/><path d="m13 32 12 6 45-10M26 39v4m8-14 28-5"/>',
    gamecube:'<path d="M18 14 41 4l22 10v25L40 49 18 39Zm0 0 22 10 23-10M40 24v25m5-18 13-6m-13 13 13-6"/><ellipse cx="40" cy="14" rx="10" ry="4"/><circle cx="25" cy="28" r="2"/><circle cx="33" cy="32" r="2"/>',
    nes:'<rect x="7" y="12" width="66" height="29" rx="2"/>'+pad+'<path d="M33 32h9m-9-14h9m-9 5h9"/>',
    snes:'<path d="M20 11a15 15 0 1 0 11 25h18a15 15 0 1 0 11-25Z"/>'+pad+'<path d="m34 29 3-4m3 4 3-4"/><circle cx="63" cy="29" r="2"/><circle cx="56" cy="34" r="2"/>',
    genesis:'<path d="M21 13q17 3 38 0 14-4 16 21 0 14-15 6-20-10-40 0Q5 48 5 34q2-25 16-21Z"/>'+pad+'<circle cx="65" cy="21" r="2"/>',
    xbox_og:shell+'<circle cx="40" cy="25" r="7"/><path d="m36 21 8 8m0-8-8 8m-16 4h8m-4-4v8"/><circle cx="17" cy="22" r="4"/><circle cx="59" cy="24" r="3"/>',
    x360:shell+'<circle cx="40" cy="20" r="3"/><circle cx="18" cy="22" r="4"/><circle cx="50" cy="33" r="5"/><path d="M23 33h10m-5-5v10m28-16h9m-4-4v9"/>',
    atari2600:'<path d="m12 34 18-8h20l18 8v7l-28 7-28-7zm0 0 28 7 28-7M36 31V16h8v15Z"/><circle cx="40" cy="10" r="7"/><ellipse cx="24" cy="33" rx="3" ry="2"/>',
    all:'<rect x="9" y="9" width="26" height="14" rx="3"/><rect x="42" y="9" width="26" height="14" rx="3"/><rect x="9" y="30" width="26" height="14" rx="3"/><rect x="42" y="30" width="26" height="14" rx="3"/>'
  };
  return `<svg aria-hidden="true" viewBox="0 0 80 52" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${designs[id] || otherSystemArt(id) || shell+pad}</svg>`;
}

export async function rememberGames(view, stale) {
  // A return during Save must see the result before fetching missing games.
  if (state.memoryDraft?.saving) {
    await state.memoryDraft.saving.catch(() => {});
    if (stale()) return;
  }
  const {items,systems:all,igdb,owned=[],across_systems:across} = await api('/librarian/classics');
  // (without IGDB, a system with no built-in games would only show an empty list)
  const systems = all.filter(s => igdb || [...items,...owned].some(g => g.platform === s.key));
  if (stale()) return;
  const labels = {all:'All systems',...Object.fromEntries(systems.map(s => [s.key, s.label]))};
  // Retain unfinished choices in memory during navigation. Neither imported
  // RetroAchievements files nor permission to save survive a page change.
  const draft = state.memoryDraft ??= { picks: new Map(), skipped: new Set() };
  const { picks, skipped } = draft;
  let platform = draft.platform==='all' || systems.some(s => s.key === draft.platform) ? draft.platform : 'all', query = '', year = '', reviewing = false, busy = false, approved = null;
  let records = [], batches = [], page = 0, more = false, token = 0, loading = false, failed = false, timer, browseY = 0;
  let saved = [], lookupFailed = false, limit = 24, by = !!draft.by;
  let retro = null, clues = new Map(), visible = [];
  const current = new Date().getFullYear();
  const q = s => view.querySelector(s);
  // The list is a browsing preference. Unsaved plays, maybes and filters
  // stay in this document and cannot be replayed from the bookmark.
  const bookmark = 'vestigo.remember.systems';
  let storage;
  if (!state.household) {
    try { storage = window.localStorage; } catch { /* private browsing */ }
  }
  let previousList = state.memorySystems;
  if (!previousList && storage) {
    try { previousList = JSON.parse(storage.getItem(bookmark)); } catch { /* missing or corrupt bookmark */ }
  }
  let route = memorySystems(systems,previousList);
  const later = state.memoryLater ??= new Map();
  const candidates = new Map(items.filter(g=>!g.possible?.length && !g.hidden).map(g=>[memorySlot(g),g]));
  const already = new Set(owned.map(memorySlot));
  for (const [id,g] of later) {
    if (already.has(id) || (!candidates.has(id) && !g.igdb_id)) later.delete(id);
  }
  const groups = new Map();
  function sets(id) {
    if (!groups.has(id)) groups.set(id,memoryGroups(id,items,owned));
    return groups.get(id);
  }
  let touring = false, deciding = false, choosing = false, chosen = new Set();
  let pageOfGames, activeGroup;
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
      <button type="button" class="btn sm mem-more-systems" hidden>Browse other games</button>
      <section class="mem-select" hidden aria-labelledby="mem-which">
        <div class="mem-selector-top">
          <h2 id="mem-which" tabindex="-1">Which systems did you play on?</h2>
          <p>Pick as many as you like. <span class="mem-storage"></span></p>
          <input class="input" type="search" aria-label="Find a system" placeholder="Find a system" maxlength="80" data-filter-consoles>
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
  function selectionStatus() {
    const button = q('[data-start-systems]');
    button.disabled = !chosen.size && !route.ids.length;
    button.textContent = chosen.size ? 'Show games' : route.ids.length ? 'Clear my systems' : 'Show games';
    const first = labels[chosen.values().next().value];
    q('.mem-storage').textContent = storage && !state.household ? 'This device remembers your place in the built-in games. Save your picks before leaving.' : 'Save your picks before you close or reload.';
    q('.mem-selector-actions p').innerHTML = chosen.size
      ? esc(plural(chosen.size,'system')) + `<span> · ${esc(chosen.has(route.active) ? 'Continue with '+labels[route.active] : 'Start with '+first)}</span>`
      : route.ids.length ? 'Your games and picks will stay.' : 'Pick a system.';
  }
  function drawGrid() {
    const matches = systems.filter(s=>consoleMatches(s,selector.value));
    grid.innerHTML = families.map((family,i)=>{
      const consoles=matches.filter(s=>s.family===family);
      if (!consoles.length) return '';
      return `<section><h3 tabindex="-1" id="mem-family-${i}">${esc(family)}</h3><div>${consoles.map(s=>
        `<button type="button" class="mem-console" data-console="${esc(s.key)}" aria-pressed="${chosen.has(s.key)}">
          ${systemArt(s.key)}<span>${esc(s.label)}</span><b aria-hidden="true">✓</b></button>`).join('')}</div></section>`;
    }).join('') || '<p>No matching systems. Try a shorter name or <button class="link linkbtn" data-show-systems>show all systems</button>.</p>';
    q('.mem-families').hidden = !!selector.value;
  }
  function chooseSystems() {
    choosing = true;
    chosen = new Set(route.ids);
    selector.value = '';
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
  selector.oninput = drawGrid;
  selector.onkeydown = e => {
    if (e.key==='Enter' && grid.querySelectorAll('[data-console]').length===1) {
      e.preventDefault();
      grid.querySelector('[data-console]').click();
      selector.select();
    }
  };
  chooser.onclick = e => {
    const b = e.target.closest('button');
    if (!b || !choosing || busy) return;
    if (b.dataset.console) {
      const id = b.dataset.console;
      if (chosen.has(id)) chosen.delete(id); else chosen.add(id);
      b.setAttribute('aria-pressed',String(chosen.has(id)));
      selectionStatus();
    } else if (b.dataset.family) focusOn(q('#mem-family-'+b.dataset.family));
    else if (b.hasAttribute('data-show-systems')) {
      selector.value = '';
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
    const change = !touring || id!==platform;
    const pages = change ? sets(id) : pageOfGames;
    const index = Math.max(0,Math.min(number ?? route.positions[id],pages.length-1));
    route.active = id;
    route.positions[id] = index;
    draft.touring = touring = true;
    draft.deciding = deciding = maybe;
    pageOfGames = pages;
    activeGroup = pages[index];
    rememberPlace();
    if (change) {
      draft.by = by = q('#mem-by').checked = false;
      switchSystem(id);
    } else draw();
    focusOn(q('.mem-trail h2'));
    q('.mem-steps [aria-current]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function leaveTour(id) {
    draft.touring = touring = draft.deciding = deciding = false;
    switchSystem(id);
    focusOn(search);
  }
  function showLater() {
    const button = q('[data-see-later]');
    if (!button) return;
    button.hidden = !deciding && !later.size;
    button.textContent = deciding ? 'Back to games' : 'Maybes ('+later.size+')';
    if (!deciding) q('.mem-topline p').textContent = later.size ? 'Maybes last until you close or reload.' : 'Unsure? Mark it Maybe and decide later.';
    q('.mem-later-note').hidden = !deciding;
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
    const label = esc(labels[platform]), groupCount = sets(platform).length;
    const note = deciding ? 'Only Played and Beat it go into your review.' :
      activeGroup?.extra ? `More from IGDB · Set ${n+1-groupCount}` :
      activeGroup ? `Released ${activeGroup.years} · Set ${n+1} of ${groupCount}` : 'No suggestions on this system yet.';
    trail.innerHTML = `<div class="mem-topline"><button type="button" class="link linkbtn" data-edit-systems>Change systems</button>
        <button type="button" class="link linkbtn" data-browse-all>Search all games</button></div>
      <div class="mem-steps" role="group" aria-label="My systems" ${ids.length===1 ? 'hidden' : ''}>${ids.map(id=>
        `<button type="button" class="btn sm" data-visit="${esc(id)}"${id===platform && !deciding ? ' aria-current="step"' : ''}>${systemArt(id)}${esc(labels[id])}</button>`).join('')}</div>
      <header class="mem-feature">
        <div><small>${deciding ? 'All my systems' : ids.length===1 ? 'My system' : 'System '+(index+1)+' of '+ids.length}</small>
          <h2 tabindex="-1">${deciding ? 'Maybe I played these' : label}</h2><p>${note}</p></div>
        <div class="mem-console-art" aria-hidden="true">${systemArt(deciding ? 'all' : platform)}</div>
      </header>
      <div class="mem-topline">
        <p>${deciding ? 'Remove anything you don’t recognize.' : ''}</p>
        <button type="button" class="link linkbtn" data-see-later></button>
      </div>
      <p class="mem-later-note">Maybes stay here until you close or reload the app.</p>`;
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
    const forward = n+1 < pageOfGames.length;
    const extras = pageOfGames[n+1]?.extra;
    const showSystem = !forward || extras;
    const older = n>0 || i>0;
    return `<div class="mem-turn">
      ${older ? '<button class="btn" data-prev-set>Previous</button>' : ''}
      ${forward ? '<button class="btn primary" data-next-set>'+(extras && !activeGroup.extra ? 'More from IGDB' : 'Next games')+' '+icon('chevR','ic-inline')+'</button>' :
        more ? '<button class="btn primary" data-more '+(loading ? 'disabled' : '')+'>'+(loading ? 'Looking…' : 'Find more games')+'</button>' : ''}
      ${!showSystem ? '' : next ? '<button class="btn'+(forward || more ? '' : ' primary')+'" data-visit="'+esc(next)+'">Next · '+esc(labels[next])+icon('chevR','ic-inline')+'</button>' :
        '<button class="btn" data-edit-systems>Add another system</button>'}
      </div><button class="link linkbtn" data-browse-system>Browse all ${esc(labels[platform])} games</button>`;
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
    q('.mem-tray').hidden = choosing || (!picks.size && !onlyPicked && !error.textContent);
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
    return `<button type="button" class="link linkbtn mem-typical" data-typical="${h}" ${pick.hours ? 'hidden' : ''}>Use the story estimate · ${h} ${h===1?'hour':'hours'}</button>`;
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
    if (!year || year >= current) return {front:'',more:''};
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
    row.querySelector('[data-typical]')?.toggleAttribute('hidden',!!pick.hours);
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
    const extra = row.querySelector('.mem-extra');
    if (extra) extra.hidden = !pick.kept;
    row.querySelector('.mem-result-note').textContent=said(pick);
    row.querySelector('.mem-window').innerHTML=timing(pick.game,pick.year,minutesOf(pick.hours),pick.until,pick.part,finishBy(pick));
  }
  // A dated game on the same hardware can jog a memory. Never derive a
  // year from a release, an achievement, a sync or another person's play.
  const remembered = owned.filter(g=>Number.isInteger(g.played_year) && !g.hidden).sort((a,b)=>a.played_year-b.played_year);
  function datesInPicks(g) {
    return [...picks.values()].filter(p=>p.game.platform===g.platform && p.game.title!==g.title &&
      p.year && Number(p.year)>=p.game.year && Number(p.year)<=current)
      .map(p=>({title:p.game.title,platform:p.game.platform,year:p.game.year,played_year:Number(p.year),draft:true}));
  }
  function hints(g,pick) {
    if (pick.year) return '';
    const near=datesInPicks(g).find(x=>x.played_year>=g.year) ||
      remembered.find(x=>x.platform===g.platform && x.played_year>=g.year && x.id && x.title!==g.title);
    const earlier=remembered.filter(x=>x.platform===g.platform && x.played_year<g.year).at(-1);
    const memory=near || earlier;
    return `<div class="mem-tips">
      ${memory ? `<p>${memory.draft ? 'You picked '+memory.played_year+' for '+esc(memory.title) : 'You played '+esc(memory.library_title || memory.title)+' in '+memory.played_year}.</p>` : ''}
      <div><button type="button" class="btn sm" data-past="${g.year}">At launch · ${g.year}</button>
      ${near && near.played_year!==g.year ? `<button type="button" class="btn sm" data-past="${near.played_year}">Same year · ${near.played_year}</button>` : ''}</div></div>`;
  }
  function card(g, i) {
    const pick = picks.get(key(g));
    const years = pick ? Array.from({length:Math.max(0,current - g.year)},(_,n) => g.year + n + 1) : [];
    const landmarks = pick ? memoryYearHints(g,items,owned) : null;
    if (pick) for (const x of datesInPicks(g)) if (x.played_year>g.year) landmarks.set(x.played_year,'You picked this for '+x.title);
    const year = pick?.year;
    const until = pick ? untilField(g,pick) : {front:'',more:''};
    // (no launch day to start from: ask which part of the year, the whole year unless they say)
    const dayUnknown = !!year && Number(year)===g.year && !g.release_on;
    const clue = clues.get(g.platform + ':' + g.title);
    const uncertain = touring && !onlyPicked && !pick;
    const savedForLater = later.has(memorySlot(g));
    const meta = touring && !onlyPicked && !deciding ? 'Released '+releaseLabel(g) : [labels[g.platform],releaseLabel(g)].filter(Boolean).join(' · ');
    const result = pick ? `${finished(pick.status) ? `<div class="mem-finish">
          <label><input type="checkbox" data-after ${pick.kept?'checked':''}>I kept playing after I beat it</label>
          <span class="mem-extra" ${pick.kept?'':'hidden'}>Count all your hours, including time after the ending.</span>
        </div>` : ''}
        <div class="mem-result-note" role="status">${said(pick)}</div>` : '';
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
        ${uncertain ? `<button class="btn sm ghost" data-maybe aria-pressed="${savedForLater}">${deciding ? 'Remove' : savedForLater ? 'Maybe ✓' : 'Maybe'}</button>`
          : `<button class="btn sm ghost" data-skip>${pick ? 'Remove' : 'Skip'}</button>`}</div>
      ${pick ? `<div class="mem-edit">
        ${touring && !onlyPicked ? '' : result}
        <details class="mem-details" ${pick.open ? 'open' : ''}>
          <summary><span>${year || pick.hours || pick.rating ? 'Edit details' : 'Add details'}</span> <small>${touring && !onlyPicked && finished(pick.status) ? 'Kept playing, dates, hours' : 'Dates, hours, rating'}</small></summary>
          <div class="mem-fields">
          ${touring && !onlyPicked ? result : ''}
          ${hints(g,pick)}
        <div class="mem-inputs">
          <label>When did you play?<select class="input" data-when>
            ${option('','Not sure',!year)}${option(g.year,'When it came out',year === String(g.year))}
            ${years.map(y => option(y,landmarks.has(y) ? y+' · '+landmarks.get(y) : y,year === String(y))).join('')}</select></label>
          <label>How many hours?<input type="number" class="input" data-hours inputmode="decimal" min="0.01" step="any" placeholder="Not sure" value="${esc(pick.hours)}"></label>
        </div>
        ${dayUnknown ? partOf(pick) : ''}
        <div class="mem-until-front" data-html="${esc(until.front)}">${until.front}</div>
        <div class="mem-milestone">${confirmation(pick)}</div>
          ${typical(g,pick)}
          <p class="mem-window" role="status">${timing(g,year,minutesOf(pick.hours),pick.until,pick.part,finishBy(pick))}</p>
          ${year && !dayUnknown && !(Number(year)===g.year && g.release_on) ? partOf(pick) : ''}
          <div class="mem-until-more" data-html="${esc(until.more)}">${until.more}</div>
          ${finished(pick.status) ? `<div class="mem-finish">
            <label><input type="checkbox" data-complete ${pick.status==='completed'?'checked':''}>I got 100%</label>
          </div>` : `<label class="mem-progress">Where I left off<select class="input" data-progress>
            ${['','playing','paused','dropped'].map(s=>option(s,s ? progress(s) : 'Not sure',s===(pick.status||''))).join('')}</select></label>`}
          ${stars(g,pick)}
          </div>
        </details></div>` : ''}
    </article>`;
  }
  function draw() {
    drawTrail();
    const guided = touring && !onlyPicked;
    const needle = fold(query);
    const match=memorySearch(query,systems);
    const focused=browse.classList.contains('mem-target');
    const {choices,found:library,elsewhere,fromClues} = memoryShelf({items,owned,match,platform,year,by,query,focused});
    if (!needle && platform==='all' && !year) {
      // A few familiar starting points before the mixed shelf. A saved
      // game still stays off the shelf, as do skipped and uncertain copies.
      const starters=['Super Mario 64','Golden Sun','Final Fantasy VII','GoldenEye 007','Metroid Fusion','Super Smash Bros. Melee','Sonic the Hedgehog','Super Mario World','Halo: Combat Evolved'];
      const order=g=>starters.includes(g.title) ? starters.indexOf(g.title) : starters.length;
      choices.sort((a,b)=>order(a)-order(b));
    }
    const remote = records.filter(g=>!year || !by || g.year<=Number(year));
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
      const group = deciding ? [...later].map(([id,g])=>g.igdb_id ? g : candidates.get(id)) : activeGroup?.games || [];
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
    list.innerHTML = visible.map(card).join('') || (found.length ? '' : `<div class="card mem-empty">${guided ? (deciding ? 'No more maybes. You can keep browsing or review the games you picked.' : activeGroup ? 'These games are already in your library.' : 'Browse all games to look for more releases.') : onlyPicked ? 'No games selected.' : loading ? 'Looking for releases…' : hiddenMatches.length ? 'You skipped the remaining matches. Choose Show skipped to bring them back.' : needle ? 'No matches on this system with these filters.' : 'Try another year or search by title.'}</div>`);
    const alternatives = new Map();
    if (needle && !onlyPicked && !widened && !focused) {
      for (const g of [...items,...owned]) {
        if (match.test(g) && ((platform!=='all' && g.platform!==platform) || (year && (by ? g.year>Number(year) : String(g.year)!==year)))) {
          const names = alternatives.get(g.platform) || [];
          names.push(g.title);
          alternatives.set(g.platform,names);
        }
      }
    }
    q('.mem-elsewhere').innerHTML = alternatives.size ? '<h3>More matches</h3>' + [...alternatives].map(([k,names]) =>
      `<button type="button" class="lr-hit" data-other="${esc(k)}"><span><b>${k===platform ? 'All years on ' : ''}${esc(labels[k])}</b><small>${esc(names[0])}${names.length>1 ? ' + '+(names.length-1)+' more' : ''}</small></span>${icon('chevR','ic-inline')}</button>`).join('') : '';
    q('.mem-end').innerHTML = onlyPicked ? '' : guided ? turnPage() : `
      ${available.length>visible.length ? `<button class="btn" data-local>Show more · ${available.length-visible.length} left</button>` : ''}
      ${more ? `<button class="btn" data-more ${loading ? 'disabled' : ''}>Show more games</button>` : ''}
      ${browse.classList.contains('mem-target') || found.length ? '' : `<a class="link" data-link href="/librarian/dates?add=1${platform==='all' || widened ? '' : '&amp;system='+platform}&amp;title=${encodeURIComponent(match.title)}">Add a game by hand</a>`}
      <details><summary>About dates and hours</summary><p>Story times are a guide. Only the hours you enter count. Release dates are for this system in North America. When that date is missing, IGDB uses the worldwide date or the earliest region it knows.</p></details>`;
    suggestions();
    actions();
  }
  async function load(next = false) {
    const mine = ++token;
    const want = next ? page + 1 : 0;
    if (!next) { records = []; batches = []; saved = []; page = 0; more = false; limit = 24; lookupFailed = false; }
    failed = false;
    const match=memorySearch(query,systems);
    const focused=browse.classList.contains('mem-target');
    loading = igdb && (platform!=='all' || (across && fold(match.title).length>=2)) && (!match.platform || match.platform===platform) && !focused;
    draw();
    function refresh() {
      if (mine !== token || stale()) return;
      // Keep active fields, taps and selections stable when results arrive.
      if (list.contains(document.activeElement) || reviewing || onlyPicked || busy || choosing) {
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
      if (touring) batches.push(r.items);
      extendSets();
      page = want;
      more = r.more;
    } catch { if (mine === token) failed = true; }
    finally {
      if (mine === token && !stale()) { loading = false; refresh(); }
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
    const last = by ? current : Math.min(current,def?.end || current);
    const available = [...new Set([...items,...owned].filter(g => k==='all' || g.platform === k).map(g => g.year))].sort((a,b) => a-b);
    const start = def?.start || available[0] || current;
    const years = (igdb && def) || by ? Array.from({length:last-start+1},(_,n)=>start+n) : available;
    q('#mem-year-label').textContent = by ? 'Released by' : 'Release year';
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
  q('#mem-by').onchange = e => {
    draft.by = by = e.target.checked;
    switchSystem(platform,true);
  };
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
    if (pick) pick.open=e.target.open;
    if (e.target.open && e.isTrusted) e.target.scrollIntoView({block:'nearest'});
  },true);
  list.addEventListener('input', e => {
    const row = e.target.closest('[data-i]');
    if (!row || busy) return;
    const pick = picks.get(key(visible[row.dataset.i]));
    e.target.removeAttribute('aria-invalid');
    e.target.removeAttribute('aria-describedby');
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
    if (e.target.matches('[data-when],[data-until],[data-part]') && pick.finish) delete pick.finish;
    if (e.target.matches('[data-until]')) pick.until = e.target.value;
    if (e.target.matches('[data-part]')) pick.part = e.target.value;
    if (e.target.matches('[data-when]')) { pick.year = e.target.value; pick.until = pick.part = ''; }
    if (e.target.matches('[data-hours]')) {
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
    if (b.hasAttribute('data-edit-systems')) return chooseSystems();
    if (b.dataset.visit) return visit(b.dataset.visit);
    if (b.dataset.relative) {
      const slot = b.dataset.relative;
      const game = candidates.get(slot);
      if (!game) return;
      const index = sets(game.platform).findIndex(group=>group.games.some(g=>memorySlot(g)===slot));
      if (index<0) return;
      visit(game.platform,index);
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
    if (b.hasAttribute('data-see-later')) return visit(platform,undefined,!deciding);
    if (b.hasAttribute('data-return-games')) return visit(platform);
    if (b.hasAttribute('data-next-set')) return visit(platform,route.positions[platform]+1);
    if (b.hasAttribute('data-prev-set')) {
      if (route.positions[platform]) return visit(platform,route.positions[platform]-1);
      const prior = route.ids[route.ids.indexOf(platform)-1];
      return visit(prior,sets(prior).length-1);
    }
    if (b.dataset.other) {
      browse.classList.remove('mem-target');
      draft.query = memorySearch(search.value,systems).title;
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
      return;
    }
    if (b.dataset.past && previous) {
      const when = row.querySelector('[data-when]');
      when.value = b.dataset.past;
      when.dispatchEvent(new Event('input',{bubbles:true}));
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
    if (b.hasAttribute('data-maybe')) {
      const slot = memorySlot(game);
      if (later.has(slot)) later.delete(slot); else later.set(slot,game);
      if (deciding) {
        draw();
        (list.querySelector('button') || q('[data-return-games]')).focus();
      } else {
        row.outerHTML = card(game,i);
        q('[data-i="'+i+'"] [data-maybe]').focus({preventScroll:true});
        showLater();
        suggestions();
      }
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
      later.delete(memorySlot(game));
      showLater();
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
    if (touring && deciding && !onlyPicked && previous && !picks.has(id)) {
      draw();
      (list.querySelector('button') || q('[data-return-games]')).focus();
      return;
    }
    if ((!previous && !b.dataset.pick) || (onlyPicked && !picks.has(id))) {
      draw();
      (q(`[data-i="${Math.min(i,visible.length-1)}"] button`) || (onlyPicked ? back : q('[data-restore]'))).focus();
      return;
    }
    row.outerHTML = card(game,i);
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
            <div><b>${esc(r.title)}</b><p><span>${esc(labels[r.platform])}</span> · Released ${chosen[i].year}</p>${r.confirm_separate ? '<p>New copy. Your saved game stays as it is.</p>' : ''}</div>
            <button type="button" data-edit="${i}" class="btn sm ghost" aria-label="Edit ${esc(r.title)}">Edit</button>
            <div class="mem-sentence"><strong>${outcome(r)}</strong>${totals(r) ? `<span>${esc(totals(r))}</span>` : ''}${r.rating ? `<span>You rated it ${r.rating/2} of 5.</span>` : ''}</div>
            ${otherCopy(chosen[i],labels)}${r.minutes && r.year ? '<p class="mem-window">'+timing(chosen[i],r.year,r.minutes,r.until,r.part,r.kept_playing ? null : r.status_year)+'</p>':''}</div>`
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
        const chosen = [...picks.values()];
        const receipts = rows.map((r,i)=>({
          id:result.items[i].game_id,title:r.title,system:r.platform,platform:labels[r.platform],story:outcome(r),
          time:[totals(r),r.year && r.minutes ? timing(chosen[i].game,r.year,r.minutes,r.until,r.part,r.kept_playing ? null : r.status_year) : ''].filter(Boolean).join(' '),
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
        const fields = new Map([['hours','[data-hours]'],['year','[data-when]'],['part','[data-part]'],
          ['finish','[data-finish-year], [data-confirm-year]'],['until','[data-until]'],['rating','[data-rate]']]);
        editPick(index,err.field==='[data-separate]' ? err.field : fields.get(err.data?.details?.field) || (err.status === 409 ? '[data-skip]' : '[data-hours]'));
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
  if (!requested && !target && route.active && (draft.touring || params.has('systems'))) {
    visit(route.active,undefined,!!draft.deciding && !!later.size);
  } else {
    draft.touring = draft.deciding = false;
    switchSystem(initial, !!match || initial === platform);
  }
  if (picks.size && params.has('draft')) back.click();
}
