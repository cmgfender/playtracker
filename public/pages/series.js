// A series' page (/legend/series/:id), made of what makes that series itself: its colours and your
// covers at the top with every main game as a step, the map of how its games really relate (Zelda's
// timeline that splits in three, who lived through which Resident Evil), what to play next and why,
// your life with it in two pictures (series-you.js), your story in it, and all of its games (franchises.js).
import { esc, fmtMin, fmtDate, icon, plural, imgSrc } from '../app.js';
import { prose } from './shared.js';
import { addGameModal } from './when.js';
import { BRAND } from '../brand.js';
import { youCards, rarestCard } from './series-you.js';
import { franchiseBody, paceWords, youWords, shortTitle, seriesTile, nameIn, lookVars, stateWords } from './franchises.js';
import { shows, shownStories } from '../show.js';
import { seriesStats } from '../gamestats.js';

const PLAYED = new Set(['finished', 'playing', 'played', 'dropped']);
const hours = (m) => fmtMin(m, { short: m >= 600 });
const dayTime = (k) => new Date(`${k}T12:00`).getTime();
const NAMED = { remake: 'remake', remaster: 'remaster', rerelease: 're-release' };

/** The top: its colours over your covers, where you stand in a sentence, a step for each main game. */
function hero(l, f, standing) {
  const t = l.totals; const m = f.mainline;
  const art = (f.covers || []).slice(0, 4);
  // the first of them you started, by the day (not by its release)
  const began = f.your_order?.games?.[0];
  const first = began && m?.played > 1 ? ` It began with <b>${esc(shortTitle(began.title, f.name))}</b> in ${began.first_day.slice(0, 4)}.` : '';
  const line = m?.total === 1
    ? m.played ? 'You have played <b>its only main game</b>.' : t.played ? `You have played ${plural(t.played, 'game')} of it, not its only main one yet.` : 'Its only main game is not played yet.'
    : m?.total
    ? m.played ? `You have played <b>${m.played} of its ${plural(m.total, 'main game')}</b>${m.played === m.total ? ', every one of them' : ''}.${first}`
      : t.played ? `You have played ${plural(t.played, 'game')} of it, none of its ${m.total} main ones yet.` : `None of its ${plural(m.total, 'main game')} played yet.`
    : `${plural(t.games, 'game')} in your library, ${t.played === t.games ? 'all of them played' : `${t.played} played`}.`;
  const mains = m ? f.items.filter((it) => it.kind === 'main') : [];
  const steps = mains.length > 1 ? `<ol class="sp-steps" aria-label="Its main games in release order">${mains.map((it) => `<li class="s-${it.state}" title="${esc(`${it.title} (${it.year}): ${stateWords(it)}`)}"><span class="sr-only">${esc(it.title)}, ${it.year}: ${esc(stateWords(it))}</span></li>`).join('')}</ol>
      <div class="sp-key" aria-hidden="true"><span class="k-fin">Finished</span><span class="k-play">Played</span><span class="k-own">In your library</span><span class="k-miss">Not yet</span></div>` : '';
  const facts = [
    [t.minutes ? hours(t.minutes) : '0h', 'played'],
    m?.total ? [`${m.played}<small>/${m.total}</small>`, 'main games'] : [String(t.games), t.games === 1 ? 'game' : 'games'],
    [String(m ? m.finished : t.finished ?? 0), 'finished'],
    t.first_day ? [t.first_day.slice(0, 4) === t.last_day.slice(0, 4) ? t.first_day.slice(0, 4) : `${t.first_day.slice(0, 4)}–${t.last_day.slice(2, 4)}`, 'your years'] : null,
  ].filter(Boolean);
  return `<header class="sp-hero${art.length ? '' : ' plain'}" style="${lookVars(f)}">
    ${art.length ? `<div class="sp-bg" aria-hidden="true">${art.slice(0, 3).map((u) => `<img ${imgSrc(u)} alt="" data-fail="remove">`).join('')}</div>` : ''}
    <div class="sp-hero-in"><div class="sp-hero-t">
      <div class="eyebrow">Series${f.released?.from ? ` · since ${f.released.from}` : ''}</div>
      <h1>${esc(l.name)}</h1>
      <p>${line}</p>
      <dl class="sp-facts">${facts.map(([v, k]) => `<div><dd>${v}</dd><dt>${k}</dt></div>`).join('')}</dl>
    </div>
    ${art.length ? `<div class="sp-fan n${art.length}" aria-hidden="true">${art.map((u) => `<img ${imgSrc(u)} alt="" data-fail="remove">`).join('')}</div>` : ''}</div>
    ${steps}${standing || ''}</header>`;
}

/** How its games fit together. Each kind of map is drawn its own way; each game in it shows where you stand. */
export function mapCard(f) {
  const map = f.map;
  if (!map) return '';
  const by = new Map(f.items.map((it) => [it.key, it]));
  const tile = (c, o = {}) => seriesTile(by.get(c.key), f, { label: c.label, ...o });
  const head = (r) => `<div class="sp-rh"><b>${r.series ? `<a class="link-plain" href="/legend/series/${encodeURIComponent(r.series)}" data-link>${esc(r.name)}</a>` : esc(r.name)}</b><span class="sp-n">${r.played} of ${r.total}</span><span class="nt">${esc(r.note)}</span></div>`;
  const row = (r, more = '') => `<div class="sp-row${more}${r.role ? ` r-${r.role}` : ''}${r.played ? ' on' : ''}">${head(r)}<ol class="sp-cells">${r.cells.map((c) => `<li>${tile(c)}</li>`).join('')}</ol></div>`;
  let body;
  if (map.kind === 'numbers') {
    body = `<div class="sp-nums">${map.rows.map((r) => {
      const it = by.get(r.key); const on = PLAYED.has(it.state);
      return `<div class="sp-num s-${it.state}${on ? ' on' : ''}">${tile({ key: r.key }, { numeral: r.number })}
        ${r.cells.length ? `<ul>${r.cells.map((c) => { const x = by.get(c.key); const href = x.game?.id ?? x.via?.game_id; const t = esc(nameIn(x.title, f));
          return `<li class="s-${x.state}">${href ? `<a href="/game/${href}" data-link>${t}</a>` : `<span>${t}</span>`}<span class="sr-only">: ${esc(stateWords(x))}</span></li>`; }).join('')}</ul>` : ''}</div>`;
    }).join('')}</div>`;
  } else if (map.kind === 'grid') {
    const at = new Map(map.cols.map((c, i) => [c.key, i]));
    body = `<div class="sp-grid-w" tabindex="0" role="region" aria-label="${esc(map.title)}"><table class="sp-grid"><thead><tr><td></td>${map.cols.map((c) => `<th scope="col">${tile(c)}</th>`).join('')}</tr></thead><tbody>
      ${map.rows.map((r) => {
        const has = new Set(r.cells.map((c) => at.get(c.key))); const lo = Math.min(...has); const hi = Math.max(...has);
        return `<tr class="${r.played ? 'on' : ''}"><th scope="row"><b>${esc(r.name)}</b><span class="nt">${esc(r.note)}</span><span class="sp-n">${r.played} of ${r.total}</span></th>${map.cols.map((c, i) => {
          const it = by.get(c.key);
          return `<td class="${i >= lo && i <= hi ? 'ln' : ''}${i === lo ? ' a' : ''}${i === hi ? ' z' : ''}">${has.has(i) ? `<i class="s-${it.state}"></i><span class="sr-only">${esc(shortTitle(it.title, f.name))}, ${esc(stateWords(it))}</span>` : ''}</td>`;
        }).join('')}</tr>`;
      }).join('')}</tbody></table></div>`;
  } else if (map.kind === 'tree') {
    const of = (role) => map.rows.filter((r) => r.role === role).map((r) => row(r)).join('');
    body = `<div class="sp-tree">${of('trunk')}<div class="sp-branches">${of('branch')}</div>${of('apart')}</div>`;
  } else {
    // where there is room, short rows stand two abreast; a long one takes the whole width
    let col = 0; let line = 0;
    body = `<div class="sp-lanes k-${map.kind}">${map.rows.map((r) => {
      const wide = r.cells.length > 3;
      if (wide && col) { col = 0; line += 1; }
      const cls = `${wide ? ' wide' : ''}${line ? '' : ' top'}`;
      if (wide || col) { col = 0; line += 1; } else col = 1;
      return row(r, cls);
    }).join('')}</div>`;
  }
  return `<section class="card sp-map" id="sp-map" style="${lookVars(f)}"><div class="card-h"><div><h2>${esc(map.title)}</h2>${map.note ? `<p class="small muted">${esc(map.note)}</p>` : ''}</div></div>${body}</section>`;
}

const WHY = {
  carry_on: (p, it) => ['Carry on', `${it.game?.minutes ? `${hours(it.game.minutes)} so far, last` : 'Last'} played ${fmtDate(dayTime(it.game.last_day), { month: 'long', day: 'numeric' })}.`],
  line: (p) => ['More of what you play most', `${p.line}: ${p.played} of ${p.total} played.`],
  yours: (p) => ['Already yours', p.via ? `It is in ${p.via}, which you have.` : 'In your library, not played yet.'],
  newest: (p) => ['The newest one', new Date().getFullYear() - p.year > 1 ? `From ${p.year}, and you have not played it.` : 'Out now, and you have not played it.'],
  recent: (p) => [new Date().getFullYear() - p.year > 3 ? 'The last one before this year' : 'A recent one', `From ${p.year}, and you have not played it.`],
  order: () => ['Next in release order', 'The next main game you have not played.'],
  after: () => ['Further on', 'It came out after the last one you played.'],
  before: () => ['One you skipped', 'You have played one that came out after it.'],
  start: () => ['Where it starts', 'The first of its main games.'],
  finish: (p, it, f) => ['Not marked finished', `You played it for ${hours(p.minutes)}${f.mainline?.total > 1 ? ', and every other main game too' : ''}.`],
};

// the same on a studio's page (studio.js), whose games are no series
const STUDIO_WHY = {
  order: () => ['Next by release', 'The next of its best-known games you have not played.'],
  finish: (p) => ['Not marked finished', `You played it for ${hours(p.minutes)}.`],
};

/** What to play next, up to three, each saying why. */
export function picksCard(f) {
  if (!f.picks?.length) return '';
  const by = new Map(f.items.map((it) => [it.key, it]));
  return `<section class="sp-picks n${f.picks.length}" id="sp-next" aria-label="What to play next" style="${lookVars(f)}">${f.picks.map((p) => {
    const it = by.get(p.key); const [head, why] = ((f.studio && STUDIO_WHY[p.why]) || WHY[p.why])(p, it, f);
    const as = p.play_as ? ` ${p.play_as.title === p.title || p.play_as.title.startsWith(`${p.title} (`) ? `There is a ${p.play_as.year} ${NAMED[p.play_as.kind]}.` : `Newest version: ${esc(shortTitle(p.play_as.title, f.name))} (${p.play_as.year}).`}` : '';
    const name = esc(shortTitle(p.title, f.name));
    return `<div class="card sp-pick">${seriesTile(it, f, { bare: true })}<div class="grow"><div class="eyebrow">${esc(head)}</div>
      <div class="sp-pick-t">${p.game_id ? `<a class="link-plain" href="/game/${p.game_id}" data-link>${name}</a>` : name} <span class="muted">${p.year}</span></div>
      <p class="small muted">${esc(why)}${as}</p>${p.game_id ? '' : `<button type="button" class="btn sm" data-add-game="${esc(`${p.title}${p.title.endsWith(`(${p.year})`) ? '' : ` (${p.year})`}`)}">${icon('plus', 'ic-inline')}Played it? Add it</button>`}</div></div>`;
  }).join('')}</section>`;
}

/** Your story in it, beside how the series works. */
function storyCards(l, f, chart) {
  const g = f.guide;
  const pace = paceWords(g?.pace, f.name);
  // (where you came in is the story's first chapter)
  const you = youWords(g?.you, f.name, { first: false });
  const about = g && (g.about || pace || you.length) ? `<div class="card fr-guide"><div class="card-h"><h2>${g.about ? 'How the series works' : l.chapters.length && l.totals.played ? 'The series and you' : 'The series so far'}</h2></div>
    ${g.about ? `<p class="fr-about">${esc(g.about)}</p>` : ''}${g.start ? `<p class="small muted"><b>Where to start.</b> ${esc(g.start)}</p>` : ''}
    ${g.links?.length ? `<p class="small muted fr-links"><b>Your record elsewhere.</b> ${g.links.map((x) => `<a class="link" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a>: ${esc(x.note)}`).join('. ')}.</p>` : ''}
    ${pace ? `<p class="small fr-pace">${icon('clock', 'ic-inline')}${pace}</p>` : ''}
    ${you.length ? `<ul class="small fr-you">${you.map((x) => `<li>${x}</li>`).join('')}</ul>` : ''}</div>` : '';
  // with none of it played there is no story of yours to tell
  if (!l.totals.played) return about ? `<div class="sp-two one">${about}</div>` : '';
  const story = `<div class="card lg-story"><div class="card-h"><h2>Your story in it</h2></div>
    ${l.chapters.length ? shownStories(l.chapters).map((c) => `<div class="lg-ch" data-ch="${c.id}"><h3>${esc(c.title)}</h3><p>${prose(c.parts)}</p></div>`).join('') : '<p class="muted">There is nothing to tell yet: none of it has been played.</p>'}</div>`;
  return `<div class="sp-two${about || chart ? '' : ' one'}">${story}<div class="sp-side">${about}${chart}</div></div>`;
}

/** The whole page. `parts`: what the legend pages share (its standing among your series, the hours by year). */
export function seriesPage(view, l, { back, standing, chart, mount }) {
  const f = l.series_detail;
  view.innerHTML = `${back}${hero(l, f, standing)}${mapCard(f)}${picksCard(f)}<div style="${lookVars(f)}">${youCards(f)}<div id="sp-counts" data-info="gamestats" hidden></div>${rarestCard(f)}${storyCards(l, f, chart)}</div><div id="lg-series" style="${lookVars(f)}"></div>`;
  mount(view);
  const counts = view.querySelector('#sp-counts');
  if (shows('gamestats')) seriesStats(counts, f, () => !counts.isConnected);
  franchiseBody(view.querySelector('#lg-series'), f);
  view.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add-game]');
    if (add) addGameModal({ title: add.dataset.addGame, note: `Played it before, or somewhere ${BRAND.name} does not see? Add it with roughly how long and when.` }).catch(() => {});
  });
  openRows(view);
}

/** A long row of a map opens on the first game of it you played. */
export function openRows(view) {
  for (const box of view.querySelectorAll('.sp-cells, .sp-grid-w')) {
    const on = box.querySelector(':is(.sp-t).played');
    if (!on || box.scrollWidth <= box.clientWidth) continue;
    const pin = box.querySelector('tbody th')?.offsetWidth || 0;
    const x = on.getBoundingClientRect().left - box.getBoundingClientRect().left - pin;
    if (x > (box.clientWidth - pin) * 0.6) box.scrollLeft = x - 40;
  }
}
