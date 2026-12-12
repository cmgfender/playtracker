import { esc, fmtMin, icon, api, toast, fail, modal, rerender, cover, platDot, ago, plat, navigate } from '../app.js';
import { readPlayText, playBody, playWords, originalPlayOf } from '../playtext.js';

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

const BY_HAND = new Set(['log_session', 'playthrough', 'playthroughs']);
/** What a game's line says besides its hours: copies joined or left, charts, hidden. */
function gameSub(g, kind) {
  const a = g.before; const b = g.after;
  if (!a) return 'a game of its own';
  if (!b) return kind === 'delete_game' ? 'deleted, with its sessions' : kind === 'merge' ? 'joins the game above' : 'no longer a game of its own';
  const out = [];
  // play you add by hand goes to the game's "Added by hand" copy, made the first time: to you that is
  // not a second copy of the game ("Hades 2 copies (was 1)" read as duplicating it), so it isn't said
  const byHand = BY_HAND.has(kind) && b.copies === a.copies + 1;
  if (b.copies !== a.copies && !byHand) out.push(`${b.copies} cop${b.copies === 1 ? 'y' : 'ies'} (was ${a.copies})`);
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
 *  choices   [{ id, label, desc, cta, danger?, current? (what is so now: shown, not offered), input? (html), ready?(el) (false: not yet), request(dry, el): an api promise, preview?(p) (html for "What changes" from the dry run), done?(res) }]
 *            one choice: no cards, the sheet is a review of that one fix
 *  pick      the choice selected first
 *  extra     html under the choices (a link to a related fix)
 *  onDone    after a fix is made (default: re-render the page)
 */
export function fixSheet({ title, lead = '', choices, pick = null, onDone = rerender, extra = '', intro = '', autofocus = false }) {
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
    autofocus,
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
          out.innerHTML = `${p.warn ? `<p class="fx-warn">${icon('info', 'ic-inline')}${p.warn}</p>` : ''}${sel.preview ? sel.preview(p) : effectHtml(p.effect, p.kind)}`;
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
  // More than two weeks back nobody remembers single days: then a row for each week, its minutes
  // spread evenly over that week's days. The last row takes what is left either way.
  const byWeek = days.length > 14;
  const groups = byWeek ? Array.from({ length: Math.ceil(days.length / 7) }, (_, w) => days.slice(w * 7, w * 7 + 7)) : days.map((d) => [d]);
  const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
  const last = groups.length - 1;
  const label = (g, i) => (byWeek ? (g.length > 1 ? `${day(g[0].day)} – ${day(g.at(-1).day)}` : day(g[0].day)) : day(g[0].day))
    + (i === last && item.last_played_at ? ' <span class="small muted">· last played</span>' : '');
  const rows = groups.map((g, i) => `<div class="row wd-row" style="gap:10px;align-items:center;margin:6px 0">
      <label class="grow" for="${id}-${i}">${label(g, i)}</label>
      ${i === last ? `<output class="wd-rest" id="${id}-${i}" aria-live="polite">${fmtMin(sum(g, (d) => d.minutes))}</output><span class="small muted" style="min-width:5.5em">the rest</span>`
        : `<input class="input" style="width:6.5em" id="${id}-${i}" data-group="${i}" type="number" min="0" max="${sum(g, (d) => d.max)}" step="15" inputmode="numeric" value="${sum(g, (d) => d.minutes)}" aria-describedby="${id}-unit"><span class="small muted" style="min-width:5.5em">min</span>`}
    </div>`).join('');
  // a row's minutes over its days: evenly, as each day has room (the last day of the gap takes the odd ones)
  const share = (g, m, out) => {
    let left = m;
    const open = g.map((d) => d.max);
    for (let pass = 0; left > 0 && pass < 8; pass++) {
      const n = open.filter((x) => x > 0).length;
      if (!n) break;
      const each = Math.floor(left / n) || 1;
      for (let j = g.length - 1; j >= 0 && left > 0; j--) {
        if (open[j] <= 0) continue;
        const put = Math.min(open[j], each, left);
        out[g[j].day] = (out[g[j].day] || 0) + put; open[j] -= put; left -= put;
      }
    }
    for (const d of g) out[d.day] ??= 0;
    return left;
  };
  const read = (el) => {
    const out = {}; let used = 0; let over = false;
    el.querySelectorAll('[data-input="days"] input[data-group]').forEach((x) => {
      const g = groups[Number(x.dataset.group)];
      const m = Math.max(0, Math.round(Number(x.value) || 0));
      if (share(g, m, out) > 0) over = true;
      used += m;
    });
    const rest = item.minutes - used;
    if (rest >= 0 && share(groups[last], rest, out) > 0) over = true;
    return { out, rest, over };
  };
  const fits = (el) => { const { rest, over } = read(el); return rest >= 0 && !over; };
  const spreadText = days.filter((d) => d.minutes > 0).length === 1
    ? `Vestigo put it all on ${esc(day(days.find((d) => d.minutes > 0).day))}, as one sitting.`
    : 'Vestigo spread it over those days.';
  return fixSheet({
    title: `Which days did you play ${esc(item.title)}?`,
    lead: `Your ${esc(plat(item.platform).label)} account reported <b>${fmtMin(item.minutes)}</b> at once, for ${days.length} days without a sync. ${spreadText} ${byWeek ? 'Say about how much was each week if you remember.' : 'Say how much was each day if you remember.'}`,
    choices: [
      { id: 'days', label: byWeek ? 'I’ll say which weeks' : 'I’ll say which days', desc: `Minutes for each ${byWeek ? 'week' : 'day'}. The last ${byWeek ? 'week' : 'day'} gets what is left.`, cta: byWeek ? 'Save these weeks' : 'Save these days',
        input: `<p class="small muted" id="${id}-unit" style="margin:0 0 4px">Minutes played each ${byWeek ? 'week' : 'day'}</p>${rows}`,
        ready: fits, waiting: 'That is more than the platform reported, or more than those days can hold.',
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
      { id: 'keep', label: 'Leave it as it is', desc: 'Keep Vestigo’s guess and stop asking.', cta: 'Keep it', request: fixCall('/which-days', { body: { key: item.key, answer: 'keep' } }) },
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
      { id: 'beaten', label: 'Beaten', desc: `Mark ${them} Beaten: you saw the ending.`, cta: 'Mark beaten', request: call('beaten') },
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

// ---------------------------------------------------------------------------------------------
// "Say it in your words": a sentence read into plays (public/playtext.js), read back before saving
// ---------------------------------------------------------------------------------------------
let erasP = null;
const myEras = () => (erasP ||= api('/legends/eras').then((r) => r.items).catch(() => []));
// below the equator the seasons flip (summer is December to February)
const SOUTH = new Set(['AU', 'NZ', 'ZA', 'AR', 'BR', 'CL', 'UY', 'PY', 'BO', 'PE', 'ID', 'NA', 'BW', 'ZW', 'MZ', 'MG', 'FJ']);
const southern = () => { try { return SOUTH.has(new Intl.Locale(navigator.language).maximize().region); } catch { return false; } };
// "21:30" as the clock here says it: 9:30 PM
const timeWords = (hm) => { const [h, m] = hm.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: m ? '2-digit' : undefined }); };
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// what you can say, grouped: a tap adds the words to the box
const SAY_HELP = [
  ['Where', ['on N64', 'on my brother’s PS2', 'on the Xbox 360 version']],
  ['When', ['at release', 'summer 1999', 'Christmas 2001', 'late 90s', 'March to June 2004', 'in college', 'a little after beating it', 'two years after it came out', 'last year']],
  ['How long', ['100 hours', 'a few hours', '2 hours a day']],
  ['How it went', ['beat it', '100%', 'gave up']],
  ['More than once', ['every summer from 1999 to 2001', 'and again in 2008 on Xbox 360']],
];
// the same for the Add play sheet (any +): today's play first, then play from long ago
const ADD_HELP = [
  ['When', ['today', 'last night', 'yesterday afternoon', 'on Saturday', '3 days ago', 'summer 1999', 'at release', 'in college']],
  ['How long', ['30 minutes', 'an hour', '2 hours', '100 hours', '2 hours a day']],
  ['Where', ['on N64', 'on Switch', 'on my brother’s PS2']],
  ['How it went', ['beat it', '100%', 'gave up']],
];
export const sayField = (id, { label = 'Say it in your words', how = 'Say where, when and roughly how long, in any order, like you’d tell a friend. Vestigo shows what it made of it below, and you can change any part before saving.', placeholder = 'at release during the summer, about 100 hours', help = SAY_HELP, quick = [] } = {}) => `<div class="field say-field">
    <label for="${id}-say">${label}</label>
    <p class="tiny muted say-how" id="${id}-say-how">${how}</p>
    <textarea class="input say-input" id="${id}-say" rows="2" maxlength="300" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(placeholder)}" aria-describedby="${id}-say-how ${id}-say-read"></textarea>
    ${quick.length ? `<div class="chips say-quick" aria-label="Quick add">${quick.map((x) => `<button type="button" class="chip" data-say-add="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : ''}
    <details class="say-help"><summary class="small">What you can say</summary>
      <div class="say-help-body">${help.map(([h, xs]) => `<div class="say-help-row"><span class="tiny muted">${h}</span><div class="chips">${xs.map((x) => `<button type="button" class="chip" data-say-add="${esc(x)}">${esc(x)}</button>`).join('')}</div></div>`).join('')}
      <p class="tiny muted">A tap adds it to what you typed. Times can be tied to the game (at release, after the sequel came out), to you (in college: an era of yours) or to your play (after beating it).</p></div>
    </details>
    <div class="say-read" id="${id}-say-read" aria-live="polite"></div>
  </div>`;
export const addSayField = (id) => sayField(id, {
  label: 'What did you play?',
  how: 'Name the game, how long and when, like you’d tell a friend: “2 hours of Hades last night”. Hours with no day are today’s. Play from long ago works too: “Banjo-Kazooie at release, summer, 100 hours”.',
  placeholder: '2 hours of Hades last night',
  help: ADD_HELP,
  quick: ['30 minutes', 'an hour', '2 hours', 'today', 'last night', 'yesterday'],
});

/** The say box of a sheet: read on every keystroke, its questions answered with a tap. */
export function mountSay(el, id, g, hint, refresh, opts = {}) {
  const box = el.querySelector(`#${id}-say`);
  // Enter saves (as the sheet's button would, once it can); Shift+Enter is a new line
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    e.preventDefault();
    const go = el.querySelector('#fx-go');
    if (go && !go.disabled) go.click();
  });
  const read = el.querySelector(`#${id}-say-read`);
  const fields = el.querySelector(`[data-say-fields="${id}"]`);
  const state = { text: '', res: null, answers: { eras: {}, anchors: {} }, made: {}, ctx: null, edits: [] };
  const help = read.innerHTML;
  // what the game adds: its release, consoles, your copy, and days of your own play that times can
  // be tied to ("a little after beating it"). No game yet (the Add play sheet): none of it.
  const gameCtx = (g, hint) => {
    if (!g) return { release: null, releasedOn: [], copyOn: null, copies: [], anchors: {} };
    const sp = g.story?.span || {};
    const done = ['beaten', 'completed'].includes(g.status);
    const lastDay = sp.last_day || sp.unlock_last_day || null;
    // the consoles your accounts track it on: a day of play on one of them is a session; on another, a play of its own
    const copies = [...new Set((g.entries || []).filter((e) => e.account_id != null && !e.excluded).map((e) => e.platform))];
    return { release: g.meta?.release_date || null, releasedOn: g.meta?.released_on || [], copyOn: hint?.on || null, copies, anchors: { first: sp.first_day || sp.unlock_first_day || null, last: lastDay, beat: done ? lastDay : null } };
  };
  let gc = gameCtx(g, hint);
  const ctx = () => ({ ...state.ctx, ...gc, ...(opts.ctx || {}), today: todayKey(), answers: state.answers });
  Promise.all([playedOnList(), myEras()]).then(([platforms, eras]) => {
    state.ctx = { platforms, eras, south: southern() };
    if (state.text) render(true);
  });
  const chip = (attrs, text, on = false) => `<button type="button" class="chip${on ? ' on' : ''}" ${attrs}>${esc(text)}</button>`;
  const hl = (text, marks) => {
    let at = 0; let out = '';
    for (const m of marks) { if (m.start < at) continue; out += esc(text.slice(at, m.start)) + `<mark class="say-${m.kind}">${esc(text.slice(m.start, m.end))}</mark>`; at = m.end; }
    return out + esc(text.slice(at));
  };
  const GUESS = { only: 'the only console it came out on', launch: 'the only console it was out on then', copy: 'your copy’s console', before: 'as in the play before', vague: 'a rough number for what you said', answer: 'your answer' };
  function render(again) {
    state.text = box.value;
    if (!state.text.trim()) { state.res = null; read.innerHTML = help; return; }
    if (!state.ctx) { read.innerHTML = '<p class="tiny muted pulse">Reading…</p>'; return; }
    // a part read before the sentence (the game it names): blanked out, so its words are not read as when or where
    const pre = opts.pre?.(state.text) || { text: state.text, marks: [] };
    const r = (state.res = readPlayText(pre.text, ctx()));
    if (pre.marks.length) { r.marks = [...pre.marks, ...r.marks].sort((a, b) => a.start - b.start); r.unused = r.unused.filter((x) => !pre.marks.some((m) => state.text.slice(m.start, m.end).toLowerCase().includes(x.toLowerCase()))); }
    // read again for the same words (an answer, the game found): your changes to the fields stay
    if (state.editsFor !== state.text) { state.edits = []; state.editsFor = state.text; }
    if (!r.marks.length) { read.innerHTML = `<p class="small muted">Vestigo didn’t catch ${opts.nothing || 'a console, a time or hours in that. Try “on N64 in summer 1998, 30 hours”, or fill in the fields below.'}</p>`; return; }
    // Vestigo's reading, as fields you can change (a guess is marked; your change wins)
    const dayIn = (v) => (v ? `${v}` : '');
    const plays = r.plays.map((p0, i) => {
      const p = state.edits[i] ? playOf(i) : p0; // your changes, kept when it is read again
      const w = playWords(p);
      const tag = (by) => (by && by !== 'said' ? ` <span class="say-tag" title="${esc(GUESS[by] || 'a guess')}">guess</span>` : '');
      const f = (name, label, input, by) => `<label class="say-f${by && by !== 'said' ? ' guess' : ''}"><span class="tiny muted">${label}${tag(by)}</span>${input}</label>`;
      if (p.session) {
        return `<li class="say-play say-session" data-i="${i}">
        <div class="say-grid">
          ${f('from', 'Day', `<input class="input" data-f="from" type="date" value="${dayIn(p.from)}" max="${todayKey()}">`)}
          ${f('hours', 'Hours', `<input class="input" data-f="hours" type="number" min="0.1" max="24" step="0.25" inputmode="decimal" value="${Math.round((p.minutes / 60) * 100) / 100}">`, p.minutes_by)}
        </div>
        <div class="say-meta tiny muted"><span>A session${p.end_at ? `, ending ${p.end_at === 'now' ? 'now' : `around ${esc(timeWords(p.end_at))}`}` : ''}</span>${p.status ? `<span class="badge">${esc({ beaten: 'Beaten', completed: 'Completed', dropped: 'Dropped' }[p.status] || p.status)}</span>` : ''}</div>
      </li>`;
      }
      return `<li class="say-play" data-i="${i}">
        <div class="say-grid">
          ${f('on', 'Played on', `<input class="input" data-f="on" list="${id}-plats" value="${esc(p.on?.label || '')}" placeholder="Where?" autocomplete="off">`, p.on?.by)}
          ${f('from', 'From', `<input class="input" data-f="from" type="date" value="${dayIn(p.from)}" max="${todayKey()}">`)}
          ${f('to', 'To', `<input class="input" data-f="to" type="date" value="${dayIn(p.to)}" max="${todayKey()}">`)}
          ${f('hours', 'Hours', `<input class="input" data-f="hours" type="number" min="0" max="99999" step="0.5" inputmode="decimal" value="${p.minutes != null ? Math.round((p.minutes / 60) * 10) / 10 : ''}" placeholder="None">`, p.minutes_by)}
        </div>
        <div class="say-meta tiny muted">${w.perDay && w.perDay >= 0.1 ? `<span data-perday>About ${w.perDay} hours a day</span>` : '<span data-perday></span>'}${p.status ? `<span class="badge">${esc({ beaten: 'Beaten', completed: 'Completed', dropped: 'Dropped' }[p.status] || p.status)}</span>` : ''}${p.separate ? '<span class="badge">Another play</span>' : ''}</div>
      </li>`;
    }).join('');
    const why = r.plays.flatMap((p) => p.why);
    const asks = r.asks.map((a) => {
      if (a.kind === 'on') return `<div class="say-ask"><span class="small">Where did you play it?</span><div class="chips">${a.options.map((o) => chip(`data-say-on="${esc(o)}"`, o)).join('')}</div>${a.options.length ? '' : '<span class="tiny muted">Add “on” and the console to what you typed, like “on PS2”.</span>'}</div>`;
      if (a.kind === 'year') return `<div class="say-ask"><span class="small">Which ${esc(a.words)}?</span><div class="chips">${a.options.map((y) => chip(`data-say-year="${y}"`, a.words === 'winter' ? `${y}–${String(y + 1).slice(2)}` : String(y))).join('')}</div><span class="tiny muted">Or add the year to what you typed.</span></div>`;
      if (a.kind === 'days') return `<div class="say-ask"><span class="small">${a.n} days: of play, or on the calendar?</span><div class="chips">${chip('data-say-days="play"', `${a.n} days of play (${a.n * 24} hours)`)}${chip('data-say-days="span"', `Over ${a.n} days`)}</div></div>`;
      if (a.kind === 'era') return `<div class="say-ask"><span class="small">When was ${esc(a.name.toLowerCase())}? <span class="muted">Saved as an era of yours, for next time.</span></span><div class="row" style="gap:8px;align-items:center"><input class="input say-era" data-era="${esc(a.name)}" data-end="0" type="number" inputmode="numeric" min="1950" max="${new Date().getFullYear()}" placeholder="From (year)" aria-label="${esc(a.name)} began (year)" style="width:9em"><span class="muted">to</span><input class="input say-era" data-era="${esc(a.name)}" data-end="1" type="number" inputmode="numeric" min="1950" max="${new Date().getFullYear()}" placeholder="To (year)" aria-label="${esc(a.name)} ended (year)" style="width:9em"></div></div>`;
      if (a.kind === 'release_year') return `<div class="say-ask"><span class="small">When did it come out on ${esc(a.on)}? <span class="muted">Vestigo’s date is for another version of it.</span></span><div class="chips">${a.options.map((y) => chip(`data-say-relyear="${y}"`, String(y))).join('')}</div><span class="tiny muted">Or add the year to what you typed, like “in 1998”.</span></div>`;
      if (a.kind === 'release') return '<p class="small muted">Vestigo doesn’t know when this game came out. Say a year instead, like “in 1998”.</p>';
      if (a.kind === 'anchor') return `<div class="say-ask"><label class="small" for="${id}-anchor-${a.anchor}">${esc(a.words)}</label><input class="input say-anchor" id="${id}-anchor-${a.anchor}" data-anchor="${a.anchor}" type="month" max="${todayKey().slice(0, 7)}" style="width:12em"><span class="tiny muted">Or say it, like “a little after beating it in 1999”.</span></div>`;
      return '';
    }).join('');
    // a guessed console can be changed with a tap
    const guessed = r.plays.find((p) => p.on && p.on.by !== 'said' && p.on.by !== 'answer' && p.on.by !== 'before');
    const others = guessed ? [...new Set((g?.meta?.released_on || []).concat(hint?.on ? [hint.on] : []))].filter((x) => x && x !== guessed.on.label) : [];
    const swap = guessed && others.length ? `<div class="say-ask"><span class="tiny muted">Not on ${esc(guessed.on.label)}?</span><div class="chips">${others.slice(0, 6).map((o) => chip(`data-say-on="${esc(o)}"`, o)).join('')}</div></div>` : '';
    read.innerHTML = `<p class="say-echo small">${hl(state.text, r.marks)}</p>
      ${r.plays.length ? `<ul class="say-plays${r.plays.length > 1 ? ' many' : ''}">${plays}</ul>` : ''}
      ${why.length ? `<p class="tiny muted">${why.map(esc).join('. ')}.</p>` : ''}
      ${r.unused.length ? `<p class="tiny muted">Didn’t use: ${r.unused.map((x) => `“${esc(x)}”`).join(', ')}</p>` : ''}
      ${r.warn.map((x) => `<p class="fx-warn small">${icon('info', 'ic-inline')}${esc(x)}</p>`).join('')}${asks}${swap}`;
    if (again) refresh?.();
  }
  let t;
  box.addEventListener('input', () => {
    // a new sentence: old answers no longer apply (an era you gave stays)
    state.answers = { eras: state.answers.eras, anchors: state.answers.anchors };
    state.editsFor = null; // a new sentence: your changes to the last reading go
    if (box.value.trim() && fields?.open) fields.open = false;
    render(false);
    clearTimeout(t); t = setTimeout(() => refresh?.(), 350);
  });
  read.addEventListener('click', (e) => {
    const b = e.target.closest('[data-say-on],[data-say-year],[data-say-days],[data-say-relyear]');
    if (!b) return;
    if (b.dataset.sayRelyear) state.answers.release_year = Number(b.dataset.sayRelyear);
    if (b.dataset.sayOn) state.answers.on = b.dataset.sayOn;
    if (b.dataset.sayYear) state.answers.year = Number(b.dataset.sayYear);
    if (b.dataset.sayDays) state.answers.days = b.dataset.sayDays;
    render(true);
  });
  box.closest('.say-field').addEventListener('click', (e) => {
    const b = e.target.closest('[data-say-add]');
    if (!b) return;
    const add = b.dataset.sayAdd.replace(/’/g, "'");
    box.value = box.value.trim() ? `${box.value.trim().replace(/[,.]$/, '')}, ${add}` : add;
    box.dispatchEvent(new Event('input'));
    box.focus();
  });
  // your changes to Vestigo's reading: kept beside it, the preview follows (the fields are not redrawn under you)
  let te;
  read.addEventListener('input', (e) => {
    const x = e.target.closest('[data-f]');
    if (!x) return;
    const i = Number(x.closest('[data-i]').dataset.i);
    (state.edits[i] ||= {})[x.dataset.f] = x.value;
    x.closest('.say-f')?.classList.remove('guess');
    x.closest('.say-f')?.querySelector('.say-tag')?.remove();
    const p = playOf(i);
    const per = x.closest('.say-play').querySelector('[data-perday]');
    if (per) per.textContent = p.from && p.to && p.minutes ? `About ${Math.round((p.minutes / 60 / ((Date.parse(p.to) - Date.parse(p.from)) / 86400000 + 1)) * 10) / 10} hours a day` : '';
    clearTimeout(te); te = setTimeout(() => refresh?.(), 350);
  });
  read.addEventListener('change', (e) => {
    const an = e.target.closest('.say-anchor');
    if (an) { if (/^\d{4}-\d{2}$/.test(an.value)) { state.answers.anchors[an.dataset.anchor] = an.value; render(true); } return; }
    const x = e.target.closest('.say-era');
    if (!x) return;
    const name = x.dataset.era;
    const [a, z] = [...read.querySelectorAll(`.say-era[data-era="${CSS.escape(name)}"]`)].map((i) => i.value.trim());
    // both years (a half-typed answer never redraws the fields under your fingers)
    if (/^\d{4}$/.test(a) && /^\d{4}$/.test(z) && z >= a) {
      // a school year: from September to the summer (May) it ends in; anything else, whole years
      const school = /school|college|uni/i.test(name);
      state.answers.eras[name] = { from: school ? `${a}-09-01` : `${a}-01-01`, to: school ? `${z}-05-31` : `${z}-12-31` };
      state.made[name] = true;
      render(true);
    }
  });
  // typing in the fields below: they take over from the sentence
  fields?.addEventListener('input', (e) => { if (box.value && !e.target.matches('[name=keep_assumed]')) { box.value = ''; render(false); } });
  fields?.addEventListener('click', (e) => { if (e.target.closest('[data-sug]') && box.value) { box.value = ''; render(false); } });
  /** A play as read, with your changes to it. */
  function playOf(i) {
    const p = state.res.plays[i]; const e = state.edits[i] || {};
    const q = { ...p };
    if ('on' in e) q.on = e.on.trim() ? { platform: null, label: e.on.trim(), by: 'said' } : null;
    if ('from' in e) q.from = e.from || null;
    if ('to' in e) q.to = e.to || null;
    if (q.session) { q.to = q.from; if ('from' in e && e.from !== p.from) q.end_at = null; }
    if (q.from && !q.to) q.to = q.from;
    if (q.to && !q.from) q.from = q.to;
    if ('hours' in e) { const h = Number(e.hours); q.minutes = e.hours !== '' && Number.isFinite(h) && h > 0 ? Math.round(h * 60) : null; q.minutes_by = 'said'; }
    return q;
  }
  const edited = () => state.res.plays.map((_, i) => playOf(i));
  const problem = () => {
    if (!state.res) return null;
    if (state.res.asks.length) return 'Answer the question under what you typed.';
    const ps = edited();
    if (ps.some((p) => !p.on && !p.session)) return 'Say where you played it.';
    if (ps.some((p) => p.session && (!p.from || !p.minutes))) return 'Give the day and the hours.';
    if (ps.some((p) => p.session && p.minutes > 24 * 60)) return 'A session is at most 24 hours. Give dates for longer play.';
    if (ps.some((p) => p.from && p.to && p.from > p.to)) return '“From” is after “To”.';
    if (ps.some((p) => p.to && p.to > todayKey())) return 'A time you played is play you did: no dates after today.';
    return null;
  };
  return {
    active: () => !!(state.res && state.res.marks.length),
    ready: () => !!(state.res && state.res.plays.length && !problem()),
    waiting: () => problem() || 'Say a bit more: where, when or how long.',
    /** The plays as read and changed: sessions (a day with hours) apart from plays over time. */
    split: () => { const ps = edited(); return { sessions: ps.filter((p) => p.session), plays: ps.filter((p) => !p.session) }; },
    text: () => state.text,
    /** What was read, with your changes: { plays, asks } (null before anything was). */
    result: () => (state.res ? { plays: edited(), asks: state.res.asks } : null),
    /** The words it could not place ("Hades", when no game of that name is in the library). */
    unused: () => state.res?.unused || [],
    /** Another game (the Add play sheet): read again with what it knows. */
    setGame: (g2, hint2) => { g = g2; hint = hint2 || {}; gc = gameCtx(g2, hint2); if (state.text) render(true); },
    redo: () => render(true),
    body: (keep) => {
      const ps = edited().filter((p) => !p.session).map((p) => playBody(p, state.text));
      if (keep) ps.forEach((b) => { b.keep_assumed = true; });
      return ps.length === 1 ? ps[0] : { plays: ps, said: state.text.slice(0, 300) };
    },
    warn: () => state.res?.warn.join(' ') || '',
    // eras you described here are saved as eras of yours, once, when the play is
    saveEras: async () => {
      for (const [name, e] of Object.entries(state.answers.eras)) {
        if (!state.made[name]) continue;
        await api('/legends/eras', { method: 'POST', body: { name, from: e.from, ...(e.to ? { to: e.to } : {}) } });
        delete state.made[name];
        erasP = null;
      }
    },
  };
}

/** Add a time you played this game: one sheet, its preview, Undo. Refused with the reason when an account here may already count it. */
export function playthroughSheet(g, { onDone = rerender } = {}) {
  const id = 'play';
  const hint = playthroughHints(g);
  const replaces = hint.assumed ? ` Hours you give <b>replace</b> the ${hrs(hint.assumed)} assumed from its achievements, unless you say to keep both.` : '';
  let say = null;
  const sayOn = () => say?.active();
  return fixSheet({
    title: `Add a time you played ${esc(g.title)}`,
    lead: `Where, when and roughly how long. It counts as a play of its own: its hours add to the game, on the dates you give.${replaces}`,
    choices: [{
      id: 'add', label: 'Add it', cta: 'Add this play',
      input: `${sayField(id)}<div class="say-orig-host" aria-live="polite"></div><details class="say-fields" data-say-fields="${id}" open><summary class="small">Or fill it in field by field</summary>${playthroughFields(id, { release: g.meta?.release_date || null, hint })}</details>`,
      ready: (el) => (sayOn() ? say.ready() : !!el.querySelector(`#${id}-on`)?.value.trim()),
      get waiting() { return sayOn() ? say.waiting() : hint.on ? `Say where you played it. Tap a suggestion to fill it in.` : 'Say where you played it.'; },
      mount: (el, show) => {
        mountPlaythroughFields(el, id, show);
        // play from before a remaster came out: the original's, a tap away
        const orig = el.querySelector('.say-orig-host');
        let offer = null;
        orig.addEventListener('click', (e) => {
          if (!e.target.closest('[data-say-orig]') || !offer) return;
          el.querySelector('.mh [data-close]').click();
          const x = offer; setTimeout(() => originalSheet(g, { prefill: x, onDone }), 0);
        });
        say = mountSay(el, id, g, hint, () => { offer = originalPlay(g, say); const html = originalOfferHtml(offer); if (orig.innerHTML !== html) orig.innerHTML = html; show(); }, { ctx: { sessions: false } });
        el.querySelector(`#${id}-say`).after(orig); // (right under what you typed)
      },
      request: async (dry, el) => {
        const fromSay = sayOn();
        const keep = !!el.querySelector(`[data-pt="${id}"] [name=keep_assumed]`)?.checked;
        if (fromSay && !dry) await say.saveEras();
        const body = fromSay ? say.body(keep) : readPlaythroughForm(el, id);
        const r0 = await fixCall(`/games/${g.id}/playthroughs`, { body })(dry);
        const r = fromSay && dry && say.warn() ? { ...r0, warn: esc(say.warn()) } : r0;
        if (fromSay) { const ps = body.plays || [body]; body.minutes = ps.reduce((a, x) => a + (x.minutes || 0), 0); body.keep_assumed = keep; }
        // what happens to the guess, said where the change is previewed
        if (!dry || !hint.assumed) return r;
        return { ...r, warn: (r.warn ? `${r.warn} ` : '') + (body.minutes > 0 && !body.keep_assumed ? `The ${hrs(hint.assumed)} assumed from its achievements go: the game counts your ${hrs(body.minutes)} instead.`
          : body.minutes > 0 ? `Your ${hrs(body.minutes)} count beside the ${hrs(hint.assumed)} assumed from its achievements.` : `With no hours, the ${hrs(hint.assumed)} assumed from its achievements stay.`) };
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

/**
 * "Give your games a status": a new library has none, so Playing, the backlog and what you finished
 * look empty. GET /statuses/suggestions says what the platforms already show (every achievement,
 * played lately, owned and never played); you tick what is right and they are set as one fix.
 */
const SUGGEST_GROUPS = [
  ['completed', 'Completed (100%)', 'Every achievement unlocked. Counted as finished on the day the last one unlocked.'],
  ['playing', 'Playing', 'Played in the last 3 weeks (or, from your Backlog or On hold, on several days of them).'],
  ['backlog', 'Backlog', 'Owned and never played. Not ticked, since bundles and free games land here too: tick the ones you mean to play.'],
];
export function statusSuggestSheet(data, { onDone = rerender } = {}) {
  const id = 'ss';
  const items = data.items || [];
  const group = ([k, label, about]) => {
    const xs = items.filter((x) => x.status === k);
    if (!xs.length) return '';
    // the backlog starts unticked: "owned, never played" is also every bundle and free game
    const on = k !== 'backlog' ? ' checked data-def="1"' : '';
    return `<fieldset class="ss-group" data-group="${k}"><legend class="row" style="gap:8px;width:100%"><label class="row grow" style="gap:8px"><input type="checkbox" data-all="${k}"${on ? ' checked' : ''}> <b>${label}</b> <span class="small muted">${xs.length}</span></label></legend>
      <p class="tiny muted" style="margin:0 0 6px">${about}</p>
      <ul class="fx-list ss-list">${xs.map((x) => `<li class="fx-li"><label class="row grow" style="gap:10px;align-items:center"><input type="checkbox" data-game="${x.game_id}" data-status="${k}"${on}>${cover({ title: x.title, cover_url: x.cover_url }, '', 'width:28px;')}<span class="grow"><b>${esc(x.title)}</b> <span class="small muted">${esc(x.why)}</span></span></label></li>`).join('')}</ul></fieldset>`;
  };
  // turned down (not suggested again): one you unticked, or ticked and then unticked; a backlog
  // game you never touched is only left as it is
  const pairs = (el, on) => [...el.querySelectorAll(`input[data-game]${on ? ':checked' : ':not(:checked)'}`)]
    .filter((x) => on || x.dataset.def || x.dataset.touched).map((x) => ({ game_id: Number(x.dataset.game), status: x.dataset.status }));
  const picked = (el) => pairs(el, true);
  return fixSheet({
    title: items.length === 1 ? `Give ${esc(items[0].title)} a status` : `Give ${items.length} games a status`,
    lead: 'Your platforms already say this much. Untick anything that is wrong and it is not suggested again. Nothing changes until you save, and it can be undone from Recent fixes.',
    choices: [{
      id, label: '', cta: 'Set statuses',
      input: SUGGEST_GROUPS.map(group).join(''),
      ready: (el) => picked(el).length > 0 || pairs(el, false).length > 0,
      waiting: 'Tick the games to set.',
      mount(el, refresh) {
        const box = el.querySelector(`[data-input="${id}"]`) || el;
        box.addEventListener('change', (e) => {
          const all = e.target.closest('[data-all]');
          if (all) box.querySelectorAll(`input[data-status="${all.dataset.all}"]`).forEach((x) => { x.checked = all.checked; x.dataset.touched = '1'; });
          else if (e.target.matches('[data-game]')) {
            e.target.dataset.touched = '1';
            const k = e.target.dataset.status;
            const xs = [...box.querySelectorAll(`input[data-status="${k}"]`)];
            const head = box.querySelector(`[data-all="${k}"]`);
            head.checked = xs.every((x) => x.checked);
            head.indeterminate = !head.checked && xs.some((x) => x.checked);
          }
          refresh?.();
        });
      },
      request: (dry, el) => fixCall('/statuses/suggestions/apply', { body: { items: picked(el), skip: pairs(el, false) } })(dry),
      // (the hours never change here: the label says what does)
      // (the sheet's footer already says it can be undone)
      preview: (p) => `<p class="small" style="margin:0">${esc(p.label)}.</p><p class="small muted" style="margin:6px 0 0">Nothing in your hours changes.</p>`,
    }],
    onDone,
  });
}

// ---------------------------------------------------------------------------------------------
// "I played the original": a remake's or remaster's original, played back then
// ---------------------------------------------------------------------------------------------
const KIND_NOUN = { remake: 'remake', remaster: 'remaster', rerelease: 're-release' };
// IGDB's short platform names, as a play names them
const IGDB_ON = { PS1: 'PlayStation', PS: 'PlayStation', PSX: 'PlayStation', PS2: 'PlayStation 2', PS3: 'PlayStation 3', PS4: 'PlayStation 4', PS5: 'PlayStation 5', X360: 'Xbox 360', XONE: 'Xbox One', XBOX: 'Xbox',
  N64: 'Nintendo 64', NGC: 'GameCube', GC: 'GameCube', Wii: 'Wii', WiiU: 'Wii U', NES: 'NES', SNES: 'Super Nintendo', GB: 'Game Boy', GBC: 'Game Boy Color', GBA: 'Game Boy Advance', NDS: 'Nintendo DS', DS: 'Nintendo DS', '3DS': 'Nintendo 3DS',
  PSP: 'PSP', Vita: 'PS Vita', PC: 'PC', DC: 'Dreamcast', Saturn: 'Saturn', SAT: 'Saturn', Genesis: 'Genesis', 'Genesis/Megadrive': 'Genesis', Switch: 'Switch' };
const onName = (p) => IGDB_ON[p] || IGDB_ON[String(p).replace(/\s+/g, '')] || p;
const bareTitle = (t) => String(t).toLowerCase().replace(/\s*\((?:19|20)\d{2}\)$/, '').replace(/[^a-z0-9]+/g, '');

/** The consoles the original came out on, by IGDB (only where IGDB is set up): [] when not known. */
async function originalConsoles(o) {
  const ig = await api('/igdb/status').catch(() => null);
  if (!ig?.configured) return [];
  const hits = await api(`/igdb/search?q=${encodeURIComponent(o.title)}`).catch(() => []);
  const hit = (hits || []).find((h) => bareTitle(h.name) === bareTitle(o.title) && (!o.year || !h.year || h.year === o.year))
    || (hits || []).find((h) => h.year && o.year && h.year === o.year);
  return [...new Set((hit?.platforms || []).map(onName))].filter((x) => x !== 'PC' || (hit?.platforms || []).length === 1).slice(0, 6);
}

/**
 * "Did you play the 2008 original?": on a remake, remaster or re-release (g.franchise.version_of one
 * original, not yours). One sheet: where (IGDB's consoles for it, a tap), when (at release, the
 * default), roughly how long and how it went. It adds the original as its own game, with that play.
 * prefill: { on, minutes, year, status } (what was typed into Add play)
 */
export function originalSheet(g, { prefill = {}, onDone = rerender } = {}) {
  const fr = g.franchise || {};
  const o = fr.version_of?.[0];
  if (!o) return null;
  const id = 'og';
  const yr = o.year;
  const kind = KIND_NOUN[fr.kind] || 'version';
  const ttb = g.meta?.time_to_beat || {};
  const hourSugs = [[ttb.main, 'main story'], [ttb.extra !== ttb.main ? ttb.extra : null, 'with extras']].filter(([m]) => m);
  const now = new Date().getFullYear();
  const chip = (attrs, text, on = false, why = '') => `<button type="button" class="chip${on ? ' on' : ''}" ${attrs}>${esc(text)}${why ? ` <span class="dim">${esc(why)}</span>` : ''}</button>`;
  const whenNow = prefill.from ? 'dates' : prefill.year && prefill.year !== yr ? 'year' : 'release';
  const saidWords = prefill.from ? (monthKey(prefill.from) === monthKey(prefill.to) ? monthWords(monthKey(prefill.from)) : `${monthWords(monthKey(prefill.from))} to ${monthWords(monthKey(prefill.to))}`) : '';
  const statusNow = prefill.status || '';
  return fixSheet({
    title: `Played ${esc(o.title)}${yr ? ` back in ${yr}` : ''}?`,
    lead: `${yr ? `The original came out in <b>${yr}</b>. ` : ''}Say where you played it and Vestigo adds it as a game of its own, beside this ${fr.year ? `${fr.year} ` : ''}${kind}. The ${fmtMin(g.minutes || 0, { short: (g.minutes || 0) >= 600 })} you played here stay here.`,
    choices: [{
      id: 'yes', label: '', cta: yr ? `Add the ${yr} original` : 'Add the original',
      input: `<div class="stack og-form" data-og>
        <div class="field"><label for="${id}-on">Played on</label>
          <div class="chips og-ons" data-og-ons><span class="tiny muted pulse">Looking up its consoles…</span></div>
          <input class="input" id="${id}-on" name="on" list="${id}-plats" placeholder="PlayStation 3, Xbox 360, PC…" autocomplete="off" value="${esc(prefill.on || '')}"><datalist id="${id}-plats"></datalist></div>
        <div class="field"><span class="label">When</span><div class="chips" role="radiogroup" aria-label="When">
          ${prefill.from ? chip(`data-og-when="dates" role="radio" aria-checked="true"`, `${saidWords}, as you said`, true) : ''}
          ${yr ? chip(`data-og-when="release" role="radio" aria-checked="${whenNow === 'release'}"`, `When it came out (${yr})`, whenNow === 'release') : ''}
          ${chip(`data-og-when="year" role="radio" aria-checked="${whenNow === 'year' || !yr}"`, 'Another year', whenNow === 'year' || !yr)}
          ${chip(`data-og-when="none" role="radio" aria-checked="false"`, 'I don’t remember')}</div>
          <input class="input" name="year" type="number" inputmode="numeric" min="${yr || 1950}" max="${now}" placeholder="${yr ? yr + 2 : now - 15}" aria-label="Year you played it" value="${prefill.year && prefill.year !== yr ? prefill.year : ''}" style="width:9em;margin-top:8px" ${whenNow === 'year' || !yr ? '' : 'hidden'}></div>
        <div class="field"><label for="${id}-h">Hours, roughly <span class="dim">(optional)</span></label>
          <input class="input" id="${id}-h" name="hours" type="number" min="0" max="99999" step="0.5" inputmode="decimal" placeholder="None: played, no hours" value="${prefill.minutes ? Math.round((prefill.minutes / 60) * 2) / 2 : ''}" style="width:12em">
          ${hourSugs.length ? `<div class="chips play-sugs">${hourSugs.map(([m, why]) => chip(`data-og-hours="${Math.round((m / 60) * 2) / 2}"`, fmtMin(m, { short: m >= 600 }), false, `typical, ${why}`)).join('')}</div>` : ''}</div>
        <div class="field"><span class="label">How it went <span class="dim">(optional)</span></span><div class="chips" role="radiogroup" aria-label="How it went">
          ${[['beaten', 'Finished it'], ['completed', '100%'], ['dropped', 'Didn’t finish']].map(([k, t]) => chip(`data-og-status="${k}" role="radio" aria-checked="${statusNow === k}"`, t, statusNow === k)).join('')}</div></div>
      </div>`,
      ready: (el) => !!el.querySelector(`#${id}-on`).value.trim() && (el.querySelector('[data-og-when].on')?.dataset.ogWhen !== 'year' || !!el.querySelector('[name=year]').value),
      waiting: 'Say where you played it: tap a console above, or type it.',
      mount(el, show) {
        const f = el.querySelector('[data-og]');
        const on = el.querySelector(`#${id}-on`);
        el.querySelector('[data-og-no]')?.addEventListener('click', () => { el.querySelector('[data-close]')?.click(); originalNo(g.id, onDone); });
        playedOnList().then((items) => { const dl = el.querySelector(`#${id}-plats`); if (dl) dl.innerHTML = items.map((x) => `<option value="${esc(x.label)}">`).join(''); });
        // its consoles, a tap away; the only one it came out on is filled in (you can change it)
        originalConsoles(o).then((xs) => {
          const box = el.querySelector('[data-og-ons]');
          if (!box) return;
          if (!xs.length) { box.remove(); return; }
          if (xs.length === 1 && !on.value) { on.value = xs[0]; show(); }
          box.innerHTML = xs.map((x) => chip(`data-og-on="${esc(x)}"`, x, on.value === x)).join('');
        });
        const pickIn = (sel, b) => f.querySelectorAll(sel).forEach((x) => { x.classList.toggle('on', x === b); if (x.hasAttribute('role')) x.setAttribute('aria-checked', String(x === b)); });
        f.addEventListener('click', (e) => {
          const b = e.target.closest('button.chip');
          if (!b) return;
          if (b.dataset.ogOn) { on.value = b.dataset.ogOn; pickIn('[data-og-on]', b); }
          if (b.dataset.ogWhen) { pickIn('[data-og-when]', b); const y = f.querySelector('[name=year]'); y.hidden = b.dataset.ogWhen !== 'year'; if (!y.hidden) y.focus(); }
          if (b.dataset.ogHours) { f.querySelector('[name=hours]').value = b.dataset.ogHours; pickIn('[data-og-hours]', b); }
          // (a second tap on how it went takes it back: it is optional)
          if (b.dataset.ogStatus) { const off = b.classList.contains('on'); pickIn('[data-og-status]', off ? null : b); }
          show();
        });
        let t; f.addEventListener('input', (e) => {
          if (e.target === on) f.querySelectorAll('[data-og-on]').forEach((x) => x.classList.toggle('on', x.dataset.ogOn === on.value));
          clearTimeout(t); t = setTimeout(show, 350);
        });
      },
      request: (dry, el) => {
        const f = el.querySelector('[data-og]');
        const when = f.querySelector('[data-og-when].on')?.dataset.ogWhen || (yr ? 'release' : 'year');
        const body = { platform: f.querySelector('[name=on]').value.trim(), when };
        if (when === 'year') body.year = Number(f.querySelector('[name=year]').value);
        if (when === 'dates') { body.first_played_at = new Date(`${prefill.from}T12:00`).toISOString(); body.last_played_at = new Date(`${prefill.to}T20:00`).toISOString(); }
        const h = Number(f.querySelector('[name=hours]').value);
        if (h > 0) body.minutes = Math.round(h * 60);
        const st = f.querySelector('[data-og-status].on')?.dataset.ogStatus;
        if (st) body.status = st;
        return fixCall(`/games/${g.id}/original`, { body })(dry);
      },
      done: (res) => {
        onDone(res);
        // where it went: the original's own page, a tap away
        toast(`${res.title} is in your library`, { action: { label: 'Open it', run: () => navigate(`/game/${res.game_id}`) } });
      },
    }],
    extra: `<p class="small muted og-no"><button type="button" class="link linkbtn" data-og-no>I didn’t play the original</button> <span class="dim">· not asked again in Fix my library</span></p>`,
    onDone,
  });
}

/** "No, I didn't play the original": one call, undoable. */
export async function originalNo(gameId, onDone = rerender) {
  try { const r = await api(`/games/${gameId}/original`, { method: 'POST', body: { answer: 'no' } }); changeToast(r.change, onDone, 'Won’t ask again'); onDone(r); } catch (e) { fail(e); }
}

/** A play typed on a remake's or remaster's page that is really the original's (playtext.js originalPlayOf), or null. */
export const originalPlay = (g, say) => originalPlayOf(g?.franchise, say?.result?.());
/** The offer under what you typed: "That's before this 2026 re-release came out. Played the 2008 original?" */
export const originalOfferHtml = (x) => {
  if (!x) return '';
  const yr = x.original.year ? `${x.original.year} ` : '';
  const what = x.all ? `That sounds like the ${yr}original: this version came out in ${x.version_year}.`
    : `The ${x.on ? `${esc(x.on)} ` : ''}play sounds like the ${yr}original (this version came out in ${x.version_year}). Add it there, then add the rest here.`;
  return `<div class="say-orig" role="status">${icon('history', 'ic-inline')}<span class="grow">${what}</span><button type="button" class="btn sm primary" data-say-orig>Put it on the ${yr}original</button></div>`;
};
