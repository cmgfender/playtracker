import { $, esc, fmtMin, bigTime, fmtDate, plat, platDot, cover, coverHue, icon, api, navigate, plural, MARK } from '../app.js';
import { topList, mountCharts, dayName } from '../charts.js';
import { eraStrip } from '../insights.js';
import { dateWords, statusGuide } from './statusdates.js';
import { hourLabel, checkFirstImport, emptyState, fmtRarity, achIcon, shareButton, bindShare, artGlow, addPlaySheet } from './shared.js';
import { BRAND } from '../brand.js';
import { shows } from '../show.js';

// =====================================================================
// Year in review
// =====================================================================
export async function wrapped(view, year, stale) {
  // (looked at while it ran: Today still offers it once the year is whole)
  try { localStorage.setItem(`vestigo-wr-seen-${year}`, Number(year) < new Date().getFullYear() ? 'whole' : '1'); } catch { /* private mode */ }
  const est = new URLSearchParams(location.search).get('estimates') === 'exclude' ? 'exclude' : 'include';
  const y = Number(year);
  const opt = (u) => api(u).catch(() => null);
  const [w, years, ach, tl, pc, rec] = await Promise.all([
    api(`/stats/year/${y}?estimates=${est}`), opt('/stats/years'),
    opt(`/stats/achievements?range=year:${y}&limit=5&hidden=unnamed`), opt(`/stats/timeline?range=year:${y}&group=month&estimates=${est}&hidden=unnamed`),
    opt(`/stats/punchcard?range=year:${y}`), opt(`/stats/records?range=year:${y}&estimates=${est}&hidden=unnamed`),
  ]);
  if (stale()) return;
  const finishYears = w.finished_years || [];
  const ys = [...new Set([...(years || [y]), ...finishYears])].sort((a, b) => a - b);
  const i = ys.indexOf(y);
  const prev = i > 0 ? ys[i - 1] : i < 0 ? ys.filter((x) => x < y).pop() : null;
  const next = i >= 0 && i < ys.length - 1 ? ys[i + 1] : i < 0 ? ys.find((x) => x > y) : null;
  const q = est === 'exclude' ? '?estimates=exclude' : '';
  const step = (to, dir) => (to ? `<a class="btn icon ghost" href="/wrapped/${to}${q}" data-link aria-label="${to} in review" title="${to}">${icon(dir === 'prev' ? 'back' : 'chevR')}</a>` : `<span class="btn icon ghost" aria-hidden="true" style="visibility:hidden">${icon('back')}</span>`);
  const top = w.top_games[0];
  // the year under way is told as one: "this year", and nothing that takes more of it to say
  const now = new Date();
  const running = y === now.getFullYear();
  const early = running && w.months.filter((m) => m.minutes > 0).length < 2;
  const inYear = running ? 'this year' : `in ${y}`;
  const over = running && now.getMonth() === 0 && ys.includes(y - 1) ? y - 1 : null; // the year just over
  const favorite = running && now.getMonth() < 11 ? 'Most played so far' : 'Game of the year';
  // (a day of the year on the page: it does not say the year again)
  const dayOf = (k) => new Date(`${k}T12:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // the year so far: the rest are empty. Under "Best tracked month" the bars are tracked play too, so the tallest is the month named
  const byTracked = w.best_month?.basis === 'tracked' && w.estimated_minutes;
  const months12 = MONTHS.map((m) => w.months.find((x) => x.month === m) || { month: m, minutes: 0 })
    .map((m) => (byTracked ? { ...m, minutes: Math.max(0, m.minutes - (m.estimated || 0)) } : m));
  const maxM = Math.max(1, ...months12.map((m) => m.minutes));
  const L = rec?.longest_session || null;
  // the same favourite day as Today and Insights: the most tracked play, by day (not only timed sessions)
  const favDay = rec?.highlights?.find((h) => h.id === 'favorite_weekday');
  const tod = rec?.highlights?.find((h) => h.id === 'time_of_day');
  const parts = [w.tracked_minutes && `${fmtMin(w.tracked_minutes,{precise:true})} tracked`, w.estimated_minutes && `${fmtMin(w.estimated_minutes,{precise:true})} from before tracking`].filter(Boolean);
  const rarest = shows('rarity') ? ach?.rarest?.[0] : null;
  // (no Back link: the You tabs above it lead out, and the iPhone app's top bar has its own Back)
  const head = `<div class="wr-head">
      <span class="brand-mark wr-mark">${MARK}</span>
      <div class="grow"><h1>${y} in review</h1>
        <p>${w.total_minutes ? `${early ? `The trail so far in ${y}` : `The trail you left in ${y}`}: <b>${fmtMin(w.total_minutes,{precise:true})}</b>${parts.length > 1 ? ` · ${parts.join(' + ')}` : parts.length ? ` · ${parts[0]}` : ''}.` : w.finished ? `${plural(w.finished, 'game')} finished. No hours in this view.` : over ? 'The trail starts with your first play of the year.' : `No hours to show for ${y}.`}</p>
        ${over ? `<p><a class="link" href="/wrapped/${over}${q}" data-link>See all of ${over}${icon('chevR', 'ic-inline')}</a></p>` : ''}
        ${w.story?.parts ? `<p class="wr-story">${storyText(w.story.parts)}</p>` : ''}</div>
      <div class="wr-ctl">
        <nav class="row wr-years" aria-label="Year">${step(prev, 'prev')}<span class="wr-y" aria-current="page">${y}</span>${step(next, 'next')}</nav>
        ${w.total_minutes ? shareButton('.wrapped', `My ${y} in games`, `${fmtMin(w.total_minutes,{precise:true})}${top ? `, most of all ${top.title}` : ''}. My ${y} in games, tracked with ${BRAND.name}.`, shareCardOf(w, y, top)) : ''}
        <label class="row small" style="gap:8px;cursor:pointer" title="Include play from before ${BRAND.name} started tracking, with estimated dates"><span class="switch"><input type="checkbox" switch id="wr-est" ${est === 'include' ? 'checked' : ''}><span></span></span>Hours before ${BRAND.name}</label>
      </div>
    </div>`;
  if (!w.total_minutes && w.finished) {
    view.innerHTML = `<div class="wr">${head}${finishedCard(w, y)}</div>`;
    bindWrapped();
    return;
  }
  if (!w.total_minutes && over) {
    view.innerHTML = `<div class="wr">${head}<div class="card">${emptyState('trail', `${y} has just begun`, `Your first play of the year starts the trail here.`,
      `<a class="btn primary" href="/wrapped/${over}${q}" data-link>${icon('trail')}See ${over} in review</a><button type="button" class="btn" id="wr-add">${icon('plus')}Add play</button>`)}</div></div>`;
    $('#wr-add').addEventListener('click', () => addPlaySheet());
    bindWrapped();
    return;
  }
  if (!w.total_minutes) {
    // Check totals rather than downloading every game name to answer an empty year.
    const life = await api('/stats/lifetime').catch(() => null);
    if (stale()) return;
    if (!life?.total_minutes) {
      const pending = life && !life.games ? await checkFirstImport() : null;
      if (stale()) return;
      const text = !life ? 'Couldn’t check your library. Open it to see what’s saved.'
        : life.games ? 'Your games are saved. A finish date is enough to show a game here, even without hours.'
        : pending?.text || 'Connect an account or import your history. Only play dated to the selected year appears here. Some dates may be estimates.';
      const action = !life ? '<a class="btn primary" href="/library" data-link>Open library</a>'
        : finishYears.length ? `<a class="btn primary" href="/wrapped/${finishYears[0]}${q}" data-link>See finishes from ${finishYears[0]}</a>`
        : life.games ? '<a class="btn primary" href="/librarian/review" data-link>Review games</a>'
        : pending?.action || `<a class="btn primary" href="/accounts?add=1" data-link>${icon('plus')}Connect an account</a><a class="btn" href="/settings#import" data-link>${icon('upload')}Import CSV / JSON</a>`;
      view.innerHTML = `<div class="wr">${head}<div class="card">${emptyState('trail', life?.games ? `No dated play in ${y}` : `No play in ${y}`, text, action)}</div></div>`;
      bindWrapped();
      return;
    }
    view.innerHTML = `<div class="wr">${head}<div class="card">${emptyState('trail', `No play in ${y}`, est === 'exclude' ? `No tracked play in ${y}. Turn on "Hours before ${BRAND.name}" to see play dated from before tracking began.` : `Nothing is dated in ${y} — neither tracked sessions nor history from before tracking. Dating old playtime can fill the trail in.`, `<a class="btn primary" href="/librarian/dates" data-link>${icon('history')}Date old games</a>`)}</div></div>`;
    bindWrapped();
    return;
  }
  const L1 = (m) => new Date(2024, ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(m), 15);
  view.innerHTML = `<div class="wr">${head}
    <div class="wrapped fade-in">
      <div class="wcard g1"><div class="muted">You played</div><div class="big">${bigTime(fmtMin(w.total_minutes,{precise:true}))}</div><div class="muted">${w.sessions ? `${w.estimated_minutes ? `${fmtMin(w.tracked_minutes,{precise:true})} ` : ''}in ${plural(w.sessions, 'tracked session')} on <span class="whole">${plural(w.days_played, 'day')}</span>` : 'before tracking began'}${w.estimated_minutes && w.sessions ? ` + ${fmtMin(w.estimated_minutes,{precise:true})} from before tracking` : ''}</div></div>
      ${top ? `<a class="wcard g2 wr-top" href="/game/${top.game_id}" data-link style="--ph-h:${coverHue(top.title)}">${artGlow(top)}${cover(top)}<div style="min-width:0"><div class="muted">${favorite}</div><div class="wr-gotm">${esc(top.title)}</div><div class="muted">${fmtMin(top.minutes)}${top.sessions ? ` · <span class="whole">${plural(top.sessions, 'session')}</span>` : ''}</div></div></a>` : ''}
      ${w.tracked_minutes ? !shows('streaks') ? (w.busiest_day ? `<div class="wcard g3"><div class="muted">Biggest day</div><div class="big">${bigTime(fmtMin(w.busiest_day.minutes))}</div><div class="muted">${dayOf(w.busiest_day.day)}</div></div>` : '') : `<div class="wcard g3"><div class="muted">Longest streak</div><div class="big">${plural(w.longest_streak, 'day')}</div><div class="muted">${w.busiest_day ? `Biggest day: ${dayOf(w.busiest_day.day)} (${fmtMin(w.busiest_day.minutes)})` : ''}</div></div>` : ''}
      <div class="wcard"><div class="muted">Games played</div><div class="big">${w.games_played.toLocaleString()}</div><div class="muted">${[`${w.new_games ? w.new_games.toLocaleString() : 'none'} started fresh ${inYear}`, (w.finished ?? w.completed) ? `${w.finished ?? w.completed} finished` : ''].filter(Boolean).join(' · ')}</div></div>
      ${early ? '' : `<div class="wcard"><div class="muted">${byTracked ? 'Best tracked month' : 'Best month'}</div><div class="big">${w.best_month ? L1(w.best_month.month).toLocaleDateString(undefined, { month: 'long' }) : '—'}</div><div class="muted">${w.best_month ? fmtMin(w.best_month.minutes) : ''}</div>
        <div class="wr-months" aria-hidden="true">${months12.map((m) => `<div title="${m.month}: ${fmtMin(m.minutes)}"><i style="height:${m.minutes ? Math.max(4, (m.minutes / maxM) * 46) : 0}px" class="${m.month === w.best_month?.month ? 'best' : ''}"></i><span>${L1(m.month).toLocaleDateString(undefined, { month: 'narrow' })}</span></div>`).join('')}</div></div>`}
      ${favDay && !early ? `<div class="wcard"><div class="muted">Favorite time</div><div class="big wr-mid">${dayName(favDay.weekday, 'long')}${favDay.nights ? ' night' : ''}s</div><div class="muted">${tod ? `${tod.value}% of timed play in the ${esc(tod.part)} (${hourLabel(tod.from_hour)}–${hourLabel(tod.to_hour % 24)})` : pc?.busiest_hour ? `Busiest hour ${hourLabel(pc.busiest_hour.hour)}–${hourLabel((pc.busiest_hour.hour + 1) % 24)}` : `No sessions with exact times ${inYear}`}</div></div>` : ''}
      ${L ? `<a class="wcard" href="/game/${L.game_id}" data-link><div class="muted">Longest session</div><div class="big">${bigTime(fmtMin(L.minutes))}</div><div class="muted">${esc(L.title)} · ${dayOf(L.day)}</div></a>` : ''}
      ${w.platforms?.length ? `<div class="wcard"><div class="muted">Played on</div><div class="big wr-mid">${esc(plat(w.platforms[0].platform).label)}</div><div class="muted">${Math.round((w.platforms[0].minutes / Math.max(1, w.total_minutes)) * 100)}% of the year</div>
        <div class="split-bar" style="margin-top:14px" aria-hidden="true">${w.platforms.map((p) => `<i style="width:${(p.minutes / Math.max(1, w.total_minutes)) * 100}%;background:${plat(p.platform).color}"></i>`).join('')}</div>
        <div class="legend">${w.platforms.slice(0, 4).map((p) => `<span><i class="dot" style="background:${plat(p.platform).color}"></i>${esc(plat(p.platform).label)} ${fmtMin(p.minutes,{precise:true})}</span>`).join('')}</div></div>` : ''}
      ${ach && shows('achievements') && (ach.unlocked || ach.completed_count) ? `<div class="wcard wr-ach"><div class="muted">Achievements</div><div class="big">${ach.unlocked.toLocaleString()}</div><div class="muted">unlocked${ach.points ? ` · ${ach.points.toLocaleString()}G` : ''}${ach.grades?.platinum ? ` · ${plural(ach.grades.platinum, 'platinum')}` : ''} · <span class="whole">${plural(ach.completed_count, 'game')} completed</span></div>
        ${rarest ? `<div class="wr-rare">${achIcon(rarest, { size: 30 })}<div style="min-width:0"><div class="ellipsis"><b>${esc(rarest.name || 'Hidden achievement')}</b></div><div class="small muted">${esc(rarest.title)} · the rarest, ${fmtRarity(rarest.rarity ?? 0)} of players</div></div></div>` : ''}</div>` : ''}
    </div>
    ${monthLinks(w, y, q)}
    ${!early && tl?.eras?.some((e) => e.kind === 'game') ? `<div class="card wr-eras" style="margin-top:16px"><div class="card-h"><h2>The reigns of ${y}</h2><span class="tiny muted">who led each month</span></div>${eraStrip(tl, { through: `${y}-12` })}</div>` : ''}
    ${finishedCard(w, y)}
    ${ach?.completed?.length && shows('achievements') ? `<div class="card" style="margin-top:16px"><div class="card-h"><h2>Every achievement in ${y}</h2><span class="tiny muted">from the platforms</span></div><div class="list">${ach.completed.map((x) => `<a class="item" href="/game/${x.game_id}" data-link>${cover(x)}<div class="grow"><div class="ttl ellipsis">${esc(x.title)}</div><div class="sub">${platDot(x.platform)}${x.platinum ? 'Platinum' : `${x.unlocked} of ${x.total}`} · <span class="whole">${fmtDate(x.completed_at, { month: 'long', day: 'numeric' })}</span></div></div><span class="badge good">${x.platinum ? 'Platinum' : '100%'}</span></a>`).join('')}</div></div>` : ''}
    <div class="grid grid-2" style="margin-top:16px">
      ${w.top_games.length ? `<div class="card"><div class="card-h"><h2>Top 10</h2></div>${topList(w.top_games, { coverFn: (g) => cover(g), limit: 10 })}</div>` : ''}
      <div class="card"><div class="card-h"><h2>New ${inYear}</h2></div><div class="list">${w.new_game_list.map((g) => `<a class="item" href="/game/${g.game_id}" data-link>${cover(g)}<div class="grow ttl ellipsis">${esc(g.title)}</div><span class="small muted">${fmtDate(g.first)}</span></a>`).join('') || `<p class="muted">No game was new to you ${inYear}.</p>`}</div></div>
    </div></div>`;
  mountCharts(view);
  bindWrapped();
  function bindWrapped() {
    bindShare(view);
    view.querySelector('[data-status-guide]')?.addEventListener('click', statusGuide);
    $('#wr-est').addEventListener('change', (e) => navigate(`/wrapped/${y}${e.target.checked ? '' : '?estimates=exclude'}`, { replace: true }));
  }
}

/** The games you beat or completed (100%) that year, by the dates you gave them; and how many finished games have none. */
/** The year's opening sentences (GET /stats/year/:y story): figures bold, games linked. */
const storyText = (parts) => parts.map((p) => (typeof p === 'string' ? esc(p) : p.g ? `<a href="/game/${p.g}" data-link>${esc(p.t)}</a>` : `<b>${esc(p.b)}</b>`)).join('');
function finishedCard(w, y) {
  const list = w.finished_list || [];
  const undated = w.finished_undated || 0;
  if (!list.length && !undated) return '';
  const KIND = { beaten: ['Beaten', ''], completed: ['100%', 'good'] };
  const items = list.map((x) => `<a class="item" href="/game/${x.game_id}" data-link>${cover(x)}<div class="grow"><div class="ttl ellipsis">${esc(x.title)}</div><div class="sub">${esc(dateWords(x.on))}${x.from === 'achievements' && shows('achievements') ? ' · the day the last achievement unlocked' : ''}</div></div><span class="badge ${KIND[x.kind][1]}">${KIND[x.kind][0]}</span></a>`).join('');
  return `<div class="card" id="wr-finished" style="margin-top:16px"><div class="card-h"><h2>Finished in ${y}</h2><button type="button" class="link linkbtn tiny" data-status-guide>${icon('info', 'ic-inline')}Beaten or 100%?</button></div>
    ${items ? `<div class="list">${items}</div>` : `${w.finished ? '' : `<p class="muted">No game has a beaten or completed date in ${y}.</p>`}`}
    ${undated ? `<p class="small muted" style="margin:10px 0 0">${plural(undated, 'finished game')} ${undated === 1 ? 'has' : 'have'} no date yet, so ${undated === 1 ? 'it counts' : 'they count'} in no year. Add one on each game’s page, under Your progress: a year is enough.</p>` : ''}</div>`;
}

/** A link to each month's own review, for the months with play. */
function monthLinks(w, y, q) {
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const list = w.months.filter((m) => m.minutes > 0).map((m) => names.indexOf(m.month));
  if (!list.length) return '';
  return `<nav class="wr-mlinks" aria-label="Months of ${y}"><span class="small muted">Month by month</span>${list.map((i) => {
    const d = new Date(y, i, 15);
    return `<a class="btn sm ghost" href="/wrapped/${y}-${String(i + 1).padStart(2, '0')}${q}" data-link aria-label="${esc(d.toLocaleDateString(undefined, { month: 'long' }))} ${y} in review">${esc(d.toLocaleDateString(undefined, { month: 'short' }))}</a>`;
  }).join('')}</nav>`;
}

/** The picture Share makes of a year (sharecard.js): the hours, the game of the year, the top three. */
function shareCardOf(w, y, top) {
  const fin = w.finished ?? w.completed ?? 0;
  return {
    kicker: `My ${y} in games`,
    big: fmtMin(w.total_minutes,{precise:true}),
    bigLabel: 'time played',
    titleLabel: top ? (y === new Date().getFullYear() && new Date().getMonth() < 11 ? 'Most played so far' : 'Game of the year') : '',
    title: top ? top.title : '',
    rows: [
      ['Games played', (w.games_played || 0).toLocaleString()],
      fin ? ['Finished', String(fin)] : null,
      w.longest_streak > 1 && shows('streaks') ? ['Longest streak', `${w.longest_streak} days`] : null,
      w.platforms?.length ? ['Mostly on', plat(w.platforms[0].platform).label] : null,
    ].filter(Boolean).slice(0, 3),
    foot: `${y} in review`,
    list: w.top_games?.length > 1 ? { title: 'Top games', items: w.top_games.slice(0, 3).map((g) => [g.title, `${fmtMin(g.minutes,{precise:true})}`]) } : null,
  };
}
