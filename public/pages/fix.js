import { esc, icon, api, toast, fail, modal, rerender, cover, ago, plat, navigate, gameIdentity, releaseHint } from '../app.js';
import { dayWords, exactPlaytime, hoursADay, readMonth, readPlayText, playBody, playWords } from '../playtext.js';
import { BRAND } from '../brand.js';

// =====================================================================
// One way to fix anything. Every correction (a copy counted twice, two games that are one, a wrong
// session, dates, a name, a delete) opens the same sheet: a plain question, the choices as cards
// that each say what they do, and "What changes": the hours before and after, read from the
// server's preview (dry_run) of exactly that fix. The button names the fix. Once made, a toast can
// take it back, and so can Recent fixes, later; an undo can be undone too.
// =====================================================================

export const playSource = e => esc(e.account_name || e.meta?.played_on || e.platform_label || plat(e.platform).label);

// A game can contain several plays of the same title on one system. Label
// each with its own saved release. The game's years describe the set.
export function playLabels(g) {
  const groups=new Map(), labels=new Map();
  for (const e of g.entries) {
    const release=e.meta?.release;
    const hint=Number.isInteger(release?.year) ? release.year+' release' :
      release ? 'Original release' : g.entries.length===1 ? releaseHint(g) : '';
    const label=playSource(e)+(hint ? ' · '+esc(hint) : '');
    if (!groups.has(label)) groups.set(label,[]);
    groups.get(label).push(e.id);
  }
  // Assign numbers by saved ID so changing the hours cannot swap them.
  for (const [label,ids] of groups) {
    ids.sort((a,b)=>a-b).forEach((id,i)=>labels.set(id,ids.length>1 ? label+' · Copy '+(i+1) : label));
  }
  return e=>labels.get(e.id) || playSource(e);
}

// Only the response actually displayed by fixSheet may authorize a save.
export function correction(build, cta, fields = {}) {
  let preview;
  return { id: 'correct', cta, ...fields,
    preview(p) {
      const { total, games } = p?.effect || {};
      if (p?.dry_run !== true || p.kind !== 'librarian' || !p.version ||
          !Number.isFinite(total?.before) || !Number.isFinite(total?.after) ||
          !Array.isArray(games) || !games.length || !games.every(g =>
            g && typeof g.title === 'string' && (g.before || g.after) &&
            [g.before,g.after].every(side => side === null || Number.isFinite(side?.minutes))))
        throw new Error('Couldn’t check the new totals. Try the preview again.');
      preview = p;
      return effectHtml(p.effect, p.kind);
    },
    request(dry, el) {
      const actions = build(el);
      if (dry) return api('/librarian/apply?dry_run=true', { method: 'POST', body: { actions } })
        .then(r => ({ ...r, actions }));
      if (!preview?.version || JSON.stringify(actions) !== JSON.stringify(preview.actions)) throw new Error('Review the latest totals first.');
      const version=preview.version;
      return api('/librarian/apply', { method:'POST', body:{actions,version} }).then(result=>{
        if (result?.version!==version || !hasReceipt(result,'librarian')) throw new Error('Unconfirmed correction');
        return result;
      }).catch(err=>{
        if (uncertainSave(err)) err.checkCorrection=true;
        throw err;
      });
    },
  };
}

export function editPlayHours(g, e, move = false) {
  const pick = move ? gamePickInput('destination', { exclude: [g.id] }) : {};
  const minutes = el => Math.round(Number(el.querySelector('#lr-hours').value) * 60) + Number(el.querySelector('#lr-min').value);
  const value = move ? e.baseline_min : e.playtime_min;
  const unknown = !move && !value && e.kind==='playthrough';
  const fieldHelp=el=>{
    const fields=[...el.querySelectorAll('.lr-fields input')];
    for (const f of fields) {
      if (f.validity.valid) f.removeAttribute('aria-invalid');
      else f.setAttribute('aria-invalid','true');
    }
    const invalid=fields.find(f=>!f.validity.valid);
    if (invalid?.id==='lr-min') return 'Enter whole minutes from 0 to 59.';
    if (invalid?.id==='lr-hours') return 'Enter whole hours. Use 0 for less than an hour.';
    if (invalid?.id==='lr-year') return 'Enter a year from 1950 onward or leave it blank.';
    if (invalid) return 'Enter the platform you played on.';
    if (move && minutes(el)>value) return 'You can move up to '+exactPlaytime(value)+' of earlier play.';
    if (move && !minutes(el)) return 'Enter at least one minute to move.';
    if (move && !pick.ready(el)) return 'Choose the game to move this time to.';
    if (!move && minutes(el)===value) return unknown ? 'Enter hours, minutes or both.' : 'Enter a new total to compare.';
    return '';
  };
  const input = `<div class="lr-fields"><label>Hours<input class="input" id="lr-hours" type="number" inputmode="numeric" min="0" ${unknown ? 'placeholder="0"' : 'required'} value="${unknown ? '' : Math.floor(value / 60)}"></label>
    <label>Minutes<input class="input" id="lr-min" type="number" inputmode="numeric" min="0" max="59" ${unknown ? 'placeholder="0"' : 'required'} value="${unknown ? '' : value % 60}"></label></div>
    ${move ? `<div class="lr-fields"><label>Platform<input class="input" id="lr-platform" required value="${esc(e.meta?.played_on || e.platform_label || e.platform)}"></label><label>Year (optional)<input class="input" id="lr-year" type="number" inputmode="numeric" min="1950"></label></div>Move to${pick.input}` : ''}`;
  const build = el => [{ type: move ? 'transfer' : 'hours', entry: e.id, game: g.id, expected_game: expectedGame(g), expected_copy: e.copy_version, expected: e.playtime_min, minutes: minutes(el),
    ...(move ? { target: pick.picked(el), expected_target: pick.expected(), platform: el.querySelector('#lr-platform').value, year: Number(el.querySelector('#lr-year').value) || undefined } : {}) }];
  fixSheet({ onRefresh:rerender, title: move ? 'Move earlier play' : unknown ? 'How long did you play?' : 'Correct total time',
    lead: `<b>${esc(g.title)} · ${playLabels(g)(e)}</b><br>` + (move ? `Move up to ${exactPlaytime(value)} to another release. Recorded sessions stay here.` :
      unknown ? (e.meta?.kept_playing ? 'Include time after the ending.' : 'An estimate is fine.') + ' This updates the play you saved. No new session or date.' :
      e.kind==='playthrough' ? 'Enter the total for this play, including any time after the ending. Other plays stay the same.' :
      `Currently ${exactPlaytime(value)}. Enter the total you want. New play adds to it. Your recorded sessions stay as they are.`),
    choices: [correction(build, move ? 'Move play' : 'Save time', { input, mount: pick.mount,
      ready: el => !fieldHelp(el), waiting: fieldHelp })] });
}

const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '');
const hrs = (m) => exactPlaytime(Math.abs(m));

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
  if (!a) return kind === 'add_game' ? 'new in your library' : 'a game of its own';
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
export function yearsHtml(effect) {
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
    if (same) return `<p class="fx-note">${icon('check', 'ic-inline')}Your total playtime stays the same.</p>`;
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

// Both local and server writes may commit before the reply disappears. (507, a full disk: nothing was saved.)
export function uncertainSave(err) {
  return !err?.status || (err.status >= 500 && err.status !== 507) || err.status === 408;
}

export function reviewSave(el, close, button, destination, saved = 0, session = null) {
  const [where, target] = destination === 'accounts' ? ['Accounts', '/accounts']
    : destination === 'library' ? ['Library', '/library']
    : destination === 'sessions' ? ['Sessions', '/sessions'] : ['recent fixes', '/librarian/fixes'];
  const path = destination==='correction' ? verifyFixes : session ? target + '?game_id=' + encodeURIComponent(session.game_id) +
    (session.kind === 'baseline' ? '&kind=baseline' : '') : target;
  const message = destination === 'accounts' ? 'Couldn’t confirm the change. Check Accounts before trying again.'
    : destination==='correction' ? 'Couldn’t confirm the save. It may have gone through. Check recent fixes before trying again.'
    : session ? 'Couldn’t confirm your edit. Check this game’s sessions before trying again.'
    : (saved ? `Saved ${saved} ${saved === 1 ? 'change' : 'changes'}. Couldn’t confirm the rest.`
    : 'Couldn’t confirm the save.') + ` Check ${where} before adding it again.`;
  if (!el.isConnected || el.closest('.closing')) {
    toast(message, { bad:true, action:{ label:'Check', run:()=>navigate(path) } });
    return;
  }
  const body = el.querySelector('.mb');
  body.inert = false;
  for (const field of body.querySelectorAll('input, textarea, select, button')) field.disabled = true;
  const note = document.createElement('p');
  note.className = 'fx-warn';
  note.setAttribute('role', 'alert');
  note.textContent = message;
  if (destination === 'correction') {
    body.querySelector('.fx-undo')?.remove();
    const preview = body.querySelector('.fx-preview');
    preview.setAttribute('aria-label', 'Proposed change');
    preview.querySelector('h3').textContent = 'Proposed change';
    el.querySelector('.mf [data-close]').textContent = 'Close';
  }
  body.prepend(note);
  body.scrollTop = 0;
  // Replace the button so Enter cannot invoke the old submit handler.
  const check = document.createElement('button');
  check.className = 'btn primary';
  check.type = 'button';
  check.textContent = 'Check ' + where;
  check.addEventListener('click', () => { close(); navigate(path); });
  button.replaceWith(check);
  check.focus({preventScroll:true});
}

// Verify the game that was shown even if a row ID is reused.
export const expectedGame = (g) => ({ title: g.title, created_at: g.created_at ?? undefined });

function hasReceipt(result,kind) {
  return result?.ok===true && result.change?.kind===kind && Number.isSafeInteger(result.change.id) && result.change.id>0;
}

export const verifyFixes='/librarian/fixes?verify=1';
export const offersRedo = change => change.redo ?? (change.kind === 'undo');
export async function reverseChange(id) {
  const result=await api(`/changes/${id}/undo`,{method:'POST'});
  if (!hasReceipt(result,'undo')) throw new Error('Unconfirmed change');
  return result;
}

export function checkReversal(err, redo=false, done=0) {
  const uncertain = uncertainSave(err);
  if (!uncertain && !done) return false;
  const message = (done ? 'Undid ' + done + '. ' : '') +
    (uncertain ? 'Couldn’t confirm ' + (redo ? 'Redo' : 'Undo') + '.' : 'Stopped at the next change.');
  toast(message,{bad:true,ms:20000,action:{label:'Check recent fixes',run:()=>navigate(verifyFixes)}});
  return true;
}

/** The toast after a fix: what was done, and Undo (an undo offers Redo). */
export function changeToast(change, after = rerender, msg = null) {
  if (!change) return toast(msg || 'Saved');
  const text = msg || change.label;
  const redo = offersRedo(change);
  if (!change.can_undo) return toast(text);
  return toast(text, {
    action: {
      label: redo ? 'Redo' : 'Undo',
      run: async () => {
        try {
          const r = await reverseChange(change.id);
          after();
          changeToast(r.change, after, redo ? 'Done again' : `Undone${r.kept ? '. Play added since was kept' : ''}`);
        } catch (e) { if (!checkReversal(e,redo)) fail(e); }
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
        let done=0;
        try {
          for (const c of [...list].reverse()) { await reverseChange(c.id); done++; }
          toast('Undone');
          after();
        } catch (e) {
          if (done) after();
          if (!checkReversal(e,false,done)) fail(e);
        }
      },
    },
  });
}

/**
 * The fix sheet.
 *  title     the question, in plain words ("Is this copy counted twice?")
 *  lead      one or two sentences of context (html)
 *  choices   [{ id, label, desc, cta, danger?, current? (what is so now: shown, not offered), input? (html), ready?(el) (false: not yet), request(dry, el): an api promise, preview?(p) (html for "What changes" from the dry run), done?(res) }]
 *            cta may be a function: the button says what it would do as things stand
 *            one choice: no cards, the sheet is a review of that one fix
 *  pick      the choice selected first
 *  extra     html under the choices (a link to a related fix)
 *  onDone    after a fix is made (default: re-render the page)
 */
export function fixSheet({ title, lead = '', choices, pick = null, onDone = rerender, onRefresh = null, refreshLabel = 'Review latest hours', extra = '', intro = '', autofocus = false }) {
  const live = choices.filter((c) => !c.current);
  const ctaOf = (c) => (typeof c.cta === 'function' ? c.cta() : c.cta);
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
      <p class="fx-undo">${icon('undo', 'ic-inline')}<span>You can undo this right after, or later from <a class="link" href="/librarian/fixes" data-link data-close>Recent fixes</a>.</span></p>`,
    foot: `<span class="grow"></span><button class="btn" data-close>Cancel</button><button class="btn primary" id="fx-go" disabled>${sel ? esc(ctaOf(sel)) : 'Choose one'}</button>`,
    onMount(el, close) {
      const go = el.querySelector('#fx-go');
      const out = el.querySelector('.fx-body');
      let pending;
      // All fields share one pending preview. An immediate refresh (such as
      // the console list arriving) must cancel the field's timer as well.
      el.fxSchedule = (fn, delay=350) => {
        clearTimeout(pending);
        pending = setTimeout(fn,delay);
      };
      let saving = false;
      const stale = (e) => {
        if (!onRefresh || ![404, 409].includes(e.status)) return false;
        go.disabled = true;
        out.style.minHeight = '';
        out.innerHTML = `<p class="fx-warn">${esc(e.message)}</p><button type="button" class="btn sm" data-refresh-play>${esc(refreshLabel)}</button>`;
        out.querySelector('[data-refresh-play]').addEventListener('click', () => { close(); onRefresh(); });
        return true;
      };
      const show = async () => {
        clearTimeout(pending);
        if (saving || !el.isConnected) return;
        const my = ++seq;
        el.querySelectorAll('[data-choice]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.choice === sel?.id)));
        el.querySelectorAll('[data-input]').forEach((x) => { x.hidden = x.dataset.input !== sel?.id; });
        go.textContent = sel ? ctaOf(sel) : 'Choose one';
        go.className = `btn ${sel?.danger ? 'danger solid' : 'primary'}`;
        const ready = sel && (!sel.ready || sel.ready(el));
        go.disabled = !ready || !sel.open;
        if (!sel) return;
        if (sel.open) { out.innerHTML = `<p class="fx-note">${sel.openNote || 'Next, you pick the dates. You see the change there before saving it.'}</p>`; return; }
        if (!ready) { out.innerHTML = `<p class="fx-note">${typeof sel.waiting==='function' ? esc(sel.waiting(el)) : sel.waiting || 'One more step above.'}</p>`; return; }
        // (the sheet keeps its height while the preview is worked out: the button never jumps)
        out.style.minHeight = `${out.offsetHeight}px`;
        out.innerHTML = '<p class="fx-note pulse">Working it out…</p>';
        try {
          const p = await sel.request(true, el);
          if (my !== seq || !el.isConnected) return;
          out.innerHTML = `${p.warn ? `<p class="fx-warn">${icon('info', 'ic-inline')}${p.warn}</p>` : ''}${sel.preview ? sel.preview(p, el) : effectHtml(p.effect, p.kind)}`;
          out.style.minHeight = '';
          go.disabled = false;
        } catch (e) {
          if (my !== seq || !el.isConnected || stale(e)) return;
          out.style.minHeight = '';
          // an account already counts hours that may be this very play: the question and its two answers
          const twin = sel.same && e.data?.code === 'same_play_possible' && e.data.offer;
          if (twin) {
            out.innerHTML = `<p class="fx-warn">${icon('info', 'ic-inline')}${esc(twin.account_name)} already counts ${exactPlaytime(twin.minutes)} of this game from before ${BRAND.name} was watching. Were those hours this play?</p>
              <div class="fx-same"><button type="button" class="btn sm" data-same="yes">Yes, set when I played them</button><button type="button" class="btn sm" data-same="no">No, add this play too</button></div>`;
            out.querySelector('[data-same="yes"]').addEventListener('click', () => { const { same } = sel; close(); same.yes(twin.entry_id); });
            out.querySelector('[data-same="no"]').addEventListener('click', () => { sel.same.no(el); show(); });
            return;
          }
          // (refused for what it says: the same again would be refused again, so change it instead)
          const again = e.status !== 400;
          out.innerHTML = `<p class="fx-warn">${icon('info', 'ic-inline')}${esc(e.message)}</p>${again ? '<button type="button" class="btn sm" data-retry>Retry preview</button>' : ''}`;
          out.querySelector('[data-retry]')?.addEventListener('click', show);
        }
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
        const i = opts.indexOf(e.target);
        if (i < 0) return; // Nested fields own their arrow keys.
        const n = opts[(i + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : opts.length - 1)) % opts.length];
        if (n) { e.preventDefault(); n.focus(); n.click(); }
      });
      // Invalidate the last preview immediately, including during debounced input.
      el.addEventListener('input', () => {
        if (saving || sel?.open) return;
        seq++;
        go.disabled = true;
        out.querySelectorAll('[data-same]').forEach(b=>{ b.disabled=true; });
        el.fxSchedule(show,400);
      }, true);
      el.fxRefresh = show; // an input inside a choice asks for a new preview
      for (const c of choices) c.mount?.(el, show);
      go.addEventListener('click', async () => {
        if (!sel || go.disabled || saving) return;
        if (sel.open) { close(); sel.open(); return; }
        saving = true;
        el.querySelector('.mb').inert = true;
        go.setAttribute('aria-busy', 'true'); go.disabled = true;
        try {
          const res = await sel.request(false, el);
          close();
          changeToast(res.change, onDone);
          (sel.done || onDone)(res);
        } catch (e) {
          if (e.checkPlay || e.checkCorrection) {
            reviewSave(el, close, go, e.checkCorrection?'correction':'fixes', e.confirmed);
            return;
          }
          saving = false;
          el.querySelector('.mb').inert = false;
          if (stale(e)) return;
          fail(e);
          show();
        } finally { go.removeAttribute('aria-busy'); }
      });
      if (sel) show();
    },
  });
}

// Calendar dates belong to the report. Parsing these as UTC moves them
// to the previous day in some time zones.
function steamDate(d) {
  return esc(new Date(d.day + 'T12:00:00').toLocaleDateString(undefined,
    { weekday:'short', month:'short', day:'numeric', year:'numeric' }));
}

export function steamDistribution(item, first = item.days[0].minutes) {
  return `<div class="steam-distribution">${item.days.map((d,i) => {
    const amount = i ? item.minutes - first : first;
    return `<div class="steam-allocation"><div class="steam-line"><time datetime="${esc(d.day)}">${steamDate(d)}</time>
      <strong>${exactPlaytime(amount)}</strong></div>
      <div class="steam-track" aria-hidden="true"><i style="width:${100 * amount / item.minutes}%"></i></div></div>`;
  }).join('')}</div>`;
}

// Use the same units, day labels and input constraints for daily and longer reports.
function durationFields(date, minutes, max, errorId) {
  const field = (unit,limit,value) => `<label>${unit}
    <input class="input" type="number" inputmode="numeric" required min="0" max="${limit}" step="1"
      aria-label="${unit} on ${date}" aria-describedby="${errorId}" value="${value}"></label>`;
  return `<div class="duration-fields">${field('Hours',Math.floor(max/60),Math.floor(minutes/60))}
    ${field('Minutes',59,minutes%60)}</div>`;
}

/** Reconcile one Steam report without asking for an imaginary clock time. */
export function steamDaysSheet(item, onDone) {
  const { days, minutes:total } = item;
  const [a,b] = days;
  const reopened = item.parts === 1 && b.minutes > 0 && a.minutes > 0 && a.max >= total;
  const half = Math.floor(total / 2);
  const even = half >= 1 && half <= a.max && total - half <= b.max;
  const card = (d,i) => {
    const date = steamDate(d);
    return `<div class="steam-day" data-day="${i}">
      <div class="steam-line"><strong>${date}</strong>${d.max >= total
        ? `<button class="btn" type="button" data-first="${i ? 0 : total}" aria-label="All here on ${date}">All here</button>`
        : `<span class="muted">Up to ${exactPlaytime(d.max)} between checks</span>`}</div>
      ${durationFields(date,d.minutes,Math.min(d.max,total),'steam-error')}</div>`;
  };
  let first = a.minutes;
  const choice = {
    id:'days', cta:'Save days',
    input:`<div class="steam-edit">${days.map(card).join('')}
      <div class="steam-line">${even ? `<button class="btn" type="button" data-first="${half}">Split evenly</button>` : ''}
        <button class="btn" type="button" data-first="${a.minutes}">Reset estimate</button></div>
      <div id="steam-error" role="alert"></div></div>`,
    mount(el,refresh) {
      const editor = el.querySelector('.steam-edit');
      const fields = days.map((_,i) => [...editor.querySelectorAll(`[data-day="${i}"] input`)]);
      const set = (i,n) => {
        fields[i][0].value = Math.floor(n / 60);
        fields[i][1].value = n % 60;
      };
      // Never round, clamp or save a previous value while a field is incomplete.
      function balance(i) {
        const [h,m] = fields[i];
        const amount = h.valueAsNumber * 60 + m.valueAsNumber;
        const max = Math.min(days[i].max,total);
        const min = Math.max(0,total - days[1-i].max);
        const error = !Number.isInteger(h.valueAsNumber) || h.valueAsNumber < 0 ? 'Enter whole hours, starting at 0.'
          : !Number.isInteger(m.valueAsNumber) || m.valueAsNumber < 0 || m.valueAsNumber > 59 ? 'Enter minutes from 0 to 59.'
          : amount > max ? `Up to ${exactPlaytime(max)} fits on this day.`
          : amount < min ? `Keep at least ${exactPlaytime(min)} here. The rest won’t fit on the other day.` : '';
        editor.querySelector('#steam-error').textContent = error;
        fields.flat().forEach(f => f.removeAttribute('aria-invalid'));
        if (error) {
          first = null;
          const invalid = fields[i].filter(f => !f.validity.valid);
          for (const f of invalid.length ? invalid : fields[i]) f.setAttribute('aria-invalid','true');
          return;
        }
        first = i ? total - amount : amount;
        set(1-i,total - amount);
      }
      editor.addEventListener('input',e => {
        balance(Number(e.target.closest('[data-day]').dataset.day));
        el.querySelector('.fx-body').replaceChildren();
      });
      editor.querySelectorAll('[data-first]').forEach(btn => btn.addEventListener('click',() => {
        set(0,Number(btn.dataset.first));
        balance(0);
        refresh();
      }));
      balance(0);
    },
    ready:() => first !== null,
    waiting:'Check the highlighted time above.',
    request:dry => fixCall('/which-days', { body:{ key:item.key, days:{ [a.day]:first, [b.day]:total-first } } })(dry),
    preview:() => `${steamDistribution(item,first)}<p class="fx-note">Your total stays at ${exactPlaytime(total)}. Only the dates are saved.</p>`
  };
  return fixSheet({ title:'Which days did you play?',
    lead:`Steam counted <b>${exactPlaytime(total)}</b> for <b>${esc(item.title)}</b>. ${reopened ? 'Finished before midnight? Choose “All here” on the first day.' : 'Change either day and the other adjusts.'} ${item.parts > 1 ? 'Both entries will update together.' : ''}`,
    choices:[choice], onDone });
}

/** Multi-day gaps. The final date takes the remainder unless another is chosen. */
export function whichDaysSheet(item, { onDone = rerender } = {}) {
  const { days, minutes:total } = item;
  const byWeek = days.length > 14;
  const groups = byWeek ? Array.from({ length: Math.ceil(days.length / 7) }, (_, w) => days.slice(w * 7, w * 7 + 7)) : days.map(d=>[d]);
  const unit = byWeek ? 'week' : 'day';
  const sum = (g,key) => g.reduce((n,d)=>n+d[key],0);
  const caps = groups.map(g=>Math.min(total,sum(g,'max')));
  const dates = groups.map(g=>steamDate(g[0]) + (g.length > 1 ? ' – ' + steamDate(g.at(-1)) : ''));
  const rows = groups.map((g,i)=>`<div class="wd-row">
    <div class="steam-line"><strong>${dates[i]}</strong>
      ${caps[i] >= total ? `<button class="btn" type="button" data-all="${i}" aria-label="All here on ${dates[i]}">All here</button>`
        : `<span class="muted">Up to ${exactPlaytime(caps[i])}</span>`}</div>
    ${durationFields(dates[i],sum(g,'minutes'),caps[i],'wd-feedback')}
    <button class="btn" type="button" data-balance="${i}" aria-label="Put the rest on ${dates[i]}">Put the rest here</button>
    </div>`).join('');
  // a row's minutes over its days: evenly, as each day has room (the last day of the gap takes the odd ones)
  const share = (g, m, out) => {
    // Editing one week must not erase a known pattern in an untouched week.
    if (m === sum(g,'minutes') && g.every(d=>d.minutes<=d.max)) {
      for (const d of g) out[d.day] = d.minutes;
      return 0;
    }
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

  let answer;
  const choice = {
    id:'days', label: byWeek ? 'Choose weeks' : 'Choose days',
    desc:`Enter hours and minutes. The last ${unit} updates automatically. ${byWeek ? 'A changed week is split evenly over its available days.' : ''}`,
    cta:byWeek ? 'Save weeks' : 'Save days',
    input:`<div class="wd-edit"><div class="steam-line"><b>${exactPlaytime(total)} to place</b>
        <button type="button" class="btn" data-reset>Reset estimate</button></div>
      ${rows}<div id="wd-feedback" role="status"></div></div>`,
    mount(el,refresh) {
      const box=el.querySelector('.wd-edit');
      const fields=[...box.querySelectorAll('.wd-row')].map(r=>[...r.querySelectorAll('input')]);
      const buttons=[...box.querySelectorAll('[data-balance]')];
      const feedback=box.querySelector('#wd-feedback');
      let auto=groups.length-1;
      const set=(i,n)=>{fields[i][0].value=Math.floor(n/60);fields[i][1].value=n%60;};
      const balance=()=>{
        let rest=total;
        let error='';
        const out={};
        fields.forEach(([h,m],i)=>{
          const fixed=i===auto;
          buttons[i].disabled=fixed;
          buttons[i].textContent=fixed?'Gets the rest':'Put the rest here';
          buttons[i].setAttribute('aria-label',fixed ? 'Gets the rest on '+dates[i] : 'Put the rest here on '+dates[i]);
          for(const f of [h,m]) { f.readOnly=fixed; f.removeAttribute('aria-invalid'); }
          if(fixed) return;
          const n=h.valueAsNumber*60 + m.valueAsNumber;
          if(!h.validity.valid || !m.validity.valid || n>caps[i]) {
            for (const f of [h,m]) if (!f.validity.valid || n>caps[i]) f.setAttribute('aria-invalid','true');
            error ||= dates[i] + ' needs whole hours and minutes from 0 to 59, up to ' + exactPlaytime(caps[i]) + ' in total.';
            return;
          }
          rest-=n;
          share(groups[i],n,out);
        });
        if(!error && rest<0) error='Take off '+exactPlaytime(-rest)+' to match the reported total.';
        if(!error && rest>caps[auto]) error='Place '+exactPlaytime(rest-caps[auto])+' on another '+unit+' to fit the report.';
        if(error) {
          fields[auto].forEach(f=>{f.value='';});
          answer=null;
        } else {
          set(auto,rest);
          share(groups[auto],rest,out);
          answer=out;
        }
        feedback.classList.toggle('fx-warn',!!error);
        feedback.textContent=error || dates[auto]+' gets '+exactPlaytime(rest)+'.';
        el.querySelector('.fx-body').replaceChildren();
      };
      box.addEventListener('input',balance);
      box.addEventListener('click',e=>{
        const btn=e.target.closest('button');
        if(!btn) return;
        if(btn.hasAttribute('data-reset')) {
          auto=groups.length-1;
          groups.forEach((g,i)=>set(i,sum(g,'minutes')));
        } else if(btn.hasAttribute('data-all')) {
          fields.forEach((_,i)=>set(i,i===Number(btn.dataset.all)?total:0));
        } else if(btn.hasAttribute('data-balance')) {
          if(!answer) set(auto,0);
          auto=Number(btn.dataset.balance);
        } else return;
        balance();
        refresh();
      });
      balance();
    },
    ready:()=>!!answer, waiting:'Check the time above before saving.',
    request:dry=>fixCall('/which-days',{body:{key:item.key,days:answer}})(dry)
  };
  return fixSheet({
    title:'Which days did you play?',
    lead:`${esc(plat(item.platform).label)} reported <b>${exactPlaytime(total)}</b> for <b>${esc(item.title)}</b> between checks. Review ${steamDate(days[0])}${days.length>1?' – '+steamDate(days.at(-1)):''}.`,
    choices:[choice, { id:'keep',label:'Keep the estimate',desc:'Leave the dates as they are and stop asking.',cta:'Keep estimate',
      request:fixCall('/which-days',{body:{key:item.key,answer:'keep'}}) }],
    pick:'days',onDone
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
    lead: `${one ? 'It is' : 'They are'} marked Playing, but ${BRAND.name} has seen no play for 3 months or more. A file you imported may have set it long ago.`,
    intro: list,
    choices: [
      { id: 'unset', label: one ? 'Not playing it' : 'Not playing any of them', desc: `Clear the status. Your hours and dates stay as they are.`, cta: 'Clear the status', request: call('unset') },
      { id: 'paused', label: 'Paused', desc: `Mark ${them} Paused, to come back to.`, cta: 'Mark paused', request: call('paused') },
      { id: 'beaten', label: 'Beaten', desc: `Mark ${them} Beaten: you saw the ending.`, cta: 'Mark beaten', request: call('beaten') },
      { id: 'playing', label: 'Still playing', desc: `Keep Playing. ${BRAND.name} asks again only after 3 more months without play.`, cta: 'Keep playing', request: call('playing') },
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
  // Hundredths of an hour round-trip to the same whole minute at submission.
  const hSug = row((hint?.hours || []).map(([m, why]) => sug('hours', String(Math.round(m * 100 / 60) / 100), exactPlaytime(m), why)));
  const whenSug = hint?.from ? row([sug('months', `${hint.from}|${hint.to}`, hint.from === hint.to ? monthWords(hint.from) : `${monthWords(hint.from)} to ${monthWords(hint.to)}`, hint.assumed || hint.on ? 'its unlocks' : 'your play')]) : '';
  return `<div class="play-form stack" data-pt="${id}">
    <div class="grid grid-2">
      <div class="field"><label for="${id}-on">Played on</label><input class="input" id="${id}-on" name="on" list="${id}-plats" placeholder="PlayStation 2, Game Boy, PC…" autocomplete="off"><datalist id="${id}-plats"></datalist>${onSug}</div>
      <div class="field"><label for="${id}-h">Hours, roughly <span class="dim">(optional)</span></label><input class="input" id="${id}-h" name="hours" type="number" min="0" max="99999" step="0.01" inputmode="decimal" placeholder="None: played, no hours">${hSug}</div>
    </div>
    <div class="field"><label for="${id}-when">When</label><select class="input" id="${id}-when" name="when">
      <option value="months">From a month to a month</option><option value="year">During one year</option>${release ? `<option value="release">At release (${new Date(release).getUTCFullYear()}, the first 3 months)</option>` : ''}<option value="none">I don’t remember</option></select></div>
    <div class="grid grid-2" data-when="months"><div class="field"><label for="${id}-from">From</label><input class="input" id="${id}-from" name="from" type="month" data-month max="${yr}-12"></div>
      <div class="field"><label for="${id}-to">To</label><input class="input" id="${id}-to" name="to" type="month" data-month max="${yr}-12"></div></div>
    ${whenSug ? `<div data-when="months" class="play-when-sug">${whenSug}</div>` : ''}
    <div class="field" data-when="year" hidden><label for="${id}-yr">Year</label><input class="input" id="${id}-yr" name="year" type="number" inputmode="numeric" min="1950" max="${yr}" placeholder="${yr - 20}"></div>
    <label class="row small" style="gap:8px"><input type="checkbox" name="separate"> Another play, not in any account’s hours (a second copy, another console)</label>
    ${hint?.assumed ? `<label class="row small" style="gap:8px"><input type="checkbox" name="keep_assumed"> Keep the ${exactPlaytime(hint.assumed)} assumed from its achievements too: this was other play</label>` : ''}
  </div>`;
}
export function mountPlaythroughFields(el, id, refresh) {
  const f = el.querySelector(`[data-pt="${id}"]`);
  playedOnList().then((items) => { const dl = el.querySelector(`#${id}-plats`); if (dl) dl.innerHTML = items.map((x) => `<option value="${esc(x.label)}">`).join(''); });
  const sync = () => { const w = f.querySelector('[name=when]').value; f.querySelectorAll('[data-when]').forEach((x) => { x.hidden = x.dataset.when !== w; }); };
  // (typing is previewed as you go; a blur's change would preview again and move the button under the pointer)
  f.addEventListener('change', (e) => { sync(); if (e.target.matches('select, [type=checkbox]')) refresh?.(); });
  let t;
  f.addEventListener('input', () => {
    if (el.fxSchedule && refresh) return el.fxSchedule(refresh);
    clearTimeout(t); t = setTimeout(() => refresh?.(), 350);
  });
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
/** The two months of the form as "2004-06" ('' = blank, null = not a month). A year alone is all of it. */
function formMonths(el, id) {
  return [['from', '01'], ['to', '12']].map(([name, m]) => {
    const typed = el.querySelector(`[data-pt="${id}"] [name=${name}]`).value.trim();
    return /^(19|20)\d\d$/.test(typed) ? `${typed}-${m}` : readMonth(typed);
  });
}
/** What is wrong with the months typed, or ''. */
function monthsProblem(el, id) {
  if (el.querySelector(`[data-pt="${id}"] [name=when]`).value !== 'months') return '';
  return formMonths(el, id).includes(null) ? 'Write each month like June 2004.' : '';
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
    const [a, z] = formMonths(el, id);
    const b = z || (/^\d{4}$/.test(v('from')) ? `${v('from')}-12` : a);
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
export const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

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
export const sayField = (id, { label = 'Say it in your words', how = `Say where, when and roughly how long, in any order, like you’d tell a friend. ${BRAND.name} shows what it made of it below, and you can change any part before saving.`, placeholder = 'at release during the summer, about 100 hours', help = SAY_HELP, quick = [] } = {}) => `<div class="field say-field">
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
/** `game`: it is already chosen, so only how long and when are asked. */
export const addSayField = (id, game) => sayField(id, {
  label: 'What did you play?',
  how: game ? 'How long and when, like you’d tell a friend: “2 hours last night”. Hours with no day are today’s. Play from long ago works too: “at release, summer, 100 hours”.' : 'Name the game, how long and when, like you’d tell a friend: “2 hours of Hades last night”. Hours with no day are today’s. Play from long ago works too: “Banjo-Kazooie at release, summer, 100 hours”.',
  placeholder: game ? '2 hours last night' : '2 hours of Hades last night',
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
    // a remake's or remaster's original, years before: "at release on PS3" is its release
    const vo = g.franchise?.version_of?.length === 1 ? g.franchise.version_of[0] : null;
    const original = vo?.year && g.franchise.year && vo.year < g.franchise.year ? { year: vo.year, title: vo.title } : null;
    // (a version with no release date known: its year, so the original's console is still told apart)
    return { original, release: g.meta?.release_date || (original ? Date.UTC(g.franchise.year, 0, 1) : null), releasedOn: g.meta?.released_on || [], copyOn: hint?.on || null, copies, anchors: { first: sp.first_day || sp.unlock_first_day || null, last: lastDay, beat: done ? lastDay : null } };
  };
  let gc = gameCtx(g, hint);
  const ctx = () => ({ ...state.ctx, ...gc, ...(opts.ctx || {}), today: todayKey(), answers: state.answers, app: BRAND.name });
  Promise.all([playedOnList(), myEras()]).then(([platforms, eras]) => {
    state.ctx = { platforms, eras, south: southern() };
    if (state.text) render(true);
    opts.ready?.(); // (nothing was read of the sentence before this)
  });
  const chip = (attrs, text, on = false) => `<button type="button" class="chip${on ? ' on' : ''}" ${attrs}>${esc(text)}</button>`;
  const hl = (text, marks) => {
    let at = 0; let out = '';
    for (const m of marks) { if (m.start < at) continue; out += esc(text.slice(at, m.start)) + `<mark class="say-${m.kind}">${esc(text.slice(m.start, m.end))}</mark>`; at = m.end; }
    return out + esc(text.slice(at));
  };
  const GUESS = { clock: 'read as hours and minutes', only: 'the only console it came out on', launch: 'the only console it was out on then', copy: 'your copy’s console', before: 'as in the play before', vague: 'a rough number for what you said', answer: 'your answer' };
  let pendingRead;
  const later = () => {
    if (el.fxSchedule && refresh) return el.fxSchedule(refresh);
    clearTimeout(pendingRead);
    pendingRead = setTimeout(() => refresh?.(), 350);
  };
  function render(again) {
    state.text = box.value;
    if (!state.text.trim()) { state.res = null; read.innerHTML = help; return; }
    if (!state.ctx) { read.innerHTML = '<p class="tiny muted pulse">Reading…</p>'; return; }
    // a part read before the sentence (the game it names): blanked out, so its words are not read as when or where
    const pre = opts.pre?.(state.text) || { text: state.text, marks: [] };
    const r = (state.res = readPlayText(pre.text, ctx()));
    opts.read?.(r, state.text);
    if (pre.marks.length) { r.marks = [...pre.marks, ...r.marks].sort((a, b) => a.start - b.start); r.unused = r.unused.filter((x) => !pre.marks.some((m) => state.text.slice(m.start, m.end).toLowerCase().includes(x.toLowerCase()))); }
    // read again for the same words (an answer, the game found): your changes to the fields stay
    if (state.editsFor !== state.text) { state.edits = []; state.editsFor = state.text; }
    if (!r.marks.length) { read.innerHTML = `<p class="small muted">${BRAND.name} didn’t catch ${opts.nothing || 'a console, a time or hours in that. Try “on N64 in summer 1998, 30 hours”, or fill in the fields below.'}</p>`; return; }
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
          ${f('hours', 'Hours', `<input class="input" data-f="hours" type="number" min="0.01" max="24" step="any" inputmode="decimal" value="${Math.round((p.minutes / 60) * 100) / 100}">`, p.minutes_by)}
        </div>
        <div class="say-meta tiny muted"><span><b data-exact-duration>${exactPlaytime(p.minutes)}</b> · A session${p.end_at ? `, ending ${p.end_at === 'now' ? 'now' : `around ${esc(timeWords(p.end_at))}`}` : ''}</span>${p.status ? `<span class="badge">${esc({ beaten: 'Beaten', completed: 'Completed', dropped: 'Dropped' }[p.status] || p.status)}</span>` : ''}</div>
      </li>`;
      }
      return `<li class="say-play" data-i="${i}">
        <div class="say-grid">
          ${f('on', 'Played on', `<input class="input" data-f="on" list="${id}-plats" value="${esc(p.on?.label || '')}" placeholder="Where?" autocomplete="off">`, p.on?.by)}
          ${f('from', 'From', `<input class="input" data-f="from" type="date" value="${dayIn(p.from)}" max="${todayKey()}">`)}
          ${f('to', 'To', `<input class="input" data-f="to" type="date" value="${dayIn(p.to)}" max="${todayKey()}">`)}
          ${f('hours', 'Hours', `<input class="input" data-f="hours" type="number" min="0" max="99999" step="0.5" inputmode="decimal" value="${p.minutes != null ? Math.round((p.minutes / 60) * 10) / 10 : ''}" placeholder="None">`, p.minutes_by)}
        </div>
        <div class="say-meta tiny muted">${w.perDay && w.perDay >= 0.1 ? `<span data-perday>About ${hoursADay(w.perDay)}</span>` : '<span data-perday></span>'}${p.status ? `<span class="badge">${esc({ beaten: 'Beaten', completed: 'Completed', dropped: 'Dropped' }[p.status] || p.status)}</span>` : ''}${p.separate ? '<span class="badge">Another play</span>' : ''}</div>
      </li>`;
    }).join('');
    const why = r.plays.flatMap((p) => p.why);
    const asks = r.asks.map((a) => {
      if (a.kind === 'duration') return '<p class="say-ask">I found two lengths of play. Give one total, or separate sessions with “then”, like “1h yesterday, then 30m today”.</p>';
      if (a.kind === 'minus') return '<p class="say-ask">This adds play, it can’t take any away. To lower a game’s hours, use “Fix a game” in Library › Tidy up.</p>';
      if (a.kind === 'on') return `<div class="say-ask"><span class="small">Where did you play it?</span><div class="chips">${a.options.map((o) => chip(`data-say-on="${esc(o)}"`, o)).join('')}</div>${a.options.length ? '' : '<span class="tiny muted">Add “on” and the console to what you typed, like “on PS2”.</span>'}</div>`;
      if (a.kind === 'year') return `<div class="say-ask"><span class="small">Which ${esc(a.words)}?</span><div class="chips">${a.options.map((y) => chip(`data-say-year="${y}"`, a.words === 'winter' ? `${y}–${String(y + 1).slice(2)}` : String(y))).join('')}</div><span class="tiny muted">Or add the year to what you typed.</span></div>`;
      if (a.kind === 'day') return a.options.length ? `<div class="say-ask"><span class="small">Which day is ${esc(a.text)}?</span><div class="chips">${a.options.map((d) => chip(`data-say-day="${d}" data-day-text="${esc(a.text)}"`, dayWords(d))).join('')}</div></div>` : `<p class="say-ask">There is no such day as “${esc(a.text)}”. Check the date.</p>`;
      if (a.kind === 'weekend') return `<div class="say-ask"><span class="small">Which day?</span><div class="chips">${[['sat', a.sat], ['sun', a.sun]].map(([k, d]) => chip(`data-say-weekend="${k}"`, new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }))).join('')}${chip('data-say-weekend="both"', 'Half on each day')}</div></div>`;
      if (a.kind === 'days') return `<div class="say-ask"><span class="small">${a.n} days: of play, or on the calendar?</span><div class="chips">${chip('data-say-days="play"', `${a.n} days of play (${a.n * 24} hours)`)}${chip('data-say-days="span"', `Over ${a.n} days`)}</div></div>`;
      if (a.kind === 'era') return `<div class="say-ask"><span class="small">When was ${esc(a.name.toLowerCase())}? <span class="muted">Saved as an era of yours, for next time.</span></span><div class="row" style="gap:8px;align-items:center"><input class="input say-era" data-era="${esc(a.name)}" data-end="0" type="number" inputmode="numeric" min="1950" max="${new Date().getFullYear()}" placeholder="From (year)" aria-label="${esc(a.name)} began (year)" style="width:9em"><span class="muted">to</span><input class="input say-era" data-era="${esc(a.name)}" data-end="1" type="number" inputmode="numeric" min="1950" max="${new Date().getFullYear()}" placeholder="To (year)" aria-label="${esc(a.name)} ended (year)" style="width:9em"></div></div>`;
      if (a.kind === 'release_year') return `<div class="say-ask"><span class="small">When did it come out on ${esc(a.on)}? <span class="muted">${BRAND.name}’s date is for another version of it.</span></span><div class="chips">${a.options.map((y) => chip(`data-say-relyear="${y}"`, String(y))).join('')}</div><span class="tiny muted">Or add the year to what you typed, like “in 1998”.</span></div>`;
      if (a.kind === 'release') return `<p class="small muted">${BRAND.name} doesn’t know when this game came out. Say a year instead, like “in 1998”.</p>`;
      if (a.kind === 'anchor') return `<div class="say-ask"><label class="small" for="${id}-anchor-${a.anchor}">${esc(a.words)}</label><input class="input say-anchor" id="${id}-anchor-${a.anchor}" data-anchor="${a.anchor}" type="month" data-month max="${todayKey().slice(0, 7)}" style="width:12em"><span class="tiny muted">Or say it, like “a little after beating it in 1999”.</span></div>`;
      return '';
    }).join('');
    // a guessed console can be changed with a tap
    const guessed = r.plays.find((p) => p.on && p.on.by !== 'said' && p.on.by !== 'answer' && p.on.by !== 'before');
    const others = guessed ? [...new Set((g?.meta?.released_on || []).concat(hint?.on ? [hint.on] : []))].filter((x) => x && x !== guessed.on.label) : [];
    const swap = guessed && others.length ? `<div class="say-ask"><span class="tiny muted">Not on ${esc(guessed.on.label)}?</span><div class="chips">${others.slice(0, 6).map((o) => chip(`data-say-on="${esc(o)}"`, o)).join('')}</div></div>` : '';
    read.innerHTML = `<p class="say-echo small">${hl(state.text, r.marks)}</p>
      ${r.plays.length ? `<ul class="say-plays${r.plays.length > 1 ? ' many' : ''}">${plays}</ul>` : ''}
      ${why.length ? `<p class="tiny muted">${why.map(esc).join('. ')}.</p>` : ''}
      ${r.unused.length ? `<p class="tiny muted say-unused">Didn’t use: ${r.unused.map((x) => `“${esc(x)}”`).join(', ')}</p>` : ''}
      ${r.warn.map((x) => `<p class="fx-warn small">${icon('info', 'ic-inline')}${esc(x)}</p>`).join('')}${asks}${swap}`;
    // (asked now: the one waiting for a pause in the typing would ask the same again)
    if (again) { clearTimeout(pendingRead); refresh?.(); }
  }
  box.addEventListener('input', () => {
    // a new sentence: old answers no longer apply (an era you gave stays)
    state.answers = { eras: state.answers.eras, anchors: state.answers.anchors };
    state.editsFor = null; // a new sentence: your changes to the last reading go
    if (box.value.trim() && fields?.open) fields.open = false;
    later();
    render(false);
  });
  read.addEventListener('click', (e) => {
    const b = e.target.closest('[data-say-on],[data-say-year],[data-say-days],[data-say-relyear],[data-say-weekend],[data-say-day]');
    if (!b) return;
    if (b.dataset.sayRelyear) state.answers.release_year = Number(b.dataset.sayRelyear);
    if (b.dataset.sayOn) state.answers.on = b.dataset.sayOn;
    if (b.dataset.sayYear) state.answers.year = Number(b.dataset.sayYear);
    if (b.dataset.sayDay) (state.answers.day ||= {})[b.dataset.dayText] = b.dataset.sayDay;
    if (b.dataset.sayDays) state.answers.days = b.dataset.sayDays;
    if (b.dataset.sayWeekend) state.answers.weekend = b.dataset.sayWeekend;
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
  read.addEventListener('input', (e) => {
    const x = e.target.closest('[data-f]');
    if (!x) return;
    const i = Number(x.closest('[data-i]').dataset.i);
    (state.edits[i] ||= {})[x.dataset.f] = x.value;
    x.closest('.say-f')?.classList.remove('guess');
    x.closest('.say-f')?.querySelector('.say-tag')?.remove();
    const p = playOf(i);
    const duration = x.closest('.say-play').querySelector('[data-exact-duration]');
    if (duration) duration.textContent = p.minutes ? exactPlaytime(p.minutes) : 'Enter a duration';
    const per = x.closest('.say-play').querySelector('[data-perday]');
    if (per) per.textContent = p.from && p.to && p.minutes ? `About ${hoursADay(Math.round((p.minutes / 60 / ((Date.parse(p.to) - Date.parse(p.from)) / 86400000 + 1)) * 10) / 10)}` : '';
    later();
  });
  read.addEventListener('change', (e) => {
    const an = e.target.closest('.say-anchor');
    if (an) { const month = readMonth(an.value); if (month) { state.answers.anchors[an.dataset.anchor] = month; render(true); } return; }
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
    if (state.res.asks.some(a => a.kind === 'duration')) return 'Give one total or separate the sessions with “then”.';
    if (state.res.asks.some((a) => a.kind === 'minus')) return 'Say the hours you played, without a minus.';
    if (state.res.asks.some((a) => a.kind === 'future')) return 'Pick a day that has already happened.';
    if (state.res.asks.some((a) => a.kind === 'day' && !a.options.length)) return 'Check the date you typed.';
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
    /** The words it could not place ("Hades", when no game of that name is in the library). */
    unused: () => state.res?.unused || [],
    /** Another game (the Add play sheet): read again with what it knows. */
    setGame: (g2, hint2) => { g = g2; hint = hint2 || {}; gc = gameCtx(g2, hint2); if (state.text) render(true); },
    redo: () => render(true),
    /** "No, another play": not the hours an account already counts (until the sentence changes). */
    separate: () => { state.answers.separate = true; },
    body: (keep) => {
      const ps = edited().filter((p) => !p.session).map((p) => playBody(p, state.text));
      if (state.answers.separate) ps.forEach((b) => { b.separate = true; });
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

/** Add past play (a time you played this game): one sheet, its preview, Undo. Refused with the reason when an account here may already count it. */
export function playthroughSheet(g, { onDone = rerender } = {}) {
  const id = 'play';
  const hint = playthroughHints(g);
  const replaces = hint.assumed ? ` Hours you give <b>replace</b> the ${hrs(hint.assumed)} assumed from its achievements, unless you say to keep both.` : '';
  let say = null;
  const sayOn = () => say?.active();
  return fixSheet({
    title: `Add past play: ${esc(g.title)}`,
    lead: `Where, when and roughly how long. It counts as a play of its own: its hours add to the game, on the dates you give.${replaces}`,
    choices: [{
      id: 'add', label: 'Add it', cta: 'Add this play',
      input: `${sayField(id)}<details class="say-fields" data-say-fields="${id}" open><summary class="small">Or fill it in field by field</summary>${playthroughFields(id, { release: g.meta?.release_date || null, hint })}</details>`,
      ready: (el) => (sayOn() ? say.ready() : !!el.querySelector(`#${id}-on`)?.value.trim() && !monthsProblem(el, id)),
      waiting: (el) => {
        if (sayOn()) return say.waiting();
        if (el.querySelector(`#${id}-on`).value.trim()) return monthsProblem(el, id);
        return hint.on ? 'Say where you played it. Tap a suggestion to fill it in.' : 'Say where you played it.';
      },
      mount: (el, show) => { mountPlaythroughFields(el, id, show); say = mountSay(el, id, g, hint, show, { ctx: { sessions: false } }); },
      same: {
        yes: (entry) => import('./when.js').then((m) => m.whenDialog(entry, { game: g, onDone })).catch(fail),
        no: (el) => { if (sayOn()) say.separate(); else el.querySelector(`[data-pt="${id}"] [name=separate]`).checked = true; },
      },
      request: async (dry, el) => {
        const fromSay = sayOn();
        const keep = !!el.querySelector(`[data-pt="${id}"] [name=keep_assumed]`)?.checked;
        if (fromSay && !dry) await say.saveEras();
        const body = fromSay ? say.body(keep) : readPlaythroughForm(el, id);
        const r0 = await fixCall(`/games/${g.id}/playthroughs`, { body: { ...body, expected_game: expectedGame(g) } })(dry);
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
  let selection = null;
  return {
    expected: () => selection,
    input: `<div class="search">${icon('search')}<input class="input" data-gp="${id}" data-search aria-label="Search your games" placeholder="Search your games" value="${esc(q)}" autocomplete="off"></div><div class="list fx-picks" data-gp-list="${id}" role="radiogroup" aria-label="Games"></div>`,
    ready: (el) => !!el.querySelector(`[data-gp-list="${id}"]`)?.dataset.picked,
    picked: (el) => Number(el.querySelector(`[data-gp-list="${id}"]`).dataset.picked),
    mount(el, refresh) {
      const input = el.querySelector(`[data-gp="${id}"]`);
      const list = el.querySelector(`[data-gp-list="${id}"]`);
      let t; let s = 0;
      let shown = new Map();
      const search = async () => {
        const my = ++s;
        const r = await api(`/games?q=${encodeURIComponent(input.value.trim())}&limit=12&hidden=all&sort=match&identify=true&close=true`).catch(() => null);
        if (my !== s) return;
        if (!r) {
          list.innerHTML = '<p role="alert">Couldn’t load your games. <button type="button" class="btn sm" data-retry-picks>Try again</button></p>';
          list.querySelector('[data-retry-picks]').onclick=search;
          return;
        }
        const items = r.items.filter((x) => !exclude.includes(x.id));
        const note = !items.length && input.value.trim()
          ? `<p class="small muted">No other game matches “${esc(input.value.trim())}”. Try a shorter title or clear the search.</p>`
          : r.close ? '<p class="small muted">No exact match. Close names:</p>' : '';
        shown = new Map(items.map(x => [x.id, expectedGame(x)]));
        list.innerHTML = note + items.map((x) => `<button type="button" class="item fx-pick" role="radio" aria-checked="${String(Number(list.dataset.picked) === x.id)}" data-pick="${x.id}">${cover(x)}<span class="grow"><span class="ttl ellipsis">${esc(x.title)}</span><span class="sub">${esc(gameIdentity(x))}</span></span><span class="fx-radio" aria-hidden="true"></span></button>`).join('') || '<p class="small muted">No other games match.</p>';
      };
      input.addEventListener('input', () => {
        s++;
        selection = null;
        delete list.dataset.picked;
        list.replaceChildren();
        refresh();
        clearTimeout(t);
        t = setTimeout(search, 180);
      });
      list.addEventListener('click', (e) => {
        const b = e.target.closest('[data-pick]'); if (!b) return;
        selection = shown.get(Number(b.dataset.pick));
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
export const REVIEW_PAGE_SIZE = 12;
const SUGGEST_GROUPS = [
  ['completed', 'Completed (100%)', 'Every achievement unlocked. Counted as finished on the day the last one unlocked.'],
  ['playing', 'Playing', 'Played in the last 3 weeks (or, from Backlog or Paused, on several days of them).'],
  ['backlog', 'Backlog', 'No play recorded. Choose the games you want to play later.'],
];
export function statusSuggestSheet(data, { onDone = rerender, selected = false } = {}) {
  const id = 'ss';
  const items = data.items || [];
  // A full library needs title search and a deliberate selection before review.
  if (!selected && items.length > REVIEW_PAGE_SIZE) return navigate('/librarian/checkup/check/statuses');
  if (selected && items.length === 1 && items[0].status === 'backlog') {
    const { game_id, title, status } = items[0];
    return fixSheet({
      title: `Add ${esc(title)} to your backlog?`,
      lead: 'Open Library and choose Backlog under Status.',
      choices: [{
        id, label:'', cta:'Add to backlog',
        request: fixCall('/statuses/suggestions/apply', { body:{items:[{game_id,status}]} }),
        preview: p => `<p class="small">${esc(p.label)}. Your hours stay the same.</p>`,
      }], onDone,
    });
  }
  const group = ([k, label, about]) => {
    const xs = items.filter((x) => x.status === k);
    if (!xs.length) return '';
    // the backlog starts unticked: "owned, never played" is also every bundle and free game
    const on = selected || k !== 'backlog' ? ' checked data-def="1"' : '';
    return `<fieldset class="ss-group" data-group="${k}"><legend class="row" style="gap:8px;width:100%"><label class="row grow" style="gap:8px"><input type="checkbox" data-all="${k}"${on ? ' checked' : ''}> <b>${label}</b> <span class="small muted">${xs.length}</span></label></legend>
      <p class="tiny muted" style="margin:0 0 6px">${selected && k==='backlog' ? 'These games have no recorded play.' : about}</p>
      <ul class="fx-list ss-list">${xs.map((x) => `<li class="fx-li"><label class="row grow" style="gap:10px;align-items:center"><input type="checkbox" data-game="${x.game_id}" data-status="${k}"${on}>${cover({ title: x.title, cover_url: x.cover_url }, '', 'width:28px;')}<span class="grow"><b>${esc(x.title)}</b> <span class="small muted">${k === 'backlog' ? 'No play recorded' : esc(x.why)}</span></span></label></li>`).join('')}</ul></fieldset>`;
  };
  // turned down (not suggested again): one you unticked, or ticked and then unticked; a backlog
  // game you never touched is only left as it is
  const pairs = (el, on) => [...el.querySelectorAll(`input[data-game]${on ? ':checked' : ':not(:checked)'}`)]
    .filter((x) => on || (!selected && (x.dataset.def || x.dataset.touched))).map((x) => ({ game_id: Number(x.dataset.game), status: x.dataset.status }));
  const picked = (el) => pairs(el, true);
  return fixSheet({
    title: items.length === 1 ? `Give ${esc(items[0].title)} a status` : `Give ${items.length} games a status`,
    lead: selected ? 'Only checked games will change. Uncheck a game to keep it for later.' : 'Review the checked games before saving. Unchecking a suggestion dismisses it when you save. You can undo this in Recent fixes.',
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
