// Developers (part of Legends): the list of the studios behind your games (/legend/developers/all), and a
// studio's page (/legend/developer/:id) - also a maker's (/legend/maker/:id) - told the way a series is
// (series.js): its colours and your covers, what it makes with the games you don't have yet, what to
// play next, your life with it in two pictures, your story, and every game of it you have.
import { esc, fmtMin, icon, api, plural, setTitle, plat, platDot, imgSrc } from '../app.js';
import { emptyState, prose } from './shared.js';
import { addGameModal } from './when.js';
import { BRAND } from '../brand.js';
import { mapCard, picksCard, openRows } from './series.js';
import { youCards, rarestCard } from './series-you.js';
import { franchiseBody, seriesCard, stateWords, lookVars } from './franchises.js';
import { shows, shownStories } from '../show.js';
import { seriesStats } from '../gamestats.js';

const hours = (m) => fmtMin(m, { short: m >= 600 });
const href = (id) => `/legend/developer/${encodeURIComponent(id)}`;

/** The top: where it is from, how much of it you have played, a step for each of its best-known games. */
function hero(l, f, standing) {
  const t = l.totals; const m = f.mainline;
  const art = f.covers;
  const began = f.your_order.games[0];
  const first = began && t.played > 1 ? ` It began with <b>${esc(began.title)}</b> in ${began.first_day.slice(0, 4)}.` : '';
  const more = m && t.games > m.owned ? ` You have ${plural(t.games, 'game')} by it in all.` : '';
  const line = m
    ? (m.total === 1 ? (m.played ? 'You have played <b>its best-known game</b>.' : 'Its best-known game is not played yet.')
      : m.played ? `You have played <b>${m.played} of its ${m.total} best-known games</b>${m.played === m.total ? ', every one of them' : ''}.` : `None of its ${m.total} best-known games played yet.`) + first + more
    : `${plural(t.games, 'game')} in your library, ${t.played === t.games ? (t.games === 1 ? 'played' : 'all of them played') : t.played ? `${t.played} played` : 'not played yet'}.${first}`;
  const steps = f.items.filter((it) => (m ? it.curated : it.kind !== 'hub'));
  const bar = steps.length > 1 && steps.length <= 60 ? `<ol class="sp-steps" aria-label="${m ? 'Its best-known games' : 'Your games by it'} in release order">${steps.map((it) => { const say = `${it.title}${it.year ? ` (${it.year})` : ''}: ${stateWords(it)}`; return `<li class="s-${it.state}" title="${esc(say)}"><span class="sr-only">${esc(say)}</span></li>`; }).join('')}</ol>
      <div class="sp-key" aria-hidden="true"><span class="k-fin">Finished</span><span class="k-play">Played</span><span class="k-own">In your library</span>${m ? '<span class="k-miss">Not yet</span>' : ''}</div>` : '';
  const facts = [
    [t.minutes ? hours(t.minutes) : '0h', 'played'],
    m ? [`${m.played}<small>/${m.total}</small>`, 'best known'] : [String(t.games), t.games === 1 ? 'game' : 'games'],
    [String(t.finished ?? 0), 'finished'],
    t.first_day ? [t.first_day.slice(0, 4) === t.last_day.slice(0, 4) ? t.first_day.slice(0, 4) : `${t.first_day.slice(0, 4)}–${t.last_day.slice(2, 4)}`, 'your years'] : null,
  ].filter(Boolean);
  const from = [l.kind === 'maker' ? 'Maker' : 'Studio', f.home, f.since ? `since ${f.since}` : ''].filter(Boolean);
  return `<header class="sp-hero${art.length ? '' : ' plain'}" style="${lookVars(f)}">
    ${art.length ? `<div class="sp-bg" aria-hidden="true">${art.slice(0, 3).map((u) => `<img ${imgSrc(u)} alt="" data-fail="remove">`).join('')}</div>` : ''}
    <div class="sp-hero-in"><div class="sp-hero-t">
      <div class="eyebrow">${from.map((x) => `<span class="whole">${esc(x)}</span>`).join(' · ')}</div>
      <h1>${esc(l.name)}</h1>
      <p>${line}</p>
      <dl class="sp-facts">${facts.map(([v, k]) => `<div><dd>${v}</dd><dt>${k}</dt></div>`).join('')}</dl>
    </div>
    ${art.length ? `<div class="sp-fan n${art.length}" aria-hidden="true">${art.map((u) => `<img ${imgSrc(u)} alt="" data-fail="remove">`).join('')}</div>` : ''}</div>
    ${bar}${standing || ''}</header>`;
}

const row = (to, name, sub, amt = '', dot = '') => `<a class="item" href="${to}" data-link>${dot}<div class="grow"><div class="ttl">${esc(name)}</div><div class="sub">${sub}</div></div>${amt ? `<div class="amt">${amt}</div>` : ''}</a>`;
const listCard = (title, rows) => (rows.length ? `<div class="card"><div class="card-h"><h2>${title}</h2></div><div class="list">${rows.join('')}</div></div>` : '');

/** Your story with it, and beside it what the studio is, its series, who it worked with and where you played. */
function storyCards(l, f, chart) {
  const about = f.guide?.about ? `<div class="card fr-guide"><div class="card-h"><h2>About the studio</h2></div><p class="fr-about">${esc(f.guide.about)}</p></div>` : '';
  const shared = (f.alongside || []).filter((s) => s.name !== l.name);
  const side = [
    about,
    listCard('Its series', (l.series.length > 1 || f.map?.title !== 'The series behind it' ? l.series.slice(0, 6) : []).map((s) => row(`/legend/series/${encodeURIComponent(s.id)}`, s.name, plural(s.games, 'game'), hours(s.minutes)))),
    listCard(l.kind === 'maker' ? 'The studios behind the games' : 'Made together with', shared.slice(0, 6).map((s) => row(href(s.id), s.name, l.kind === 'maker' ? plural(s.games, 'game') : `${plural(s.games, 'game')} of yours`))),
    l.platforms.length > 1 ? listCard('Where you played', l.platforms.slice(0, 6).map((p) => row(`/legend/platform/${encodeURIComponent(p.platform)}`, plat(p.platform).label, plural(p.games, 'game'), p.minutes ? hours(p.minutes) : '', platDot(p.platform)))) : '',
  ].filter(Boolean).join('');
  if (!l.totals.played) return side || chart ? `<div class="sp-two one"><div class="sp-side">${side}${chart}</div></div>` : '';
  const story = `<div class="card lg-story"><div class="card-h"><h2>Your story with it</h2></div>${shownStories(l.chapters).map((c) => `<div class="lg-ch" data-ch="${c.id}"><h3>${esc(c.title)}</h3><p>${prose(c.parts)}</p></div>`).join('')}</div>`;
  return `<div class="sp-two${side ? '' : ' one'}"><div class="sp-side">${story}${chart}</div>${side ? `<div class="sp-side">${side}</div>` : ''}</div>`;
}

/** The whole page. `parts`: what the legend pages share (its standing, the hours by year). */
export function studioPage(view, l, { back, standing, chart, mount }) {
  const f = l.studio_detail;
  view.innerHTML = `${back}${hero(l, f, standing)}${mapCard(f)}${picksCard(f)}<div style="${lookVars(f)}">${youCards(f)}<div id="sp-counts" data-info="gamestats" hidden></div>${rarestCard(f)}${storyCards(l, f, chart)}</div><div id="lg-series" style="${lookVars(f)}"></div>`;
  mount(view);
  const counts = view.querySelector('#sp-counts');
  if (shows('gamestats')) seriesStats(counts, f, () => !counts.isConnected);
  // (with no game of it yours, the map above already shows them all)
  if (l.totals.games || !f.map) franchiseBody(view.querySelector('#lg-series'), f);
  view.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add-game]');
    if (add) addGameModal({ title: add.dataset.addGame, note: `Played it before, or somewhere ${BRAND.name} does not see? Add it with roughly how long and when.` }).catch(() => {});
  });
  openRows(view);
}

/** A well-known studio you have nothing of: its name, where it is from, how many games its page lists. */
const otherCard = (s) => `<a class="fr-card sl-card sl-new" style="${lookVars(s)}" href="${href(s.id)}" data-link>
    <span class="ttl${/\S{14}/.test(s.name) ? ' long' : ''}">${esc(s.name)}</span><span class="sl-n">${s.home ? `${esc(s.home)} · ` : ''}<span class="nowrap">${plural(s.main, 'game')}</span></span></a>`;

const left = (s) => (s.mainline?.played ? s.mainline.total - s.mainline.played || 1e6 : 1e7);
const SORTS = [
  ['hours', 'Most played', null],
  ['games', 'Most games', (a, b) => b.games - a.games],
  ['close', 'Closest to done', (a, b) => left(a) - left(b)],
  ['name', 'A to Z', (a, b) => a.name.localeCompare(b.name)],
];
const PAGE = 36;
const plain = (t) => t.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** Every studio behind your games. */
export async function developersPage(view, stale) {
  const r = await api('/legends/developers');
  if (stale()) return;
  setTitle('Developers');
  const known = r.items.filter((s) => s.mainline).length;
  view.innerHTML = `<a href="/legends" data-link class="btn ghost sm page-back" style="margin:-4px 0 10px -6px">${icon('back')}Legends</a>
    <div class="page-h"><div><h1>Developers</h1><p>${r.items.length ? `${plural(r.items.length, 'studio')} behind your games${known ? ` · ${known} well-known, with ${known === 1 ? 'its' : 'their'} best-known games` : ''}. A game made together is under each studio that made it.` : 'The people who made your games.'}</p></div></div>
    ${r.items.length ? '' : `<div class="card">${emptyState('grid', 'No studios yet', 'They appear with your games: once a game is matched on IGDB, the studio that made it shows up here.', `<a class="btn primary" href="/library" data-link>${icon('library')}Go to Library</a>`)}</div>`}
    <div class="row wrap" style="gap:10px;margin:0 0 14px"${r.items.length ? '' : ' hidden'}>
      <div class="search grow" style="max-width:360px">${icon('search')}<input class="input" id="dev-find" placeholder="Search studios" aria-label="Search studios"></div>
      <div class="seg sl-sort" role="group" aria-label="Order">${SORTS.map(([k, name]) => `<button data-sort="${k}">${name}</button>`).join('')}</div></div>
    <p id="dev-count" class="sr-only" role="status"></p>
    <div class="fr-grid sl-grid" id="dev-cards"></div><div id="dev-more" class="row" style="justify-content:center;margin-top:16px"></div><div id="fr-others"></div>`;
  const find = view.querySelector('#dev-find');
  // how you left it is in the address, so Back from a studio returns to the same list
  const asked = new URLSearchParams(location.search);
  const st = { q: asked.get('q') || '', sort: SORTS.some((x) => x[0] === asked.get('sort')) ? asked.get('sort') : 'hours', all: asked.get('all') === '1' };
  find.value = st.q;
  const remember = () => {
    const u = new URL(location.href);
    for (const [k, v] of [['q', st.q], ['sort', st.sort === 'hours' ? '' : st.sort], ['all', st.all ? '1' : '']]) { if (v) u.searchParams.set(k, v); else u.searchParams.delete(k); }
    history.replaceState(history.state, '', u);
  };
  const paint = () => {
    const want = plain(st.q.trim());
    const list = r.items.filter((s) => !want || [s.name, ...(s.aliases || [])].some((n) => plain(n).includes(want)));
    const by = SORTS.find((x) => x[0] === st.sort)[2];
    if (by) list.sort(by);
    const some = st.all || list.length <= PAGE + 6 ? list : list.slice(0, PAGE);
    const others = r.others.filter((s) => !want || [s.name, ...s.aliases].some((n) => plain(n).includes(want)));
    view.querySelector('#dev-cards').innerHTML = some.map((s) => seriesCard(s, { href: href(s.id), noun: 'best-known game' })).join('') || (r.items.length && !others.length ? '<p class="muted">No studios match.</p>' : want && r.items.length ? '<p class="muted">None of your studios match.</p>' : '');
    view.querySelector('#dev-more').innerHTML = some.length < list.length ? `<button class="btn" data-all>Show all ${list.length.toLocaleString()} studios</button>` : '';
    view.querySelector('#fr-others').innerHTML = others.length ? `<h2 class="sl-h">Well-known studios you have nothing of yet</h2><div class="fr-grid sl-grid sl-others">${others.map(otherCard).join('')}</div>` : '';
    view.querySelector('#dev-count').textContent = want ? plural(list.length, 'studio') : '';
    view.querySelectorAll('[data-sort]').forEach((b) => b.classList.toggle('on', b.dataset.sort === st.sort));
  };
  paint();
  find.addEventListener('input', () => { st.q = find.value; paint(); remember(); });
  view.addEventListener('click', (e) => {
    const o = e.target.closest('[data-sort]');
    if (o) st.sort = o.dataset.sort; else if (e.target.closest('[data-all]')) st.all = true; else return;
    paint(); remember();
  });
}
