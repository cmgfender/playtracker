// Your life with a series, in two pictures on its page (series.js):
//  - When you were there: a line from the year each game came out to the day you first played it.
//    Straight down is played when it was new; the longer the slant, the longer it waited for you.
//  - Where your hours went: your covers, each as big as the time you gave it.
import { esc, fmtDate, fmtMin, plural, imgSrc } from '../app.js';
import { registerChart, chart, textWidth } from '../charts.js';
import { achIcon, fmtRarity } from './shared.js';
import { nameIn, shortTitle } from './franchises.js';
import { shows } from '../show.js';

const hours = (m) => fmtMin(m, { short: m >= 600 });
const MIN_GAMES = 3; // fewer make no picture

/** The games of yours with a first day and a release year (a copy played before it came out counts from the game it is a release of, or not at all when that is not known; one you were there for on launch day was played that day, though the hours on record may start years later): [{ id, name, year, day, wait (years), minutes }], in the order played. */
export function waitsOf(f) {
  const by = new Map(f.items.map((it) => [it.key, it]));
  return (f.your_order?.games || []).map((g) => (g.known_from && !g.launch ? { ...g, year: g.known_from, released: null } : g)).filter((g) => g.year && g.first_day && (g.launch || Number(g.first_day.slice(0, 4)) >= g.year) && by.get(g.key)?.game).map((g) => {
    const it = by.get(g.key); const day = g.launch ? g.released : g.first_day;
    return { id: g.id, name: nameIn(it.title, f), year: g.year, day, wait: Math.max(0, Number(day.slice(0, 4)) - g.year), minutes: it.game.minutes || 0,
      released: g.released || null, launch: !!g.launch };
  });
}

/** What the lines say, in a sentence or two (plain text). */
export function waitWords(list) {
  const fresh = list.filter((g) => !g.wait).length;
  const long = list.reduce((a, g) => (g.wait > a.wait ? g : a), list[0]);
  let first = fresh === list.length ? `You played all ${list.length} the year they came out.`
    : fresh ? `You played ${fresh} of ${list.length} the year ${fresh === 1 ? 'it' : 'they'} came out.` : 'You came to each of them later.';
  const there = list.filter((g) => g.launch).length;
  if (there) first = first.replace(/\.$/, `, ${there === fresh ? (there === 1 ? 'on launch day' : 'each on launch day') : `${there} of them on launch day`}.`);
  return long.wait > 1 ? `${first} ${long.name} waited longest: ${plural(long.wait, 'year')}.` : first;
}

const waited = (g) => (g.launch ? 'on launch day' : g.wait ? `${plural(g.wait, 'year')} after it came out` : 'the year it came out');

// launch day: a star where it came out
const star = (x, y) => `<path class="st" d="M${Array.from({ length: 10 }, (_, i) => { const a = (Math.PI * i) / 5 - Math.PI / 2; const r = i % 2 ? 3.6 : 8; return `${(x + r * Math.cos(a)).toFixed(1)} ${(y + r * Math.sin(a)).toFixed(1)}`; }).join('L')}Z"/>`;

registerChart('there', (list, opts, { w, h }) => {
  const now = new Date(opts.now);
  const from = Math.min(...list.map((g) => g.year)); const to = now.getFullYear() + 1;
  const L = 14; const R = w - 14; const T = 44; const B = h - 52;
  const x = (y) => L + ((y - from) / Math.max(1, to - from)) * (R - L);
  const dayX = (k) => { const [y, m, d] = k.split('-').map(Number); return x(y + ((m - 1) * 30.4 + d) / 366); };
  const most = Math.max(1, ...list.map((g) => g.minutes));
  // games of one year stand side by side; one played the year it came out drops straight down
  const inYear = new Map();
  for (const g of list) inYear.set(g.year, [...(inYear.get(g.year) || []), g]);
  const pts = list.map((g) => {
    const mates = inYear.get(g.year).filter((o) => o.wait); const px = dayX(g.day);
    return { g, px, rx: g.released && !g.launch ? Math.min(px, dayX(g.released)) : g.wait ? x(g.year + (mates.indexOf(g) + 1) / (mates.length + 1)) : px, r: 3.5 + 8.5 * Math.sqrt(g.minutes / most) };
  });
  // names over the dots, the most played first, where they do not run into each other
  const taken = []; const names = [];
  for (const p of [...pts].sort((a, b) => b.g.minutes - a.g.minutes)) {
    const tw = textWidth(p.g.name) + 4; if (tw > w * 0.45) continue;
    const at = Math.min(w - tw / 2, Math.max(tw / 2, p.rx));
    if (taken.some(([a, b]) => at - tw / 2 < b + 8 && at + tw / 2 > a - 8)) continue;
    taken.push([at - tw / 2, at + tw / 2]); names.push(`<text class="nm" x="${at.toFixed(1)}" y="${T - 12}" text-anchor="middle">${esc(p.g.name)}</text>`);
  }
  const span = to - from; const step = [1, 2, 5, 10, 20].find((s) => (span / s) * 46 <= R - L) || 25;
  let ticks = '';
  for (let y = Math.ceil(from / step) * step; y < to; y += step) ticks += `<line class="gl" x1="${x(y).toFixed(1)}" x2="${x(y).toFixed(1)}" y1="${T}" y2="${B}"/><text x="${x(y).toFixed(1)}" y="${B + 27}" text-anchor="${y === from ? 'start' : 'middle'}">${y}</text>`;
  const mid = (T + B) / 2;
  // (the ones that waited are drawn first, so the ones played new stay on top)
  const lines = [...pts].sort((a, b) => b.g.wait - a.g.wait).map(({ g, px, rx, r }) => {
    const d = `M${rx.toFixed(1)} ${T}C${rx.toFixed(1)} ${mid} ${px.toFixed(1)} ${mid} ${px.toFixed(1)} ${B}`;
    return `<g class="ln${g.wait ? '' : ' new'}" data-tip="${esc(`${g.name}: played in ${g.day.slice(0, 4)}, ${waited(g)}${g.minutes ? ` · ${hours(g.minutes)}` : ''}`)}" data-top="${mid.toFixed(0)}" data-href="/game/${g.id}"><path class="hit" d="${d}"/><path class="cv" d="${d}"/>${g.launch ? star(rx, T) : `<circle cx="${rx.toFixed(1)}" cy="${T}" r="3.5"/>`}<circle cx="${px.toFixed(1)}" cy="${B}" r="${r.toFixed(1)}"/></g>`;
  }).join('');
  return { label: `When you played each game, against when it came out. ${waitWords(list)}`,
    svg: `<text class="rail" x="0" y="11">Came out</text>${ticks}<line class="rl" x1="0" x2="${w}" y1="${T}" y2="${T}"/><line class="rl" x1="0" x2="${w}" y1="${B}" y2="${B}"/>${names.join('')}${lines}<text class="rail" x="0" y="${h - 5}">You played</text>` };
});

/**
 * Boxes for `values` (most first) filling a W x H area, each its share of it and as near square as it
 * goes: [{ x, y, w, h }] in percent (the squarified treemap of Bruls, Huizing and van Wijk).
 */
export function mosaic(values, W, H) {
  const total = values.reduce((a, v) => a + v, 0); const out = [];
  const areas = values.map((v) => (v / total) * W * H);
  let x = 0; let y = 0; let w = W; let h = H; let i = 0;
  const worst = (row, side) => { const s = row.reduce((a, v) => a + v, 0); return Math.max((side * side * row[0]) / (s * s), (s * s) / (side * side * row.at(-1))); };
  while (i < areas.length) {
    const side = Math.min(w, h); const row = [areas[i]]; i += 1;
    while (i < areas.length && worst([...row, areas[i]], side) <= worst(row, side)) { row.push(areas[i]); i += 1; }
    const s = row.reduce((a, v) => a + v, 0); const deep = s / side; let at = 0;
    for (const a of row) {
      const len = a / deep;
      out.push(w >= h ? { x, y: y + at, w: deep, h: len } : { x: x + at, y, w: len, h: deep });
      at += len;
    }
    if (w >= h) { x += deep; w -= deep; } else { y += deep; h -= deep; }
  }
  return out.map((b) => ({ x: (b.x / W) * 100, y: (b.y / H) * 100, w: (b.w / W) * 100, h: (b.h / H) * 100 }));
}

// a game's time with its second copies', its beta's and its expansions': what the series' total counts
const timeOf = (it) => (it.game?.minutes || 0) + [...(it.others || []), ...(it.addons || [])].reduce((a, x) => a + (x.minutes || 0), 0);

/** The games the hours went to, most first; what is too small to see is one box, "and 5 more". */
export function sharesOf(f) {
  const all = f.items.filter((it) => it.game).map((it) => ({ ...it, minutes: timeOf(it) })).filter((it) => it.minutes > 0).sort((a, b) => b.minutes - a.minutes);
  const total = all.reduce((a, it) => a + it.minutes, 0);
  const big = all.filter((it, i) => i < 14 && it.minutes / total >= 0.012);
  const rest = all.slice(big.length); const restMin = rest.reduce((a, it) => a + it.minutes, 0);
  return { all, big, total, rest: rest.length, restMin };
}

// (the longest word sets the size of a name, so that none is cut)
const longest = (t) => Math.max(...t.split(/[\s-]+/).map((x) => x.length));

function hoursCard(f) {
  const { all, big, total, rest, restMin } = sharesOf(f);
  if (all.length < MIN_GAMES) return '';
  const values = big.map((it) => it.minutes); const shown = rest && restMin / total >= 0.012;
  if (shown) values.push(restMin);
  // (sorted for the layout; two layouts, a wide box and a phone's taller one)
  const order = values.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]);
  const lay = (W, H) => { const b = mosaic(order.map((o) => o[0]), W, H); const r = []; order.forEach((o, k) => { r[o[1]] = b[k]; }); return r; };
  const wide = lay(16, 10); const tall = lay(10, 10);
  const at = (i) => ['x', 'y', 'w', 'h'].map((k) => `--${k}:${wide[i][k].toFixed(2)}%;--t${k}:${tall[i][k].toFixed(2)}%`).join(';');
  const box = (it, i) => {
    const g = it.game; const name = nameIn(it.title, f); const pct = Math.round((it.minutes / total) * 100);
    return `<li style="${at(i)}"><a href="/game/${g.id}" data-link title="${esc(`${it.title}: ${hours(it.minutes)}, ${pct || 'under 1'}% of your time in it`)}">${g.cover_url ? `<img ${imgSrc(g.cover_url)} alt="" loading="lazy" data-fail="remove">` : ''}<span class="t" style="--w:${longest(name)}"><b>${esc(name)}</b><span>${hours(it.minutes)}</span></span></a></li>`;
  };
  const top = big[0];
  const share = Math.round((top.minutes / total) * 100);
  return `<div class="card sp-hours"><div class="card-h"><div><h2>Where your hours went</h2><p class="small muted">${esc(nameIn(top.title, f))} took ${share}% of your ${hours(total)}. Each box is as big as its share.</p></div></div>
    <ul class="sp-mosaic">${big.map(box).join('')}${shown ? `<li class="rest" style="${at(big.length)}"><span class="bx" title="${plural(rest, 'more game')}: ${hours(restMin)}"><span class="t"><b>${plural(rest, 'more game')}</b><span>${hours(restMin)}</span></span></span></li>` : ''}</ul></div>`;
}

function thereCard(f) {
  const list = waitsOf(f);
  if (list.length < MIN_GAMES) return '';
  return `<div class="card sp-there"><div class="card-h"><div><h2>When you were there</h2><p class="small muted">${esc(waitWords(list))}</p></div></div>
    ${chart('there', list, { now: Date.now(), keys: 'When you played each game, against when it came out' })}
    <p class="tiny muted sp-there-k">Straight down: played when it was new. The bigger the dot, the longer you played.${list.some((g) => g.launch) ? ' A star: you were there on launch day.' : ''}</p></div>`;
}

/** The achievements of the series fewest players have: at least three, or nothing. */
export function rarestCard(f) {
  const r = shows('rarity') ? f.rarest : null;
  if (!(r?.items.length >= MIN_GAMES)) return '';
  const metal = (x) => (x < 1 ? 'platinum' : x < 5 ? 'gold' : x < 15 ? 'silver' : 'bronze');
  const when = (x) => (x.unlocked_at ? ` · ${fmtDate(x.unlocked_at, { month: 'short', year: 'numeric' })}` : '');
  return `<section class="card sp-rare"><div class="card-h"><div><h2>Your rarest achievements in it</h2><p class="small muted">The ones the fewest players have, out of the ${r.unlocked.toLocaleString()} you earned.</p></div></div>
    <ul>${r.items.map((x) => `<li><span class="sp-medal" style="--mc:var(--m-${metal(x.rarity)})">${achIcon(x, { size: 52 })}</span><div><b class="pc">${fmtRarity(x.rarity)}</b><span class="nm">${esc(x.name || 'An achievement')}</span><span class="tiny muted"><a class="link-plain" href="/game/${x.game_id}" data-link>${esc(shortTitle(x.title, f.name))}</a>${when(x)}</span></div></li>`).join('')}</ul></section>`;
}

/** Both pictures, or whichever there is enough of yours for ('' for neither). */
export function youCards(f) {
  const cards = [thereCard(f), hoursCard(f)].filter(Boolean);
  return cards.length ? `<div class="sp-you${cards.length === 1 ? ' one' : ''}">${cards.join('')}</div>` : '';
}
