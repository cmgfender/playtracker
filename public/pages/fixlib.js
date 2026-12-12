import { esc, fmtMin, icon, api, fail, cover, navigate, plural, rerender } from '../app.js';
import { gamePicker, addPlaySheet } from './shared.js';
import { originalSheet, originalNo } from './fix.js';
import { quickFixes, quickFixCards, bindQuickFixes } from './dashboard.js';

// =====================================================================
// Fix my library: one place to start when something looks wrong. A game you know is wrong (find
// it, and its page asks what's wrong), what Vestigo noticed (the same quick fixes Home shows), the
// remakes and remasters whose original you may have played back then, and where the rest is fixed.
// Every fix shows what it changes first and can be undone.
// =====================================================================
const KIND = { remake: 'remake', remaster: 'remaster', rerelease: 're-release' };
const SHOW = 5;

/** A remake or remaster whose original you may have played: "Metal Gear Solid 4 (2008)?", Yes / No. */
function originalRow(x) {
  return `<div class="item og-row" data-og-row="${x.game_id}">
    ${cover({ title: x.original.title, cover_url: x.cover_url }, 'sm')}
    <div class="grow"><div class="ttl">${esc(x.original.title)}${x.original.year ? ` <span class="muted">(${x.original.year})</span>` : ''}</div>
      <div class="sub">You have the ${x.year ? `${x.year} ` : ''}${KIND[x.kind] || 'version'}${x.minutes ? `, ${fmtMin(x.minutes, { short: x.minutes >= 600 })}` : ''}</div></div>
    <div class="row og-act"><button type="button" class="btn sm" data-og-yes="${x.game_id}">Yes, I played it</button><button type="button" class="btn sm ghost" data-og-no="${x.game_id}">No</button></div>
  </div>`;
}

/** Where the rest is fixed, in the words you'd use. */
const GUIDE = [
  ['plus', 'A game I played isn’t here', 'Add play, and name the game: “Banjo-Kazooie on N64, summer 1998, 40 hours”', '#add-play'],
  ['dupes', 'A game is in my library twice', 'Merge copies of one game, or leave one out of your hours', '/duplicates'],
  ['history', 'Old games are in the wrong years', 'Say roughly when you played them', '/history'],
  ['accounts', 'A platform stopped updating', 'Check its sign-in and when it last synced', '/accounts'],
  ['undo', 'Undo something I changed', 'Every fix you made, newest first', '/fixes'],
];

export async function fixLibraryPage(view, stale) {
  const [d, dupes, hist, still, gaps, same, sugg, orig] = await Promise.all([
    api('/summary'),
    api('/duplicates?summary=true').catch(() => null),
    api('/history/summary').catch(() => null),
    api('/still-playing').catch(() => null),
    api('/which-days').catch(() => null),
    api('/same-play').catch(() => null),
    api('/statuses/suggestions').catch(() => null),
    api('/originals').catch(() => ({ items: [] })),
  ]);
  if (stale()) return;
  const quick = quickFixes(d, { dupes, hist, same, gaps, sugg, still });
  const og = orig.items || [];
  let shown = SHOW;
  const ogList = () => `${og.slice(0, shown).map(originalRow).join('')}${og.length > shown ? `<button type="button" class="btn ghost sm" id="og-more">Show all ${og.length}</button>` : ''}`;
  view.innerHTML = `
    <div class="page-h"><div><h1>Fix my library</h1><p>Something look wrong? Start here. Every fix shows what it changes before you make it, and you can undo it after.</p></div></div>
    <section class="card fl-one" aria-labelledby="fl-one-h">
      <h2 id="fl-one-h">Fix one game</h2>
      <p class="small muted">Find it, then say what’s wrong: the hours, the dates, the version, the console…</p>
      <div class="search">${icon('search')}<input class="input" id="fl-q" placeholder="Search your games" autocomplete="off" aria-label="Search your games"></div>
    </section>
    <section class="card" aria-labelledby="fl-noticed-h">
      <h2 id="fl-noticed-h">What Vestigo noticed</h2>
      ${quick.length ? quickFixCards(quick) : `<p class="small muted fl-none">${icon('check', 'ic-inline')}Nothing looks off right now.</p>`}
    </section>
    ${og.length ? `<section class="card" id="fl-orig" aria-labelledby="fl-orig-h">
      <h2 id="fl-orig-h">Played any of these the first time round?</h2>
      <p class="small muted">You have a remake, remaster or re-release of ${plural(og.length, 'game')}. If you played the original back then, add it: it becomes a game of its own, in the years you played it.</p>
      <div class="list og-list">${ogList()}</div>
    </section>` : ''}
    <section class="card" aria-labelledby="fl-guide-h">
      <h2 id="fl-guide-h">Other things to fix</h2>
      <div class="fix-list">${GUIDE.map(([ic, t, dd, href]) => (href.startsWith('#')
    ? `<button type="button" class="fix-item" data-fl="${href.slice(1)}"><span class="fix-ic" aria-hidden="true">${icon(ic)}</span><span class="grow"><span class="t">${t}</span><span class="d">${dd}</span></span><span class="fix-chev" aria-hidden="true">${icon('chevR')}</span></button>`
    : `<a class="fix-item" href="${href}" data-link><span class="fix-ic" aria-hidden="true">${icon(ic)}</span><span class="grow"><span class="t">${t}</span><span class="d">${dd}</span></span><span class="fix-chev" aria-hidden="true">${icon('chevR')}</span></a>`)).join('')}</div>
    </section>`;
  bindQuickFixes(view, { still, sugg, gaps });
  gamePicker(view.querySelector('#fl-q'), (g) => { if (g) navigate(`/game/${g.id}?fix=1`); });
  view.querySelector('[data-fl="add-play"]')?.addEventListener('click', () => addPlaySheet());
  view.querySelector('#fl-orig')?.addEventListener('click', async (e) => {
    if (e.target.closest('#og-more')) { shown = og.length; view.querySelector('.og-list').innerHTML = ogList(); return; }
    const yes = e.target.closest('[data-og-yes]');
    const no = e.target.closest('[data-og-no]');
    if (no) { no.disabled = true; await originalNo(Number(no.dataset.ogNo), rerender); return; }
    if (!yes) return;
    yes.disabled = true;
    try { const g = await api(`/games/${yes.dataset.ogYes}`); originalSheet(g, { onDone: rerender }); } catch (err) { fail(err); } finally { yes.disabled = false; }
  });
}
