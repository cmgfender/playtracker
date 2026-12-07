// The trophy case: your whole gaming life, every platform and all time. A plaque with the lifetime
// numbers, your records, your firsts, what is within reach, then every milestone, year by year.
//
// Milestones: your career, year by year, as badges - the round numbers of everything you have played,
// with the day each was reached as precisely as the evidence allows: the day for tracked play and
// achievement unlocks, "around March 2015" or "in 2015" for estimated history, "date unknown" for
// what only undated history reaches. What is coming up first; the highlights or everything; a
// category at a time.
import { esc, fmtDate, fmtMin, icon, api, plural, plat, cover } from '../app.js';
import { emptyState, shareButton, bindShare } from './shared.js';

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

export function badge(x) {
  const c = CAT[x.category] || CAT.playtime;
  return `<div class="ms-badge${x.basis === 'estimated' ? ' est' : ''}${x.day ? '' : ' nodate'}" style="--mc:var(--era-${[0, 2, 3, 6, 1, 9, 5][c.i]})">
    <div class="ms-top"><span class="ms-ic" title="${c.label}">${icon(c.icon)}</span><span class="ms-fig">${figure(x)}</span></div>
    <div class="ms-t">${words(x)}</div>
    ${x.detail ? `<div class="tiny muted">${esc(x.detail)}</div>` : ''}
    ${x.category === 'series' && x.subject ? `<a class="tiny link" href="/legend/series/${encodeURIComponent(x.subject)}" data-link>Its story in Legends</a>` : ''}
    <div class="ms-when"><span>${esc(whenReached(x))}</span>${HOW[x.basis] ? `<span class="tiny muted" title="How the day is known">${HOW[x.basis]}</span>` : ''}</div>
  </div>`;
}

function comingTile(x) {
  const c = CAT[x.category] || CAT.playtime;
  const unit = /hours$/.test(x.kind) ? 'h' : '';
  return `<div class="ms-next" style="--mc:var(--era-${[0, 2, 3, 6, 1, 9, 5][c.i]})">
    <div class="row between" style="gap:8px"><span class="ms-t">${words(x)}</span><span class="ms-ic sm">${icon(c.icon)}</span></div>
    <div class="ms-bar" role="img" aria-label="${x.percent}% of the way"><i style="width:${x.percent}%"></i></div>
    <div class="tiny muted">${Math.floor(x.current).toLocaleString()}${unit} of ${x.target.toLocaleString()}${unit} · ${x.percent}%</div></div>`;
}

const num = (x) => Number(x || 0).toLocaleString();
const hoursOf = (min) => Math.round((min || 0) / 60);
const monthName = (k) => new Date(`${k}-15T12:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const dayName = (d) => fmtDate(new Date(`${d}T12:00`).getTime(), { year: 'numeric', month: 'short', day: 'numeric' });
/** "Steam, PlayStation and Xbox" */
const andList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** The plaque: lifetime hours, games, achievements and the years they span, and the share of each platform. */
function plaque(life, m) {
  const year = m.first_day ? Number(m.first_day.slice(0, 4)) : null;
  const years = year ? new Date().getFullYear() - year : 0;
  const plats = life.platforms || [];
  const stats = [
    [num(life.games), life.games === 1 ? 'game' : 'games'],
    life.achievements ? [num(life.achievements), life.achievements === 1 ? 'achievement' : 'achievements'] : null,
    life.platinums ? [num(life.platinums), life.platinums === 1 ? 'platinum' : 'platinums'] : null,
    life.completed ? [num(life.completed), 'completed'] : null,
    m.total ? [num(m.total), m.total === 1 ? 'milestone' : 'milestones'] : null,
    years >= 1 ? [num(years), years === 1 ? 'year' : 'years'] : null,
  ].filter(Boolean);
  return `<section class="tc-plaque" aria-label="Your gaming life">
    <div class="tc-eyebrow">${icon('trophy', 'ic-16')}Every platform, all time</div>
    <div class="tc-big"><b>${num(hoursOf(life.minutes))}</b><span>hours played</span></div>
    <p class="tc-sub">${plats.length ? `On ${esc(andList(plats.map((x) => x.name)))}` : 'Across your library'}${year ? `, since ${m.first_precision === 'day' ? '' : 'about '}${year}` : ''}.</p>
    <div class="tc-stats">${stats.map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('')}</div>
    ${plats.length > 1 ? `<div class="tc-split" role="img" aria-label="${esc(plats.map((x) => `${x.name} ${hoursOf(x.minutes)} hours`).join(', '))}">${plats.map((x) => `<i style="flex:${x.minutes};background:${plat(x.platform).color}"></i>`).join('')}</div>
      <div class="tc-legend">${plats.map((x) => `<span><i style="background:${plat(x.platform).color}"></i>${esc(x.name)} <b>${num(hoursOf(x.minutes))}h</b></span>`).join('')}</div>` : ''}
  </section>`;
}

/** Personal records, all time: the most played game, the rarest unlock, the longest session, the biggest day, month and streak. */
function recordsGrid(life, r) {
  const game = (id, title) => `<a class="link" href="/game/${id}" data-link>${esc(title)}</a>`;
  const cards = [];
  if (life.top_game) {
    const g = life.top_game;
    cards.push(`<div class="tc-rec tc-rec-hero">${cover(g, 'tc-cover')}<div class="tc-rec-b"><div class="tc-lbl">Most played</div><div class="tc-fig">${num(hoursOf(g.minutes))}<small>h</small></div>
      <div class="tc-what">${game(g.game_id, g.title)}</div><div class="tiny muted">${Math.round(g.share * 100)}% of all your play</div></div></div>`);
  }
  if (life.rarest) {
    const a = life.rarest;
    cards.push(`<div class="tc-rec"><div class="tc-lbl">Rarest unlock</div><div class="tc-fig">${a.rarity}<small>%</small></div>
      <div class="tc-what">${esc(a.name || 'An achievement')}</div><div class="tiny muted">${game(a.game_id, a.title)}${a.unlocked_at ? ` · ${dayName(new Date(a.unlocked_at).toISOString().slice(0, 10))}` : ''}</div></div>`);
  }
  if (r?.longest_session) {
    const x = r.longest_session;
    cards.push(`<div class="tc-rec"><div class="tc-lbl">Longest session</div><div class="tc-fig">${esc(fmtMin(x.minutes))}</div>
      <div class="tc-what">${game(x.game_id, x.title)}</div><div class="tiny muted">${dayName(x.day)}</div></div>`);
  }
  if (r?.longest_streak) {
    const x = r.longest_streak;
    cards.push(`<div class="tc-rec"><div class="tc-lbl">Longest streak</div><div class="tc-fig">${num(x.days)}<small> days</small></div>
      <div class="tc-what">In a row</div><div class="tiny muted">${dayName(x.from)} to ${dayName(x.to)}</div></div>`);
  }
  if (r?.biggest_day) {
    cards.push(`<div class="tc-rec"><div class="tc-lbl">Biggest day</div><div class="tc-fig">${esc(fmtMin(r.biggest_day.minutes))}</div>
      <div class="tc-what">${dayName(r.biggest_day.day)}</div></div>`);
  }
  if (r?.best_month) {
    cards.push(`<div class="tc-rec"><div class="tc-lbl">Best month</div><div class="tc-fig">${num(hoursOf(r.best_month.minutes))}<small>h</small></div>
      <div class="tc-what">${esc(monthName(r.best_month.key))}</div></div>`);
  }
  if (!cards.length) return '';
  return `<section class="tc-sec" id="tc-records"><h2>Records</h2><div class="tc-recs">${cards.join('')}</div></section>`;
}

const FIRSTS = ['games', 'platforms', 'achievements', 'rare', 'ultra_rare', 'completions', 'platinums', 'day_one'];
/** The firsts of a career, oldest first: the first game, achievement, rare unlock, platinum, launch-day game. */
function firstsRow(m) {
  const xs = m.reached.filter((x) => x.value === 1 && FIRSTS.includes(x.kind) && x.day).sort((a, b) => (a.day < b.day ? -1 : 1));
  if (xs.length < 2) return '';
  return `<section class="tc-sec" id="tc-firsts"><h2>Firsts</h2><ol class="tc-firsts">${xs.map((x) => `<li><span class="tc-dot"></span><div><div class="tc-what">${words(x)}</div><div class="tiny muted">${esc(whenReached(x))}</div></div></li>`).join('')}</ol></section>`;
}

export async function milestonesPage(view, stale) {
  const q = new URLSearchParams(location.search);
  const st = { cat: CAT[q.get('category')] ? q.get('category') : '', every: q.get('show') === 'all' };
  const [m, life, rec] = await Promise.all([
    api('/stats/milestones?all=true&limit=1000'),
    api('/stats/trophy-case').catch(() => null),
    api('/stats/records?range=all').catch(() => null),
  ]);
  if (stale()) return;
  const firstYear = m.first_day ? m.first_day.slice(0, 4) : null;
  view.innerHTML = `<div class="page-h"><div><h1>Trophy case</h1><p>${m.total ? `Your whole gaming life, back to ${firstYear ? `${m.first_precision === 'day' ? '' : 'about '}${firstYear}` : 'before tracking'}` : 'The round numbers of your gaming life, from the first game on'}</p></div>${life && (life.minutes || life.games) ? shareButton('.tc-plaque', 'My gaming life', `${num(hoursOf(life.minutes))} hours, ${num(life.games)} ${life.games === 1 ? 'game' : 'games'}, every platform. Tracked with Vestigo.`) : ''}</div>
    ${life && (life.minutes || life.games) ? plaque(life, m) + recordsGrid(life, rec) + firstsRow(m) + '<h2 class="tc-h2">Milestones, year by year</h2>' : ''}
    <div id="ms-page"></div>`;
  bindShare(view);
  const host = view.querySelector('#ms-page');
  if (!m.total && !m.coming.some((x) => x.current > 0)) {
    host.innerHTML = `<div class="card">${emptyState('trophy', 'No milestones yet', 'Connect Steam, Xbox or PlayStation (or add a game with the hours you played): every hour, game and achievement of your history counts, from the first one on.', `<a class="btn primary" href="/accounts?add=1" data-link>${icon('plus')}Connect an account</a>`)}</div>`;
    return;
  }
  const paint = () => {
    const list = m.reached.filter((x) => (!st.cat || x.category === st.cat) && (st.every || x.notable));
    const years = new Map();
    for (const x of list) { const y = x.day ? x.day.slice(0, 4) : 'unknown'; if (!years.has(y)) years.set(y, []); years.get(y).push(x); }
    const coming = m.coming.filter((x) => x.current > 0 && (!st.cat || x.category === st.cat)).slice(0, 8);
    host.innerHTML = `<div class="row wrap between" style="gap:10px;margin-bottom:14px">
        <div class="chips" role="group" aria-label="Category"><button class="chip${st.cat ? '' : ' on'}" data-cat="" aria-pressed="${!st.cat}">All <span class="dim">${m.total}</span></button>${CATS.filter(([k]) => m.categories[k]).map(([k, l]) => `<button class="chip${st.cat === k ? ' on' : ''}" data-cat="${k}" aria-pressed="${st.cat === k}">${l} <span class="dim">${m.categories[k]}</span></button>`).join('')}</div>
        <div class="seg" aria-label="Show"><button data-every="0" class="${st.every ? '' : 'on'}">Highlights</button><button data-every="1" class="${st.every ? 'on' : ''}">Everything</button></div></div>
      ${coming.length ? `<div class="card" id="ms-next"><div class="card-h"><h2>Within reach</h2><span class="tiny muted">nearest first</span></div><div class="ms-next-grid">${coming.map(comingTile).join('')}</div></div>` : ''}
      ${list.length ? [...years].map(([y, xs]) => `<section class="ms-year" data-year="${y}"><div class="ms-yh"><h2>${y === 'unknown' ? 'Date unknown' : y}</h2><span class="tiny muted">${plural(xs.length, 'milestone')}${y !== 'unknown' && xs.every((x) => x.basis === 'estimated') ? ' · before tracking' : ''}</span></div>
          <div class="ms-grid">${xs.map(badge).join('')}</div></section>`).join('')
        : `<div class="card"><p class="muted" style="margin:0">Nothing here yet${st.every ? '' : ': the highlights are the highest rungs of each kind, and Everything shows the rest'}.</p></div>`}
      <p class="tiny muted">Dated from tracked play, achievement unlocks and the platforms’ dates to the day; from estimated history to the month or the year it most likely was (shown hatched). Streaks, days and sessions count tracked play only.</p>`;
  };
  paint();
  host.addEventListener('click', (e) => {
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
  });
}
