import { esc, icon, api, state, plural, fmtHours } from '../app.js';
import { prose, emptyState } from './shared.js';

// =====================================================================
// You: the hub of the pages about the player (Insights, Legends, Year in review; Trophies is its own tab). It
// opens with what stands out this year and the milestones closest to being reached, each a door to
// its page; the sections bar above every one of those pages leads back here.
// =====================================================================
const DOORS = [
  ['/insights', 'insights', 'Insights', 'What your play shows that you would not have guessed: when you play, how long, what you finish.'],
  ['/legends', 'book', 'Legends', 'Your stories: the series you followed, the makers, the consoles and the eras of your own life.'],
];

export async function you(view, stale) {
  // this calendar year, as the heading says; in January a year has too little to stand out, so the last 12 months
  const early = new Date().getMonth() === 0;
  const [f, m, life] = await Promise.all([
    api(`/stats/findings?range=${early ? '365d' : 'year'}&limit=3`).catch(() => null),
    api('/stats/milestones?limit=1').catch(() => null),
    api('/stats/lifetime').catch(() => null),
  ]);
  if (stale()) return;
  const year = state.latestYear || new Date().getFullYear();
  const near = (m?.coming || []).filter((x) => x.current > 0).slice(0, 4);
  const found = f?.findings || [];
  // nothing played yet: one way forward, not a year in review of nothing
  if (!m?.first_day && !found.length && !near.length) {
    view.innerHTML = `<div class="page-h"><div><h1>You</h1><p>What your play says about you.</p></div></div>
      <div class="card">${emptyState('user', 'Nothing to tell yet', 'Once Vestigo knows what you have played, this is where your habits, your stories and your year in review show up.', `<a class="btn primary" href="/accounts?add=1" data-link>${icon('plus')}Connect an account</a>`)}</div>`;
    return;
  }
  view.innerHTML = `<div class="page-h"><div><h1>You</h1><p>What your play says about you${m?.first_day ? `, from ${m.first_precision === 'day' ? '' : 'about '}${m.first_day.slice(0, 4)} on` : ''}.</p>${life?.total_minutes ? `<p class="you-life"><b>${fmtHours(life.total_minutes)} hours</b> across ${plural(life.games_played || life.games, 'game')}${life.platforms?.length > 1 ? ` on ${plural(life.platforms.length, 'platform')}` : ''}, all time</p>` : ''}</div></div>
    <a class="card you-year" href="/wrapped/${year}" data-link><span class="mi">${icon('trail', 'ic-18')}</span><span class="grow"><b>${year} in review</b><span class="small muted">The trail you left this year, month by month</span></span>${icon('chevR', 'ic-16')}</a>
    ${found.length ? `<section class="card" id="you-found"><div class="card-h"><h2>What stands out ${early ? 'in the last 12 months' : 'this year'}</h2><a href="/insights" data-link>All insights${icon('chevR', 'ic-inline')}</a></div>
      <div class="ins-findings">${found.map((x) => `<div class="ins-finding"><div class="eyebrow">${esc(x.title)}</div><p>${prose(x.parts)}</p></div>`).join('')}</div></section>` : ''}
    ${near.length ? `<section class="card" id="you-near"><div class="card-h"><h2>Coming up</h2><a href="/milestones" data-link>${plural(m.total || 0, 'trophy', 'trophies')} so far${icon('chevR', 'ic-inline')}</a></div>
      <div class="near you-near">${near.map((x) => `<div class="near-r"><div class="row between"><span class="near-t">${esc(x.text)}</span><span class="small muted nowrap">${x.percent}%</span></div><div class="ms-bar" role="img" aria-label="${x.percent}% of the way"><i style="width:${x.percent}%"></i></div></div>`).join('')}</div></section>` : ''}
    <div class="you-doors">${DOORS.map(([href, ic, title, text]) => `<a class="card you-door" href="${href}" data-link><span class="mi">${icon(ic, 'ic-18')}</span><b>${title}</b><span class="small muted">${text}</span></a>`).join('')}</div>`;
}
