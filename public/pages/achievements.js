import { $, esc, icon, api, plat, platDot, plural, cover, fmtDate, toast, outdated } from '../app.js';
import { achIcon, rarityText, emptyState, whoShort, RARE } from './shared.js';
import { BRAND } from '../brand.js';
import { shows } from '../show.js';

// =====================================================================
// Achievements: every achievement and trophy across games (GET /achievements/overview). What an
// Xbox or PlayStation player looks for first; the Trophy case beside it is Vestigo's own awards.
// The platform buttons narrow the whole page (?platform=), a year's bar the unlocks listed (?year=).
// =====================================================================
const num = (n) => Number(n || 0).toLocaleString();
const SHOWN = 5; // rows of a list before "Show more"
const LISTED = 24; // rows asked for
const YEARS = 30; // bars at most, the latest ones

/** Unlocks a year as bars; a bar lists that year's unlocks below. */
function yearBars(years, chosen) {
  if (years.length < 2) return '';
  const to = years.at(-1).year; const from = Math.max(years[0].year, to - YEARS + 1); const span = to - from + 1;
  const of = new Map(years.map((y) => [y.year, y.unlocked]));
  const most = Math.max(...years.filter((y) => y.year >= from).map((y) => y.unlocked));
  const each = span <= 10 ? 1 : span <= 20 ? 2 : 5;
  return `<div class="ty ao-years${chosen ? ' picked' : ''}" role="group" aria-label="Unlocks by year">${Array.from({ length: span }, (_, i) => {
    const y = from + i; const n = of.get(y) || 0; const on = y === chosen;
    const name = `<span class="ty-y">${on || (!((to - y) % each) && !(chosen && Math.abs(chosen - y) < each)) ? (span > 8 ? `’${String(y).slice(2)}` : y) : ''}</span>`;
    const said = `${y}: ${plural(n, 'unlock')}`;
    return n ? `<button type="button" data-year="${y}" aria-pressed="${on}" title="${said}" aria-label="${said}"><span class="ty-n">${on || (!chosen && n === most) ? num(n) : ''}</span><i style="height:${Math.max(4, Math.round((n / most) * 72))}px"></i>${name}</button>`
      : `<span class="ty-none"><i></i>${name}</span>`;
  }).join('')}</div>`;
}

const tile = (label, value, sub) => `<div class="kpi"><div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub}</div></div>`;

/** The four figures under the total: those a platform doesn't have make room for the next. */
function tiles(t) {
  return [
    t.average != null && tile('Completion', `${t.average < 10 ? t.average : Math.round(t.average)}%`, 'in games you’ve started'),
    tile('Last 30 days', num(t.last_30_days), t.last_30_days === 1 ? 'unlock' : 'unlocks'),
    t.points_total != null && tile('Gamerscore', num(t.points), `of ${num(t.points_total)}`),
    tile('At 100%', num(t.completed), t.platinum ? `${plural(t.platinum, 'platinum', 'platinums')}` : t.completed === 1 ? 'game' : 'games'),
    shows('rarity') && t.rare > 0 && tile('Rare', num(t.rare), `under ${RARE}% of players`),
    tile('Games', num(t.games_unlocked), 'with an unlock'),
  ].filter(Boolean).slice(0, 4).join('');
}

// when, points and grade: a line may end after a dot, never inside a date or in front of a dot
const tail = (x) => [x.unlocked_at && fmtDate(x.unlocked_at, { month: 'short', day: 'numeric', year: 'numeric' }).replace(/ /g, '\u00a0'), x.points && `${x.points}G`, x.grade && esc(x.grade[0].toUpperCase() + x.grade.slice(1))]
  .filter(Boolean).map((t) => `\u00a0· ${t}`).join('');
const achRow = (x) => `<a class="item ach-row" href="/game/${x.game_id}" data-link>${achIcon(x, { size: 36 })}<div class="grow"><div class="ttl ellipsis">${esc(x.name || 'Achievement')}</div><div class="sub ach-sub"><span class="ach-t">${platDot(x.platform)}${esc(x.title)}${x.account_label ? ` · ${esc(whoShort(x))}` : ''}</span><span>${tail(x)}</span></div></div>${rarityText(x)}</a>`;
const gameRow = (g, sub, more = '') => `<a class="item" href="/game/${g.game_id}" data-link>${cover(g, 'sm')}<div class="grow"><div class="ttl ellipsis">${esc(g.title)}</div><div class="sub">${sub}</div>${more}</div>${icon('chevR', 'ic-16 chev')}</a>`;
const closeRow = (g) => gameRow(g, `${platDot(g.platform)}${g.account_label ? `${esc(whoShort(g))} · ` : ''}${g.left === 1 ? 'One left' : `${num(g.left)} left`} · ${num(g.unlocked)} of ${num(g.total)}`,
  `<div class="ms-bar ao-bar" aria-hidden="true"><i style="width:${Math.min(100, g.percent)}%"></i></div>`);
const doneRow = (g) => gameRow(g, `${(g.platforms || [g.platform]).map(platDot).join('')}${g.platinum ? 'Platinum' : `All ${num(g.total)}`}${g.completed_at ? ` · ${fmtDate(g.completed_at, { month: 'short', year: 'numeric' })}` : ''}`);

/** A card with its first rows, the rest behind a button; `all` is where every one of them is. */
function listCard(id, title, sub, rows, all = '') {
  if (!rows.length) return '';
  const rest = rows.slice(SHOWN);
  const more = rest.length ? `<button type="button" class="btn sm" data-ao-more>Show ${rest.length} more</button>` : '';
  return `<section class="card" id="${id}"><div class="card-h"><h2>${title}</h2>${sub ? `<span class="tiny muted">${sub}</span>` : ''}</div>
    <div class="list">${rows.slice(0, SHOWN).join('')}</div>${rest.length ? `<div class="list ao-rest" hidden>${rest.join('')}</div>` : ''}
    ${more || all ? `<div class="row wrap ao-foot">${more}${all}</div>` : ''}</section>`;
}

export async function achievementsPage(view, stale) {
  const q = new URLSearchParams(location.search);
  let platform = q.get('platform') || '';
  let year = /^(19[7-9]\d|2\d{3})$/.test(q.get('year') || '') ? Number(q.get('year')) : null;
  const ask = () => api(`/achievements/overview?${new URLSearchParams({ limit: LISTED, ...(platform && { platform }), ...(year && { year }) })}`);
  let o = await ask();
  if (stale()) return;
  // a link can outlive the account it was of
  if (platform && !o.platforms.some((p) => p.platform === platform)) { platform = ''; year = null; o = await ask(); if (stale()) return; }
  const head = '<div class="page-h"><div><h1>Achievements</h1><p>Every achievement and trophy from your platforms, across all your games</p></div></div>';
  if (!o.totals.total) {
    view.innerHTML = `${head}<div class="card">${emptyState('trophy', 'No achievements yet', 'Once an account with achievements or trophies (Steam, Xbox, PlayStation) has synced, they all show up here.', '<a class="btn primary" href="/accounts" data-link>Connect an account</a>')}</div>`;
    return;
  }
  const everywhere = o.platforms.reduce((a, p) => a + p.unlocked, 0);
  const chip = (p, name, n) => `<button type="button" class="chip" data-plat="${esc(p)}">${p ? platDot(p) : ''}${esc(name)} · ${num(n)}</button>`;
  view.innerHTML = `${head}
    ${o.platforms.length > 1 ? `<div class="chips ao-chips" role="group" aria-label="Platform">${chip('', 'All', everywhere)}${o.platforms.map((p) => chip(p.platform, plat(p.platform).label, p.unlocked)).join('')}</div>` : ''}
    <div id="ao-body"></div>
    <p class="small muted" style="margin-top:16px">Looking for ${BRAND.name}’s own awards for your play? They are in the <a class="link" href="/milestones" data-link>Trophy case</a>.</p>`;
  const body = $('#ao-body');

  const draw = () => {
    const t = o.totals;
    const inYear = year ? o.years.find((y) => y.year === year)?.unlocked || 0 : 0;
    const inLibrary = (query, text) => `<a class="link small" href="/library?${new URLSearchParams({ ...query, ...(platform && { platform }) }).toString().replace(/&/g, '&amp;')}" data-link>${text}</a>`;
    for (const b of view.querySelectorAll('[data-plat]')) { const on = b.dataset.plat === platform; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
    body.innerHTML = `<section class="card ao-total" id="ao-total">
      <div class="ao-big"><b>${num(t.unlocked)}</b><span>unlocked in ${t.games_unlocked < t.games ? `${num(t.games_unlocked)} of ${plural(t.games, 'game')}` : plural(t.games, 'game')}</span></div>
      ${yearBars(o.years, year)}
      ${o.years.length > 1 && t.undated ? `<p class="tiny muted ao-undated">${num(t.undated)} more without a date</p>` : ''}
      <div class="kpis k4 strip">${tiles(t)}</div>
    </section>
    <div class="grid grid-2 ao-grid">
      ${listCard('ao-recent', year ? `Unlocked in ${year}` : 'Latest unlocks', year && inYear > o.recent.length ? `latest ${o.recent.length} of ${num(inYear)}` : '', o.recent.map(achRow), year ? '<button type="button" class="btn sm" data-year="">Show every year</button>' : '')}
      ${listCard('ao-close', 'Closest to 100%', 'fewest left first', o.closest.map(closeRow), inLibrary({ sort: 'achievements' }, 'See all in Library'))}
      ${!shows('rarity') ? '' : listCard('ao-rarest', 'Rarest', 'fewest players have these', o.rarest.map(achRow))}
      ${listCard('ao-done', 'Platinums and 100%', '', o.completed.map(doneRow), t.completed > o.completed.length ? inLibrary({ achievements: 'all' }, 'See all in Library') : '')}
    </div>`;
  };
  draw();

  let seq = 0;
  // the latest choice wins; one that fails puts the buttons back to what is on the page
  const choose = async (next, focus) => {
    const was = { platform, year }; const my = ++seq;
    ({ platform, year } = { platform, year, ...next });
    outdated(true, body);
    try {
      const got = await ask();
      if (my !== seq || stale()) return;
      o = got;
    } catch (e) {
      if (my === seq && !stale()) { ({ platform, year } = was); toast(e.message, { bad: true }); }
      return;
    } finally { if (my === seq) outdated(false, body); }
    const p = new URLSearchParams({ ...(platform && { platform }), ...(year && { year }) }).toString();
    history.replaceState(history.state, '', `/achievements${p ? `?${p}` : ''}`);
    draw();
    if (focus) body.querySelector(focus)?.focus({ preventScroll: true });
    // on a phone the year's unlocks are below the screen: bring them up, the bars still in sight
    if (next.year && $('#ao-recent')?.getBoundingClientRect().top > innerHeight * 0.6) {
      scrollBy({ top: $('#ao-total').getBoundingClientRect().top - 72, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  };
  view.querySelector('.ao-chips')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-plat]');
    if (b && b.dataset.plat !== platform) choose({ platform: b.dataset.plat, year: null });
  });
  body.addEventListener('click', (e) => {
    const more = e.target.closest('[data-ao-more]');
    if (more) {
      const rest = more.closest('.card').querySelector('.ao-rest');
      rest.hidden = false;
      const foot = more.parentElement; more.remove(); if (!foot.children.length) foot.remove();
      rest.querySelector('a')?.focus({ preventScroll: true });
      return;
    }
    const b = e.target.closest('[data-year]');
    if (!b) return;
    const y = Number(b.dataset.year) || null;
    choose({ year: y === year ? null : y }, `.ao-years [data-year="${y || year}"]`);
  });
}
