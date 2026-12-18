// Series (part of Legends): the list of every series in your library, and the body of a series'
// legend - its timeline. The story on top of it is the legend page's (pages/legends.js).
// The series in your library, the big ones with every entry in release order (the ones
// you don't own too) grouped into the series' eras, the remakes, remasters and re-releases linked to
// the games they are versions of, what to play next, the order you played them in, and - where the
// story is told out of order - the story order.
import { esc, fmtMin, fmtDate, platDot, icon, api, plural, coverHue, monogram, imgSrc } from '../app.js';
import { emptyState, mainGamesWords } from './shared.js';
import { addGameModal } from './when.js';
import { BRAND } from '../brand.js';

const MADE = { remake: 'Remade', remaster: 'Remastered', rerelease: 'Re-released' };
const KIND = { spinoff: 'Spin-off', remake: 'Remake', remaster: 'Remaster', rerelease: 'Re-release', collection: 'Collection', hub: 'App', other: 'Also in the series' };
const ADDON = { test: 'Beta', bonus: 'Bonus content' };
// how a game is played, where it is not one you buy and finish
const PLAY = { free: 'Free to play', mmo: 'Online world (MMO)', online: 'Online only' };
/** " (2019)" after a title, unless the title already ends with its year. */
const yr = (x) => (x.year && !String(x.title).endsWith(`(${x.year})`) ? ` (${x.year})` : '');
const STATE = {
  finished: ['Finished', 'good'], playing: ['Playing', 'accent'], played: ['Played', ''], dropped: ['Dropped', 'bad'], owned: ['In your library', ''], wanted: ['On your wish list', ''], missing: ['Not in your library', ''],
};
const MON = { year: 'numeric', month: 'short' };
const years = (a, b) => (a && b && a !== b ? `${a}–${b}` : a || b || '');
const played = (f) => years(f.first_day?.slice(0, 4), f.last_day?.slice(0, 4));

/** Up to four covers of the franchise's games, most played first. */
function covers(f) {
  const c = f.covers.slice(0, 4);
  if (!c.length) return `<div class="fr-covers ph" style="--ph-h:${coverHue(f.name)}"><span>${esc(monogram(f.name))}</span></div>`;
  return `<div class="fr-covers n${c.length}" data-h="${coverHue(f.name)}" data-mono="${esc(monogram(f.name))}">${c.map((u) => `<img ${imgSrc(u)} alt="" loading="lazy" data-fail="vg">`).join('')}</div>`;
}

function card(f) {
  const m = f.mainline;
  const pct = m && m.total ? Math.round((m.played / m.total) * 100) : null;
  return `<a class="card fr-card" href="/legend/series/${encodeURIComponent(f.id)}" data-link>
    ${covers(f)}
    <div class="fr-body">
      <div class="row between" style="gap:8px"><span class="ttl">${esc(f.name)}</span><b class="nowrap">${f.minutes ? fmtMin(f.minutes, { short: f.minutes >= 600 }) : ''}</b></div>
      <div class="sub">${(m && mainGamesWords(m, f.played)) || plural(f.games, 'game')}${played(f) ? ` · played ${played(f)}` : ''}</div>
      ${pct != null ? `<div class="ms-bar" role="img" aria-label="${pct}% of the main games played"><i style="width:${pct}%;background:var(--accent-mark)"></i></div>` : ''}
      ${f.next ? `<div class="tiny muted ellipsis" title="Next: ${esc(f.next.title)} (${f.next.year})">Next: ${esc(f.next.title)} (${f.next.year})</div>` : ''}
      ${f.era_count > 1 && f.your_era ? `<div class="tiny muted ellipsis" title="Your era: ${esc(f.your_era.name)} (${years(f.your_era.from, f.your_era.to)})">Your era: ${esc(f.your_era.name)} (${years(f.your_era.from, f.your_era.to)})</div>` : ''}
    </div></a>`;
}

const FIRST = 36;

export async function franchises(view, stale) {
  const r = await api('/franchises');
  if (stale()) return;
  view.innerHTML = `<a href="/legends" data-link class="btn ghost sm page-back" style="margin:-4px 0 10px -6px">${icon('back')}Legends</a>
    <div class="page-h"><div><h1>Series</h1><p>${r.total ? `${plural(r.total, 'series', 'series')} in your library · ${r.curated} of the big ones, with every entry in the order it came out` : 'The series your games belong to'}</p></div></div>
    <div id="fr-host"></div>`;
  const host = view.querySelector('#fr-host');
  if (!r.total) {
    host.innerHTML = `<div class="card">${emptyState('grid', 'No series yet', 'Series show up as soon as your library holds a game of one: the big ones (Halo, Final Fantasy, Resident Evil…) with every entry in release order, the rest from IGDB and the titles.')}</div>`;
    return;
  }
  const st = { q: '', only: '', all: false };
  const paint = () => {
    const want = st.q.toLowerCase();
    const list = r.items.filter((f) => (!want || f.name.toLowerCase().includes(want)) && (!st.only || (st.only === 'curated') === f.curated));
    // a big library has hundreds of series (a 75,000px page on a phone): the most played first, the rest on request
    const some = st.all || list.length <= FIRST + 6 ? list : list.slice(0, FIRST);
    host.querySelector('#fr-list').innerHTML = list.length ? some.map(card).join('') : '<p class="muted">No series match.</p>';
    host.querySelector('#fr-more').innerHTML = some.length < list.length ? `<button class="btn" data-all>Show all ${list.length.toLocaleString()} series</button>` : '';
  };
  host.innerHTML = `<div class="row wrap between" style="gap:10px;margin-bottom:14px">
      <div class="search grow" style="max-width:360px">${icon('search')}<input class="input" id="fr-q" placeholder="Search series" aria-label="Search series"></div>
      <div class="seg" aria-label="Show"><button data-only="" class="on">All</button><button data-only="curated">The big ones</button><button data-only="other">Others</button></div></div>
    <div class="fr-grid" id="fr-list"></div><div id="fr-more" class="row" style="justify-content:center;margin-top:16px"></div>`;
  paint();
  host.querySelector('#fr-q').addEventListener('input', (e) => { st.q = e.target.value; paint(); });
  host.addEventListener('click', (e) => {
    if (e.target.closest('[data-all]')) { st.all = true; paint(); return; }
    const b = e.target.closest('[data-only]');
    if (!b) return;
    st.only = b.dataset.only;
    host.querySelectorAll('[data-only]').forEach((x) => x.classList.toggle('on', x === b));
    paint();
  });
}

/** How an entry stands when it stands through another version: "You played the 2019 remake", "In The Master Chief Collection, which you played". */
function viaLabel(it) {
  const v = it.via;
  if (v.kind === 'collection') return `In ${v.title}${v.played ? ', which you played' : ', which you own'}`;
  const name = v.title === it.title || String(v.title).startsWith(`${it.title} (`) ? `the ${v.year ?? ''} ${(KIND[v.kind] || 'version').toLowerCase()}`.replace(/\s+/g, ' ') : v.title;
  return { finished: `You finished ${name}`, playing: `Playing ${name}`, played: `You played ${name}`, dropped: `You dropped ${name}` }[it.state] || `You have ${name}`;
}

/** What a version is a version of, and what became of an original since: "Remade in 2019 · Remastered as Resident Evil HD Remaster (2014)", links where they are yours. */
function versionsLine(it) {
  const link = (x) => (x.game_id ? `<a class="link-plain" href="/game/${x.game_id}" data-link>${esc(x.title)}</a>` : esc(x.title));
  const out = [];
  if (it.of?.length) {
    const what = it.kind === 'collection' ? 'Holds' : `${KIND[it.kind] || 'Version'} of`;
    const list = it.of.slice(0, 4).map((o) => `${esc(o.title)}${yr(o)}`).join(', ');
    out.push(`${what}${it.partial ? ' part of' : ''} ${list}${it.of.length > 4 ? ` and ${it.of.length - 4} more` : ''}`);
  }
  const vs = (it.versions || []).filter((v) => v.kind !== 'collection');
  // the same name again: only the year says which ("Remade in 2019"); a new name is named
  const said = (v) => (v.title === it.title || String(v.title).startsWith(`${it.title} (`) ? `${MADE[v.kind] || 'Re-released'}${v.year ? ` in ${v.year}` : ''}` : `${MADE[v.kind] || 'Re-released'} as ${link(v)}${yr(v)}`);
  if (vs.length) out.push(`${vs.slice(0, 3).map(said).join(' · ')}${vs.length > 3 ? ` · ${vs.length - 3} more` : ''}`);
  return out.length ? `<div class="fr-versions">${out.join(' · ')}</div>` : '';
}

function item(it, i, { showYear = true } = {}) {
  const g = it.game;
  const [label, cls] = it.via ? [viaLabel(it), (STATE[it.state] || STATE.missing)[1]] : STATE[it.state] || STATE.missing;
  const thumb = g?.cover_url ? `<img class="fr-thumb" ${imgSrc(g.cover_url)} alt="" loading="lazy" data-ph="fr-thumb ph" data-h="${coverHue(it.title)}" data-mono="${esc(monogram(it.title))}" data-fail="vg">`
    : `<span class="fr-thumb ph" style="--ph-h:${coverHue(it.title)}">${esc(monogram(it.title))}</span>`;
  const href = g ? `/game/${g.id}` : it.via?.game_id ? `/game/${it.via.game_id}` : null;
  const title = href ? `<a class="ttl link-plain" href="${href}" data-link>${esc(it.title)}</a>` : `<span class="ttl">${esc(it.title)}</span>`;
  const addons = (it.addons || []).map((a) => `<a class="badge" href="/game/${a.id}" data-link title="${esc(a.title)}">${ADDON[a.kind] || 'Extra'}${a.minutes ? ` · ${fmtMin(a.minutes, { short: true })}` : ''}</a>`).join('');
  return `<li class="fr-item s-${it.state}${it.kind !== 'main' ? ` k-${it.kind}` : ''}">
    <span class="fr-year">${showYear ? it.year ?? '' : `${i + 1}`}</span>${thumb}
    <div class="grow" style="min-width:0">
      <div class="row wrap" style="gap:6px">${title}${KIND[it.kind] ? `<span class="badge">${KIND[it.kind]}</span>` : ''}${it.play ? `<span class="badge">${PLAY[it.play]}</span>` : ''}${addons}</div>
      <div class="sub">${g?.platforms?.length ? `${g.platforms.map(platDot).join('')} ` : ''}${g?.first_day ? `played ${years(fmtDate(new Date(`${g.first_day}T12:00`).getTime(), MON), g.last_day && g.last_day.slice(0, 7) !== g.first_day.slice(0, 7) ? fmtDate(new Date(`${g.last_day}T12:00`).getTime(), MON) : '')}` : ''}${!showYear && it.year ? `${g?.first_day ? ' · ' : ''}released ${it.year}` : ''}${it.note ? `${g?.first_day ? ' · ' : ''}${esc(it.note)}` : ''}</div>
      ${versionsLine(it)}
    </div>
    <div class="fr-right">${g?.minutes ? `<b>${fmtMin(g.minutes, { short: g.minutes >= 600 })}</b>` : ''}${it.state === 'missing' && !it.via
    // not in your library: one tap adds it (looked up on IGDB by its title and year)
    ? `<span class="sr-only">${esc(label)}</span><button type="button" class="btn sm fr-add" data-add-game="${esc(`${it.title}${yr(it)}`)}" aria-label="Add ${esc(it.title)} to your library">${icon('plus', 'ic-inline')}Add</button>` : `<span class="badge ${cls}">${esc(label)}</span>`}</div></li>`;
}

/** An era: its years, what defines it, how much of it you have played. */
const KINDS_SAID = { remake: 'remakes', remaster: 'remasters', rerelease: 're-releases', collection: 'collections', spinoff: 'spin-offs', hub: 'apps', other: 'other games' };
function eraLine(x) {
  const m = x.main;
  const h = x.minutes ? fmtMin(x.minutes, { short: x.minutes >= 600 }) : '';
  // hours in it and none of its main games played: say what they were (the RE Engine era's remakes)
  const where = h && !m.played && x.other_kinds?.length ? `${h}, all in its ${x.other_kinds.map((k) => KINDS_SAID[k] || 'other games').join(' and ')}` : h;
  return [m.total ? `${m.played} of ${plural(m.total, 'main game')} played${m.in_played ? `, ${m.in_played} in a collection` : ''}` : '', where].filter(Boolean).join(' · ');
}

function erasCard(f) {
  if ((f.eras || []).length < 2) return '';
  return `<div class="card" style="margin-top:16px"><div class="card-h"><h2>Eras</h2><span class="tiny muted">${plural(f.eras.length, 'era')}${f.your_era ? ` · most played: ${esc(f.your_era.name)}` : ''}</span></div>
    <div class="fr-eras">${f.eras.map((x) => {
      const pct = x.main.total ? Math.round((x.main.played / x.main.total) * 100) : null;
      return `<button class="fr-era${f.your_era?.index === x.index ? ' mine' : ''}" data-era="${x.index}">
        <span class="row between" style="gap:8px"><span class="nm">${esc(x.name)}</span><span class="yr">${years(x.from, x.to)}</span></span>
        <span class="nt">${esc(x.note || '')}</span>
        <span class="tiny muted">${eraLine(x) || 'None of it played yet'}</span>
        ${pct != null ? `<span class="ms-bar" role="img" aria-label="${pct}% of its main games played"><i style="width:${pct}%;background:var(--accent-mark)"></i></span>` : ''}</button>`;
    }).join('')}</div></div>`;
}

/** A title without the series' name in front: "World at War", not "Call of Duty: World at War". */
const short = (t, series) => {
  const n = `${series}: `;
  return series && String(t).startsWith(n) && String(t).length > n.length ? String(t).slice(n.length) : String(t);
};

/** "A, B and C", or "A, B, C and 4 more". */
function names(list, series, max = 3) {
  const t = list.slice(0, max).map((x) => esc(short(x.title, series)));
  if (list.length > max) return `${t.join(', ')} and ${list.length - max} more`;
  return t.length > 1 ? `${t.slice(0, -1).join(', ')} and ${t.at(-1)}` : t[0] || '';
}

/** When its main games come out: "A new main game every year since 2005", "8 main games since 1997, about one every 3 years". */
export function paceWords(p, series = '') {
  if (!p) return '';
  const every = p.every <= 1.25 ? 'about one a year' : `about one every ${String(p.every).replace(/\.0$/, '')} years`;
  const when = p.yearly_since ? `A new main game every year since ${p.yearly_since}` : `${p.count} main games since ${p.first}, ${every}`;
  const newest = p.latest ? `; the newest is ${esc(short(p.latest.title, series))} (${p.latest.year})${p.dormant ? `, ${p.quiet} years ago` : ''}` : '';
  return `${when}${newest}.`;
}

/** Where you stand in it, a line each: where you came in, the main games you skipped on the way, what came out after your latest. */
export function youWords(y, series = '') {
  if (!y) return [];
  const t = (x) => esc(short(x.title, series));
  const out = [];
  if (y.first.position > 1) out.push(`You came in at <b>${t(y.first)}</b>, the ${ordinal(y.first.position)} main game.`);
  if (y.skipped.length) out.push(`Skipped on the way to ${t(y.latest)}: ${names(y.skipped, series)}.`);
  if (y.caught_up) out.push(`You are caught up: you have played the newest, ${t(y.latest)}.`);
  else if (y.since.length) out.push(`Out since ${t(y.latest)}, the latest you played: ${names(y.since, series)}.`);
  return out;
}

/** How the series works (curated, for the big ones), when its games come out, where you stand, and the lines that run side by side in it. */
function guideCard(f) {
  const g = f.guide;
  if (!g) return '';
  const pace = paceWords(g.pace, f.name); const you = youWords(g.you, f.name);
  if (!g.about && !pace && !you.length) return '';
  const lines = (g.lines || []).filter((l) => l.total > 1);
  return `<div class="card fr-guide" style="margin-top:16px"><div class="card-h"><h2>${g.about ? 'How the series works' : 'The series and you'}</h2></div>
    ${g.about ? `<p class="fr-about">${esc(g.about)}</p>` : ''}
    ${g.start ? `<p class="small muted">${esc(g.start)}</p>` : ''}
    ${pace ? `<p class="small fr-pace">${icon('clock', 'ic-inline')}${pace}</p>` : ''}
    ${you.length ? `<ul class="small fr-you">${you.map((x) => `<li>${x}</li>`).join('')}</ul>` : ''}
    ${lines.length ? `<div class="fr-lines-h tiny muted">Inside the series · tap one to see its games</div><div class="fr-lines">${lines.map((l) => {
      const pct = Math.round((l.played / l.total) * 100);
      return `<button type="button" class="fr-line" data-line="${l.index}" aria-label="${esc(`${l.name}: ${l.played} of ${l.total} played. Show its games`)}">
        <span class="row between" style="gap:8px"><span class="nm">${esc(l.name)}</span><span class="yr">${l.played} of ${l.total}</span></span>
        <span class="nt">${esc(l.note)}</span>
        <span class="ms-bar" aria-hidden="true"><i style="width:${pct}%;background:var(--accent-mark)"></i></span></button>`;
    }).join('')}</div>` : ''}</div>`;
}

/**
 * A series' timeline, into `view`: how much of the main games is yours, what to play next, its eras,
 * and every entry in release order (or the story's, or yours). `f`: GET /franchises/:key (the
 * series_detail of its legend).
 */
export function franchiseBody(view, f) {
  const m = f.mainline;
  const q = new URLSearchParams(location.search);
  const st = { order: ['release', 'story', 'yours'].includes(q.get('order')) ? q.get('order') : 'release', main: q.get('show') === 'main', line: null };
  const lineOf = (j) => f.guide?.lines?.find((l) => l.index === j) || null;
  if (q.get('line') != null && lineOf(Number(q.get('line')))) st.line = Number(q.get('line'));
  const n = f.next;
  const nextSub = n ? (n.via ? `In ${esc(n.via)}, which you ${n.via_played ? 'played' : 'own'}` : n.owned ? 'In your library' : `Not in your library${n.play_as ? `. There is also ${n.play_as.title === n.title || String(n.play_as.title).startsWith(`${n.title} (`) ? `the ${n.play_as.year ?? ''} ${(KIND[n.play_as.kind] || 'version').toLowerCase()}` : `${esc(n.play_as.title)}${yr(n.play_as)}, its ${(KIND[n.play_as.kind] || 'version').toLowerCase()}`}` : ''}.`) : '';
  // already played it, long ago or somewhere Vestigo does not see: add it
  const addNext = n && !n.owned && !n.via ? `<button type="button" class="btn sm" data-add-game="${esc(`${n.title}${yr(n)}`)}">${icon('plus', 'ic-inline')}Played it? Add it</button>` : '';
  const next = n ? `<div class="card fr-next"><div class="eyebrow">${n.earlier ? 'Nothing comes after your latest · the closest before it' : 'Next in release order'}</div>
      <div class="row wrap between" style="gap:10px"><div><div class="fr-next-t">${n.game_id ? `<a class="link-plain" href="/game/${n.game_id}" data-link>${esc(n.title)}</a>` : esc(n.title)} <span class="muted">(${n.year})</span></div>
        <div class="small muted">${nextSub}</div></div>
        ${n.game_id ? `<a class="btn sm" href="/game/${n.game_id}" data-link>Open${icon('arrowR', 'ic-inline')}</a>` : addNext}</div></div>` : '';
  const order = f.your_order;
  view.innerHTML = `
    ${m ? `<div class="kpis k4 strip" style="margin-bottom:16px">
      <div class="kpi"><div class="label">Main games</div><div class="value">${m.total}</div><div class="sub">in release order below</div></div>
      <div class="kpi"><div class="label">Owned</div><div class="value">${m.owned}</div><div class="sub">${m.total - m.owned ? `${m.total - m.owned} not in your library` : 'every one'}</div></div>
      <div class="kpi"><div class="label">Played</div><div class="value">${m.played}</div><div class="sub">${m.in_played ? `plus ${m.in_played} in a collection you played` : `${Math.round((m.played / (m.total || 1)) * 100)}% of the main games, counting remakes and remasters`}</div></div>
      <div class="kpi"><div class="label">Finished</div><div class="value">${m.finished}</div><div class="sub">completed or beaten</div></div></div>` : ''}
    ${next}
    ${guideCard(f)}
    ${erasCard(f)}
    <div class="card" style="margin-top:16px"><div class="card-h"><h2>${st.order === 'story' ? 'In story order' : st.order === 'yours' ? 'In the order you played them' : 'In release order'}</h2>
      <div class="row wrap" style="gap:8px">${f.curated ? `<div class="seg" aria-label="Which games"><button data-main="0" class="${st.main ? '' : 'on'}">Everything</button><button data-main="1" class="${st.main ? 'on' : ''}">Main games</button></div>` : ''}
        <div class="seg" aria-label="Order"><button data-order="release" class="${st.order === 'release' ? 'on' : ''}">Release</button>${f.story ? `<button data-order="story" class="${st.order === 'story' ? 'on' : ''}">Story</button>` : ''}${order.games.length > 1 ? `<button data-order="yours" class="${st.order === 'yours' ? 'on' : ''}">Yours</button>` : ''}</div></div></div>
      <div id="fr-note"></div>${f.curated ? '<p class="tiny muted fr-key">Faded: not in your library (Add puts one in it). Remakes, remasters and collections sit in the year they came out, each linked to its original.</p>' : ''}<ol class="fr-list" id="fr-items"></ol></div>`;
  const eraHead = (x) => `<li class="fr-era-h" id="fr-era-${x.index}"><div><b>${esc(x.name)}</b> <span class="muted small">${years(x.from, x.to)}</span></div><div class="small muted">${eraLine(x)}</div><div class="fr-era-n small muted">${esc(x.note || '')}</div></li>`;
  const paint = () => {
    let list = f.items;
    if (st.order === 'story' && f.story) list = f.story.map((k) => f.items.find((it) => it.key === k)).filter(Boolean);
    if (st.order === 'yours') list = order.games.map((g) => f.items.find((it) => it.game?.id === g.id)).filter(Boolean);
    if (st.main) list = list.filter((it) => it.kind === 'main');
    // one line of the series (Black Ops): its games, and what you have of each
    if (st.line != null) { const keys = new Set(lineOf(st.line)?.keys || []); list = list.filter((it) => keys.has(it.key)); }
    // in release order, each era starts with its heading; a remaster placed with the games it
    // remasters closes its era (release order within each era)
    const byEra = st.order === 'release' && (f.eras || []).length > 1;
    if (byEra) list = [...list].sort((x, y) => (x.era ?? f.eras.length) - (y.era ?? f.eras.length));
    let era = null;
    view.querySelector('#fr-items').innerHTML = list.map((it, i) => {
      const head = byEra && it.era != null && it.era !== era ? eraHead(f.eras[it.era]) : '';
      if (byEra && it.era != null) era = it.era;
      return head + item(it, i, { showYear: st.order === 'release' });
    }).join('') || '<li class="muted" style="padding:10px 0">Nothing here.</li>';
    const ln = st.line != null ? lineOf(st.line) : null;
    view.querySelector('#fr-note').innerHTML = (ln ? `<p class="small fr-line-on" style="margin-top:0"><b>${esc(ln.name)}</b> only: ${esc(ln.note)}. <button type="button" class="btn ghost sm" data-line-off>Show everything</button></p>` : '') + (st.order === 'yours' && order.pairs ? `<p class="small muted" style="margin-top:0">${order.in_release_order === order.pairs ? 'You played them in the order they came out.' : `${order.in_release_order} of ${order.pairs} times, the next one you started came out after the one before.`}</p>`
      : st.order === 'story' ? '<p class="small muted" style="margin-top:0">The order the story takes place in, which is not the order the games came out.</p>' : '');
    view.querySelectorAll('[data-line]').forEach((b) => b.classList.toggle('on', Number(b.dataset.line) === st.line));
    view.querySelectorAll('[data-order]').forEach((b) => b.classList.toggle('on', b.dataset.order === st.order));
    view.querySelectorAll('[data-main]').forEach((b) => b.classList.toggle('on', (b.dataset.main === '1') === st.main));
  };
  paint();
  const remember = () => {
    const u = new URL(location.href);
    st.order !== 'release' ? u.searchParams.set('order', st.order) : u.searchParams.delete('order');
    st.main ? u.searchParams.set('show', 'main') : u.searchParams.delete('show');
    st.line != null ? u.searchParams.set('line', String(st.line)) : u.searchParams.delete('line');
    history.replaceState(history.state, '', u);
  };
  view.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add-game]');
    if (add) { addGameModal({ title: add.dataset.addGame, note: `Played it before, or somewhere ${BRAND.name} does not see? Add it with roughly how long and when.` }).catch(() => {}); return; }
    const line = e.target.closest('[data-line]'); const off = e.target.closest('[data-line-off]');
    if (line || off) {
      st.line = off || Number(line.dataset.line) === st.line ? null : Number(line.dataset.line);
      remember(); paint();
      if (line && st.line != null) view.querySelector('#fr-note')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
      return;
    }
    const era = e.target.closest('[data-era]');
    if (era) {
      // an era: its games in release order
      if (st.order !== 'release') { st.order = 'release'; remember(); paint(); }
      view.querySelector(`#fr-era-${era.dataset.era}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      return;
    }
    const o = e.target.closest('[data-order]'); const mm = e.target.closest('[data-main]');
    if (!o && !mm) return;
    if (o) st.order = o.dataset.order;
    if (mm) st.main = mm.dataset.main === '1';
    remember();
    paint();
  });
}

/** The game page's card: where the game stands in its franchise and its era, the versions of it you also have, and the entries either side. (What release it is - a remake of what - is said under the title.) */
export function franchiseCard(fr) {
  if (!fr) return '';
  const ref = (x, dir) => (x ? `<div class="fr-nb"><span class="tiny muted">${dir}</span>${x.game_id ? `<a class="link" href="/game/${x.game_id}" data-link>${esc(x.title)}</a>` : `<span>${esc(x.title)}</span>`} <span class="tiny muted">${x.year ?? ''}${x.game_id ? '' : ' · not in your library'}</span></div>` : '');
  const isVersion = !!fr.version_of?.length && !fr.partial;
  const kind = fr.addon ? `${ADDON[fr.addon] || 'Extra'} of ${fr.title}` : fr.position ? `The ${ordinal(fr.position)} of its ${plural(fr.of, 'main game')}` : `${KIND[fr.kind] || 'Part of the series'}`;
  const m = fr.mainline;
  const also = (fr.versions || []).filter((v) => v.kind !== 'collection' && v.game_id && !(fr.parts || []).some((p) => p.title === v.title));
  // one game, two releases (an original and its remake): both are in the series, each with its time
  const parts = fr.parts?.length > 1 ? `<div class="fr-parts"><span class="tiny muted">Holds ${fr.parts.length} releases</span>${fr.parts.map((p) => `<div class="fr-part"><span>${esc(p.title)}${yr(p)}</span>
      <span class="tiny muted">${esc(KIND[p.kind] || (p.kind === 'main' ? 'Original' : 'Version'))} · ${p.minutes ? fmtMin(p.minutes) : 'not played'}${p.state === 'finished' ? ' · finished' : p.state === 'playing' ? ' · playing' : ''}</span></div>`).join('')}</div>` : '';
  const era = fr.era && fr.eras > 1 ? `${esc(fr.era.name)}${/\bera$/i.test(fr.era.name) ? '' : ' era'} (${years(fr.era.from, fr.era.to)})` : '';
  return `<div class="card" id="g-franchise"><div class="card-h"><h2>${esc(fr.name)}</h2><a class="small" href="/legend/series/${encodeURIComponent(fr.id)}" data-link>Whole series${icon('arrowR', 'ic-inline')}</a></div>
    <p class="small" style="margin-top:-4px">${kind}${fr.year ? `, released ${fr.year}` : ''}${era ? ` · ${era}` : ''}${fr.play ? ` · ${PLAY[fr.play]}` : ''}</p>
    ${fr.lines?.length ? `<p class="small muted fr-in-line" style="margin-top:-6px">${fr.lines.slice(0, 2).map((l) => `<a class="link" href="/legend/series/${encodeURIComponent(fr.id)}?line=${encodeURIComponent(l.index)}" data-link>${esc(l.name)}</a>: the ${ordinal(l.position)} of ${l.of}, ${l.played} played`).join(' · ')}</p>` : ''}
    ${m ? `<p class="small muted" style="margin-top:-6px">You have played ${m.played} of its ${plural(m.total, 'main game')}${m.in_played ? `, and ${m.in_played} more ${m.played_in?.length === 1 && m.played_in[0] === fr.title ? 'are in this collection' : 'are in a collection you played'}, which does not say which of them you played` : ''}.</p>` : ''}
    ${fr.holds?.length ? `<p class="small muted" style="margin-top:-6px">Holds ${fr.holds.map((x) => (x.game_id ? `<a class="link" href="/game/${x.game_id}" data-link>${esc(x.title)}</a>` : esc(x.title))).join(', ')}.</p>` : ''}
    ${also.length ? `<p class="small muted" style="margin-top:-6px">Also yours as ${also.map((v) => `<a class="link" href="/game/${v.game_id}" data-link>${esc(v.title)}</a>`).join(', ')}</p>` : ''}
    ${parts}
    <div class="fr-nbs">${ref(fr.prev, isVersion ? 'Before the original' : 'Before it')}${ref(fr.next, isVersion ? 'After the original' : 'After it')}</div></div>`;
}
const ordinal = (x) => { const t = x % 100; return `${x}${t >= 11 && t <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][x % 10] || 'th'}`; };
