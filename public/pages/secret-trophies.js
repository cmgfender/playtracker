// A separate view keeps names and clues out of the ordinary trophy shelves.
import { api, cover, esc, fmtDate, icon } from '../app.js';

const dateText = day => fmtDate(new Date(day + 'T12:00:00').getTime(), { year: 'numeric', month: 'short', day: 'numeric' });
const hand = 6;
const motion = () => matchMedia('(prefers-reduced-motion: no-preference)').matches;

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
  ['Stopwatch', '<circle cx="50" cy="53" r="14"/><path d="M45 33H55M50 33V39M61 41l3-3M50 53l5-6"/>'],
  ['Variety', '<path d="m32 43 18-9 18 9-18 9ZM33 51l17 9 17-9M33 59l17 9 17-9"/>'],
  ['Credits', '<path d="M37 66V34M38 36H63L57 45 63 54H38"/>'],
  ['Rituals', '<path d="M64 45a15 15 0 1 0 0 11M64 36v10H54M43 50l5 5 9-10"/>'],
  ['Wordplay', '<path d="M32 62l10-25 10 25M36 54h12M54 38h13L54 62h13"/>'],
  ['Title pairs', '<rect x="32" y="39" width="22" height="25" rx="5"/><rect x="46" y="35" width="22" height="25" rx="5"/>'],
  ['100%', '<path d="M50 32l6 12 13 1-10 10 3 13-12-7-12 7 3-13-10-10 13-1Z"/>'],
]);

for (const [theme, mark] of [
  ['Sagas', '<path d="M50 40c-5-4-11-5-17-4v25c6-1 12 0 17 4 5-4 11-5 17-4V36c-6-1-12 0-17 4ZM50 40v25"/>'],
  ['Unlocks', '<rect x="36" y="47" width="28" height="19" rx="4"/><path d="M41 47v-6a9 9 0 0 1 17-4M50 54v5"/>'],
  ['Perfect timing', '<path d="M37 34h26M37 66h26M40 34c0 9 20 14 20 23v9M60 34c0 9-20 14-20 23v9"/>'],
  ['Scavenger hunts', '<circle cx="46" cy="46" r="12"/><path d="m55 55 11 11M41 46h10M46 41v10"/>'],
  ['Release dates', '<path d="M35 50h30v14H35ZM35 56c5 4 10-4 15 0s10-4 15 0M50 50v-7M50 37v-3"/>'],
  ['Hardware', '<rect x="31" y="41" width="38" height="20" rx="9"/><path d="M40 47v8M36 51h8M56 49h1M62 53h1"/>'],
  ['Crossovers', '<circle cx="43" cy="50" r="12"/><circle cx="57" cy="50" r="12"/><path d="M50 40.5v19"/>'],
  ['Treasure maps', '<path d="m33 40 11-5 12 5 11-5v25l-11 5-12-5-11 5ZM44 35v25M56 40v25M48 47l5 5M53 47l-5 5"/>'],
  ['Strange dates', '<rect x="35" y="37" width="30" height="27" rx="4"/><path d="M35 45H65M43 34v6M57 34v6M46 51a4 4 0 1 1 5 4v2M51 60v.5"/>'],
  ['Dares', '<path d="M52 32 38 53h10l-2 15 16-22H51Z"/>'],
  ['Devotion', '<path d="M50 66C38 57 33 51 33 44a8 8 0 0 1 17-3 8 8 0 0 1 17 3c0 7-5 13-17 22Z"/>'],
]) emblems.set(theme, mark);
emblems.set('Expert', '<path d="M34 62h32M35 57l-3-19 10 8 8-13 8 13 10-8-3 19Z"/>');

// One foil for each theme, on its stars, its cards and its medals.
// The second colour is the same light deep inside the card.
const foils = { Calendar:['#ffda88','#7a5310'], Clock:['#8fdcff','#0f5a80'], Stopwatch:['#ffb59b','#8a3a22'], Rituals:['#e1c4ff','#5b338f'], Variety:['#9bf4e6','#0c6660'],
  Wordplay:['#ffb3d9','#862c69'], 'Title pairs':['#b9c8ff','#3347a6'], Credits:['#ffc68a','#8a4a10'], '100%':['#c3f29b','#3f6b1c'], Expert:['#ffd45e','#8a651d'],
  Sagas:['#ff9f9f','#8a2632'], Unlocks:['#a8f0b8','#1d6b3a'], 'Perfect timing':['#f0b8ff','#6f2a86'], 'Scavenger hunts':['#dbe88a','#5c6614'], 'Release dates':['#ffc2b0','#83402c'], Hardware:['#a9d3f5','#2b5073'],
  Crossovers:['#ffd0a0','#7d4a1c'], 'Treasure maps':['#e6cf9c','#6b5220'], 'Strange dates':['#a0f0ff','#17616e'], Dares:['#fff08a','#786a0f'], Devotion:['#ffa8bd','#86253f'] };
const colours = theme => foils[theme] || foils.Calendar;
const foil = theme => `style="--foil:${colours(theme)[0]};--deep:${colours(theme)[1]}"`;

// Set on the server by how hard a card is to earn. An older one sends none.
const ranks = ['common','uncommon','rare','epic','legendary'];
const rankName = x => ranks.includes(x.rarity) ? x.rarity[0].toUpperCase() + x.rarity.slice(1) : '';
const rank = x => rankName(x) ? `<span class="sc-rank" data-rarity="${x.rarity}"><span class="sc-gems" aria-hidden="true">${
  ranks.map((_,i) => `<i${i <= ranks.indexOf(x.rarity) ? ' class="on"' : ''}></i>`).join('')}</span>${rankName(x)}</span>` : '';

// Each theme is a constellation with a star for every card. Stars light up
// from the left as cards are found, so the sky never says which ones they were.
function constellation(seed, total, lit) {
  let n = [...seed].reduce((sum,c) => (sum * 31 + c.charCodeAt(0)) % 9973, 7);
  const random = () => (n = (n * 421 + 1663) % 7875) / 7875;
  const stars = Array.from({length:total}, (_,i) => [6 + 148 * (total > 1 ? i / (total-1) : .5) + 5 * random() - 2.5, 8 + 40 * random()].map(v => v.toFixed(1)));
  return `<svg class="sc-stars" viewBox="0 0 160 56" aria-hidden="true"><polyline points="${stars.slice(0,lit).map(s => s.join()).join(' ')}"/>
    ${stars.map(([x,y],i) => `<circle cx="${x}" cy="${y}" r="${i < lit ? 2.6 : 1.3}"${i < lit ? ' class="on"' : ''}/>`).join('')}</svg>`;
}

function sky(themes, data) {
  return `<div class="sc-sky" role="group" aria-label="Themes">${themes.map(theme => {
    const found = data.found.filter(x => x.theme === theme).length;
    const total = found + data.hints.filter(x => x.theme === theme).length;
    return `<button type="button" class="sc-tile" data-sc-theme="${esc(theme)}" aria-pressed="false" ${foil(theme)}${theme === 'Expert' ? ' data-expert' : ''} aria-label="${esc(theme)}, ${found} of ${total} found">
      ${constellation(theme,total,found)}<b>${esc(theme)}</b><small>${found} of ${total}</small></button>`;
  }).join('')}</div>`;
}

function rankFilter(data) {
  const all = [...data.found,...data.hints];
  if (!all.some(rankName)) return '';
  return `<div class="sc-ranks" role="group" aria-label="Rarity">${ranks.map(name => {
    const found = data.found.filter(x => x.rarity === name).length, total = all.filter(x => x.rarity === name).length;
    return `<button type="button" class="sc-rank-b" data-sc-rarity="${name}" data-rarity="${name}" aria-pressed="false" aria-label="${rankName({rarity:name})}, ${found} of ${total} found">
      <i class="on" aria-hidden="true"></i>${rankName({rarity:name})} <small>${found} of ${total}</small></button>`;
  }).join('')}</div>`;
}

function medal(theme) {
  const mark = emblems.get(theme);
  return mark ? emblem(`<g stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${mark}</g>`) : seal;
}

const gameLink = g => `<a data-link aria-label="${esc(g.title)}" href="/game/${g.id}">${cover(g,'sc-cover')}<span>${esc(g.title)}</span>${icon('chevR','ic-inline')}</a>`;
// A long hunt can end with a shelf of games. Keep its card the size of the others.
function gameLinks(games) {
  if (games.length < 5) return games.map(gameLink).join('');
  return `${games.slice(0,3).map(gameLink).join('')}<details class="sc-rest"><summary>${games.length - 3} more games</summary>${games.slice(3).map(gameLink).join('')}</details>`;
}

function earned(x) {
  const when = x.since && x.since !== x.day
    ? `${dateText(x.since)} · ${dateText(x.day)}` : dateText(x.day);
  return `<li class="sc-award" ${foil(x.theme)} data-rarity="${esc(x.rarity || '')}">
    <div class="sc-award-h">${medal(x.theme)}<div><h3>${esc(x.name)}</h3><span>${esc(when)}</span>${rank(x)}</div></div>
    <p>${esc(x.note)}</p>
    <div class="sc-links">${gameLinks(x.games)}</div>
  </li>`;
}

function card(b, data, step) {
  const n = Number(b.dataset.card) + 1;
  const near = data.today ? 'Today could be the day' : data.close ? 'You came close' : '';
  const when = data.close && step ? `Close on ${dateText(data.close)}` : near;
  const action = ['Turn over','Another clue','Hide clue'][step];
  const text = step === 1 ? data.hint : step === 2 ? data.clue : '';
  b.dataset.step = step;
  b.setAttribute('aria-label', [`Secret card ${n}`,data.theme,rankName(data),when,text,action].filter(Boolean).join('. '));
  b.innerHTML = `<span class="sc-number">№ ${String(n).padStart(2,'0')}${data.theme ? ' · ' + esc(data.theme) : ''}</span>
    ${rank(data)}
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
  const themes = [...new Set([...data.found,...data.hints].map(x => x.theme).filter(Boolean))]
    .sort((a,b) => Number(b === 'Expert') - Number(a === 'Expert') || a.localeCompare(b));
  view.innerHTML = `<div class="sc-page">${back}
    <header class="page-h sc-head"><div><h1>Secret trophies</h1>
      <p>${data.hints.length ? 'Small coincidences and big comebacks, found in the games you play.' : 'You found every trophy in this collection.'}</p></div>
      </header>${themes.length ? `<div class="sc-panel">${sky(themes,data)}${rankFilter(data)}</div>` : ''}<span class="vh" role="status" data-sc-said></span><div data-sc-results></div>
    <details class="sc-how"><summary>What counts toward a secret trophy?</summary>
      <p>Play on a known day or enter exact dates for starting, beating or completing a game. Clock clues need exact start and end times. Sessions count on the day they start.</p>
      ${themes.includes('Unlocks') ? '<p>Sagas and Unlocks read the achievements of your linked accounts, by name, description and the time you unlocked them. One without a known time doesn’t count. A remaster or remake is the same game as the original.</p>' : ''}
      <p>Release dates come from IGDB.${themes.includes('Hardware') ? ' Hardware counts copies that say which system they are on.' : ''}</p>
      <p>Each discovery appears once, the first time it happened. Hidden games, excluded copies and estimated history stay out. Correcting your history can change this collection. These discoveries have their own count, separate from the medals in your Trophy case.</p>
      <p>For title pairs, look for the two words in different games you played that day. A single game or two copies of it can’t make a pair.</p>
      <p>Rarity is our own judgement of how hard a card is to earn, from Common to Legendary. It doesn’t say how many players have it.</p>
      <p>Expert cards ask for long hunts and exact sequences. Settings › What to show also applies here. Cards that count the whole collection are hidden when part of it is hidden.</p>
    </details>
    </div>`;
  const picked = { scTheme:'', scRarity:'' };
  const results = view.querySelector('[data-sc-results]');
  const render = () => {
    const { scTheme:theme, scRarity:level } = picked;
    const matches = x => (!theme || x.theme === theme) && (!level || x.rarity === level);
    showTheme(results, data.found.filter(matches), data.hints.filter(matches), [level && rankName({rarity:level}), theme].filter(Boolean).join(' '));
  };
  // Press a theme or a rarity for its cards, and again to let it go. The two narrow each other.
  for (const [key, selector] of [['scTheme','[data-sc-theme]'],['scRarity','[data-sc-rarity]']]) {
    const buttons = [...view.querySelectorAll(selector)];
    for (const button of buttons) button.onclick = () => {
      picked[key] = picked[key] === button.dataset[key] ? '' : button.dataset[key];
      for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset[key] === picked[key]));
      render();
      // (a status drawn anew with the cards isn't read: this one stays)
      view.querySelector('[data-sc-said]').textContent = results.querySelector('.sc-none, .sc-score').textContent;
    };
  }
  render();
}

function showTheme(view, found, hints, theme) {
  const total = found.length + hints.length;
  const groups = found.length && hints.length;
  if (!total) {
    view.innerHTML = `<p class="sc-none">There are no ${esc(theme)} cards. Try another theme or rarity.</p>`;
    return;
  }
  view.innerHTML = `<div class="sc-overview"><div class="sc-score"><b>${found.length}</b> of ${total} found${theme ? ' in ' + esc(theme) : ''}<progress max="${total}" value="${found.length}" aria-label="Secret trophies found"></progress></div>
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
      const [light, deep] = colours(hints[i].theme);
      b.style.setProperty('--foil', light);
      b.style.setProperty('--deep', deep);
      b.dataset.rarity = hints[i].rarity || '';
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
    if (motion()) b.animate?.([{transform:'perspective(900px) rotateY(-95deg) scale(.94)'},{transform:'perspective(900px) rotateY(9deg)',offset:.7},{transform:'none'}],
      {duration:380,easing:'cubic-bezier(.2,.7,.3,1)'});
    status.textContent = b.getAttribute('aria-label');
  };
  // Tilt towards the pointer, with the light on the foil following it.
  list.onpointermove = event => {
    const b = event.pointerType === 'mouse' && event.target.closest('[data-card]');
    if (!b) return;
    const r = b.getBoundingClientRect();
    const x = (event.clientX - r.left) / r.width, y = (event.clientY - r.top) / r.height;
    b.style.setProperty('--x', `${Math.round(x * 100)}%`);
    b.style.setProperty('--y', `${Math.round(y * 100)}%`);
    if (motion()) b.style.transform = `perspective(900px) rotateX(${((.5 - y) * 9).toFixed(1)}deg) rotateY(${((x - .5) * 11).toFixed(1)}deg)`;
  };
  list.onpointerout = event => {
    const b = event.target.closest('[data-card]');
    if (b && !b.contains(event.relatedTarget)) b.style.transform = '';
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
