import { applyBadges, api, navigate, icon, fmtMin, fmtDate, state, plural, esc, gameIdentity } from '../app.js';
import { exactPlaytime } from '../playtext.js';
import { memoryKey, memorySearch } from '../memories.js';
import { reviewArt, tools } from './librarian.js';
import { nativeMenu } from '../nativemenu.js';

export const sections = [
  ['review','Check hours','book','library review scan correct fix wrong game hours playtime time total missing details editions restore points explain'],
  ['duplicates','Duplicates','dupes','match counted twice double hours merge copies duplicate games same game two copies split'],
  ['dates','Date old games','history','improve history dates old games before tracking sessions missing dates unknown year timeline'],
  ['remember','Remember old games','library','played before tracking childhood retro consoles retroachievements igdb nintendo playstation xbox old games remember'],
  ['checkup','Fill in dates and statuses','check','checkup tidy up library health status missing dates suggestions games bulk fix start dates checks'],
  ['fixes','Recent fixes','undo','undo redo recent changes journal mistake revert last fix'],
];

const SYMBOLS = { review: 'book', duplicates: 'square.on.square', dates: 'calendar', remember: 'gamecontroller', checkup: 'checkmark.circle', fixes: 'arrow.uturn.backward' };

// The same routes power the landing page, command palette and section switcher.
export function sectionNav(view, current) {
  const links = sections.map(([slug,title,ic]) => `<a data-link href="/librarian/${slug}"${slug === current ? ' aria-current="page"' : ''}>${icon(ic)}${title}</a>`).join('');
  view.insertAdjacentHTML('afterbegin', `<nav class="lr-nav" aria-label="Tidy up sections">
    <a data-link href="/librarian">${icon('wrench')}Tidy up</a>
    <details><summary>Sections ${icon('chevR')}</summary><div>${links}</div></details></nav>`);
  const menu = view.querySelector('.lr-nav details');
  const summary = menu.querySelector('summary');
  let asked = false; // iOS couldn't show its menu: this press opens the page's own
  summary.addEventListener('click', async e => {
    if (typeof window.vestigoApp?.menu !== 'function' || asked || menu.open) return;
    e.preventDefault();
    const items = sections.map(([id,title]) => ({ id, title, symbol: SYMBOLS[id], on: id === current }));
    const shown = await nativeMenu(summary, items, id => { if (id !== current) navigate('/librarian/' + id); });
    if (shown || !summary.isConnected) return;
    asked = true;
    summary.click();
    asked = false;
  });
  menu.addEventListener('keydown', e => {
    if (e.key === 'Escape') { menu.open = false; menu.querySelector('summary').focus(); }
  });
  menu.addEventListener('focusout', e => { if (e.relatedTarget && !menu.contains(e.relatedTarget)) menu.open = false; });
  view.addEventListener('pointerdown', e => { if (!menu.contains(e.target)) menu.open = false; });
}

// Small, original illustrations. Keep text and numerical cues outside the artwork.
const art = {
  checkup: `<g transform="rotate(8 55 47)"><rect x="22" y="13" width="66" height="74" rx="9" fill="#217663"/><rect x="16" y="7" width="66" height="74" rx="9" fill="#b5f1dd"/><path d="M30 28l5 5 9-12M30 47l5 5 9-12M30 66l5 5 9-12M53 28h16M53 47h16M53 66h16" stroke="#135c50" stroke-width="4" stroke-linecap="round" fill="none"/></g>`,
  duplicates: `<g transform="rotate(-13 46 47)"><rect x="16" y="12" width="51" height="70" rx="8" fill="#31799d"/><rect x="20" y="12" width="47" height="66" rx="7" fill="#78e4e1"/><path d="M29 25h22M29 33h14" stroke="#215d79"/></g>
    <g transform="rotate(12 69 49)"><rect x="48" y="15" width="52" height="70" rx="8" fill="#3468b1"/><rect x="52" y="15" width="48" height="66" rx="7" fill="#a6f6ef"/><path d="M61 23v51" stroke="#62c4cf" stroke-width="2"/><path d="M68 48h21m-7-7 7 7-7 7" stroke="#246b83" fill="none"/></g>`,
  dates: `<g transform="rotate(7 57 50)"><rect x="18" y="21" width="79" height="64" rx="11" fill="#b86b42"/><rect x="18" y="16" width="79" height="64" rx="11" fill="#ffe1b2"/><path d="M18 36V25Q18 16 29 16H86Q97 16 97 27V36" fill="#fc9071"/><path d="M37 10v13M78 10v13" stroke="#ffecce" stroke-width="6"/><path d="M33 48h5m12 0h5m12 0h5M33 62h5m12 0h5" stroke="#d68454" stroke-width="6"/></g><circle cx="86" cy="68" r="20" fill="#6951ac" stroke="#fbc78f"/><path d="M86 56v13l8 4" stroke="#fff1cc" fill="none"/>`,
  remember: `<path d="M59 36C48 8 92 30 84 7" fill="none" stroke="#a19ae3"/><g transform="rotate(-9 60 55)">
    <path d="M15 43Q19 26 39 28L83 28Q101 27 105 45L111 70Q114 96 94 87L78 73H42L24 88Q4 92 9 69Z" fill="#5c429e"/>
    <path d="M15 38Q19 22 39 23L83 23Q101 22 105 40L111 65Q114 91 94 82L78 68H42L24 83Q4 87 9 64Z" fill="#cfc6ff"/>
    <path d="M25 47h22m-11-11v22" stroke="#443175" stroke-width="8"/><circle cx="81" cy="49" r="6" fill="#327d9c"/><circle cx="96" cy="40" r="6" fill="#e45274"/><path d="M55 55h3m5 0h3" stroke="#7461b2"/></g>`,
  fixes: `<g transform="rotate(-9 54 49)"><rect x="24" y="14" width="69" height="74" rx="8" fill="#9a5289"/><rect x="24" y="8" width="69" height="74" rx="8" fill="#ffd2e4"/>
    <path d="M39 25h33M39 39h40M39 53h19" stroke="#c26890" stroke-width="5"/><path d="M66 8v24l7-5 7 5V8" fill="#ee85ae"/></g>
    <circle cx="88" cy="65" r="24" fill="#7c498f"/><path d="M76 61h15a8 8 0 0 1 0 16h-6M82 54l-7 7 7 7" fill="none" stroke="#ffd6e5"/>`,
};
const illustration = slug => slug === 'review' ? reviewArt : `<svg aria-hidden="true" viewBox="0 0 120 96" class="lr-illustration" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">${art[slug]}</svg>`;
const copy = {
  checkup:'See what your platforms already know, and fill in many games at once.',
  review:'Fix wrong hours or see how they add up.',
  duplicates:'Compare copies and spot hours counted twice.',
  dates:'Add dates you remember to improve your charts. You can leave the rest blank.',
  remember:'Pick your systems and rediscover games you played. Dates and hours are optional.',
  fixes:'See what changed. Undo a mistake or put it back.',
};

export async function librarianHome(view, stale) {
  const summary = await api('/librarian/overview').catch(() => null);
  if (stale()) return;
  const info = {};
  const allHidden = !summary?.checked && summary?.hidden > 0;
  const empty = summary && !summary.checked && !allHidden;
  if (summary) {
    const { checked, details, duplicates, dates, date_checks, latest, systems, repairs, optional_dates = 0 } = summary;
    const pending = summary.pending - optional_dates;
    info.review = checked ? (pending ? plural(pending, 'suggestion') + ' to review' : details ? plural(details,'optional detail') : 'All caught up') : allHidden ? 'All games hidden' : 'Start with a game';
    info.duplicates = duplicates ? plural(duplicates,'possible match','possible matches') : 'No matches to check';
    info.dates = date_checks > optional_dates ? plural(date_checks - optional_dates,'date') + ' to check'
      : dates ? fmtMin(dates) + ' already counted' : optional_dates ? plural(optional_dates,'optional date') : 'Add a year or a date';
    info.remember = systems + ' systems';
    info.fixes = repairs ? plural(repairs,'transfer to review','transfers to review') : latest ? 'Last change · ' + fmtDate(latest) : 'Your change history';
    state.badges.dupes = duplicates;
    applyBadges();
  }
  const entry = ([slug,title]) => `<a class="lr-destination lr-${slug}" id="lr-${slug}" href="/librarian/${slug}" data-link aria-labelledby="lb-${slug}" aria-describedby="ld-${slug}${info[slug] ? ` ls-${slug}` : ''}">
    <span class="lr-drawing">${illustration(slug)}</span>
    <div><h2 id="lb-${slug}">${title}</h2><p id="ld-${slug}">${slug === 'review' && empty ? 'Add your first games, or check your library after import.' : slug === 'review' && allHidden ? 'View hidden games or check how your hours add up.' : copy[slug]}</p>
      ${info[slug] ? `<strong id="ls-${slug}">${info[slug]}</strong>` : ''}</div>${icon('chevR','lr-next')}</a>`;
  const saved=state.savedMemory;
  delete state.savedMemory;
  const picks = state.memoryDraft?.picks.size ?? summary?.draft?.picks;
  const maybes=state.memoryLater?.size ?? summary?.draft?.maybes;
  const pending=state.memoryDraft?.writer?.pending || state.memoryDraft?.writer?.error;
  const progress=!!(picks || maybes || summary?.draft?.saved_at);
  const resume=state.memoryDraft?.reopenPicks ? 'draft' : saved && !picks && maybes ? 'maybes' : 'resume';
  const resumeText=picks ? 'Continue with '+plural(picks,'unsaved game') : maybes ? 'Continue with '+plural(maybes,'Maybe') : 'Continue remembering old games';
  const receipt = r=>`<a class="lr-hit" href="/game/${r.id}" data-link><span><b>${esc(r.title)} · ${esc(r.platform)}</b><small>${esc(r.story)} ${esc(r.time)}</small></span>${icon('chevR','ic-inline')}</a>`;
  const [review,dupes,dates,remember,checkup,fixes] = sections;
  // The large card is whatever needs you most: hours to check, then dates, then
  // possible duplicates. A small library is invited to remember more games.
  // (Date checks are also in the review queue: when they are all it holds, Date old games is the better place.)
  const lead = !summary ? review : empty ? remember : summary.pending > (summary.date_checks || 0) ? review
    : summary.dates || summary.date_checks ? dates : summary.duplicates ? dupes
    : summary.checked < 25 && !allHidden ? remember : review;
  const order = [lead, ...[review,remember,dates,dupes,checkup,fixes].filter(x => x !== lead)];
  view.innerHTML = `<div class="page-h"><div><h1>Tidy up</h1>
    ${allHidden ? '<p>Your games are hidden. Their hours still count.</p>' : summary?.checked ? `<p>${plural(summary.checked,'game')} checked${summary.total ? ' · '+exactPlaytime(summary.total)+(summary.hidden ? ' lifetime, including hidden games' : ' of play') : ''}</p>` : '<p>Build your play history and keep it accurate.</p>'}</div></div>
    ${saved?.id ? `<section class="card lr-saved" aria-label="Just saved">
      <span>${icon('check','ic-inline')} Saved to your library</span>
      <strong>${esc(saved.title)} · ${esc(saved.platform)}</strong>
      <p>${esc(saved.story)} ${esc(saved.time)}</p>
      <a class="btn sm" href="/game/${saved.id}" data-link>View game</a></section>`
      : saved?.count ? `<section class="card lr-receipts">
        <a class="lr-alert" href="/librarian/fixes" data-link>Saved ${plural(saved.count,'game')} · View changes ${icon('chevR')}</a>
        ${saved.receipts.slice(0,5).map(receipt).join('')}
        ${saved.count>5 ? `<details><summary>Show ${saved.count-5} more saved games</summary>${saved.receipts.slice(5).map(receipt).join('')}</details>` : ''}
      </section>` : ''}
    ${saved?.systems ? `<a class="btn lr-continue" data-link href="/librarian/remember?systems=1">Keep browsing my systems · ${esc(saved.systems)} ${icon('chevR','ic-inline')}</a>` : saved?.again ? `<a class="btn lr-continue" data-link href="/librarian/remember?system=${encodeURIComponent(saved.again)}">Keep browsing ${esc(saved.platform || saved.receipts[0].platform)} ${icon('chevR','ic-inline')}</a>` : ''}
    <div class="lr-lookup" role="search" aria-label="Tidy up">
      <label for="lr-find">${icon('search')}<input type="search" autocomplete="off" maxlength="90" placeholder="Find a game to fix or remember" aria-label="Find a game to fix or remember" id="lr-find"></label>
      <p class="lr-found" role="status"></p><div class="lr-matches"></div>
    </div>
    ${progress && !state.memoryDraft?.saving && (!saved || picks || maybes) ? `<a data-link class="card lr-alert lr-launch" href="/librarian/remember?${resume}=1"><span><b>${resumeText}</b><small>${pending ? 'Reopen to check your draft before leaving.' : (picks && maybes ? plural(maybes,'Maybe')+' · ' : '')+(resume==='maybes' ? 'See the games you set aside.' : 'Pick up where you left off. Review before adding games.')}</small></span>${icon('chevR')}</a>` : ''}
    ${summary?.launches ? `<a data-link class="card lr-alert lr-launch" href="/librarian/checkup/check/before-release"><span><b>Review ${plural(summary.launches,'release-year estimate')}</b><small>Some play shows up before the game came out. Check the dates without changing your hours.</small></span>${icon('chevR')}</a>` : ''}
    ${summary?.repairs ? `<a data-link class="card lr-alert" href="/librarian/fixes?review=transfers">Review transfers (${summary.repairs}) ${icon('chevR')}</a>` : ''}
    <nav class="lr-home" aria-label="Tidy up sections">
      ${order.map(entry).join('')}
    </nav>`;
  finder(view,stale);
}


// The finder is local to this library and the built-in shelf. Only opening
// a system in Remember can initiate discovery from a configured IGDB account.
function finder(view, stale) {
  const input = view.querySelector('#lr-find');
  const results = view.querySelector('.lr-matches'), status = view.querySelector('.lr-found');
  let seq = 0, timer, shelf;
  const row = (href,title,meta,action) => `<a data-link class="lr-hit" href="${esc(href)}">
    <span><b>${esc(title)}</b><small>${esc(meta)}</small></span><strong>${esc(action)} ${icon('chevR','ic-inline')}</strong></a>`;
  function search() {
    const q = input.value.trim(), k = memoryKey(q), ticket = ++seq;
    clearTimeout(timer);
    results.replaceChildren();
    if (!k) {
      status.textContent = q ? 'Try a word or number from the title.' : '';
      return;
    }
    status.textContent = 'Searching…';
    timer = setTimeout(async () => {
      if (stale() || ticket !== seq) return;
      shelf ??= api('/librarian/classics').catch(() => null);
      const [games, catalog] = await Promise.all([
        api('/games?'+new URLSearchParams({q,limit:6,sort:'match',identify:true,close:true})).catch(() => null),shelf
      ]);
      if (stale() || ticket !== seq) return;
      if (!catalog) shelf = null;
      const match=memorySearch(q,catalog?.systems);
      const owned = new Map((games?.items || []).map(g => [g.id, g]));
      // Alternate names can match the shelf even when the user's title differs.
      for (const g of catalog?.owned || []) if (match.test(g) && !owned.has(g.id)) owned.set(g.id,{...g,title:g.library_title || g.title});
      const picks = (catalog?.items || []).filter(match.test);
      if (!picks.length && !owned.size) picks.push(...(catalog?.items || []).filter(match.clue));
      const labels = Object.fromEntries((catalog?.systems || []).map(s => [s.key,s.label]));
      const own = [...owned.values()].slice(0,6).map(g => {
        const meta = g.platforms ? gameIdentity(g) : [labels[g.platform],g.year].filter(Boolean).join(' · ');
        return row('/librarian/review?game='+g.id, g.title, meta, 'Edit game');
      });
      const add = picks.slice(0,6).map(g => row('/librarian/remember?'+new URLSearchParams({system:g.platform,title:g.title}),
        g.title,labels[g.platform]+' · '+g.year,g.same ? 'Add your play' : g.also_on?.length ? 'Add separate copy' : 'Remember'));
      const more = Math.max(games?.total || 0,owned.size)>own.length || picks.length>add.length;
      const count = own.length + add.length;
      status.textContent = [count ? plural(count,'result')+(more ? ' shown · Type more to narrow the list.' : '') :
        games && catalog ? 'No match in your library or the built-in picks.' : '',
        !games ? 'Couldn’t check your library.' : '',!catalog ? 'Couldn’t check the built-in picks.' : ''].filter(Boolean).join(' ');
      const hand=new URLSearchParams({add:'1',title:match.title});
      if (match.platform) hand.set('system',match.platform);
      results.innerHTML = (games && catalog ? '' : '<button type="button" class="btn sm" data-retry>Try again</button>') +
        (own.length ? `<h2>${games?.close ? 'Close names in your library' : 'In your library'}</h2>`+own.join('') : '') +
        (add.length ? '<h2>Remember old games</h2>'+add.join('') : '') +
        '<div class="lr-options"><a data-link href="/librarian/remember">Browse by system</a><a data-link href="/librarian/dates?' + esc(String(hand)) + '">Add a game by hand</a></div>';
    },180);
  }
  results.addEventListener('click',async e=>{
    if (e.target.closest('[data-retry]')) { input.focus(); search(); return; }
    const edit = e.target.closest('a[href^="/librarian/review?game="]');
    if (!edit || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    // Cancel should leave the person looking at the same search results.
    e.preventDefault();
    e.stopPropagation();
    const ticket = ++seq;
    const gone = () => stale() || ticket !== seq || !edit.isConnected;
    try {
      await tools(Number(new URL(edit.href).searchParams.get('game')),null,gone);
    } catch {
      if (!gone()) status.textContent = 'Couldn’t open this game. Search again to refresh the list.';
    }
  });
  input.addEventListener('input',search);
  input.addEventListener('keydown',e=>{
    if (e.key === 'Escape' && input.value) { e.preventDefault(); input.value = ''; search(); }
    if (e.key === 'ArrowDown' && results.firstChild) {
      e.preventDefault();
      results.querySelector('a,button')?.focus();
    }
  });
}
