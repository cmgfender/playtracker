// Series (part of Legends): the list of every series in your library, and the body of a series'
// legend - its timeline. The story on top of it is the legend page's (pages/legends.js).
// The series in your library, the big ones with every entry in release order (the ones
// you don't own too) grouped into the series' eras, the remakes, remasters and re-releases linked to
// the games they are versions of, what to play next, the order you played them in, and - where the
// story is told out of order - the story order.
import { esc, fmtMin, fmtDate, platDot, icon, api, plural, coverHue, monogram, imgSrc, modal } from '../app.js';
import { arrow, emptyState, mainGamesWords } from './shared.js';

const MADE = { remake: 'Remade', remaster: 'Remastered', rerelease: 'Re-released' };
const KIND = { spinoff: 'Spin-off', remake: 'Remake', remaster: 'Remaster', rerelease: 'Re-release', collection: 'Collection', hub: 'App', other: 'Also in the series' };
const ADDON = { test: 'Beta', bonus: 'Bonus content', expansion: 'Expansion' };
// how a game is played, where it is not one you buy and finish
const PLAY = { free: 'Free to play', mmo: 'Online world (MMO)', online: 'Online only' };
/** " (2019)" after a title, unless the title already ends with its year. */
const yr = (x) => (x.year && !String(x.title).endsWith(`(${x.year})`) ? ` (${x.year})` : '');
const STATE = {
  finished: ['Finished', 'good'], playing: ['Playing', 'accent'], played: ['Played', ''], dropped: ['Dropped', 'bad'], owned: ['In your library', ''], wanted: ['On your wishlist', ''], missing: ['Not in your library', ''],
};
const MON = { year: 'numeric', month: 'short' };
const years = (a, b) => (a && b && a !== b ? `${a}–${b}` : a || b || '');
const played = (f) => years(f.first_day?.slice(0, 4) ?? f.from, f.last_day?.slice(0, 4) ?? f.to);

/** A series' colours as CSS variables: the big ones have their own, the rest take theirs from their name. */
export function lookVars(f) {
  const h = coverHue(f.name);
  const [a, b] = f.look || [`hsl(${h} 42% 34%)`, `hsl(${(h + 40) % 360} 60% 66%)`];
  return `--sp-a:${a};--sp-b:${b}`;
}

const VERSION = new Set(['remake', 'remaster', 'rerelease']);
const PLAYED = new Set(['finished', 'playing', 'played', 'dropped']);
/** Where a game stands with you, in words. */
export const stateWords = (it) => (it.via ? viaLabel(it) : (STATE[it.state] || STATE.missing)[0]);

// series whose games are named by the whole name: "Super Mario World" is not "World"
const WHOLE = new Set(['super-mario', 'halo', 'mario-kart']);
/** A title as short as it can be told among its own: "Requiem" on Resident Evil's page, "VII Remake" on Final Fantasy's; a bare number keeps its name. */
export function nameIn(title, f) {
  const t = shortTitle(title, f.name);
  if (t !== title || WHOLE.has(f.id) || !t.startsWith(`${f.name} `)) return t;
  const rest = t.slice(f.name.length + 1).replace(/^[\u2013-] /, '').replace(/^\((?:19|20)\d{2}\)$/, '');
  // (what goes on from the name says nothing alone: "of Berseria", "& Bass", "X2")
  if (rest.length > 2 && !/^[a-z&+x'\u2019-]/.test(rest) && !/^(?:[IVX]+|\d+|3D|for .*)(?: \(\d{4}\))?$/.test(rest)) return rest;
  // a series named in two parts gives up the first: "Trails in the Sky", not "The Legend of Heroes: Trails in the Sky"
  const i = f.name.indexOf(': ');
  return i > 0 ? t.slice(i + 2) : t;
}

/** What a game with no cover shows: its number where it has one (VII, 3), else its name. */
function face(it, f) {
  const t = nameIn(it.title, f).replace(/\s*\((?:19|20)\d{2}\)$/, '');
  const n = /(?:^|\s)([IVX]+|\d{1,2})$/.exec(t);
  const num = n && n[1] !== t ? n[1] : null;
  // (its longest word sets the size, so that no word is broken in two)
  const w = Math.max(...t.split(/[\s-]+/).map((x) => x.length));
  return num ? { num, html: `<span class="sp-mark num">${esc(num)}</span>` } : { html: `<span class="sp-mark${t.length > 22 ? ' long' : ''}" style="--w:${w}">${esc(t).replace(/-(?=\w$)/, '\u2011')}</span>` };
}

/**
 * A game of a series as a cover: lit when you played it, plain when you have it, an outline when you
 * have none of it (a tap adds it). `label`: what stands under it instead of its year.
 */
export function seriesTile(it, f, { label = null, numeral = null, bare = false, more = '' } = {}) {
  const g = it.game;
  const through = it.via ? f.items.find((x) => x.key === it.via.key)?.game || it.via : null;
  const src = g?.cover_url || through?.cover_url;
  const id = g?.id ?? it.via?.game_id ?? null;
  const name = nameIn(it.title, f);
  const minutes = g?.minutes || (it.via && it.via.kind !== 'collection' ? through?.minutes : 0) || 0;
  const shown = src || numeral ? null : face(it, f);
  const art = `<span class="sp-art">${src ? `<img ${imgSrc(src)} alt="" loading="lazy" data-ph="sp-ph" data-h="${coverHue(it.title)}" data-mono="${esc(monogram(name))}" data-fail="vg">` : numeral ? '' : shown.html}${numeral ? `<span class="sp-numeral">${esc(numeral)}</span>` : ''}${it.state === 'finished' ? `<span class="sp-done">${icon('check')}</span>` : ''}${!id ? `<span class="sp-plus">${icon('plus')}</span>` : ''}</span>`;
  if (bare) return `<span class="sp-t bare s-${it.state}${PLAYED.has(it.state) ? ' played' : ''}">${art}</span>`;
  // (a name written on the cover is not said again under it, but at the largest text sizes it stands beside it: app.css)
  const text = `<span class="sp-cap${shown && !shown.num ? ' on-art' : ''}">${esc(name)}</span><span class="sp-sub">${esc(label ?? String(it.year ?? ''))}${minutes && !label ? ` · ${fmtMin(minutes, { short: minutes >= 600 })}` : ''}</span>`;
  const cls = `sp-t s-${it.state}${PLAYED.has(it.state) ? ' played' : ''}${it.kind !== 'main' ? ` k-${it.kind}` : ''}`;
  const said = `${it.title}, ${it.year ?? ''}: ${stateWords(it)}`;
  // (read out after what is written on it, so that saying what is seen finds it)
  const heard = `<span class="sr-only">, ${esc(stateWords(it))}${id ? '' : ', add it to your library'}</span>`;
  const main = id ? `<a class="${cls}" href="/game/${id}" data-link title="${esc(said)}">${art}${text}${heard}</a>`
    : `<button type="button" class="${cls}" data-add-game="${esc(`${it.title}${yr(it)}`)}" title="${esc(said)}">${art}${text}${heard}</button>`;
  return more ? `<div class="sp-tw">${main}${more}</div>` : main;
}

// what a series' page suggests first, in a word or two (series.js says why at length)
const FIRST_WORD = { carry_on: 'Carry on', yours: 'Already yours', newest: 'The newest', recent: 'Next', order: 'Next', start: 'Start with' };
const STEP = { f: 's-finished', p: 's-played', o: 's-owned', '-': 's-missing' };

/** A series in the list: its colours and covers, your time in it, a step for each main game, and what its page suggests first. */
export function seriesCard(f, { href = `/legend/series/${encodeURIComponent(f.id)}`, noun = 'main game' } = {}) {
  const m = f.mainline; const p = f.pick;
  const say = p?.why === 'finish' ? (m?.played >= m?.total ? `Every ${noun} played` : '') : p && `${p.why === 'line' ? `Next in ${esc(p.line)}` : FIRST_WORD[p.why] || 'Next'}: <b>${esc(shortTitle(p.title, f.name))}</b>`;
  // (nothing to show behind it: on a phone the card is only as tall as its words)
  const plain = !f.covers.length && !f.launch_days;
  return `<a class="fr-card sl-card${plain ? ' plain' : ''}" style="${lookVars(f)}" href="${href}" data-link>
    <span class="sl-art" aria-hidden="true">${f.covers.slice(0, 3).reverse().map((u) => `<img ${imgSrc(u)} alt="" loading="lazy" data-fail="remove">`).join('')}</span>
    <span class="ttl">${esc(f.name)}</span>
    <span class="sl-n">${f.minutes ? `<b>${fmtMin(f.minutes, { short: f.minutes >= 600 })}</b> · ` : ''}${(m && mainGamesWords(m, f.played, noun)) || plural(f.games, 'game')}${played(f) ? ` · <span class="nowrap">${played(f)}</span>` : ''}</span>
    ${f.launch_days ? `<span class="sl-star"><span>${icon('star', 'ic-inline')}</span> ${f.launch_days} on launch day</span>` : ''}
    ${f.steps?.length > 1 ? `<span class="sp-steps" aria-hidden="true">${[...f.steps].map((c) => `<i class="${STEP[c]}"></i>`).join('')}</span>` : ''}
    ${say ? `<span class="sl-next">${say}</span>` : ''}</a>`;
}

/** A series you have nothing of: its name, how many main games it has and their years. */
const otherCard = (f) => `<a class="fr-card sl-card sl-new" style="${lookVars(f)}" href="/legend/series/${encodeURIComponent(f.id)}" data-link>
    <span class="ttl">${esc(f.name)}</span><span class="sl-n">${f.main ? `${plural(f.main, 'main game')} ` : ''}<span class="yrs">${years(f.from, f.to)}</span></span></a>`;

// how the list can be ordered. Closest to done: fewest main games left first, then those with none
// left, then what has no list of main games
const left = (f) => (f.mainline?.total > 1 && f.mainline.played ? f.mainline.total - f.mainline.played || 1e6 : 1e7);
const SORTS = [
  ['hours', 'Most played', null],
  ['recent', 'Latest', (a, b) => (b.last_day || '').localeCompare(a.last_day || '')],
  ['close', 'Closest to done', (a, b) => left(a) - left(b) || b.mainline?.total - a.mainline?.total || 0],
];

const FIRST = 36;
// "pokemon" finds Pokémon
const plain = (t) => t.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export async function franchises(view, stale) {
  const r = await api('/franchises');
  if (stale()) return;
  view.innerHTML = `<a href="/legends" data-link class="btn ghost sm page-back" style="margin:-4px 0 10px -6px">${icon('back')}Legends</a>
    <div class="page-h"><div><h1>Series</h1><p>${r.total ? `${plural(r.total, 'series', 'series')} in your library · ${r.curated} of the big ones, with every entry in the order it came out${r.launch_days ? `. You were there on launch day for <b class="sl-day">${plural(r.launch_days, 'game')}</b>` : ''}` : 'The series your games belong to'}</p></div></div>
    <div id="fr-host"></div>`;
  const host = view.querySelector('#fr-host');
  if (!r.total) {
    host.innerHTML = `<div class="card">${emptyState('grid', 'No series yet', 'Add a game that belongs to a series, such as Halo or Final Fantasy, and the series shows up here with every game in it, in the order they came out.', `<a class="btn primary" href="/library" data-link>${icon('library')}Go to Library</a>`)}</div>`;
    return;
  }
  // how you left it is in the address, so Back from a series returns to the same list
  const asked = new URLSearchParams(location.search);
  const st = {
    q: asked.get('q') || '', only: ['curated', 'other'].includes(asked.get('only')) ? asked.get('only') : '',
    sort: SORTS.some((x) => x[0] === asked.get('sort')) ? asked.get('sort') : 'hours', all: asked.get('all') === '1', others: ['1', 'all'].includes(asked.get('others')) ? asked.get('others') : '',
  };
  let others = null; let asking = false; // the series you have nothing of, asked for only when they are wanted
  const remember = () => {
    const u = new URL(location.href);
    for (const [k, v] of [['q', st.q], ['only', st.only], ['sort', st.sort === 'hours' ? '' : st.sort], ['all', st.all ? '1' : ''], ['others', st.others]]) { if (v) u.searchParams.set(k, v); else u.searchParams.delete(k); }
    history.replaceState(history.state, '', u);
  };
  // (a search looks through them too, by their other names as well: "biohazard")
  const found = () => { const want = plain(st.q.trim()); return (others || []).filter((f) => !want || [f.name, ...f.aliases].some((n) => plain(n).includes(want))); };
  const wanted = () => st.only !== 'other' && (st.others || !!st.q.trim());
  const fetchOthers = async () => {
    if (others || asking || !wanted() || !(r.known > r.curated)) return;
    asking = true;
    try { others = (await api('/franchises/not-yours')).items; } catch { /* asked again with the next letter or tap */ } finally { asking = false; }
    if (!stale()) paint();
  };
  const paint = () => {
    const want = plain(st.q.trim());
    const list = r.items.filter((f) => (!want || plain(f.name).includes(want)) && (!st.only || (st.only === 'curated') === f.curated));
    const by = SORTS.find((x) => x[0] === st.sort)[2];
    if (by) list.sort(by);
    // a big library has hundreds of series (a 75,000px page on a phone): the most played first, the rest on request
    const some = st.all || list.length <= FIRST + 6 ? list : list.slice(0, FIRST);
    host.querySelector('#fr-list').innerHTML = list.length ? some.map((f) => seriesCard(f)).join('') : `<p class="muted">${want && others && found().length ? 'None of your series match.' : want && asking ? 'Looking further\u2026' : 'No series match.'}</p>`;
    host.querySelector('#fr-more').innerHTML = some.length < list.length ? `<button class="btn" data-all>Show all ${list.length.toLocaleString()} series</button>` : '';
    const more = wanted() ? found() : [];
    const few = st.others !== 'all' && more.length > FIRST + 6;
    host.querySelector('#fr-others').innerHTML = more.length ? `<h2 class="sl-h">Not in your library yet</h2><div class="fr-grid sl-grid sl-others">${(few ? more.slice(0, FIRST) : more).map(otherCard).join('')}</div>${few ? `<button class="btn" data-others="all">Show all ${more.length.toLocaleString()}</button>` : ''}`
      : st.only !== 'other' && !want && !st.others && r.known > r.curated ? `<button class="btn ghost" data-others="1">Browse ${plural(r.known - r.curated, 'series', 'series')} you have nothing of</button>` : '';
  };
  host.innerHTML = `<div class="row wrap" style="gap:10px;margin-bottom:14px">
      <div class="search grow" style="max-width:360px">${icon('search')}<input class="input" id="fr-q" placeholder="Search series" aria-label="Search series" value="${esc(st.q)}"></div>
      <div class="seg sl-sort" role="group" aria-label="Order">${SORTS.map(([k, name]) => `<button data-sort="${k}"${k === st.sort ? ' class="on"' : ''}>${name}</button>`).join('')}</div>
      <div class="seg" aria-label="Show">${[['', 'All'], ['curated', 'The big ones'], ['other', 'Others']].map(([k, name]) => `<button data-only="${k}"${k === st.only ? ' class="on"' : ''}>${name}</button>`).join('')}</div></div>
    <div class="fr-grid sl-grid" id="fr-list"></div><div id="fr-more" class="row" style="justify-content:center;margin-top:16px"></div><div id="fr-others"></div>`;
  if (st.others) await fetchOthers(); // (before the first draw, so that Back finds its place)
  if (stale()) return;
  paint();
  fetchOthers();
  host.querySelector('#fr-q').addEventListener('input', (e) => { st.q = e.target.value; const asks = fetchOthers(); paint(); remember(); return asks; });
  host.addEventListener('click', (e) => {
    if (e.target.closest('[data-all]')) { st.all = true; paint(); remember(); return; }
    if (e.target.closest('[data-others]')) { st.others = e.target.closest('[data-others]').dataset.others; remember(); if (others) paint(); else fetchOthers(); return; }
    const o = e.target.closest('[data-sort]');
    if (o) {
      st.sort = o.dataset.sort;
      host.querySelectorAll('[data-sort]').forEach((x) => x.classList.toggle('on', x === o));
      paint(); remember(); return;
    }
    const b = e.target.closest('[data-only]');
    if (!b) return;
    st.only = b.dataset.only;
    host.querySelectorAll('[data-only]').forEach((x) => x.classList.toggle('on', x === b));
    fetchOthers(); paint(); remember();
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

function item(it, i, { showYear = true, studio = false } = {}) {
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
      <div class="row wrap" style="gap:6px">${title}${KIND[it.kind] && !(studio && it.kind === 'other') ? `<span class="badge">${KIND[it.kind]}</span>` : ''}${it.play ? `<span class="badge">${PLAY[it.play]}</span>` : ''}${addons}</div>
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

/** A title without the series' name in front: "World at War", not "Call of Duty: World at War". */
export const shortTitle = (t, series) => {
  const n = `${series}: `;
  return series && String(t).startsWith(n) && String(t).length > n.length ? String(t).slice(n.length) : String(t);
};

/** "A, B and C", or "A, B, C and 4 more". */
function names(list, series, max = 3) {
  const t = list.slice(0, max).map((x) => esc(shortTitle(x.title, series)));
  if (list.length > max) return `${t.join(', ')} and ${list.length - max} more`;
  return t.length > 1 ? `${t.slice(0, -1).join(', ')} and ${t.at(-1)}` : t[0] || '';
}

/** When its main games come out: "A new main game every year since 2005", "8 main games since 1997, about one every 3 years". */
export function paceWords(p, series = '') {
  if (!p) return '';
  const every = p.every <= 1.25 ? 'about one a year' : `about one every ${String(p.every).replace(/\.0$/, '')} years`;
  const when = p.yearly_since ? `A new main game every year since ${p.yearly_since}` : `${p.count} main games since ${p.first}, ${every}`;
  const newest = p.latest ? `; the newest is ${esc(shortTitle(p.latest.title, series))} (${p.latest.year})${p.dormant ? `, ${p.quiet} years ago` : ''}` : '';
  return `${when}${newest}.`;
}

/** Where you stand in it, a line each: where you came in, the main games you skipped on the way, what came out after your latest. */
export function youWords(y, series = '', { first = true } = {}) {
  if (!y) return [];
  const t = (x) => esc(shortTitle(x.title, series));
  const out = [];
  if (first && y.first.position > 1) out.push(`You came in at <b>${t(y.first)}</b>, the ${ordinal(y.first.position)} main game.`);
  if (y.skipped.length) out.push(`Skipped on the way to ${t(y.latest)}: ${names(y.skipped, series)}.`);
  if (y.caught_up) out.push(y.played === y.total ? 'You are caught up: you have played every main game.' : `You have played the newest one, ${t(y.latest)}.`);
  else if (y.since.length) out.push(`Out since ${t(y.latest)}, the latest you played: ${names(y.since, series)}.`);
  return out;
}

const HEAD = { release: 'Every game, as it came out', story: 'In story order', yours: 'In the order you played them', hours: 'Most played first' };

/**
 * All of a series' games, into `view`: as covers or as a list, in release order by its eras (or the
 * story's order, or yours, or by hours), all of it or the main games or one line of it. As covers, the
 * remakes and remasters of a game are with it. `f`: GET /franchises/:key (the series_detail of its legend).
 */
export function franchiseBody(view, f) {
  const q = new URLSearchParams(location.search);
  const order = f.your_order;
  const orders = [['release', 'Release'], ...(f.story ? [['story', 'Story']] : []), ...(order.games.length > 1 ? [['yours', 'Yours'], ['hours', 'Hours']] : [])];
  const st = { order: orders.some(([k]) => k === q.get('order')) ? q.get('order') : 'release', main: q.get('show') === 'main', list: q.get('view') === 'list', line: null };
  const lines = (f.guide?.lines || []).filter((l) => l.total > 1);
  const lineOf = (j) => f.guide?.lines?.find((l) => l.index === j) || null;
  if (q.get('line') != null && lineOf(Number(q.get('line')))) st.line = Number(q.get('line'));
  view.innerHTML = `<section class="card sp-games"><div class="card-h"><h2 id="fr-title"></h2>
      <div class="row wrap" style="gap:8px">${orders.length > 1 ? `<div class="seg" aria-label="Order">${orders.map(([k, n]) => `<button data-order="${k}">${n}</button>`).join('')}</div>` : ''}
        ${f.studio ? (f.curated && f.items.some((it) => !it.curated) ? '<div class="seg" aria-label="Which games"><button data-main="0">Everything</button><button data-main="1">Best known</button></div>' : '') : f.curated ? '<div class="seg" aria-label="Which games"><button data-main="0">Everything</button><button data-main="1">Main games</button></div>' : ''}
        <div class="seg" aria-label="Show as"><button data-view="covers">Covers</button><button data-view="list">List</button></div></div></div>
      ${lines.length ? `<div class="sp-chips" aria-label="Lines of the series">${lines.map((l) => `<button type="button" class="fr-line" data-line="${l.index}" title="${esc(l.note)}"><span class="nm">${esc(l.name)}</span> <span class="yr">${l.played} of ${l.total}</span><span class="sr-only"> played: show only its games</span></button>`).join('')}</div>` : ''}
      <div id="fr-note"></div><div id="fr-items-w"></div></section>`;
  const eraHead = (x) => `<div><b>${esc(x.name)}</b> <span class="muted small">${years(x.from, x.to)}</span></div><div class="small muted">${eraLine(x)}</div><div class="fr-era-n small muted">${esc(x.note || '')}</div>`;
  const byKey = new Map(f.items.map((it) => [it.key, it]));
  // a remake, remaster or re-release is shown with its original; what is left stands on its own
  const versionsOf = (it) => (it.versions || []).filter((v) => VERSION.has(v.kind)).map((v) => byKey.get(v.key)).filter(Boolean);
  const folded = new Set(f.items.filter((it) => !VERSION.has(it.kind)).flatMap((it) => versionsOf(it).filter((v) => !v.partial).map((v) => v.key)));
  const wall = (list, fold) => {
    const shown = fold ? list.filter((it) => !folded.has(it.key)) : list;
    return `<ol class="sp-wall">${shown.map((it) => {
      const vs = fold ? versionsOf(it) : [];
      const more = vs.length ? `<button type="button" class="sp-more" data-versions="${esc(it.key)}">+${plural(vs.length, 'version')}<span class="sr-only"> of ${esc(it.title)}</span></button>` : '';
      return `<li>${seriesTile(it, f, { more })}${it.kind !== 'main' && KIND[it.kind] && !more && !(f.studio && it.kind === 'other') ? `<span class="sp-kind">${(it.play ? PLAY[it.play] : KIND[it.kind]).replace('-', '\u2011')}</span>` : ''}</li>`;
    }).join('')}</ol>`;
  };
  const paint = () => {
    let list = f.items;
    if (st.order === 'story' && f.story) list = f.story.map((k) => byKey.get(k)).filter(Boolean);
    if (st.order === 'yours') list = order.games.map((g) => byKey.get(g.key)).filter(Boolean); // (by its place: one game can hold two releases)
    if (st.order === 'hours') list = f.items.filter((it) => it.game?.minutes > 0).sort((a, b) => b.game.minutes - a.game.minutes);
    if (st.main) list = list.filter((it) => (f.studio ? it.curated : it.kind === 'main'));
    // one line of the series (Black Ops): its games, and what you have of each
    const ln = st.line != null ? lineOf(st.line) : null;
    if (ln) { const keys = new Set(ln.keys || []); list = list.filter((it) => keys.has(it.key)); }
    // in release order, each era starts with its heading; a remaster placed with the games it
    // remasters closes its era (release order within each era)
    const byEra = st.order === 'release' && !ln && (f.eras || []).length > 1;
    if (byEra) list = [...list].sort((x, y) => (x.era ?? f.eras.length) - (y.era ?? f.eras.length));
    const none = '<p class="muted" style="padding:10px 0">Nothing here.</p>';
    let html;
    if (!list.length) html = none;
    else if (st.list) {
      let era = null;
      html = `<ol class="fr-list" id="fr-items">${list.map((it, i) => {
        const head = byEra && it.era != null && it.era !== era ? `<li class="fr-era-h" id="fr-era-${it.era}">${eraHead(f.eras[it.era])}</li>` : '';
        if (byEra && it.era != null) era = it.era;
        return head + item(it, i, { showYear: st.order === 'release', studio: !!f.studio });
      }).join('')}</ol>`;
    } else if (byEra) {
      html = [...f.eras.map((x) => [x, list.filter((it) => it.era === x.index)]), [null, list.filter((it) => it.era == null)]].filter(([, l]) => l.length)
        .map(([x, l]) => `<div class="sp-era">${x ? `<div class="fr-era-h${f.your_era?.index === x.index ? ' mine' : ''}" id="fr-era-${x.index}">${eraHead(x)}</div>` : ''}${wall(l, true)}</div>`).join('');
    } else html = wall(list, st.order === 'release' && !ln);
    view.querySelector('#fr-items-w').innerHTML = html;
    view.querySelector('#fr-title').textContent = f.studio && st.order === 'release' ? 'Its games, as they came out' : HEAD[st.order];
    view.querySelector('#fr-note').innerHTML = (ln ? `<p class="small fr-line-on"><b>${esc(ln.name)}</b> only: ${esc(ln.note)}. <button type="button" class="btn ghost sm" data-line-off>Show everything</button></p>` : '') + (st.order === 'yours' && order.pairs ? `<p class="small muted">${order.in_release_order === order.pairs ? 'You played them in the order they came out.' : `${order.in_release_order} of ${order.pairs} times, the next one you started came out after the one before.`}</p>`
      : st.order === 'story' ? '<p class="small muted">The order the story takes place in, which is not the order the games came out.</p>' : '');
    const on = (sel, is) => view.querySelectorAll(sel).forEach((b) => { const x = is(b.dataset); b.classList.toggle('on', x); if (b.dataset.line != null) b.setAttribute('aria-pressed', String(x)); }); // (a .seg's own are told as choices: app.js)
    on('[data-line]', (d) => Number(d.line) === st.line);
    on('[data-order]', (d) => d.order === st.order);
    on('[data-main]', (d) => (d.main === '1') === st.main);
    on('[data-view]', (d) => (d.view === 'list') === st.list);
  };
  paint();
  const remember = () => {
    const u = new URL(location.href);
    const set = (k, v) => (v == null ? u.searchParams.delete(k) : u.searchParams.set(k, v));
    set('order', st.order !== 'release' ? st.order : null);
    set('show', st.main ? 'main' : null);
    set('view', st.list ? 'list' : null);
    set('line', st.line != null ? String(st.line) : null);
    history.replaceState(history.state, '', u);
  };
  // arriving from a game's page at its line: that part of the page, not its top
  if (st.line != null) view.querySelector('#fr-note').scrollIntoView({ block: 'center' });
  view.addEventListener('click', (e) => {
    const vb = e.target.closest('[data-versions]');
    if (vb) {
      const it = byKey.get(vb.dataset.versions);
      modal({ title: shortTitle(it.title, f.name), heights: 2, body: `<ol class="fr-list">${[it, ...versionsOf(it)].map((x, i) => item(x, i)).join('')}</ol>`, foot: '<button class="btn" data-close>Close</button>',
        // (the sheet is outside the page: its Add closes it and is pressed on the page)
        onMount(el, close) { el.addEventListener('click', (ev) => { const a = ev.target.closest('[data-add-game], a[data-link]'); if (!a) return; close(); if (a.dataset.addGame) { const b = document.createElement('button'); b.dataset.addGame = a.dataset.addGame; b.hidden = true; view.append(b); b.click(); b.remove(); } }); } });
      return;
    }
    const line = e.target.closest('[data-line]'); const off = e.target.closest('[data-line-off]');
    const o = e.target.closest('[data-order]'); const mm = e.target.closest('[data-main]'); const vw = e.target.closest('[data-view]');
    if (line || off) st.line = off || Number(line.dataset.line) === st.line ? null : Number(line.dataset.line);
    else if (o) st.order = o.dataset.order;
    else if (mm) st.main = mm.dataset.main === '1';
    else if (vw) st.list = vw.dataset.view === 'list';
    else return;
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
      <span class="tiny muted">${esc(KIND[p.kind] || (p.kind === 'main' ? 'Original' : 'Version'))} · ${p.minutes ? fmtMin(p.minutes) : ['finished', 'playing', 'played'].includes(p.state) ? 'no hours on record' : 'not played'}${p.state === 'finished' ? ' · finished' : p.state === 'playing' ? ' · playing' : ''}</span></div>`).join('')}</div>` : '';
  const era = fr.era && fr.eras > 1 ? `${esc(fr.era.name)}${/\bera$/i.test(fr.era.name) ? '' : ' era'} (${years(fr.era.from, fr.era.to)})` : '';
  return `<div class="card" id="g-franchise"><div class="card-h"><h2>${esc(fr.name)}</h2><a class="small" href="/legend/series/${encodeURIComponent(fr.id)}" data-link>Whole series${arrow()}</a></div>
    <p class="small" style="margin-top:-4px">${kind}${fr.year ? `, released ${fr.year}` : ''}${era ? ` · ${era}` : ''}${fr.play ? ` · ${PLAY[fr.play]}` : ''}</p>
    ${fr.lines?.length ? `<p class="small muted fr-in-line" style="margin-top:-6px">${fr.lines.slice(0, 2).map((l) => `<a class="link" href="/legend/series/${encodeURIComponent(fr.id)}?line=${encodeURIComponent(l.index)}" data-link>${esc(l.name)}</a>: the ${ordinal(l.position)} of ${l.of}, ${l.played} played`).join(' · ')}</p>` : ''}
    ${m ? `<p class="small muted" style="margin-top:-6px">You have played ${m.played} of its ${plural(m.total, 'main game')}${m.in_played ? `, and ${m.in_played} more ${m.played_in?.length === 1 && m.played_in[0] === fr.title ? 'are in this collection' : 'are in a collection you played'}, which does not say which of them you played` : ''}.</p>` : ''}
    ${fr.holds?.length ? `<p class="small muted" style="margin-top:-6px">Holds ${fr.holds.map((x) => (x.game_id ? `<a class="link" href="/game/${x.game_id}" data-link>${esc(x.title)}</a>` : esc(x.title))).join(', ')}.</p>` : ''}
    ${also.length ? `<p class="small muted" style="margin-top:-6px">Also yours as ${also.map((v) => `<a class="link" href="/game/${v.game_id}" data-link>${esc(v.title)}</a>`).join(', ')}</p>` : ''}
    ${parts}
    <div class="fr-nbs">${ref(fr.prev, isVersion ? 'Before the original' : 'Before it')}${ref(fr.next, isVersion ? 'After the original' : 'After it')}</div></div>`;
}
const ordinal = (x) => { const t = x % 100; return `${x}${t >= 11 && t <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][x % 10] || 'th'}`; };
