import { esc, icon, api, modal, fail, stillWanted } from '../app.js';
import { expectedGame, fixSheet, fixCall } from './fix.js';
import { BRAND } from '../brand.js';
import { readMonth } from '../playtext.js';

// =====================================================================
// When you started, beat, completed (100%) and dropped a game, and what each status means.
// A date is a day, a month or just a year (a game beaten back in 2004 needs no made-up day). Each
// is set in the fix sheet: previewed, then undoable from the toast and Recent fixes. The words for
// the statuses come from the server (GET /statuses), the one place they are defined.
// =====================================================================

export const DATE_ROWS = [
  { kind: 'started', col: 'started_on', label: 'Started', verb: 'start', ask: 'When did you start it?' },
  { kind: 'beaten', col: 'beaten_on', label: 'Beaten', verb: 'beat', ask: 'When did you beat it?' },
  { kind: 'completed', col: 'completed_on', label: 'Completed (100%)', verb: 'complete', ask: 'When did you 100% it?' },
  { kind: 'dropped', col: 'dropped_on', label: 'Dropped', verb: 'drop', ask: 'When did you drop it?' },
];
const CLUE = { first_play: 'You first played it', first_play_estimated: `${BRAND.name}’s guess at your first play`, last_play: 'You last played it', achievements: 'Your last achievement unlocked' };

/** A stored date in words: 2004, March 2004, 7 Mar 2004. */
export function dateWords(on) {
  if (!on) return '';
  const [y, m, d] = on.split('-').map(Number);
  if (!m) return String(y);
  if (!d) return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
const clueLabel = clue => clue.on?.length === 4 ? 'Year you played' : CLUE[clue.from] || 'A clue';
const precisionOf = (on) => (!on ? 'day' : on.length === 4 ? 'year' : on.length === 7 ? 'month' : 'day');

/** The rows a game shows: Started, Beaten and Completed always; Dropped when it is dropped or has the date. */
function rowsFor(g) {
  return DATE_ROWS.filter((r) => r.kind !== 'dropped' || g.status === 'dropped' || g.dates?.dropped?.on);
}
/** The date its status asks for and lacks (Beaten with no beaten date): the page asks for it. */
export function missingFor(g) {
  const want = { beaten: 'beaten', completed: 'completed', dropped: 'dropped' }[g.status];
  return want && g.dates && !g.dates[want]?.on && !g.dates[want]?.counted ? DATE_ROWS.find((r) => r.kind === want) : null;
}

/** The game page's card: each date, or what hints at it, and a way to set them. */
export function datesCard(g) {
  if (!g.dates) return '';
  const plays = g.entries?.filter(e=>!e.excluded) || [];
  // A year the player volunteered for the chart is not a missing
  // answer about a win. Keep the progress rows editable without a warning.
  const leftOpen = plays.length && plays.every(e=>e.kind==='playthrough' &&
    (e.meta?.kept_playing || !e.last_played_at || e.meta?.memory?.year || e.year_options?.year));
  const miss = leftOpen ? null : missingFor(g);
  const rows = rowsFor(g).map((r) => {
    const d = g.dates[r.kind];
    // (marked Completed with every achievement: the last one's day counts until you set one)
    const val = d.on ? `<b>${esc(dateWords(d.on))}</b>` : d.counted ? `<b>${esc(dateWords(d.clue.on))}</b>` : '<span class="muted">No date</span>';
    const showClue = d.clue && !(leftOpen && r.kind!=='started' && d.clue.from==='last_play');
    const hint = d.counted ? '<span class="tiny muted">The day your last achievement unlocked</span>'
      : !d.on && showClue ? `<span class="tiny muted">${clueLabel(d.clue)}: <span class="whole">${esc(dateWords(d.clue.on))}</span></span>` : '';
    return `<button type="button" class="sd-row${miss === r ? ' warn' : ''}" data-sd="${r.kind}">
      <span class="grow sd-val"><span class="sd-top"><span class="sd-label">${r.label}</span>${val}</span>${hint}</span>${miss === r ? '<span class="badge warn">Add</span>' : ''}<span class="fix-chev" aria-hidden="true">${icon('chevR')}</span></button>`;
  }).join('');
  return `<div class="card" id="g-dates" data-either><div class="card-h"><h2>Your progress</h2><button type="button" class="link linkbtn tiny" data-status-guide>${icon('info', 'ic-inline')}What do these mean?</button></div>
    ${miss ? `<p class="small sd-ask">${icon('info', 'ic-inline')}It’s marked ${esc(miss.label.replace(' (100%)', ''))}. ${miss.ask} A year is enough.</p>` : ''}
    <div class="sd-list">${rows}</div></div>`;
}

/** One date's input: Day / Month / Year, then the box for it, and Clear. */
function dateInput(r, on, clue) {
  const p = precisionOf(on);
  const seg = ['day', 'month', 'year'].map((x) => `<button type="button" data-prec="${x}" class="${x === p ? 'on' : ''}">${x[0].toUpperCase()}${x.slice(1)}</button>`).join('');
  return `<div class="sd-edit" data-col="${r.col}" data-was="${esc(on || '')}">
    <div class="sd-edit-h"><label class="sd-label" for="sd-${r.kind}">${r.label}</label><div class="seg sd-prec" aria-label="${r.label}: how exact">${seg}</div></div>
    <div class="row sd-edit-in">${boxFor(r, p, on)}<button type="button" class="btn ghost sm" data-clear ${on ? '' : 'hidden'}>Clear</button></div>
    <div class="sd-message" role="status" id="sd-note-${r.kind}"></div>
    ${clue ? `<button type="button" class="link linkbtn tiny sd-clue" data-clue="${esc(clue.on)}">${clueLabel(clue)}: <span class="whole">${esc(dateWords(clue.on))}</span>. Use it</button>` : ''}
  </div>`;
}
function boxFor(r, p, on) {
  const v = on ? (p === 'year' ? on.slice(0, 4) : p === 'month' ? on.slice(0, 7) : on.length === 10 ? on : '') : '';
  const today = new Date();
  const max = p === 'year' ? today.getFullYear() : p === 'month' ? `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}` : today.toLocaleDateString('en-CA');
  return p === 'year'
    ? `<input class="input" id="sd-${r.kind}" type="number" inputmode="numeric" min="1950" max="${max}" placeholder="Year" value="${esc(v)}">`
    : `<input class="input" id="sd-${r.kind}" type="${p === 'month' ? 'month" data-month="' : 'date'}" min="1950-01${p === 'day' ? '-01' : ''}" max="${max}" ${p === 'month' ? 'placeholder="June 2004"' : ''} value="${esc(v)}">`;
}
/** What a date's box holds, as the server takes it ('' = no date; null = not a date). */
function valueOf(box) {
  const s = box.value.trim();
  if (!s) return '';
  if ('month' in box.dataset) return readMonth(s); // (a plain box in Firefox, and in Safari on a Mac)
  if (box.type === 'number') return /^\d{4}$/.test(s) ? s : null;
  return /^\d{4}-\d{1,2}(-\d{1,2})?$/.test(s) ? s : null;
}

/** The sheet that sets a game's dates (focus: the one pressed). */
export function datesSheet(g, focus = null) {
  const edits = DATE_ROWS.map((r) => dateInput(r, g.dates?.[r.kind]?.on || null, g.dates?.[r.kind]?.clue)).join('');
  const changes = (el) => {
    const body = {}; let bad = false;
    for (const box of el.querySelectorAll('.sd-edit')) {
      const v = valueOf(box.querySelector('input'));
      const field = box.querySelector('input');
      if (v === null || (v!==box.dataset.was && (!field.validity.valid || (v.length===field.max.length && v>field.max)))) { bad = true; continue; }
      if (v !== box.dataset.was) body[box.dataset.col] = v || null;
    }
    return bad ? null : body;
  };
  return fixSheet({
    title: `When did it happen?`,
    lead: `${esc(g.title)}: a year is enough. Leave dates you don’t remember blank. This won’t move any hours on your charts.`,
    choices: [{
      id: 'dates', label: 'Set the dates', cta: 'Save dates',
      input: `<div class="sd-edits">${edits}</div><button type="button" class="link linkbtn tiny" data-status-guide>${icon('info', 'ic-inline')}Beaten, Completed, 100%: what’s the difference?</button>`,
      ready: (el) => { const b = changes(el); return !!b && Object.keys(b).length > 0; },
      waiting: 'Change a date above to see what it does.',
      request: (dry, el) => fixCall(`/games/${g.id}/dates`, { method: 'PATCH', body: { ...changes(el), expected_game: expectedGame(g) } })(dry),
      preview: datesEffectHtml,
      mount(el, refresh) {
        el.querySelectorAll('[data-status-guide]').forEach((b) => b.addEventListener('click', statusGuide));
        for (const box of el.querySelectorAll('.sd-edit')) {
          const r = DATE_ROWS.find((x) => x.col === box.dataset.col);
          const clear = box.querySelector('[data-clear]');
          function validate() {
            const field=box.querySelector('input'), message=box.querySelector('.sd-message');
            const floor=g.earliest_release;
            const min = floor ? (floor+'-01-01').slice(0,field.type==='number'?4:'month' in field.dataset?7:10) : null;
            if (min) field.min=min;
            const typed=valueOf(field);
            const earlier=typed && min && typed.length===min.length && typed<min;
            const warn = earlier ? 'This game came out '+(floor.length===4 ? 'in ' : 'on ')+dateWords(floor)+'. Check the date or leave it blank.' :
              field.validity.rangeOverflow || (typed && typed.length===field.max.length && typed>field.max) ? 'Choose today or an earlier date.' :
              field.validity.badInput || !field.validity.valid || typed===null ? 'Enter a valid date or clear the field.' : '';
            message.textContent=warn;
            if (warn) {
              field.setAttribute('aria-invalid','true');
              field.setAttribute('aria-describedby',message.id);
            } else {
              field.removeAttribute('aria-invalid');
              field.removeAttribute('aria-describedby');
            }
            clear.hidden=!field.value && !field.validity.badInput;
          }
          validate();
          const sync = () => { validate(); refresh(); };
          box.addEventListener('input', sync);
          box.querySelector('.sd-prec').addEventListener('click', (e) => {
            const b = e.target.closest('[data-prec]'); if (!b) return;
            const old = valueOf(box.querySelector('input')) || '';
            box.querySelectorAll('[data-prec]').forEach((x) => { x.classList.toggle('on', x === b); });
            // the date kept as far as the new precision goes (March 2024 -> 2024; 2024 -> an empty day)
            box.querySelector('input').outerHTML = boxFor(r, b.dataset.prec, old && old.length >= { year: 4, month: 7, day: 10 }[b.dataset.prec] ? old : null);
            sync();
          });
          clear.addEventListener('click', () => { box.querySelector('input').value = ''; sync(); });
          box.querySelector('[data-clue]')?.addEventListener('click', (e) => {
            box.querySelector(`[data-prec="${precisionOf(e.currentTarget.dataset.clue)}"]`).click();
            box.querySelector('input').value = e.currentTarget.dataset.clue;
            sync();
          });
        }
        if (focus) setTimeout(() => el.querySelector(`#sd-${focus}`)?.focus(), 50);
      },
    }],
  });
}

/** "What changes" for a change of dates: each date before and after, and where Year in review counts it. */
export function datesEffectHtml(p) {
  const d = p?.dates;
  if (!d) return '';
  const rows = DATE_ROWS.filter((r) => (d.before[r.col] || null) !== (d.after[r.col] || null)).map((r) => {
    const a = d.before[r.col]; const b = d.after[r.col];
    return `<div class="fx-row"><div class="grow"><div class="fx-name">${r.label}</div></div><div class="fx-val">${a ? `<span class="muted">${esc(dateWords(a))}</span>${icon('arrowR', 'fx-arrow')}` : ''}${b ? `<b>${esc(dateWords(b))}</b>` : '<s class="muted">no date</s>'}</div></div>`;
  });
  const year = (x) => (x ? x.slice(0, 4) : null);
  const fin = (x) => [x.beaten_on, x.completed_on].map(year).filter(Boolean).sort();
  const was = [...new Set(fin(d.before))]; const now = [...new Set(fin(d.after))];
  const yr = was.join() !== now.join()
    ? `<p class="fx-note">${icon('info', 'ic-inline')}Year in review counts it as finished in ${now.length ? now.join(' and ') : 'no year'}${was.length ? ` (was ${was.join(' and ')})` : ''}.</p>` : '';
  return `<div class="fx-rows">${rows.join('')}</div>${yr}<p class="fx-note">${icon('check', 'ic-inline')}Your hours and charts don’t change.</p>`;
}

let guide = null;
/** "What do these mean?": every status in a sentence, and how Beaten, Completed and 100% differ. */
export async function statusGuide() {
  const wanted = stillWanted();
  try { guide ??= await api('/statuses'); } catch (e) { return fail(e); }
  if (!wanted()) return;
  const row = (s) => `<div class="sg-row"><div class="sg-h"><b>${esc(s.label)}</b><span class="muted small">${esc(s.short)}</span></div><p class="small">${esc(s.text)}</p></div>`;
  const order = ['backlog', 'playing', 'paused', 'beaten', 'completed', 'dropped', 'wishlist', 'unset'];
  const list = order.map((id) => guide.statuses.find((s) => s.id === id)).filter(Boolean);
  return modal({
    title: 'What the statuses mean',
    cls: 'sg-sheet',
    body: `<div class="sg-list">${list.map(row).join('')}</div>
      <h3 class="sg-sub">Beaten, Completed and every achievement</h3>
      ${guide.notes.map((n) => `<p class="small">${esc(n.text)}</p>`).join('')}`,
    foot: '<span class="grow"></span><button class="btn primary" data-close>Got it</button>',
  });
}

/** The card's rows and "What do these mean?" wired to their sheets. */
export function bindDates(root, g) {
  root.querySelectorAll('#g-dates [data-sd]').forEach((b) => b.addEventListener('click', () => datesSheet(g, b.dataset.sd)));
  root.querySelectorAll('#g-dates [data-status-guide], [data-status-guide-hero]').forEach((b) => b.addEventListener('click', statusGuide));
}
