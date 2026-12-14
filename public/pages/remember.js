import { api, esc, fmtMin, modal, rerender, fail } from '../app.js';
import { changeToast, effectHtml } from './fix.js';
import { memoryRows, retroClues } from '../memories.js';

const platforms = { n64: 'Nintendo 64', gamecube: 'GameCube' };
const number = n => n + (n === 1 ? ' game' : ' games');

export async function rememberGames(button) {
  button.disabled = true;
  let items;
  try { ({items} = await api('/librarian/classics')); }
  catch (err) { fail(err); return; }
  finally { button.disabled = false; }
  if (!button.isConnected) return;

  let platform = items[0]?.platform || 'n64', year = '', clues = new Map(), reviewing = false, busy = false;
  const picks = new Map(), skipped = new Set();
  const currentYear = new Date().getFullYear();
  modal({ title: 'Remember old games', cls: 'memories', wide: true,
    body: `<section class="mem-browse">
      <p class="mem-intro">Which games look familiar? These picks are missing from your library. Dates are North American release years.</p>
      <div class="mem-tools">${Object.entries(platforms).map(([p,name]) =>
        `<button class="btn" data-system="${p}">${name}</button>`).join('')}
        <select class="input" id="mem-era" aria-label="Filter by release year"></select></div>
      <details class="mem-retro"><summary>Have RetroAchievements progress?</summary>
        <p>Choose a User Completion Progress JSON file to highlight matches here. It stays on this device. You choose what to add and when you played.</p>
        <input type="file" accept="application/json,.json" aria-label="RetroAchievements progress file">
        <div role="status"></div></details>
      <div class="mem-result" aria-live="polite"></div>
      <div class="mem-list"></div></section>
      <section class="mem-review" hidden></section>
      <p class="mem-error" role="alert"></p>`,
    foot: '<button class="btn" data-mem-back>Cancel</button><button class="btn primary" data-go disabled>Review</button>',
    onMount(el, close) {
      const q = selector => el.querySelector(selector);
      const go = q('[data-go]'), back = q('[data-mem-back]'), list = q('.mem-list');
      const filter = q('#mem-era'), error = q('.mem-error'), review = q('.mem-review');
      let approved = null, browseScroll = 0;

      function updateActions() {
        go.disabled = busy || !picks.size;
        back.disabled = busy;
        go.textContent = busy ? 'Working…' : picks.size ? (reviewing ? 'Save ' : 'Review ') + number(picks.size) : 'Review';
        back.textContent = reviewing ? 'Back' : 'Cancel';
      }

      function card(g, i) {
        const pick = picks.get(g.title);
        const years = Array.from({length: Math.max(0, currentYear - g.year)}, (_, n) => g.year + n + 1);
        const option = (v, label) => `<option value="${v}" ${String(v) === pick?.year ? 'selected' : ''}>${label}</option>`;
        return `<article class="mem-game" data-i="${i}" aria-label="${esc(g.title)}">
          <div class="mem-card"><div><h4>${esc(g.title)}</h4><p>${esc(g.cue)}</p>
            ${g.hours ? `<small>Main story · about ${esc(g.hours)} hours</small>` : ''}
            ${clues.has(g.title) ? `<strong>${esc(clues.get(g.title))}</strong> <small>Released in ${g.year}</small>` : ''}</div>
            <div class="mem-choices">
              <button class="btn sm" data-pick="played" aria-pressed="${pick?.status === null}">Played</button>
              <button class="btn sm" data-pick="beaten" aria-pressed="${pick?.status === 'beaten'}">Beat it</button>
              <button class="btn sm ghost" data-skip>${pick ? 'Remove' : 'Skip'}</button></div></div>
          ${pick ? `<div class="mem-edit"><label>When did you play?
            <select class="input" data-when>${option('', 'Year unknown')}${option(g.year, 'Around launch · ' + g.year)}
            ${years.map(y => option(y,y)).join('')}</select></label>
            <label>Your hours (optional)<input type="number" class="input" data-hours inputmode="decimal" min="0.01" step="any" placeholder="Unknown" value="${esc(pick.hours)}"></label></div>` : ''}
        </article>`;
      }

      function draw(reset = false) {
        const matching = items.filter(g => g.platform === platform);
        const years = [...new Set(matching.map(g => g.year))];
        filter.innerHTML = '<option value="">All years</option>' + years.map(y => `<option>${y}</option>`).join('');
        filter.value = year;
        for (const b of el.querySelectorAll('[data-system]')) b.setAttribute('aria-pressed', String(b.dataset.system === platform));
        const visible = matching.filter(g => !skipped.has(g.title) && (!year || String(g.year) === year));
        const group = (label, games) => games.length ? `<h3>${label}</h3>` + games.map(g => card(g, items.indexOf(g))).join('') : '';
        list.innerHTML = group('RetroAchievements', visible.filter(g => clues.has(g.title))) +
          years.map(y => group(y, visible.filter(g => g.year === y && !clues.has(g.title)))).join('');
        q('.mem-result').innerHTML = (visible.length ? number(visible.length) + ' to browse' : 'No more suggestions here.') +
          (skipped.size ? ' <button class="link linkbtn" data-restore>Show skipped (' + skipped.size + ')</button>' : '');
        if (reset) el.scrollTop = 0;
        updateActions();
      }

      filter.onchange = () => { year = filter.value; draw(true); };
      q('input[type=file]').onchange = async e => {
        const file = e.target.files[0];
        if (!file) return;
        const info = q('.mem-retro [role=status]');
        try {
          if (file.size > 5000000) throw new Error('Choose a file under 5 MB.');
          clues = retroClues(JSON.parse(await file.text()), items);
          info.textContent = number(clues.size) + ' matched across both consoles.';
          draw();
        } catch (err) {
          info.textContent = err instanceof SyntaxError ? 'This file is not valid JSON.' : err.message;
        }
        e.target.value = '';
      };

      list.addEventListener('input', e => {
        const row = e.target.closest('[data-i]');
        if (!row || busy) return;
        const pick = picks.get(items[row.dataset.i].title);
        if (e.target.matches('[data-when]')) pick.year = e.target.value;
        if (e.target.matches('[data-hours]')) pick.hours = e.target.value;
        error.textContent = '';
      });

      q('.mem-browse').addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b || busy) return;
        if (b.dataset.system) { platform = b.dataset.system; year = ''; draw(true); return; }
        if (b.hasAttribute('data-restore')) { skipped.clear(); draw(); return; }
        const row = b.closest('[data-i]');
        if (!row) return;
        const i = Number(row.dataset.i), game = items[i], previous = picks.get(game.title);
        if (b.dataset.pick) {
          picks.set(game.title, {game, status: b.dataset.pick === 'beaten' ? 'beaten' : null,
            year: previous?.year || '', hours: previous?.hours || ''});
        } else if (previous) picks.delete(game.title);
        else {
          skipped.add(game.title);
          const next = row.nextElementSibling?.querySelector('button');
          draw();
          (next?.closest('[data-i]') ? q('[data-i="' + next.closest('[data-i]').dataset.i + '"] button') : null)?.focus();
          return;
        }
        row.outerHTML = card(game,i);
        q('[data-i="' + i + '"] ' + (picks.has(game.title) ? '[data-when]' : 'button'))?.focus();
        updateActions();
      });

      back.onclick = () => {
        if (!reviewing) { close(); return; }
        reviewing = false;
        approved = null;
        review.hidden = true;
        q('.mem-browse').hidden = false;
        el.scrollTop = browseScroll;
        error.textContent = '';
        updateActions();
      };
      go.onclick = async () => {
        if (busy || !picks.size) return;
        busy = true;
        updateActions();
        q('.mem-browse').inert = true;
        error.textContent = '';
        try {
          if (!reviewing) {
            for (const input of list.querySelectorAll('input')) if (!input.reportValidity()) return;
            const rows = memoryRows(picks);
            const body = {remember: true, rows};
            const p = await api('/playthroughs/bulk?dry_run=true', {method:'POST', body});
            if (!el.isConnected) return;
            review.innerHTML = '<h3>Check your memories</h3>' + rows.map(r =>
              `<div class="mem-line"><b>${esc(r.title)}</b><p>${platforms[r.platform]} · ${r.status ? 'Beaten' : 'Played'} · ${r.year || 'Year unknown'} · ${r.minutes ? fmtMin(r.minutes) : 'No hours added'}</p></div>`
            ).join('') + '<p>Years are approximate. Only your own hours count.</p>' + effectHtml(p.effect,p.kind);
            approved = body;
            reviewing = true;
            browseScroll = el.scrollTop;
            q('.mem-browse').hidden = true;
            review.hidden = false;
            el.scrollTop = 0;
          } else if (approved) {
            const result = await api('/playthroughs/bulk', {method:'POST', body: approved});
            approved = null;
            close();
            changeToast(result.change, rerender);
            rerender();
          }
        } catch (err) {
          error.textContent = err.message;
          error.scrollIntoView({block:'nearest'});
        } finally {
          busy = false;
          q('.mem-browse').inert = false;
          updateActions();
        }
      };
      draw();
    }
  });
}
