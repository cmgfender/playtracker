// A separate view keeps names and clues out of the ordinary trophy shelves.
import { api, cover, esc, fmtDate, icon } from '../app.js';

const dateText = day => fmtDate(new Date(day + 'T12:00:00').getTime(), { year: 'numeric', month: 'short', day: 'numeric' });
const hand = 6;

// A control pad set into a compass, also used on the back of each card.
const emblem = mark => `<svg class="sc-seal" viewBox="0 0 100 100" aria-hidden="true" fill="none" stroke="currentColor">
  <circle cx="50" cy="50" r="36" stroke-dasharray=".8 4.85" stroke-width="3"/>
  <path d="M50 3 63 37 97 50 63 63 50 97 37 63 3 50 37 37Z" fill="currentColor" fill-opacity=".18"/>
  <path d="M21 21 50 12 79 21 88 50 79 79 50 88 21 79 12 50Z" stroke-opacity=".55"/>
  <rect x="29" y="29" width="42" height="42" rx="10" transform="rotate(45 50 50)" fill="#192043" stroke-width="1.5"/>
  ${mark}
</svg>`;
const seal = emblem('<path d="M44 33H56V44H67V56H56V67H44V56H33V44H44Z" fill="currentColor"/><circle cx="50" cy="50" r="3" fill="#192043" stroke="none"/>');

export function secretDoor(query) {
  const q = new URLSearchParams(query);
  q.set('view','secrets');
  return `<a class="sc-door" href="/milestones?${esc(q.toString())}" data-link>
    <span class="sc-stack" aria-hidden="true"><i></i><i></i>${seal}</span>
    <span><b>Secret trophies</b><small>Find hidden moments in your play history</small></span>${icon('chevR','ic-inline')}
  </a>`;
}

// Earned cards show a different emblem from the face-down deck.
const emblems = new Map([
  ['Calendar', '<rect x="35" y="37" width="30" height="27" rx="4"/><path d="M35 45H65M43 34V40M57 34V40M42 52H47M53 52H58M42 58H47"/>'],
  ['Clock', '<circle cx="50" cy="50" r="15"/><path d="M50 40V50L58 55"/>'],
  ['Variety', '<path d="m32 43 18-9 18 9-18 9ZM33 51l17 9 17-9M33 59l17 9 17-9"/>'],
  ['Credits', '<path d="M37 66V34M38 36H63L57 45 63 54H38"/>'],
  ['Rituals', '<path d="M64 45a15 15 0 1 0 0 11M64 36v10H54M43 50l5 5 9-10"/>'],
  ['Wordplay', '<path d="M32 62l10-25 10 25M36 54h12M54 38h13L54 62h13"/>'],
  ['Title pairs', '<rect x="32" y="39" width="22" height="25" rx="5"/><rect x="46" y="35" width="22" height="25" rx="5"/>'],
  ['100%', '<path d="M50 32l6 12 13 1-10 10 3 13-12-7-12 7 3-13-10-10 13-1Z"/>'],
]);

function medal(theme) {
  const mark = emblems.get(theme);
  return mark ? emblem(`<g stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${mark}</g>`) : seal;
}

function earned(x) {
  const when = x.since && x.since !== x.day
    ? `${dateText(x.since)} · ${dateText(x.day)}` : dateText(x.day);
  return `<li class="sc-award">
    <div class="sc-award-h">${medal(x.theme)}<div><h3>${esc(x.name)}</h3><span>${esc(when)}</span></div></div>
    <p>${esc(x.note)}</p>
    <div class="sc-links">${x.games.map(g => `<a data-link aria-label="${esc(g.title)}" href="/game/${g.id}">${cover(g,'sc-cover')}<span>${esc(g.title)}</span>${icon('chevR','ic-inline')}</a>`).join('')}</div>
  </li>`;
}

function card(b, data, step) {
  const n = Number(b.dataset.card) + 1;
  const near = data.today ? 'Today could be the day' : data.close ? 'You came close' : '';
  const when = data.close && step ? `Close on ${dateText(data.close)}` : near;
  const action = ['Turn over','Another clue','Hide clue'][step];
  const text = step === 1 ? data.hint : step === 2 ? data.clue : '';
  b.dataset.step = step;
  b.setAttribute('aria-label', [`Secret card ${n}`,data.theme,when,text,action].filter(Boolean).join('. '));
  b.innerHTML = `<span class="sc-number">№ ${String(n).padStart(2,'0')}${data.theme ? ' · ' + esc(data.theme) : ''}</span>
    ${text ? `<span class="sc-clue">${esc(text)}</span>` : seal}
    ${when ? `<span class="sc-near">${data.close && step ? `Close on <span class="whole">${esc(dateText(data.close))}</span>` : esc(when)}</span>` : ''}
    <span class="sc-action">${action}</span>`;
}

export async function secretsPage(view, stale) {
  const q = new URLSearchParams(location.search);
  q.delete('view');
  const back = `<a class="btn ghost sm page-back sc-back" style="margin:-4px 0 10px -6px" href="/milestones${q.size ? '?' + esc(q.toString()) : ''}" data-link>${icon('back')}Trophy case</a>`;
  let data;
  try {
    data = await api('/stats/secret-trophies');
    if (!Array.isArray(data?.found) || !Array.isArray(data?.hints)) throw new Error();
  } catch (e) {
    if (stale()) return;
    const message = e.status === 404 ? 'Update your Vestigo server to see secret trophies.' : 'Couldn’t load your secret trophies. Check your connection and try again.';
    view.innerHTML = `${back}<div class="page-h"><h1>Secret trophies</h1></div><p role="alert">${message}</p><button class="btn" data-sc-retry>Try again</button>`;
    view.querySelector('[data-sc-retry]').onclick = e => {
      e.currentTarget.disabled = true;
      secretsPage(view, stale);
    };
    return;
  }
  if (stale()) return;
  const themes = [...new Set([...data.found,...data.hints].map(x => x.theme).filter(Boolean))].sort();
  const themeMenu = themes.length ? `<label class="sc-theme">Theme
    <select class="input" data-sc-theme><option value="">All themes</option>
    ${themes.map(theme => `<option value="${esc(theme)}">${esc(theme)}</option>`).join('')}</select></label>` : '';
  view.innerHTML = `<div class="sc-page">${back}
    <header class="page-h sc-head"><div><h1>Secret trophies</h1>
      <p>${data.hints.length ? 'Small coincidences and big comebacks, found in the games you play.' : 'You found every secret trophy.'}</p></div>
      ${themeMenu}</header><div data-sc-results></div>
    <details class="sc-how"><summary>What counts toward a secret trophy?</summary>
      <p>Play on a known day or enter exact dates for starting, beating or completing a game. Clock clues need exact start and end times. Sessions count on the day they start.</p>
      <p>Each discovery appears once, the first time it happened. Hidden games, excluded copies and estimated history stay out. Correcting your history can change this collection. These discoveries have their own count, separate from the medals in your Trophy case.</p>
      <p>For title pairs, look for the two words in different games you played that day. A single game or two copies of it can’t make a pair.</p>
    </details>
    </div>`;
  const selector = view.querySelector('[data-sc-theme]');
  const results = view.querySelector('[data-sc-results]');
  const render = () => {
    const theme = selector?.value;
    const matches = x => !theme || x.theme === theme;
    showTheme(results, data.found.filter(matches), data.hints.filter(matches), theme);
  };
  if (selector) selector.onchange = render;
  render();
}

function showTheme(view, found, hints, theme) {
  const total = found.length + hints.length;
  const groups = found.length && hints.length;
  view.innerHTML = `<div class="sc-overview"><div class="sc-score" role="status"><b>${found.length}</b> of ${total} found${theme ? ' in ' + esc(theme) : ''}<progress max="${total}" value="${found.length}" aria-label="Secret trophies found"></progress></div>
    ${groups ? `<button class="btn sm" data-sc-jump>Jump to clues ${icon('down','ic-16')}</button>` : ''}</div>
    ${found.length ? `<section class="sc-section"><h2>Discovered · ${found.length}</h2>
      <ul class="sc-grid" data-sc-awards></ul>
      ${found.length > hand ? '<button class="btn sc-more" data-sc-older></button>' : ''}</section>` : ''}
    ${hints.length ? `<section class="sc-section">
      <div class="sc-bar"><h2 tabindex="-1">Still face down · ${hints.length}</h2>
      ${hints.length > hand ? '<button class="btn sm" data-sc-deal>Shuffle clues</button>' : ''}</div>
      <p>Turn over a card for a riddle. Ask for another clue to see exactly what counts.</p>
      <ul class="sc-grid" data-sc-deck></ul><span role="status" class="vh" data-sc-status></span>
      ${hints.length > hand ? '<button class="btn sc-more" data-sc-more></button>' : ''}
    </section>` : ''}`;
  if (found.length) {
    const awards = view.querySelector('[data-sc-awards]');
    const older = view.querySelector('[data-sc-older]');
    function reveal() {
      const start = awards.childElementCount;
      awards.insertAdjacentHTML('beforeend', found.slice(start,start + hand).map(earned).join(''));
      if (older) {
        const left = found.length - awards.childElementCount;
        older.hidden = !left;
        older.textContent = `More discoveries · ${left} left`;
      }
      if (start) awards.children[start].querySelector('a').focus();
    }
    if (older) older.onclick = reveal;
    reveal();
  }
  if (!hints.length) return;
  const list = view.querySelector('[data-sc-deck]');
  const more = view.querySelector('[data-sc-more]');
  const status = view.querySelector('[data-sc-status]');
  const jump = view.querySelector('[data-sc-jump]');
  if (jump) jump.onclick = () => {
    const title = view.querySelector('.sc-bar h2');
    title.scrollIntoView({ block: 'center' });
    title.focus({preventScroll:true});
  };
  const order = hints.map((_,i) => i);
  function deal() {
    const start = list.childElementCount;
    for (const i of order.slice(start, start + hand)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sc-card';
      b.dataset.card = i;
      card(b,hints[i],0);
      const item = document.createElement('li');
      item.append(b);
      list.append(item);
    }
    if (more) {
      const left = order.length - list.childElementCount;
      more.hidden = left === 0;
      more.textContent = `Show ${Math.min(hand,left)} more · ${left} left`;
    }
    return list.children[start].firstElementChild;
  }
  deal();
  list.onclick = event => {
    const b = event.target.closest('[data-card]');
    if (!b) return;
    card(b,hints[b.dataset.card],(Number(b.dataset.step)+1)%3);
    status.textContent = b.getAttribute('aria-label');
  };
  if (more) more.onclick = () => deal().focus();
  const shuffle = view.querySelector('[data-sc-deal]');
  let shuffled = false;
  if (shuffle) shuffle.onclick = () => {
    // Deal unseen cards first. Once all have been seen, start a new hand.
    const seen = order.splice(0, list.childElementCount);
    if (!order.length) { order.push(...seen.splice(hand)); shuffled = false; }
    for (let i=order.length-1; !shuffled && i>0; i--) {
      const j = Math.floor(Math.random()*(i+1));
      [order[i],order[j]] = [order[j],order[i]];
    }
    shuffled = true;
    order.push(...seen);
    list.replaceChildren();
    deal().focus();
    status.textContent = 'Six cards dealt. All clues are face down.';
  };
}
