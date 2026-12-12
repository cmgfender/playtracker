import { esc, fmtMin, plat, platDot, cover, icon, api, fail, confirmBox, rerender, plural } from '../app.js';
import { fixSheet, fixCall, changeToast, changesToast } from './fix.js';

// =====================================================================
// Duplicates
// =====================================================================
// the long lists open short (a big library has hundreds of rows); what you opened stays open while you work down it
const FIRST = 20;
const shown = { merge: false, cross: false };
const capped = (rows, key, what) => (shown[key] || rows.length <= FIRST + 5 ? rows.join('')
  : `${rows.slice(0, FIRST).join('')}<div class="item" style="justify-content:center"><button class="btn sm ghost" data-open="${key}">Show all ${rows.length.toLocaleString()} ${what}</button></div>`);

/** Why two titles look like one game, in words: what one has that the other doesn't. */
export function sameWhy(a, b) {
  const words = (t) => t.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  const have = new Set(words(s).map((w) => w.toLowerCase()));
  const extra = words(l).filter((w) => !have.has(w.toLowerCase()));
  const lost = words(s).filter((w) => !new Set(words(l).map((x) => x.toLowerCase())).has(w.toLowerCase()));
  if (!extra.length && !lost.length) return 'The same name, written differently';
  if (!lost.length && extra.length <= 5) return `The same name apart from “${extra.join(' ')}”`;
  return 'Very similar names';
}
const copyLabel = (x, e) => {
  const named = e.title && e.title !== x.game.title ? e.title : null;
  const src = e.imported ? `Imported (${plat(e.platform).label})` : (e.account_name || plat(e.platform).label);
  return named ? `${src}: ${named}` : src;
};
const what = (x, e) => (e.imported ? `the imported ${fmtMin(e.playtime_min)}` : `the ${fmtMin(e.playtime_min)} copy`);
// one game that may be counted twice: why, each copy on its own line, then the choices under them
// (never beside them: on a phone the buttons squeezed the copies into a column a word wide)
function doubleRow(x) {
  const drop = x.entries.find((e) => e.id === x.suggest_exclude) || x.entries[0];
  const total = x.entries.reduce((a, e) => a + e.playtime_min, 0);
  const why = x.kind === 'import'
    ? (x.entries.every((e) => e.imported) ? 'Two imports both count this game, probably the same play from two files.' : 'An import and your synced account both count this game. The import is probably older numbers for the same play.')
    : 'Both copies report almost the same time, which usually means one source is mirroring the other.';
  return `<div class="item dc-item" style="align-items:flex-start">
    <a href="/game/${x.game.id}" data-link tabindex="-1" aria-hidden="true">${cover(x.game)}</a>
    <div class="grow" style="min-width:0">
      <a class="ttl" href="/game/${x.game.id}" data-link>${esc(x.game.title)}</a>
      <div class="small muted" style="margin:2px 0 6px">${esc(why)} Counted now: ${fmtMin(total)}.</div>
      ${x.entries.map((e) => `<div class="small row" style="gap:6px;min-width:0">${platDot(e.platform)}<span class="ellipsis" style="min-width:0">${esc(copyLabel(x, e))}</span><b style="margin-left:auto;white-space:nowrap">${fmtMin(e.playtime_min)}</b></div>`).join('')}
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">
        <button class="btn sm primary" data-exclude="${drop.id}" data-what="${esc(what(x, drop))}">Don’t count ${esc(what(x, drop))}</button>
        <button class="btn sm ghost" data-dismiss="${esc(x.key)}">Both are real</button>
      </div>
    </div></div>`;
}

export async function duplicates(view, stale) {
  const d = await api('/duplicates');
  if (stale()) return;
  // a basis lets the pair wrap on a phone instead of squeezing both cards to nothing
  const gameCard = (g) => `<a class="row" href="/game/${g.id}" data-link style="min-width:0;flex:1 1 150px">${cover(g, '', 'width:46px;')}<div style="min-width:0"><div class="ttl ellipsis" style="font-weight:650">${esc(g.title)}</div><div class="small muted row" style="gap:5px">${(g.platforms || []).map(platDot).join('')}${fmtMin(g.minutes)}</div></div></a>`;
  const ignoredN = (d.ignored?.double_counted || 0) + (d.ignored?.suggestions || 0);
  view.innerHTML = `
    <div class="page-h"><div><h1>Duplicates</h1><p>Keep one game per title and make sure nothing is counted twice.</p></div></div>
    <div class="stack">
      <div class="card${d.counts.double_counted ? '' : ' dc-none'}"><div class="card-h"><h2>Possibly counted twice <span class="badge ${d.counts.double_counted ? 'warn' : ''}">${d.counts.double_counted.toLocaleString()}</span></h2></div>
        <p class="small muted dc-why" style="margin-top:-6px">Games where the same play may be in your totals twice, such as a spreadsheet you imported plus the live account. Pick the copy to stop counting, or say both are real. Nothing is deleted, and you can undo either choice.</p>
        <div class="list">${d.double_counted.map(doubleRow).join('') || `<p class="muted row" style="gap:8px">${icon('check', 'ic-inline')}Nothing is counted twice.</p>`}</div>
      </div>
      ${d.counts.different_games ? `<div class="card"><div class="card-h"><h2>Different games? <span class="badge warn">${d.counts.different_games.toLocaleString()}</span></h2></div>
        <p class="small muted" style="margin-top:-6px">A remaster or remake (a Definitive or Anniversary Edition) is a game of its own, but older versions of Vestigo grouped some with the original. Make it its own game, or keep them together. You see what changes first, and you can undo it.</p>
        <div class="list">${d.different_games.map((x) => `<div class="item dc-item" style="align-items:flex-start">
          <a href="/game/${x.game.id}" data-link tabindex="-1" aria-hidden="true">${cover(x.game)}</a>
          <div class="grow" style="min-width:0">
            <a class="ttl" href="/game/${x.game.id}" data-link>${esc(x.game.title)}</a>
            ${x.copies.map((e) => `<div class="small row" style="gap:6px;min-width:0;margin-top:4px">${platDot(e.platform)}<span class="ellipsis" style="min-width:0">${esc(e.title)}</span><b style="margin-left:auto;white-space:nowrap">${fmtMin(e.playtime_min)}</b></div>`).join('')}
            <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">
              ${x.copies.map((e) => `<button class="btn sm primary" data-split="${e.id}" data-name="${esc(e.title)}">Make “${esc(e.title)}” its own game</button>`).join('')}
              <button class="btn sm ghost" data-dismiss="${esc(x.key)}">Same game</button>
            </div>
          </div></div>`).join('')}</div>
      </div>` : ''}
      <div class="card"><div class="card-h"><h2>Merge suggestions <span class="badge ${d.counts.suggestions ? 'accent' : ''}">${d.counts.suggestions.toLocaleString()}</span></h2>${d.suggestions.length > 1 ? '<button class="btn sm" id="merge-all">Merge all ≥ 95%</button>' : ''}</div>
        <p class="small muted" style="margin-top:-6px">Similar titles that weren’t grouped automatically (editions, subtitles, platform tags).${d.counts.suggestions > d.suggestions.length ? ` Showing the ${d.suggestions.length} strongest — resolve some and more appear.` : ''}</p>
        <div class="list">${capped(d.suggestions.map((x) => `<div class="item" style="flex-wrap:wrap;gap:14px">
          ${gameCard(x.games[0])}<span class="badge" title="${Math.round(x.score * 100)}% alike">${icon('merge')}</span>${gameCard(x.games[1])}
          <div class="small muted dup-why" style="flex-basis:100%">${esc(sameWhy(x.games[0].title, x.games[1].title))}. Merging keeps <b>${esc((x.games[1].minutes > x.games[0].minutes ? x.games[1] : x.games[0]).title)}</b>, the one with more hours.</div>
          <div class="row"><button class="btn sm primary" data-merge="${x.games[0].id}:${x.games[1].id}">${icon('merge')}Merge</button><button class="btn sm ghost" data-dismiss="${esc(x.key)}">Not the same</button></div></div>`), 'merge', 'suggestions') || '<p class="muted">No suggestions.</p>'}</div>
      </div>
      <details class="card dup-fine"><summary class="card-h"><h2>Fine as is: owned on several platforms <span class="badge">${d.counts.cross_platform.toLocaleString()}</span></h2></summary>
        <p class="small muted" style="margin-top:-6px">One game, played on more than one platform: each copy's hours are their own and all count. Nothing to fix here.</p>
        ${d.counts.cross_platform > d.cross_platform.length ? `<p class="small muted" style="margin-top:-6px">Showing the first ${d.cross_platform.length}.</p>` : ''}
        <div class="list">${capped(d.cross_platform.map((x) => `<a class="item" href="/game/${x.game.id}" data-link>${cover(x.game)}<div class="grow"><div class="ttl ellipsis">${esc(x.game.title)}</div><div class="sub">${x.entries.map((e) => `<span style="${e.excluded ? 'text-decoration:line-through;opacity:.6' : ''}">${platDot(e.platform)} ${esc(e.account_name || plat(e.platform).label)} ${fmtMin(e.playtime_min)}</span>`).join(' &nbsp;')}</div></div></a>`), 'cross', 'games') || '<p class="muted">No games are grouped across platforms yet.</p>'}</div>
      </details>
      ${ignoredN ? `<p class="small muted" style="text-align:center">${plural(ignoredN, 'pair')} you marked as fine ${ignoredN === 1 ? 'is' : 'are'} hidden. <button class="link linkbtn" id="dupes-unhide">Show ${ignoredN === 1 ? 'it' : 'them'} again</button></p>` : ''}
    </div>`;
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-merge],[data-split],[data-dismiss],[data-exclude],[data-open],#merge-all,#dupes-unhide');
    if (!b) return;
    try {
      if (b.dataset.open) {
        shown[b.dataset.open] = true;
      } else if (b.dataset.merge) {
        const [a, c] = b.dataset.merge.split(':').map(Number);
        const ga = d.suggestions.flatMap((x) => x.games).find((g) => g.id === a);
        const gc = d.suggestions.flatMap((x) => x.games).find((g) => g.id === c);
        const [target, src] = (gc.minutes > ga.minutes) ? [gc, ga] : [ga, gc];
        // a preview first: which game stays, and that no time is added or lost
        fixSheet({
          title: 'Merge these into one game?',
          lead: `<b>${esc(src.title)}</b> joins <b>${esc(target.title)}</b>, with its copies, hours and sessions.`,
          choices: [{ id: 'merge', label: '', cta: 'Merge', request: fixCall(`/games/${target.id}/merge`, { body: { source_ids: [src.id] } }) }],
        });
        return;
      } else if (b.dataset.split) {
        fixSheet({
          title: 'Make it a game of its own?',
          lead: `<b>${esc(b.dataset.name)}</b> becomes its own game, with its hours and sessions.`,
          choices: [{ id: 'split', label: '', cta: 'Make it its own game', request: fixCall(`/entries/${b.dataset.split}/split`) }],
        });
        return;
      } else if (b.dataset.dismiss) {
        const key = b.dataset.dismiss;
        const r = await api('/duplicates/dismiss', { method: 'POST', body: { key } });
        changeToast(r.change, rerender, key.startsWith('double:') ? 'Both copies still count' : key.startsWith('split:') ? 'Kept as one game' : 'Kept as separate games');
      } else if (b.dataset.exclude) {
        const en = b.dataset.exclude;
        const r = await api(`/entries/${en}`, { method: 'PATCH', body: { excluded: true } });
        changeToast(r.change, rerender, `Stopped counting ${b.dataset.what || 'that copy'}`);
      } else if (b.id === 'dupes-unhide') {
        await api('/duplicates/dismissed', { method: 'DELETE' });
      } else if (b.id === 'merge-all') {
        const strong = d.suggestions.filter((s) => s.score >= 0.95);
        if (!(await confirmBox(`Merge the ${plural(strong.length, 'pair')} that match at 95% or more? Each pair becomes one game, with the hours of both. Your lifetime total stays the same, and one Undo takes them all back.`, { ok: 'Merge all', title: `Merge ${plural(strong.length, 'pair')}?` }))) return;
        const done = new Set();
        const made = [];
        let n = 0;
        for (const x of strong) {
          const [a, c] = x.games;
          if (done.has(a.id) || done.has(c.id)) continue;
          const [target, src] = c.minutes > a.minutes ? [c.id, a.id] : [a.id, c.id];
          made.push((await api(`/games/${target}/merge`, { method: 'POST', body: { source_ids: [src] } })).change);
          done.add(src); n++;
        }
        changesToast(made, `Merged ${n} pair${n === 1 ? '' : 's'}`);
      }
      rerender();
    } catch (err) { fail(err); }
  });
}
