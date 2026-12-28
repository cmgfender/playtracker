// What a game itself counted about you (GET /game-stats): on the game's page, and for a series on one card.
// What is kept is drawn at once; copies never read, or played since, are then read a few at a time.
import { api, esc, fmtMin, ago, plat, plural } from './app.js';

const FIRST = 8; // the rest are behind a button: a shooter counts every gun
const num = (n) => n.toLocaleString(undefined, { maximumFractionDigits: Math.abs(n) < 100 ? 2 : 0 });
export const statValue = (s) => (s.format === 'percent' ? `${num(s.value)}%` : s.format === 'minutes' ? fmtMin(s.value) : s.format === 'text' ? String(s.value) : num(s.value));
const tiles = (stats) => `<dl class="gs">${stats.map((s) => `<div><dt>${esc(s.label)}</dt><dd>${esc(statValue(s))}</dd></div>`).join('')}</dl>`;
const now = (n) => (n ? `<span class="tiny muted">${plural(n, 'person', 'people')} playing on Steam now</span>` : '');

/** Draws `show(answer)` now and again after each few reads. `gone()`: the page was left. */
async function follow(ids, show, gone) {
  const path = `/game-stats?games=${ids.slice(0, 100).join(',')}`;
  let r = await api(path).catch(() => null);
  if (!r || gone()) return;
  if (r.games.length) show(r);
  for (let round = 0; round < 8; round++) {
    const had = r.waiting;
    const next = await api(`${path}&fresh=true`, { live: true }).catch(() => null);
    if (!next || gone()) return;
    r = next;
    show(r);
    if (!r.waiting || r.waiting >= had) return;
  }
}

/** On a game's page, in `box`. */
export function gameStats(box, g, gone) {
  // (Destiny's come from Bungie and Overwatch's from Blizzard's file, wherever they were played)
  if (!g.entries.some((e) => !e.excluded && ((e.account_id != null && ['xbox', 'steam'].includes(e.platform)) || /^(destiny|overwatch)\b/i.test(e.title || g.title || '')))) return;
  follow([g.id], (r) => {
    const copies = r.games[0]?.copies || [];
    const playing = now(r.playing?.[g.id]);
    if (!copies.length && !playing) return;
    const open = box.querySelector('details[open]');
    box.innerHTML = `<div class="card" id="g-counted"><div class="card-h"><h2>${copies.length ? 'What the game counted' : 'Playing now'}</h2>${playing}</div>
      ${copies.map((c) => `${copies.length > 1 ? `<h3 class="ach-h">${esc(plat(c.platform).label)}${copies.filter((x) => x.platform === c.platform).length > 1 ? ` · ${esc(c.account_name)}` : ''}</h3>` : ''}${tiles(c.stats.slice(0, FIRST))}
        ${c.stats.length > FIRST ? `<details class="gs-more"${open ? ' open' : ''}><summary class="small">${c.stats.length - FIRST} more</summary>${tiles(c.stats.slice(FIRST))}</details>` : ''}`).join('')}
      ${copies.length ? `<p class="tiny muted gs-from">${copies.length > 1 ? 'As each platform keeps it' : `From ${esc(plat(copies[0].platform).label)}`}, read ${esc(ago(Math.min(...copies.map((c) => c.read_at))))}.</p>` : ''}</div>`;
    box.hidden = false;
  }, gone).catch(() => { /* the page stands without it */ });
}

/** On a series' page: each of its games that counted something, the most played first. */
export function seriesStats(box, f, gone) {
  const mine = new Map(f.items.flatMap((it) => [it.game, ...(it.others || [])]).filter(Boolean).map((x) => [x.id, x]));
  const ids = [...mine.values()].filter((x) => x.minutes > 0).sort((a, b) => b.minutes - a.minutes).map((x) => x.id);
  if (!ids.length) return;
  follow(ids, (r) => {
    if (!r.games.length) return;
    box.innerHTML = `<section class="card sp-counted" id="sp-counted"><div class="card-h"><div><h2>What the games counted</h2><p class="small muted">Your numbers in each, in the game’s own words.</p></div></div>
      <div class="sp-counts">${r.games.map((x) => `<article><h3><a class="link-plain" href="/game/${x.game_id}" data-link>${esc(mine.get(x.game_id).title)}</a></h3>
        ${x.copies.map((c) => `${x.copies.length > 1 ? `<p class="tiny muted">${esc(plat(c.platform).label)}</p>` : ''}${tiles(c.stats.slice(0, 6))}`).join('')}
        ${x.copies.some((c) => c.stats.length > 6) ? `<a class="link tiny" href="/game/${x.game_id}" data-link>All of them</a>` : ''}${now(r.playing?.[x.game_id])}</article>`).join('')}</div></section>`;
    box.hidden = false;
  }, gone).catch(() => { /* the page stands without it */ });
}
