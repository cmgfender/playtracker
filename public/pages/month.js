import { $, esc, state, fmtMin, bigTime, fmtDate, plat, cover, coverHue, icon, api, navigate, plural, setTitle, MARK } from '../app.js';
import { topList, mountCharts } from '../charts.js';
import { dateWords } from './statusdates.js';
import { emptyState, fmtRarity, shareButton, bindShare, artGlow, addPlaySheet } from './shared.js';
import { BRAND } from '../brand.js';
import { shows } from '../show.js';

// =====================================================================
// Month in review: Year in review for one month (/wrapped/2026-05; /wrapped/month opens the latest)
// =====================================================================
const at = (key) => new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 15);
/** "May 2026" */
export const monthName = (key) => at(key).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const monthOnly = (key) => at(key).toLocaleDateString(undefined, { month: 'long' });
// (a day of the month on the page: it does not say the year again)
const dayWords = (t) => new Date(typeof t === 'string' ? `${t}T12:00` : t).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
const time = (m) => fmtMin(m, { precise: true });

export async function month(view, asked, stale) {
  const est = new URLSearchParams(location.search).get('estimates') === 'exclude' ? 'exclude' : 'include';
  const q = est === 'exclude' ? '?estimates=exclude' : '';
  const now = new Date();
  // a month still to come has nothing to say: the latest one instead
  const want = asked === 'month' || asked > `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}` ? 'latest' : asked;
  const get = (m) => api(`/stats/month/${m}?estimates=${est}`);
  // (a new month here that the server's clock has not reached yet: the latest one too)
  const w = await get(want).catch((e) => { if (e.status !== 400 || want === 'latest') throw e; return get('latest'); });
  if (stale()) return;
  const key = w.month;
  if (key !== asked) history.replaceState(history.state, '', `/wrapped/${key}${location.search}`);
  const name = monthName(key);
  const year = key.slice(0, 4);
  setTitle(`${name} in review`);
  const top = w.top_games[0];
  const step = (to, dir) => (to ? `<a class="btn icon ghost" href="/wrapped/${to}${q}" data-link aria-label="${esc(monthName(to))} in review" title="${esc(monthName(to))}">${icon(dir === 'prev' ? 'back' : 'chevR')}</a>` : `<span class="btn icon ghost" aria-hidden="true" style="visibility:hidden">${icon('back')}</span>`);
  const parts = [w.tracked_minutes && `${time(w.tracked_minutes)} tracked`, w.estimated_minutes && `${time(w.estimated_minutes)} from before tracking`].filter(Boolean);
  const head = `<div class="wr-head">
      <span class="brand-mark wr-mark">${MARK}</span>
      <div class="grow wr-named"><h1>${esc(name)} in review</h1>
        <p>${w.total_minutes ? `You played <b>${time(w.total_minutes)}</b>${w.current ? ' so far' : ''}${parts.length > 1 ? ` · ${parts.join(' + ')}` : w.estimated_minutes ? ` · ${parts[0]}` : ''}.${compared(w)}` : `No hours to show for ${esc(name)}.`}</p></div>
      <div class="wr-ctl">
        <nav class="row wr-years" aria-label="Month">${step(w.prev_month, 'prev')}<span class="wr-y" aria-current="page">${esc(at(key).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }))}</span>${step(w.next_month, 'next')}</nav>
        <a class="btn ghost sm" href="/wrapped/${year}${q}" data-link>${icon('trail')}All of ${year}</a>
        ${w.total_minutes ? shareButton('.wrapped', `My ${name} in games`, `${time(w.total_minutes)}${top ? `, most of all ${top.title}` : ''}. My ${name} in games, tracked with ${BRAND.name}.`, shareCardOf(w, name, top)) : ''}
        <label class="row small" style="gap:8px;cursor:pointer" title="Include play from before ${BRAND.name} started tracking, with estimated dates"><span class="switch"><input type="checkbox" switch id="wr-est" ${est === 'include' ? 'checked' : ''}><span></span></span>Hours before ${BRAND.name}</label>
      </div>
    </div>`;
  if (!w.total_minutes) {
    const to = w.prev_month || w.next_month;
    view.innerHTML = `<div class="wr">${head}${finishedCard(w, name) || `<div class="card">${emptyState('trail', `No play in ${name}`,
      est === 'exclude' ? `No tracked play in ${name}. Turn on “Hours before ${BRAND.name}” to see play dated from before tracking began.` : `${BRAND.name} knows of no play in this month. If you did play, add it and it shows up here.`,
      `${to ? `<a class="btn primary" href="/wrapped/${to}${q}" data-link>See ${esc(monthName(to))}</a>` : ''}<button type="button" class="btn${to ? '' : ' primary'}" id="wr-add">${icon('plus')}Add play</button>`)}</div>`}</div>`;
    bind();
    return;
  }
  const L = w.longest_session;
  const a = w.achievements;
  const share = (m) => Math.round((m / Math.max(1, w.total_minutes)) * 100);
  view.innerHTML = `<div class="wr">${head}
    <div class="wrapped fade-in">
      <div class="wcard g1"><div class="muted">You played</div><div class="big">${bigTime(time(w.total_minutes))}</div><div class="muted">${w.sessions ? `${plural(w.sessions, 'tracked session')} on ${plural(w.days_played, 'day')}` : 'before tracking began'}</div></div>
      ${top ? `<a class="wcard g2" href="/game/${top.game_id}" data-link style="--ph-h:${coverHue(top.title)}">${artGlow(top)}${cover(top)}<div style="min-width:0"><div class="muted">Game of the month</div><div class="wr-gotm">${esc(top.title)}</div><div class="muted">${fmtMin(top.minutes)}${top.sessions ? ` · <span class="whole">${plural(top.sessions, 'session')}</span>` : ''}</div></div></a>` : ''}
      ${!shows('streaks') ? (w.busiest_day ? `<div class="wcard g3"><div class="muted">Biggest day</div><div class="big">${bigTime(fmtMin(w.busiest_day.minutes))}</div><div class="muted">${dayWords(w.busiest_day.day)}</div></div>` : '') : w.longest_streak ? `<div class="wcard g3"><div class="muted">Longest streak</div><div class="big">${plural(w.longest_streak, 'day')}</div><div class="muted">${w.busiest_day ? `Biggest day: ${dayWords(w.busiest_day.day)} (${fmtMin(w.busiest_day.minutes)})` : ''}</div></div>` : ''}
      ${w.tracked_minutes ? `<div class="wcard wr-cal-card"><div class="muted">Day by day</div>${calendar(w)}</div>` : ''}
      <div class="wcard"><div class="muted">Games played</div><div class="big">${w.games_played}</div><div class="muted">${[`${w.new_games || 'none'} for the first time`, w.finished ? `${w.finished} finished` : ''].filter(Boolean).join(' · ')}</div></div>
      ${L ? `<a class="wcard" href="/game/${L.game_id}" data-link><div class="muted">Longest session</div><div class="big">${bigTime(fmtMin(L.minutes))}</div><div class="muted">${esc(L.title)} · ${dayWords(L.ended_at)}</div></a>` : ''}
      ${w.platforms.length ? `<div class="wcard"><div class="muted">Played on</div><div class="big wr-mid">${esc(plat(w.platforms[0].platform).label)}</div><div class="muted">${share(w.platforms[0].minutes)}% of the month</div>
        <div class="split-bar" style="margin-top:14px" aria-hidden="true">${w.platforms.map((p) => `<i style="width:${(p.minutes / Math.max(1, w.total_minutes)) * 100}%;background:${plat(p.platform).color}"></i>`).join('')}</div>
        <div class="legend">${w.platforms.slice(0, 4).map((p) => `<span><i class="dot" style="background:${plat(p.platform).color}"></i>${esc(plat(p.platform).label)} ${time(p.minutes)}</span>`).join('')}</div></div>` : ''}
      ${a.unlocked && shows('achievements') ? `<div class="wcard wr-ach"><div class="muted">Achievements</div><div class="big">${a.unlocked.toLocaleString()}</div><div class="muted">unlocked in ${plural(a.games, 'game')}${a.points ? ` · ${a.points.toLocaleString()}G` : ''}</div>
        ${a.rarest && shows('rarity') ? `<div class="wr-rare"><div style="min-width:0"><div class="ellipsis"><b>${esc(a.rarest.name || 'Hidden achievement')}</b></div><div class="small muted">${esc(a.rarest.title)} · the rarest, ${fmtRarity(a.rarest.rarity)} of players</div></div></div>` : ''}</div>` : ''}
    </div>
    ${finishedCard(w, name)}
    <div class="grid grid-2" style="margin-top:16px">
      ${w.top_games.length ? `<div class="card"><div class="card-h"><h2>Top games</h2></div>${topList(w.top_games, { coverFn: (g) => cover(g), limit: 10 })}</div>` : ''}
      <div class="card"><div class="card-h"><h2>New this month</h2></div><div class="list">${w.new_game_list.map((g) => `<a class="item" href="/game/${g.game_id}" data-link>${cover(g)}<div class="grow ttl ellipsis">${esc(g.title)}</div><span class="small muted">${fmtDate(g.first)}</span></a>`).join('') || `<p class="muted">${w.new_games ? '—' : 'No game was new to you this month.'}</p>`}</div></div>
    </div></div>`;
  mountCharts(view);
  bind();
  function bind() {
    bindShare(view);
    $('#wr-add')?.addEventListener('click', () => addPlaySheet());
    $('#wr-est').addEventListener('change', (e) => navigate(`/wrapped/${key}${e.target.checked ? '' : '?estimates=exclude'}`, { replace: true }));
  }
}

/** " That is 3h more than April." A running month is compared with the same part of the last one. */
function compared(w) {
  const p = w.previous;
  if (!p || !shows('comparisons')) return '';
  const d = w.total_minutes - p.total_minutes;
  const than = `${esc(monthOnly(p.month))}${w.current ? ' by this day' : ''}`;
  return d ? ` That is ${time(Math.abs(d))} ${d > 0 ? 'more' : 'less'} than ${than}.` : ` The same as ${than}.`;
}

/** The month as a calendar: a square per day, darker with more tracked play. */
function calendar(w) {
  const first = new Date(`${w.month}-01T12:00`);
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const starts = state.settings?.week_starts_on ?? 1;
  const by = new Map(w.days.map((d) => [Number(d.day.slice(8)), d.minutes]));
  const max = Math.max(1, ...by.values());
  const names = [...Array(7)].map((_, i) => new Date(2024, 0, 7 + ((starts + i) % 7)).toLocaleDateString(undefined, { weekday: 'narrow' })); // (7 January 2024 was a Sunday)
  const cells = [...Array(count)].map((_, i) => {
    const m = by.get(i + 1) || 0;
    const words = `${dayWords(`${w.month}-${String(i + 1).padStart(2, '0')}`)}: ${m ? fmtMin(m) : 'no play'}`;
    return `<i class="${m ? `l${Math.max(1, Math.ceil((m / max) * 4))}` : ''}" title="${esc(words)}">${i + 1}</i>`;
  }).join('');
  return `<div class="wr-cal" role="img" aria-label="${esc(`Played on ${plural(w.days_played, 'day')} of ${count}`)}">${names.map((n) => `<b>${n}</b>`).join('')}${'<span></span>'.repeat((first.getDay() - starts + 7) % 7)}${cells}</div>`;
}

function finishedCard(w, name) {
  if (!w.finished_list.length) return '';
  return `<div class="card" id="wr-finished" style="margin-top:16px"><div class="card-h"><h2>Finished in ${esc(name)}</h2></div><div class="list">${w.finished_list.map((x) => `<a class="item" href="/game/${x.game_id}" data-link>${cover(x)}<div class="grow"><div class="ttl ellipsis">${esc(x.title)}</div><div class="sub">${esc(dateWords(x.on))}</div></div><span class="badge ${x.kind === 'completed' ? 'good' : ''}">${x.kind === 'completed' ? '100%' : 'Beaten'}</span></a>`).join('')}</div></div>`;
}

/** The picture Share makes of a month (sharecard.js). */
function shareCardOf(w, name, top) {
  return {
    kicker: `My ${name} in games`,
    big: time(w.total_minutes),
    bigLabel: w.current ? 'time played so far' : 'time played',
    titleLabel: top ? 'Game of the month' : '',
    title: top ? top.title : '',
    rows: [
      ['Games played', String(w.games_played)],
      w.finished ? ['Finished', String(w.finished)] : null,
      w.longest_streak > 1 && shows('streaks') ? ['Longest streak', `${w.longest_streak} days`] : null,
      w.platforms.length ? ['Mostly on', plat(w.platforms[0].platform).label] : null,
    ].filter(Boolean).slice(0, 3),
    foot: `${name} in review`,
    list: w.top_games.length > 1 ? { title: 'Top games', items: w.top_games.slice(0, 3).map((g) => [g.title, time(g.minutes)]) } : null,
  };
}
