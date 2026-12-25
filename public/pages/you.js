import { esc, icon, api, state, plural, fmtMin, knownYears } from '../app.js';
import { prose, emptyState, checkFirstImport } from './shared.js';
import { showsTrophy, allTrophies, shownStories } from '../show.js';


// =====================================================================
// You: the hub of the pages about the player (Insights, Legends, Year in review; Trophies is its own tab). It
// opens with what stands out this year and the milestones closest to being reached, each a door to
// its page; the sections bar above every one of those pages leads back here.
// =====================================================================

export async function you(view, stale) {
  // this calendar year, as the heading says; in January a year has too little to stand out, so the last 12 months
  const early = new Date().getMonth() === 0;
  const [f, m, life] = await Promise.all([
    api(`/stats/findings?range=${early ? '365d' : 'year'}&limit=${document.documentElement.dataset.hide ? 8 : 3}`).catch(() => null),
    api('/stats/milestones?limit=1').catch(() => null),
    api('/stats/lifetime').catch(() => null),
    knownYears(), // (which year there is to review)
  ]);
  if (stale()) return;
  const year = state.latestYear || new Date().getFullYear();
  const near = (m?.coming || []).filter((x) => x.current > 0 && showsTrophy(x)).slice(0, 4);
  const found = shownStories(f?.findings).slice(0, 3);
  const excluded = !life?.total_minutes && life?.excluded_minutes
    ? `${fmtMin(life.excluded_minutes,{precise:true})} excluded from totals. Check which copies count before adding more hours.` : '';
  if (!m?.first_day && !found.length && !near.length && !life?.total_minutes) {
    const pending = life && !life.games ? await checkFirstImport() : null;
    if (stale()) return;
    const text = !life ? 'Couldn’t check your library. Try again before adding anything.'
      : excluded || (life.games ? 'Your games are saved. Dated play will show your habits and stories here.'
      : pending?.text || 'Connect an account or start with a game you remember. Dated play will show your habits and stories here.');
    const action = !life ? '<a class="btn primary" href="/you" data-link>Try again</a>'
      : excluded ? '<a class="btn primary" href="/librarian/review" data-link>Review games</a>'
      : life.games ? '<a class="btn primary" href="/library" data-link>Browse library</a>'
      : pending?.action || `<a class="btn primary" href="/accounts?add=1" data-link>${icon('plus')}Connect an account</a><a class="btn" href="/librarian/remember" data-link>Remember old games</a>`;
    view.innerHTML = `<div class="page-h"><div><h1>You</h1><p>What your play says about you.</p></div></div>
      <div class="card">${emptyState('user', excluded ? 'Your hours are excluded' : life ? 'Nothing to tell yet' : 'Library unavailable', text, action)}</div>`;
    return;
  }
  view.innerHTML = `<div class="page-h"><div><h1>You</h1><p>What your play says about you${m?.first_day ? `, from ${m.first_precision === 'day' ? '' : 'about '}${m.first_day.slice(0, 4)} on` : ''}.</p>${life?.total_minutes ? `<p class="you-life"><b>${fmtMin(life.total_minutes,{precise:true})}</b> across ${plural(life.games_played || life.games, 'game')}${life.platforms?.length > 1 ? ` on ${plural(life.platforms.length, 'platform')}` : ''}, all time</p>` : ''}</div></div>
    ${excluded ? `<a class="card you-year" href="/librarian/review" data-link><span class="grow"><b>Review games</b><span class="small muted">${excluded}</span></span>${icon('chevR','ic-16')}</a>` : ''}
    ${life?.baseline_minutes && life.baseline_minutes === life.total_minutes
      ? `<a class="card you-year" href="/librarian/dates" data-link><span class="mi">${icon('history','ic-18')}</span><span class="grow"><b>Date old games</b><span class="small muted">Your hours count. Add dates to see which year they belong to.</span></span>${icon('chevR','ic-16')}</a>`
      : `<div class="you-reviews"><a class="card you-year" href="/wrapped/${year}" data-link><span class="mi">${icon('trail', 'ic-18')}</span><span class="grow"><b>${year} in review</b><span class="small muted">${year === new Date().getFullYear() ? 'The trail you left this year, month by month' : `The trail you left in ${year}, month by month`}</span></span>${icon('chevR', 'ic-16')}</a>
      <a class="card you-year" href="/wrapped/month" data-link><span class="mi">${icon('trail', 'ic-18')}</span><span class="grow"><b>Month in review</b><span class="small muted">Your last full month, with a picture to share</span></span>${icon('chevR', 'ic-16')}</a></div>`}
    ${found.length ? `<section class="card" id="you-found"><div class="card-h"><h2>What stands out ${early ? 'in the last 12 months' : 'this year'}</h2><a href="/insights" data-link>All insights${icon('chevR', 'ic-inline')}</a></div>
      <div class="ins-findings">${found.map((x) => `<div class="ins-finding"><div class="eyebrow">${esc(x.title)}</div><p>${prose(x.parts)}</p></div>`).join('')}</div></section>` : ''}
    ${near.length ? `<section class="card" id="you-near"><div class="card-h"><h2>Coming up</h2><a href="/milestones" data-link>${allTrophies() ? `${plural(m.total || 0, 'trophy', 'trophies')} so far` : 'Trophy case'}${icon('chevR', 'ic-inline')}</a></div>
      <div class="near you-near">${near.map((x) => `<div class="near-r"><div class="row between"><span class="near-t">${esc(x.text)}</span><span class="small muted nowrap">${x.percent}%</span></div><div class="ms-bar" role="img" aria-label="${x.percent}% of the way"><i style="width:${x.percent}%"></i></div></div>`).join('')}</div></section>` : ''}`;
}
