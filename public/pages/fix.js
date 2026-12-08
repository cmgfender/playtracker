import { esc, fmtMin, icon, api, toast, fail, modal, rerender, cover, platDot, ago, plat } from '../app.js';

// =====================================================================
// One way to fix anything. Every correction (a copy counted twice, two games that are one, a wrong
// session, dates, a name, a delete) opens the same sheet: a plain question, the choices as cards
// that each say what they do, and "What changes": the hours before and after, read from the
// server's preview (dry_run) of exactly that fix. The button names the fix. Once made, a toast can
// take it back, and so can Recent fixes, later; an undo can be undone too.
// =====================================================================

const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '');
const hrs = (m) => fmtMin(Math.abs(m), { short: Math.abs(m) >= 600 });

/** One line of "What changes": a game (or the whole library), before and after. */
function deltaRow(name, before, after, { sub = '' } = {}) {
  const d = (after ?? 0) - (before ?? 0);
  const right = before == null ? `<b>${hrs(after)}</b>`
    : after == null ? `<s class="muted">${hrs(before)}</s>`
      : d ? `<span class="muted">${hrs(before)}</span>${icon('arrowR', 'fx-arrow')}<b>${hrs(after)}</b>` : `<b>${hrs(after)}</b>`;
  const pill = before == null ? '<span class="fx-pill up">new</span>' : after == null ? '<span class="fx-pill">gone</span>'
    : d ? `<span class="fx-pill ${d > 0 ? 'up' : 'down'}">${sign(d)}${hrs(d)}</span>` : '<span class="fx-pill same">same</span>';
  return `<div class="fx-row"><div class="grow"><div class="fx-name ellipsis">${name}</div>${sub ? `<div class="fx-sub">${sub}</div>` : ''}</div><div class="fx-val">${right}</div>${pill}</div>`;
}

/** What a game's line says besides its hours: copies joined or left, charts, hidden. */
function gameSub(g, kind) {
  const a = g.before; const b = g.after;
  if (!a) return 'a game of its own';
  if (!b) return kind === 'delete_game' ? 'deleted, with its sessions' : kind === 'merge' ? 'joins the game above' : 'no longer a game of its own';
  const out = [];
  if (b.copies !== a.copies) out.push(`${b.copies} cop${b.copies === 1 ? 'y' : 'ies'} (was ${a.copies})`);
  if (b.not_counted !== a.not_counted) out.push(b.not_counted > a.not_counted ? `${b.not_counted === 1 ? 'a copy' : `${b.not_counted} copies`} not counted` : 'every copy counted');
  if (Math.abs(b.charted - a.charted) >= 1 && b.minutes === a.minutes) out.push(`in charts: ${hrs(b.charted)}, was ${hrs(a.charted)}`);
  if (b.hidden !== a.hidden) out.push(b.hidden ? 'hidden from the library, still counted' : 'shown in the library');
  return out.join(' · ');
}

/** For a change of dates: the years the hours move between (2019 loses 30h, 2018 gains them). */
function yearsHtml(effect) {
  const rows = [];
  for (const g of effect.games) {
    const a = g.before?.years; const b = g.after?.years;
    if (!a || !b) continue;
    for (const y of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().reverse()) {
      if (Math.abs((b[y] || 0) - (a[y] || 0)) >= 1) rows.push(deltaRow(`${y}${effect.games.length > 1 ? ` <span class="muted">· ${esc(g.title)}</span>` : ''}`, a[y] || 0, b[y] || 0));
    }
  }
  if (!rows.length) return '';
  const more = rows.length > 6 ? `<p class="fx-note">and ${rows.length - 6} more years</p>` : '';
  return `<h4 class="fx-years-h">Which years the hours land in</h4><div class="fx-rows fx-years">${rows.slice(0, 6).join('')}</div>${more}`;
}

/** "What changes", from a preview (or a fix made): each game it touches, then the library. */
export function effectHtml(effect, kind = '') {
  if (!effect) return '';
  if (kind === 'history') {
    // a change of dates moves hours between years; their number only changes when hours are added or removed
    const years = yearsHtml(effect);
    const t = effect.total;
    const same = t.before === t.after;
    const charts = effect.games.map((g) => g.before && g.after && Math.abs(g.after.charted - g.before.charted) >= 1 && g.after.minutes === g.before.minutes
      && (g.after.charted < g.before.charted ? `<p class="fx-note">${icon('info', 'ic-inline')}${hrs(g.before.charted - g.after.charted)} leave the charts. They still count in the game and your lifetime total.</p>`
        : `<p class="fx-note">${icon('info', 'ic-inline')}${hrs(g.after.charted - g.before.charted)} come back to the charts, on their dates.</p>`)).filter(Boolean).join('');
    if (same && (years || charts)) return `${years}${charts}<p class="fx-note">${icon('check', 'ic-inline')}Same hours, new dates: the game and your lifetime total don’t change.</p>`;
    if (same) return `<p class="fx-note">${icon('check', 'ic-inline')}Nothing moves. The dates stay as they are, and Vestigo stops re-guessing them.</p>`;
  }
  // the game that stays first (a merge's target above the one that joins it)
  const list = [...effect.games].sort((x, y) => (!x.after) - (!y.after));
  const games = list.slice(0, 4).map((g) => deltaRow(esc(g.title), g.before?.minutes ?? null, g.after?.minutes ?? null, { sub: gameSub(g, kind) }));
  const t = effect.total;
  const nothing = effect.games.every((g) => g.before && g.after && g.before.minutes === g.after.minutes && !gameSub(g, kind));
  const total = t.before === t.after
    ? `<p class="fx-note">${icon('check', 'ic-inline')}${nothing ? 'Nothing in your hours changes.' : 'Your lifetime total stays the same.'}</p>`
    : deltaRow('<b>Your lifetime total</b>', t.before, t.after);
  return `<div class="fx-rows">${games.join('')}</div>${total}`;
}

/** The toast after a fix: what was done, and Undo (an undo offers Redo). */
export function changeToast(change, after = rerender, msg = null) {
  if (!change) return toast(msg || 'Saved');
  const text = msg || change.label;
  if (!change.can_undo) return toast(text);
  return toast(text, {
    action: {
      label: change.kind === 'undo' ? 'Redo' : 'Undo',
      run: async () => {
        try {
          const r = await api(`/changes/${change.id}/undo`, { method: 'POST' });
          after();
          changeToast(r.change, after, change.kind === 'undo' ? 'Done again' : `Undone${r.kept ? '. Play added since was kept' : ''}`);
        } catch (e) { fail(e); }
      },
    },
  });
}

/** Take back several fixes (newest first): "Merge all" and other runs of fixes. */
export function changesToast(changes, msg, after = rerender) {
  const list = changes.filter((c) => c?.can_undo);
  if (!list.length) return toast(msg);
  return toast(msg, {
    action: {
      label: 'Undo',
      run: async () => {
        try { for (const c of [...list].reverse()) await api(`/changes/${c.id}/undo`, { method: 'POST' }); toast('Undone'); after(); } catch (e) { fail(e); }
      },
    },
  });
}

/**
 * The fix sheet.
 *  title     the question, in plain words ("Is this copy counted twice?")
 *  lead      one or two sentences of context (html)
 *  choices   [{ id, label, desc, cta, danger?, current? (what is so now: shown, not offered), input? (html), ready?(el) (false: not yet), request(dry, el): an api promise, done?(res) }]
 *            one choice: no cards, the sheet is a review of that one fix
 *  pick      the choice selected first
 *  extra     html under the choices (a link to a related fix)
 *  onDone    after a fix is made (default: re-render the page)
 */
export function fixSheet({ title, lead = '', choices, pick = null, onDone = rerender, extra = '', intro = '' }) {
  const live = choices.filter((c) => !c.current);
  const single = live.length === 1 && choices.length === 1;
  let sel = live.find((c) => c.id === pick) || (single ? live[0] : null);
  const cards = single ? (live[0].input ? `<div class="fx-input" data-input="${live[0].id}">${live[0].input}</div>` : '') : `<div class="fx-choices" role="radiogroup" aria-label="${esc(title.replace(/<[^>]+>/g, ''))}">${choices.map((c) => `
    <button type="button" class="fx-choice${c.current ? ' current' : ''}${c.danger ? ' danger' : ''}" role="radio" aria-checked="${c === sel}" data-choice="${c.id}" ${c.current ? 'aria-disabled="true" tabindex="-1"' : ''}>
      <span class="fx-radio" aria-hidden="true"></span>
      <span class="grow"><span class="fx-label">${c.label}${c.current ? ' <span class="badge">Now</span>' : ''}</span><span class="fx-desc">${c.desc || ''}</span></span>
    </button>${c.input ? `<div class="fx-input" data-input="${c.id}" hidden>${c.input}</div>` : ''}`).join('')}</div>`;
  let seq = 0;
  return modal({
    title,
    cls: 'fx-sheet',
    body: `${lead ? `<p class="fx-lead">${lead}</p>` : ''}${intro}${cards}
      <section class="fx-preview" aria-live="polite" aria-label="What changes"><h3>What changes</h3><div class="fx-body">${sel ? '<p class="fx-note pulse">Working it out…</p>' : '<p class="fx-note">Pick what is true to see what it changes.</p>'}</div></section>
      ${extra}
      <p class="fx-undo">${icon('undo', 'ic-inline')}<span>You can undo this right after, or later from <a class="link" href="/fixes" data-link data-close>Recent fixes</a>.</span></p>`,
    foot: `<span class="grow"></span><button class="btn" data-close>Cancel</button><button class="btn primary" id="fx-go" ${sel ? '' : 'disabled'}>${sel ? esc(sel.cta) : 'Choose one'}</button>`,
    onMount(el, close) {
      const go = el.querySelector('#fx-go');
      const out = el.querySelector('.fx-body');
      const show = async () => {
        const my = ++seq;
        el.querySelectorAll('[data-choice]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.choice === sel?.id)));
        el.querySelectorAll('[data-input]').forEach((x) => { x.hidden = x.dataset.input !== sel?.id; });
        go.textContent = sel ? sel.cta : 'Choose one';
        go.className = `btn ${sel?.danger ? 'danger solid' : 'primary'}`;
        const ready = sel && (!sel.ready || sel.ready(el));
        go.disabled = !ready;
        if (!sel) return;
        if (sel.open) { out.innerHTML = `<p class="fx-note">${sel.openNote || 'Next, you pick the dates. You see the change there before saving it.'}</p>`; return; }
        if (!ready) { out.innerHTML = `<p class="fx-note">${sel.waiting || 'One more step above.'}</p>`; return; }
        // (the sheet keeps its height while the preview is worked out: the button never jumps)
        out.style.minHeight = `${out.offsetHeight}px`;
        out.innerHTML = '<p class="fx-note pulse">Working it out…</p>';
        try {
          const p = await sel.request(true, el);
          if (my !== seq || !el.isConnected) return;
          out.innerHTML = `${p.warn ? `<p class="fx-warn">${icon('info', 'ic-inline')}${p.warn}</p>` : ''}${effectHtml(p.effect, p.kind)}`;
          out.style.minHeight = '';
        } catch (e) { if (my === seq && el.isConnected) { out.innerHTML = `<p class="fx-warn">${icon('info', 'ic-inline')}${esc(e.message)}</p>`; out.style.minHeight = ''; } }
      };
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-choice]');
        if (!b || b.getAttribute('aria-disabled') === 'true') return;
        sel = live.find((c) => c.id === b.dataset.choice);
        show();
        el.querySelector(`[data-input="${sel.id}"] input`)?.focus();
      });
      // arrow keys move between the cards, as in any radio group
      el.querySelector('.fx-choices')?.addEventListener('keydown', (e) => {
        if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
        const opts = [...el.querySelectorAll('[data-choice]:not([aria-disabled=true])')];
        const i = opts.indexOf(document.activeElement);
        const n = opts[(i + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : opts.length - 1)) % opts.length];
        if (n) { e.preventDefault(); n.focus(); n.click(); }
      });
      el.fxRefresh = show; // an input inside a choice asks for a new preview
      for (const c of choices) c.mount?.(el, show);
      go.addEventListener('click', async () => {
        if (!sel || go.disabled) return;
        if (sel.open) { close(); sel.open(); return; }
        go.setAttribute('aria-busy', 'true'); go.disabled = true;
        try {
          const res = await sel.request(false, el);
          close();
          changeToast(res.change, onDone);
          (sel.done || onDone)(res);
        } catch (e) { fail(e); go.disabled = false; } finally { go.removeAttribute('aria-busy'); }
      });
      if (sel) show();
    },
  });
}

/**
 * "Which days did you play?": a platform reported one lump of minutes for several days (the app
 * was not opened, the server was off). Vestigo spread it evenly; you can say the days. The last
 * day takes what is left, so the days always add up to what the platform reported.
 */
export function whichDaysSheet(item, { onDone = rerender } = {}) {
  const id = 'wd';
  const day = (k) => new Date(`${k}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const days = item.days;
  const last = days.length - 1;
  const rows = days.map((d, i) => `<div class="row wd-row" style="gap:10px;align-items:center;margin:6px 0">
      <label class="grow" for="${id}-${i}">${esc(day(d.day))}${i === last && item.last_played_at ? ' <span class="small muted">· last played</span>' : ''}</label>
      ${i === last ? `<output class="wd-rest" id="${id}-${i}" data-day="${d.day}" aria-live="polite">${fmtMin(d.minutes)}</output><span class="small muted" style="min-width:5.5em">the rest</span>`
        : `<input class="input" style="width:6.5em" id="${id}-${i}" data-day="${d.day}" type="number" min="0" max="${d.max}" step="15" inputmode="numeric" value="${d.minutes}" aria-describedby="${id}-unit"><span class="small muted" style="min-width:5.5em">min</span>`}
    </div>`).join('');
  const read = (el) => {
    const out = {}; let used = 0;
    el.querySelectorAll(`[data-input="days"] input[data-day]`).forEach((x) => { const m = Math.max(0, Math.round(Number(x.value) || 0)); out[x.dataset.day] = m; used += m; });
    const rest = item.minutes - used;
    out[days[last].day] = rest;
    return { out, rest };
  };
  const fits = (el) => { const { out, rest } = read(el); return rest >= 0 && rest <= days[last].max && days.every((d) => (out[d.day] ?? 0) <= d.max); };
  return fixSheet({
    title: `Which days did you play ${esc(item.title)}?`,
    lead: `Your ${esc(plat(item.platform).label)} account reported <b>${fmtMin(item.minutes)}</b> at once, for ${days.length} days without a sync. Vestigo spread it evenly over those days. Say how much was each day if you remember.`,
    choices: [
      { id: 'days', label: 'I’ll say which days', desc: 'Minutes for each day. The last day gets what is left.', cta: 'Save these days',
        input: `<p class="small muted" id="${id}-unit" style="margin:0 0 4px">Minutes played each day</p>${rows}`,
        ready: fits, waiting: 'The days add up to more than the platform reported.',
        mount(el, refresh) {
          const box = el.querySelector('[data-input="days"]');
          let t;
          box.addEventListener('input', () => {
            const { rest } = read(el);
            const o = box.querySelector('.wd-rest');
            o.textContent = rest < 0 ? `${fmtMin(-rest)} too many` : fmtMin(rest);
            o.classList.toggle('bad', rest < 0);
            clearTimeout(t); t = setTimeout(() => refresh?.(), 350);
          });
        },
        request: (dry, el) => fixCall('/which-days', { body: { key: item.key, days: read(el).out } })(dry) },
      { id: 'keep', label: 'Spread evenly is fine', desc: 'Keep it as it is and stop asking.', cta: 'Keep it', request: fixCall('/which-days', { body: { key: item.key, answer: 'keep' } }) },
    ],
    pick: 'days',
    onDone,
  });
}

/** "Still playing?": games marked Playing with no play in 90 days. One answer for all of them; one Undo. */
export function stillPlayingSheet(items, { onDone = rerender } = {}) {
  const ids = items.map((x) => x.game_id);
  const one = items.length === 1;
  const call = (answer) => fixCall('/still-playing', { body: { game_ids: ids, answer } });
  const them = one ? 'it' : 'them';
  const list = `<ul class="fx-list">${items.slice(0, 8).map((x) => `<li class="fx-li">${cover({ title: x.title, cover_url: x.cover_url }, '', 'width:28px;')}<span class="grow"><b>${esc(x.title)}</b> <span class="small muted">${x.last_played_at ? `last played ${ago(x.last_played_at)}` : 'no play recorded'}</span></span></li>`).join('')}${items.length > 8 ? `<li class="fx-li small muted">and ${items.length - 8} more</li>` : ''}</ul>`;
  return fixSheet({
    title: one ? `Still playing ${esc(items[0].title)}?` : `Still playing these ${items.length} games?`,
    lead: `${one ? 'It is' : 'They are'} marked Playing, but Vestigo has seen no play for 3 months or more. A file you imported may have set it long ago.`,
    intro: list,
    choices: [
      { id: 'unset', label: one ? 'Not playing it' : 'Not playing any of them', desc: `Clear the status. Your hours and dates stay as they are.`, cta: 'Clear the status', request: call('unset') },
      { id: 'paused', label: 'On hold', desc: `Mark ${them} On hold, to come back to.`, cta: 'Put on hold', request: call('paused') },
      { id: 'beaten', label: 'Finished', desc: `Mark ${them} Finished.`, cta: 'Mark finished', request: call('beaten') },
      { id: 'playing', label: 'Still playing', desc: 'Keep Playing. Vestigo asks again only after 3 more months without play.', cta: 'Keep playing', request: call('playing') },
    ],
    onDone,
  });
}

/** The fields of one playthrough: where, when, how long. Read back with readPlaythroughForm. */
let platformsP = null;
export const playedOnList = () => (platformsP ||= api('/playthroughs/platforms').then((r) => r.items).catch(() => []));
export function playthroughFields(id, { release = null, hint = null } = {}) {
  const yr = new Date().getFullYear();
  // suggestions from what Vestigo knows: a tap fills the field (nothing is filled in unasked)
  const sug = (field, value, text, why = '') => `<button type="button" class="chip play-sug" data-sug="${field}" data-v="${esc(value)}"${why ? ` title="${esc(why)}"` : ''}>${esc(text)}${why ? ` <span class="dim">${esc(why)}</span>` : ''}</button>`;
  const row = (items) => (items.length ? `<div class="chips play-sugs">${items.join('')}</div>` : '');
  const onSug = hint?.on ? row([sug('on', hint.on, hint.on, hint.assumed ? 'its achievements' : 'your copy')]) : '';
  const hSug = row((hint?.hours || []).map(([m, why]) => sug('hours', String(Math.round((m / 60) * 2) / 2), fmtMin(m, { short: m >= 600 }), why)));
  const whenSug = hint?.from ? row([sug('months', `${hint.from}|${hint.to}`, hint.from === hint.to ? monthWords(hint.from) : `${monthWords(hint.from)} to ${monthWords(hint.to)}`, hint.assumed || hint.on ? 'its unlocks' : 'your play')]) : '';
  return `<div class="play-form stack" data-pt="${id}">
    <div class="grid grid-2">
      <div class="field"><label for="${id}-on">Played on</label><input class="input" id="${id}-on" name="on" list="${id}-plats" placeholder="PlayStation 2, Game Boy, PC…" autocomplete="off"><datalist id="${id}-plats"></datalist>${onSug}</div>
      <div class="field"><label for="${id}-h">Hours, roughly <span class="dim">(optional)</span></label><input class="input" id="${id}-h" name="hours" type="number" min="0" max="99999" step="0.5" inputmode="decimal" placeholder="None: played, no hours">${hSug}</div>
    </div>
    <div class="field"><label for="${id}-when">When</label><select class="input" id="${id}-when" name="when">
      <option value="months">From a month to a month</option><option value="year">During one year</option>${release ? `<option value="release">At release (${new Date(release).getFullYear()}, the first 3 months)</option>` : ''}<option value="none">I don’t remember</option></select></div>
    <div class="grid grid-2" data-when="months"><div class="field"><label for="${id}-from">From</label><input class="input" id="${id}-from" name="from" type="month" max="${yr}-12"></div>
      <div class="field"><label for="${id}-to">To</label><input class="input" id="${id}-to" name="to" type="month" max="${yr}-12"></div></div>
    ${whenSug ? `<div data-when="months" class="play-when-sug">${whenSug}</div>` : ''}
    <div class="field" data-when="year" hidden><label for="${id}-yr">Year</label><input class="input" id="${id}-yr" name="year" type="number" min="1950" max="${yr}" placeholder="${yr - 20}"></div>
    <label class="row small" style="gap:8px"><input type="checkbox" name="separate"> Another play, not in any account’s hours (a second copy, another console)</label>
    ${hint?.assumed ? `<label class="row small" style="gap:8px"><input type="checkbox" name="keep_assumed"> Keep the ${fmtMin(hint.assumed, { short: hint.assumed >= 600 })} assumed from its achievements too: this was other play</label>` : ''}
  </div>`;
}
export function mountPlaythroughFields(el, id, refresh) {
  const f = el.querySelector(`[data-pt="${id}"]`);
  playedOnList().then((items) => { const dl = el.querySelector(`#${id}-plats`); if (dl) dl.innerHTML = items.map((x) => `<option value="${esc(x.label)}">`).join(''); });
  const sync = () => { const w = f.querySelector('[name=when]').value; f.querySelectorAll('[data-when]').forEach((x) => { x.hidden = x.dataset.when !== w; }); };
  // (typing is previewed as you go; a blur's change would preview again and move the button under the pointer)
  f.addEventListener('change', (e) => { sync(); if (e.target.matches('select, [type=checkbox]')) refresh?.(); });
  let t; f.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => refresh?.(), 350); });
  // a suggestion fills its field, is marked as chosen, and the preview follows
  f.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sug]');
    if (!b) return;
    const v = b.dataset.v;
    if (b.dataset.sug === 'months') {
      const [a, z] = v.split('|');
      f.querySelector('[name=when]').value = 'months';
      f.querySelector('[name=from]').value = a; f.querySelector('[name=to]').value = z;
      sync();
    } else f.querySelector(`[name=${b.dataset.sug === 'on' ? 'on' : 'hours'}]`).value = v;
    b.closest('.play-sugs').querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x === b));
    refresh?.();
  });
  sync();
}
export function readPlaythroughForm(el, id) {
  const f = el.querySelector(`[data-pt="${id}"]`);
  const v = (n) => f.querySelector(`[name=${n}]`).value.trim();
  const body = { platform: v('on') || 'other', separate: f.querySelector('[name=separate]').checked };
  if (f.querySelector('[name=keep_assumed]')?.checked) body.keep_assumed = true;
  const hrs = Number(v('hours'));
  if (v('hours') && Number.isFinite(hrs) && hrs > 0) body.minutes = Math.round(hrs * 60);
  const w = v('when');
  if (w === 'release') body.at_release = true;
  else if (w === 'year' && v('year')) body.year = Number(v('year'));
  else if (w === 'months') {
    const [a, b] = [v('from'), v('to') || v('from')];
    if (a) {
      const [ya, ma] = a.split('-').map(Number); const [yb, mb] = b.split('-').map(Number);
      body.first_played_at = new Date(ya, ma - 1, 1, 12).toISOString();
      body.last_played_at = new Date(Math.min(Date.now(), new Date(yb, mb, 0, 20).getTime())).toISOString();
      body.coarse = true;
    }
  }
  return body;
}

// an older console reports achievements and no playtime: a guess for one names the console it was
const NO_TIME_CONSOLE = { xbox: 'Xbox 360', psn: 'PlayStation 3' };
const monthKey = (day) => (day ? day.slice(0, 7) : null);
const monthWords = (key) => new Date(`${key}-01T12:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });

/**
 * What Vestigo already knows that helps fill in a time you played a game: the console (its copies;
 * Xbox 360 for an Xbox copy with hours assumed from achievements), the months (its unlocks, else
 * its play) and the hours (the assumed ones, IGDB's typical times). { on, from, to, hours: [[minutes, why]], assumed }.
 */
export function playthroughHints(g) {
  const es = (g.entries || []).filter((e) => !e.excluded);
  const guesses = es.filter((e) => e.account_id == null && String(e.ext_id || '').startsWith('assumed:'));
  const assumed = guesses.reduce((a, e) => a + (e.playtime_min || 0), 0);
  const copy = es.find((e) => e.account_id != null);
  const on = (guesses[0] && NO_TIME_CONSOLE[guesses[0].platform]) || (copy ? plat(copy.platform).label : null);
  const sp = g.story?.span || {};
  const from = monthKey(sp.unlock_first_day || sp.first_day);
  const to = monthKey(sp.unlock_last_day || sp.last_day) || from;
  const ttb = g.meta?.time_to_beat || {};
  const hours = [];
  if (assumed) hours.push([assumed, 'assumed from its achievements']);
  if (ttb.main) hours.push([ttb.main, 'IGDB: main story']);
  if (ttb.extra && ttb.extra !== ttb.main) hours.push([ttb.extra, 'IGDB: main + extras']);
  return { on, from, to, hours: hours.slice(0, 3), assumed };
}

/** Add a time you played this game: one sheet, its preview, Undo. Refused with the reason when an account here may already count it. */
export function playthroughSheet(g, { onDone = rerender } = {}) {
  const id = 'play';
  const hint = playthroughHints(g);
  const replaces = hint.assumed ? ` Hours you give <b>replace</b> the ${hrs(hint.assumed)} assumed from its achievements, unless you say to keep both.` : '';
  return fixSheet({
    title: `Add a time you played ${esc(g.title)}`,
    lead: `Where, when and roughly how long. It counts as a play of its own: its hours add to the game, on the dates you give.${replaces}`,
    choices: [{
      id: 'add', label: 'Add it', cta: 'Add this play',
      input: playthroughFields(id, { release: g.meta?.release_date || null, hint }),
      ready: (el) => !!el.querySelector(`#${id}-on`)?.value.trim(),
      waiting: hint.on ? `Say where you played it. Tap a suggestion to fill it in.` : 'Say where you played it.',
      mount: (el, show) => mountPlaythroughFields(el, id, show),
      request: async (dry, el) => {
        const body = readPlaythroughForm(el, id);
        const r = await fixCall(`/games/${g.id}/playthroughs`, { body })(dry);
        // what happens to the guess, said where the change is previewed
        if (!dry || !hint.assumed) return r;
        return { ...r, warn: body.minutes > 0 && !body.keep_assumed ? `The ${hrs(hint.assumed)} assumed from its achievements go: the game counts your ${hrs(body.minutes)} instead.`
          : body.minutes > 0 ? `Your ${hrs(body.minutes)} count beside the ${hrs(hint.assumed)} assumed from its achievements.` : `With no hours, the ${hrs(hint.assumed)} assumed from its achievements stay.` };
      },
    }],
    onDone,
  });
}

/** A request for a fix: with dry, a preview of it. */
export const fixCall = (path, { method = 'POST', body } = {}) => (dry) => api(`${path}${dry ? `${path.includes('?') ? '&' : '?'}dry_run=true` : ''}`, { method, body });

/** A game picker inside a choice (move a copy, merge with): search, then one game picked. */
export function gamePickInput(id, { exclude = [], q = '' } = {}) {
  return {
    input: `<div class="search">${icon('search')}<input class="input" data-gp="${id}" aria-label="Search your games" placeholder="Search your games" value="${esc(q)}" autocomplete="off"></div><div class="list fx-picks" data-gp-list="${id}" role="radiogroup" aria-label="Games"></div>`,
    ready: (el) => !!el.querySelector(`[data-gp-list="${id}"]`)?.dataset.picked,
    picked: (el) => Number(el.querySelector(`[data-gp-list="${id}"]`).dataset.picked),
    mount(el, refresh) {
      const input = el.querySelector(`[data-gp="${id}"]`);
      const list = el.querySelector(`[data-gp-list="${id}"]`);
      let t; let s = 0;
      const search = async () => {
        const my = ++s;
        const r = await api(`/games?q=${encodeURIComponent(input.value)}&limit=12&hidden=all`).catch(() => ({ items: [] }));
        if (my !== s) return;
        let items = r.items.filter((x) => !exclude.includes(x.id));
        let note = '';
        // nothing by that name: the games played lately, to pick from or to show the search works
        if (!items.length && input.value.trim()) {
          const rec = await api('/games?limit=8&sort=recent&hidden=all').catch(() => ({ items: [] }));
          if (my !== s) return;
          items = rec.items.filter((x) => !exclude.includes(x.id));
          note = `<p class="small muted" style="margin:4px 0">No other game is called “${esc(input.value.trim())}”. Played lately:</p>`;
        }
        list.innerHTML = note + items.map((x) => `<button type="button" class="item fx-pick" role="radio" aria-checked="${String(Number(list.dataset.picked) === x.id)}" data-pick="${x.id}">${cover(x)}<span class="grow"><span class="ttl ellipsis">${esc(x.title)}</span><span class="sub">${(x.platforms || []).map(platDot).join('')} ${fmtMin(x.minutes)}</span></span><span class="fx-radio" aria-hidden="true"></span></button>`).join('') || '<p class="small muted">No other games match.</p>';
      };
      input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(search, 180); });
      list.addEventListener('click', (e) => {
        const b = e.target.closest('[data-pick]'); if (!b) return;
        list.dataset.picked = b.dataset.pick;
        list.querySelectorAll('[data-pick]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
        refresh();
      });
      search();
    },
  };
}
