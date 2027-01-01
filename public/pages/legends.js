// Legends: the stories in your career. Insights digs for findings and Milestones hands out badges;
// a legend follows one thread - a series, a maker, a console generation, a trend, a genre, a platform,
// an era of your own - from where it began to where it stands, and says where it stands among its kind.
import { esc, fmtMin, fmtDate, plat, platDot, icon, api, plural, setTitle, cover, coverHue, monogram, navigate, modal, toast, fail, fieldProblem, confirmBox, imgSrc, stillWanted } from '../app.js';
import { barChart, mountCharts, BASIS_FILL } from '../charts.js';
import { arrow, emptyState, prose, mainGamesWords } from './shared.js';
import { lookVars } from './franchises.js';
import { seriesPage } from './series.js';
import { shows, shownStories } from '../show.js';

const KIND = { series: 'Series', developer: 'Developer', maker: 'Maker', generation: 'Console generation', trend: 'Trend', genre: 'Genre', platform: 'Platform', era: 'Your era', career: 'Career' };
const KINDS = { series: 'series', developer: 'developers', maker: 'makers', generation: 'generations', trend: 'trends', genre: 'genres', platform: 'platforms' };
const perWeek = (h) => `${h.toLocaleString(undefined, { maximumFractionDigits: 1 })}h a week`;
const hours = (m) => fmtMin(m, { short: m >= 600 });
const span = (a, b) => (a && b && a !== b ? `${a}–${b}` : a || b || '');
const href = (c) => `/legend/${c.kind}/${encodeURIComponent(c.id)}`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayTime = (k) => new Date(`${k}T12:00`).getTime();
const monthYear = (k) => fmtDate(dayTime(k), { month: 'long', year: 'numeric' });
// (a platform legend is a console, a PS4 or a Switch, or a place such as Steam: the server names it)
const platName = (c) => (c.kind === 'platform' ? c.name || plat(c.id).label : c.name);

// an era's games: the ones with time in it, and what was unlocked then (often all an older console left)
const eraGames = (c) => [c.played || !c.unlocks ? plural(c.played, 'game') : null,
  c.unlocks && shows('achievements') ? `${c.unlocks.toLocaleString()} ${c.unlocks === 1 ? 'achievement' : 'achievements'} in ${plural(c.unlock_games, 'game')}` : null, c.weekly ? perWeek(c.weekly) : null].filter(Boolean).join(' · ');

/** A legend's card: up to three covers, its name, what it is, and how much of your time is in it. */
function card(c) {
  const covers = (c.covers || []).slice(0, 3);
  const art = covers.length ? `<div class="fr-covers n${covers.length}" data-h="${coverHue(c.name)}" data-mono="${esc(monogram(platName(c)))}">${covers.map((u) => `<img ${imgSrc(u)} alt="" loading="lazy" data-fail="vg">`).join('')}</div>`
    : `<div class="fr-covers ph" style="--ph-h:${coverHue(c.name)}"><span>${esc(monogram(platName(c)))}</span></div>`;
  const when = c.kind === 'era' ? `${monthYear(c.from_day)} – ${c.to_day ? monthYear(c.to_day) : 'today'}` : c.tagline || '';
  return `<a class="card fr-card lg-card" style="${lookVars(c)}" href="${href(c)}" data-link>
    ${art}
    <div class="fr-body">
      <div class="row between" style="gap:8px"><span class="ttl">${esc(platName(c))}</span><b class="nowrap">${c.minutes ? hours(c.minutes) : ''}</b></div>
      ${when ? `<div class="tiny muted lg-tag">${esc(when)}</div>` : ''}
      <div class="sub">${c.kind === 'series' && c.mainline?.total ? mainGamesWords(c.mainline, c.played) : c.kind === 'era' ? eraGames(c) : plural(c.games, 'game')}${c.kind !== 'era' && span(c.from, c.to) ? ` · <span class="nowrap">played ${span(c.from, c.to)}</span>` : ''}</div>
      ${c.top ? `<div class="tiny muted ellipsis">Most of all: ${esc(c.top)}</div>` : c.your_era ? `<div class="tiny muted ellipsis">Your era: ${esc(c.your_era)}</div>` : ''}
    </div></a>`;
}

// play on a computer or a phone: beside the generations, in none of them
const offConsole = (o) => (o ? `<p class="small muted lg-off" id="lg-off-console">Alongside them: <b>${hours(o.minutes)}</b> on ${esc(o.places.slice(0, 3).map((p) => p.name).join(', ').replace(/, ([^,]+)$/, ' and $1'))}${o.share != null ? ` (${o.share < 1 ? o.share : Math.round(o.share)}% of your play)` : ''}${o.from ? `, ${o.from === o.to ? o.from : `${o.from}–${o.to}`}` : ''}. Play on a computer or a phone belongs to no console generation.</p>` : '');
const section = (id, title, line, body, action = '') => `<section class="lg-sec" id="lg-${id}"><div class="row wrap between lg-h"><div><h2>${title}</h2><p class="small muted">${line}</p></div>${action}</div>${body}</section>`;

export async function legendsPage(view, stale) {
  const l = await api('/legends');
  if (stale()) return;
  const c = l.career;
  // a kind with many legends opens on its most played; the rest are one click away
  const FIRST = 8;
  const grid = (cards, what = '') => `<div class="fr-grid">${cards.slice(0, FIRST).map(card).join('')}</div>${cards.length > FIRST ? `<div class="fr-grid lg-rest" hidden>${cards.slice(FIRST).map(card).join('')}</div>
    <button class="btn sm ghost lg-all" data-lg-all aria-expanded="false">Show all ${cards.length} ${what}</button>` : ''}`;
  // eras found in the play itself: a name and its months, to adopt as they are or set aside
  const range = (s) => `${monthYear(s.from)} – ${s.to ? monthYear(s.to) : 'today'}`;
  const suggested = (l.suggested || []).length ? `<div class="lg-sug" id="lg-suggested"><div class="tiny muted lg-sug-h">Found in your play</div>
    ${l.suggested.map((s, i) => `<div class="lg-sug-row" data-sug="${i}">${s.game?.cover_url ? `<img ${imgSrc(s.game.cover_url)} alt="" loading="lazy" data-ph="lg-sug-ph" data-h="${coverHue(s.name)}" data-mono="${esc(monogram(s.name.replace(/^The /, '')))}" data-fail="vg">` : `<span class="lg-sug-ph" style="--ph-h:${coverHue(s.name)}">${esc(monogram(s.name.replace(/^The /, '')))}</span>`}
      <div class="grow"><div class="ttl">${esc(s.name)}</div><div class="tiny muted">${range(s).split(/ (?=– )/).map((x) => `<span class="whole">${esc(x)}</span>`).join(' ')} · <span class="whole">${hours(s.minutes)}</span> · ${esc(s.why)}</div></div>
      <button class="btn sm" data-sug-add="${i}">${icon('plus')}Add</button><button class="btn sm ghost icon" data-sug-no="${i}" aria-label="Not an era: ${esc(s.name)}" title="Not an era">${icon('x')}</button></div>`).join('')}</div>` : '';
  const eras = l.eras.length ? `<div class="fr-grid">${l.eras.map(card).join('')}</div>`
    : `<div class="card lg-empty"><p><b>Name a stretch of your life</b>, such as college, a first job or the year in another city, and see what you played in it: the games that defined it, what was new, how it ended.</p>
        <button class="btn primary" data-era-add>${icon('plus')}Add an era</button></div>`;
  view.innerHTML = `<div class="page-h"><div><h1>Legends</h1><p>The stories in your career: the series you followed, the people who made them, the consoles and crazes you lived through, and the eras of your own life.</p></div>${shows('genres') ? `<a href="/legend/developers/all" class="btn sm" data-link>Developers${arrow()}</a>` : ''}</div>
    ${c.games ? `<a class="card lg-career" href="/legend/career/all" data-link><div class="eyebrow">Your career</div>
      <div class="lg-career-t">${c.minutes ? hours(c.minutes) : 'No play yet'} <span class="muted">across ${plural(c.played ?? c.games, 'game')}${span(c.from, c.to) ? `, ${span(c.from, c.to)}` : ''}</span></div>
      <div class="small muted">${c.top ? `${esc(c.top)} most of all · ` : ''}Read the whole story&nbsp;${arrow()}</div></a>`
    : `<div class="card">${emptyState('trail', 'No legends yet', 'They appear with your library: connect an account or add a game, and the series, makers and console generations in it each get a story.', `<a class="btn primary" href="/accounts?add=1" data-link>${icon('plus')}Connect an account</a>`)}</div>`}
    ${c.games ? section('eras', 'Your eras', 'Stretches of your life, and what you played in them', eras + suggested, l.eras.length ? `<button class="btn sm" data-era-add>${icon('plus')}Add an era</button>` : '') : ''}
    ${l.series.length ? section('series', 'Series', 'The franchises you followed, each with its timeline and the games you have not played yet', grid(l.series),
      `<a class="btn sm ghost" href="/legends/series" data-link>${l.series_total > l.series.length ? `All ${l.series_total} series` : 'All series'}${arrow()}</a>`) : ''}
    ${l.generations.length || l.off_console ? section('generations', 'Console generations', 'What you played on each generation\'s consoles, from when you got one until most of your play moved to the next.', grid(l.generations) + offConsole(l.off_console)) : ''}
    ${l.trends.length ? section('trends', 'Trends', 'The things games were into for a while, and whether you were there', grid(l.trends, 'trends')) : ''}
    ${shows('genres') && (l.genres || []).length ? section('genres', 'Genres and worlds', 'The kinds of games you keep choosing, each with its own career', grid(l.genres, 'genres')) : ''}
    ${shows('genres') && l.makers.length ? section('makers', 'Makers', 'The studios and publishers behind what you play', grid(l.makers, 'makers')) : ''}
    ${l.platforms.length > 1 ? section('platforms', 'Platforms', 'Where you played', grid(l.platforms)) : ''}`;
  view.addEventListener('click', async (e) => {
    if (e.target.closest('[data-era-add]')) return eraModal();
    const all = e.target.closest('[data-lg-all]');
    if (all) { all.previousElementSibling.hidden = false; all.remove(); return; }
    const add = e.target.closest('[data-sug-add]'); const no = e.target.closest('[data-sug-no]');
    const s = l.suggested?.[(add || no)?.dataset[add ? 'sugAdd' : 'sugNo']];
    if (!s) return;
    (add || no).disabled = true;
    const wanted = stillWanted();
    try {
      if (add) {
        const era = await api('/legends/eras', { method: 'POST', body: { name: s.name.slice(0, 60), from: s.from, to: s.to || '' } });
        toast('Era added');
        if (wanted()) navigate(`/legend/era/${era.id}`);
      } else {
        await api('/legends/eras/suggestions/dismiss', { method: 'POST', body: { key: s.key } });
        const row = (add || no).closest('.lg-sug-row'); const box = row.parentElement;
        row.remove();
        if (!box.querySelector('.lg-sug-row')) box.remove();
      }
    } catch (err) { (add || no).disabled = false; fail(err); }
  });
}

/** Where a legend stands: its place among its kind, its share of all the time on record, what came with it. */
function standingLine(l) {
  const s = l.standing;
  if (!s) return '';
  const bits = [
    s.rank ? `<span class="badge" data-st="rank"><b>#${s.rank}</b> of ${s.of.toLocaleString()} ${KINDS[l.kind] || ''} by hours</span>` : '',
    s.weekly ? `<span class="badge" data-st="weekly"><b>${perWeek(s.weekly)}</b></span>` : '',
    s.share != null && l.totals.minutes ? `<span class="badge" data-st="share"><b>${s.share < 0.1 ? 'under 0.1' : s.share.toLocaleString(undefined, { maximumFractionDigits: 1 })}%</b> of all your time on record</span>` : '',
    s.achievements && shows('achievements') ? `<span class="badge" data-st="ach"><b>${s.achievements.toLocaleString()}</b> ${s.achievements === 1 ? 'achievement' : 'achievements'}</span>` : '',
  ].filter(Boolean);
  return bits.length ? `<div class="lg-stand" id="lg-stand">${bits.join('')}</div>` : '';
}

/** Every era of yours by the same measures, this one marked, the whole record below. */
function eraCompare(l) {
  const c = l.compare;
  if (!c || c.eras.length < 2) return '';
  const max = Math.max(...c.eras.map((e) => e.weekly), c.career.weekly, 0.1);
  const bar = (w) => `<span class="lg-bar"><i style="width:${Math.max(2, Math.round((w / max) * 100))}%"></i></span>`;
  const when = (e) => (e.to && e.to.slice(0, 4) === e.from.slice(0, 4) ? e.from.slice(0, 4) : `${e.from.slice(0, 4)}–${e.to ? e.to.slice(0, 4) : 'now'}`);
  return `<div class="card" style="margin-top:16px" id="lg-compare"><div class="card-h"><h2>Your eras, side by side</h2><span class="tiny muted">hours a week sets a long era against a short one</span></div>
    <div class="scroll-x lg-cmp-wrap"><table class="tbl lg-cmp"><thead><tr><th>Era</th><th>Hours a week</th><th class="num">Played</th><th class="num">Games</th><th class="num">New to you</th><th class="num" data-info="achievements">Achievements</th><th>Most played</th></tr></thead><tbody>
    ${c.eras.map((e) => `<tr class="${e.id === l.id ? 'here' : ''}"><td>${e.id === l.id ? `<b>${esc(e.name)}</b>` : `<a href="/legend/era/${e.id}" data-link class="link">${esc(e.name)}</a>`}<div class="tiny muted">${when(e)}</div></td>
      <td><div class="lg-wk"><b>${e.weekly.toLocaleString(undefined, { maximumFractionDigits: 1 })}</b>${bar(e.weekly)}</div></td><td class="num">${e.minutes ? hours(e.minutes) : '—'}</td><td class="num">${e.games.toLocaleString()}</td><td class="num">${e.fresh.toLocaleString()}</td><td class="num" data-info="achievements">${e.achievements.toLocaleString()}</td><td class="muted">${esc(e.top || '—')}</td></tr>`).join('')}
    <tr class="all"><td class="muted">The whole record</td><td><div class="lg-wk"><b>${c.career.weekly.toLocaleString(undefined, { maximumFractionDigits: 1 })}</b>${bar(c.career.weekly)}</div></td><td class="num">${hours(c.career.minutes)}</td><td colspan="4"></td></tr>
    </tbody></table></div>
    <div class="lg-cmp-list">${c.eras.map((e) => {
      const facts = [e.minutes ? `${hours(e.minutes)} played` : '', `${e.games.toLocaleString()} ${e.games === 1 ? 'game' : 'games'}`, e.fresh ? `${e.fresh.toLocaleString()} new to you` : '', e.achievements && shows('achievements') ? plural(e.achievements, 'achievement') : ''].filter(Boolean).join(' · ');
      const inner = `<div class="lg-ce-h"><span class="lg-ce-name">${esc(e.name)}</span><span class="tiny muted">${when(e)}</span></div>
        <div class="lg-wk"><b>${e.weekly.toLocaleString(undefined, { maximumFractionDigits: 1 })}</b><span class="tiny muted lg-ce-unit">h a week</span>${bar(e.weekly)}</div>
        <div class="tiny muted">${facts}</div>${e.top ? `<div class="tiny muted ellipsis">Most played: ${esc(e.top)}</div>` : ''}`;
      return e.id === l.id ? `<div class="lg-ce here">${inner}</div>` : `<a class="lg-ce" href="/legend/era/${e.id}" data-link>${inner}</a>`;
    }).join('')}
      <div class="lg-ce all"><div class="lg-ce-h"><span class="lg-ce-name muted">The whole record</span><span class="tiny muted">${hours(c.career.minutes)}</span></div>
        <div class="lg-wk"><b>${c.career.weekly.toLocaleString(undefined, { maximumFractionDigits: 1 })}</b><span class="tiny muted lg-ce-unit">h a week</span>${bar(c.career.weekly)}</div></div>
    </div></div>`;
}

/** Hours by year (or by month, for a short era): estimated history hatched, the game that led in the tip. */
function timeChart(l, color = 'var(--accent-mark)') {
  const byMonth = !!l.months;
  const rows = byMonth ? l.months : l.years;
  if (!rows.some((r) => r.minutes > 0)) return '';
  const items = rows.map((r) => {
    const name = byMonth ? monthYear(`${r.key}-01`) : String(r.year);
    const short = byMonth ? fmtDate(dayTime(`${r.key}-01`), { month: 'short' }) + (r.key.endsWith('-01') || r === rows[0] ? ` ’${r.key.slice(2, 4)}` : '') : String(r.year);
    const tracked = Math.max(0, r.minutes - r.estimated);
    return { label: short, name, value: r.minutes, tip: `${name}: ${fmtMin(r.minutes)}${r.estimated ? ` (${fmtMin(r.estimated)} dated from history)` : ''}${r.top ? ` · ${r.top.title} led` : ''}`,
      stack: [{ key: 'tracked', value: tracked, color }, { key: 'estimated', value: r.estimated, color: BASIS_FILL.estimated }] };
  });
  const title = `${l.name}, hours by ${byMonth ? 'month' : 'year'}`;
  // (the hatched part is drawn in the accent: in a chart of another color, that color stands in for it)
  return `<div class="card" style="margin-top:16px${color === 'var(--accent-mark)' ? '' : `;--accent-mark:${color}`}"><div class="card-h"><h2>${byMonth ? 'Month by month' : 'Year by year'}</h2><span class="tiny muted">${rows.some((r) => r.estimated) ? 'paler: dated from history before tracking' : ''}</span></div>
    ${barChart(items, { size: 'page', title })}</div>`;
}

function gameRow(g) {
  const played = g.first_day ? span(g.first_day.slice(0, 4), g.last_day?.slice(0, 4)) : '';
  return `<a class="item" href="/game/${g.id}" data-link>${cover(g)}<div class="grow"><div class="ttl ellipsis">${esc(g.title)}</div>
    <div class="sub">${(g.platforms || []).map(platDot).join('')}${played ? `played ${played}` : g.minutes ? 'not dated yet' : g.state === 'owned' ? 'not played yet' : 'played, no hours on record'}${g.release_year ? ` · released ${g.release_year}` : ''}</div></div>
    <div class="amt">${g.minutes ? hours(g.minutes) : ''}</div></a>`;
}

async function developersPage(view, stale) {
  const { items } = await api('/legends/developers');
  if (stale()) return;
  setTitle('Developers');
  view.innerHTML = `<a href="/legends" data-link class="btn ghost sm page-back">${icon('back')}Legends</a>
    <div class="page-h"><div><h1>Developers</h1><p>Explore the studios behind your games. A collaboration appears under each studio that made it.</p></div></div>
    ${items.length ? `<div class="row wrap" style="gap:10px">
      <input type="search" id="dev-find" class="input grow" placeholder="Find a developer" aria-label="Find a developer">
      <select class="input" style="width:auto" id="dev-sort" aria-label="Sort developers"><option value="hours">Most played</option><option value="games">Most games</option><option value="name">A to Z</option></select></div>
      <p id="dev-count" class="small muted" role="status"></p><div id="dev-cards" class="fr-grid"></div>
      <button class="btn sm ghost" id="dev-more" style="margin-top:12px">Show more developers</button>`
    : '<div class="card">No developer credits yet. Open a game and check its match with IGDB. Studios appear here as soon as a game in your library has a developer.</div>'}`;
  if (!items.length) return;
  const find = view.querySelector('#dev-find'), sort = view.querySelector('#dev-sort');
  const cards = view.querySelector('#dev-cards'), more = view.querySelector('#dev-more');
  const fold = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  let rows = [], shown = 0;
  const page = () => {
    const batch = rows.slice(shown, shown + 24);
    cards.insertAdjacentHTML('beforeend', batch.map(card).join(''));
    shown += batch.length;
    more.hidden = shown >= rows.length;
    view.querySelector('#dev-count').textContent = rows.length ? `Showing ${shown} of ${plural(rows.length, 'developer')}` : 'No developers match. Try a shorter name.';
  };
  const render = () => {
    const q = fold(find.value);
    rows = items.filter(c => !q || fold(c.name).includes(q));
    if (sort.value === 'name') rows.sort((a,b) => a.name.localeCompare(b.name));
    if (sort.value === 'games') rows.sort((a,b) => b.games - a.games);
    shown = 0;
    cards.replaceChildren();
    page();
  };
  find.addEventListener('input', render);
  sort.addEventListener('change', render);
  more.addEventListener('click', page);
  render();
}

export async function legendPage(view, kind, id, stale) {
  if (!shows('genres') && ['genre', 'maker', 'developers', 'developer'].includes(kind)) {
    setTitle('Legends');
    view.innerHTML = `<div class="page-h"><div><h1>Legends</h1><p>Genres and makers are hidden. To see this story, turn on “Genres and details” in Settings.</p></div></div>
      <div class="row wrap"><a href="/settings#show" data-link class="btn primary">What to show</a><a href="/legends" data-link class="btn">Back to Legends</a></div>`;
    return;
  }
  if (kind === 'developers') return developersPage(view, stale);
  let key = id;
  try { key = decodeURIComponent(id); } catch { /* a malformed %-escape: the id as it is */ }
  const l = await api(`/legends/${kind}/${encodeURIComponent(key)}`);
  if (stale()) return;
  const name = kind === 'platform' ? l.name || plat(l.id).label : l.name;
  setTitle(name);
  const t = l.totals;
  const era = l.era;
  const back = kind === 'series' ? ['/legends/series', 'Series'] : kind === 'developer' ? ['/legend/developers/all', 'Developers'] : ['/legends', 'Legends'];
  const SHOWN = 12;
  const what = kind === 'era' ? `${monthYear(l.window.from)} – ${era.to ? monthYear(l.window.to) : 'today'}`
    : kind === 'generation' ? l.generation.short : kind === 'trend' ? (l.peak.to ? `At its height ${l.peak.from}–${l.peak.to}` : `Since ${l.peak.from}`) : '';
  // a series has a page of its own
  if (kind === 'series') {
    seriesPage(view, l, { back: `<a href="${back[0]}" data-link class="btn ghost sm page-back" style="margin:-4px 0 10px -6px">${icon('back')}${back[1]}</a>`, standing: standingLine(l), chart: timeChart(l, 'var(--sp-mark)'), mount: mountCharts });
    return;
  }
  view.innerHTML = `<a href="${back[0]}" data-link class="btn ghost sm page-back" style="margin:-4px 0 10px -6px">${icon('back')}${back[1]}</a>
    <div class="page-h"><div><div class="eyebrow">${KIND[kind]}${what ? ` · ${esc(what)}` : ''}</div><h1>${esc(name)}</h1>${l.tagline ? `<p>${esc(l.tagline)}</p>` : ''}</div>
      ${kind === 'era' ? `<div class="row"><button class="btn sm" id="lg-edit">${icon('edit')}Edit</button><button class="btn sm ghost" id="lg-del">${icon('trash')}Remove</button></div>` : ''}</div>
    <div class="kpis k4 strip">
      <div class="kpi"><div class="label">Played</div><div class="value">${t.minutes ? hours(t.minutes) : '0h'}</div><div class="sub">${t.undated ? `${hours(t.undated)} of it not dated yet` : kind === 'era' ? 'in this era' : 'history included'}</div></div>
      <div class="kpi"><div class="label">Games</div><div class="value">${kind === 'era' ? t.played : t.games}</div><div class="sub">${kind === 'era' ? 'played in it' : t.played === t.games ? 'all of them played' : `${t.played} played`}</div></div>
      <div class="kpi"><div class="label">${kind === 'era' ? 'Series' : 'Years'}</div><div class="value">${kind === 'era' ? t.series : t.active_years}</div><div class="sub">${kind === 'era' ? 'you were in' : t.first_day ? `${span(t.first_day.slice(0, 4), t.last_day.slice(0, 4))}` : 'no dated play yet'}</div></div>
      <div class="kpi"><div class="label">${kind === 'era' ? 'Badges' : 'Finished'}</div><div class="value">${kind === 'era' ? (l.milestones || []).length : t.finished ?? 0}</div><div class="sub">${kind === 'era' ? 'milestones reached in it' : 'completed or beaten'}</div></div>
    </div>
    ${standingLine(l)}
    <div class="card lg-story" style="margin-top:16px"><div class="card-h"><h2>The story</h2></div>
      ${l.chapters.length ? shownStories(l.chapters).map((c) => `<div class="lg-ch" data-ch="${c.id}"><h3>${esc(c.title)}</h3><p>${prose(c.parts)}</p></div>`).join('')
    : `<p class="muted">${kind === 'era' ? 'Nothing you played is dated to this era yet. History from before tracking fills in as its dates are set (Dates of old play, under More).' : 'There is nothing to tell yet: none of it has been played.'}</p>`}</div>
    ${timeChart(l)}
    ${kind === 'era' ? eraCompare(l) : ''}
    ${kind === 'era' && l.milestones?.length ? `<div class="card" style="margin-top:16px"><div class="card-h"><h2>Milestones reached in it</h2><a class="small" href="/milestones" data-link>All milestones${arrow()}</a></div>
      <div class="list two-col">${l.milestones.map((m) => `<div class="item"><span class="mi">${icon('trophy', 'ic-16')}</span><div class="grow"><div class="ttl">${esc(m.text)}</div><div class="sub">${esc(m.precision === 'day' ? fmtDate(dayTime(m.day), { year: 'numeric', month: 'short', day: 'numeric' }) : monthYear(m.day))}</div></div></div>`).join('')}</div></div>` : ''}
    ${l.games.length ? `<div class="card" style="margin-top:16px"><div class="card-h"><h2>${kind === 'era' ? 'What you played' : 'The games'}</h2>${kind === 'developer' && l.games.length > 1 ? `<select id="dev-order" class="input" style="width:auto" aria-label="Order games"><option value="minutes">Most played</option><option value="release_year">Release order</option><option value="first_day">First played</option><option value="owned">Unplayed first</option></select>` : '<span class="tiny muted">most played first</span>'}</div>
      <div class="list" id="lg-games">${l.games.slice(0, SHOWN).map((g) => gameRow(g)).join('')}</div>
      ${l.games.length > SHOWN ? `<button class="btn sm ghost" id="lg-more" style="margin-top:10px">Show all ${l.games.length}</button>` : ''}</div>` : ''}
    ${(l.series.length > 1 || l.platforms.length > 1) ? `<div class="grid grid-2" style="margin-top:16px">
      ${l.series.length > 1 ? `<div class="card"><div class="card-h"><h2>The series in it</h2></div><div class="list">${l.series.slice(0, 8).map((s) => `<a class="item" href="/legend/series/${encodeURIComponent(s.id)}" data-link><div class="grow"><div class="ttl ellipsis">${esc(s.name)}</div><div class="sub">${plural(s.games, 'game')}</div></div><div class="amt">${hours(s.minutes)}</div></a>`).join('')}</div></div>` : ''}
      ${l.platforms.length > 1 ? `<div class="card"><div class="card-h"><h2>Where you played it</h2></div><div class="list">${l.platforms.map((p) => `<a class="item" href="/legend/platform/${encodeURIComponent(p.platform)}" data-link>${platDot(p.platform)}<div class="grow"><div class="ttl">${esc(plat(p.platform).label)}</div><div class="sub">${plural(p.games, 'game')}</div></div><div class="amt">${p.minutes ? hours(p.minutes) : ''}</div></a>`).join('')}</div></div>` : ''}</div>` : ''}`;
  mountCharts(view);
  let games = l.games;
  const more = view.querySelector('#lg-more');
  more?.addEventListener('click', () => { view.querySelector('#lg-games').innerHTML = games.map(gameRow).join(''); more.hidden = true; });
  view.querySelector('#dev-order')?.addEventListener('change', e => {
    const field = e.target.value;
    games = l.games.slice();
    if (field === 'owned') games.sort((a,b) => Number(b.state === 'owned') - Number(a.state === 'owned'));
    if (field === 'release_year' || field === 'first_day') {
      games.sort((a,b) => String(a[field] ?? '9999').localeCompare(String(b[field] ?? '9999')));
    }
    view.querySelector('#lg-games').innerHTML = (more && !more.hidden ? games.slice(0, SHOWN) : games).map(gameRow).join('');
  });
  view.querySelector('#lg-edit')?.addEventListener('click', () => eraModal(era));
  view.querySelector('#lg-del')?.addEventListener('click', async () => {
    if (!await confirmBox('Only the era goes: your games and play stay as they are.', { ok: 'Remove', danger: true, title: `Remove the era "${era.name}"?` })) return;
    const wanted = stillWanted();
    try { await api(`/legends/eras/${era.id}`, { method: 'DELETE' }); toast('Era removed'); if (wanted()) navigate('/legends'); } catch (err) { fail(err); }
  });
}

/** Add an era of your own, or change one: a name and the months it ran from and to. */
export function eraModal(era = null) {
  const now = new Date();
  const part = (d, i) => (d ? Number(d.split('-')[i]) : null);
  const years = (sel) => { let o = ''; for (let y = now.getFullYear(); y >= 1970; y--) o += `<option value="${y}" ${y === sel ? 'selected' : ''}>${y}</option>`; return o; };
  const months = (sel) => MONTHS.map((m, i) => `<option value="${i + 1}" ${i + 1 === sel ? 'selected' : ''}>${m}</option>`).join('');
  const ongoing = era ? !era.to : false;
  modal({
    title: era ? 'Edit era' : 'Add an era',
    body: `<form class="stack" id="era-f" autocomplete="off">
      <div class="field"><label for="era-name">Name</label><input class="input" id="era-name" name="name" maxlength="60" required placeholder="College, high school, the Seattle years…" value="${esc(era?.name || '')}"></div>
      <div class="grid grid-2">
        <div class="field"><label for="era-fm">From</label><div class="row" style="gap:6px"><select class="input" id="era-fm" name="fm" aria-label="From month">${months(part(era?.from, 1) || 9)}</select><select class="input" name="fy" aria-label="From year">${years(part(era?.from, 0) || now.getFullYear() - 4)}</select></div></div>
        <div class="field"><label for="era-tm">To</label><div class="row" style="gap:6px" id="era-to"><select class="input" id="era-tm" name="tm" aria-label="To month" ${ongoing ? 'disabled' : ''}>${months(part(era?.to, 1) || 6)}</select><select class="input" name="ty" aria-label="To year" ${ongoing ? 'disabled' : ''}>${years(part(era?.to, 0) || now.getFullYear())}</select></div>
          <label class="small row" style="gap:6px;margin-top:6px"><input type="checkbox" name="ongoing" ${ongoing ? 'checked' : ''}> Still going</label></div>
      </div>
      <div class="field"><label for="era-note">A line about it <span class="dim">(optional)</span></label><input class="input" id="era-note" name="note" maxlength="200" placeholder="Dorm room, a shared Xbox 360" value="${esc(era?.note || '')}"></div>
      <p class="tiny muted" style="margin:0">Its story is told from what you played between those months, history from before tracking included where it has dates.</p>
    </form>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="era-save">${era ? 'Save' : 'Add era'}</button>`,
    onMount(el, close) {
      const f = el.querySelector('#era-f');
      f.ongoing.addEventListener('change', () => { f.tm.disabled = f.ty.disabled = f.ongoing.checked; });
      let saving = false;
      const save = async () => {
        if (saving) return;
        const name = f.name.value.trim();
        if (!name) { fieldProblem(f, f.name, 'Give the era a name'); return; }
        const pad = (n) => String(n).padStart(2, '0');
        const body = { name, from: `${f.fy.value}-${pad(f.fm.value)}`, to: f.ongoing.checked ? '' : `${f.ty.value}-${pad(f.tm.value)}`, note: f.note.value.trim() };
        if (body.to && body.to < body.from) { fieldProblem(f, f.ty, 'An era ends after it begins'); return; }
        saving = true;
        try {
          const e = await api(era ? `/legends/eras/${era.id}` : '/legends/eras', { method: era ? 'PATCH' : 'POST', body });
          close();
          toast(era ? 'Era saved' : 'Era added');
          navigate(`/legend/era/${e.id}`, { replace: !!era });
        } catch (err) { saving = false; fail(err); }
      };
      el.querySelector('#era-save').addEventListener('click', save);
      f.addEventListener('submit', (e) => { e.preventDefault(); save(); });
    },
  });
}
