import { api, esc, icon, modal, toast, state, plat, CONSOLE_NAMES, sessionGuard, fmtMin } from '../app.js';
import { thumb, watchThumbs } from './capture-thumbs.js';
import { DEVICE } from '../device.js';

const reason = { copiedName:'Possible file copy · check the number', steam:'Steam app ID', filename:'Game name in filename', session:'You were playing it',
  tracked:'Played around then', beside:'Taken close to others of this game', near:'Played close to this time', similar:'Similar name · check the title',
  estimate:'Estimated playtime', day:'Played that day' };
const when = ms => new Date(ms).toLocaleString(undefined, {dateStyle:'medium',timeStyle:'short'});
const day = ms => new Date(ms).toLocaleDateString(undefined, {dateStyle:'medium'});
const clock = ms => new Date(ms).toLocaleTimeString(undefined, {timeStyle:'short'});
const monthOf = ms => new Date(ms).toLocaleDateString(undefined, {month:'long',year:'numeric'});
const media = item => '/api/v1/captures/media/' + encodeURIComponent(item.id);
// The original console and a network import can have identical game titles.
const systems = g => g.systems.map(s => s === 'psn' ? 'PlayStation Network (PSN)'
  : s === 'PlayStation' ? CONSOLE_NAMES.ps1 : plat(s).label || s).join(' · ');
const searchKey = text => text.replace(/[\u3000\uff01-\uffef]+/gu,part=>part.normalize('NFKC')).normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu,'$1').normalize('NFC')
  .replace(/['’\u2122\u00ae\u00a9]/gu,'').toLowerCase().replaceAll('ß','ss').replaceAll('ς','σ').replace(/[^\p{L}\p{M}\p{N}+]+/gu,' ').trim();
// Where it was played, under a title: a game added by hand with no console named has nothing to say here.
const played = g => g.systems.some(s => s !== 'manual') ? systems(g) : '';
// Files of a kind no browser shows are left out of the list: said plainly, with the kinds, so nobody looks for them.
const leftOut = kinds => {
  if (!Array.isArray(kinds) || !kinds.length) return '';
  const n = kinds.reduce((a,k) => a + k.count, 0);
  return `<p role="status">${n} ${n === 1 ? 'file isn’t' : 'files aren’t'} listed: a browser can’t show ${esc(kinds.slice(0,6).map(k => `${k.ext} (${k.count})`).join(', '))}. MP4, WebM, MOV, PNG, JPEG, WebP, AVIF and GIF are shown.</p>`;
};
const label = g => esc(g.title) + (g.systems.length ? ` <small>${esc(systems(g))}</small>` : '');
// (for a browser: whoever has them in Photos has nothing to set up on the server)
const inPhotos = '<p><b>Are they in Photos on your iPhone or iPad?</b> Then you don’t need a folder. Open Captures in the Vestigo app on that device and choose an album. The pictures and their games stay on it.</p>';
export const setup = `<div class="card capture-setup"><h2>Your screenshots and clips, sorted by game</h2>
  ${inPhotos}
  <p>Keep them in a folder on your server and they show up here and on each game’s page. Anyone who can open this library can see them, so use a folder with nothing else in it.</p>
  <h3>Connect the folder</h3>
  <ul><li><strong>Unraid</strong> · In Advanced View, set Game captures to your folder. Keep it read-only and set Captures folder to <code>/captures</code>.</li>
  <li><strong>Docker</strong> · Mount that folder read-only at <code>/captures</code> and set <code>VESTIGO_CAPTURES_DIR</code> to <code>/captures</code>.</li>
  <li><strong>Node</strong> · Set <code>VESTIGO_CAPTURES_DIR</code> to the full path of your folder.</li></ul>
  <p>Then restart Vestigo and press Check again. Your files stay where they are.</p>
  <p>A file named after its game, such as <code>Hades.png</code>, is matched for you, and so are Xbox’s own files. For Steam, copy the whole <code>remote</code> folder from its screenshots. For anything else you say which game it shows.</p>
  <button class="btn" data-refresh>Check again</button></div>`;

export async function captures(view, stale) {
  if (state.runtime === 'ios') return;
  // app.js loads the page registry before it initializes the console list.
  // Build the search index only when the user opens this page.
  const nicknames = new Map(Object.entries(CONSOLE_NAMES).map(([id,title])=>[searchKey(title),id]));
  nicknames.set('playstation','ps1');
  function gameTerms(game) {
    const names = game.systems.map(s => nicknames.get(searchKey(s)) || '');
    return searchKey([game.title,...(game.aliases||[]),systems(game),...game.systems,...names].join(' '));
  }
  // The native album and the server mount are independent. Opening the
  // chooser must not list files or load thumbnails from the server.
  const phone = window.vestigoApp?.mode === 'server' && window.vestigoApp?.captureAlbum === true;
  const queryGame = Number(new URLSearchParams(location.search).get('game'));
  // (a capture a game page linked to: opened once, when the folder has been read)
  let wanted = new URLSearchParams(location.search).get('open');
  const activeSession = sessionGuard();
  const picks = new Set();
  let revision = 0;
  const closeButton = phone ? '<button type="button" class="btn ghost" data-folder-close>Close server folder</button>' : '';
  // (Settings › Captures links straight to the games, or to what still needs one)
  const asked = ['games','review'].find(k => k === new URLSearchParams(location.search).get('show'));
  let data, games, filter = queryGame ? 'game' : asked || 'all', album = queryGame, limit = 60, busy = false;
  // (the Games tab: what is typed in its box, and its order)
  let find = '', order = 'new', everyGuess = false;
  view.innerHTML = `<div class="page-h"><h1>Captures</h1></div>
    ${phone ? `<section class="card capture-setup"><h2>This ${DEVICE}</h2>
      <p>Keep your games on the server and use a Photos album on this ${DEVICE}. No folder setup or uploads.</p>
      <div data-capture-source></div></section>` : ''}
    <section class="capture-server">
    <div class="capture-bar"><h2>Server folder</h2><span data-count role="status"></span></div>
    <div data-folder aria-live="polite"></div></section>`;
  const folder = view.querySelector('[data-folder]');
  const count = view.querySelector('[data-count]');
  // The native album and server files have distinct privacy boundaries.
  // Forget pending selections, metadata and late replies when leaving the folder.
  function hideFolder() {
    ++revision;
    data = games = undefined;
    picks.clear();
    filter = queryGame ? 'game' : 'all';
    album = queryGame;
    wanted = null;
    clips?.disconnect();
    stills?.();
    busy = false;
    count.textContent = '';
    folder.innerHTML = `<p>Screenshots and clips in a folder on your server. Anyone who can open your library can see them. This is separate from your ${DEVICE} album.</p>
      <button class="btn ghost" data-folder-open>Open server folder</button>`;
  }
  /** On a phone whose server has no folder: its own album needs none, so nothing here reads as missing. */
  function noFolder() {
    count.textContent = 'Optional';
    folder.innerHTML = `<p>You don’t need this for the album on this ${DEVICE}. It is for screenshots and clips that are already on your server, to see them in any browser.</p>
      <details><summary>Set up a server folder</summary>${setup.replace(inPhotos,'')}</details>`;
  }
  async function askFolder() {
    const ticket = revision;
    const known = await api('/captures/folder', {live:true}).catch(() => null);
    if (known?.configured === false && ticket === revision && !stale() && activeSession()) noFolder();
  }
  async function load(refresh) {
    const ticket = ++revision;
    picks.clear();
    limit = 60;
    count.textContent = '';
    data = games = undefined;
    folder.innerHTML = closeButton + '<p>Checking the server folder…</p>';
    try {
      const response = await api('/captures' + (refresh ? '?refresh=1' : ''), {live:true,opening:true});
      if (ticket !== revision || stale() || !activeSession()) return;
      if (response?.configured === false) {
        if (phone) noFolder(); else folder.innerHTML = setup;
        return;
      }
      if (!response?.configured || !Array.isArray(response.games) || !Array.isArray(response.items)) {
        throw new Error('Couldn’t read your server folder. Try again.');
      }
      data = response;
      games = new Map(data.games.map(g => [g.id,g]));
      if (!games.has(album) && filter === 'game') filter = 'all';
      draw();
      const linked = wanted && data.items.find(f => f.id === wanted);
      wanted = null;
      if (linked) look(linked, shown().includes(linked) ? shown() : [linked]);
    } catch (e) {
      if (ticket !== revision || stale() || !activeSession()) return;
      folder.innerHTML = closeButton + `<p role="alert">${esc(e.message)}</p><button class="btn" data-refresh>Try again</button>`;
    }
  }
  /**
   * An answer can settle the captures taken close to it: the list is asked for once more, quietly, when
   * one within two hours still has no game. Your place, tab and selection stay.
   */
  async function lookAgain(items, reset) {
    const near = f => !f.manual && !f.dismissed && !f.hidden && f.timeSource === 'filename' && items.some(i => i !== f && i.timeSource === 'filename' && Math.abs(i.time - f.time) <= 7200000);
    if (!reset && !data.items.some(near)) return;
    const ticket = revision, before = data;
    const fresh = await api('/captures?again=1', {live:true}).catch(() => null);
    if (ticket !== revision || stale() || !activeSession() || data !== before || busy || !Array.isArray(fresh?.items) || !Array.isArray(fresh.games)) return;
    if (document.querySelector('.overlay:not(.closing)')) return; // (another one is being answered: its versions are the old list's)
    data = fresh;
    games = new Map(data.games.map(g => [g.id,g]));
    for (const id of picks) if (!data.items.some(f => f.id === id)) picks.delete(id);
    draw();
  }
  /** How many years ago the day of the year nearest to today was: on December 30, January 1 is two days off, not a year. */
  const yearsAgo = d => Math.round((new Date().setHours(12, 0, 0, 0) - d) / 31556952000);
  /** The pictures of this day of the year in earlier years, else of the days around it. */
  function memories() {
    const now = new Date(), year = now.getFullYear();
    const near = days => data.items.filter(f => {
      const d = new Date(f.time);
      if (f.dismissed || f.hidden) return false;
      if (!days) return d.getFullYear() < year && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
      const past = yearsAgo(d), here = new Date(year - past, now.getMonth(), now.getDate(), 12);
      return past > 0 && Math.abs(d - here) <= (days + 0.5) * 86400000;
    });
    const today = near(0);
    return today.length ? {title:'On this day', items:today} : {title:'This week in earlier years', items:near(3)};
  }
  const shot = f => f.video
    ? `<span class="capture-shot"><video muted playsinline preload="none" tabindex="-1" data-clip="${media(f)}"></video><span class="capture-video">${icon('play')} Clip</span></span>`
    : `<span class="capture-shot">${thumb(f.id)}</span>`;
  function tile(f) {
    const game = games.get(f.assigned);
    return `<article class="card"><button type="button" data-open="${f.id}">${shot(f)}
      <strong>${game ? esc(game.title) : f.dismissed ? 'No game' : f.hidden ? 'From a hidden game' : games.has(f.likely) ? 'Maybe ' + esc(games.get(f.likely).title) : 'Needs review'}</strong>
      ${game && played(game) ? `<small>${esc(played(game))}</small>` : ''}<small title="${esc(f.name)}">${game ? esc(day(f.time)) : esc(f.name)}</small></button>
      <label><input type="checkbox" data-pick="${f.id}" aria-label="Select ${esc(f.name)}" ${picks.has(f.id)?'checked':''}> Select</label>
    </article>`;
  }
  const unsorted = f => !f.assigned && !f.dismissed && !f.hidden;
  /** What still needs a game and probably has one, by that game, most captures first. */
  function guesses() {
    const by = new Map();
    for (const f of data.items) {
      if (!unsorted(f) || !games.has(f.likely)) continue;
      if (!by.has(f.likely)) by.set(f.likely, []);
      by.get(f.likely).push(f);
    }
    return [...by].sort((a,b) => b[1].length - a[1].length || games.get(a[0]).title.localeCompare(games.get(b[0]).title));
  }
  /**
   * Captures without a likely game that were taken together, at most an hour from one to the next: one
   * answer does for all of them. Newest first. Only times from file names: a copy gives a whole folder one date.
   */
  function sittings() {
    const groups = [];
    for (const f of data.items) {
      if (!unsorted(f) || games.has(f.likely) || f.timeSource !== 'filename') continue;
      const last = groups.at(-1);
      if (last && last.at(-1).time - f.time <= 3600000) last.push(f); else groups.push([f]);
    }
    return groups.filter(g => g.length > 1);
  }
  const together = files => {
    const from = files.at(-1).time;
    return `<span class="whole">${esc(day(from))}</span> · <span class="whole">${esc(clock(from))}</span>`;
  };
  /** The captures on screen, in the order the viewer steps through them. */
  function shown() {
    const review = data.items.filter(unsorted);
    return filter === 'game' ? data.items.filter(f => f.assigned === album ||
      (unsorted(f) && f.suggestions.some(s => s.id === album))) : filter === 'review' ? review : data.items;
  }
  const n = count => count.toLocaleString();
  /** What is matched, by game, the game with the newest capture first. */
  function sorted() {
    const albums = new Map();
    for (const f of data.items) {
      if (!games.has(f.assigned)) continue;
      if (!albums.has(f.assigned)) albums.set(f.assigned, []);
      albums.get(f.assigned).push(f);
    }
    return albums;
  }
  /** The games with captures that the box asks for, in the chosen order. */
  function albumRows(albums) {
    const words = searchKey(find).split(' ');
    const rows = [...albums].filter(([id]) => words.every(w => gameTerms(games.get(id)).includes(w)));
    if (order === 'most') rows.sort((a,b) => b[1].length - a[1].length || b[1][0].time - a[1][0].time);
    if (order === 'name') rows.sort((a,b) => games.get(a[0]).title.localeCompare(games.get(b[0]).title) || a[0] - b[0]);
    return rows;
  }
  function albumGrid(albums, tools) {
    const rows = tools ? albumRows(albums) : [...albums];
    return `<div class="capture-grid capture-albums">${rows.slice(0,limit).map(([id,files]) => {
      const game = games.get(id), stills = files.filter(f => !f.video).slice(0,4);
      return `<article class="card"><button type="button" data-album="${id}">
        <span class="capture-mosaic" data-n="${stills.length}">${stills.map(f => thumb(f.id)).join('')
          || `<span class="capture-video">${icon('play')} ${files.length === 1 ? 'Clip' : 'Clips'}</span>`}</span>
        <strong>${esc(game.title)}</strong>${played(game) ? `<small>${esc(played(game))}</small>` : ''}
        <small><span class="whole">${n(files.length)} ${files.length === 1 ? 'capture' : 'captures'}</span> · <span class="whole">${esc(day(files[0].time))}</span></small></button></article>`;
    }).join('')}</div>${rows.length > limit ? '<button class="btn" data-more>Show more</button>' : ''}${albums.size && !rows.length ? '<p>No captures of a game by that name.</p>' : ''}`;
  }
  function draw() {
    const review = data.items.filter(unsorted);
    if (filter === 'game' && !games.has(album)) filter = 'all';
    const list = shown();
    const albums = sorted();
    count.textContent = `${n(data.items.length)} total · ${n(albums.size)} ${albums.size === 1 ? 'game' : 'games'} · ${n(review.length)} to review`;
    const tab = (key,text) => `<button class="btn ${key === filter ? 'primary':'ghost'}" aria-pressed="${key === filter}" data-filter="${key}">${esc(text)}</button>`;
    const memory = filter === 'all' ? memories() : {items:[]};
    const years = f => { const n = yearsAgo(new Date(f.time)); return n === 1 ? 'A year ago' : n + ' years ago'; };
    let body;
    if (filter === 'games') {
      // (a box and an order once the games no longer fit a screen or two)
      const tools = albums.size > 8 ? `<div class="capture-bar capture-find"><input class="input" type="search" data-find aria-label="Find a game" placeholder="Find a game" value="${esc(find)}">
        <select class="input" data-order aria-label="Order">${[['new','Newest first'],['most','Most captures'],['name','A to Z']].map(([k,t]) => `<option value="${k}" ${k === order ? 'selected' : ''}>${t}</option>`).join('')}</select></div>` : '';
      body = `${tools}<div data-albums>${albumGrid(albums, !!tools)}</div>${!albums.size ? '<p>No captures are matched to a game yet. Open Review to match them.</p>' : ''}`;
    } else {
      // newest first, a heading where the month changes
      let month = null;
      const parts = [];
      for (const f of list.slice(0,limit)) {
        const m = monthOf(f.time);
        if (m !== month) { if (month !== null) parts.push('</div>'); parts.push(`<h3 class="capture-month">${esc(m)}</h3><div class="capture-grid">`); month = m; }
        parts.push(tile(f));
      }
      if (month !== null) parts.push('</div>');
      body = parts.join('');
    }
    const maybe = filter === 'review' ? guesses() : [], sits = filter === 'review' ? sittings() : [];
    folder.innerHTML = closeButton + `<p>Captures are matched to your games by their file names and when you were playing. Open the ones under Review to say which game they show. Your files and playtime stay as they are.</p>
      ${data.partial || data.skipped ? '<p role="status">Some files were skipped. Check access or choose a smaller folder.</p>':''}
      ${leftOut(data.unsupported)}
      ${data.historyPartial ? '<p>Time suggestions use the latest 50,000 play records.</p>':''}
      ${memory.items.length ? `<section class="capture-memory" aria-label="${esc(memory.title)}"><h3>${esc(memory.title)}</h3>
        <div class="capture-strip">${memory.items.slice(0,12).map(f => `<button type="button" data-open="${f.id}" data-from="memory">${shot(f)}
          <strong>${esc(years(f))}</strong><small>${esc(games.get(f.assigned)?.title || day(f.time))}</small></button>`).join('')}</div></section>` : ''}
      <div class="capture-bar">${tab('all','All')}${tab('games','Games ('+n(albums.size)+')')}${tab('review','Review ('+n(review.length)+')')}
      ${games.has(album) ? tab('game',[games.get(album).title,played(games.get(album))].filter(Boolean).join(' · ')):''}
      <button class="btn ghost" data-refresh>Refresh</button></div>
      <div class="capture-bar capture-batch" hidden><button class="btn primary" data-batch></button>
      <button class="btn" data-clear>Clear</button></div>
      ${maybe.length ? `<section class="card capture-guesses" aria-label="Probable games"><h3>Probably these games</h3>
        <p>Going by the name or the time. Check a group, then give it its game in one go.</p>
        <div class="capture-bar">${maybe.slice(0,everyGuess ? 60 : 6).map(([id,files]) => `<button type="button" class="btn" data-guess="${id}">${esc(games.get(id).title)} · ${n(files.length)}</button>`).join('')}
        ${!everyGuess && maybe.length > 6 ? `<button type="button" class="btn ghost" data-every-guess>${n(maybe.length - 6)} more</button>` : ''}</div></section>` : ''}
      ${sits.length ? `<section class="card capture-guesses" aria-label="Taken together"><h3>Taken together</h3>
        <p>Captures taken around the same time are often of one game. Choose it once for all of them.</p>
        <div class="capture-bar">${sits.slice(0,6).map(files => `<button type="button" class="btn" data-sitting="${files[0].id}"><span>${together(files)} · <span class="whole">${n(files.length)} captures</span></span></button>`).join('')}</div>
        ${sits.length > 6 ? `<p>${n(sits.length - 6)} more come up as you go.</p>` : ''}</section>` : ''}
      ${!data.games.length ? '<p>Add or sync a game before matching your captures.</p>':''}
      ${body}
      ${filter !== 'games' && !list.length ? `<p>${!data.items.length ? 'No supported files here yet. Add JPG, PNG, WebP, MP4, MOV, M4V or WebM files to the folder and refresh.' :
        filter === 'review' ? 'All caught up. Open any capture to change its game.' : 'No matches yet. Open All to assign a capture to this game.'}</p>`:''}
      ${filter !== 'games' && limit < list.length ? '<button class="btn" data-more>Show more</button>':''}`;
    updateSelection();
    watchClips();
  }
  // A clip shows its first frame once it scrolls into view: nothing of it is asked for before.
  let clips = null, stills = null;
  function watchClips() {
    clips?.disconnect();
    stills?.();
    stills = watchThumbs(folder);
    if (typeof IntersectionObserver !== 'function') return;
    clips = new IntersectionObserver(seen => {
      for (const e of seen) {
        if (!e.isIntersecting) continue;
        clips.unobserve(e.target);
        e.target.preload = 'metadata';
        e.target.src = e.target.dataset.clip + '#t=0.1';
      }
    }, {rootMargin:'200px'});
    folder.querySelectorAll('video[data-clip]').forEach(v => clips.observe(v));
  }
  /** One capture at a time, as large as the window allows, with the ones beside it a key or a swipe away. */
  function look(first, list) {
    if (!activeSession()) return;
    const ticket = revision;
    let at = Math.max(0, list.indexOf(first));
    modal({title:'Capture', wide:true, cls:'capture-viewer',
      body:`<div class="capture-view"><div class="capture-frame"><div class="capture-stage" data-stage></div>
        <button type="button" class="btn icon capture-step" data-step="-1" aria-label="Previous capture">${icon('chevR')}</button>
        <button type="button" class="btn icon capture-step" data-step="1" aria-label="Next capture">${icon('chevR')}</button></div>
        <div class="capture-info" data-info aria-live="polite"></div></div>`,
      onMount(el,close) {
        const stage = el.querySelector('[data-stage]'), info = el.querySelector('[data-info]');
        const alive = () => ticket === revision && !stale() && activeSession() && el.isConnected !== false;
        // A clip is let go of when another capture takes its place or the viewer closes: a player left
        // to the browser's tidying keeps its connection and decoder, and WebKit then stalls the next clip.
        const quiet = () => { const v = stage.querySelector('video'); if (v) { v.dataset.gone = '1'; v.pause(); v.removeAttribute('src'); v.load(); } };
        const sheet = el.closest('.overlay') || el;
        const gone = new MutationObserver(() => { if (!sheet.isConnected || sheet.classList.contains('closing')) { quiet(); gone.disconnect(); } });
        gone.observe(sheet, { attributes: true, attributeFilter: ['class'] });
        if (sheet.parentNode) gone.observe(sheet.parentNode, { childList: true });
        function show() {
          quiet();
          const f = list[at], game = games.get(f.assigned);
          const sitting = f.suggestions.find(s => s.id === f.assigned && s.reason === 'session' && s.start);
          stage.innerHTML = f.video ? `<video controls playsinline preload="metadata" src="${media(f)}"></video>` : `<img alt="${esc(f.name)}" src="${media(f)}">`;
          info.innerHTML = `<div class="capture-what">${game ? `<a href="/game/${game.id}" data-link><strong>${esc(game.title)}</strong></a>${played(game) ? `<small>${esc(played(game))}</small>` : ''}`
              : `<strong>${f.dismissed ? 'No game' : f.hidden ? 'From a hidden game' : games.has(f.likely) ? 'Maybe ' + esc(games.get(f.likely).title) : 'Needs review'}</strong>`}
            <small>${esc(when(f.time))}${f.timeSource === 'filename' ? '' : ' · file date'}${sitting ? ` · during a ${esc(fmtMin((sitting.end - sitting.start) / 60000))} session` : ''}</small>
            <small>${esc(f.name)} · ${at + 1} of ${list.length}</small></div>
            <div class="capture-bar"><button type="button" class="btn ${game ? 'ghost' : 'primary'}" data-change>${game ? 'Change game' : 'Choose game'}</button>
            <a class="btn ghost" href="${media(f)}" download="${esc(f.name)}">${icon('download')}Save</a></div>`;
          el.querySelectorAll('[data-step]').forEach(b => { b.disabled = list.length < 2; });
        }
        function step(by) {
          if (list.length < 2) return;
          at = (at + by + list.length) % list.length;
          show();
        }
        stage.addEventListener('error', e => {
          if (!e.target.matches?.('img, video') || e.target.dataset.gone) return;
          stage.innerHTML = `<p class="capture-unshown" role="status">This browser can’t show this ${e.target.matches('video') ? 'clip' : 'picture'}. Save it to open it in another app.</p>`;
        }, true);
        const keys = e => {
          if (!alive()) { document.removeEventListener('keydown', keys); return; }
          if (e.target.closest?.('video,input,textarea,select') || e.altKey || e.ctrlKey || e.metaKey) return;
          if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1);
        };
        document.addEventListener('keydown', keys);
        // (on the whole frame: a swipe that starts on an arrow counts too)
        let down = null;
        const frame = el.querySelector('.capture-frame');
        frame.addEventListener('pointerdown', e => { down = e.target.closest('video') ? null : {x:e.clientX, y:e.clientY}; });
        frame.addEventListener('pointercancel', () => { down = null; });
        frame.addEventListener('pointerup', e => {
          if (!down) return;
          const dx = e.clientX - down.x, dy = e.clientY - down.y;
          down = null;
          if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
        });
        el.addEventListener('click', e => {
          if (!alive()) { close(); return; }
          const by = e.target.closest('[data-step]');
          if (by) { step(Number(by.dataset.step)); return; }
          if (e.target.closest('a[data-link]')) { document.removeEventListener('keydown', keys); close(); return; }
          if (e.target.closest('[data-change]')) { document.removeEventListener('keydown', keys); close(); open([list[at]]); }
        });
        show();
      },
    });
  }
  function updateSelection() {
    folder.querySelector('.capture-batch').hidden = picks.size === 0;
    folder.querySelector('[data-batch]').textContent = 'Choose a game for ' + picks.size;
  }
  function open(items) {
    if (!items.length || !activeSession()) return;
    const ticket = revision;
    const currentReview = () => ticket === revision && !stale() && activeSession();
    const one = items.length === 1 ? items[0] : null;
    const current = games.get(one?.assigned);
    const choice = (game, detail, why = '') => `<button class="item capture-choice${why}" data-game="${game.id}">
      <strong>${label(game)}</strong><span>${esc(detail)}</span></button>`;
    const shared = !one && games.get(items[0].likely) && items.every(f => unsorted(f) && f.likely === items[0].likely) ? games.get(items[0].likely) : null;
    // (a mixed selection can hold captures that have a game: then nothing is offered for all of them)
    const common = one || shared || !items.every(unsorted) ? [] : [...items.reduce((all,f) => {
      for (const s of f.suggestions) if (games.has(s.id)) all.set(s.id, (all.get(s.id) || 0) + 1);
      return all;
    }, new Map())].sort((a,b) => b[1] - a[1]).slice(0,5);
    const hints = one?.suggestions.filter(s => games.has(s.id) && s.id !== current?.id) || [];
    // a moment is one time, a session two
    const at = t => when(t).replaceAll(' ', '\u00a0'); // (a date stays on one line)
    const span = s => !s.start || s.reason === 'day' ? '' : ' · ' + at(s.start) + (s.end > s.start ? ' – ' + at(s.end) : '');
    modal({title:one ? 'Which game is this?' : 'Which game are these '+items.length+' captures from?',wide:true,
      body:`<div class="capture-detail">${one ? `${one.video ?
        `<video controls playsinline preload="metadata" src="${media(one)}"></video>` :
        `<img alt="${esc(one.name)}" src="${media(one)}">`}
        <strong>${esc(one.name)}</strong>
        <p>${one.timeSource === 'filename' ? 'Time from the file’s name' : 'Time the file was last saved, which may not be when it was taken'} · ${esc(when(one.time))}</p>
        ${current ? `<p>${one.manual ? 'You chose' : 'Matched automatically'} · <a href="/game/${current.id}" data-link>${label(current)}</a></p>` : ''}
        ${hints.length ? '<h3>Is this the game?</h3>' : ''}
        ${hints.map(s => choice(games.get(s.id), 'Confirm · ' + reason[s.reason] + span(s), ' why')).join('')}` :
          `<div class="capture-strip">${items.slice(0,60).map(f => `<span title="${esc(f.name)}">${shot(f)}<small>${esc(when(f.time))}</small></span>`).join('')}</div>
          ${items.length > 60 ? `<p>The first 60 of ${items.length} are shown.</p>` : ''}
          ${shared ? `<h3>Are these all from this game?</h3>${choice(shared,'Yes, all '+items.length)}` : ''}
          ${common.length ? `<h3>Is it one of these?</h3>${common.map(([id,fits]) => choice(games.get(id), `Fits ${fits === items.length ? 'all' : `${fits} of ${items.length}`} · choose for all`, ' why')).join('')}` : ''}
          ${items.every(unsorted) ? '' : '<p>This changes the game for every selected item, including previous matches.</p>'}`}
        <label>Choose a game<input class="input" type="search" placeholder="Title or platform, e.g. GoldenEye N64" data-search></label>
        <div data-results></div>
        <div class="capture-bar"><button class="btn ghost" data-unlink>Not from a game</button>
        ${items.some(f => f.manual) ? '<button class="btn ghost" data-reset>Restore automatic matching</button>' : ''}</div>
        <p role="alert" data-error></p>
        <button type="button" class="btn primary" data-reload-review hidden>Refresh folder</button></div>`,
      onMount(el,close) {
        if (!one) { watchThumbs(el); el.querySelectorAll('video[data-clip]').forEach(v => clips?.observe(v)); }
        const input = el.querySelector('[data-search]');
        const results = el.querySelector('[data-results]');
        const index = [...data.games].sort((a,b) => Number(b.id===queryGame)-Number(a.id===queryGame)
          || a.title.localeCompare(b.title) || a.id-b.id).map(game=>({game,terms:gameTerms(game)}));
        const reload = el.querySelector('[data-reload-review]');
        let needsRefresh = false;
        let shown = 25;
        function search() {
          const words = searchKey(input.value).split(' ');
          const found = index.filter(row=>words.every(word=>row.terms.includes(word)));
          results.innerHTML = found.slice(0,shown).map(row => choice(row.game,'Choose')).join('') ||
            '<p>No games found. Try another title or platform.</p>';
          if (found.length>shown) results.insertAdjacentHTML('beforeend',
            `<button class="btn ghost" type="button" data-more-games>Show more games (${shown} of ${found.length})</button>`);
        }
        input.addEventListener('input',()=>{ shown=25; search(); });
        search();
        el.addEventListener('click',async e=>{
          if (!currentReview()) { close(); return; }
          if (needsRefresh) {
            if (e.target.closest('[data-reload-review]')) { close(); await load(true); }
            return;
          }
          if (e.target.closest('[data-more-games]')) { shown+=25; search(); return; }
          if (e.target.closest('a[data-link]')) { close(); return; }
          const btn = e.target.closest('[data-game],[data-unlink],[data-reset]');
          if (!btn || busy || stale()) return;
          const game = games.get(Number(btn.dataset.game));
          if ('game' in btn.dataset && !game) {
            el.querySelector('[data-error]').textContent = 'This game is unavailable. Refresh the folder to update your games.';
            return;
          }
          const reset = btn.hasAttribute('data-reset');
          busy = true;
          const previousCount = count.textContent;
          count.textContent = 'Saving the shared match… Closing the folder won’t cancel this save.';
          el.querySelector('[data-error]').textContent = 'Saving to the server…';
          try {
            const saved = await api('/captures/assign',{method:'POST',opening:true,body:{
              ids:items.map(f=>f.id), versions:items.map(f=>f.version), game:game || null, reset,
            }});
            if (!currentReview()) return;
            if (!saved?.ok || !Array.isArray(saved.versions) || saved.versions.length!==items.length) {
              throw new Error('Couldn’t confirm the save. Close this review and refresh before trying again.');
            }
            for (const [i,f] of items.entries()) {
              f.version = saved.versions[i];
              f.manual = !reset;
              f.dismissed = !reset && !game; if (!reset) f.hidden = false;
              f.assigned = reset ? f.automatic : game?.id || null;
            }
            picks.clear(); close(); draw();
            lookAgain(items, reset);
            toast(game ? 'Matched to '+game.title : reset ? 'Matched automatically again' : 'Kept without a game');
          } catch (err) {
            if (currentReview()) {
              count.textContent = previousCount;
              const message = err.offline ? 'Couldn’t confirm the save. Reconnect and refresh the folder before trying again.' : err.message;
              if (el.isConnected === false || el.closest?.('.overlay.closing')) toast(message,{bad:true});
              else {
                el.querySelector('[data-error]').textContent = message;
                if (err.status===409 || err.status===404) {
                  needsRefresh = true;
                  input.disabled = true;
                  el.querySelectorAll?.('[data-game],[data-reset],[data-unlink],[data-more-games]').forEach(b=>{ b.disabled=true; });
                  reload.hidden = false;
                  reload.focus?.();
                }
              }
            }
          } finally { if (ticket === revision) busy = false; }
        });
      },
    });
  }
  // A picture or clip this browser can't draw says so: a blank tile would look like a fault of the file.
  folder.addEventListener('error', e => {
    const shot = e.target.matches?.('img, video') && e.target.closest('.capture-shot');
    if (shot) shot.dataset.unshown = e.target.matches('video') ? 'clip' : 'picture';
  }, true);
  folder.addEventListener('input',e=>{
    if (!('find' in e.target.dataset) || !data || stale()) return;
    find = e.target.value;
    limit = 60;
    // only the games below: the box keeps its focus and a word half typed
    folder.querySelector('[data-albums]').innerHTML = albumGrid(sorted(), true);
    watchClips();
  });
  folder.addEventListener('change',e=>{
    if ('order' in e.target.dataset && data) { order = e.target.value; limit = 60; draw(); folder.querySelector('[data-order]')?.focus(); return; }
    const id = e.target.dataset.pick;
    if (!id || !data || stale() || !activeSession()) return;
    if (busy) { e.target.checked = picks.has(id); return; }
    if (e.target.checked && picks.size >= 500) { e.target.checked = false; toast('Choose up to 500 at a time.'); return; }
    if (e.target.checked) picks.add(id); else picks.delete(id);
    updateSelection();
  });
  folder.addEventListener('click',e=>{
    const btn = e.target.closest('button');
    if (!btn || stale() || !activeSession()) return;
    const attr = btn.dataset;
    if (phone && 'folderClose' in attr) { hideFolder(); return; }
    if (busy) return;
    if ('folderOpen' in attr) return load(false);
    if ('refresh' in attr) return load(true);
    if (!data) return;
    if (attr.open) {
      const f = data.items.find(f => f.id === attr.open);
      if (!f) return;
      // what still needs a game goes straight to choosing one
      if (unsorted(f)) return open([f]);
      return look(f, attr.from === 'memory' ? memories().items.slice(0,12) : shown());
    }
    if (attr.album) { album = Number(attr.album); filter = 'game'; limit = 60; picks.clear(); draw(); return; }
    if (attr.sitting) return open((sittings().find(g => g[0].id === attr.sitting) || []).slice(0,500));
    if ('everyGuess' in attr) { everyGuess = true; draw(); return; }
    if (attr.guess) return open((guesses().find(([id]) => id === Number(attr.guess))?.[1] || []).slice(0,500));
    if ('batch' in attr) return open(data.items.filter(f=>picks.has(f.id)));
    if (attr.filter) { filter = attr.filter; limit = 60; picks.clear(); }
    else if ('clear' in attr) picks.clear();
    else if ('more' in attr) limit += 60;
    else return;
    draw();
  });
  if (phone) {
    // (a game page already showed these captures: its link opens the folder; the tab alone does not)
    if (queryGame || wanted || asked) await load(false); else { hideFolder(); askFolder(); }
    view.querySelector('[data-capture-source]').addEventListener('click',e=>{
      if (e.target.closest('[data-open-album]')) hideFolder();
    });
    return;
  }
  await load(false);
}
