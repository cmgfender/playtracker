// The trophy case: what you have earned, every platform and all time. Not the hours (Activity and You
// tell those): the honours. A lit cabinet first, its shelves holding your best trophies (Vestigo's
// milestones, each in the metal its effort earns), your platinums and 100% games, and your rarest
// unlocks; then your personal bests, your firsts, the trophies next in line, and every one, year by year.
//
// Milestones: your career, year by year, as badges - the round numbers of everything you have played,
// with the day each was reached as precisely as the evidence allows: the day for tracked play and
// achievement unlocks, "around March 2015" or "in 2015" for estimated history, "date unknown" for
// what only undated history reaches. What is coming up first; the highlights or everything; a
// category at a time.
import { esc, fmtDate, fmtMin, bigTime, icon, api, plural, cover, imgSrc, modal, monogram } from '../app.js';
import { emptyState, shareButton, bindShare, fmtRarity, dayKey } from './shared.js';
import { secretDoor } from './secret-trophies.js';
import { BRAND } from '../brand.js';
import { shows, showsTrophy, shownTrophies } from '../show.js';

export const CATS = [
  ['playtime', 'Playtime', 'clock'], ['library', 'Library', 'library'], ['genres', 'Genres', 'grid'], ['series', 'Series', 'merge'],
  ['achievements', 'Achievements', 'trophy'], ['career', 'Career', 'trail'], ['habits', 'Habits', 'flame'],
];
/**
 * Every kind of trophy there is (the server's MARKS): [its category, its name, what counts]. The page
 * shows them all, won or not, so that you can see what there is to go for.
 */
export const KINDS = {
  hours: ['playtime', 'Hours of play', 'Every hour of every game, on every platform.'],
  year_hours: ['playtime', 'Hours in one year', 'Each calendar year has steps of its own.'],
  platform_hours: ['playtime', 'Hours on one platform', 'Each platform has steps of its own.'],
  game_hours: ['playtime', 'Hours in one game', 'Each game has steps of its own.'],
  deep: ['playtime', 'Games with 50 hours', 'Games you gave 50 hours or more.'],
  games: ['library', 'Games played', 'Every different game you have played.'],
  beaten: ['library', 'Games beaten', 'Games you marked as beaten or 100%.'],
  year_beaten: ['library', 'Beaten in one year', 'Games beaten in one calendar year, by the dates you gave.'],
  month_beaten: ['library', 'Beaten in one month', 'Games beaten in one calendar month, by the dates you gave.'],
  regulars: ['library', 'Regulars', 'Games you played on 10 different days or more.'],
  year_games: ['library', 'Games in one year', 'Different games played in one calendar year.'],
  month_games: ['library', 'Games in one month', 'Different games played in one calendar month.'],
  platforms: ['library', 'Platforms', 'Every console, handheld and store you have played on.'],
  release_decades: ['library', 'Decades of releases', 'The decades your games came out in.'],
  retro: ['library', 'Old games', 'How old a game was when you first played it.'],
  day_one: ['library', 'Launch days', 'Games you first played on the day they came out.'],
  genres: ['genres', 'Genres', 'Every different genre you have played.'],
  genre_hours: ['genres', 'Hours of one genre', 'Each genre has steps of its own.'],
  genre_games: ['genres', 'Games of one genre', 'Each genre has steps of its own.'],
  series: ['series', 'Series', 'Every different series you have played.'],
  series_hours: ['series', 'Hours in one series', 'Each series has steps of its own.'],
  series_games: ['series', 'Games of one series', 'Each series has steps of its own.'],
  series_years: ['series', 'Years with one series', 'From your first play of a series to the latest.'],
  achievements: ['achievements', 'Achievements', 'Every achievement and trophy you have unlocked.'],
  ach_games: ['achievements', 'Games with achievements', 'Games you have unlocked something in.'],
  ach_day: ['achievements', 'Achievements in one day', 'The most you unlocked in a single day.'],
  ach_days: ['achievements', 'Days with an achievement', 'Different days with at least one unlock.'],
  ach_streak: ['achievements', 'Days in a row with an achievement', 'At least one unlock every day.'],
  rare: ['achievements', 'Rare achievements', 'Achievements that few players have.'],
  ultra_rare: ['achievements', 'Ultra-rare achievements', 'Achievements that hardly any players have.'],
  gamerscore: ['achievements', 'Gamerscore', 'The points of your Xbox achievements.'],
  completions: ['achievements', 'Games completed', 'Games with every achievement, or the platinum.'],
  year_completions: ['achievements', 'Completed in one year', 'Games completed in one calendar year.'],
  platinums: ['achievements', 'Platinums', 'PlayStation platinum trophies.'],
  career_years: ['career', 'Years of gaming', 'The years since the first play on record.'],
  decades: ['career', 'Decades of play', 'The decades you have played in.'],
  game_years: ['career', 'Years with one game', 'Different calendar years you played the same game in.'],
  comeback: ['career', 'Comebacks', 'The longest time you stayed away from a game and came back.'],
  days: ['habits', 'Days with play', 'Different days with tracked play.'],
  streak: ['habits', 'Days in a row', 'Tracked play every day.'],
  weeks: ['habits', 'Weeks in a row', 'Tracked play every week, Monday to Sunday.'],
  full_years: ['habits', 'Full years', 'Calendar years with play in all twelve months.'],
  dates: ['habits', 'Dates of the calendar', 'Different dates from January 1 to December 31, in any years.'],
  sessions: ['habits', 'Sessions', 'Every session you have played.'],
  long_session: ['habits', 'One long session', 'Your longest session.'],
  big_day: ['habits', 'One big day', 'The most hours in a single day.'],
  week_hours: ['habits', 'One big week', 'The most hours in one week, Monday to Sunday.'],
  month_hours: ['habits', 'One big month', 'The most hours in one calendar month.'],
  day_games: ['habits', 'Games in one day', 'The most different games in a single day.'],
  night: ['habits', 'Late nights', 'Nights when you were still playing at 3 am.'],
  mornings: ['habits', 'Early mornings', 'Mornings when you started between 5 and 8 am.'],
};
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
  if (/hours$/.test(x.kind) || ['long_session', 'big_day'].includes(x.kind)) return `${v.toLocaleString()}<small>h</small>`;
  if (x.kind === 'gamerscore') return `${v >= 100000 ? `${v / 1000}k` : v.toLocaleString()}<small>G</small>`;
  if (['series_years', 'career_years', 'retro', 'game_years', 'comeback', 'full_years'].includes(x.kind)) return `${v}<small>${v === 1 ? 'yr' : 'yrs'}</small>`;
  if (x.kind === 'weeks') return `${v}<small>wks</small>`;
  if (v === 1) return '1<small>st</small>';
  if (['games', 'platforms', 'genres', 'series'].includes(x.kind) && x.subject) { const t = v % 100; return `${v.toLocaleString()}<small>${t >= 11 && t <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][v % 10] || 'th'}</small>`; }
  return v.toLocaleString();
}

const MONTH_YEAR = /\b(January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})\b/g;
/** A milestone's words, its game a link. */
function words(x) {
  const t = esc(x.text);
  const said = x.game_id && x.title ? t.replace(esc(x.title), () => `<a class="link" href="/game/${x.game_id}" data-link>${esc(x.title)}</a>`) : t;
  return said.replace(MONTH_YEAR, '$1\u00a0$2'); // ("October 2026" is never split between two lines)
}

const HOW = { estimated: 'from play before tracking', unlock: 'an achievement unlock', platform: 'the platform’s first played date', marked: 'the date you gave', tracked: '', undated: 'from history with no date' };

/** The four metals, highest first; a milestone's `grade` names one. */
export const GRADE = Object.fromEntries([['platinum', 'Platinum'], ['gold', 'Gold'], ['silver', 'Silver'], ['bronze', 'Bronze']].map(([key, label], rank) => [key, { key, label, rank }]));
const METALS = Object.keys(GRADE);

/** The gradients every trophy on the page is cast in, drawn once: a metal looks the same in either theme. */
const CAST = { platinum: ['#f4f8ff', '#b8cdf2', '#6f86ad'], gold: ['#fff0b8', '#e9b949', '#9a6a0c'], silver: ['#ffffff', '#c4cad4', '#7d8594'], bronze: ['#f6c8a0', '#d08a52', '#8a4a1e'] };
const metalDefs = () => `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>${METALS.map((k) => `
  <linearGradient id="tm-${k}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${CAST[k][0]}"/><stop offset=".45" stop-color="${CAST[k][1]}"/><stop offset="1" stop-color="${CAST[k][2]}"/></linearGradient>`).join('')}</defs></svg>`;

/** What stands on the foot, one shape for each category: [its outline, the lines drawn on it]. Achievements are the classic cup. */
const SHAPES = {
  playtime: ['M32 4a19 19 0 1 1 0 38a19 19 0 0 1 0-38z', 'M32 10v3M32 33v3M19 23h3M42 23h3M32 15v8l6 4'],
  library: ['M18 4h28a4 4 0 0 1 4 4v30a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4z', 'M20 4v38M35 14a9 9 0 1 1 0 18a9 9 0 0 1 0-18zM35 21a2 2 0 1 1 0 4a2 2 0 0 1 0-4z'],
  genres: ['M20 6h24l11 13l-23 24L9 19z', 'M9 19h46M20 6l5 13l7 24l7-24l5-13M25 19l7-13l7 13'],
  series: ['M32 3c6 4 13 5 20 5v14c0 11-9 17-20 21c-11-4-20-10-20-21V8c7 0 14-1 20-5z', 'M21 18l11 7l11-7M21 26l11 7l11-7'],
  career: ['M32 2l6.5 13.6l14.9 2l-10.9 10.4l2.7 14.8L32 35.6l-13.2 7.2l2.7-14.8L10.6 17.6l14.900-2z', 'M32 11v17M32 28l-8 5M32 28l8 5'],
  habits: ['M33 2c2 9 16 14 16 27c0 9-7 14-17 14S15 38 15 29c0-7 5-10 6-17c4 2 6 5 7 8c3-5 5-11 5-18z', 'M32 24c1 5 6 6 6 11c0 3-2 5-6 5s-6-2-6-5c0-5 5-6 6-11z'],
};

/** A trophy on a stem and foot, in `metal` and the shape of its category; 'ghost' draws its outline only (one not won yet). */
function trophyArt(metal, mode = '', category = '') {
  if (!SHAPES[category]) return cup(metal, mode);
  const ghost = mode === 'ghost';
  const st = ghost ? 'fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 3"' : `fill="url(#tm-${metal})" stroke="${CAST[metal][2]}" stroke-width="1"`;
  const [shape, lines] = SHAPES[category];
  return `<svg class="tc-cup s-${category}" viewBox="0 0 64 72" aria-hidden="true"><path d="M28 40h8v12h-8z" ${st}/><path d="M20 52h24l3 8H17z" ${st}/><path d="${shape}" ${st}/>${ghost ? ''
    : `<path d="${lines}" fill="none" stroke="${CAST[metal][2]}" stroke-opacity=".75" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`}</svg>`;
}

/** The classic cup. */
function cup(metal, mode = '') {
  const f = mode === 'ghost' ? 'none' : `url(#tm-${metal})`;
  const st = mode === 'ghost' ? 'stroke="currentColor" stroke-width="2" stroke-dasharray="3 3"' : `stroke="${CAST[metal][2]}" stroke-width="1"`;
  return `<svg class="tc-cup" viewBox="0 0 64 72" aria-hidden="true">
    <path d="M14 8h36v14c0 11-8 20-18 20S14 33 14 22z" fill="${f}" ${st}/>
    <path d="M14 12H6c0 9 4 15 10 16M50 12h8c0 9-4 15-10 16" fill="none" ${mode === 'ghost' ? st : `stroke="url(#tm-${metal})" stroke-width="4" stroke-linecap="round"`}/>
    <path d="M28 42h8v10h-8z" fill="${f}" ${st}/>
    <path d="M20 52h24l3 8H17z" fill="${f}" ${st}/>
    ${mode === 'ghost' ? '' : '<path d="M20 12c0 6 1 11 4 15" stroke="#fff" stroke-opacity=".55" stroke-width="3" stroke-linecap="round" fill="none"/>'}
  </svg>`;
}

/** An achievement as a medal: its own icon in a ring of the metal its rarity earns, or a struck medal with its initials when the platform gave none (TrueAchievements, some 360 lists). */
const rarityMetal = (r) => (r < 1 ? 'platinum' : r < 5 ? 'gold' : r < 15 ? 'silver' : 'bronze');
function medal(a) {
  const k = rarityMetal(a.rarity);
  const face = a.icon_url
    ? `<img loading="lazy" decoding="async" ${imgSrc(a.icon_url, 128)} alt="" data-fail="ini" data-ini="${esc(monogram(a.name || a.title))}">`
    : `<span class="tc-ini">${esc(monogram(a.name || a.title))}</span>`;
  return `<span class="tc-medal" style="--mc:var(--m-${k})"><svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="30" fill="url(#tm-${k})"/><circle cx="32" cy="32" r="24" fill="none" stroke="${CAST[k][2]}" stroke-opacity=".6" stroke-width="1.5"/></svg>${face}</span>`;
}

export function badge(x) {
  const g = GRADE[x.grade] || GRADE.bronze;
  return `<div class="ms-badge m-${g.key}${x.basis === 'estimated' ? ' est' : ''}${x.day ? '' : ' nodate'}" style="--mc:var(--m-${g.key})">
    <div class="ms-top"><button type="button" class="ms-open" data-trophy="${esc(x.id)}" aria-label="${g.label}: ${esc(x.text)}. More about it">${trophyArt(g.key, '', x.category)}</button><span class="ms-fig">${figure(x)}</span></div>
    <div class="ms-t">${words(x)}</div>
    ${x.detail ? `<div class="tiny muted">${esc(x.detail)}</div>` : ''}
    <div class="ms-when"><span>${esc(whenReached(x))}</span>${x.basis === 'estimated' ? `<span class="tiny muted">${HOW.estimated}</span>` : ''}</div>
  </div>`;
}

/** How far along, rounded as totals are elsewhere (216.6h is "217h" on the game too), but never the target itself before it is reached. */
const shownSoFar = (cur, target) => Math.min(Math.round(cur), cur < target ? Math.ceil(target) - 1 : Infinity);
/** "At your pace, around Dec 22": when an hour mark falls if the last 30 days go on (the server's eta). */
const etaLine = (x) => (x.eta ? `<div class="tiny muted ms-eta">At your pace, around ${esc(fmtDate(new Date(`${x.eta}T12:00`).getTime(), { month: 'short', day: 'numeric', ...(x.eta.slice(0, 4) !== String(new Date().getFullYear()) ? { year: 'numeric' } : {}) }))}</div>` : '');
function comingTile(x) {
  const g = GRADE[x.grade] || GRADE.bronze;
  const unit = /hours$/.test(x.kind) ? 'h' : '';
  return `<div class="ms-next" style="--mc:var(--m-${g.key})">
    <div class="row" style="gap:10px;align-items:flex-start"><button type="button" class="ms-open tc-ghost" data-trophy="${esc(x.id)}" aria-label="${g.label}: ${esc(x.text)}. More about it">${trophyArt(g.key, 'ghost', x.category)}</button><span class="ms-t grow">${words(x)}<span class="tc-metal">${g.label}</span></span></div>
    <div class="ms-bar" role="img" aria-label="${x.percent}% of the way"><i style="width:${x.percent}%"></i></div>
    <div class="tiny muted">${unit && x.current > 0 && x.current < 1 ? 'Under 1h' : `${shownSoFar(x.current, x.target).toLocaleString()}${unit}`} of ${x.target.toLocaleString()}${unit} · ${x.percent}%</div>${etaLine(x)}</div>`;
}

const num = (x) => Number(x || 0).toLocaleString();
const hoursOf = (min) => Math.round((min || 0) / 60);
/** The figure of a record in whole hours, or its minutes when it is under one. */
const wholeHours = (min) => (min < 60 ? bigTime(fmtMin(min)) : `${num(hoursOf(min))}<small>h</small>`);
const monthName = (k) => new Date(`${k}-15T12:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const dayName = (d) => fmtDate(new Date(`${d}T12:00`).getTime(), { year: 'numeric', month: 'short', day: 'numeric' });
/** "Steam, PlayStation and Xbox" */
const andList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

const FIRST_KINDS = ['games', 'beaten', 'platforms', 'achievements', 'rare', 'ultra_rare', 'completions', 'platinums', 'day_one'];
/** The best of the collection: of each kind its highest trophy, the rarest metal first. */
function bestTrophies(reached, n = 12) {
  const best = new Map();
  for (const x of reached) {
    if (x.value === 1 && FIRST_KINDS.includes(x.kind)) continue; // the firsts have a shelf of their own
    const was = best.get(x.kind);
    if (!was || x.tier > was.tier) best.set(x.kind, x);
  }
  const rank = (x) => GRADE[x.grade]?.rank ?? 3;
  return [...best.values()].sort((a, b) => rank(a) - rank(b) || (a.day && b.day ? (a.day < b.day ? 1 : -1) : a.day ? -1 : 1)).slice(0, n);
}

function trophy(x) {
  const g = GRADE[x.grade] || GRADE.bronze;
  return `<li class="tc-tr m-${g.key}${x.basis === 'estimated' ? ' est' : ''}">
    <button type="button" class="ms-open tc-obj" data-trophy="${esc(x.id)}" aria-label="${g.label}: ${esc(x.text)}. More about it">${trophyArt(g.key, '', x.category)}<span class="tc-plinth">${figure(x)}</span></button>
    <div class="tc-cap"><span class="tc-metal">${g.label}</span><span class="tc-capt">${words(x)}</span><span class="tiny muted whole">${esc(whenReached(x, { short: true }))}</span></div>
  </li>`;
}

function setTile(x) {
  const plat = x.kind === 'platinum';
  const when = x.done_at ? dayName(dayKey(x.done_at)) : '';
  return `<li class="tc-set"><a href="/game/${x.game_id}" data-link class="tc-set-a">${cover(x, 'tc-set-cover')}
    <span class="tc-set-badge ${plat ? 'plat' : 'full'}" title="${plat ? 'Platinum' : 'Every achievement'}">${plat ? `${cup('platinum')}` : '100%'}</span></a>
    <div class="tc-cap"><span class="tc-capt"><a class="link" href="/game/${x.game_id}" data-link>${esc(x.title)}</a></span><span class="tiny muted">${plat ? 'Platinum' : `All ${num(x.achievements)}`}${when ? ` · <span class="whole">${when}</span>` : ''}</span></div></li>`;
}

function rareTile(a) {
  return `<li class="tc-rare">${medal(a)}
    <div class="tc-cap"><span class="tc-pct">${fmtRarity(a.rarity).slice(0, -1)}<small>%</small></span><span class="tc-capt">${esc(a.name || 'An achievement')}</span><span class="tiny muted"><a class="link" href="/game/${a.game_id}" data-link>${esc(a.title)}</a></span></div></li>`;
}

const shelf = (title, note, items, cls = '') => `<div class="tc-row"><div class="tc-row-h"><h2>${title}</h2>${note ? `<span class="tiny muted">${note}</span>` : ''}</div>
  <ul class="tc-shelf ${cls}" role="list">${items}</ul></div>`;

/** The cabinet: the tally of every metal, then the shelves. */
function trophyCase(life, m) {
  const year = m.first_day ? Number(m.first_day.slice(0, 4)) : null;
  const best = bestTrophies(m.reached);
  const newest = m.total > 1 ? m.reached.find((x) => x.day && x.precision === 'day' && x.notable) : null;
  const g = m.grades || {};
  const sets = shows('achievements') ? life?.shelf || [] : [];
  const rares = shows('rarity') ? life?.rarest_list || [] : [];
  const plats = (life?.platforms || []).map((x) => x.name);
  const line = [life?.minutes ? (life.minutes < 60 ? plural(life.minutes, 'minute') : plural(hoursOf(life.minutes), 'hour')) : '', life?.games ? plural(life.games, 'game') : '', plats.length ? `on ${andList(plats.length > 6 ? [...plats.slice(0, 4), `${plats.length - 4} more`] : plats)}` : ''].filter(Boolean).join(', ');
  return `<section class="tc-case" aria-label="Your trophy case">
    <div class="tc-case-h">
      <div class="grow"><div class="tc-eyebrow">${icon('trophy', 'ic-16')}Every platform, all time</div>
        <div class="tc-big"><b>${num(m.total)}</b><span>${m.total === 1 ? 'trophy' : 'trophies'} earned</span></div>
        ${line ? `<p class="tc-sub">From ${esc(line)}${year ? `, since ${m.first_precision === 'day' ? '' : 'about '}${year}` : ''}.</p>` : ''}</div>
      <ul class="tc-tally" role="list" aria-label="By metal">${METALS.filter((k) => g[k] || !m.total).map((k) => `<li class="${g[k] ? '' : 'none'}"><button type="button" data-metal="${k}" aria-label="${num(g[k] || 0)} ${GRADE[k].label}: show them"${g[k] ? '' : ' disabled'}><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="url(#tm-${k})"/></svg><b>${num(g[k] || 0)}</b><span>${GRADE[k].label}</span></button></li>`).join('')}</ul>
    </div>
    ${newest ? `<p class="tc-newest"><b>Newest</b> <span>${words(newest)}</span> <span class="muted whole">${esc(whenReached(newest))}</span></p>` : ''}
    ${best.length ? shelf('Your best', 'the highest of each kind', best.map(trophy).join(''), 'tc-shelf-trophies') : ''}
    ${sets.length ? shelf('Platinums and 100%', plural(Math.max(life.completed || 0, sets.length), 'game'), sets.slice(0, 24).map(setTile).join(''), 'tc-shelf-sets') : ''}
    ${rares.length ? shelf('Rarest unlocks', 'of all players, the fewest have these', rares.map(rareTile).join(''), 'tc-shelf-rare') : ''}
    ${!sets.length && life?.achievements && shows('achievements') ? '<p class="tc-hint">Unlock every achievement in a game, or its platinum, and it takes a place on this shelf.</p>' : ''}
  </section>`;
}

/** Personal records, all time: the most played game, the rarest unlock, the longest session, the biggest day, month and streak. */
function recordsGrid(life, r) {
  const game = (id, title) => `<a class="link" href="/game/${id}" data-link>${esc(title)}</a>`;
  const cards = [];
  if (life.top_game) {
    const g = life.top_game;
    cards.push(`<div class="tc-rec tc-rec-hero">${cover(g, 'tc-cover')}<div class="tc-rec-b"><div class="tc-lbl">Most played</div><div class="tc-fig">${wholeHours(g.minutes)}</div>
      <div class="tc-what">${game(g.game_id, g.title)}</div><div class="tiny muted">${Math.round(g.share * 100)}% of all your play</div></div></div>`);
  }
  if (r?.longest_session) {
    const x = r.longest_session;
    cards.push(`<div class="tc-rec"><div class="tc-lbl">Longest session</div><div class="tc-fig">${bigTime(fmtMin(x.minutes))}</div>
      <div class="tc-what">${game(x.game_id, x.title)}</div><div class="tiny muted">${dayName(x.day)}</div></div>`);
  }
  if (r?.longest_streak && shows('streaks')) {
    const x = r.longest_streak;
    cards.push(`<div class="tc-rec"><div class="tc-lbl">Longest streak</div><div class="tc-fig">${num(x.days)}<small> ${x.days === 1 ? 'day' : 'days'}</small></div>
      <div class="tc-what">In a row</div><div class="tiny muted"><span class="whole">${dayName(x.from)}</span> to <span class="whole">${dayName(x.to)}</span></div></div>`);
  }
  if (r?.biggest_day) {
    cards.push(`<div class="tc-rec"><div class="tc-lbl">Biggest day</div><div class="tc-fig">${bigTime(fmtMin(r.biggest_day.minutes))}</div>
      <div class="tc-what">${dayName(r.biggest_day.day)}</div></div>`);
  }
  if (r?.best_month) {
    cards.push(`<div class="tc-rec"><div class="tc-lbl">Best month</div><div class="tc-fig">${wholeHours(r.best_month.minutes)}</div>
      <div class="tc-what">${esc(monthName(r.best_month.key))}</div></div>`);
  }
  if (!cards.length) return '';
  return `<section class="tc-sec" id="tc-records"><h2>Personal bests</h2><div class="tc-recs">${cards.join('')}</div></section>`;
}

/** The firsts of a career, oldest first: the first game, achievement, rare unlock, platinum, launch-day game. */
function firstsRow(m) {
  const xs = m.reached.filter((x) => x.value === 1 && FIRST_KINDS.includes(x.kind) && x.day).sort((a, b) => a.day.localeCompare(b.day) || (b.kind === 'games') - (a.kind === 'games')); // (the first game before what was done in it)
  if (xs.length < 2) return '';
  return `<section class="tc-sec" id="tc-firsts"><h2>Firsts</h2><ol class="tc-firsts">${xs.map((x) => `<li><span class="tc-dot"></span><div><div class="tc-what">${words(x)}</div>${x.detail ? `<div class="small muted">${esc(x.detail)}</div>` : ''}<div class="tiny muted">${esc(whenReached(x))}</div></div></li>`).join('')}</ol></section>`;
}

/**
 * The ones worth a look next, nearest first: one of each kind, a game and its series not both (their hours
 * run side by side), and always the nearest gold or platinum, the one to play for.
 */
export function nextUp(coming, n = 6) {
  const out = []; const kinds = new Set(); const hours = new Set();
  for (const x of coming) {
    if (!(x.current > 0) || kinds.has(x.kind)) continue;
    const same = /^(game|series)_hours$/.test(x.kind) && `${x.target}:${Math.round(x.current)}`;
    if (same && hours.has(same)) continue;
    kinds.add(x.kind); if (same) hours.add(same);
    out.push(x);
  }
  const top = (x) => (GRADE[x.grade]?.rank ?? 3) <= GRADE.gold.rank;
  const first = out.slice(0, n);
  const prize = first.some(top) ? null : out.find(top);
  return prize ? [...first.slice(0, n - 1), prize] : first;
}

/** For a search: no capitals, accents or curly quotes. */
const plainly = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').replace(/[‘’]/g, "'").toLowerCase().replace(/\s+/g, ' ').trim();

/** A trophy's own sheet: the trophy, when and how it was reached, and every step of its kind. */
function openTrophy(m, id) {
  const won = m.reached.find((x) => x.id === id);
  const x = won || m.coming.find((c) => c.id === id);
  if (x) trophySheet(m, x, won);
}

/** The sheet of a kind: its highest trophy, else the one ahead, else its first step. */
function openKind(m, kind) {
  const won = m.reached.filter((x) => x.kind === kind).sort((a, b) => b.tier - a.tier)[0];
  const [first, grade] = m.ladders[kind][0];
  trophySheet(m, won || m.coming.find((x) => x.kind === kind)
    || { kind, category: KINDS[kind][0], grade, target: first, current: 0, percent: 0, text: KINDS[kind][1] }, won);
}

function trophySheet(m, x, won) {
  const g = GRADE[x.grade] || GRADE.bronze;
  const value = won ? x.value : x.target;
  // (its steps are those of the same year, platform, game, genre or series where the kind has one)
  const subject = EACH.has(x.kind) ? (y) => (x.game_id && x.kind.startsWith('game_') ? y.game_id === x.game_id : y.subject === x.subject) : () => true;
  const mine = new Map(m.reached.filter((y) => y.kind === x.kind && subject(y)).map((y) => [y.value, y]));
  const ahead = m.coming.find((y) => y.kind === x.kind && subject(y));
  const steps = m.ladders?.[x.kind] || [];
  // (only the biggest of some kinds is kept: a ten-hour session is not a five-hour one as well)
  const best = Math.max(0, ...mine.keys());
  const row = ([v, grade]) => {
    const y = mine.get(v);
    const said = y ? whenReached(y, { short: true }) : v === ahead?.target ? `${ahead.percent}% there` : v < best ? 'Passed' : 'Not yet';
    return `<li class="${y || v < best ? 'won' : ''}${v === value ? ' this' : ''}"${v === value ? ' aria-current="true"' : ''} style="--mc:var(--m-${grade})"><i aria-hidden="true"></i><b>${figure({ ...x, value: v, subject: null })}</b><span class="ms-step-m">${GRADE[grade].label}</span><span class="muted whole">${esc(said)}</span></li>`;
  };
  const about = won ? [whenReached(x), HOW[x.basis] && `known from ${HOW[x.basis].replace(/^from /, '')}`].filter(Boolean).join(', ') : `${shownSoFar(x.current, x.target).toLocaleString()} of ${x.target.toLocaleString()} so far`;
  modal({
    title: won ? `${g.label} trophy` : `Next: a ${g.label.toLowerCase()} trophy`, cls: 'ms-sheet', heights: 2,
    body: `<div class="ms-hero" style="--mc:var(--m-${g.key})">${trophyArt(g.key, won ? '' : 'ghost', x.category)}<div><div class="ms-hero-t">${words(x)}</div>${x.detail ? `<div class="small muted">${esc(x.detail)}</div>` : ''}
        <div class="small muted">${esc(about)}</div>${won ? '' : `<div class="ms-bar" role="img" aria-label="${x.percent}% of the way"><i style="width:${x.percent}%"></i></div>${etaLine(x)}`}</div></div>
      ${KINDS[x.kind] ? `<p class="ms-what"><b>${esc(KINDS[x.kind][1])}.</b> ${esc(KINDS[x.kind][2])}</p>` : ''}
      ${steps.length ? `<h3 class="ms-steps-h">Every step</h3><ol class="ms-steps">${steps.map(row).join('')}</ol>` : ''}
      ${x.category === 'series' && x.subject && x.kind !== 'series' ? `<p class="small" style="margin:14px 0 0"><a class="link" href="/legend/series/${encodeURIComponent(x.subject)}" data-link>The story of ${esc(x.subject)} in Legends</a></p>` : ''}`,
  });
}
/** Kinds with steps of their own for each year, platform, game, genre or series. */
const EACH = new Set(['year_hours', 'platform_hours', 'game_hours', 'genre_hours', 'genre_games', 'series_hours', 'series_games', 'series_years', 'year_games', 'year_completions', 'year_beaten', 'game_years']);

/** Every kind there is, by category: how many of its steps you have, and each step as a dot in its metal. */
function everyKind(m) {
  if (!m.ladders) return '';
  const best = new Map();
  for (const x of m.reached) best.set(x.kind, Math.max(best.get(x.kind) || 0, x.tier));
  let all = 0; let won = 0;
  const groups = CATS.map(([cat, label]) => {
    const kinds = Object.keys(KINDS).filter((k) => KINDS[k][0] === cat && m.ladders[k] && showsTrophy({ kind: k }));
    if (!kinds.length) return '';
    const steps = kinds.reduce((n, k) => n + m.ladders[k].length, 0);
    const have = kinds.reduce((n, k) => n + (best.get(k) || 0), 0);
    all += steps; won += have;
    const top = kinds.flatMap((k) => m.ladders[k].slice(0, best.get(k) || 0).map(([, g]) => GRADE[g])).sort((a, b) => a.rank - b.rank)[0];
    const row = (k) => {
      const ladder = m.ladders[k]; const n = best.get(k) || 0;
      const metal = GRADE[ladder[Math.max(0, n - 1)][1]];
      return `<li style="--mc:var(--m-${metal.key})"><button type="button" class="tk-kind${n ? '' : ' none'}" data-kind="${k}" aria-label="${esc(KINDS[k][1])}: ${n} of ${ladder.length} steps${n ? `, ${metal.label.toLowerCase()}` : ''}">
        ${trophyArt(metal.key, n ? '' : 'ghost', cat)}<span class="tk-b"><span class="tk-n">${esc(KINDS[k][1])}</span>
        <span class="tk-dots" aria-hidden="true">${ladder.map(([, g], i) => `<i class="${i < n ? 'on' : ''}" style="--mc:var(--m-${g})"></i>`).join('')}</span></span></button></li>`;
    };
    return `<details class="tk-cat" data-kinds="${cat}"${top ? ` style="--mc:var(--m-${top.key})"` : ''}><summary>${trophyArt(top?.key || 'bronze', top ? '' : 'ghost', cat)}
        <span class="tk-b"><h3>${label}</h3><span class="tiny muted">${num(have)} of ${num(steps)} steps</span><span class="ms-bar"><i style="width:${(have / steps) * 100}%"></i></span></span>${icon('chevR', 'ic-16')}</summary>
      <ul class="tk-list" role="list">${kinds.map(row).join('')}</ul></details>`;
  }).join('');
  return `<section class="tc-sec" id="tc-kinds"><div class="tc-sec-h"><h2>Everything there is to win</h2><span class="tiny muted">${num(won)} of ${num(all)} steps</span></div><div class="tk-grid">${groups}</div></section>`;
}

/** Trophies a year as bars, from the first year to the last; a bar goes to its year below. */
function yearBars(years) {
  const known = [...years].filter(([y]) => y !== 'unknown').map(([y, xs]) => [Number(y), xs.length]).sort((a, b) => a[0] - b[0]);
  if (known.length < 3) return '';
  const from = known[0][0]; const to = known.at(-1)[0]; const of = new Map(known);
  const most = Math.max(...known.map(([, n]) => n)); const span = to - from + 1; const each = span <= 12 ? 1 : span <= 24 ? 2 : 5;
  return `<div class="ty" role="group" aria-label="Trophies by year">${Array.from({ length: span }, (_, i) => {
    const y = from + i; const n = of.get(y) || 0;
    const name = `<span class="ty-y">${(to - y) % each ? '' : span > 8 ? `’${String(y).slice(2)}` : y}</span>`;
    return n ? `<button type="button" data-goyear="${y}" title="${y}: ${plural(n, 'trophy', 'trophies')}" aria-label="${y}: ${plural(n, 'trophy', 'trophies')}. Go to it"><span class="ty-n">${n === most ? num(n) : ''}</span><i style="height:${Math.max(4, Math.round((n / most) * 72))}px"></i>${name}</button>`
      : `<span class="ty-none"><i></i>${name}</span>`;
  }).join('')}</div>`;
}

export async function milestonesPage(view, stale) {
  const q = new URLSearchParams(location.search);
  const st = { cat: CAT[q.get('category')] ? q.get('category') : '', every: q.get('show') === 'all', metal: '', q: '' };
  const [all, life, rec] = await Promise.all([
    api('/stats/milestones?all=true&limit=1000'),
    api('/stats/trophy-case').catch(() => null),
    api('/stats/records?range=all').catch(() => null),
  ]);
  if (stale()) return;
  const m = shownTrophies(all);
  // A bookmark can outlive the trophies available under What to show.
  if (q.has('category') && !CATS.some(([k]) => k === st.cat && m.categories[k])) {
    st.cat = '';
    const url = new URL(location.href);
    url.searchParams.delete('category');
    history.replaceState(history.state, '', url);
  }
  const firstYear = m.first_day ? m.first_day.slice(0, 4) : null;
  const has = m.total || (life && (life.minutes || life.games));
  const g = m.grades || {};
  const medals = METALS.filter((k) => g[k]).map((k) => `${num(g[k])} ${GRADE[k].label.toLowerCase()}`).join(', ');
  const coming = nextUp(m.coming);
  view.innerHTML = `${metalDefs()}<div class="page-h tc-head"><div><h1>Trophy case</h1><p>${m.total ? `What you have earned, every platform, back to ${firstYear ? `${m.first_precision === 'day' ? '' : 'about '}${firstYear}` : 'before tracking'}` : 'What you earn, from the first game on'}</p><p class="small muted tc-about">${BRAND.name}’s own awards for your play, not PlayStation trophies or Xbox achievements${shows('achievements') ? ': those are under <a class="link" href="/achievements" data-link>Achievements</a>' : ''}.</p></div>${m.total ? shareButton('.tc-case', 'My trophy case', `${num(m.total)} trophies${medals ? ` (${medals})` : ''} across my whole gaming life. Tracked with ${BRAND.name}.`, {
    kicker: 'My trophy case', foot: 'Every platform, all time', big: num(m.total), bigLabel: m.total === 1 ? 'trophy for my gaming life' : 'trophies for my gaming life', title: medals ? medals[0].toUpperCase() + medals.slice(1) : '',
    rows: [life?.minutes && ['Hours played', num(Math.round(life.minutes / 60))], life?.games && ['Games', num(life.games)], life?.achievements && shows('achievements') && ['Achievements', num(life.achievements)], firstYear && ['Since', firstYear]].filter(Boolean),
  }) : ''}</div>
    ${secretDoor(q)}
    ${has ? trophyCase(life, m) : ''}
    ${coming.length ? `<section class="tc-sec" id="ms-next"><div class="tc-sec-h"><h2>Next on the shelf</h2><span class="tiny muted">one of each kind, nearest first</span></div><div class="card"><div class="ms-next-grid">${coming.map(comingTile).join('')}</div></div></section>` : ''}
    ${has && life ? recordsGrid(life, rec) + firstsRow(m) : ''}
    ${m.total ? everyKind(m) : ''}
    ${m.total ? `<div class="ms-find"><h2 class="tc-h2">Every trophy, year by year</h2><div class="search">${icon('search')}<input class="input" id="ms-q" type="search" autocomplete="off" maxlength="80" aria-label="Find a trophy" placeholder="Find a trophy or a game"></div><span class="vh" role="status" id="ms-said"></span></div>` : ''}
    <div id="ms-page"></div>`;
  bindShare(view);
  const host = view.querySelector('#ms-page');
  if (!m.total && !m.coming.some((x) => x.current > 0)) {
    host.innerHTML = `<div class="card">${emptyState('trophy', 'Nothing in your trophy case yet', 'Connect Steam, Xbox, PlayStation or Nintendo (or add a game with the hours you played): every hour, game and achievement of your history counts, from the first one on.', `<a class="btn primary" href="/accounts?add=1" data-link>${icon('plus')}Connect an account</a>`)}</div>`;
    return;
  }
  const paint = () => {
    const rank = (x) => GRADE[x.grade]?.rank ?? 3;
    const find = plainly(st.q);
    // (a search looks through everything, whatever is highlighted)
    const fits = (x) => (!st.metal || x.grade === st.metal) && (find ? plainly(`${x.text} ${x.title || ''} ${x.detail || ''}`).includes(find) : st.every || x.notable);
    const list = m.reached.filter((x) => (!st.cat || x.category === st.cat) && fits(x));
    // (the numbers beside the names are what pressing them shows)
    const count = (k) => m.reached.filter((x) => (!k || x.category === k) && fits(x)).length;
    const years = new Map();
    for (const x of list) { const y = x.day ? x.day.slice(0, 4) : 'unknown'; if (!years.has(y)) years.set(y, []); years.get(y).push(x); }
    // the years open until about a screen or two of trophies; an older year opens when asked
    const room = matchMedia('(max-width: 600px)').matches ? 12 : 40;
    let shown = 0;
    const open = (xs) => { const yes = !shown || shown + xs.length <= room; shown += xs.length; return yes; };
    host.innerHTML = `<div class="row wrap between" style="gap:10px;margin-bottom:14px">
        <div class="chips" role="group" aria-label="Category">${st.metal ? `<button class="chip on ms-metal" data-metal="" style="--mc:var(--m-${st.metal})" aria-label="${GRADE[st.metal].label} only: show every metal"><i aria-hidden="true"></i>${GRADE[st.metal].label}${icon('x', 'ic-14')}</button>` : ''}<button class="chip${st.cat ? '' : ' on'}" data-cat="" aria-pressed="${!st.cat}">All <span class="dim">${num(count(''))}</span></button>${CATS.filter(([k]) => m.categories[k] && ((!st.metal && !find) || st.cat === k || count(k))).map(([k, l]) => `<button class="chip${st.cat === k ? ' on' : ''}" data-cat="${k}" aria-pressed="${st.cat === k}">${l} <span class="dim">${num(count(k))}</span></button>`).join('')}</div>
        <div class="seg" role="radiogroup" aria-label="Show"${find ? ' hidden' : ''}><button role="radio" data-every="0" aria-checked="${!st.every}" class="${st.every ? '' : 'on'}">Highlights</button><button role="radio" data-every="1" aria-checked="${st.every}" class="${st.every ? 'on' : ''}">Everything</button></div></div>
      ${yearBars(years)}
      ${list.length ? [...years].map(([y, xs]) => `<details class="ms-year" data-year="${y}"${open(xs) ? ' open' : ''}><summary class="ms-yh"><h2>${y === 'unknown' ? 'Date unknown' : y}</h2><span class="tiny muted">${plural(xs.length, 'trophy', 'trophies')}${y !== 'unknown' && xs.every((x) => x.basis === 'estimated') ? ' · before tracking' : ''}</span>${icon('chevR', 'ic-16')}</summary>
          <div class="ms-grid${xs.length > 14 ? ' cut' : ''}">${[...xs].sort((a, b) => rank(a) - rank(b)).map(badge).join('')}</div>${xs.length > 14 ? `<button type="button" class="btn sm ms-all">Show all ${xs.length}</button>` : ''}</details>`).join('')
        : `<div class="card"><p class="muted" style="margin:0">${find ? `No trophy matches “${esc(st.q.trim())}”` : 'Nothing here yet'}${st.every || find ? '' : ': the highlights are the highest rungs of each kind, and Everything shows the rest'}.</p></div>`}
      <p class="tiny muted">Dated from tracked play${shows('achievements') ? ', achievement unlocks' : ''} and the platforms’ dates to the day; from estimated history to the month or the year it most likely was (shown hatched). The metal is set by effort: ${andList(['2,500 hours', shows('streaks') && '100 days in a row', shows('achievements') && '50 platinums'].filter(Boolean)).replace(' and ', ' or ')} is gold, whoever you are. ${shows('streaks') ? 'Streaks, days' : 'Days'} and sessions count tracked play only.</p>`;
    return list.length;
  };
  paint();
  const field = view.querySelector('#ms-q');
  const said = view.querySelector('#ms-said');
  let sayT;
  field?.addEventListener('input', () => {
    st.q = field.value;
    const n = paint();
    // (the count, once typing pauses: the list changes below, out of a screen reader's sight)
    clearTimeout(sayT);
    sayT = setTimeout(() => { said.textContent = !plainly(st.q) ? '' : n ? `${plural(n, 'trophy', 'trophies')} found` : 'No trophies found'; }, 700);
  });
  view.addEventListener('click', (e) => {
    const one = e.target.closest('[data-trophy]');
    if (one) { openTrophy(m, one.dataset.trophy); return; }
    const kind = e.target.closest('[data-kind]');
    if (kind) { openKind(m, kind.dataset.kind); return; }
    // a metal in the cabinet's tally shows the trophies of that metal, all of them
    const metal = e.target.closest('[data-metal]');
    if (!metal) return;
    st.metal = metal.dataset.metal;
    if (st.metal) { Object.assign(st, { cat: '', every: true, q: '' }); field.value = ''; }
    paint();
    const h = view.querySelector('.tc-h2');
    if (!st.metal) { host.querySelector('[data-cat=""]')?.focus({ preventScroll: true }); return; }
    h.tabIndex = -1; h.focus({ preventScroll: true });
    h.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
  host.addEventListener('click', (e) => {
    const bar = e.target.closest('[data-goyear]');
    if (bar) {
      const year = host.querySelector(`.ms-year[data-year="${bar.dataset.goyear}"]`);
      year.open = true;
      year.querySelector('summary').focus({ preventScroll: true });
      year.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      return;
    }
    const all = e.target.closest('.ms-all'); // (phone: a year's first dozen, the rest when asked)
    if (all) {
      const grid = all.previousElementSibling;
      const next = grid.children[12];
      grid.classList.remove('cut');
      all.remove();
      next.tabIndex = -1;
      next.focus({ preventScroll: true });
      return;
    }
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
    const target = c ? `[data-cat="${st.cat}"]` : `[data-every="${v.dataset.every}"]`;
    host.querySelector(target)?.focus({ preventScroll: true });
  });
}
