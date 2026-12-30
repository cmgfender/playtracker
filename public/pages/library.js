import { statusGuide } from './statusdates.js';
import { $, $$, esc, fmtMin, dateText, ago, plural, hasPlayed, haptic, plat, platDot, platformNames, releaseHint, rowArrows, STATUSES, cover, icon, api, fail, outdated, toast, modal, state, tagItem, splitTags, rerender, stillWanted } from '../app.js';
import { nativeMenu } from '../nativemenu.js';
import { letterIndex } from '../letterindex.js';
import { nextTile } from '../ipad.js';
import { firstImport, emptyState, saveSettings, showHours, accountLabels, HAVE } from './shared.js';
import { addGameModal } from './when.js';
import { addPlaySheet } from './shared.js';
import { statusSuggestSheet, changeToast } from './fix.js';
import { shows } from '../show.js';

/** A finish date, short enough for a cover's line: the day this year, the month before that (or the year, all that is known). */
const dayWords = (on) => (on.length === 4 ? on : dateText(new Date(`${on.slice(0, 7)}${on.slice(7) || '-01'}T12:00`),
  on.length === 10 && on.startsWith(`${new Date().getFullYear()}-`) ? { month: 'short', day: 'numeric' } : { month: 'short', year: 'numeric' }));

// =====================================================================
// Library
// =====================================================================
const LIB_FLAGS = [['favorite', 'Favorites'], ['recent', 'Played in the last 2 weeks'], ['unfinished', 'Started, not finished'], ['idle', 'Not played in a year'], ['multi', 'Multiple copies']];
// filters with a list of choices each, as GET /games names them
const LENGTHS = { short: 'Under 5 hours', medium: '5 to 15 hours', long: '15 to 40 hours', huge: 'Over 40 hours' };
const RATED = { good: '4 stars and up', fair: '3 to 3½ stars', poor: 'Under 3 stars', none: 'Not rated' };
const ACHIEVED = { all: 'Every achievement', nearly: '80% or more, not all' };
const PICKS = ['console', 'length', 'released', 'rated', 'achievements'];
// each sort, and what it is called the other way round (none: it has no other way)
const SORTS = {
  recent: ['Recently played', 'Longest since played'], trending: ['Trending (2 wks)'], playtime: ['Most played', 'Least played'],
  title: ['A–Z', 'Z–A'], added: ['Recently added', 'First added'], finished: ['Recently finished', 'First finished'],
  started: ['Recently started', 'Started longest ago'],
  rating: ['Top rated', 'Lowest rated'], length: ['Shortest', 'Longest'], achievements: ['Most achievements done', 'Fewest achievements done'],
  released: ['Release date', 'Oldest releases'], igdb: ['Highest IGDB rating', 'Lowest IGDB rating'],
  reviews: ['Best Steam reviews', 'Worst Steam reviews'],
};
/** What the page shows, from its address (or from a saved view's). */
function libState(search = location.search) {
  const q = new URLSearchParams(search);
  const list = (k) => (q.get(k) || '').split(',').map((x) => x.trim()).filter(Boolean);
  return {
    q: q.get('q') || '', platform: list('platform'), status: list('status'),
    // IGDB tags, kind:name, | apart (names hold commas)
    tag: splitTags(q.get('tag')).map((t) => { const i = t.indexOf(':'); return i > 0 ? tagItem(t.slice(0, i), t.slice(i + 1)) : t; }),
    // one account at a time: GET /games takes a single account_id
    account: q.get('account_id') || '',
    explicitSort:q.has('sort'), sort: q.get('sort') || state.settings?.default_library_sort || 'recent', // the URL keeps any other sort
    reverse: q.get('reverse') === 'true',
    view: state.settings?.library_view || 'grid',
    // null follows the owner's preference. An explicit filter survives reloads.
    played: q.get('played'), hidden: q.get('hidden') || '',
    // how you have them: bought, subscription, borrowed, disc, or none (not said)
    have: (q.get('have') || '').split(',').filter((h) => h === 'none' || Object.hasOwn(HAVE, h)),
    ...Object.fromEntries(PICKS.map((k) => [k, list(k)])),
    ...Object.fromEntries(LIB_FLAGS.map(([k]) => [k, q.get(k) === 'true'])),
  };
}

export async function library(view, stale) {
  const st = libState();
  const back = history.state?.y > 0 && Number.isSafeInteger(history.state.list?.rows)
    ? { step: 120, ...history.state.list, y: history.state.y } : null;
  const [platforms, linked, tags, choices] = await Promise.all([api('/stats/lifetime'), api('/accounts').catch(() => null), api('/tags').catch(() => []), api('/games/filters').catch(() => null)]);
  const accounts = linked || [];
  if (stale()) return;
  const platList = platforms.platforms.map((p) => p.platform);
  const playedDef = state.settings?.library_hide_unplayed ? 'true' : '';
  // The setting applies to browsing. A deliberate title, source, shelf, status or hidden
  // lookup should find those games too, unless the person explicitly filtered play.
  const playedFilter = () => st.played ?? (st.q || st.account || st.platform.length || st.console.length || st.status.length || st.have.length || st.length.length || st.rated.length || st.favorite || st.hidden ? '' : playedDef);
  // the Genre menu and the release sort appear once IGDB has tagged games
  const TAG_MENU = [['genre', 'Genre'], ['mode', 'Mode'], ['perspective', 'Perspective'], ['theme', 'Theme']];
  const tagList = (kind) => tags.filter((t) => t.kind === kind);
  const hasTags = TAG_MENU.some(([k]) => tagList(k).length) || st.tag.length;
  const steamReviews = state.settings?.steam_reviews !== false && shows('genres') && (hasTags || platList.includes('steam'));
  // a menu or a sort is offered where this library has something for it (and it isn't switched off)
  const has = {
    // (one console alone says no more than its platform)
    console: (choices?.consoles?.length || 0) > 1,
    length: shows('lengths') && Object.values(choices?.length || {}).some(Boolean),
    released: shows('genres') && !!choices?.released?.length,
    rated: shows('ratings'),
    achievements: shows('achievements') && !!choices?.achievements,
  };
  const sorts = { rating: has.rated, length: has.length, achievements: has.achievements, released: hasTags || has.released, igdb: shows('genres') && !!choices?.igdb_rating, reviews: steamReviews };
  const sortKeys = Object.keys(SORTS).filter((k) => sorts[k] ?? true);
  if (Object.hasOwn(SORTS, st.sort) && !sortKeys.includes(st.sort)) sortKeys.push(st.sort);
  const sortName = (k) => SORTS[k][st.reverse && st.sort === k && SORTS[k][1] ? 1 : 0];
  view.innerHTML = `
    <div class="page-h"><div><h1>Library</h1><p id="lib-count" role="status" tabindex="-1">&nbsp;</p><button type="button" class="link linkbtn hours-link" hidden id="lib-hours">See hours for hidden games</button><button type="button" class="link linkbtn hours-link" hidden id="lib-all" data-reveal="unplayed">Show games without playtime</button><div id="lib-private" class="small muted" hidden></div></div>
      <div class="row wrap h-acts"><button class="btn ${state.runtime === 'ios' || window.vestigoApp ? '' : 'desk-only'}" id="lib-add">${icon('plus')}Add game</button><button class="btn" id="lib-select" hidden>${icon('check')}Select</button><button class="btn primary desk-only" id="lib-play">${icon('plus')}Add play</button></div></div>
    <div class="toolbar lib-tb">
      <div class="row lib-row1">
        <div class="search grow">${icon('search')}<input class="input" id="lib-q" type="search" autocorrect="off" autocapitalize="none" autocomplete="off" spellcheck="false" placeholder="${matchMedia('(max-width: 600px)').matches ? 'Search' : `Search ${platforms.games.toLocaleString()} games`}" value="${esc(st.q)}" aria-label="Search library"></div>
        ${window.vestigoApp ? `<button class="btn icon" id="lib-favorites" aria-label="Favorites only" aria-pressed="false" title="Favorites only">${icon('heart')}</button>` : ''}
        <span class="lib-sort-control"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 20V4m-4 4 4-4 4 4M17 4v16m-4-4 4 4 4-4"/></svg>
          <select class="input" id="lib-sort" style="width:auto" aria-label="Sort by">${sortKeys.map((k) => `<option value="${k}" ${st.sort === k ? 'selected' : ''}>${sortName(k)}</option>`).join('')}</select></span>
        <div class="seg desk-only" aria-label="View"><button data-view="grid" class="${st.view === 'grid' ? 'on' : ''}" aria-label="Covers">${icon('grid', 'ic-16')}</button><button data-view="list" class="${st.view === 'list' ? 'on' : ''}" aria-label="List">${icon('list', 'ic-16')}</button></div>
        <button class="btn icon mob-only" id="lib-view-t" aria-label="${st.view === 'grid' ? 'Show as a list' : 'Show as covers'}">${icon(st.view === 'grid' ? 'list' : 'grid')}</button>
      </div>
      <div class="lib-row2" id="lib-filters" role="group" aria-label="Filters"><span class="fbtns">
        <button class="fbtn" data-menu="platform" aria-expanded="false" aria-haspopup="true"></button>
        <button class="fbtn" data-menu="status" aria-expanded="false" aria-haspopup="true"></button>
        ${hasTags ? '<button class="fbtn" data-menu="tag" aria-expanded="false" aria-haspopup="true"></button>' : ''}
        ${has.length || st.length.length ? '<button class="fbtn" data-menu="length" aria-expanded="false" aria-haspopup="true"></button>' : ''}
        ${has.released || st.released.length ? '<button class="fbtn" data-menu="released" aria-expanded="false" aria-haspopup="true"></button>' : ''}
        <button class="fbtn" data-menu="more" aria-expanded="false" aria-haspopup="true"></button>
        </span><span class="pills" id="lib-pills"></span>
      </div>
    </div>
    <div id="lib-bulk" class="card bulk-bar" role="region" aria-label="Selected games" hidden><div class="row wrap">
      <b id="lib-bulk-n" role="status">0 selected</b><button class="link linkbtn small" id="lib-bulk-all">Select all</button><span class="grow"></span>
      <div class="lib-bulk-acts"><button class="btn sm" data-bulk="status">Status</button><button class="btn sm" data-bulk="favorite">Favorite</button><button class="btn sm" data-bulk="rating" data-info="ratings">Rate</button><button class="btn sm" data-bulk="hidden">Hide</button><button class="btn sm" data-bulk="have" data-info="have">How you have them</button></div>
      <button class="btn sm primary" id="lib-bulk-x">Done</button></div></div>
    <div id="lib-shelves"></div>
    <div id="lib-items"></div>
    <div id="lib-more" style="height:40px"></div>
    <button class="fab" id="fab-add" aria-label="Add play">${icon('plus')}</button>`;

  // Server-side paging: only one page of games is ever in memory/DOM per scroll step,
  // so 50k-game libraries stay smooth on phones.
  const PAGE = 120;
  let total = 0; let loaded = 0; let maxMin = 1; let loading = false; let seq = 0;
  const box = $('#lib-items');
  const searchSort = () => st.q && !st.explicitSort ? 'match' : st.sort;
  const showSort = () => {
    const select = $('#lib-sort');
    if (st.q && !select.querySelector('[value="match"]')) select.prepend(new Option('Best match','match'));
    if (!st.q) {
      select.querySelector('[value="match"]')?.remove();
      if (st.sort==='match') { st.sort=state.settings?.default_library_sort || 'recent';st.explicitSort=false; }
    }
    for (const k of sortKeys) select.querySelector(`[value="${k}"]`).textContent = sortName(k);
    // the last choice turns the order round, and says what that gives
    select.querySelector('[value="reverse"]')?.remove();
    const other = searchSort() !== 'match' && SORTS[st.sort]?.[st.reverse ? 0 : 1];
    if (other) select.append(new Option(`Reverse: ${other}`, 'reverse'));
    select.value=searchSort();
    select.title='Sort by '+(select.selectedOptions[0]?.textContent || '');
  };
  showSort();
  const hours = $('#lib-hours');
  const revealAll = $('#lib-all');
  const privateInfo = $('#lib-private');
  hours.addEventListener('click', () => showHours(platforms));
  // Remember the actual link in this browser history entry. A single game may
  // appear in several shelves and the grid. Keep no library data in storage.
  const place = !window.vestigoApp && history.state?.libraryPlace;
  if (place) {
    const { libraryPlace, ...rest } = history.state;
    history.replaceState(rest, '');
  }
  if (!window.vestigoApp) view.addEventListener('click', (e) => {
    const a = e.target.closest('#lib-items a[data-link], .shelf-tile');
    if (!a || e.button || e.metaKey || e.shiftKey || e.ctrlKey || e.altKey) return;
    history.replaceState({ ...history.state, libraryPlace: { href: a.getAttribute('href'), shelf: a.closest('[data-shelf]')?.dataset.shelf } }, '');
  });
  const edition = g => releaseHint(g) ? ' · '+esc(releaseHint(g)) : '';
  const system = (g) => g.manual_system
    ? `<span class="lib-platform manual-system">${esc(g.manual_system)}${edition(g)}</span>`
    : `<span class="lib-platform"><span aria-hidden="true">${platDot(g.platforms.find((p) => p !== 'manual') || 'manual')}</span><span>${esc(platformNames(g))}${edition(g)}</span></span>`;
  const displayTime = g => g.minutes ? fmtMin(g.minutes, { precise:true })
    : g.excluded_minutes ? 'Excluded from totals' : hasPlayed(g) ? 'Played' : 'No play recorded';
  // sorted by something a game's own line does not say: it says that, so the order can be read
  const sortFact = (g) => {
    const f = g.fact || {};
    if (st.sort === 'finished' && f.finished_on) return `Finished ${dayWords(f.finished_on)}`;
    // (a guess from before tracking is said as one, and never to the day)
    if (st.sort === 'started' && f.started_on) return f.guess ? `Started around ${dayWords(f.started_on.slice(0, 7))}` : `Started ${dayWords(f.started_on)}`;
    if (st.sort === 'length' && f.length) return `About ${fmtMin(f.length < 300 ? f.length : Math.round(f.length / 60) * 60)} long`;
    if (st.sort === 'achievements' && f.achievements) return `${f.achievements.percent}% of achievements`;
    if (st.sort === 'igdb' && f.igdb_rating) return `IGDB ${f.igdb_rating} of 100`;
    if (st.sort === 'released' && f.release_date) return `Released ${dateText(f.release_date, { year: 'numeric', month: 'short', timeZone: 'UTC' })}`;
    if (st.sort === 'rating' && g.rating) return `${g.rating / 2} of 5 stars`;
    return '';
  };
  // ---- several games at once. A pick lasts while you search and filter, until Done
  const BULK_MAX = 1000;
  let selecting = false; let lastPick = null; let bulkBusy = false;
  const picked = new Map(); // id -> the game as listed
  const listed = new Map(); // every game drawn since the page opened
  const tiles = () => [...(box.firstElementChild?.querySelectorAll(':scope > [data-game]') || [])];
  // ---- Back to a long list: only the pages in sight are read and drawn. Each page above them is a gap
  // of the height it had, filled when it comes near.
  const gaps = () => [...(box.firstElementChild?.querySelectorAll(':scope > .lib-gap') || [])];
  const near = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting && !stale()) fill(e.target); }, { rootMargin: '1200px 0px' });
  // ---- A–Z in the iPhone app: a heading over each letter's games in the list, and the letters down the edge
  let letters = []; let index = null;
  const lettered = () => !!window.vestigoApp && searchSort() === 'title';
  const LETTERS_MIN = 20;
  const drawLetters = () => {
    index?.remove(); index = null;
    box.firstElementChild?.classList.toggle('lettered', letters.length > 0);
    if (letters.length > 4) index = letterIndex(view, letters, { go: goLetter, haptic, under: $('.lib-tb', view) });
  };
  /** The element a game's place starts at: its letter's heading, where it is the first of one. */
  const headOf = (row) => (row.previousElementSibling?.matches('.lib-letter') ? row.previousElementSibling : row);
  /** What is drawn at a place in the whole list: a game, or the gap it is still in. */
  const drawnAt = (offset) => {
    let n = 0;
    for (const el of box.firstElementChild?.children || []) {
      if (el.matches('.lib-letter')) continue;
      n += el.matches('.lib-gap') ? Number(el.dataset.n) : 1;
      if (n > offset) return el;
    }
    return null;
  };
  let going = null;
  const goLetter = async ({ offset }, settled) => {
    going = offset;
    let el = drawnAt(offset);
    // (a finger still moving goes only to what is drawn: the rest is read once it settles)
    if (!settled) { if (el) showAt(el.matches('.lib-gap') ? el : headOf(el)); return; }
    const my = seq;
    if (!el) {
      // (the next page may be on its way already: this waits its turn)
      while (loading && my === seq && going === offset && !stale()) await new Promise((r) => setTimeout(r, 30));
      if (my !== seq || going !== offset || stale()) return;
      el = drawnAt(offset);
    }
    if (!el) {
      if (!(await skipTo(offset)) || my !== seq || going !== offset) return;
      el = drawnAt(offset);
    } else if (el.matches('.lib-gap')) {
      await fill(el);
      if (my !== seq || going !== offset) return;
      el = drawnAt(offset);
    }
    // (rows not drawn before have a guessed height: twice more once they are)
    for (let i = 0; i < 3 && el?.isConnected && going === offset; i++) { showAt(headOf(el)); await new Promise((r) => requestAnimationFrame(r)); }
  };
  view.addEventListener('touchstart', (e) => { if (!e.target.closest('.lib-index')) going = null; }, { passive: true });
  /** Puts something in the list right under the search and filters. */
  const showAt = (el) => {
    if (!el) return;
    const bar = $('.lib-tb', view);
    window.scrollTo({ top: Math.max(0, window.scrollY + el.getBoundingClientRect().top - (parseFloat(getComputedStyle(bar).top) || 0) - bar.offsetHeight - 6), behavior: 'instant' });
  };
  /** Reads the page of games a place past the end is on. The pages between are gaps, as after Back. */
  const skipTo = async (offset) => {
    const my = seq; const from = Math.floor(loaded / PAGE); const page = Math.floor(offset / PAGE);
    loading = true;
    try {
      const r = await api(`/games?${params(page * PAGE)}`);
      if (my !== seq || stale() || !r.items.length) return false;
      const list = box.firstElementChild;
      const tall = Math.round(list.getBoundingClientRect().height / Math.max(1, from));
      list.insertAdjacentHTML('beforeend', Array.from({ length: page - from }, (_, i) => `<div class="lib-gap" data-page="${from + i}" data-n="${PAGE}" style="height:${tall}px"></div>`).join(''));
      const added = gaps().slice(-(page - from) || Infinity);
      render(r.items, { offset: page * PAGE });
      loaded = page * PAGE + r.items.length;
      setTimeout(() => { for (const g of added) if (g.isConnected) near.observe(g); }, 300); // (once the list is at its place)
      return true;
    } catch (e) { if (my === seq && !stale()) fail(e); return false; } finally { if (my === seq) { loading = false; checkMore(); } }
  };
  /** What decides how tall a page of games is: a list left at another one is drawn whole. */
  const shape = () => [window.innerWidth, getComputedStyle(document.documentElement).fontSize,
    document.documentElement.dataset.covers, document.documentElement.dataset.coverTitles, st.view, lettered()].join('/');
  state.longList = { now: () => {
    const grid = box.firstElementChild;
    if (stale() || !loaded || !tiles().length) return undefined;
    const list = { rows: loaded };
    const style = getComputedStyle(grid);
    // whole rows only: 120 games, or the few more that fill the last row of 7 or 9 columns
    const cols = st.view === 'grid' ? style.gridTemplateColumns.split(' ').length : 1;
    const step = cols * Math.ceil(PAGE / cols);
    if (view.hidden || gaps().some((g) => Number(g.dataset.n) !== step)) return list;
    const starts = [];
    const drawn = [...grid.children].filter((x) => !x.matches('.lib-letter'));
    for (let i = 0; i < drawn.length; i += drawn[i].matches('.lib-gap') ? 1 : step) starts.push(headOf(drawn[i]).getBoundingClientRect().top);
    const space = parseFloat(style.rowGap) || 0;
    return { ...list, step, shape: shape(), shelves: box.getBoundingClientRect().top - $('#lib-shelves').getBoundingClientRect().top, space, top: Math.round(starts[0] + window.scrollY), tall: starts.slice(1).map((y, i) => Math.round((y - starts[i] - space) * 100) / 100) };
  } };
  /** The pages of a list left at `back` that were in sight, as [first, last], or null when all are needed. */
  const inSight = () => {
    if (!back?.tall?.length || back.shape !== shape()) return null;
    let y = back.top; let from = 0;
    while (from < back.tall.length && y + back.tall[from] < back.y - 300) y += back.tall[from++] + back.space;
    let to = from;
    while (to < back.tall.length && y + back.tall[to] < back.y + window.innerHeight + 300) y += back.tall[to++] + back.space;
    return [from, to];
  };
  const fill = async (gap) => {
    if (gap.dataset.busy) return;
    gap.dataset.busy = '1';
    const my = seq;
    try {
      const n = Number(gap.dataset.n);
      const r = await api(`/games?${params(Number(gap.dataset.page) * n, n)}`);
      if (my !== seq || stale() || !gap.isConnected) return;
      const next = gap.nextElementSibling;
      const y = next.getBoundingClientRect().top;
      render(r.items, { where: 'beforebegin', host: gap, offset: Number(gap.dataset.page) * n });
      gap.remove();
      // games below it stay where they are on the screen, whatever the page's height is now
      const moved = next.getBoundingClientRect().top - y;
      if (moved && y <= window.innerHeight) window.scrollBy(0, moved);
    } catch (error) {
      if (my !== seq || stale() || state.needLogin) return;
      gap.innerHTML = `<div><span role="status">${error.offline ? 'These games need a connection.' : 'Couldn’t load these games.'}</span> <button type="button" class="btn sm">Try again</button></div>`;
      gap.querySelector('button').onclick = () => { gap.replaceChildren(); delete gap.dataset.busy; fill(gap); };
    }
  };
  const mark = (a) => {
    if (!selecting) { a.removeAttribute('role'); a.removeAttribute('aria-checked'); return; }
    a.setAttribute('role', 'checkbox');
    a.setAttribute('aria-checked', String(picked.has(Number(a.dataset.game))));
  };
  const drawBulk = () => {
    const n = picked.size;
    $('#lib-bulk-n').textContent = `${n.toLocaleString()} selected`;
    const reach = Math.min(total, BULK_MAX);
    const all = $('#lib-bulk-all');
    all.hidden = !total;
    all.textContent = n ? 'Clear' : total > BULK_MAX ? `Select the first ${reach.toLocaleString()}` : `Select all ${reach.toLocaleString()}`;
    const games = [...picked.values()];
    $('[data-bulk="favorite"]', view).textContent = n && games.every((g) => g.favorite) ? 'Unfavorite' : 'Favorite';
    $('[data-bulk="hidden"]', view).textContent = n && games.every((g) => g.hidden) ? 'Show in library' : 'Hide';
    $$('[data-bulk]', view).forEach((b) => { b.disabled = !n || bulkBusy; });
  };
  const pick = (id, on) => {
    if (!on) picked.delete(id);
    else if (picked.size < BULK_MAX || picked.has(id)) picked.set(id, listed.get(id));
    else toast(`You can change up to ${BULK_MAX.toLocaleString()} games at a time.`);
  };
  const setSelecting = (on) => {
    selecting = on; picked.clear(); lastPick = null;
    $('#lib-bulk').hidden = !on;
    $('#lib-shelves').hidden = on;
    $('#fab-add').hidden = on;
    $('#lib-select').hidden = on || !platforms.games;
    box.classList.toggle('selecting', on);
    tiles().forEach(mark);
    drawBulk();
    (on ? $('#lib-bulk-all') : $('#lib-select')).focus({ preventScroll: true });
  };
  $('#lib-select').hidden = !platforms.games; // (nothing to select in an empty library)
  $('#lib-select').addEventListener('click', () => setSelecting(true));
  $('#lib-bulk-x').addEventListener('click', () => setSelecting(false));
  // (before the page's own link handler: while selecting, a game is picked, not opened)
  box.addEventListener('click', (e) => {
    const a = selecting && e.target.closest('[data-game]');
    if (!a) return;
    e.preventDefault(); e.stopPropagation();
    if (bulkBusy) return;
    const id = Number(a.dataset.game);
    const on = !picked.has(id);
    const row = tiles();
    const from = e.shiftKey && lastPick != null && !gaps().length ? row.findIndex((x) => Number(x.dataset.game) === lastPick) : -1;
    const to = row.indexOf(a);
    for (const x of from < 0 ? [a] : row.slice(Math.min(from, to), Math.max(from, to) + 1)) { pick(Number(x.dataset.game), on); mark(x); }
    lastPick = id;
    haptic('selection');
    drawBulk();
  }, true);
  view.addEventListener('keydown', (e) => {
    // the arrow keys walk the games, from the search field too; up past the first row goes back to it
    if (/^Arrow/.test(e.key) && !e.defaultPrevented && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      const on = e.target.closest('#lib-items [data-game]');
      const all = on || (e.target.id === 'lib-q' && e.key === 'ArrowDown') ? tiles() : [];
      const to = on ? nextTile(all, on, e.key) || (e.key === 'ArrowUp' ? $('#lib-q') : null) : all[0];
      if (to) { e.preventDefault(); to.focus(); return; }
    }
    if (!selecting) return;
    if (e.key === ' ' && e.target.matches('#lib-items [data-game]')) { e.preventDefault(); e.target.click(); }
    else if (e.key === 'Escape' && !e.defaultPrevented && !e.target.matches('input, select')) { e.preventDefault(); setSelecting(false); }
  });
  $('#lib-bulk-all').addEventListener('click', async (e) => {
    if (bulkBusy) return;
    if (picked.size) picked.clear();
    else {
      const b = e.currentTarget;
      b.disabled = true;
      const my = seq;
      try {
        const p = params(0); p.set('limit', String(BULK_MAX));
        const r = await api(`/games?${p}`);
        if (my !== seq || stale() || !selecting) return;
        for (const g of r.items) { listed.set(g.id, g); picked.set(g.id, g); }
      } catch (err) { fail(err); } finally { b.disabled = false; }
    }
    tiles().forEach(mark);
    drawBulk();
  });
  /** The page after a change to games on it: the counts, the shelves and the games, where you were. */
  const refresh = async () => {
    if (stale()) return rerender();
    const fresh = await api('/stats/lifetime').catch(() => null);
    if (stale()) return undefined;
    if (fresh) Object.assign(platforms, fresh);
    drawFilters();
    shelves().catch(fail);
    const y = window.scrollY;
    await load(loaded);
    if (!stale()) window.scrollTo({ top: y });
    return undefined;
  };
  const applyBulk = async (set, said) => {
    if (bulkBusy || !picked.size) return;
    bulkBusy = true;
    drawBulk();
    try {
      const r = await api('/games/bulk', { method: 'POST', body: { games: [...picked.values()].map((g) => ({ id: g.id, created_at: g.created_at })), set } });
      const left = [
        r.played ? `${plural(r.played, 'game')} with play can’t be a wish, so ${r.played === 1 ? 'it was' : 'they were'} left as ${r.played === 1 ? 'it is' : 'they are'}.` : '',
        r.gone ? `${plural(r.gone, 'game')} changed or ${r.gone === 1 ? 'was' : 'were'} removed meanwhile.` : '',
      ].filter(Boolean).join(' ');
      if (stale()) return;
      bulkBusy = false;
      setSelecting(false);
      changeToast(r.change, () => { refresh().catch(fail); }, `${r.count ? said(plural(r.count, 'game')) : 'Nothing to change'}${left ? `. ${left}` : ''}`);
      await refresh();
    } catch (err) { fail(err); } finally { bulkBusy = false; if (!stale()) drawBulk(); }
  };
  const bulkSheet = (title, body, onPick) => modal({
    title, body, onMount(el, close) {
      el.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) { close(); onPick(b.dataset.v); } });
    },
  });
  $('#lib-bulk').addEventListener('click', (e) => {
    const kind = e.target.closest('[data-bulk]')?.dataset.bulk;
    if (!kind || !picked.size) return;
    const games = [...picked.values()]; const n = plural(games.length, 'game');
    if (kind === 'favorite') { const on = !games.every((g) => g.favorite); applyBulk({ favorite: on }, (x) => `${x} ${on ? 'added to' : 'removed from'} favorites`); }
    if (kind === 'hidden') { const on = !games.every((g) => g.hidden); applyBulk({ hidden: on }, (x) => (on ? `${x} hidden. Their hours still count` : `${x} shown in the library`)); }
    if (kind === 'status') {
      bulkSheet(`Status for ${n}`, `<div class="lib-bulk-list">${Object.entries(STATUSES).map(([k, v]) => `<button class="btn" data-v="${k}">${esc(v.long || v.label)}</button>`).join('')}</div>`,
        (v) => applyBulk({ status: v }, (x) => `${x} set to ${STATUSES[v].label}`));
    }
    if (kind === 'have') {
      bulkSheet(`How you have ${n}`, `<div class="lib-bulk-list">${Object.entries(HAVE).map(([k, v]) => `<button class="btn" data-v="${k}">${esc(v.label)}</button>`).join('')}<button class="btn ghost" data-v="">Not said</button></div>`,
        (v) => applyBulk({ have: v || null }, (x) => (v ? `${x} set to ${HAVE[v].label}` : `Cleared on ${x}`)));
    }
    if (kind === 'rating') {
      bulkSheet(`Rate ${n}`, `<div class="lib-bulk-list">${[5, 4, 3, 2, 1].map((i) => `<button class="btn" data-v="${i * 2}" aria-label="${i} of 5"><span class="lib-bulk-stars" aria-hidden="true">${icon('star').repeat(i)}</span></button>`).join('')}<button class="btn ghost" data-v="">Clear rating</button></div>`,
        (v) => applyBulk({ rating: v ? Number(v) : null }, (x) => (v ? `${x} rated ${Number(v) / 2} of 5` : `Rating cleared on ${x}`)));
    }
  });
  // in order of Steam's reviews, a game says its own
  const reviewWords = (g) => (g.steam_reviews ? `<span title="${esc(g.steam_reviews.label || 'Steam reviews')} · ${plural(g.steam_reviews.total, 'review')}">${g.steam_reviews.percent}% positive</span>` : 'No reviews');
  const render = (items, { offset, where = 'beforeend', host = box.firstElementChild }) => {
    const heads = new Map(st.view === 'list' ? letters.map((l) => [l.offset, l.letter]) : []);
    const head = (i) => (heads.has(offset + i) ? `<h2 class="lib-letter">${heads.get(offset + i) === '…' ? 'Other' : heads.get(offset + i)}</h2>` : '');
    for (const g of items) { listed.set(g.id, g); if (picked.has(g.id)) picked.set(g.id, g); }
    host.insertAdjacentHTML(where, items.map((g, i) => st.view === 'grid'
      ? `<a class="tile" href="/game/${g.id}" data-game="${g.id}" data-link><div style="position:relative">${cover(g)}<div class="flags">${g.favorite ? `<span class="badge" title="Favorite">${icon('heartFill')}</span>` : '<span></span>'}${g.status !== 'unset' ? `<span class="badge">${STATUSES[g.status]?.label || g.status}</span>` : ''}</div>${g.minutes ? `<div class="bar"><i style="width:${Math.max(3, Math.sqrt(g.minutes / maxMin) * 100)}%"></i></div>` : ''}</div>
          <div class="t">${esc(g.title)}</div>${system(g)}<div class="m"><span>${st.sort === 'reviews' ? reviewWords(g) : sortFact(g) || displayTime(g)}</span>${g.entry_count > g.platforms.length ? `<span class="dim" title="${g.entry_count} copies across your accounts">· ${g.entry_count} copies</span>` : ''}</div></a>`
      : `${head(i)}<a class="li" href="/game/${g.id}" data-game="${g.id}"${g.favorite ? ' data-fav="1"' : ''} data-link>${cover(g)}
          <div class="lib-name ellipsis">${esc(g.title)}</div>${system(g)}
          <span class="lib-status small">${g.status !== 'unset' ? esc(STATUSES[g.status]?.label || g.status) : ''}</span>
          <span class="lib-last small muted">${sortFact(g) ? sortFact(g) : g.last_played_at ? `Played ${ago(g.last_played_at)}` : g.excluded_minutes && !g.minutes ? 'Excluded from totals' : hasPlayed(g) ? 'Played' : 'No play recorded'}</span>
          <div class="amt">${st.sort === 'reviews' ? reviewWords(g) : g.minutes ? displayTime(g) : !g.excluded_minutes && hasPlayed(g) ? 'No time recorded' : ''}</div></a>`).join(''));
    if (selecting) tiles().forEach(mark);
  };
  /** The filters as query parameters (the same names in the page URL and in GET /games). */
  const filterParams = () => {
    const p = new URLSearchParams();
    if (st.q) p.set('q', st.q);
    if (st.platform.length) p.set('platform', st.platform.join(','));
    if (st.status.length) p.set('status', st.status.join(','));
    if (st.tag.length) p.set('tag', st.tag.join('|')); // items already escaped (tagItem)
    if (st.account) p.set('account_id', st.account);
    for (const [k] of LIB_FLAGS) if (st[k]) p.set(k, 'true');
    if (st.hidden) p.set('hidden', st.hidden);
    if (st.have.length) p.set('have', st.have.join(','));
    for (const k of PICKS) if (st[k].length) p.set(k, st[k].join(','));
    return p;
  };
  const params = (offset, limit = PAGE, first = false) => {
    const p = filterParams();
    if (st.platform.length || st.account) p.set('scope', 'source');
    p.set('limit', String(limit)); p.set('offset', String(offset)); p.set('sort', searchSort());
    if (st.reverse) p.set('reverse', 'true');
    if (st.q) { p.set('identify','true'); p.set('close','true'); }
    if (playedFilter()) p.set('played', playedFilter());
    if (first && lettered()) p.set('letters', 'true');
    return p;
  };
  const sentinel = $('#lib-more');
  let paused = false;
  const more = async (restoring = false) => {
    if (loading || paused || loaded >= total || stale()) return;
    loading = true;
    const my = seq;
    try {
      const r = await api(`/games?${params(loaded)}`);
      if (my !== seq || stale()) return;
      render(r.items, { offset: loaded });
      loaded += r.items.length;
      if (!r.items.length) total = loaded;
    } catch (error) {
      if (my !== seq || stale() || state.needLogin) return;
      paused = true;
      io.unobserve(sentinel);
      sentinel.innerHTML = `<span role="status">${error.offline ? 'More games need a connection.' : 'Couldn’t load more games.'}</span> <button class="btn sm">Try again</button>`;
      sentinel.querySelector('button').onclick = () => {
        paused = false;
        sentinel.replaceChildren();
        more();
      };
    } finally { if (my === seq) loading = false; }
    if (!restoring) checkMore();
  };
  // The shelves and grid can finish in either order. A private game can
  // count as played in the lifetime totals without being a jump target.
  const syncShelfJump = () => {
    // (there while the games are on their way: shown later, it pushed the shelves down)
    for (const el of view.querySelectorAll('#lib-jump, .shelf-all-h')) el.hidden = !total && !loading;
  };
  const load = async (resume = 0, sight = null) => {
    paused = false;
    sentinel.replaceChildren();
    index?.remove(); index = null;
    const my = ++seq;
    loading = true;
    if (box.childElementCount) outdated(true, box, $('#lib-count'));
    let r, hasVisible = false, inHidden = 0;
    try {
      const pages = await Promise.all(sight
        ? Array.from({ length: sight[1] - sight[0] + 1 }, (_, i) => api(`/games?${params((sight[0] + i) * back.step, back.step, i === 0)}`))
        : [api(`/games?${params(0, PAGE, true)}`)]);
      if (my === seq && !stale()) letters = (pages[0].total >= LETTERS_MIN && pages[0].letters) || [];
      r = { ...pages.at(-1), items: pages.flatMap((p) => p.items) };
      if (my !== seq || stale()) return;
      if (sight && !r.items.length) return load(resume);
      // the shelves stand over the games: arriving second, they pushed the whole grid down
      // (back at a place in a long list, that place is kept another way: below)
      if (!sight) await Promise.race([shelving, new Promise((done) => setTimeout(done, 800))]);
      if (my !== seq || stale()) return;
      if (!r.total && platforms.games && !st.q && !activeCount() && playedFilter()) {
        hasVisible = (await api('/games?limit=1')).total > 0;
      }
      if (!r.total && platforms.hidden_games && st.q && !st.hidden) {
        const p = params(0); p.set('hidden','only'); p.set('limit','1');
        inHidden = (await api(`/games?${p}`)).total;
      }
    } catch {
      if (my !== seq || stale() || state.needLogin) return;
      if (sight && back.step !== PAGE) return load(resume); // (offline, a saved copy is there for the usual pages only)
      total = loaded = 0; loading = false;
      syncShelfJump();
      privateInfo.hidden = true;
      hours.hidden = true;
      revealAll.hidden = true;
      $('#lib-count').textContent = 'Library unavailable';
      box.innerHTML = emptyState('library', 'Couldn’t load these games', 'Your search and filters are still here.', '<button class="btn primary" data-retry>Try again</button>');
      return;
    } finally { if (my === seq) { loading = false; outdated(false, box, $('#lib-count')); } }
    if (my !== seq || stale()) return;
    total = r.total; loaded = (sight ? sight[0] * back.step : 0) + r.items.length; maxMin = Math.max(1, r.max_minutes || 1);
    syncShelfJump();
    if (selecting) drawBulk();
    $('#lib-count').textContent = !platforms.games ? '0 games' : `${r.total.toLocaleString()} game${r.total === 1 ? '' : 's'} · ${fmtMin(r.total_minutes, { precise:true })} total`;
    if (st.account || st.platform.length) {
      const label = st.account ? 'for ' + accName(st.account)
        : st.platform.length === 1 ? 'on ' + plat(st.platform[0]).label : 'across selected platforms';
      // A server from before copy filtering returns a title-wide total.
      $('#lib-count').textContent = `${r.total.toLocaleString()} game${r.total === 1 ? '' : 's'} · ${fmtMin(r.total_minutes, { precise:true })} ${r.scope === 'source' ? label : 'across all copies'}`;
    }
    if (r.close) $('#lib-count').textContent = `No game called “${st.q}” · ${plural(r.total,'close name')}`;
    // Today can explicitly include unplayed games. This is still the full
    // visible library even if the saved preference normally hides them.
    const filters = activeCount() - (playedDef && st.played === '' ? 1 : 0);
    const browsing = !st.q && filters === 0;
    const visibleCount = platforms.games - (platforms.hidden_games || 0);
    const implicit = browsing && st.played === null && playedDef && (r.total || hasVisible);
    revealAll.hidden = !(implicit && r.total < visibleCount);
    if (!revealAll.hidden) {
      $('#lib-count').textContent = r.total
        ? `${r.total.toLocaleString()} played · ${fmtMin(r.total_minutes, { precise:true })}`
        : `${plural(visibleCount,'game')} · No plays on these games`;
      revealAll.textContent = !r.total || platforms.hidden_games == null ? 'Show all visible games' : `Show all ${visibleCount.toLocaleString()} visible games`;
    }
    const hidden = browsing && platforms.hidden_games;
    hours.hidden = !hidden;
    if (hidden) {
      if (revealAll.hidden) $('#lib-count').textContent = `${r.total.toLocaleString()} visible · ${fmtMin(r.total_minutes, { precise:true })}`;
      hours.textContent = `${plural(hidden,'hidden game')} · See hours`;
    }
    if (browsing && revealAll.hidden && r.total && !hidden && !platforms.total_minutes) {
      if (platforms.excluded_minutes) $('#lib-count').textContent = `${plural(r.total,'game')} · ${fmtMin(platforms.excluded_minutes,{precise:true})} excluded`;
      else if (platforms.games_played) $('#lib-count').textContent = plural(r.total,'game') + ' · Hours unknown';
    }
    // An account link includes unplayed games. Keep its scope and the saved
    // privacy setting until the user explicitly asks to see private titles.
    const account = !st.q && filters === 1 && st.account && !st.hidden && !playedFilter()
      ? accounts.find(a => String(a.id) === st.account) : null;
    privateInfo.hidden = true;
    if (account?.hidden_games && r.scope === 'source') {
      const count = plural(account.hidden_games,'hidden game');
      if (!r.total) {
        $('#lib-count').textContent = `${count} for ${accName(account.id)}`;
        box.innerHTML = emptyState('library', 'All games on this account are hidden',
          'View them here without changing which games are hidden.',
          '<button class="btn primary" data-reveal="hidden-only">View hidden games</button>');
        return;
      }
      privateInfo.innerHTML = `${count} on this account. Hidden hours still count.
        <button class="link linkbtn hours-link" data-reveal="hidden-all">Include hidden games</button>`;
      privateInfo.hidden = false;
    }
    if (!r.items.length && platforms.games && browsing) {
      box.innerHTML = hasVisible
        ? emptyState('library', 'Your filter hides these games', 'Choose Show all visible games above to include games with no recorded play. Your settings will stay the same.')
        : emptyState('library', 'All your games are hidden', 'View them here without changing which games are hidden.', '<button class="btn primary" data-reveal="hidden-only">View hidden games</button>');
      return;
    }
    if (inHidden) {
      box.innerHTML = emptyState('search', inHidden === 1 ? 'That game is hidden' : 'Those games are hidden',
        `${plural(inHidden,'hidden game')} ${inHidden === 1 ? 'fits' : 'fit'} “${esc(st.q)}”. Looking at ${inHidden === 1 ? 'it' : 'them'} here changes nothing.`,
        '<button class="btn primary" data-reveal="hidden-all">Show hidden games</button>');
      return;
    }
    if (!r.items.length) {
      const pending = firstImport(linked);
      box.innerHTML = platforms.games
        ? emptyState('search', 'Nothing matches', st.account && st.platform.length && !st.q
          ? `Only copies from ${esc(accName(st.account))} on ${st.platform.map(p => esc(plat(p).label)).join(' or ')} can appear here. Remove the account or platform filter to see more games.`
          : `No game in your library fits ${[activeCount() ? 'these filters' : '', st.q ? `“${esc(st.q)}”` : ''].filter(Boolean).join(' and ') || 'this search'}.`, `<button class="btn primary" data-clear>${icon('x')}Clear ${st.q && !activeCount() ? 'search' : 'filters'}</button>`)
        : window.vestigoApp?.readOnly ? emptyState('library', 'No games here yet', 'This library is read only.')
        : emptyState('library', pending ? 'No games here yet' : 'Your library is empty',
          pending?.text || 'Start with one title, connect a platform or <a class="link" href="/librarian/remember" data-link>remember old games</a> by console.',
          `${pending?.action || `<a class="btn primary" href="/accounts?add=1" data-link>${icon('plus')}Connect an account</a>`}<button type="button" class="btn" data-first-game>${icon('plus')}Add a game</button><a class="btn" href="/settings#import" data-link>${icon('upload')}Import CSV / JSON</a>`);
      box.querySelector('[data-first-game]')?.addEventListener('click', () => addGameModal({title:st.q}).catch(fail));
      return;
    }
    const above = sight ? back.tall.slice(0, sight[0]).map((h, i) => `<div class="lib-gap" data-page="${i}" data-n="${back.step}" style="height:${h}px"></div>`).join('') : '';
    box.innerHTML = `<div class="${st.view === 'grid' ? 'lib-grid' : 'card pad-0 lib-list'}">${above}</div>`;
    drawLetters();
    render(r.items, { offset: sight ? sight[0] * back.step : 0 });
    // Only replay the pages this tab actually visited. Keep the regular
    // request keys so previously loaded pages also reopen offline.
    while (!sight && my === seq && !stale() && !paused && loaded < Math.min(total, resume)) {
      const previous = loaded;
      await more(true);
      if (loaded === previous) break;
    }
    if (my === seq && !stale()) checkMore();
  };
  // ---- shelves: the library as a person sees it (what you are playing, your favourites, your
  // most played, what is waiting), shown above everything while no filter or search narrows it
  const SHELVES = [
    ['playing', 'Playing', { status: 'playing', sort: 'recent' }, 1, () => { st.status = ['playing']; }],
    ['favorite', 'Favorites', { favorite: 'true', sort: 'recent' }, 2, () => { st.favorite = true; }],
    ['top', 'Most played', { sort: 'playtime', played: 'true' }, 4, () => { st.played = 'true'; st.sort = 'playtime'; st.reverse = false; }],
    ['backlog', 'Waiting in the backlog', { status: 'backlog', sort: 'added' }, 2, () => { st.status = ['backlog']; }],
    ['wishlist', 'Want to play', { status: 'wishlist', sort: 'added' }, 1, () => { st.status = ['wishlist']; }],
  ];
  // a small library shows only the games waiting to be played (backlog, wishlist): they have no hours,
  // so they sit at the end of the grid where a new library's owner would never find them. There, and
  // wherever few wait, one line says so: a row of covers for one game pushed the library down the screen
  const SMALL_SHELVES = new Set(['backlog', 'wishlist']);
  const plain = () => !st.q && !activeCount() && !st.reverse && st.sort === (state.settings?.default_library_sort || 'recent');
  // a small library is the grid below, whole: shelves over it would show most games two or three times
  const SHELF_MIN = 40;
  const WAIT_MIN = 4;
  let shelfSeq = 0;
  let shelving = null; // the shelves on their way, while they are
  const shelves = async () => {
    const host = $('#lib-shelves');
    const my = ++shelfSeq;
    // the wish list by itself: the games on it you would likely enjoy most, when your ratings can say
    if (host && !st.q && st.status.length === 1 && st.status[0] === 'wishlist' && activeCount() === 1) {
      const r = await api('/suggest/wishlist').catch(() => null);
      if (my !== shelfSeq || stale()) return;
      const items = (r?.items || []).filter((g) => g.likely).slice(0, 12);
      host.innerHTML = items.length ? `<section class="shelf" data-shelf="wish-likely" aria-label="Likely favorites"><div class="shelf-h"><h2>Likely favorites</h2></div>
        <p class="small muted" style="margin:-4px 0 10px">Going by the ${r.forecast.ratings} games you rated. A guess, not a rating.</p>
        <div class="shelf-row">${items.map((g) => `<a class="shelf-tile" href="/game/${g.game_id}" data-link title="${esc(g.reason)}">${cover(g, 'shelf-cover')}<span class="t ellipsis">${esc(g.title)}</span><span class="m">About ${Math.round(g.forecast) / 2} of 5</span></a>`).join('')}</div></section>` : '';
      rowArrows(host);
      return;
    }
    if (!host || !plain()) { if (host) host.innerHTML = ''; return; }
    const small = platforms.games < SHELF_MIN;
    const rows = await Promise.all(SHELVES.map(([k, , q]) => (small && !SMALL_SHELVES.has(k) ? null : api(`/games?${new URLSearchParams({ ...q, limit: '12', offset: '0' })}`).catch(() => null))));
    if (my !== shelfSeq || stale() || !plain()) return;
    const sub = (g) => (g.minutes ? fmtMin(g.minutes, { precise:true }) : g.last_played_at ? ago(g.last_played_at) : displayTime(g));
    const html = SHELVES.map(([k, title, , min], i) => {
      const items = rows[i]?.items || [];
      const waiting = SMALL_SHELVES.has(k);
      if (items.length < (waiting ? 1 : min)) return '';
      const n = rows[i].total || items.length;
      if (waiting && (small || n < WAIT_MIN)) {
        return `<section class="shelf shelf-line" data-shelf="${k}" aria-label="${title}"><span class="shelf-line-c" aria-hidden="true">${items.slice(0, 3).map((g) => cover(g)).join('')}</span>
          <div class="grow"><h2><button type="button" data-shelf-all="${k}">${title}</button></h2><div class="small muted ellipsis">${n === 1 ? esc(items[0].title) : `${n.toLocaleString()} games`}</div></div>${icon('chevR', 'ic-16')}</section>`;
      }
      return `<section class="shelf" data-shelf="${k}" aria-label="${title}"><div class="shelf-h"><h2>${title}</h2>${(rows[i].total || 0) > items.length ? `<button class="btn ghost sm" data-shelf-all="${k}">See all${rows[i].total ? ` <span class="dim">${rows[i].total.toLocaleString()}</span>` : ''}${icon('chevR', 'ic-14')}</button>` : ''}</div>
        <div class="shelf-row">${items.map((g) => `<a class="shelf-tile" href="/game/${g.id}" data-link>${cover(g, 'shelf-cover')}<span class="t ellipsis">${esc(g.title)}</span>${system(g)}<span class="m">${sub(g)}</span></a>`).join('')}</div></section>`;
    }).join('');
    // lines alone are short enough to need no way past them
    host.innerHTML = html && !html.includes('shelf-row') ? html : html ? `<button class="btn ghost sm" id="lib-jump">Skip to ${playedFilter() ? 'played' : 'all'} games ${icon('down', 'ic-14')}</button>${html}<h2 class="shelf-all-h">${playedFilter() ? 'Played games' : 'All games'}</h2>` : '';
    syncShelfJump();
    rowArrows(host);
  };
  $('#lib-shelves').addEventListener('click', (e) => {
    if (e.target.closest('#lib-jump')) {
      const item = box.querySelector('a,button');
      item?.focus({ preventScroll: true });
      item?.scrollIntoView({ block: 'center' });
      return;
    }
    const b = e.target.closest('[data-shelf-all]');
    if (!b) return;
    SHELVES.find(([k]) => k === b.dataset.shelfAll)[4]();
    sync();
    window.scrollTo({ top: 0 });
  });

  // keep loading while the sentinel is on screen (tall screens / fast scrolling)
  const checkMore = () => {
    const el = $('#lib-more');
    // a view still being prepared has no layout yet: the observer takes over once it shows
    if (!el || stale() || paused || loaded >= total) return;
    // A fast scroll can put the end back on screen before the observer ever
    // sees it leave. Request a fresh observation after appending each page.
    io.unobserve(el);
    io.observe(el);
    if (!view.hidden && el.getBoundingClientRect().top < window.innerHeight + 800) more();
  };
  /** The page's address: its filters, search and sort. */
  const pageParams = () => {
    const p = filterParams();
    if (st.played !== null) p.set('played', st.played);
    if (st.sort !== (state.settings?.default_library_sort || 'recent') || (st.q && st.explicitSort)) p.set('sort', st.sort);
    if (st.reverse) p.set('reverse', 'true');
    return p;
  };
  const sync = () => {
    if (stale()) return; // a search typed just before leaving the page
    const p = pageParams();
    showSort();
    history.replaceState(history.state, '', `/library${p.toString() ? `?${p}` : ''}`);
    drawFilters();
    shelving = shelves().catch(fail);
    load().catch(fail);
  };

  // ---- filter menus: Platform (platforms + one account), Status, More; pills for what is on
  const labels = accountLabels(accounts);
  const accName = (id) => labels.get(Number(id)) || `Account ${id}`;
  const statusCount = (k) => platforms.status?.[k] || 0;
  const MORE = [...LIB_FLAGS, ['played', 'Played only'], ['never', 'No play recorded'], ...(playedDef ? [['unplayed', 'Include games with no recorded play']] : []), ['hidden-all', 'Include hidden'], ['hidden-only', 'Only hidden']];
  const moreOn = (k) => (k === 'played' ? st.played === 'true' : k === 'never' ? st.played === 'false' : k === 'unplayed' ? st.played === '' : k === 'hidden-all' ? st.hidden === 'all' : k === 'hidden-only' ? st.hidden === 'only' : st[k]);
  const counts = () => ({ platform: st.platform.length + st.console.length + (st.account ? 1 : 0), status: st.status.length, tag: st.tag.length, length: st.length.length, released: st.released.length, more: MORE.filter(([k]) => moreOn(k)).length + st.have.length + st.rated.length + st.achievements.length });
  const HAVE_OPTS = [...Object.entries(HAVE).map(([k, v]) => [k, v.label]), ['none', 'Not said']];
  // the choices of a filter: [value, name, how many games (where it is known)]
  const picks = (k) => (k === 'console' ? (choices?.consoles || []).map((c) => [c.console, c.name, c.games])
    : k === 'length' ? Object.entries(LENGTHS).map(([v, l]) => [v, l, choices?.length?.[v]])
    : k === 'released' ? (choices?.released || []).map((d) => [d.decade, d.decade, d.games])
      : Object.entries(k === 'rated' ? RATED : ACHIEVED));
  const pickName = (k, v) => picks(k).find(([x]) => x === v)?.[1] || v;
  const tagName = (t) => t.slice(t.indexOf(':') + 1);
  const activeCount = () => Object.values(counts()).reduce((a, b) => a + b, 0);
  const check = (name, value, on, label, extra = '', type = 'checkbox') => `<label class="opt"><input type="${type}" class="check${type === 'radio' ? ' radio' : ''}" name="${name}" value="${esc(value)}" ${on ? 'checked' : ''}><span class="grow">${label}</span>${extra}</label>`;
  const pickList = (k) => picks(k).map(([v, l, n]) => check(k, v, st[k].includes(v), l, n == null ? '' : `<span class="tiny muted">${n}</span>`)).join('');
  const menuBody = (kind) => {
    if (kind === 'platform') {
      return `<fieldset><legend>Platforms</legend>${platList.map((p) => check('platform', p, st.platform.includes(p), `${platDot(p)}${esc(plat(p).label)}`, `<span class="tiny muted">${platforms.platforms.find((x) => x.platform === p)?.games ?? ''}</span>`)).join('')}</fieldset>
        ${has.console ? `<fieldset><legend>Console</legend>${pickList('console')}</fieldset>` : ''}
        ${accounts.length > 1 ? `<fieldset><legend>Account</legend>${check('account', '', !st.account, 'Any account', '', 'radio')}${accounts.map((a) => check('account', a.id, String(st.account) === String(a.id), `${platDot(a.platform)}${esc(accName(a.id))}`, `<span class="tiny muted">${a.title_count ?? a.games ?? ''}</span>`, 'radio')).join('')}</fieldset>` : ''}`;
    }
    if (kind === 'tag') {
      // a kind's names: any of them; several kinds: all of them (as GET /games reads tag=)
      return TAG_MENU.filter(([k]) => tagList(k).length).map(([k, l]) => `<fieldset><legend>${l}</legend>${tagList(k).slice(0, k === 'theme' ? 12 : 30).map((t) => check('tag', tagItem(k, t.name), st.tag.includes(tagItem(k, t.name)), esc(t.name), `<span class="tiny muted">${t.games}</span>`)).join('')}</fieldset>`).join('')
        || '<p class="small muted">No genres yet: IGDB is still matching your games.</p>';
    }
    if (kind === 'status') return `<fieldset><legend>Status</legend>${Object.entries(STATUSES).map(([k, v]) => check('status', k, st.status.includes(k), esc(v.long || v.label), `<span class="tiny muted">${statusCount(k)}</span>`)).join('')}</fieldset>
      <div class="row wrap st-help" style="gap:4px 14px"><button type="button" class="link linkbtn tiny" data-status-guide>${icon('info', 'ic-inline')}What do these mean?</button>${statusCount('unset') ? `<button type="button" class="link linkbtn tiny" data-status-suggest>${icon('library', 'ic-inline')}Suggest statuses</button>` : ''}</div>`;
    if (kind === 'views') { const on = currentView(); return `<div class="lv-pick">${views().map((v, i) => `<button type="button" class="opt" data-open-view="${i}" ${v === on ? 'aria-current="true"' : ''}><span class="grow">${esc(v.name)}</span>${v === on ? icon('check', 'ic-16') : ''}</button>`).join('')}</div>${readOnly ? '' : '<button type="button" class="link linkbtn small lv-edit" data-edit-views>Edit views</button>'}`; }
    if (kind === 'length' || kind === 'released') return `<fieldset><legend>${kind === 'length' ? 'Main story' : 'First released'}</legend>${pickList(kind)}</fieldset>`;
    return `<fieldset><legend>Show</legend>${MORE.map(([k, l]) => check('more', k, moreOn(k), l)).join('')}</fieldset>
      ${has.rated ? `<fieldset><legend>Your rating</legend>${pickList('rated')}</fieldset>` : ''}
      ${has.achievements ? `<fieldset><legend>Achievements</legend>${pickList('achievements')}</fieldset>` : ''}
      <fieldset data-info="have"><legend>How you have it</legend>${HAVE_OPTS.map(([k, l]) => check('have', k, st.have.includes(k), l)).join('')}</fieldset>`;
  };
  // ---- saved views: the filters, search and sort of the page under a name, kept in the settings
  const readOnly = !!window.vestigoApp?.readOnly;
  const viewsOf = (s) => { try { const v = JSON.parse(s?.library_views || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  const views = () => viewsOf(state.settings);
  /** This page as a view keeps it: its sort always said (the default can change), its choices in one order. */
  const viewQuery = () => {
    const p = pageParams();
    if (searchSort() !== 'match') p.set('sort', st.sort);
    for (const [k, v] of [...p]) if (k === 'tag') p.set(k, [...st.tag].sort().join('|')); else if (k !== 'q') p.set(k, v.split(',').sort().join(','));
    p.sort();
    return p.toString();
  };
  const currentView = () => { const q = viewQuery(); return views().find((v) => v.q === q); };
  const openView = (v) => {
    Object.assign(st, libState(v.q), { view: st.view });
    $('#lib-q').value = st.q;
    sync();
    window.scrollTo({ top: 0 });
  };
  const keepViews = async (list) => { await saveSettings({ library_views: list.length ? JSON.stringify(list) : '' }); if (!stale()) drawFilters(); };
  const saveView = () => {
    const q = viewQuery();
    // (a first name for it: what its filters say)
    const said = [st.q && `“${st.q}”`, ...$$('#lib-pills .pill', view).map((b) => b.textContent.trim())].filter(Boolean).join(', ');
    modal({ title: 'Save this view', autofocus: true,
      body: `<div class="field"><label for="lv-name">Name</label><input class="input" id="lv-name" maxlength="40" autocomplete="off" value="${esc(said.length <= 40 ? said : '')}"></div><p class="small muted">Keeps these filters and this sort. Open them again under Views.</p>`,
      foot: '<button class="btn ghost" data-close>Cancel</button><span class="grow"></span><button class="btn primary" data-save-view>Save</button>',
      onMount(el, close) {
        const name = el.querySelector('#lv-name'); const save = el.querySelector('[data-save-view]');
        const ready = () => { save.disabled = !name.value.trim(); };
        ready(); name.addEventListener('input', ready);
        const go = async () => {
          if (save.disabled) return;
          save.disabled = true;
          try {
            // (another device may have saved one meanwhile; the same name again is the same view, changed)
            const now = name.value.trim(); const same = (v) => v.name.toLowerCase() === now.toLowerCase();
            const list = viewsOf(await api('/settings'));
            if (list.some(same)) Object.assign(list.find(same), { name: now, q }); else list.push({ name: now, q });
            await keepViews(list);
            close();
            toast(`Saved. “${now}” is under Views.`);
          } catch (e) { fail(e); ready(); }
        };
        save.addEventListener('click', go);
        name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
      } });
  };
  const editViews = () => modal({ title: 'Edit views',
    body: `<div class="lv-list">${views().map((v, i) => `<div class="row lv-row" data-i="${i}"><input class="input grow" maxlength="40" autocomplete="off" aria-label="Name of view ${i + 1}" value="${esc(v.name)}"><button type="button" class="btn icon ghost" data-drop aria-label="Remove ${esc(v.name)}">${icon('trash')}</button></div>`).join('')}</div>`,
    foot: '<button class="btn ghost" data-close>Cancel</button><span class="grow"></span><button class="btn primary" data-save-views>Save</button>',
    onMount(el, close) {
      const was = views();
      el.addEventListener('click', async (e) => {
        const drop = e.target.closest('[data-drop]');
        if (drop) {
          drop.closest('.lv-row').remove();
          (el.querySelector('[data-drop]') || el.querySelector('[data-save-views]')).focus();
          if (!el.querySelector('.lv-row')) el.querySelector('.lv-list').innerHTML = '<p class="small muted">No views left. Save to finish.</p>';
          return;
        }
        const save = e.target.closest('[data-save-views]');
        if (!save) return;
        save.disabled = true;
        try {
          await keepViews($$('.lv-row', el).map((r) => { const v = was[Number(r.dataset.i)]; return { ...v, name: r.querySelector('input').value.trim() || v.name }; }));
          close();
        } catch (err) { fail(err); save.disabled = false; }
      });
    } });
  const LABELS = { views: 'Views', platform: 'Platform', status: 'Status', tag: 'Genre', length: 'Length', released: 'Released', more: 'More' };
  const star = $('#lib-favorites');
  star?.addEventListener('click', () => {
    haptic('selection');
    st.favorite = !st.favorite;
    sync();
    window.scrollTo({ top:0 });
  });
  const drawFilters = () => {
    if (star) {
      star.setAttribute('aria-pressed',String(st.favorite));
      star.innerHTML = icon(st.favorite ? 'heartFill' : 'heart');
    }
    const c = counts();
    // Views comes first, once there is one
    const vb = $('#lib-filters [data-menu="views"]');
    if (!views().length) vb?.remove();
    else if (!vb) $('.fbtns', view).insertAdjacentHTML('afterbegin', '<button class="fbtn" data-menu="views" aria-expanded="false" aria-haspopup="true"></button>');
    const open = views().length ? currentView() : null;
    for (const b of $$('[data-menu]', view)) {
      const k = b.dataset.menu;
      b.classList.toggle('on', !!c[k]);
      b.innerHTML = `${LABELS[k]}${c[k] ? ` <span class="fcount">· ${c[k]}</span>` : ''}${icon('chevD', 'ic-14')}`;
      if (k === 'views') {
        b.classList.toggle('on', !!open);
        b.innerHTML = `<span class="lv-now">${esc(open?.name || 'Views')}</span>${icon('chevD', 'ic-14')}`;
        b.setAttribute('aria-label', `Saved views${open ? `, ${open.name} open` : ''}`);
        continue;
      }
      b.setAttribute('aria-label', `${LABELS[k]} filter${c[k] ? `, ${c[k]} on` : ''}`);
    }
    const pills = [
      ...st.platform.map((p) => [`platform:${p}`, `${platDot(p)}${esc(plat(p).label)}`]),
      ...(st.account ? [[`account:${st.account}`, esc(accName(st.account))]] : []),
      ...st.status.map((s) => [`status:${s}`, esc(STATUSES[s]?.label || s)]),
      ...st.tag.map((t) => [`tag:${t}`, esc(tagName(t))]),
      ...MORE.filter(([k]) => moreOn(k)).map(([k, l]) => [`more:${k}`, esc(l)]),
      ...st.have.map((h) => [`have:${h}`, h === 'none' ? 'Not said how you have it' : esc(HAVE[h].label)]),
      ...PICKS.flatMap((k) => st[k].map((v) => [`${k}:${v}`, esc(pickName(k, v))])),
    ];
    const buttons = pills.map(([k, l]) => `<button class="pill" data-rm="${esc(k)}" aria-label="Remove filter: ${esc(l.replace(/<[^>]+>/g, ''))}">${l}${icon('x', 'ic-14')}</button>`).join('');
    $('#lib-pills').innerHTML = pills.length ? `<span class="active-filters">${buttons}</span><button class="pill-clear" data-clear>Clear all</button>${open || readOnly ? '' : '<button class="pill-save" data-save-this>Save view</button>'}` : '';
    $('.fbtns', view).dispatchEvent(new Event('scroll')); // (a count made a button wider: the row's fade is measured again)
  };
  const apply = (name, value, on) => {
    if (name === 'platform' || name === 'status' || name === 'tag' || name === 'have' || PICKS.includes(name)) st[name] = on ? [...new Set([...st[name], value])] : st[name].filter((x) => x !== value);
    else if (name === 'account') st.account = on ? value : '';
    else if (value === 'played') st.played = on ? 'true' : null;
    else if (value === 'never') st.played = on ? 'false' : null;
    else if (value === 'unplayed') st.played = on ? '' : null;
    else if (value === 'hidden-all') st.hidden = on ? 'all' : (st.hidden === 'all' ? '' : st.hidden);
    else if (value === 'hidden-only') st.hidden = on ? 'only' : (st.hidden === 'only' ? '' : st.hidden);
    else st[value] = on;
    sync();
  };
  const clearAll = () => {
    Object.assign(st, { platform: [], status: [], tag: [], have: [], ...Object.fromEntries(PICKS.map((k) => [k, []])), account: '', played: null, hidden: '', ...Object.fromEntries(LIB_FLAGS.map(([k]) => [k, false])) });
    sync();
  };
  let menu = null; // the open popover: { el, btn, close }
  const closeMenu = (focus = false) => {
    if (!menu) return;
    const m = menu; menu = null;
    m.btn.setAttribute('aria-expanded', 'false');
    m.close();
    if (focus) m.btn.focus();
  };
  const bindMenu = (root, kind) => {
    // (heard on the menu itself: a choice made in it draws these two anew)
    root.addEventListener('click', (e) => {
      const v = e.target.closest('[data-open-view]');
      if (v) { closeMenu(true); openView(views()[Number(v.dataset.openView)]); }
      else if (e.target.closest('[data-edit-views]')) { closeMenu(); editViews(); }
      else if (e.target.closest('[data-status-guide]')) statusGuide();
      else if (e.target.closest('[data-status-suggest]')) { closeMenu(); suggestStatuses(); }
    });
    root.addEventListener('change', (e) => {
      const i = e.target;
      if (!i.matches('input')) return;
      apply(i.name, i.value, i.checked);
      // a radio-like pair (never / include never-played, include / only hidden) shows what is on now
      root.querySelector('.fbody').innerHTML = menuBody(kind);
      root.querySelector(`input[name="${CSS.escape(i.name)}"][value="${CSS.escape(i.value)}"]`)?.focus();
    });
  };
  // the same choices as menuBody, for iOS's menu
  const menuItems = (kind) => {
    const item = (name, value, on, title, group = '') => ({ id: `${name}:${value}`, title, on, group, stay: true });
    const pickItems = (k, group = '') => picks(k).map(([v, l, n]) => ({ ...item(k, v, st[k].includes(v), l, group), ...(n == null ? {} : { sub: plural(n, 'game') }) }));
    if (kind === 'platform') return [...platList.map((p) => item('platform', p, st.platform.includes(p), plat(p).label)), ...(has.console ? pickItems('console', 'Console') : []),
      ...(accounts.length > 1 ? [item('account', '', !st.account, 'Any account', 'Account'), ...accounts.map((a) => item('account', a.id, String(st.account) === String(a.id), accName(a.id), 'Account'))] : [])];
    if (kind === 'status') return [...Object.entries(STATUSES).map(([k, v]) => ({ ...item('status', k, st.status.includes(k), v.long || v.label), sub: plural(statusCount(k), 'game') })),
      { id: 'guide', title: 'What do these mean?', symbol: 'info.circle', group: 'help' }, ...(statusCount('unset') ? [{ id: 'suggest', title: 'Suggest statuses', symbol: 'wand.and.stars', group: 'help' }] : [])];
    if (kind === 'views') { const on = currentView(); return [...views().map((v, i) => ({ id: `view:${i}`, title: v.name, on: v === on })), ...(readOnly ? [] : [{ id: 'edit', title: 'Edit views', symbol: 'pencil', group: 'edit' }])]; }
    if (kind === 'length' || kind === 'released') return pickItems(kind);
    if (kind === 'more') return [...MORE.map(([k, l]) => item('more', k, moreOn(k), l)), ...(has.rated ? pickItems('rated', 'Your rating') : []), ...(has.achievements ? pickItems('achievements', 'Achievements') : []), ...(shows('have') ? HAVE_OPTS : []).map(([k, l]) => item('have', k, st.have.includes(k), l, 'How you have it'))];
    return null; // (genres and themes: too many names for a menu)
  };
  const suggestStatuses = async () => {
    const wanted = stillWanted();
    try {
      const r = await api('/statuses/suggestions');
      if (!wanted()) return;
      if (r.total) statusSuggestSheet(r); else toast('No status suggestions right now. You can set a status on any game.');
    } catch (e) { fail(e); }
  };
  const pickMenu = (kind) => (id) => {
    if (id === 'guide') { statusGuide(); return null; }
    if (id === 'edit') { editViews(); return null; }
    if (kind === 'views') { const v = views()[Number(id.slice(5))]; if (v) { haptic('selection'); openView(v); } return null; }
    if (id === 'suggest') { suggestStatuses(); return null; }
    const at = id.indexOf(':'); const name = id.slice(0, at); const value = id.slice(at + 1);
    const was = menuItems(kind).find((x) => x.id === id);
    if (!was) return null;
    haptic('selection');
    apply(name, value, name === 'account' ? true : !was.on);
    return menuItems(kind);
  };
  const openMenu = async (btn) => {
    const kind = btn.dataset.menu;
    const items = menuItems(kind);
    if (items && await nativeMenu(btn, items, pickMenu(kind))) return;
    if (btn.isConnected) openSheetMenu(btn);
  };
  const openSheetMenu = (btn) => {
    const kind = btn.dataset.menu;
    if (menu?.btn === btn) return closeMenu(true);
    closeMenu();
    btn.setAttribute('aria-expanded', 'true');
    if (matchMedia('(max-width: 600px)').matches) {
      // a phone: the menu is a sheet
      const m = modal({ title: kind === 'views' ? 'Saved views' : `${LABELS[kind]} filters`, heights: 2, body: `<div class="fmenu sheet"><div class="fbody">${menuBody(kind)}</div></div>`, foot: `${kind === 'views' ? '' : '<button class="btn ghost" data-clear-menu>Clear</button>'}<span class="grow"></span><button class="btn primary" data-close>Done</button>`,
        onMount(el) {
          bindMenu(el, kind);
          el.querySelector('[data-clear-menu]')?.addEventListener('click', () => {
            if (kind === 'platform') Object.assign(st, { platform: [], console: [], account: '' });
            else if (kind === 'status') st.status = [];
            else if (kind === 'tag') st.tag = [];
            else if (kind === 'length' || kind === 'released') st[kind] = [];
            else Object.assign(st, { played: null, hidden: '', have: [], rated: [], achievements: [], ...Object.fromEntries(LIB_FLAGS.map(([k]) => [k, false])) });
            sync();
            el.querySelector('.fbody').innerHTML = menuBody(kind);
          });
        } });
      const obs = new MutationObserver(() => { if (!m.el.isConnected) { obs.disconnect(); if (menu?.el === m.el) { menu = null; btn.setAttribute('aria-expanded', 'false'); } } });
      obs.observe(document.body, { childList: true });
      menu = { el: m.el, btn, close: m.close };
      return;
    }
    const el = document.createElement('div');
    el.className = 'fmenu card';
    el.id = `lib-menu-${kind}`;
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', kind === 'views' ? 'Saved views' : `${LABELS[kind]} filters`);
    el.innerHTML = `<div class="fbody">${menuBody(kind)}</div>`;
    btn.setAttribute('aria-controls', el.id);
    btn.after(el);
    el.style.left = `${btn.offsetLeft}px`;
    el.style.top = `${btn.offsetTop + btn.offsetHeight + 6}px`;
    // keep the card on screen: shift it left when it would leave the right edge
    const r = el.getBoundingClientRect();
    if (r.right > innerWidth - 8) el.style.left = `${Math.max(0, btn.offsetLeft - (r.right - (innerWidth - 8)))}px`;
    bindMenu(el, kind);
    el.querySelector('input, .opt')?.focus();
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); } };
    const onDown = (e) => { if (!el.contains(e.target) && e.target !== btn && !btn.contains(e.target)) closeMenu(); };
    // WEB-1: a mouse press on an option's text moves focus to <main tabindex=-1> before the click
    // lands; that is not leaving the menu (keep focus where it is, and ignore it if it happens)
    el.addEventListener('mousedown', (e) => { if (!e.target.closest('input, button, a, select, textarea')) e.preventDefault(); });
    const onFocus = (e) => { if (!el.contains(e.target) && e.target !== btn && e.target !== document.getElementById('view')) closeMenu(); };
    el.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('focusin', onFocus);
    menu = { el, btn, close: () => { el.remove(); document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('focusin', onFocus); } };
  };
  $('#lib-filters').addEventListener('click', (e) => {
    const b = e.target.closest('[data-menu]');
    if (b) return openMenu(b);
    if (e.target.closest('[data-save-this]')) return saveView();
    const rm = e.target.closest('[data-rm]');
    if (rm) {
      const [name, ...v] = rm.dataset.rm.split(':');
      const value = v.join(':');
      apply(name === 'more' ? 'more' : name, value, false);
      ($('#lib-pills [data-rm]') || $('#lib-filters [data-menu="more"]'))?.focus();
    }
  });
  // "Clear all" by the pills keeps the search; the no-match state's "Clear filters" clears it too
  view.addEventListener('click', (e) => {
    const retry = e.target.closest('[data-retry]');
    if (retry) {
      if (!loaded) { retry.disabled = true; load(); }
      else { retry.parentElement.remove(); more(); }
      return;
    }
    const reveal = e.target.closest('[data-reveal]');
    if (reveal) {
      apply('more', reveal.dataset.reveal, true);
      $('#lib-count').focus({preventScroll:true});
      return;
    }
    const c = e.target.closest('[data-clear]');
    if (!c) return;
    if (!c.matches('.pill-clear')) { st.q = ''; $('#lib-q').value = ''; }
    clearAll();
    $('#lib-q').focus();
  });
  drawFilters();
  let t;
  $('#lib-q').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { st.q = e.target.value.trim(); sync(); }, 180); });
  $('#lib-sort').addEventListener('change', (e) => {
    if (e.target.value === 'reverse') { st.reverse = !st.reverse; sync(); return; }
    st.reverse = false;
    st.sort = e.target.value; st.explicitSort = st.sort!=='match'; if (!st.explicitSort) st.sort=state.settings?.default_library_sort || 'recent'; sync(); });
  const setView = (v) => {
    st.view = v;
    $$('[data-view]', view).forEach((x) => x.classList.toggle('on', x.dataset.view === v));
    const tb = $('#lib-view-t');
    tb.innerHTML = icon(v === 'grid' ? 'list' : 'grid');
    tb.setAttribute('aria-label', v === 'grid' ? 'Show as a list' : 'Show as covers');
    sync();
    if (state.settings?.library_view !== st.view) saveSettings({ library_view: st.view }).catch(() => {}); // remembered on every device
  };
  $$('[data-view]', view).forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $('#lib-view-t').addEventListener('click', () => setView(st.view === 'grid' ? 'list' : 'grid'));
  // your library and IGDB as you type, where it was played and the hours played before (when.js)
  const addGame = () => addGameModal().catch(fail);
  $('#lib-add').addEventListener('click', addGame);
  // the + adds play, as everywhere; a game alone (wishlist, backlog) is one tap further, in the sheet
  const addPlay = () => addPlaySheet();
  $('#lib-play').addEventListener('click', addPlay);
  $('#fab-add').addEventListener('click', addPlay);
  const io = new IntersectionObserver((es) => { if (es.at(-1).isIntersecting && !stale()) more(); }, { rootMargin: '800px' });
  const rows = shelving = shelves();
  const sight = inSight();
  const shelfBox = $('#lib-shelves');
  // shelves above the screen keep the height they had, so the games needn't wait for them
  const shelved = sight && back.y > back.top;
  if (shelved) Object.assign(shelfBox.style, { height: `${back.shelves}px`, overflow: 'clip' });
  // the whole library is counted already: said at once, the line doesn't push the page down when the games come
  if (plain() && platforms.games_played && !platforms.hidden_games && !platforms.excluded_minutes) {
    $('#lib-count').textContent = `${plural(playedFilter() ? platforms.games_played : platforms.games, 'game')} · ${fmtMin(platforms.total_minutes, { precise: true })} total`;
  }
  await load(back?.rows, sight);
  if (back && !shelved) await rows;
  // Once the page is at its place (it begins at the top, where every gap would be near):
  if (sight) setTimeout(async () => {
    await rows.catch(() => {});
    if (stale()) return;
    if (shelved) {
      const y = box.getBoundingClientRect().top;
      Object.assign(shelfBox.style, { height: '', overflow: '' });
      const moved = box.getBoundingClientRect().top - y;
      if (moved) window.scrollBy(0, moved);
    }
    for (const gap of gaps()) near.observe(gap);
  }, 300);
  if (place) {
    const my = seq;
    // Late shelves change the position of everything below them. Never take
    // focus back if the person started a new search while they were arriving.
    rows.then(() => requestAnimationFrame(() => {
      if (stale() || seq !== my || my !== 1 || (view.contains(document.activeElement) && document.activeElement !== view && document.activeElement !== view.querySelector('h1'))) return;
      const target = [...view.querySelectorAll('.shelf-tile, #lib-items a[data-link]')].find((a) =>
        a.getAttribute('href') === place.href && a.closest('[data-shelf]')?.dataset.shelf === place.shelf);
      if (!target && back) return; // (gone from this list: your place in it is enough)
      const item = target || box.querySelector('a,button');
      if (!item) return;
      item.focus({ preventScroll: true });
      // the page is where you left it: only a row of covers has to be brought to the one you opened
      const { top, bottom } = item.getBoundingClientRect();
      const y = window.scrollY;
      item.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      if (bottom > 0 && top < window.innerHeight) window.scrollTo({ top: y, behavior: 'instant' });
    }));
  }
}
