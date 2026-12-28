// The trophy case: what you have earned, every platform and all time. Not the hours (Activity and You
// tell those): the honours. A lit cabinet first, its shelves holding your best trophies (Vestigo's
// milestones, each in the metal its effort earns), your platinums and 100% games, and your rarest
// unlocks; then your personal bests, your firsts, the trophies next in line, and every one, year by year.
//
// Milestones: your career, year by year, as badges - the round numbers of everything you have played,
// with the day each was reached as precisely as the evidence allows: the day for tracked play and
// achievement unlocks, "around March 2015" or "in 2015" for estimated history, "date unknown" for
// what only undated history reaches. What is coming up first; the highlights or everything; a
// category at a time.
import { esc, fmtDate, fmtMin, bigTime, icon, api, plural, cover, imgSrc, monogram } from '../app.js';
import { emptyState, shareButton, bindShare, fmtRarity, dayKey } from './shared.js';
import { secretDoor, secretsPage } from './secret-trophies.js';
import { BRAND } from '../brand.js';
import { shows, shownTrophies } from '../show.js';

export const CATS = [
  ['playtime', 'Playtime', 'clock'], ['library', 'Library', 'library'], ['genres', 'Genres', 'grid'], ['series', 'Series', 'merge'],
  ['achievements', 'Achievements', 'trophy'], ['career', 'Career', 'trail'], ['habits', 'Habits', 'flame'],
];
const CAT = Object.fromEntries(CATS.map(([k, l, ic], i) => [k, { label: l, icon: ic, i }]));

/** When it was reached, as precisely as it is known. */
export function whenReached(x, { short = false } = {}) {
  if (!x.day) return 'Date unknown';
  const t = new Date(`${x.day}T12:00`).getTime();
  if (x.precision === 'year') return `In ${x.day.slice(0, 4)}`;
  if (x.precision === 'month') return `Around ${fmtDate(t, { month: short ? 'short' : 'long', year: 'numeric' })}`;
  return fmtDate(t, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** The big figure on a badge: "1,000h", "50,000G", "10 yrs", "1st". */
function figure(x) {
  const v = x.value;
  if (/hours$/.test(x.kind) || x.kind === 'long_session') return `${v.toLocaleString()}<small>h</small>`;
  if (x.kind === 'gamerscore') return `${v >= 100000 ? `${v / 1000}k` : v.toLocaleString()}<small>G</small>`;
  if (['series_years', 'career_years', 'retro'].includes(x.kind)) return `${v}<small>${v === 1 ? 'yr' : 'yrs'}</small>`;
  if (v === 1) return '1<small>st</small>';
  if (['games', 'platforms', 'genres', 'series'].includes(x.kind) && x.subject) { const t = v % 100; return `${v.toLocaleString()}<small>${t >= 11 && t <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][v % 10] || 'th'}</small>`; }
  return v.toLocaleString();
}

/** A milestone's words, its game a link. */
function words(x) {
  const t = esc(x.text);
  return x.game_id && x.title ? t.replace(esc(x.title), () => `<a class="link" href="/game/${x.game_id}" data-link>${esc(x.title)}</a>`) : t;
}

const HOW = { estimated: 'from play before tracking', unlock: 'an achievement unlock', platform: 'the platform’s first played date', tracked: '', undated: 'from history with no date' };

/** The four metals, highest first; a milestone's `grade` names one. */
export const GRADE = Object.fromEntries([['platinum', 'Platinum'], ['gold', 'Gold'], ['silver', 'Silver'], ['bronze', 'Bronze']].map(([key, label], rank) => [key, { key, label, rank }]));
const METALS = Object.keys(GRADE);

/** The gradients every trophy on the page is cast in, drawn once: a metal looks the same in either theme. */
const CAST = { platinum: ['#f4f8ff', '#b8cdf2', '#6f86ad'], gold: ['#fff0b8', '#e9b949', '#9a6a0c'], silver: ['#ffffff', '#c4cad4', '#7d8594'], bronze: ['#f6c8a0', '#d08a52', '#8a4a1e'] };
const metalDefs = () => `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>${METALS.map((k) => `
  <linearGradient id="tm-${k}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${CAST[k][0]}"/><stop offset=".45" stop-color="${CAST[k][1]}"/><stop offset="1" stop-color="${CAST[k][2]}"/></linearGradient>`).join('')}</defs></svg>`;

/** A cup on a stem and foot, in `metal`; 'ghost' draws its outline only (a trophy not won yet). */
function cup(metal, mode = '') {
  const f = mode === 'ghost' ? 'none' : `url(#tm-${metal})`;
  const st = mode === 'ghost' ? 'stroke="currentColor" stroke-width="2" stroke-dasharray="3 3"' : `stroke="${CAST[metal][2]}" stroke-width="1"`;
  return `<svg class="tc-cup" viewBox="0 0 64 72" aria-hidden="true">
    <path d="M14 8h36v14c0 11-8 20-18 20S14 33 14 22z" fill="${f}" ${st}/>
    <path d="M14 12H6c0 9 4 15 10 16M50 12h8c0 9-4 15-10 16" fill="none" ${mode === 'ghost' ? st : `stroke="url(#tm-${metal})" stroke-width="4" stroke-linecap="round"`}/>
    <path d="M28 42h8v10h-8z" fill="${f}" ${st}/>
    <path d="M20 52h24l3 8H17z" fill="${f}" ${st}/>
    ${mode === 'ghost' ? '' : '<path d="M20 12c0 6 1 11 4 15" stroke="#fff" stroke-opacity=".55" stroke-width="3" stroke-linecap="round" fill="none"/>'}
  </svg>`;
}

/** An achievement as a medal: its own icon in a ring of the metal its rarity earns, or a struck medal with its initials when the platform gave none (TrueAchievements, some 360 lists). */
const rarityMetal = (r) => (r < 1 ? 'platinum' : r < 5 ? 'gold' : r < 15 ? 'silver' : 'bronze');
function medal(a) {
  const k = rarityMetal(a.rarity);
  const face = a.icon_url
    ? `<img loading="lazy" decoding="async" ${imgSrc(a.icon_url, 128)} alt="" data-fail="ini" data-ini="${esc(monogram(a.name || a.title))}">`
    : `<span class="tc-ini">${esc(monogram(a.name || a.title))}</span>`;
  return `<span class="tc-medal" style="--mc:var(--m-${k})"><svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="30" fill="url(#tm-${k})"/><circle cx="32" cy="32" r="24" fill="none" stroke="${CAST[k][2]}" stroke-opacity=".6" stroke-width="1.5"/></svg>${face}</span>`;
}

export function badge(x) {
  const c = CAT[x.category] || CAT.playtime;
  const g = GRADE[x.grade] || GRADE.bronze;
  return `<div class="ms-badge m-${g.key}${x.basis === 'estimated' ? ' est' : ''}${x.day ? '' : ' nodate'}" style="--mc:var(--m-${g.key})">
    <div class="ms-top"><span class="ms-ic" title="${c.label} · ${g.label}">${icon(c.icon)}</span><span class="ms-fig">${figure(x)}</span></div>
    <div class="ms-t">${words(x)}</div>
    ${x.detail ? `<div class="tiny muted">${esc(x.detail)}</div>` : ''}
    ${x.category === 'series' && x.subject ? `<a class="tiny link" href="/legend/series/${encodeURIComponent(x.subject)}" data-link>Its story in Legends</a>` : ''}
    <div class="ms-when"><span>${esc(whenReached(x))}</span>${HOW[x.basis] ? `<span class="tiny muted" title="How the day is known">${HOW[x.basis]}</span>` : ''}</div>
  </div>`;
}

/** How far along, rounded as totals are elsewhere (216.6h is "217h" on the game too), but never the target itself before it is reached. */
const shownSoFar = (cur, target) => Math.min(Math.round(cur), cur < target ? Math.ceil(target) - 1 : Infinity);
/** "At your pace, around Dec 22": when an hour mark falls if the last 30 days go on (the server's eta). */
const etaLine = (x) => (x.eta ? `<div class="tiny muted ms-eta">At your pace, around ${esc(fmtDate(new Date(`${x.eta}T12:00`).getTime(), { month: 'short', day: 'numeric', ...(x.eta.slice(0, 4) !== String(new Date().getFullYear()) ? { year: 'numeric' } : {}) }))}</div>` : '');
function comingTile(x) {
  const g = GRADE[x.grade] || GRADE.bronze;
  const unit = /hours$/.test(x.kind) ? 'h' : '';
  return `<div class="ms-next" style="--mc:var(--m-${g.key})">
    <div class="row" style="gap:10px;align-items:flex-start"><span class="tc-ghost" title="${g.label}">${cup(g.key, 'ghost')}</span><span class="ms-t grow">${words(x)}<span class="tc-metal">${g.label}</span></span></div>
    <div class="ms-bar" role="img" aria-label="${x.percent}% of the way"><i style="width:${x.percent}%"></i></div>
    <div class="tiny muted">${unit && x.current > 0 && x.current < 1 ? 'Under 1h' : `${shownSoFar(x.current, x.target).toLocaleString()}${unit}`} of ${x.target.toLocaleString()}${unit} · ${x.percent}%</div>${etaLine(x)}</div>`;
}

const num = (x) => Number(x || 0).toLocaleString();
const hoursOf = (min) => Math.round((min || 0) / 60);
/** The figure of a record in whole hours, or its minutes when it is under one. */
const wholeHours = (min) => (min < 60 ? bigTime(fmtMin(min)) : `${num(hoursOf(min))}<small>h</small>`);
const monthName = (k) => new Date(`${k}-15T12:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const dayName = (d) => fmtDate(new Date(`${d}T12:00`).getTime(), { year: 'numeric', month: 'short', day: 'numeric' });
/** "Steam, PlayStation and Xbox" */
const andList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

const FIRST_KINDS = ['games', 'platforms', 'achievements', 'rare', 'ultra_rare', 'completions', 'platinums', 'day_one'];
/** The best of the collection: of each kind its highest trophy, the rarest metal first. */
function bestTrophies(reached, n = 12) {
  const best = new Map();
  for (const x of reached) {
    if (x.value === 1 && FIRST_KINDS.includes(x.kind)) continue; // the firsts have a shelf of their own
    const was = best.get(x.kind);
    if (!was || x.tier > was.tier) best.set(x.kind, x);
  }
  const rank = (x) => GRADE[x.grade]?.rank ?? 3;
  return [...best.values()].sort((a, b) => rank(a) - rank(b) || (a.day && b.day ? (a.day < b.day ? 1 : -1) : a.day ? -1 : 1)).slice(0, n);
}

function trophy(x) {
  const g = GRADE[x.grade] || GRADE.bronze;
  return `<li class="tc-tr m-${g.key}${x.basis === 'estimated' ? ' est' : ''}">
    <div class="tc-obj">${cup(g.key)}<span class="tc-plinth">${figure(x)}</span></div>
    <div class="tc-cap"><span class="tc-metal">${g.label}</span><span class="tc-capt">${words(x)}</span><span class="tiny muted whole">${esc(whenReached(x, { short: true }))}</span></div>
  </li>`;
}

function setTile(x) {
  const plat = x.kind === 'platinum';
  const when = x.done_at ? dayName(dayKey(x.done_at)) : '';
  return `<li class="tc-set"><a href="/game/${x.game_id}" data-link class="tc-set-a">${cover(x, 'tc-set-cover')}
    <span class="tc-set-badge ${plat ? 'plat' : 'full'}" title="${plat ? 'Platinum' : 'Every achievement'}">${plat ? `${cup('platinum')}` : '100%'}</span></a>
    <div class="tc-cap"><span class="tc-capt"><a class="link" href="/game/${x.game_id}" data-link>${esc(x.title)}</a></span><span class="tiny muted">${plat ? 'Platinum' : `All ${num(x.achievements)}`}${when ? ` · <span class="whole">${when}</span>` : ''}</span></div></li>`;
}

function rareTile(a) {
  return `<li class="tc-rare">${medal(a)}
    <div class="tc-cap"><span class="tc-pct">${fmtRarity(a.rarity).slice(0, -1)}<small>%</small></span><span class="tc-capt">${esc(a.name || 'An achievement')}</span><span class="tiny muted"><a class="link" href="/game/${a.game_id}" data-link>${esc(a.title)}</a></span></div></li>`;
}

const shelf = (title, note, items, cls = '') => `<div class="tc-row"><div class="tc-row-h"><h2>${title}</h2>${note ? `<span class="tiny muted">${note}</span>` : ''}</div>
  <ul class="tc-shelf ${cls}" role="list">${items}</ul></div>`;

/** The cabinet: the tally of every metal, then the shelves. */
function trophyCase(life, m) {
  const year = m.first_day ? Number(m.first_day.slice(0, 4)) : null;
  const best = bestTrophies(m.reached);
  const g = m.grades || {};
  const sets = shows('achievements') ? life?.shelf || [] : [];
  const rares = shows('rarity') ? life?.rarest_list || [] : [];
  const plats = (life?.platforms || []).map((x) => x.name);
  const line = [life?.minutes ? (life.minutes < 60 ? plural(life.minutes, 'minute') : plural(hoursOf(life.minutes), 'hour')) : '', life?.games ? plural(life.games, 'game') : '', plats.length ? `on ${andList(plats)}` : ''].filter(Boolean).join(', ');
  return `<section class="tc-case" aria-label="Your trophy case">
    <div class="tc-case-h">
      <div class="grow"><div class="tc-eyebrow">${icon('trophy', 'ic-16')}Every platform, all time</div>
        <div class="tc-big"><b>${num(m.total)}</b><span>${m.total === 1 ? 'trophy' : 'trophies'} earned</span></div>
        ${line ? `<p class="tc-sub">From ${esc(line)}${year ? `, since ${m.first_precision === 'day' ? '' : 'about '}${year}` : ''}.</p>` : ''}</div>
      <ul class="tc-tally" role="list" aria-label="By metal">${METALS.filter((k) => g[k] || !m.total).map((k) => `<li class="${g[k] ? '' : 'none'}"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="url(#tm-${k})"/></svg><b>${num(g[k] || 0)}</b><span>${GRADE[k].label}</span></li>`).join('')}</ul>
    </div>
    ${best.length ? shelf('Your best', 'the highest of each kind', best.map(trophy).join(''), 'tc-shelf-trophies') : ''}
    ${sets.length ? shelf('Platinums and 100%', plural(Math.max(life.completed || 0, sets.length), 'game'), sets.slice(0, 24).map(setTile).join(''), 'tc-shelf-sets') : ''}
    ${rares.length ? shelf('Rarest unlocks', 'of all players, the fewest have these', rares.map(rareTile).join(''), 'tc-shelf-rare') : ''}
    ${!sets.length && life?.achievements && shows('achievements') ? '<p class="tc-hint">Unlock every achievement in a game, or its platinum, and it takes a place on this shelf.</p>' : ''}
  </section>`;
}

/** Personal records, all time: the most played game, the rarest unlock, the longest session, the biggest day, month and streak. */
function recordsGrid(life, r) {
  const game = (id, title) => `<a class="link" href="/game/${id}" data-link>${esc(title)}</a>`;
  const cards = [];
  if (life.top_game) {
    const g = life.top_game;
    cards.push(`<div class="tc-rec tc-rec-hero">${cover(g, 'tc-cover')}<div class="tc-rec-b"><div class="tc-lbl">Most played</div><div class="tc-fig">${wholeHours(g.minutes)}</div>
      <div class="tc-what">${game(g.game_id, g.title)}</div><div class="tiny muted">${Math.round(g.share * 100)}% of all your play</div></div></div>`);
  }
  if (r?.longest_session) {
    const x = r.longest_session;
    cards.push(`<div class="tc-rec"><div class="tc-lbl">Longest session</div><div class="tc-fig">${bigTime(fmtMin(x.minutes))}</div>
      <div class="tc-what">${game(x.game_id, x.title)}</div><div class="tiny muted">${dayName(x.day)}</div></div>`);
  }
  if (r?.longest_streak && shows('streaks')) {
    const x = r.longest_streak;
    cards.push(`<div class="tc-rec"><div class="tc-lbl">Longest streak</div><div class="tc-fig">${num(x.days)}<small> ${x.days === 1 ? 'day' : 'days'}</small></div>
      <div class="tc-what">In a row</div><div class="tiny muted"><span class="whole">${dayName(x.from)}</span> to <span class="whole">${dayName(x.to)}</span></div></div>`);
  }
  if (r?.biggest_day) {
    cards.push(`<div class="tc-rec"><div class="tc-lbl">Biggest day</div><div class="tc-fig">${bigTime(fmtMin(r.biggest_day.minutes))}</div>
      <div class="tc-what">${dayName(r.biggest_day.day)}</div></div>`);
  }
  if (r?.best_month) {
    cards.push(`<div class="tc-rec"><div class="tc-lbl">Best month</div><div class="tc-fig">${wholeHours(r.best_month.minutes)}</div>
      <div class="tc-what">${esc(monthName(r.best_month.key))}</div></div>`);
  }
  if (!cards.length) return '';
  return `<section class="tc-sec" id="tc-records"><h2>Personal bests</h2><div class="tc-recs">${cards.join('')}</div></section>`;
}

/** The firsts of a career, oldest first: the first game, achievement, rare unlock, platinum, launch-day game. */
function firstsRow(m) {
  const xs = m.reached.filter((x) => x.value === 1 && FIRST_KINDS.includes(x.kind) && x.day).sort((a, b) => (a.day < b.day ? -1 : 1));
  if (xs.length < 2) return '';
  return `<section class="tc-sec" id="tc-firsts"><h2>Firsts</h2><ol class="tc-firsts">${xs.map((x) => `<li><span class="tc-dot"></span><div><div class="tc-what">${words(x)}</div><div class="tiny muted">${esc(whenReached(x))}</div></div></li>`).join('')}</ol></section>`;
}

export async function milestonesPage(view, stale) {
  const q = new URLSearchParams(location.search);
  if (q.get('view') === 'secrets') return secretsPage(view, stale, q);
  const st = { cat: CAT[q.get('category')] ? q.get('category') : '', every: q.get('show') === 'all' };
  const [all, life, rec] = await Promise.all([
    api('/stats/milestones?all=true&limit=1000'),
    api('/stats/trophy-case').catch(() => null),
    api('/stats/records?range=all').catch(() => null),
  ]);
  if (stale()) return;
  const m = shownTrophies(all);
  // A bookmark can outlive the trophies available under What to show.
  if (q.has('category') && !CATS.some(([k]) => k === st.cat && m.categories[k])) {
    st.cat = '';
    const url = new URL(location.href);
    url.searchParams.delete('category');
    history.replaceState(history.state, '', url);
  }
  const firstYear = m.first_day ? m.first_day.slice(0, 4) : null;
  const has = m.total || (life && (life.minutes || life.games));
  const g = m.grades || {};
  const medals = METALS.filter((k) => g[k]).map((k) => `${num(g[k])} ${GRADE[k].label.toLowerCase()}`).join(', ');
  const coming = m.coming.filter((x) => x.current > 0).slice(0, 6);
  view.innerHTML = `${metalDefs()}<div class="page-h tc-head"><div><h1>Trophy case</h1><p>${m.total ? `What you have earned, every platform, back to ${firstYear ? `${m.first_precision === 'day' ? '' : 'about '}${firstYear}` : 'before tracking'}` : 'What you earn, from the first game on'}</p><p class="small muted tc-about">${BRAND.name}’s own awards for your play, not PlayStation trophies or Xbox achievements${shows('achievements') ? ': those are under <a class="link" href="/achievements" data-link>Achievements</a>' : ''}.</p></div>${m.total ? shareButton('.tc-case', 'My trophy case', `${num(m.total)} trophies${medals ? ` (${medals})` : ''} across my whole gaming life. Tracked with ${BRAND.name}.`, {
    kicker: 'My trophy case', foot: 'Every platform, all time', big: num(m.total), bigLabel: m.total === 1 ? 'trophy for my gaming life' : 'trophies for my gaming life', title: medals ? medals[0].toUpperCase() + medals.slice(1) : '',
    rows: [life?.minutes && ['Hours played', num(Math.round(life.minutes / 60))], life?.games && ['Games', num(life.games)], life?.achievements && shows('achievements') && ['Achievements', num(life.achievements)], firstYear && ['Since', firstYear]].filter(Boolean),
  }) : ''}</div>
    ${secretDoor(q)}
    ${has ? trophyCase(life, m) : ''}
    ${coming.length ? `<section class="tc-sec" id="ms-next"><div class="tc-sec-h"><h2>Next on the shelf</h2><span class="tiny muted">nearest first</span></div><div class="card"><div class="ms-next-grid">${coming.map(comingTile).join('')}</div></div></section>` : ''}
    ${has && life ? recordsGrid(life, rec) + firstsRow(m) : ''}
    ${m.total ? '<h2 class="tc-h2">Every trophy, year by year</h2>' : ''}
    <div id="ms-page"></div>`;
  bindShare(view);
  const host = view.querySelector('#ms-page');
  if (!m.total && !m.coming.some((x) => x.current > 0)) {
    host.innerHTML = `<div class="card">${emptyState('trophy', 'Nothing in your trophy case yet', 'Connect Steam, Xbox, PlayStation or Nintendo (or add a game with the hours you played): every hour, game and achievement of your history counts, from the first one on.', `<a class="btn primary" href="/accounts?add=1" data-link>${icon('plus')}Connect an account</a>`)}</div>`;
    return;
  }
  const paint = () => {
    const rank = (x) => GRADE[x.grade]?.rank ?? 3;
    const list = m.reached.filter((x) => (!st.cat || x.category === st.cat) && (st.every || x.notable));
    const years = new Map();
    for (const x of list) { const y = x.day ? x.day.slice(0, 4) : 'unknown'; if (!years.has(y)) years.set(y, []); years.get(y).push(x); }
    // the years open until about a screen or two of trophies; an older year opens when asked
    const room = matchMedia('(max-width: 600px)').matches ? 12 : 40;
    let shown = 0;
    const open = (xs) => { const yes = !shown || shown + xs.length <= room; shown += xs.length; return yes; };
    host.innerHTML = `<div class="row wrap between" style="gap:10px;margin-bottom:14px">
        <div class="chips" role="group" aria-label="Category"><button class="chip${st.cat ? '' : ' on'}" data-cat="" aria-pressed="${!st.cat}">All <span class="dim">${m.total.toLocaleString()}</span></button>${CATS.filter(([k]) => m.categories[k]).map(([k, l]) => `<button class="chip${st.cat === k ? ' on' : ''}" data-cat="${k}" aria-pressed="${st.cat === k}">${l} <span class="dim">${m.categories[k].toLocaleString()}</span></button>`).join('')}</div>
        <div class="seg" role="group" aria-label="Show"><button data-every="0" aria-pressed="${!st.every}" class="${st.every ? '' : 'on'}">Highlights</button><button data-every="1" aria-pressed="${st.every}" class="${st.every ? 'on' : ''}">Everything</button></div></div>
      ${list.length ? [...years].map(([y, xs]) => `<details class="ms-year" data-year="${y}"${open(xs) ? ' open' : ''}><summary class="ms-yh"><h2>${y === 'unknown' ? 'Date unknown' : y}</h2><span class="tiny muted">${plural(xs.length, 'trophy', 'trophies')}${y !== 'unknown' && xs.every((x) => x.basis === 'estimated') ? ' · before tracking' : ''}</span>${icon('chevR', 'ic-16')}</summary>
          <div class="ms-grid${xs.length > 14 ? ' cut' : ''}">${[...xs].sort((a, b) => rank(a) - rank(b)).map(badge).join('')}</div>${xs.length > 14 ? `<button type="button" class="btn sm ms-all">Show all ${xs.length}</button>` : ''}</details>`).join('')
        : `<div class="card"><p class="muted" style="margin:0">Nothing here yet${st.every ? '' : ': the highlights are the highest rungs of each kind, and Everything shows the rest'}.</p></div>`}
      <p class="tiny muted">Dated from tracked play${shows('achievements') ? ', achievement unlocks' : ''} and the platforms’ dates to the day; from estimated history to the month or the year it most likely was (shown hatched). The metal is set by effort: ${andList(['2,500 hours', shows('streaks') && '100 days in a row', shows('achievements') && '50 platinums'].filter(Boolean)).replace(' and ', ' or ')} is gold, whoever you are. ${shows('streaks') ? 'Streaks, days' : 'Days'} and sessions count tracked play only.</p>`;
  };
  paint();
  host.addEventListener('click', (e) => {
    const all = e.target.closest('.ms-all'); // (phone: a year's first dozen, the rest when asked)
    if (all) {
      const grid = all.previousElementSibling;
      const next = grid.children[12];
      grid.classList.remove('cut');
      all.remove();
      next.tabIndex = -1;
      next.focus({ preventScroll: true });
      return;
    }
    const c = e.target.closest('[data-cat]');
    const v = e.target.closest('[data-every]');
    if (!c && !v) return;
    if (c) st.cat = c.dataset.cat;
    if (v) st.every = v.dataset.every === '1';
    const u = new URL(location.href);
    st.cat ? u.searchParams.set('category', st.cat) : u.searchParams.delete('category');
    st.every ? u.searchParams.set('show', 'all') : u.searchParams.delete('show');
    history.replaceState(history.state, '', u);
    paint();
    const target = c ? `[data-cat="${st.cat}"]` : `[data-every="${v.dataset.every}"]`;
    host.querySelector(target)?.focus({ preventScroll: true });
  });
}
