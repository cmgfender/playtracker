import { exactPlaytime } from '../playtext.js';
import { state, applyBadges, esc, fmtMin, plat, platDot, cover, icon, api, fail, rerender, plural } from '../app.js';
import { fixSheet, fixCall, changeToast } from './fix.js';
import { correction, review } from './librarian.js';
import { BRAND } from '../brand.js';

// =====================================================================
// Duplicates
// =====================================================================
// the long lists open short (a big library has hundreds of rows); what you opened stays open while you work down it
const FIRST = 20;
const reference = x => x?.version ? {key:x.key,version:x.version} : undefined;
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
  const src = e.imported ? `${plat(e.platform).label.replace(/ \(imported\)$/i,'')} · Import` : (e.account_name || plat(e.platform).label);
  return named ? `${src}: ${named}` : src;
};
const what = (x, e) => (e.imported ? `the imported ${exactPlaytime(e.playtime_min)}` : `the ${exactPlaytime(e.playtime_min)} copy`);
// one game that may be counted twice: why, each copy on its own line, then the choices under them
// (never beside them: on a phone the buttons squeezed the copies into a column a word wide)
function doubleRow(x) {
  const drop = x.entries.find((e) => e.id === x.suggest_exclude) || x.entries[0];
  // An import can include years that a live tracker never saw.
  const total = x.entries.reduce((a, e) => a + e.playtime_min, 0);
  const compare = x.game.minutes > total || x.entries.some(e => e.playtime_min !== drop.playtime_min) ||
    x.entries.every(e => e.imported === drop.imported);
  const why = x.kind === 'import'
    ? (x.entries.every((e) => e.imported) ? 'Two imports both count this game, probably the same play from two files.' : 'An import and a synced account both count this game. Check whether the plays overlap.')
    : 'The hours are similar. They might cover the same play, or separate time on each copy.';
  return `<div class="item dc-item" style="align-items:flex-start">
    <a href="/game/${x.game.id}" data-link tabindex="-1" aria-hidden="true">${cover(x.game)}</a>
    <div class="grow" style="min-width:0">
      <a class="ttl" href="/game/${x.game.id}" data-link>${esc(x.game.title)}</a>
      <div class="small muted" style="margin:2px 0 6px">${esc(why)} ${x.game.minutes > total ? `This pair accounts for ${exactPlaytime(total)} of ${exactPlaytime(x.game.minutes)} for this game.` : `Together these copies count for ${exactPlaytime(total)}.`}</div>
      ${x.entries.map((e) => `<div class="small row" style="gap:6px;min-width:0">${platDot(e.platform)}<span class="ellipsis" style="min-width:0">${esc(copyLabel(x, e))}</span><b style="margin-left:auto;white-space:nowrap">${exactPlaytime(e.playtime_min)}</b></div>`).join('')}
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">
        ${compare ? `<button class="btn sm primary" data-compare="${esc(x.key)}">Choose which copy to count</button>` :
          `<button class="btn sm primary" data-exclude="${drop.id}" data-pair="${esc(x.key)}" data-what="${esc(what(x, drop))}">Don’t count ${esc(what(x, drop))}</button>`}
        <button class="btn sm ghost" data-dismiss="${esc(x.key)}">Both are real</button>
      </div>
    </div></div>`;
}

export async function duplicates(view, stale) {
  const d = await api('/duplicates');
  if (stale()) return;
  // a basis lets the pair wrap on a phone instead of squeezing both cards to nothing
  const gameCard = (g) => `<a class="row" href="/game/${g.id}" data-link style="min-width:0;flex:1 1 150px">${cover(g, '', 'width:46px;')}<div style="min-width:0"><div class="ttl ellipsis" style="font-weight:600">${esc(g.title)}</div><div class="small muted row" style="gap:5px">${(g.platforms || []).map(platDot).join('')}${fmtMin(g.minutes)}</div></div></a>`;
  const ignoredN = (d.ignored?.double_counted || 0) + (d.ignored?.suggestions || 0) + (d.ignored?.different_games || 0);
  const { double_counted:double, different_games:split = 0, suggestions:merge, cross_platform:multi } = d.counts;
  state.badges.dupes = double + split + merge;
  applyBadges();
  // The correction journal can preview and undo up to 50 independent fixes.
  const batch = [], used = new Set();
  for (const pair of d.suggestions) {
    const [a,b] = pair.games;
    if (pair.score < 0.95 || used.has(a.id) || used.has(b.id)) continue;
    const [to,from] = b.minutes > a.minutes ? [b,a] : [a,b];
    batch.push({ title:to.title, other:from.title, why:Math.round(pair.score * 100) + '% title match',
      action:{type:'merge',game:to.id,source:from.id,suggested:true,review:reference(pair)} });
    used.add(a.id);
    used.add(b.id);
    if (batch.length === 50) break;
  }
  const filters = [['all','All'],['hours','Double hours',double],['split','Separate games',split],['merge','Merge titles',merge],['multi','Across systems',multi]];
  view.innerHTML = `
    <div class="page-h"><div><h1>Duplicates</h1><p>Compare copies, separate different games and check for overlapping hours.</p></div></div>
    <div class="lr-switches" role="group" aria-label="Show duplicate checks">${filters.filter(([, ,n]) => n !== 0).map(([k,l,n]) => `<button class="btn sm" data-show="${k}" aria-pressed="${k === 'all'}">${l}${n ? ' · ' + n : ''}</button>`).join('')}</div>
    <div class="stack${d.counts.double_counted ? '' : ' dc-order'}">
      <div data-dup="hours" class="card${d.counts.double_counted ? '' : ' dc-none'}"><div class="card-h"><h2>Possibly counted twice <span class="badge ${d.counts.double_counted ? 'warn' : ''}">${d.counts.double_counted.toLocaleString()}</span></h2></div>
        <p class="small muted dc-why" style="margin-top:-6px">Games where the same play may be in your totals twice, such as a spreadsheet you imported plus the live account. Pick the copy to stop counting, or say both are real. Nothing is deleted, and you can undo either choice.</p>
        <div class="list">${d.double_counted.map(doubleRow).join('') || `<p class="muted row" style="gap:8px">${icon('check', 'ic-inline')}No likely overlaps found.</p>`}</div>
      </div>
      ${d.counts.different_games ? `<div data-dup="split" class="card"><div class="card-h"><h2>Different games? <span class="badge warn">${d.counts.different_games.toLocaleString()}</span></h2></div>
        <p class="small muted" style="margin-top:-6px">A remaster or remake (a Definitive or Anniversary Edition) is a game of its own, but older versions of ${BRAND.name} grouped some with the original. Make it its own game, or keep them together. You see what changes first, and you can undo it.</p>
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
      <div data-dup="merge" class="card"><div class="card-h"><h2>Merge suggestions <span class="badge ${d.counts.suggestions ? 'accent' : ''}">${d.counts.suggestions.toLocaleString()}</span></h2>${batch.length > 1 ? `<button class="btn sm" id="merge-all">Review ${batch.length} strong matches</button>` : ''}</div>
        <p class="small muted" style="margin-top:-6px">These games have similar titles or share a catalog listing. Check the release and platform before merging.${d.counts.suggestions > d.suggestions.length ? ` Showing the ${d.suggestions.length} strongest — resolve some and more appear.` : ''}</p>
        <div class="list">${capped(d.suggestions.map((x) => `<div class="item" style="flex-wrap:wrap;gap:14px">
          ${gameCard(x.games[0])}<span class="badge" title="${x.catalog ? 'Shared catalog listing' : Math.round(x.score * 100) + '% alike'}">${icon('merge')}</span>${gameCard(x.games[1])}
          <div class="small muted dup-why" style="flex-basis:100%">${x.catalog ? 'These copies share a catalog listing. Check that you played the same release' : esc(sameWhy(x.games[0].title, x.games[1].title))}. Merging keeps <b>${esc((x.games[1].minutes > x.games[0].minutes ? x.games[1] : x.games[0]).title)}</b>, the one with more hours.</div>
          <div class="row"><button class="btn sm primary" data-merge="${x.games[0].id}:${x.games[1].id}">${icon('merge')}Merge</button><button class="btn sm ghost" data-dismiss="${esc(x.key)}">Not the same</button></div></div>`), 'merge', 'suggestions') || '<p class="muted">No suggestions.</p>'}</div>
      </div>
      <details data-dup="multi" class="card dup-fine"><summary class="card-h"><h2>Owned on multiple platforms <span class="badge">${d.counts.cross_platform.toLocaleString()}</span></h2></summary>
        <p class="small muted" style="margin-top:-6px">One game, played on more than one platform: each copy's hours are their own and all count. Nothing to fix here.</p>
        ${d.counts.cross_platform > d.cross_platform.length ? `<p class="small muted" style="margin-top:-6px">Showing the first ${d.cross_platform.length}.</p>` : ''}
        <div class="list">${capped(d.cross_platform.map((x) => `<a class="item" href="/game/${x.game.id}" data-link>${cover(x.game)}<div class="grow"><div class="ttl ellipsis">${esc(x.game.title)}</div><div class="sub">${x.entries.map((e) => `<span style="${e.excluded ? 'text-decoration:line-through;opacity:.6' : ''}">${platDot(e.platform)} ${esc(e.account_name || plat(e.platform).label)} ${fmtMin(e.playtime_min)}</span>`).join(' &nbsp;')}</div></div></a>`), 'cross', 'games') || '<p class="muted">No games are grouped across platforms yet.</p>'}</div>
      </details>
      ${ignoredN ? `<p class="small muted" style="text-align:center">${plural(ignoredN, 'pair')} you marked as fine ${ignoredN === 1 ? 'is' : 'are'} hidden. <button class="link linkbtn" id="dupes-unhide">Show ${ignoredN === 1 ? 'it' : 'them'} again</button></p>` : ''}
    </div>`;
  view.addEventListener('click', async (e) => {
    const filter = e.target.closest('[data-show]');
    if (filter) {
      const show = filter.dataset.show;
      for (const tab of view.querySelectorAll('[data-show]')) tab.setAttribute('aria-pressed',String(tab === filter));
      for (const card of view.querySelectorAll('[data-dup]')) card.hidden = show !== 'all' && show !== card.dataset.dup;
      return;
    }
    const b = e.target.closest('[data-compare],[data-merge],[data-split],[data-dismiss],[data-exclude],[data-open],#merge-all,#dupes-unhide');
    if (!b) return;
    try {
      if (b.dataset.compare) {
        const x = d.double_counted.find(item => item.key === b.dataset.compare);
        const e = x.entries.find(entry => entry.id === x.suggest_exclude);
        return review([{title:x.game.title,why:x.reason,copies:x.entries,game_minutes:x.game.minutes,
          action:{type:'exclude',entry:e.id,game:x.game.id,expected:e.playtime_min,suggestion:x.key,review:reference(x)}}]);
      }
      if (b.dataset.open) {
        shown[b.dataset.open] = true;
      } else if (b.dataset.merge) {
        const [a, c] = b.dataset.merge.split(':').map(Number);
        const pair = d.suggestions.find(x => x.games[0].id === a && x.games[1].id === c);
        const [ga,gc] = pair.games;
        const [target, src] = (gc.minutes > ga.minutes) ? [gc, ga] : [ga, gc];
        // a preview first: which game stays, and that no time is added or lost
        fixSheet({
          title: 'Merge these into one game?',
          lead: `<b>${esc(src.title)}</b> joins <b>${esc(target.title)}</b>, with its copies, hours and sessions.`,
          choices: [correction(() => [{type:'merge',game:target.id,source:src.id,suggested:true,review:reference(pair)}], 'Merge games')],
        });
        return;
      } else if (b.dataset.split) {
        const item = d.different_games.find(x => x.copies.some(e => e.id === Number(b.dataset.split)));
        fixSheet({
          title: 'Make it a game of its own?',
          lead: `<b>${esc(b.dataset.name)}</b> becomes its own game, with its hours and sessions.`,
          choices: [{ id: 'split', label: '', cta: 'Make it its own game', request: fixCall(`/entries/${b.dataset.split}/split`, { body:{review:reference(item)} }) }],
        });
        return;
      } else if (b.dataset.dismiss) {
        const key = b.dataset.dismiss;
        const item = [...d.double_counted,...d.suggestions,...(d.different_games || [])].find(x => x.key === key);
        const r = await api('/duplicates/dismiss', { method: 'POST', body: { key,review:reference(item) } });
        changeToast(r.change, rerender, key.startsWith('double:') ? 'Both copies still count' : key.startsWith('split:') ? 'Kept as one game' : 'Kept as separate games');
      } else if (b.dataset.exclude) {
        const en = b.dataset.exclude;
        const pair = d.double_counted.find(x => x.key === b.dataset.pair);
        const r = await api(`/entries/${en}`, { method: 'PATCH', body: { excluded:true,review:reference(pair) } });
        changeToast(r.change, rerender, `Stopped counting ${b.dataset.what || 'that copy'}`);
      } else if (b.id === 'dupes-unhide') {
        const query = d.ignored_version ? '?review=' + encodeURIComponent(d.ignored_version) : '';
        await api('/duplicates/dismissed' + query, { method: 'DELETE' });
      } else if (b.id === 'merge-all') {
        return review(batch);
      }
      rerender();
    } catch (err) {
      fail(err);
      if (err.status === 409 && !stale()) rerender();
    }
  });
}
