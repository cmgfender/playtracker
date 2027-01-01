import { knownPart,launchPart,partLabel,validPart } from '../memory-periods.js';
import {
  $, $$, esc, fmtMin, bigTime, ago, dateText, fmtDate, fmtTime, dayLabel, plat, platDot, platTag, platIcon, STATUSES, cover, icon, api, toast,
  undoToast, fail, failOnGame, gameChanged, fieldProblem, modal, navigate, rerender, state, sessionGuard, stillWanted, plural, setTitle, coverHue, tagHref, sized, cssUrl, imgSrc, releaseHint, longSpan,
} from '../app.js';
import { exactPlaytime, dateReason } from '../playtext.js';
import { barChart, heatmap, mountCharts, curveChart, BASIS_FILL } from '../charts.js';
import { monthColumns, spanWords } from '../curve-spans.js';
import { startTimer } from './timer.js';
import { showHours, arrow, seriesLabel, seriesName, kpi, sessionRows, groupByDay, rarityText, achIcon, addPlaySheet, bindSessionEdits, dayKey, BASIS, prose, HAVE, haveText, money, shareGame } from './shared.js';
import { whenDialog, conflictList, sureWord } from './when.js';
import { franchiseCard } from './franchises.js';
import { addPlaySteps } from './addplay.js';
import { expectedGame, editPlayHours, yearsHtml, fixSheet, fixCall, gamePickInput, changeToast, stillPlayingSheet, playthroughSheet, whichDaysSheet } from './fix.js';
import { nativeMenu } from '../nativemenu.js';
import { datesCard, datesSheet, bindDates, dateWords, DATE_ROWS } from './statusdates.js';
import { BRAND } from '../brand.js';
import { memoryWindow } from '../memories.js';
import { thumb, watchThumbs } from './capture-thumbs.js';
import { shows, shownStories } from '../show.js';
import { gameStats } from '../gamestats.js';

// =====================================================================
// Game detail
// =====================================================================

/**
 * A small menu card under `btn` (a sheet on a phone). Escape, a click outside or Tab away closes it
 * and focus goes back to the button; arrow keys move along a role=menu. onMount(el, close) wires it.
 */
function popover(btn, { title, html, onMount }) {
  if (btn.getAttribute('aria-expanded') === 'true') return;
  btn.setAttribute('aria-expanded', 'true');
  const done = () => btn.setAttribute('aria-expanded', 'false');
  const arrows = (el) => el.addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = [...el.querySelectorAll('[role^="menuitem"]')];
    const i = items.indexOf(document.activeElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    e.preventDefault();
    items[next]?.focus();
  });
  if (matchMedia('(max-width: 600px)').matches) {
    const m = modal({ title: esc(title), body: html, onMount(el, close) { arrows(el); onMount?.(el, close); } });
    const obs = new MutationObserver(() => { if (!m.el.isConnected) { obs.disconnect(); done(); } });
    obs.observe(document.body, { childList: true });
    return;
  }
  const el = document.createElement('div');
  el.className = 'fmenu card pop';
  el.innerHTML = html;
  btn.after(el);
  const onDown = (e) => { if (!el.contains(e.target) && !btn.contains(e.target)) close(); };
  const onFocus = (e) => { if (!el.contains(e.target)) close(); };
  function close(focus = false) {
    if (!el.isConnected) return;
    el.remove(); done();
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('focusin', onFocus);
    if (focus) btn.focus();
  }
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); } });
  arrows(el);
  document.addEventListener('pointerdown', onDown, true);
  setTimeout(() => document.addEventListener('focusin', onFocus));
  onMount?.(el, () => close(true));
  el.querySelector('button, input, a[href]')?.focus();
}

/** "By month" draws this many columns at a time, the latest first; Earlier and Later page through the rest. */
const MONTHS_SHOWN = 36;
/** The columns of one page of "By month" (0 is the latest), and how many pages there are. */
function monthPage(series, page = 0) {
  const all = monthColumns(series, { limit: Infinity });
  const end = Math.max(Math.min(all.length, MONTHS_SHOWN), all.length - page * MONTHS_SHOWN);
  return { cols: all.slice(Math.max(0, end - MONTHS_SHOWN), end), pages: Math.ceil(all.length / MONTHS_SHOWN) };
}
/** A game with play in more years than this picks its Activity year from a menu. */
const SEG_YEARS = 4;
/** The game's curve: the running total (tracked over hatched history, sessions and unlocks below) or minutes per month. */
function gameCurve(series, mode, g, page = 0) {
  if (mode === 'month') {
    // tracked live solid; imported sessions and each kind of history in its own pattern
    const parts = (x) => (x.by_basis ? BASIS.map(([k, l]) => [k, l, x.by_basis[k] || 0]) : [['estimated', 'Before tracking', x.estimated || 0]]).filter(([, , m]) => m > 0);
    // up to its last play, a long pause as one empty column ("4 yrs"): a game played in 2011 shows 2011
    const { cols } = monthPage(series, page);
    const short = (k) => new Date(`${k}-01T12:00`).toLocaleDateString(undefined, { month: 'short' });
    const long = (k) => new Date(`${k}-01T12:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    return barChart(cols.map((c, i) => {
      if (c.kind === 'gap') return { pause: true, label: spanWords(c.months, { short: true }), name: `${long(c.from)} to ${long(c.to)}`, value: 0, tip: `${long(c.from)} to ${long(c.to)}: no play for ${spanWords(c.months)}`, stack: [] };
      const x = c.s;
      const first = i === 0 || cols[i - 1].kind === 'gap' || x.key.endsWith('-01');
      return { label: cols.length > 12 ? (first ? x.key.slice(0, 4) : '') : first ? `${short(x.key)} ’${x.key.slice(2, 4)}` : short(x.key), name: x.name, value: x.minutes, tip: `${x.name}: ${x.minutes ? fmtMin(x.minutes) : 'no play'}${parts(x).length ? ` (${parts(x).map(([, l, m]) => `${fmtMin(m)} ${l.toLowerCase()}`).join(', ')})` : ''}${x.sessions ? ` · ${plural(x.sessions, 'session')}` : ''}${x.unlocked ? ` · ${x.unlocked} unlocked` : ''}`,
        stack: [{ key: 'tracked', value: x.by_basis ? x.by_basis.tracked : x.tracked, color: 'var(--accent-mark)' }, ...parts(x).map(([k, , m]) => ({ key: k, value: m, color: BASIS_FILL[k] }))] };
    }), { size: 'page', title: `${g.title}, playtime by month`, labelEvery: 1 });
  }
  return curveChart({ series }, { title: `${g.title}, playtime over time`, keys: `${g.title} over time; arrow keys read each month` });
}

/** Legend entries for the kinds of history on a game's curve (its last cumulative point has them all). */
function curveKinds(series) {
  const last = series.at(-1)?.cumulative_by_basis;
  if (!last) return series.some((x) => x.cumulative_estimated) ? '<span><i class="dot hatch-dot"></i>Before tracking</span>' : '';
  return BASIS.filter(([k]) => last[k] > 0).map(([k, label, why]) => `<span title="${esc(why)}"><i class="dot basis-${k}"></i>${label}</span>`).join('');
}

/** Time a platform added later with no day to it, under the sessions: a few as rows, more folded under what they come to. */
function foldUndated(list, row) {
  const rows = list.map(row).join('');
  if (list.length <= 3) return rows;
  return `<details class="ach-locked" id="g-undated"><summary><span>${list.length} additions with no date</span><span class="tiny muted">${fmtMin(list.reduce((t, x) => t + x.minutes, 0))}</span></summary><div class="list">${rows}</div></details>`;
}

/** When a group of unlocks happened, in words: the session, before tracking, or a day. */
function achGroupHead(gr) {
  if (gr.kind === 'tracked') {
    const s = gr.session;
    const when = s.precise ? `${fmtDate(s.started_at)}, ${fmtTime(s.started_at)}` : fmtDate(s.ended_at);
    // (how far into the game that was, by the end of the session)
    const far = s.minutes_in > 0 ? ` <span class="muted whole" data-hours-in>· ${fmtMin(s.minutes_in >= 600 ? Math.round(s.minutes_in / 60) * 60 : s.minutes_in)} in</span>` : '';
    return `<span><button class="ach-gh-link" data-edit-session="${s.id}" aria-label="Session · ${esc(when)}: open it">Session · ${esc(when)}</button>${far}</span>`;
  }
  if (gr.kind === 'history') return '<span>Before tracking <span class="muted">· during estimated history</span></span>';
  if (gr.kind === 'month') return `<span>${esc(fmtDate(gr.at, { year: 'numeric', month: 'long' }))}</span>`;
  if (gr.kind === 'day') return `<span>Unlocked on ${esc(fmtDate(gr.at, { year: 'numeric', month: 'short', day: 'numeric' }))} <span class="muted">· no session matched</span></span>`;
  return '<span>Unlocked <span class="muted">· time unknown</span></span>';
}
const achDone = (x) => (x.progress ? x.progress.current / x.progress.target : 0);
/** How far along a locked achievement is, where the platform says: "37 of 50" and a bar. */
function achProgress(x, secret) {
  if (!x.progress) return '';
  const { current, target } = x.progress;
  return `<div class="ach-now${secret ? ' blur' : ''}"${secret ? ' aria-hidden="true"' : ''}><div class="meter" aria-hidden="true"><i style="width:${Math.floor(achDone(x) * 100)}%"></i></div><span class="tiny muted">${current.toLocaleString()} of ${target.toLocaleString()}</span></div>`;
}
/** The locked ones, those furthest along first. */
const lockedOf = (items) => items.filter((x) => !x.unlocked).sort((a, b) => achDone(b) - achDone(a));
const ACH_CLOSEST = 3;
function achRow(x, dated = false, who = '') {
  const secret = x.hidden && !x.unlocked;
  return `<div class="item ach-row${secret ? ' secret' : ''}">${achIcon(x, { size: 36, locked: !x.unlocked })}
    <div class="grow"><div class="ttl ellipsis">${secret ? `<span class="blur" aria-hidden="true">${esc(x.name || 'Hidden')}</span><span class="vh">Hidden achievement</span>` : esc(x.name || 'Achievement')}</div>
      ${x.description ? `<div class="sub">${secret ? `<span class="blur" aria-hidden="true">${esc(x.description)}</span>` : esc(x.description)}</div>` : ''}${who ? `<div class="sub muted">${esc(who)}</div>` : ''}${achProgress(x, secret)}</div>
    <div class="ach-meta">${rarityText(x)}${x.points ? `<span class="tiny muted">${x.points}G</span>` : ''}${x.unlocked && x.unlocked_at ? `<span class="tiny muted">${dated === 'month' ? `${dateText(new Date(x.unlocked_at), { month: 'short', day: 'numeric' })}, ` : dated ? `${fmtDate(x.unlocked_at)}, ` : ''}${fmtTime(x.unlocked_at)}</span>` : ''}</div>
    ${secret ? '<button class="btn ghost sm" data-reveal>Reveal</button>' : ''}</div>`;
}
/** Unlocked achievements in groups: by session (newest first), then those from before tracking, then the rest. */
function achGroups(items) {
  const out = []; const at = new Map();
  // (nothing tracked: a heading for each day over one unlock, "no session matched" every time, said little: by month)
  const day = items.some((i) => i.unlocked && i.session_kind === 'tracked') ? 'day' : 'month';
  for (const x of items.filter((i) => i.unlocked)) {
    const k = x.session_kind === 'tracked' ? `s${x.session.id}` : x.session_kind === 'history' ? 'history' : x.unlocked_at ? `d${dayKey(x.unlocked_at).slice(0, day === 'day' ? 10 : 7)}` : 'unknown';
    if (!at.has(k)) { at.set(k, out.length); out.push({ k, kind: x.session_kind === 'tracked' ? 'tracked' : x.session_kind === 'history' ? 'history' : x.unlocked_at ? day : 'unknown', session: x.session, at: x.unlocked_at, items: [] }); }
    out[at.get(k)].items.push(x);
  }
  // before tracking, then without a time, always last
  const rank = (gr) => (gr.kind === 'history' ? 1 : gr.kind === 'unknown' ? 2 : 0);
  return out.sort((a, b) => rank(a) - rank(b));
}
const ACH_SHOWN = 8; // unlocks in the timeline before "Show all"
/** The first `n` unlocks of the groups (a group may be cut short). */
const firstUnlocks = (groups, n) => { const out = []; for (const gr of groups) { if (n <= 0) break; out.push({ ...gr, total: gr.items.length, items: gr.items.slice(0, n) }); n -= gr.items.length; } return out; };
/** "Mar 11 – Mar 14, 2026", "Dec 30, 2025 – Jan 2, 2026", or one day, as HTML: each date stays whole where the line wraps. */
function daySpan(a, b) {
  const full = { year: 'numeric', month: 'short', day: 'numeric' };
  const whole = (t) => `<span class="whole">${esc(t)}</span>`;
  if (dayKey(a) === dayKey(b)) return whole(fmtDate(a, full));
  const [x, y] = [new Date(a), new Date(b)];
  if (x.getFullYear() !== y.getFullYear()) return `${whole(fmtDate(a, full))} – ${whole(fmtDate(b, full))}`;
  return `${whole(fmtDate(a, { month: 'short', day: 'numeric' }))} – ${whole(fmtDate(b, full))}`;
}
/** One add-on of the game: its name, how much of it is unlocked and when, and about how long it took (an estimate, said as one). */
function expansionRow(x, alone, whose) {
  const a = x.achievements;
  const when = x.first_unlock_at ? daySpan(x.first_unlock_at, x.last_unlock_at) : '';
  const took = x.minutes > 0 ? `<span class="small" data-exp-min>about ${fmtMin(x.minutes)}</span>${x.basis === 'tracked' ? '' : '<span class="tiny muted">partly before tracking</span>'}` : '';
  return `<div class="item ach-exp-row"><div class="grow"><div class="ttl ellipsis">${esc(x.name || (alone ? 'Add-on' : `Add-on ${x.number}`))}</div>
    <div class="sub">${whose ? `<span data-exp-who>${esc(whose)}</span> · ` : ''}${a.unlocked} of ${a.total}${when ? ` · ${when}` : ''}</div></div>
    ${took ? `<div class="ach-meta">${took}</div>` : ''}</div>`;
}
/** The add-ons of every copy. Two people's copies have the same ones, so there each says whose it is. */
function expansionRows(addons, entries) {
  const copy = new Map(entries.map((e) => [e.entry_id, e.account_name || e.platform]));
  const several = new Set(addons.map((x) => x.entry_id)).size > 1;
  return addons.map((x) => expansionRow(x, addons.filter((y) => y.entry_id === x.entry_id).length === 1, several ? copy.get(x.entry_id) : null)).join('');
}
/** The achievements card: progress (count, %, gamerscore or trophy grades, completion date), what each add-on took, the unlock timeline, the locked ones folded away. */
function achBlock(ach) {
  const sm = ach.summary;
  const groups = achGroups(ach.items);
  const locked = lockedOf(ach.items);
  const closest = locked.filter((x) => x.progress && !x.hidden).slice(0, ACH_CLOSEST);
  const plat = sm.grades?.platinum;
  const grades = sm.grades ? ['platinum', 'gold', 'silver', 'bronze'].filter((k) => sm.grades[k] || k !== 'platinum').map((k) => `<span class="grade g-${k}" title="${k}">${sm.grades[k]}<span class="vh"> ${k}</span></span>`).join('') : '';
  const per = ach.entries.filter((e) => e.achievements?.total);
  const addons = shows('addons') ? ach.expansions || [] : [];
  return `<div class="card ach-card" id="g-ach"><div class="card-h"><h2>Achievements</h2>${sm.completed ? `<span class="badge good">${icon('check')}${plat ? 'Platinum' : '100%'}</span>` : ''}</div>
    <div class="ach-prog">
      <div class="ap-num"><b>${sm.unlocked.toLocaleString()}</b><span class="muted">of ${sm.total.toLocaleString()}</span></div>
      <div class="grow"><div class="meter"><i style="width:${Math.min(100, sm.percent)}%"></i></div>
        <div class="small muted ap-sub"><b class="ap-pct">${sm.percent}%</b>${sm.points_total ? ` · ${sm.points.toLocaleString()} of ${sm.points_total.toLocaleString()}G` : ''}${grades ? ` · <span class="grades">${grades}</span>` : ''}</div></div>
    </div>
    ${sm.completed_at ? `<p class="small ach-done">${icon('trophy', 'ic-16')}${plat ? 'Platinum' : 'Completed'} on ${fmtDate(sm.completed_at, { year: 'numeric', month: 'long', day: 'numeric' })}</p>` : ''}
    ${per.length > 1 ? `<div class="ach-entries">${per.map((e) => `<span class="small">${platDot(e.platform)}${esc(e.account_name || e.platform)} · ${e.achievements.unlocked}/${e.achievements.total}${e.excluded ? ' <span class="muted">(excluded)</span>' : ''}</span>`).join('')}</div>` : ''}
    ${addons.length ? `<h3 class="ach-h">Add-ons</h3><div class="list" id="g-ach-exp">${expansionRows(addons, ach.entries)}</div>
      ${addons.some((x) => x.minutes > 0) ? '<p class="tiny muted ach-exp-note">The hours are an estimate, from when its trophies unlocked.</p>' : ''}` : ''}
    ${groups.length ? `<h3 class="ach-h">Unlock timeline</h3><div class="ach-tl" id="g-ach-tl">${firstUnlocks(groups, ACH_SHOWN).map(achGroup(achWho(ach.entries))).join('')}</div>
      ${sm.unlocked > ACH_SHOWN ? `<button class="btn sm" data-ach-more>Show all ${plural(sm.unlocked, 'unlock')}</button>` : ''}` : '<p class="small muted">Nothing unlocked yet.</p>'}
    ${closest.length ? `<h3 class="ach-h">Closest to unlocking</h3><div class="list" id="g-ach-next">${closest.map((x) => achRow(x, false, achWho(ach.entries).get(x.entry_id))).join('')}</div>` : ''}
    ${locked.length ? `<details class="ach-locked"><summary><span>${plural(locked.length, 'locked achievement')}</span>${locked.some((x) => x.hidden) ? `<span class="tiny muted">${locked.filter((x) => x.hidden).length} hidden</span>` : ''}</summary><div class="list" data-locked></div></details>` : ''}
  </div>`;
}
/** Whose unlock it is, by copy, where two accounts of one platform have the game. */
function achWho(entries) {
  const several = (e) => entries.some((x) => x.platform === e.platform && x.account_id !== e.account_id && x.account_id != null);
  return new Map(entries.filter((e) => e.account_id != null && several(e)).map((e) => [e.entry_id, e.account_name]));
}
const achGroup = (who) => (gr) => `<section class="ach-g"><div class="ach-gh">${achGroupHead(gr)}<span class="tiny muted">${gr.total ?? gr.items.length}</span></div><div class="list">${gr.items.map((x) => achRow(x, gr.kind === 'month' ? 'month' : gr.kind === 'history', who.get(x.entry_id))).join('')}</div></section>`;
function bindAch(root, ach) {
  const card = root.querySelector('#g-ach');
  if (!card) return;
  card.addEventListener('click', (e) => {
    const more = e.target.closest('[data-ach-more]');
    if (more) { card.querySelector('#g-ach-tl').innerHTML = achGroups(ach.items).map(achGroup(achWho(ach.entries))).join(''); more.remove(); return; }
    const rv = e.target.closest('[data-reveal]');
    if (rv) {
      const row = rv.closest('.ach-row');
      row.classList.add('revealed');
      row.querySelectorAll('.blur').forEach((b) => b.removeAttribute('aria-hidden'));
      row.querySelector('.vh')?.remove();
      rv.remove();
    }
  });
  // the locked list is drawn when it is opened
  card.querySelector('.ach-locked')?.addEventListener('toggle', (e) => {
    const host = e.target.querySelector('[data-locked]');
    if (e.target.open && !host.childElementCount) host.innerHTML = lockedOf(ach.items).map((x) => achRow(x, false, achWho(ach.entries).get(x.entry_id))).join('');
  });
}

async function patchDetail(game, changes) {
  const result = await api(`/games/${game.id}`, { method: 'PATCH', body: {
    expected_game: expectedGame(game), delete_version: game.delete_version, ...changes,
  } });
  if (result?.delete_version) game.delete_version = result.delete_version;
  return result;
}

// A pending write belongs to this game and login, even if navigation
// replaces the editor. Keep unfinished drafts in this tab's memory only.
function bindNotes(view, game) {
  const input = $('#g-notes', view);
  const status = $('#g-notes-st', view);
  const panel = $('#g-notes-help', view);
  const key = JSON.stringify([game.id, game.created_at, game.title]);
  const drafts = state.noteDrafts ||= new Map();
  const draft = drafts.get(key) || {
    text: game.notes || '', saved: game.notes || '', current: sessionGuard(),
  };
  const path = '/games/' + game.id;
  input.value = draft.text;
  input.readOnly = !!window.vestigoApp?.readOnly;
  const paint = () => {
    status.textContent = draft.status || '';
    panel.onclick = null;
    panel.replaceChildren();
    if (draft.other !== undefined) {
      panel.innerHTML = `<div id="g-notes-compare">
        <p class="small">These notes changed elsewhere. Your draft is above. Here’s what’s saved now.</p>
        <p class="small" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:12em;overflow:auto" tabindex="0"></p>
        <div class="row wrap">
          <button class="btn sm primary" data-both>Keep both</button>
          <button class="btn sm" data-mine>Save my draft</button>
          <button class="btn sm ghost" data-saved>Use saved notes</button>
        </div></div>`;
      $('p + p', panel).textContent = draft.other || '(Notes cleared)';
      $('[data-both]', panel).hidden = !draft.other || !draft.text;
      panel.onclick = e => {
        const button = e.target.closest('button');
        if (!button || !draft.current() || draft.other === undefined) return;
        const saved = draft.other;
        delete draft.other;
        if (button.hasAttribute('data-saved')) {
          draft.saved = draft.text = input.value = saved;
          drafts.delete(key);
          show('Saved');
          return;
        }
        if (button.hasAttribute('data-both')) draft.text = input.value = saved + '\n\n' + draft.text;
        draft.saved = saved;
        save();
      };
    } else if (draft.text.length > 10000) {
      panel.textContent = 'Shorten your notes to save them. ' + draft.text.length.toLocaleString() + ' / 10,000';
    } else if (draft.status === 'Not saved') {
      panel.innerHTML = '<button class="btn sm">Try again</button>';
      $('button', panel).onclick = save;
    }
  };
  // Only the current editor may display the result of a pending save.
  draft.paint = paint;
  draft.flush = save;
  function show(message) {
    draft.status = message;
    draft.paint();
  }
  async function save() {
    clearTimeout(draft.timer);
    if (draft.busy || draft.other !== undefined || !draft.current() || drafts.get(key) !== draft) return;
    const text = draft.text;
    if (text.length > 10000) return show('Not saved');
    draft.busy = true;
    show('Saving…');
    try {
      const result = await patchDetail(game, { expected_notes: draft.saved, notes: text });
      if (result?.id !== game.id || (result.notes || '') !== text) throw new Error('Couldn’t confirm the save. Try again.');
      draft.saved = text;
      if (draft.text === text) {
        drafts.delete(key);
        show('Saved');
      }
    } catch (err) {
      if (!draft.current()) return;
      if (err.data?.details?.code === 'notes_changed') {
        try {
          const latest = await api(path + '?sessions=0', { live: true, opening: true });
          if (latest.title === game.title && latest.created_at === game.created_at) draft.other = latest.notes || '';
        } catch { /* keep the draft and offer a retry */ }
      }
      if (!draft.current()) return;
      show('Not saved');
      // Reveal all three choices above the fixed tabs if the draft can stay
      // visible too. A late response must not move someone who left the editor.
      if (draft.other !== undefined && document.activeElement === input) {
        const vv = window.visualViewport;
        const top = Math.max(vv?.offsetTop || 0, $('.topbar')?.getBoundingClientRect().bottom || 0);
        const bottom = Math.min(vv ? vv.offsetTop + vv.height : innerHeight,
          $('.tabbar')?.getBoundingClientRect().top || innerHeight);
        const shift = Math.ceil(panel.getBoundingClientRect().bottom + 8 - bottom);
        const fieldTop = input.getBoundingClientRect().top;
        if (shift > 0 && fieldTop < bottom && fieldTop - shift >= top + 8) {
          window.scrollBy({ top: shift, behavior: 'instant' });
        }
      }
      if (draft.other === undefined || !input.isConnected) fail(err);
      return;
    } finally {
      draft.busy = false;
    }
    if (draft.text !== text) save();
  }
  input.addEventListener('input', () => {
    if (!draft.current() || draft.paint !== paint) return;
    draft.text = input.value;
    drafts.set(key, draft);
    clearTimeout(draft.timer);
    if (draft.other !== undefined || draft.text.length > 10000) return show('Not saved');
    show('Saving…');
    draft.timer = setTimeout(save, 600);
  });
  input.addEventListener('blur', () => {
    if (draft.status === 'Saving…') save();
  });
  paint();
}

export async function game(view, id, stale) {
  // what is drawn below Notes is asked for with the page's own data, not after it is up
  const fcP = shows('lengths') ? api(`/games/${id}/forecast`).catch(() => null) : Promise.resolve(null);
  const below = Promise.all([api(`/stats/records?range=all&game_id=${id}`).catch(() => null), import('../insights.js')]);
  below.catch(() => {});
  const [g, ach, curve, forecast, ig] = await Promise.all([
    api(`/games/${id}`),
    shows('achievements') ? api(`/games/${id}/achievements`).catch(() => null) : null,
    api(`/games/${id}/stats`).catch(() => null),
    fcP,
    api('/igdb/status').catch(() => null),
  ]);
  if (stale()) return;
  setTitle(g.title);
  const s = g.summary || { total_minutes: g.minutes || 0, tracked_minutes: 0, estimated_minutes: 0, baseline_minutes: 0, sessions: 0, avg_session_minutes: 0, longest_session_minutes: 0 };
  const pct = (m) => (s.total_minutes ? Math.max(0, Math.min(100, (m / s.total_minutes) * 100)) : 0);
  const rating = g.rating || 0;
  // the unlocks of each tracked session, for the session rows
  const bySession = new Map();
  for (const x of ach?.items || []) {
    if (!x.unlocked || x.session_kind !== 'tracked') continue;
    if (!bySession.has(x.session.id)) bySession.set(x.session.id, { count: 0, items: [] });
    const b = bySession.get(x.session.id);
    b.count++; b.items.unshift(x); // the list is newest first: unlock order
  }
  // the 10 most recent sessions; the rest are a click away on Sessions, filtered to this game
  const plays = g.sessions.filter((x) => x.kind === 'play');
  const recent = plays.slice(0, 10).map((x) => ({ ...x, achievements: bySession.get(x.id) || { count: 0, items: [] } }));
  const nSessions = Math.max(s.sessions, plays.length);
  // (a game added by hand keeps an empty copy beside the play added to it later: it says nothing of the hours)
  const remembered = g.entries.some(e=>!e.excluded && e.kind==='playthrough');
  const counted = g.entries.filter(e=>!e.excluded && !(remembered && byHandEntry(e) && e.kind!=='playthrough' && !e.playtime_min));
  const excludedTime = g.entries.reduce((total,e) => total + (e.excluded ? e.playtime_min : 0), 0);
  const addedOnly = !nSessions && counted.length>0 && counted.every(e=>e.kind==='playthrough');
  const keptPlaying = counted.some(e=>e.kind==='playthrough' && e.meta?.kept_playing);
  const recalled = addedOnly && counted.length===1 ? playYears(counted[0]) : '';
  // (marked Beaten, Completed or Dropped with no hours: played, as the Library says it, not "0m")
  const noHours = () => !s.total_minutes && !excludedTime && !ach?.summary?.unlocked && !g.last_played_at && ['beaten', 'completed', 'dropped'].includes(g.status);
  const saidPlayed = noHours();
  const unknownHours = addedOnly && !s.total_minutes && !ach?.summary?.unlocked;
  // hours assumed for copies their platform reports no time for: a part of their own, never "estimated history"
  const assumedMin = Math.min(s.estimated_minutes || 0, g.entries.filter((e) => isAssumed(e) && !e.excluded).reduce((a, e) => a + e.playtime_min, 0));
  const singleMemory = unknownHours && counted.length === 1 ? counted[0] : null;
  const parts = [[s.tracked_minutes, 'since tracking', 'background:var(--accent-mark)'], [(s.estimated_minutes || 0) - assumedMin, addedOnly ? 'you added' : 'before tracking', null, 'hatch'], [assumedMin, 'assumed', null, 'basis-assumed'],
    [s.baseline_minutes, 'undated', 'background:var(--line-strong)']].filter(([m]) => m > 0);
  const relLine = releaseLine(g.franchise, { hasOriginalPlay: g.entries.some((e) => e.meta?.release) });
  const series = (curve?.series || []).map((x) => ({ ...x, unlocked: shows('achievements') ? x.unlocked : 0, label: x.key.endsWith('-01') && curve.series.length > 12 ? x.key.slice(0, 4) : seriesLabel(x.key, 'month'), major: x.key.endsWith('-01') && curve.series.length > 36, name: seriesName(x.key, 'month') }));
  const years = [...new Set(series.filter((x) => x.minutes > 0).map((x) => Number(x.key.slice(0, 4))))].sort((a, b) => b - a);
  const hasAch = !!(ach?.summary && ach.total);
  const story = g.story ? { ...g.story, chapters: shownStories(g.story.chapters) } : null;
  const st = story?.standing || null;
  const sp = story?.span || null;
  // where it stands, on the cover: its place among everything played, its share of all the time, the years it led
  const led = (st?.years || []).filter((y) => y.rank === 1).map((y) => y.year).sort();
  const bestYear = (st?.years || [])[0];
  // (its rank is one of the four figures below; so is its share, for a game known from history: not said twice)
  const stand = [
    st?.share >= 0.5 && s.sessions > 0 ? `<span class="badge" data-st="share"><b>${st.share.toLocaleString(undefined, { maximumFractionDigits: 1 })}%</b> of all your time</span>` : '',
    led.length ? `<span class="badge" data-st="led"><b>Most played</b> of ${led.length > 3 ? `${led.length} years` : led.join(', ')}</span>`
      : bestYear && bestYear.rank <= 5 ? `<span class="badge" data-st="year"><b>#${bestYear.rank}</b> of ${bestYear.year}</span>` : '',
    st?.series?.rank === 1 ? `<a class="badge" data-st="series" href="/legend/series/${encodeURIComponent(st.series.id)}" data-link><b>${st.series.share}%</b> of your time with ${esc(st.series.name)}</a>` : '',
  ].filter(Boolean).slice(0, 3);
  // and what an hour of it cost, once you say what you paid (the menu's "How you have it")
  const cur = state.settings?.currency || 'USD';
  if (shows('cost') && g.paid > 0 && s.total_minutes >= 60) stand.push(`<span class="badge" data-st="cost"><b>${esc(money(g.paid / (s.total_minutes / 60), cur))}</b> an hour</span>`);
  // the four figures under the cover: what is known of this game, never a row of zeros. A game with
  // tracked sessions leads with them; one known from history (most of a long career) with its place,
  // its years and what it left; one not played yet with what to expect of it.
  const yearsOf = (a, b) => (a && b && a.slice(0, 4) !== b.slice(0, 4) ? `${a.slice(0, 4)}–${b.slice(0, 4)}` : (a || b || '').slice(0, 4));
  const separateEdition = separateCatalogRelease(g);
  const fc = separateEdition ? null : forecast;
  const ttb = separateEdition || !shows('lengths') ? null : g.meta?.time_to_beat;
  const typical = ttb?.main || ttb?.extra || null;
  const subs = () => state.settings?.subscriptions || {};
  const tiles = [];
  if (s.sessions > 0) {
    tiles.push(kpi('Tracked', fmtMin(s.tracked_minutes), 'since tracking began'), kpi('Avg session', fmtMin(s.avg_session_minutes), plural(s.sessions, 'session')),
      kpi('Longest', fmtMin(s.longest_session_minutes), s.longest_session_minutes ? 'tracked' : ''));
  }
  // (no Rank tile: the heading and the story already say where it stands)
  if (!s.sessions && sp?.first_day) tiles.push(kpi('Played', yearsOf(sp.first_day, sp.last_day), `${plural(sp.months, 'month')} with play${sp.first_estimated ? ', estimated' : ''}`));
  if (!s.sessions && st?.share >= 0.1) tiles.push(kpi('Of all your time', `${st.share.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`, sp?.busiest ? `busiest: ${fmtDate(new Date(`${sp.busiest.key}-01T12:00`).getTime(), { month: 'short', year: 'numeric' })}` : 'of everything on record'));
  // (no time on record: its achievements say when it was played)
  if (!s.sessions && !sp?.first_day && sp?.unlock_first_day && shows('achievements')) tiles.push(kpi('Played', yearsOf(sp.unlock_first_day, sp.unlock_last_day), 'by its achievements'));
  if (hasAch && tiles.length < 4) tiles.push(kpi('Achievements', `${ach.summary.unlocked.toLocaleString()}<span class="unit"> of ${ach.summary.total.toLocaleString()}</span>`, ach.summary.completed ? 'all of them' : `${Math.round(ach.summary.percent || 0)}% unlocked`));
  if (typical && s.total_minutes > 0 && tiles.length < 4) tiles.push(kpi('Against typical', timesTypical(s.total_minutes, typical), `the typical ${ttb.main ? 'main story' : 'playthrough'} (${fmtMin(typical, { short: true })})`));
  if (typical && !s.total_minutes && tiles.length < 4) tiles.push(kpi('Typical length', fmtMin(typical, { short: true }), ttb.main ? 'main story' : 'with extras'));
  if (s.sessions > 0 && tiles.length < 4) tiles.push(kpi('First tracked', s.first_tracked_at ? fmtDate(s.first_tracked_at) : '—', s.tracking_since ? `in your library since ${fmtDate(s.tracking_since)}` : ''));
  if (tiles.length < 4 && !separateEdition && g.meta?.release_date && shows('genres')) tiles.push(kpi('Released', String(new Date(g.meta.release_date).getUTCFullYear()), g.meta.rating ? `IGDB ${Math.round(g.meta.rating)} / 100` : ''));
  if (!addedOnly && tiles.length < 4 && s.tracking_since) tiles.push(kpi('Tracked since', fmtDate(s.tracking_since, { month: 'short', year: 'numeric' }), `when ${BRAND.name} first saw it`));
  const strip = tiles.length >= 4 ? `<div class="kpis k4 strip" id="g-kpis">${tiles.slice(0, 4).join('')}</div>` : tiles.length >= 2 ? `<div class="kpis k2 strip" id="g-kpis">${tiles.slice(0, 2).join('')}</div>` : '';
  // (the width at which .grid-main becomes one column, app.css: the cards are ordered anew when a window crosses it)
  const oneColumn = matchMedia('(max-width: 1100px)');
  const reorder = () => { if (!stale() && !document.querySelector('.overlay')) rerender(); };
  oneColumn.addEventListener('change', reorder);
  const left0 = state.onLeave;
  state.onLeave = () => { left0?.(); oneColumn.removeEventListener('change', reorder); };
  // the iPhone app: pulled down past its top, the page's cover grows with the pull (app.css, "the game's own art")
  if (window.vestigoApp) {
    let grown = false;
    const stretch = () => {
      const by = Math.max(0, -window.scrollY);
      if (!by && !grown) return;
      grown = by > 0;
      $('.hero', view)?.style.setProperty('--pull', by.toFixed(1));
    };
    addEventListener('scroll', stretch, { passive: true });
    const left1 = state.onLeave;
    state.onLeave = () => { left1?.(); removeEventListener('scroll', stretch); };
  }
  view.innerHTML = `
    <a href="/library" data-link class="btn ghost sm page-back" style="margin:-4px 0 10px -6px" data-back>${icon('back')}Back</a>
    <div class="hero fade-in${g.cover_url ? '' : ' hero-ph'}" style="--ph-h:${coverHue(g.title)}">
      ${g.cover_url ? `<div class="bgclip"><div class="bg" style="background-image:url('${esc(cssUrl(sized(g.cover_url)))}')"></div></div>` : ''}
      <div class="in">
        ${cover(g)}
        <div class="grow">
          <div class="hero-id">
          <div class="row wrap" style="margin-bottom:8px">${g.manual_system ? `<span class="plat">${esc(g.manual_system)}</span>` : g.platforms.map(platTag).join('')}</div>
          <h1>${esc(g.title)}</h1>
          ${!relLine && releaseHint(g) ? `<div class="hero-rel small">${esc(releaseHint(g))}</div>` : ''}
          ${relLine ? `<div class="hero-rel small" id="g-release">${relLine}</div>` : ''}
          ${addedOnly && (keptPlaying || unknownHours) ? '' : (() => { const v = verdict(g, { s, st, sp, ach: hasAch ? ach.summary : null, fc, typical }); return v ? `<p class="verdict" id="g-verdict">${v}</p>` : ''; })()}
          </div>
          <div class="hero-figs">
          <div class="hero-life">${unknownHours || saidPlayed ? '<span class="big">Played</span><span class="muted">Hours unknown</span>' : s.total_minutes || !(hasAch && ach.summary.unlocked) ? `<span class="big">${bigTime(addedOnly ? exactPlaytime(s.total_minutes) : fmtMin(s.total_minutes, { precise:true }))}</span><span class="muted">${g.entries.length > 1 ? 'total' : 'lifetime'}</span>`
    : `<span class="big">${ach.summary.unlocked.toLocaleString()}</span><span class="muted">of ${plural(ach.summary.total, 'achievement')} · its platform reported no playtime</span>`}</div>
          <div class="hero-line small muted">${addedOnly ? [keptPlaying ? 'You beat it and kept playing.' : '',recalled ? esc(/^\d/.test(recalled) ? 'Played in '+recalled : recalled) : keptPlaying ? '' : 'Added from memory'].filter(Boolean).join(' ') : nSessions ? `${plural(nSessions, 'session')} · ` : ''}${!s.total_minutes && excludedTime ? exactPlaytime(excludedTime) + ' excluded from totals' : addedOnly ? '' : g.last_played_at ? `${nSessions ? 'played' : 'last opened'} ${ago(g.last_played_at)}` : s.total_minutes ? 'no tracked sessions yet' : hasAch && ach.summary.unlocked ? 'played, with no time on record' : saidPlayed ? 'Add a session or past play to give it its hours' : 'no play recorded'}</div>
          ${g.entries.length > 1 || excludedTime ? `<button type="button" class="link linkbtn hours-link" id="g-copy-totals">${g.entries.length > 1 ? 'Hours by copy' : 'How hours add up'} ${icon('chevR','ic-14')}</button>` : ''}
          ${stand.length ? `<div class="lg-stand hero-stand" id="g-stand">${stand.join('')}</div>` : ''}
          ${s.total_minutes ? `<div class="hero-split">
            <div class="split-bar">${parts.map(([m, , st, cls]) => `<i ${st ? `style="width:${pct(m)}%;${st}"` : `class="${cls === 'hatch' ? 'hatch-bg' : cls}" style="width:${pct(m)}%"`}></i>`).join('')}</div>
            <div class="legend">${parts.map(([m, l, st, cls]) => `<span><i class="dot${st ? '' : cls === 'hatch' ? ' hatch-dot' : ` ${cls}`}" ${st ? `style="${st}"` : ''}></i><b>${fmtMin(m, { precise:true })}</b> ${l}</span>`).join('')}</div>
          </div>` : ''}
          </div>
        </div>
      </div>
      <div class="hero-act">
        <span class="sd-status"><select class="input" id="g-status-sel" aria-label="Status">${Object.entries(STATUSES).filter(([k]) => k !== 'wishlist' || g.status === 'wishlist' || !(g.minutes > 0)).map(([k, v]) => `<option value="${k}" ${g.status === k ? 'selected' : ''}>${v.long || v.label}</option>`).join('')}</select><button type="button" class="btn icon ghost sm" data-status-guide-hero aria-label="What the statuses mean">${icon('info')}</button></span>
        <div class="stars" id="g-stars" data-info="ratings" role="radiogroup" aria-label="${ratingName(rating)}">${[1, 2, 3, 4, 5].map((i) => `<button data-r="${i * 2}" class="${rating >= i * 2 ? 'on' : ''}" role="radio" aria-checked="${rating === i * 2}" aria-label="Rate ${i} of 5">${icon('star')}${Math.floor(rating) === i * 2 - 1 ? halfStar() : ''}</button>`).join('')}</div>
        <button class="btn icon ghost${g.favorite ? ' fav-on' : ''}" id="g-fav" aria-label="Favorite" aria-pressed="${!!g.favorite}">${icon(g.favorite ? 'heartFill' : 'heart')}</button>
        <button class="btn icon ghost${g.notes ? ' note-on' : ''}" id="g-note-go" data-info="notes" aria-label="${g.notes ? 'Your notes' : 'Write a note or review'}" title="${g.notes ? 'Your notes' : 'Write a note or review'}">${icon('edit')}</button>
        <span class="grow"></span>
        <span class="pop-wrap"><button class="btn icon" id="g-more" aria-label="More actions" aria-haspopup="true" aria-expanded="false">${icon('more')}</button></span>
        ${singleMemory ? '<button type="button" class="btn primary" id="g-fill-hours">Add hours</button>' : ''}
        <span class="hero-play">
          ${state.runtime !== 'ios' ? `<a class="btn ghost" data-info="captures" href="/captures?game=${g.id}" data-link>${icon('captures')}Captures</a>` : ''}
          <button class="btn g-log${singleMemory ? ' ghost' : ' primary'}" id="g-log">${icon('plus')}Add play</button>
        </span>
      </div>
    </div>
    ${strip}
    <div id="g-captures" hidden></div>
    <div id="g-counts" data-info="gamestats" hidden></div>
    <div class="grid grid-main game-cols">${columns()}</div>
    ${fixPanel(g)}`;
  /** The two columns and where each one's last card ends; null where they are stacked (a narrow screen). */
  function columnEnds() {
    const [L, R] = $$('.game-cols > .stack', view);
    if (!L || !R || !L.offsetWidth || L.getBoundingClientRect().top !== R.getBoundingClientRect().top) return null;
    const end = (col) => (col.lastElementChild ? col.lastElementChild.getBoundingClientRect().bottom - col.getBoundingClientRect().top : 0);
    return { L, R, end };
  }
  /**
   * Evens the columns once they are drawn: a long About or achievement list left the narrow column
   * 600px longer than the wide one on most games. A card that can sit in either column (About,
   * where the time comes from, Notes, Activity) moves under the shorter one while that brings the two
   * ends closer; the curve, activity, sessions and achievements stay where they are looked for.
   */
  function balance() {
    // a page is drawn hidden and shown when it is ready: measured as it is shown, before it is painted
    if (view.hidden) {
      const shown = new MutationObserver(() => { if (!view.hidden) { shown.disconnect(); balance(); } });
      shown.observe(view, { attributes: true, attributeFilter: ['hidden'] });
      return;
    }
    const cols = columnEnds();
    if (!cols) return;
    const { L, R, end } = cols;
    const gap = () => end(R) - end(L);
    for (let i = 0; i < 4; i++) {
      const g0 = gap();
      if (Math.abs(g0) < 160) return;
      const [from, to] = g0 > 0 ? [R, L] : [L, R];
      let best = null;
      // (a card moves with what was put right under it: Notes with "How you play it")
      const group = (card) => { const xs = [card]; let n = card.nextElementSibling; while (n?.matches('#g-patterns, #g-forecast')) { xs.push(n); n = n.nextElementSibling; } return xs; };
      // (the year heatmap needs the wide column: it never moves into the narrow one)
      for (const card of [...from.children].filter((c) => c.matches('#g-about, [data-either]') && !(c.id === 'g-activity' && to.clientWidth < from.clientWidth))) {
        const xs = group(card); const next = xs.at(-1).nextSibling;
        to.append(...xs);
        const g1 = Math.abs(gap());
        for (const x of xs) from.insertBefore(x, next);
        if (g1 < Math.abs(g0) - 60 && (!best || g1 < best.g1)) best = { card, g1 };
      }
      if (!best) return;
      to.append(...group(best.card));
    }
  }
  /**
   * The two columns: play on the left (curve, sessions), the game's facts on the right
   * (achievements, platforms, notes). Activity and history before tracking go where the columns
   * end closest together, from the cards' expected heights; balance() then measures what was drawn.
   */
  function columns() {
    // (a game with achievements and no time has no playtime to draw: its unlocks are in Achievements)
    const curveCard = series.some((x) => x.minutes > 0) ? `<div class="card"><div class="card-h"><h2>Playtime over time</h2><div class="seg" id="g-curve-mode" aria-label="Show"><button data-cm="total" class="on">Running total</button><button data-cm="month">By month</button></div></div>
          <div id="g-curve">${gameCurve(series, 'total', g)}</div>
          <div class="legend">${series.some((x) => x.tracked > 0) ? '<span><i class="dot" style="background:var(--accent-mark)"></i>Tracked</span>' : ''}${curveKinds(series)}${series.some((x) => x.sessions) ? '<span><i class="dot" style="background:var(--accent2)"></i>Sessions</span>' : ''}${series.some((x) => x.unlocked) ? '<span><i class="dot" style="background:var(--star)"></i>Unlocks</span>' : ''}</div>
          <div class="row between" id="g-curve-pages" style="margin:8px 0 0" hidden><button type="button" class="btn sm ghost" data-cp="1">${icon('back')}Earlier</button><span class="tiny muted whole" aria-live="polite"></span><button type="button" class="btn sm ghost" data-cp="-1">Later${icon('chevR')}</button></div>
          ${curve.totals.baseline_minutes ? `<p class="tiny muted" style="margin:8px 0 0">${fmtMin(curve.totals.baseline_minutes)} has no date: it counts toward lifetime, not on the curve.</p>` : ''}</div>` : '';
    // (never moved to the narrow column: a year of days squeezed there is cut to its last months)
    const heatCard = years.length ? `<div class="card" id="g-activity" data-either><div class="card-h"><h2>Activity</h2>${years.length > SEG_YEARS ? `<select class="input sm" id="g-hm-year" aria-label="Activity year" style="width:auto">${years.map((y) => `<option value="${y}">${y}</option>`).join('')}</select>`
      : years.length > 1 ? `<div class="seg" id="g-hm-year" aria-label="Activity year">${years.map((y, i) => `<button data-y="${y}" class="${i ? '' : 'on'}">${y}</button>`).join('')}</div>` : `<span class="tiny muted">${years[0]}</span>`}</div><div id="g-heat"><div class="ins-ph short" aria-hidden="true"></div></div></div>` : '';
    const baselines = g.sessions.filter((x) => x.kind === 'baseline' && x.source !== 'inferred');
    // a game added by hand with no hours from before it was added (an N64 game played in 1998)
    const handNoPast = g.entries.find((e) => e.account_id == null && e.platform === 'manual' && !e.history);
    const sessCard = `<div class="card" data-either><div class="card-h"><h2>Recent sessions</h2>${nSessions > recent.length ? `<a href="/sessions?game_id=${g.id}" data-link>All ${nSessions.toLocaleString()} sessions${arrow()}</a>` : ''}</div>
          <div class="list dated" id="g-sessions">${!recent.length && s.total_minutes > 0 && !baselines.length ? `<p class="muted" id="g-no-sessions">None tracked: all ${fmtMin(s.total_minutes, { precise:true })} of it ${isAssumed(g.entries.find((e) => !e.excluded) || {}) ? 'is assumed from its achievements' : `was played before ${BRAND.name} was watching`}. A session appears here the next time a sync sees new playtime, or when you log one.</p>` : recent.length ? groupByDay(recent).map((grp) => `<div class="day-h"><span>${dayLabel(grp.day)}</span><span>${fmtMin(grp.minutes)}</span></div>${sessionRows(grp.items, { showGame: false, platLabel: g.entries.length > 1, dated: true })}`).join('') : `<p class="muted">No sessions yet — they appear after a sync spots new playtime, or log one yourself.${handNoPast ? ` <button class="link linkbtn" data-hist-past="${handNoPast.id}">Played it before? Add those hours</button>` : ''}</p>`}
          ${foldUndated(baselines, (x) => `<div class="item"><span class="dot" style="background:var(--line);width:10px;height:10px"></span><div class="grow"><div class="sub"><b style="color:var(--text)">${esc(plat(x.platform).label)}</b> ${esc(x.note || 'History')} · ${fmtDate(x.window_end)}</div></div><div class="amt muted">${fmtMin(x.minutes)}</div><button class="btn ghost sm icon" data-edit-session="${x.id}" aria-label="Edit history">${icon('edit')}</button></div>`)}
          </div>
        </div>`;
    const platCard = sourcesCard(g);
    // the story: what this game was to you, told from everything above (services/gamestory.js)
    const storyCard = !unknownHours && story?.chapters.length ? `<div class="card lg-story" id="g-story"><div class="card-h"><h2>Your story with it</h2></div>
          ${story.chapters.map((c, i) => `<div class="lg-ch${i >= 3 ? ' later' : ''}" data-ch="${c.id}"><h3>${esc(c.title)}</h3><p>${prose(c.parts)}</p></div>`).join('')}
          ${story.chapters.length > 3 ? `<button class="btn sm ghost" id="g-story-more" aria-expanded="false">The rest of the story${arrow()}</button>` : ''}</div>` : '';
    const notesCard = `<div class="card" data-either data-info="notes"><div class="card-h"><h2 id="g-notes-h">Notes & review</h2><span class="tiny muted" id="g-notes-st" aria-live="polite"></span></div>
          <textarea class="input" id="g-notes" aria-labelledby="g-notes-h" placeholder="What you thought of it, where you left off…"></textarea><div id="g-notes-help" aria-live="polite"></div></div>`;
    const about = aboutCard(g) + igdbSetupCard(g, ig); // (the second only without the IGDB record)
    // its franchise: where it stands, the entries either side
    const seriesCard = franchiseCard(g.franchise);
    // your plays lead (where to fix or add one), then the story; Activity follows the curve in the wide column (a year of days reads best at that width)
    const left = [platCard, storyCard, curveCard, heatCard];
    const right = [datesCard(g), seriesCard, about, hasAch ? achBlock(ach) : ''];
    if (!addedOnly) left.push(sessCard);
    right.push(notesCard);
    // One column (a phone, a narrow window): a game with sessions leads with them, then its charts
    // and achievements, and your plays follow the story. Side by side, sessions are already in view
    // beside the facts; a game with no session keeps its plays first (they are all there is to see).
    if (oneColumn.matches && nSessions && !addedOnly) return `<div class="stack">${[sessCard, curveCard, heatCard, hasAch ? achBlock(ach) : '', storyCard, datesCard(g), platCard, seriesCard, about, notesCard].join('')}</div>`;
    return `<div class="stack">${left.join('')}</div><div class="stack">${right.join('')}</div>`;
  }
  mountCharts(view);
  // (a phone opens on the story's first three chapters; the button is hidden where there is room for all)
  $('#g-story-more')?.addEventListener('click', (e) => { $('#g-story').classList.add('all'); e.currentTarget.remove(); });
  balance();
  if (shows('gamestats')) gameStats($('#g-counts', view), g, stale);
  // Its newest captures, when the server has a captures folder: drawn once they are known, under the summary.
  if (state.runtime !== 'ios' && shows('captures')) {
    api(`/captures/game/${g.id}`, { live: true }).then((r) => {
      const box = $('#g-captures', view);
      if (stale() || !box || !r?.configured || !r.items?.length) return;
      const src = (f) => `/api/v1/captures/media/${encodeURIComponent(f.id)}`;
      box.innerHTML = `<div class="card capture-shelf"><div class="card-h"><h2>Captures</h2><a class="btn ghost sm" href="/captures?game=${g.id}" data-link>See all ${r.total}</a></div>
        <div class="capture-strip">${r.items.map((f) => `<a href="/captures?game=${g.id}&open=${f.id}" data-link aria-label="${esc(`Open ${f.name}`)}"><span class="capture-shot">${f.video
          ? `<video muted playsinline preload="metadata" tabindex="-1" src="${src(f)}#t=0.1"></video><span class="capture-video">${icon('play')} Clip</span>`
          : thumb(f.id)}</span></a>`).join('')}</div></div>`;
      watchThumbs(box);
      // A capture that has left the folder since it was listed drops out; the card goes with the last one.
      for (const el of box.querySelectorAll('img, video')) {
        el.addEventListener('error', () => { el.closest('a').hidden = true; if (!box.querySelector('.capture-strip a:not([hidden])')) box.hidden = true; }, { once: true });
      }
      box.hidden = false;
    }).catch(() => {});
  }
  bindSessionEdits(view);
  $('#g-meta-fix')?.addEventListener('click', () => metaModal(g));
  bindDates(view, g);
  /**
   * Status, rating, favourite and hidden change in place at once, are saved, and their toast can
   * take them back: Undo saves the previous value and shows it again. Its toast outlives this page:
   * pressed on another one, that page is drawn anew, never changed as if it were this game's.
   */
  const undoable = async (key, value, show, msg) => {
    const was = g[key];
    g[key] = value; show(value);
    try { await patchDetail(g, { [key]: value }); } catch (e) { g[key] = was; show(was); return failOnGame(e); }
    undoToast(msg, async () => { await patchDetail(g, { [key]: was }); g[key] = was; if (stale()) rerender(); else show(was); });
  };
  const statusSel = $('#g-status-sel');
  const showStatus = (st) => { statusSel.value = st; };
  /** The progress card drawn again in place (a status that dates itself, an undo). */
  const redrawDates = (game) => {
    Object.assign(g, { status: game.status, dates: game.dates });
    if (stale()) return; // another page is up, maybe another game's
    // the line under the title says where you are with it ("Completed.", "Set aside."): said anew
    const vEl = $('#g-verdict');
    if (vEl) { const v = verdict(g, { s, st, sp, ach: hasAch ? ach.summary : null, fc, typical }); if (v) vEl.innerHTML = v; }
    const card = $('#g-dates');
    if (!card) return;
    card.outerHTML = datesCard(g);
    bindDates(view, g);
  };
  /**
   * A status changes at once and is saved. Marked Beaten, Completed or Dropped right after playing,
   * the server dates it to that play and the toast says so; its Undo takes the date back too.
   */
  const setStatus = async (st) => {
    if (st === g.status) return;
    const was = g.status;
    // the dates as they were: Undo puts them back exactly (it never dates the old status anew)
    const before = Object.fromEntries(DATE_ROWS.map((r) => [r.col, g.dates?.[r.kind]?.on ?? null]));
    showStatus(st);
    let res;
    try { res = await patchDetail(g, { status: st }); } catch (e) { showStatus(was); return failOnGame(e); }
    redrawDates(res);
    // hours guessed for a copy follow what you say of the game: every figure here is said anew
    if (!stale() && (res.minutes !== g.minutes || noHours() !== saidPlayed)) rerender();
    const row = DATE_ROWS.find((r) => r.col === res.stamped);
    const msg = row ? `${STATUSES[st]?.label || st}, on ${dateWords(res.dates[row.kind].on)} (your last play)` : `Status: ${STATUSES[st]?.label || st}`;
    undoToast(msg, async () => {
      // (the date the new status gave taken back, and the old status's own date sent as it was, so
      // going back to Beaten, Completed or Dropped is not stamped with a play it never had)
      const oldCol = ['beaten', 'completed', 'dropped'].includes(was) ? `${was}_on` : null;
      const back = await patchDetail(g, { status: was, ...(row ? { [row.col]: before[row.col] } : {}), ...(oldCol ? { [oldCol]: before[oldCol] } : {}) });
      showStatus(was); redrawDates(back);
      if (stale() || back.minutes !== res.minutes || noHours() !== saidPlayed) rerender();
    });
    // moved down from Completed (not a replay): its 100% date still counts (Year in review, Legends),
    // and that is most often a correction - one tap clears it (a fix: its own Undo)
    const done = before.completed_on;
    if (was === 'completed' && st !== 'playing' && done) {
      toast(`Still counted as 100% ${done.length === 10 ? 'on' : 'in'} ${dateWords(done)}`, {
        action: {
          label: 'Clear the 100% date',
          run: async () => {
            try {
              const r = await api(`/games/${id}/dates`, { method: 'PATCH', body: { expected_game: expectedGame(g), completed_on: null } });
              redrawDates({ status: g.status, dates: r.dates });
              changeToast(r.change, async () => { redrawDates(await api(`/games/${id}`)); if (stale()) rerender(); }, '100% date cleared');
            } catch (e) { fail(e); }
          },
        },
      });
    }
  };
  statusSel.addEventListener('change', (e) => setStatus(e.target.value));
  const starBox = $('#g-stars');
  const stars = $$('button', starBox);
  const showRating = (r) => {
    starBox.setAttribute('aria-label', ratingName(r));
    stars.forEach((x) => {
      const n = Number(x.dataset.r);
      x.classList.toggle('on', !!r && n <= r);
      x.setAttribute('aria-checked', String(n === r));
      x.querySelector('.half-star')?.remove();
      if (r && Math.floor(r) === n - 1) x.insertAdjacentHTML('beforeend', halfStar());
    });
  };
  starBox.addEventListener('click', (e) => {
    const b = e.target.closest('[data-r]'); if (!b) return;
    const r = Number(b.dataset.r) === (g.rating || 0) ? null : Number(b.dataset.r);
    undoable('rating', r, showRating, r ? `Rated ${r / 2} of 5` : 'Rating cleared');
  });
  const fav = $('#g-fav'); // swapped in place: no re-render, keyboard focus stays on the button
  const showFav = (v) => { fav.innerHTML = icon(v ? 'heartFill' : 'heart'); fav.classList.toggle('fav-on', !!v); fav.setAttribute('aria-pressed', String(!!v)); };
  fav.addEventListener('click', () => undoable('favorite', !g.favorite, showFav, !g.favorite ? 'Added to favorites' : 'Removed from favorites'));
  // Below Notes (whichever column balance() left it in), drawn once the page is up so nothing above them moves: when the game will be finished
  // at the pace it is played, and "How you play it" - the patterns of its tracked days (what
  // Insights shows for a range; days with play out of all days since says little for one game).
  below.then(([r, ins]) => {
    const lines = (r?.patterns || []).filter((h) => h.id !== 'days_played' && h.id !== 'trend').map(ins.pattern).filter(Boolean);
    const notes = $('#g-notes')?.closest('.card');
    if (stale() || !notes || $('#g-patterns') || $('#g-forecast')) return;
    const cards = [];
    // (a game not started has no pace of its own: there is something to say once yours is known)
    if (fc?.available && (s.total_minutes || fc.replay || fc.personal_pace)) cards.push(forecastCard(fc));
    if (lines.length) cards.push(`<div class="card" id="g-patterns"><div class="card-h"><h2>How you play it</h2><span class="tiny muted">tracked play</span></div><ul class="hl">${lines.map((x) => `<li>${x}</li>`).join('')}</ul></div>`);
    if (cards.length) notes.insertAdjacentHTML('afterend', cards.join(''));
  }).catch(() => { /* the page stands without them */ });
  view.querySelector('[data-igdb-later]')?.addEventListener('click', (e) => {
    try { localStorage.setItem(IGDB_LATER, String(Date.now())); } catch { /* private mode */ }
    e.target.closest('.card')?.remove();
    toast('Okay. It stays in Settings, under Game details.');
  });
  // the notes sit far down the page: the pencil beside the stars goes there and puts the cursor in them
  $('#g-note-go')?.addEventListener('click', () => {
    const t = $('#g-notes');
    if (!t) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    t.closest('.card').scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    t.focus({ preventScroll: true });
  });
  bindNotes(view, g);
  $('#g-fill-hours')?.addEventListener('click', () => editPlayHours(g, singleMemory));
  $('#g-copy-totals')?.addEventListener('click', () => showHours({ ...s, assumed_minutes:assumedMin }, {
    title:g.title, copies:g.entries.map(e => ({
      label:e.account_name && !e.account_name.toLowerCase().includes(plat(e.platform).label.toLowerCase())
        ? `${plat(e.platform).label} · ${entryName(e)}` : entryName(e),
      platform:e.platform, excluded:e.excluded, minutes:e.playtime_min,
    })),
  }));
  $('#g-log').addEventListener('click', () => addPlaySheet(g));
  // "Add past play": a time you played it that Vestigo didn't see, one question at a time; the
  // original of a remake, played back then, is a play on this same page (pages/addplay.js)
  const addPlay = (opts = {}) => addPlaySteps(g, { onType: () => addPlaySheet(g), onSame: (eid) => whenDialog(eid, { entry: g.entries.find((x) => x.id === eid), game: g, onDone: rerender }), ...opts }).catch(fail);
  $('#g-release')?.addEventListener('click', (e) => { if (e.target.closest('[data-add-original]')) addPlay({ release: 'original' }); });
  $('#g-plays')?.addEventListener('click', (e) => {
    if (e.target.closest('#g-add-play')) return addPlay();
    if (e.target.closest('details, a')) return;
    const r = e.target.closest('[data-play]');
    if (r) openFix(g, r.dataset.play, { editGame, deleteGame });
  });
  // the ⋯ menu: the same fixes as "Fix this game" below, for those who look here first
  // quick toggles: made at once, and their toast takes them back
  const flip = async (key, msg) => {
    const v = !g[key];
    try { const r = await api(`/games/${id}`, { method: 'PATCH', body: { expected_game: expectedGame(g), [key]: v } }); g[key] = v; changeToast(r.change, rerender, msg(v)); } catch (err) { failOnGame(err); }
  };
  // one list for both menus (iOS's own in the app, the page's elsewhere): `ic` is the page's icon, `symbol` iOS's
  const moreItems = () => [
    { id: 'g-timer', title: 'Start a timer', sub: 'Time this game while you play it', ic: 'clock', symbol: 'timer', run: () => startTimer(g) },
    { id: 'g-edit', title: 'Name and cover', ic: 'edit', symbol: 'pencil', run: () => editGame() },
    { id: 'g-merge', title: 'Same game as another…', ic: 'merge', symbol: 'arrow.triangle.merge', run: () => openFix(g, 'merge') },
    shows('have') && { id: 'g-have', title: 'How you have it', sub: [haveText(g), g.paid != null && shows('cost') ? (g.paid ? money(g.paid, cur) : 'Free') : ''].filter(Boolean).join(' · ') || 'Bought, a subscription, borrowed or a disc', ic: 'key', symbol: 'bag', run: () => haveSheet() },
    (s.total_minutes || navigator.share || window.vestigoApp?.share) && { id: 'g-share', title: 'Share…', ic: 'share', symbol: 'square.and.arrow.up', run: () => shareGame(g, $('#g-more')).catch(fail) },
    { id: 'g-hidden', title: 'Hide from library', sub: 'Its hours still count', symbol: 'eye.slash', on: !!g.hidden, group: 'keep',
      run: () => flip('hidden', (v) => (v ? 'Hidden from library. Its hours still count' : 'Shown in library')) },
    { id: 'g-lock', title: 'Keep new copies apart', sub: 'A new copy with this title becomes its own game', symbol: 'square.on.square', on: !!g.merge_locked, group: 'keep',
      run: () => flip('merge_locked', (v) => (v ? 'New copies with this title stay apart' : 'New copies with this title join this game')) },
    { id: 'g-checkup', title: 'Check this game', ic: 'check', symbol: 'checklist', run: () => navigate(`/librarian/checkup/game/${id}`) },
    { id: 'g-fixes', title: 'Recent fixes', ic: 'undo', symbol: 'arrow.uturn.backward', run: () => navigate('/librarian/fixes') },
    { id: 'g-del', title: 'Delete…', ic: 'trash', symbol: 'trash', danger: true, group: 'delete', run: () => deleteGame() },
  ].filter(Boolean);
  const runItem = (key) => moreItems().find((m) => m.id === key)?.run();
  const itemHtml = (m) => {
    const words = `<span class="grow">${m.title}${m.sub ? `<span class="d">${esc(m.sub)}</span>` : ''}</span>`;
    return m.on === undefined
      ? `<button class="mitem${m.danger ? ' danger' : ''}" id="${m.id}" role="menuitem">${icon(m.ic)}${words}</button>`
      : `<button class="mitem" id="${m.id}" role="menuitemcheckbox" aria-checked="${m.on}"><span class="mcheck" aria-hidden="true">${icon('check')}</span>${words}</button>`;
  };
  const moreMenu = (btn) => popover(btn, {
    title: 'Game actions',
    html: `<div role="menu" aria-label="Game actions" class="mlist">${moreItems().map(itemHtml).join('')}</div>`,
    onMount(el, close) {
      for (const b of el.querySelectorAll('.mitem')) {
        const key = b.id; // (a closed menu gives its ids up while a save is still on its way)
        b.addEventListener('click', async () => {
          if (!b.hasAttribute('aria-checked')) { close(); runItem(key); return; }
          await runItem(key);
          b.setAttribute('aria-checked', String(moreItems().find((m) => m.id === key).on));
        });
      }
    },
  });
  $('#g-more').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (await nativeMenu(btn, moreItems(), runItem)) return;
    if (btn.isConnected) moreMenu(btn);
  });
  const editGame = () => modal({
    title: 'Name and cover',
    body: `<form class="stack" id="ge"><div class="field"><label>Title</label><input class="input" name="title" maxlength="300" value="${esc(g.title)}"></div>
      <div class="field"><label>Cover image URL</label><input class="input" name="cover_url" maxlength="2000" value="${esc(g.cover_url || '')}"></div>
      ${g.entries.filter((e) => e.cover_url && e.cover_url !== g.cover_url).length ? `<div class="field"><label>Use a platform cover</label><div class="row wrap">${g.entries.filter((e) => e.cover_url).map((e) => `<button type="button" class="btn sm" data-cov="${esc(e.cover_url)}">${platDot(e.platform)}${esc(plat(e.platform).label)}</button>`).join('')}</div></div>` : ''}</form>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="ge-save">Save</button>',
    onMount(el, close) {
      el.querySelectorAll('[data-cov]').forEach((b) => b.addEventListener('click', () => { el.querySelector('[name=cover_url]').value = b.dataset.cov; }));
      el.querySelector('#ge-save').addEventListener('click', async () => {
        const f = el.querySelector('#ge');
        if (!f.title.value.trim()) return fieldProblem(f, f.title, 'Enter a title');
        // a save that fails leaves the dialog open, with what was typed
        let r;
        try { r = await api(`/games/${id}`, { method: 'PATCH', body: { expected_game: expectedGame(g), title: f.title.value, cover_url: f.cover_url.value } }); } catch (e) {
          // renamed on another device meanwhile: what was typed can still be saved over it
          const now = gameChanged(e) ? await api(`/games/${id}?sessions=0`, { live: true }).catch(() => null) : null;
          if (now?.created_at !== g.created_at) return fail(e);
          g.title = now.title;
          return toast(`This game is now called “${now.title}”: it was renamed somewhere else. Save again to use what you typed.`, { bad: true });
        }
        close(); changeToast(r.change, rerender, f.title.value.trim() !== g.title ? `Renamed to ${f.title.value.trim()}` : 'Saved'); rerender();
      });
    },
  });
  // how you have it: one of four ways or nothing, and from what where that says something
  const haveSheet = () => modal({
    title: 'How you have it',
    cls: 'fx-sheet',
    body: `<div class="fx-choices" role="radiogroup" aria-label="How you have it" id="gh-ways">${[...Object.entries(HAVE), ['', { label: 'Not said', desc: '' }]].map(([k, v]) => `<button type="button" class="fx-choice" role="radio" data-have="${k}" aria-checked="${(g.have || '') === k}"><span class="fx-radio" aria-hidden="true"></span><span class="grow"><span class="fx-label">${v.label}</span>${v.desc ? `<span class="fx-desc">${v.desc}</span>` : ''}</span></button>`).join('')}</div>
      <div class="field" id="gh-via-f" hidden><label for="gh-via"></label><input class="input" id="gh-via" maxlength="60" autocomplete="off" value="${esc(g.have_via || '')}"></div>
      <div class="field" id="gh-price-f" hidden><label for="gh-price"></label><input class="input" id="gh-price" inputmode="decimal" autocomplete="off" maxlength="10" placeholder="${esc(money(0, cur).replace(/[\d.,\s]/g, '') || cur)}"></div>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="gh-save">Save</button>',
    onMount(el, close) {
      const ways = [...el.querySelectorAll('[data-have]')];
      const via = el.querySelector('#gh-via'); const field = el.querySelector('#gh-via-f');
      const picked = () => ways.find((b) => b.getAttribute('aria-checked') === 'true')?.dataset.have || '';
      const price = el.querySelector('#gh-price'); const priceF = el.querySelector('#gh-price-f');
      // a price is what you paid for a game of your own, or what a subscription costs a month
      const priced = (k) => (k === 'subscription' ? 'monthly' : k === 'borrowed' ? '' : 'paid');
      const previous = { have: g.have, have_via: g.have_via, paid: g.paid };
      const prices = subs();
      const key = () => via.value.replace(/\s+/g, ' ').trim().toLowerCase();
      const monthly = () => (prices[key()]?.monthly == null ? null : prices[key()].monthly / 100);
      const show = (n) => (n == null ? '' : String(n));
      // A different subscription has its own shared rate, even when the old field wasn't empty.
      const drafts = new Map();
      let shownFor;
      const drawPrice = () => {
        const kind = priced(picked());
        const target = kind === 'monthly' ? 'monthly:' + key() : kind;
        priceF.hidden = !kind || (kind === 'monthly' && !key());
        priceF.querySelector('label').textContent = kind === 'monthly' ? 'Monthly price for all games on this subscription (optional)' : 'What you paid (optional)';
        if (shownFor !== target) {
          if (shownFor) drafts.set(shownFor, price.value);
          price.value = drafts.get(target) ?? show(kind === 'monthly' ? monthly() : kind === 'paid' ? g.paid : null);
          shownFor = target;
        }
      };
      via.addEventListener('input', drawPrice);
      const draw = () => {
        const way = HAVE[picked()];
        drawPrice();
        field.hidden = !way?.via;
        if (way?.via) { field.querySelector('label').textContent = `${way.via} (optional)`; via.placeholder = way.hint; }
        for (const b of ways) b.tabIndex = b.getAttribute('aria-checked') === 'true' ? 0 : -1;
      };
      const pick = (b, focus = false) => {
        // ("Game Pass" is no lender: another way starts with an empty box)
        if (b.dataset.have !== picked()) via.value = b.dataset.have === (g.have || '') ? g.have_via || '' : '';
        for (const x of ways) x.setAttribute('aria-checked', String(x === b));
        draw();
        if (focus) b.focus();
      };
      el.querySelector('#gh-ways').addEventListener('click', (e) => { const b = e.target.closest('[data-have]'); if (b) pick(b); });
      el.querySelector('#gh-ways').addEventListener('keydown', (e) => {
        const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        pick(ways[(ways.indexOf(document.activeElement) + step + ways.length) % ways.length], true);
      });
      draw();
      el.querySelector('#gh-save').addEventListener('click', async () => {
        const have = picked() || null;
        const kind = priced(have || ''); const typed = price.value.trim(); const before = g.paid;
        const body = { expected_game: expectedGame(g), previous, have, have_via: have && HAVE[have].via ? via.value : null, paid: kind === 'paid' && typed ? typed : null };
        if (kind === 'monthly' && key() && typed !== show(monthly())) {
          body.monthly = typed || null;
          body.expected_monthly = monthly();
        }
        let r;
        try {
          r = await api(`/games/${id}/ownership`, { method: 'PUT', body });
        } catch (e) { return fail(e); }
        if (state.settings) state.settings.subscriptions = r.subscriptions;
        Object.assign(g, { have: r.have, have_via: r.have_via, paid: r.paid });
        close(); toast(haveText(g) ? `Saved: ${haveText(g)}` : 'Saved');
        if (r.paid !== before) rerender(); // the hour's cost stands on the cover
      });
    },
  });
  const deleteGame = () => openFix(g, 'remove', { pick: 'delete' });
  // running total or month by month
  // (a long career has more months than fit: Earlier and Later page through them, the latest first)
  let curvePage = 0;
  const drawCurve = () => {
    const mode = $('#g-curve-mode .on').dataset.cm;
    $('#g-curve').innerHTML = gameCurve(series, mode, g, curvePage);
    mountCharts($('#g-curve'));
    const nav = $('#g-curve-pages'); const { cols, pages } = monthPage(series, curvePage);
    nav.hidden = mode !== 'month' || pages < 2;
    if (nav.hidden) return;
    const year = (c) => (c.kind === 'gap' ? [c.from, c.to] : [c.s.key, c.s.key]).map((k) => k.slice(0, 4));
    const [from, to] = [year(cols[0])[0], year(cols.at(-1))[1]];
    nav.querySelector('span').textContent = from === to ? from : `${from} – ${to}`;
    nav.querySelector('[data-cp="1"]').disabled = curvePage >= pages - 1;
    nav.querySelector('[data-cp="-1"]').disabled = curvePage <= 0;
  };
  $('#g-curve-mode')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cm]');
    if (!b || b.classList.contains('on')) return;
    $$('#g-curve-mode button').forEach((x) => x.classList.toggle('on', x === b));
    curvePage = 0;
    drawCurve();
  });
  $('#g-curve-pages')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cp]');
    if (!b || b.disabled) return;
    curvePage += Number(b.dataset.cp);
    drawCurve();
  });
  // the year's activity, drawn once the page is up (it sits below the fold)
  const heatHost = $('#g-heat');
  let heatYear = years[0];
  const loadHeat = async () => {
    const y = heatYear;
    const h = await api(`/stats/heatmap?game_id=${g.id}&year=${y}`).catch(() => null);
    if (!h || !heatHost.isConnected || y !== heatYear) return;
    heatHost.innerHTML = heatmap(y, h.days, { weekStartsOn: state.settings?.week_starts_on ?? 1, estimated: h.estimated_days || {} });
    mountCharts(heatHost);
  };
  if (heatHost) {
    const io = new IntersectionObserver((es) => { if (es[0].isIntersecting) { io.disconnect(); loadHeat(); } }, { rootMargin: '400px' });
    io.observe(heatHost);
    $('select#g-hm-year')?.addEventListener('change', (e) => { heatYear = Number(e.target.value); loadHeat(); });
    $('div#g-hm-year')?.addEventListener('click', (e) => { const b = e.target.closest('[data-y]'); if (!b) return; heatYear = Number(b.dataset.y); $$('#g-hm-year button').forEach((x) => x.classList.toggle('on', x === b)); loadHeat(); });
  }
  if (hasAch) bindAch(view, ach);
  view.addEventListener('click', (ev) => {
    const past = ev.target.closest('[data-hist-past]');
    if (past) return whenDialog(Number(past.dataset.histPast), { entry: g.entries.find((x) => x.id === Number(past.dataset.histPast)), game: g, onDone: rerender });
    const ed = ev.target.closest('[data-hist-edit]');
    if (ed) return whenDialog(Number(ed.dataset.histEdit), { entry: g.entries.find((x) => x.id === Number(ed.dataset.histEdit)), game: g, onDone: rerender });
    const jump = ev.target.closest('#g-fix-jump');
    if (jump) { ev.preventDefault(); const fix = $('#g-fix'); fix.scrollIntoView({ behavior: 'smooth', block: 'start' }); fix.querySelector('.fix-item.warn, .fix-item')?.focus({ preventScroll: true }); return undefined; }
    const fx = ev.target.closest('[data-fx]');
    if (fx) return openFix(g, fx.dataset.fx, { editGame, deleteGame });
    return undefined;
  });
}

// ---------------------------------------------------------------------
// What the page knows, and where it is fixed. "Where your time comes from" only shows: every copy
// of the game, the release it is, and what its hours rest on (tracked, history from before
// tracking, hours assumed). "Fix this game" below the columns holds every correction, and nothing else.
// ---------------------------------------------------------------------
/** Ratings go up to 10, the stars to 5: an odd one (from an import or another app) ends in half a star, and no star's own button is the one chosen. */
const halfStar = () => icon('star', 'half-star');
const ratingName = (r) => (r % 2 ? `Rating, ${r / 2} of 5` : 'Rating');
const DAYF = { year: 'numeric', month: 'short', day: 'numeric' };
const MONF = { year: 'numeric', month: 'short' };
/** Hours assumed for a copy its platform reports no time for (services/assumed.js). */
const isAssumed = (e) => e.account_id == null && String(e.ext_id || '').startsWith('assumed:');
const byHandEntry = (e) => e.account_id == null && e.platform === 'manual';
const entryName = (e) => (isAssumed(e) ? `Assumed hours · ${plat(e.platform).label}` : e.account_name || (e.kind === 'playthrough' ? `Played on ${e.platform_label}` : byHandEntry(e) ? e.meta?.played_on || 'Added by hand' : plat(e.platform).label));
const RELEASE = { main: 'The original', remake: 'The remake', remaster: 'The remaster', rerelease: 'A re-release', collection: 'A collection', spinoff: 'A spin-off' };
const TYPICAL = { complete: 'to complete it', extra: 'with extras', main: 'for the main story' };

/** Under the title: which release this game is (a remake of what, what a collection holds, the original of what came later), in plain words. */
const MADE = { remake: 'remade', remaster: 'remastered', rerelease: 're-released' };
const KIND_WORD = { remake: 'remake', remaster: 'remaster', rerelease: 're-release', collection: 'collection', spinoff: 'spin-off' };
function releaseLine(fr, { hasOriginalPlay = false } = {}) {
  if (!fr) return '';
  const yr = (x) => (x.year && !String(x.title).endsWith(`(${x.year})`) ? ` (${x.year})` : '');
  const link = (x) => (x.game_id ? `<a class="link" href="/game/${x.game_id}" data-link>${esc(x.title)}</a>${yr(x)}` : `${esc(x.title)}${yr(x)}`);
  const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0] || '');
  if (fr.parts?.length > 1) return `Two releases in one game: ${fr.parts.map((x) => `${(RELEASE[x.kind] || 'A version').toLowerCase()}${yr(x)}`).join(' and ')}. Each keeps its own time below.`;
  const when = fr.year ? `${fr.year} ` : '';
  if (fr.version_of?.length) {
    const o = fr.version_of[0];
    // the original, when it is not yours: say so, and offer to add it if you played it back then
    // (once you added a play of it, the play shows under Your plays: nothing to ask)
    const add = fr.version_of.length === 1 && !o.game_id && !o.via && !hasOriginalPlay
      ? `<button type="button" class="link rel-add" data-add-original>${icon('plus', 'ic-inline')}${o.year && o.year < (fr.year || 9999) ? `Played the ${o.year} release? Add that play` : 'Played the original too? Add that play'}</button>` : '';
    const what = `${when}${KIND_WORD[fr.kind] || 'version'}${fr.partial ? ' of part of' : ' of'} ${list(fr.version_of.map(link))}`;
    return `${what[0].toUpperCase()}${what.slice(1)}${fr.partial ? ': a game of its own, not counted as playing the original' : ''}.${add}`;
  }
  // (what it holds is listed in the series card below: here only how much)
  if (fr.holds?.length) return `A ${when}collection of ${plural(fr.holds.length, 'game')} in the series.`;
  // an original: the versions of it you have, else the ones that came out since
  const vs = (fr.versions || []).filter((v) => v.kind !== 'collection');
  const yours = vs.filter((v) => v.game_id);
  const bare = (t) => String(t).replace(/\s*\((?:19|20)\d{2}\)$/, '');
  const named = (v) => { const w = `the ${v.year ? `${v.year} ` : ''}${KIND_WORD[v.kind] || 'version'}`; return bare(v.title) === bare(fr.title) ? `<a class="link" href="/game/${v.game_id}" data-link>${w}</a>` : `${w}, ${link(v)}`; };
  if (yours.length) return `The ${when}original. You also have ${list(yours.map(named))}.`;
  if (vs.length && fr.kind === 'main') {
    // ("remade in 2011 and 2026", not "remade in 2011 and remade in 2026")
    const made = new Map();
    for (const v of vs.slice(0, 3)) { const k = MADE[v.kind] || 're-released'; made.set(k, [...(made.get(k) || []), ...(v.year ? [v.year] : [])]); }
    const said = [...made].map(([k, years]) => `${k}${years.length ? ` in ${list([...new Set(years)])}` : ''}`);
    return `The ${when}original. Since ${said.length > 1 && said.some((x) => x.includes(' and ')) ? said.join(', ') : list(said)}.`;
  }
  return '';
}

/** What a copy's hours are, in one line: tracked, from before tracking, assumed, or none reported. */
function hoursLine(e, g) {
  const a = e.meta?.assumed;
  if (isAssumed(e)) {
    if (!a) return '<i class="dot basis-assumed" aria-hidden="true"></i>A guess from its achievements';
    // the range two games in three with real hours fall in
    const likely = a.low != null && a.high > a.low ? `, likely ${fmtMin(a.low, { short: true })} to ${fmtMin(a.high, { short: true })}` : '';
    // (an Xbox 360 game Xbox does report time for: its years on the 360, which that time leaves out)
    const era = a.before ? ' for your Xbox 360 years' : '';
    const seen = `${a.unlocked} of ${a.total} achievements${a.before ? ` before ${new Date(a.before).getFullYear()}` : ''}${a.sittings ? ` in ${plural(a.sittings, 'sitting')}` : a.unlock_days ? `, earned on ${plural(a.unlock_days, 'day')}` : ''}`;
    const how = a.floor ? `you marked it finished, so a good part of its ${fmtMin(a.typical_minutes)} typical ${TYPICAL[a.typical] || ''} (IGDB)`
      : a.typical ? `${seen}, weighed with ${fmtMin(a.typical_minutes)} typical ${TYPICAL[a.typical] || ''} (IGDB)${a.capped ? ', held to what those days could hold' : ''}`
        : `${seen}. IGDB has no typical time for it, so it rests on your unlocks alone${a.capped ? ', held to what those days could hold' : ''}`;
    // (the library's own games with real hours scale the guess: services/assumed.js ownScale)
    const own = a.own > 0 && a.own !== 1 ? `. Your own games with real hours run ${Math.round(Math.abs(a.own - 1) * 100)}% ${a.own > 1 ? 'longer' : 'shorter'} than such a guess, so it is ${a.own > 1 ? 'raised' : 'lowered'} to match` : '';
    return `<i class="dot basis-assumed" aria-hidden="true"></i>A guess${era}${likely}: ${how}${own}${a.before ? '. Xbox counts this game’s time only on newer consoles' : ''}`;
  }
  const h = e.history;
  const tracked = Math.max(0, e.playtime_min - (h?.minutes || 0));
  const t = tracked ? `<i class="dot" style="background:var(--accent-mark)" aria-hidden="true"></i>${fmtMin(tracked)} tracked` : '';
  if (h) return `${t}${t ? ' + ' : ''}<i class="dot hatch-dot" aria-hidden="true"></i>${fmtMin(h.minutes)} from before tracking`;
  if (!e.playtime_min && e.account_id != null && e.achievements?.unlocked) {
    return g.entries.some((x) => isAssumed(x) && x.meta?.assumed?.source_entry === e.id) ? `${esc(plat(e.platform).label)} reports no playtime for it: its hours are assumed, below`
      : `${esc(plat(e.platform).label)} reports no playtime for it`;
  }
  return t;
}

/** When a copy's history (or assumed hours) is dated to, and how surely. */
function datedLine(e) {
  const h = e.history;
  if (!h) return '';
  if (h.mode === 'undated') return 'These hours count toward your lifetime total and stay off the charts.';
  if (!h.window) return `No dates yet. These hours count toward your lifetime total.${h.enrich_pending ? ' · reading achievement times…' : ''}`;
  const mine = h.manual && !h.manual.confirmed ? h.manual : null;
  const from = mine?.start ?? h.window[0]; const to = mine?.end ?? h.window[1];
  const [first, last] = [from, to].map((t) => fmtDate(t, DAYF));
  const span = `<b><span class="whole">${first}</span>${first === last ? '' : ` – <span class="whole">${last}</span>`}</b>`;
  const rest = h.undated ? ` · ${fmtMin(h.undated)} undated` : '';
  if (h.manual?.stretches?.length) return `You set ${h.manual.stretches.length} stretches: ${h.manual.stretches.map(([a, b, m]) => `<b>${fmtDate(a, MONF)}${fmtDate(a, MONF) === fmtDate(b, MONF) ? '' : ` – ${fmtDate(b, MONF)}`}</b> (${fmtMin(m, { short: m >= 600 })})`).join(', ')}`;
  if (h.manual?.confirmed) return `You confirmed ${span}${rest}`;
  if (h.manual) return `You set ${span}${rest}`;
  if (isAssumed(e)) return `Dated by your unlocks to ${span}${rest}`;
  return `${BRAND.name}’s guess: ${span}, <span class="conf-${h.confidence}">${sureWord(h.confidence)}</span>${rest}`;
}

/** Every date a copy's history can be told from, as chips. */
function evidenceChips(h) {
  const ev = h.evidence || {};
  return [
    ...(h.marks || []).filter((m) => m.key !== 'tracking' && m.key !== 'account')
      .map((m) => [m.key === 'last_unlock' ? 'Last achievement' : m.label, `${fmtDate(m.at, DAYF)}${m.key === 'release_igdb' ? ' (IGDB)' : ''}`]),
    ev.play_count && ['Launches', ev.play_count],
    ev.recent_min && ['Last 2 weeks', fmtMin(ev.recent_min)],
    h.unlocks_before && ['Achievements before tracking', h.unlocks_before],
  ].filter(Boolean);
}

// A remembered year is not an exact launch or a session timestamp.
function playYears(e) {
  // (the years its hours are on come first: a play given as 2001 that runs on, or until 2004, says both)
  const memory=e.meta?.memory;
  if (memory?.gift_year) {
    const played=memory.year ? memory.part==='christmas' ? ' · Played Christmas week' : ' · Played in '+memory.year : '';
    return partLabel('gift',memory.gift_year)+played;
  }
  if (knownPart(memory?.part) && !memory.until) return partLabel(memory.part,memory.year);
  const manual = e.history?.manual;
  const a = manual?.start ? new Date(manual.start).getFullYear() : null;
  const b = manual?.end ? new Date(manual.end).getFullYear() : a;
  if (a || b) return a && b && b!==a ? a+' – '+b : String(a || b);
  if (e.year_options?.year) return String(e.year_options.year);
  const year = e.meta?.memory?.year;
  return Number.isInteger(year) ? String(year) : '';
}

/** Open the time editor for a remembered play and the copy tools for a linked account. */
function sourceRow(e, g) {
  const h = e.history;
  const chips = h ? evidenceChips(h) : [];
  const facts = [e.last_played_at ? `Played ${ago(e.last_played_at)}` : '', e.meta?.devices?.deck && shows('devices') ? `Deck ${fmtMin(e.meta.devices.deck)}` : '', e.play_count ? `${e.play_count} launch${e.play_count === 1 ? '' : 'es'}` : '',
    e.achievements?.total && shows('achievements') ? `${e.achievements.unlocked} of ${e.achievements.total} unlocked` : '',
    e.missing_since ? `<span style="color:var(--warn)">no longer in library since ${fmtDate(e.missing_since)}</span>` : ''].filter(Boolean).join(' · ');
  // a play you added says so, with its years: the tracking words (before tracking, spread evenly) are for copies
  const added = e.kind === 'playthrough';
  const yrs = playYears(e);
  const what = added ? `${e.meta?.kept_playing ? 'Beat it and kept playing' : 'You added this play'}${yrs ? ` · ${esc(yrs)}` : ''}` : hoursLine(e, g);
  const dated = added ? '' : datedLine(e);
  const editable = added && !e.excluded;
  const key = `${editable ? 'hours' : isAssumed(e) ? 'assumed' : 'copy'}:${e.id}`;
  // (the platform line, unless it only repeats the row's name)
  const named = e.title !== g.title ? e.title : plat(e.platform).label;
  const nm = entryName(e); const says = (x) => x && nm.includes(x);
  const on = e.meta?.played_on && !byHandEntry(e) && e.meta.played_on !== named && !says(e.meta.played_on) ? esc(e.meta.played_on) : '';
  const extra = [on, e.meta?.release?.year ? `the ${e.meta.release.year} release` : '', e.excluded ? '<b>not counted</b>' : ''].filter(Boolean);
  const subLine = [says(named) ? '' : esc(named), ...extra].filter(Boolean).join(' · ');
  return `<div class="item src play-row" style="${e.excluded ? 'opacity:.55' : ''}" data-src="${e.id}" data-play="${key}">
      ${isAssumed(e) ? '<span class="src-ic basis-assumed" aria-hidden="true"></span>' : e.icon_url ? `<img ${imgSrc(e.icon_url, 128)} width="32" height="32" style="border-radius:8px" alt="" loading="lazy" data-fail="hide">` : platIcon(e.platform, 32)}
      <div class="grow"><button type="button" class="ttl ellipsis play-open" data-play="${key}" aria-label="${esc(entryName(e))}: ${editable ? (e.playtime_min ? 'edit hours' : 'add hours') : 'fix this play'}">${esc(entryName(e))}</button>
        ${subLine ? `<div class="sub">${platDot(e.platform)}${subLine}</div>` : ''}
        ${what ? `<div class="sub src-line src-what">${what}</div>` : ''}
        ${e.year_options ? `<button class="link linkbtn memory-year" type="button" data-play="year:${e.id}">${e.year_options.year?'Change year':'Add year'}</button>` : ''}
        ${dated ? `<div class="sub src-line">${dated}</div>` : ''}
        ${h && !isAssumed(e) && !added && (h.reasons || []).length ? `<div class="tiny muted">${h.reasons.map((r) => esc(dateReason(r))).join(' · ')}</div>` : ''}
        ${facts && !added ? `<div class="sub">${facts}</div>` : ''}
        ${chips.length && !added ? `<details class="src-ev"><summary class="tiny muted">What the dates go by</summary><div class="evidence">${chips.map(([k, v]) => `<span class="badge">${k}: ${esc(v)}</span>`).join('')}</div></details>` : ''}</div>
      <div class="amt">${added ? (e.playtime_min ? exactPlaytime(e.playtime_min) : 'Hours unknown') : fmtMin(e.playtime_min, { precise:true })}
        ${editable && (e.playtime_min || g.entries.length>1) ? `<span class="link memory-time">${e.playtime_min ? 'Edit hours' : 'Add hours'}</span>` : ''}</div>
    </div>`;
}

/**
 * "Your plays": every copy and every play you added, one row each (where, how it was counted, how
 * long), under the release each is when the game holds two. A row opens its fix; "Add past play" adds
 * one, one question at a time (pages/addplay.js).
 */
function sourcesCard(g) {
  const parts = g.franchise?.parts?.length > 1 ? g.franchise.parts : null;
  const warn = g.entries.some((e) => e.history?.conflicts?.length && !e.history.acknowledged && e.history.mode !== 'undated');
  let rows;
  if (parts) {
    const placed = new Set(parts.flatMap((x) => x.entries));
    const loose = g.entries.filter((e) => !placed.has(e.id));
    rows = parts.map((x) => `<div class="src-rel"><span><b>${esc(x.title)}</b>${x.year ? ` <span class="muted">${x.year}</span>` : ''} <span class="badge g-release">${esc((RELEASE[x.kind] || 'A version').replace(/^(The|A) /, ''))}</span></span>
        <span class="small muted">${x.state === 'finished' ? 'finished · ' : x.state === 'playing' ? 'playing · ' : ''}${x.minutes ? fmtMin(x.minutes) : x.state === 'owned' ? 'not played' : 'no time on record'}</span></div>
      ${g.entries.filter((e) => x.entries.includes(e.id)).map((e) => sourceRow(e, g)).join('')}`).join('') + loose.map((e) => sourceRow(e, g)).join('');
  } else rows = g.entries.map((e) => sourceRow(e, g)).join('');
  const kinds = [
    g.entries.some(e=>e.kind==='playthrough' && e.history?.manual?.year_only) && '<span><i class="dot hatch-dot"></i>You entered the hours. Dates within the year are estimates.</span>',
    g.entries.some(e=>e.kind==='playthrough' && e.history?.mode==='undated') && '<span>Hours without dates count toward your total only.</span>',
    g.entries.some(e=>e.history && e.kind!=='playthrough' && !isAssumed(e)) && '<span><i class="dot hatch-dot"></i>Earlier play can include estimated dates.</span>',
    g.entries.some(isAssumed) && '<span title="The platform reports no playtime for this game: the hours are a guess from its achievements, the dates come from the unlocks"><i class="dot basis-assumed"></i>Assumed: guessed hours</span>'].filter(Boolean);
  return `<div class="card" id="g-plays"><div class="card-h"><h2>Your plays</h2><span class="row" style="gap:6px">${warn ? `<a class="btn sm" href="#g-fix" id="g-fix-jump">${icon('info')}Dates to check</a>` : ''}<button type="button" class="btn sm" id="g-add-play" title="On another console, or years ago? Add that play.">${icon('plus')}Add past play</button></span></div>
      <div class="list">${rows}</div>
      ${kinds.length ? `<div class="legend" style="margin-top:10px">${g.summary?.tracked_minutes ? '<span><i class="dot" style="background:var(--accent-mark)"></i>Tracked: measured</span>' : ''}${kinds.join('')}</div>` : ''}
      ${parts ? `<p class="small muted" style="margin:8px 0 0">Totals are summed; the series counts each release played, with its own time.</p>`
        : g.entries.filter((e) => !isAssumed(e)).length > 1 ? `<p class="small muted" style="margin:8px 0 0">${new Set(g.entries.filter((e) => e.account_id != null).map((e) => e.platform)).size > 1 ? 'Owned on several platforms: totals are summed.' : g.entries.filter((e) => e.account_id != null).length > 1 ? 'You have more than one copy: totals are summed.' : 'Every play counts: totals are summed.'}</p>` : ''}
    </div>`;
}

/**
 * "Fix this game": every correction, as one list. Each row says what it is about and how it stands
 * now; pressing it opens the fix sheet (pages/fix.js), which shows what a fix does before it is made.
 */
function fixPanel(g) {
  const row = (fx, ic, t, d, { warn = false, extra = '' } = {}) => `<button type="button" class="fix-item${warn ? ' warn' : ''}" data-fx="${fx}">
      <span class="fix-ic" aria-hidden="true">${ic}</span>
      <span class="grow"><span class="t">${t}</span><span class="d">${d}</span>${extra}</span>
      ${warn ? '<span class="badge warn">Check</span>' : ''}<span class="fix-chev" aria-hidden="true">${icon('chevR')}</span></button>`;
  const copies = g.entries.filter((x) => !isAssumed(x));
  const groups = [];
  // where the hours come from: each copy, counted or not
  groups.push(['Where the hours come from', copies.map((e) => row(`copy:${e.id}`,
    isAssumed(e) ? '' : e.icon_url ? `<img ${imgSrc(e.icon_url, 128)} alt="" loading="lazy" data-fail="hide">` : platIcon(e.platform, 28),
    `${esc(entryName(e))}${e.title !== g.title ? ` <span class="muted">· ${esc(e.title)}</span>` : ''}`,
    e.kind==='playthrough' ? `${e.playtime_min ? exactPlaytime(e.playtime_min) : 'Hours unknown'} · ${e.excluded ? 'not counted' : 'Move or change how it counts'}` :
    `${fmtMin(e.playtime_min)} · ${e.excluded ? '<b class="fx-off">not counted</b>' : 'counted'}${copies.length > 1 ? '' : ' · the only copy'}`))
    .concat(g.entries.filter(isAssumed).map((e) => row(`assumed:${e.id}`, '<span class="src-ic basis-assumed"></span>',
      `${fmtMin(e.playtime_min)} assumed for ${esc(plat(e.platform).label)}`, `A guess from its achievements · ${e.excluded ? '<b class="fx-off">not counted</b>' : 'counted'}`)))]);
  // a file and an account gave different hours for one copy: the most counts until you say
  const same = g.entries.filter((x) => x.same_play);
  if (same.length) {
    groups.unshift(['Same play?', same.map((e) => row(`same:${e.id}`, icon('merge'),
      `${esc(entryName(e))} reports ${exactPlaytime(e.same_play.platform_min)} · Your file reports ${exactPlaytime(e.same_play.imported_min)}`,
      `Currently counting ${exactPlaytime(e.playtime_min)}${e.adjustment_min ? ' with your correction' : ''}`, { warn: true }))]);
  }
  // a playthrough you typed that an account may count too
  if (g.same_play_questions?.length) {
    const rows = g.same_play_questions.map((q) => row(`samept:${q.playthrough_id}:${q.entry_id}`, icon('merge'),
      `${esc(q.played_on)}, ${fmtMin(q.typed_minutes)} · ${esc(q.account_name)}: ${fmtMin(q.reported_minutes)} from before tracking`,
      'Both count until you say whether they are the same play', { warn: true }));
    const at = groups.findIndex((x) => x[0] === 'Same play?');
    if (at >= 0) groups[at][1].push(...rows); else groups.unshift(['Same play?', rows]);
  }
  // marked Playing, not played in 3 months
  if (g.which_days?.length) {
    groups.unshift(['Which days?', g.which_days.map((w, i) => row(`days:${i}`, icon('clock'), `${fmtMin(w.minutes)} reported at once${new Set(g.which_days.map((x) => x.entry_id)).size > 1 ? ` by ${esc(g.entries.find((e) => (e.entry_id ?? e.id) === w.entry_id)?.account_name || plat(w.platform).label)}` : ''}`, `${w.days.length === 1 ? `Without a sync until <span class="whole">${fmtDate(w.to)}</span>` : `For ${w.days.length} days without a sync (<span class="whole">${fmtDate(w.from)} –</span> <span class="whole">${fmtDate(w.to)}</span>)`}, ${BRAND.name} guessed the days. Say which days you played`, { warn: true }))]);
  }
  if (g.still_playing) {
    const sp = g.still_playing;
    groups.unshift(['Still playing?', [row('still', icon('clock'), 'Marked Playing', sp.last_played_at ? `Last played ${ago(sp.last_played_at)}` : 'No play recorded in 3 months', { warn: true })]]);
  }
  // when the hours from before tracking were played
  const hist = g.entries.filter((x) => x.history && !isAssumed(x));
  groups.push(['When you played it', hist.map((e) => {
    const h = e.history;
    const warn = !!(h.conflicts?.length && !h.acknowledged && h.mode !== 'undated');
    return row(`hist:${e.id}`, icon('history'), `${e.kind==='playthrough' ? exactPlaytime(h.minutes) : fmtMin(h.minutes, { short: h.minutes >= 600 })} ${e.kind === 'playthrough' ? '' : 'from before tracking '}· ${esc(entryName(e))}`, datedLine(e), { warn });
  }).concat(row('addpt', icon('plus'), 'Add past play', 'On another console, at release, years ago: where, when, roughly how long'))
    .concat(g.dates ? [row('dates', icon('trophy'), 'When you started, beat or 100% it', DATE_ROWS.filter((r) => g.dates[r.kind]?.on).map((r) => `${r.label} ${esc(dateWords(g.dates[r.kind].on))}`).join(' · ') || 'No dates yet')] : [])]);
  // the game itself
  groups.push(['The game itself', [
    row('name', icon('edit'), 'Name and cover', esc(g.title)),
    row('merge', icon('merge'), 'Same game as another', 'Two entries in your library that are really one game'),
    ...(g.meta || g.igdb ? [row('igdb', icon('info'), 'Game details', g.meta?.igdb_id ? `From IGDB${g.meta.name && g.meta.name !== g.title ? ` as “${esc(g.meta.name)}”` : ''}` : 'Not matched on IGDB')] : []),
    row('remove', icon(g.hidden ? 'eyeoff' : 'trash'), 'Hide or delete', g.hidden ? 'Hidden from the library, still counted' : 'Take it out of the library, or out of your hours'),
  ]]);
  return `<section class="card fix-card" id="g-fix" aria-labelledby="g-fix-h"><div class="card-h"><h2 id="g-fix-h">Fix this game</h2><a class="btn sm ghost" href="/librarian/review?game=${g.id}" data-link>${icon('book')}Check hours</a><a class="btn sm ghost" href="/librarian/fixes" data-link>${icon('undo')}Recent fixes</a></div>
      <p class="small muted" style="margin-top:-6px">Something wrong above? Pick it here. You see what a fix changes before you make it, and you can undo it after.</p>
      ${groups.map(([h, rows]) => (rows.length ? `<h3 class="fix-h">${h}</h3><div class="fix-list">${rows.join('')}</div>` : '')).join('')}</section>`;
}

// The year someone remembers isn't necessarily the year they beat the game.
function editPlayYear(g, e) {
  const o=e.year_options;
  const years=Array.from({length:Math.max(0,o.max-o.min+1)},(_,i)=>i+o.min);
  const launch=o.release ? Number(o.release.slice(0,4)) : null;
  const read=el=>Number(el.querySelector('#memory-year').value) || null;
  const dates=e.baseline_min>0;
  const was=e.meta?.memory || {};
  const period=year=>was.gift_year ? (year===was.gift_year ? 'christmas' : null) :
    was.part==='gift' || (launchPart(was.part) && year!==launch) ? null : was.part;
  const valid=year=>!period(year) || validPart(period(year),year,o.release?.length===10 ? o.release : null,e.first_seen_at || Date.now());
  const preview=year=>{
    if (!year) return dates ? 'These hours will count in your total only. They won’t appear on the calendar.' : 'Save this play without a year.';
    if (!dates) return 'Played in '+year+'. Hours stay unknown.';
    // (many hours of a game out late in the year run on into the next: memoryWindow)
    // (the part of the year and the last year it already has stay, and a dated finish holds it: setMemoryYear)
    const done=e.meta?.kept_playing ? [] : ['beaten','completed','dropped'].map(k=>Number(String(g.dates?.[k]?.on || '').slice(0,4))).filter(Boolean);
    const w=memoryWindow({year:launch,release_on:o.release?.length===10 ? o.release : null},year,e.baseline_min,new Date(e.first_seen_at || Date.now()),was.until >= year ? was.until : null,period(year),done.length ? Math.max(...done) : null);
    if (!w) return 'That period is outside the playable dates for this year.';
    return 'Spread '+exactPlaytime(e.baseline_min)+' from '+fmtDate(w.start.getTime(),DAYF)+' through '+fmtDate(w.end.getTime(),DAYF)+'.';
  };
  const sheet=fixSheet({
    title:'What year did you play?', onRefresh:rerender, refreshLabel:'Review current play',
    lead:'<b>'+esc(g.title)+' · '+esc(e.platform_label)+'</b><br>Your finish date stays separate.',
    choices:[{id:'year',cta:'Save play year',
      input:`<label>Year played<select class="input" id="memory-year">
        <option value="">I don’t remember</option>${years.filter(valid).map(y=>`<option value="${y}" ${y===o.year?'selected':''}>${y}${y===was.gift_year?' · Dec 25–31':y===launch?' · Release year':''}</option>`).join('')}
      </select></label>`,
      ready:el=>read(el)!==o.year,
      waiting:o.year ? 'Choose another year or leave it unknown.' : 'Choose a year if you remember it.',
      request:async(dry,el)=>{
        const year=read(el);
        const body={memory_year:year,expected_copy:e.copy_version,expected_year:o.year,expected_entry:e.ext_id,expected_game:g.id,expected_minutes:e.playtime_min,expected_platform:o.platform};
        const r=await fixCall('/entries/'+e.id+'/history',{method:'PATCH',body})(dry);
        return {...r,year};
      },
      preview:r=>{
        const years=yearsHtml(r.effect);
        return '<p>'+esc(preview(r.year))+'</p>'+(years ? '<details><summary class="link">Chart changes</summary>'+years+'</details>' : '');
      },
    }],
    extra:dates ? '<button class="link linkbtn fx-more" type="button" id="memory-exact">I know the exact dates</button>' : '',
  });
  sheet.el.querySelector('#memory-exact')?.addEventListener('click',()=>{
    sheet.close();
    whenDialog(e.id,{entry:e,game:g,onDone:rerender});
  });
  return sheet;
}

/** The fix sheet for one row of "Fix this game" (and the same fixes from the ⋯ menu). */
export function openFix(g, what, { editGame, deleteGame, pick = null } = {}) {
  const [kind, idStr] = what.split(':');
  const en = g.entries.find((x) => x.id === Number(idStr));
  const hrs = (m) => fmtMin(m, { short: m >= 600 });
  if (kind === 'year' && en?.year_options) return editPlayYear(g,en);
  if (kind === 'hours' && en?.kind === 'playthrough' && !en.excluded) return editPlayHours(g, en);
  if (kind === 'still') return stillPlayingSheet([g.still_playing]);
  if (kind === 'days') return whichDaysSheet(g.which_days[Number(idStr)]);
  if (kind === 'addpt') return playthroughSheet(g);
  if (kind === 'dates') return datesSheet(g);
  const refreshPlay = async () => {
    const wanted = stillWanted();
    try {
      const latest = await api(`/games/${g.id}`, { live: true });
      if (!wanted()) return;
      const pending = kind === 'same'
        ? latest.entries.some(e => e.id === en.id && e.same_play)
        : latest.same_play_questions?.some(q => `samept:${q.playthrough_id}:${q.entry_id}` === what);
      if (pending) return openFix(latest, what);
      toast('This question has already been resolved.');
      rerender();
    } catch (e) { fail(e); }
  };
  if (kind === 'samept') {
    const [, pid, eid] = what.split(':').map(Number);
    const q = g.same_play_questions.find((x) => x.playthrough_id === pid && x.entry_id === eid);
    const call = (same) => fixCall('/same-play', { body: { playthrough_id: pid, entry_id: eid, same, expected: q.version } });
    const acct = esc(q.account_name);
    return fixSheet({
      title: 'Same play, or two?', onRefresh: refreshPlay,
      lead: `You added <b>${fmtMin(q.typed_minutes)}</b> on ${esc(q.played_on)}. <b>${acct}</b> counts <b>${fmtMin(q.reported_minutes)}</b> from before ${BRAND.name} was tracking it, and that may be the same play. Both count until you say.`,
      choices: [
        { id: 'same', label: `Same play: ${acct} already counts it`, desc: `Count ${acct}’s ${fmtMin(q.reported_minutes)}. Your dates hold ${fmtMin(Math.min(q.typed_minutes, q.reported_minutes))} of them.`, cta: 'Count it once', request: call(true) },
        { id: 'two', label: 'Two different plays', desc: `Keep counting both: ${fmtMin(q.typed_minutes)} on ${esc(q.played_on)} and ${acct}’s own hours.`, cta: 'Count both', request: call(false) },
      ],
    });
  }
  if (kind === 'copy' || kind === 'assumed') {
    const many = g.entries.length > 1;
    const assumed = kind === 'assumed';
    const choices = [
      { id: 'count', label: assumed ? 'Count the guess' : 'Count it', desc: assumed ? 'Keep these assumed hours in this game and your totals.' : 'These hours are their own play. They count toward this game and your totals.',
        current: !en.excluded, cta: 'Count it', request: fixCall(`/entries/${en.id}`, { method: 'PATCH', body: { expected_game: expectedGame(g), expected_copy: en.copy_version, excluded: false } }) },
      { id: 'nocount', label: assumed ? 'Don’t count the guess' : 'Don’t count it', desc: assumed ? 'Leave the guessed hours out. If you know the real hours, log them by hand.' : 'It is the same play as another copy (a mirror, an old import). Its hours leave your totals; nothing is deleted.',
        current: !!en.excluded, cta: 'Stop counting it', request: fixCall(`/entries/${en.id}`, { method: 'PATCH', body: { expected_game: expectedGame(g), expected_copy: en.copy_version, excluded: true } }) },
    ];
    if (!assumed && many) {
      choices.push({ id: 'split', label: 'It’s a different game', desc: 'Make it a game of its own, with its hours and sessions.', cta: 'Make it its own game', request: fixCall(`/entries/${en.id}/split`, { body: { expected_game: expectedGame(g), expected_copy: en.copy_version } }) });
    }
    if (!assumed) {
      const pick = gamePickInput('mv', { exclude: [g.id] });
      choices.push({ id: 'move', label: 'It belongs to another game', desc: 'Move it, with its hours, into a game you pick.', cta: 'Move it', waiting: 'Pick the game it belongs to.', ...pick,
        request: (dry, el) => fixCall(`/entries/${en.id}/move`, { body: { game_id: pick.picked(el), expected_game: expectedGame(g), expected_copy: en.copy_version, expected_target: pick.expected() } })(dry) });
    }
    const facts = [en.last_played_at ? `played ${ago(en.last_played_at)}` : '', en.achievements?.total ? `${en.achievements.unlocked} of ${plural(en.achievements.total, 'achievement')}` : ''].filter(Boolean).join(' · ');
    const m = fixSheet({
      onRefresh: rerender,
      title: assumed ? `Are the ${hrs(en.playtime_min)} assumed for ${esc(plat(en.platform).label)} right?` : en.kind==='playthrough' ? 'Move or count this play' : 'What is this copy?',
      lead: assumed ? `${esc(plat(en.platform).label)} reports no playtime for it, so its hours are a guess from its achievements.`
        : `${platDot(en.platform)}<b>${esc(entryName(en))}</b>${en.title !== g.title ? ` · ${esc(en.title)}` : ''} · <b>${en.kind==='playthrough' && !en.playtime_min ? 'Hours unknown' : exactPlaytime(en.playtime_min)}</b>${facts ? ` · ${facts}` : ''}`,
      choices,
      extra: byHandEntry(en) ? `<button type="button" class="link linkbtn fx-more" id="fx-past">${icon('history', 'ic-inline')}Hours played before you added it${icon('chevR', 'ic-inline')}</button>`
        : en.history ? `<button type="button" class="link linkbtn fx-more" id="fx-dates">${icon('history', 'ic-inline')}Wrong dates? Fix when you played it${icon('chevR', 'ic-inline')}</button>` : '',
    });
    m.el.querySelector('#fx-past, #fx-dates')?.addEventListener('click', (e) => {
      const past = e.currentTarget.id === 'fx-past';
      m.close();
      if (past) whenDialog(en.id, { entry: en, game: g, onDone: rerender }); else openFix(g, `hist:${en.id}`);
    });
    return m;
  }
  if (kind === 'same') {
    const sp = en.same_play;
    const review = en.same_play_review;
    const call = (answer) => fixCall('/same-play', { body: { entry_id: en.id, answer, expected: review?.version } });
    const acct = esc(entryName(en));
    const account = review?.account_min ?? sp.platform_min;
    const file = review?.file_min ?? sp.imported_min;
    const keep = review?.keep_min ?? en.playtime_min;
    const note = en.adjustment_min ? ' The choices below include your saved hours correction where it applies.' : '';
    return fixSheet({
      title: 'Same play, or two?', onRefresh: refreshPlay,
      lead: `${platDot(en.platform)}<b>${acct}</b> reported <b>${exactPlaytime(sp.platform_min)}</b>. Your file${sp.from ? ` (${esc(plat(sp.from).label)})` : ''} reported <b>${exactPlaytime(sp.imported_min)}</b>. You currently count <b>${exactPlaytime(keep)}</b>.${note}`,
      choices: [
        { id: 'account', label: `Use ${acct}’s hours`, desc: `Count ${exactPlaytime(account)}. Leave out the file’s extra hours.`, cta: `Count ${exactPlaytime(account)}`, request: call('account') },
        { id: 'most', label: 'Keep my current total', desc: `Keep ${exactPlaytime(keep)}. These sources describe the same play.`, cta: `Keep ${exactPlaytime(keep)}`, request: call('most') },
        { id: 'separate', label: 'Two different plays', desc: `Count ${exactPlaytime(account + file)} in total. Keep ${exactPlaytime(account)} here and ${exactPlaytime(file)} on a separate copy.`, cta: `Count ${exactPlaytime(account + file)}`, request: call('separate') },
      ],
    });
  }
  if (kind === 'hist') {
    const h = en.history;
    const memory = en.kind === 'playthrough';
    // With no dates there is nothing to restore or distribute in charts.
    if (memory && en.year_options && !h.manual && !h.window) return editPlayYear(g,en);
    if (memory && !h.manual && !h.window) return whenDialog(en.id, {entry:en,game:g,onDone:rerender});
    const warn = h.conflicts?.length && !h.acknowledged && h.mode !== 'undated';
    const call = (body) => fixCall(`/entries/${en.id}/history`, { method: 'PATCH', body: { ...body, expected_game: expectedGame(g), expected_copy: en.copy_version } });
    const choices = [];
    if (h.window && !h.manual && h.mode !== 'undated' && !h.enrich_pending) choices.push({ id: 'confirm', label: 'The guess is right', desc: `Keep these dates. ${BRAND.name} stops re-guessing them.`, cta: 'Keep these dates', request: call({ confirm: true }) });
    choices.push({ id: 'set', label: 'I know when I played it', desc: 'Say when you started and stopped, or split it into stretches (100 hours in 2024, then 1 in 2026). The clues are right beside you.', cta: 'Set the dates…', open: () => whenDialog(en.id, { entry: en, game: g, onDone: rerender }) });
    if (warn) choices.push({ id: 'ack', label: 'My dates are right', desc: 'The evidence disagrees, but you know better. It won’t be pointed out again.', cta: 'Keep my dates', request: call({ acknowledge: true }) });
    choices.push(h.mode === 'undated'
      ? { id: 'chart', label: 'Show it in charts', desc: 'Spread the hours across their dates again.', cta: 'Show in charts', request: call({ mode: 'auto' }) }
      : { id: 'undated', label: 'Leave it out of charts', desc: 'The hours still count toward the game and your lifetime total, just not on any day or month.', cta: 'Leave out of charts', request: call({ mode: 'undated' }) });
    if (!memory && ((h.manual && !byHandEntry(en)) || h.mode === 'undated')) choices.push({ id: 'reset', label: `Go back to ${BRAND.name}’s guess`, desc: `Forget your dates. ${BRAND.name} dates the hours from the clues again.`, cta: `Use ${BRAND.name}’s guess`, request: call({ reset: true }) });
    return fixSheet({
      onRefresh: rerender,
      title: `When did you play these ${memory ? exactPlaytime(h.minutes) : hrs(h.minutes)}?`,
      lead: memory ? `<span class="hx-why">${esc(entryName(en))}. These dates tell ${BRAND.name} where to show your hours in charts. Your total stays the same.</span><span class="hx-now">${datedLine(en)}</span>${warn ? conflictList(h.conflicts) : ''}` :
        `<span class="hx-why">${platDot(en.platform)}${esc(entryName(en))} reports ${hrs(h.minutes)} played before ${BRAND.name} started watching, but not when. The hours are real and always count; the dates only decide which days, months and years they show up in.</span>
        <span class="hx-now">${datedLine(en)}</span>${warn ? conflictList(h.conflicts) : ''}`,
      choices,
    });
  }
  if (kind === 'name') return editGame();
  if (kind === 'igdb') return metaModal(g);
  if (kind === 'merge') {
    const pick = gamePickInput('mg', { exclude: [g.id], q: g.title.split(/[:\-–]/)[0].trim() });
    return fixSheet({
      title: `Same game as ${esc(g.title)}?`,
      lead: 'Pick the entry that is really this game: another edition, the PS4 and PS5 versions, Steam and Game Pass. Its copies, hours and sessions move here.',
      choices: [{ id: 'merge', label: 'Merge into this game', cta: 'Merge', waiting: 'Pick the game to merge in.', ...pick, request: (dry, el) => fixCall(`/games/${g.id}/merge`, { body: { source_ids: [pick.picked(el)], expected_game: expectedGame(g), expected_sources: [pick.expected()] } })(dry) }],
    });
  }
  if (kind === 'remove') {
    const synced = g.entries.some((e) => e.account_id);
    const version = g.delete_version;
    return fixSheet({
      title: `Hide or delete ${esc(g.title)}?`,
      pick,
      choices: [
        g.hidden
          ? { id: 'show', label: 'Show it in the library', desc: 'Put it back on your shelves.', cta: 'Show it', request: fixCall(`/games/${g.id}`, { method: 'PATCH', body: { expected_game: expectedGame(g), hidden: false } }) }
          : { id: 'hide', label: 'Hide it from the library', desc: 'Its hours still count. For tools, demos and things that aren’t really games.', cta: 'Hide it', request: fixCall(`/games/${g.id}`, { method: 'PATCH', body: { expected_game: expectedGame(g), hidden: true } }) },
        { id: 'apart', label: g.merge_locked ? 'Let new copies join it' : 'Keep new copies apart', desc: g.merge_locked ? 'A new copy with this title joins this game again.' : 'A new copy with this title (another platform, an import) becomes a game of its own instead of joining this one.',
          cta: g.merge_locked ? 'Let them join' : 'Keep them apart', request: fixCall(`/games/${g.id}`, { method: 'PATCH', body: { expected_game: expectedGame(g), merge_locked: !g.merge_locked } }) },
        { id: 'delete', label: 'Delete it', danger: true, desc: synced ? 'Removes it with its sessions and hours. It comes from a synced account, so the next sync brings it back: hiding it is usually what you want.' : 'Removes it with its sessions and hours.',
          cta: 'Delete game', request: async (dry) => { const r = await fixCall(`/games/${g.id}?if_version=${encodeURIComponent(version)}${synced ? '&force=true' : ''}`, { method: 'DELETE' })(dry); return dry && synced ? { ...r, warn: 'The next sync brings it back.' } : r; }, done: () => navigate('/library', { replace: true }) },
      ],
    });
  }
  return deleteGame?.();
}

/** So many times the typical length: "1.4×"; the first hours of a long game are "under 0.1×", never "0×". */
const timesTypical = (minutes, typical) => { const x = Math.round((minutes / typical) * 10) / 10; return x ? `${x.toLocaleString()}×` : 'under 0.1×'; };
const ORD = (n) => { const t = n % 100; return `${n}${t >= 11 && t <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`; };
/**
 * The game in a sentence or two, before any number: where it stands in your life, where you are
 * with it, and the one figure that says the most. Plain words; nothing when there is nothing to say.
 */
export function verdict(g, { s, st, sp, ach, fc, typical }) {
  const total = s?.total_minutes || 0;
  const yrs = (a, b) => (a && b && a.slice(0, 4) !== b.slice(0, 4) ? ` from ${a.slice(0, 4)} to ${b.slice(0, 4)}` : a ? ` in ${a.slice(0, 4)}` : '');
  const out = [];
  // how long it has been quiet: its last day with play (history too), or what a platform says
  const lastDay = [fc?.last_played_day, sp?.last_day, g.last_played_at ? dayKey(g.last_played_at) : null].filter(Boolean).sort().at(-1) || null;
  const idle = lastDay ? Math.round((Date.now() - new Date(`${lastDay}T12:00`).getTime()) / 86_400_000) : null;
  // a year and more: said once, with the years it was played ("Played in 2013, not since.")
  const long = idle != null && idle >= 365;
  let saidSince = false;
  // where it stands
  // (the hours themselves are the big figure just below: not said twice)
  // (the rank is over everything you ever played, the years are only this game's)
  // (not started: all of it is ahead, so "8h from the end" says nothing)
  if (!total && fc?.state === 'idle' && !fc.replay) fc = null;
  // (most of it has no date: the days that have one are not when it was played)
  const undated = (s?.baseline_minutes || 0) * 2 > total;
  const span = undated ? '' : yrs(sp?.first_day, sp?.last_day);
  const played = span && `, played${span}`;
  if (st?.rank === 1 && st.of > 1) out.push(`<b>Your most played game</b> of all time${played}.`);
  else if (st?.rank && st.rank <= 10 && st.of >= 10) out.push(`<b>Your ${ORD(st.rank)} most played game</b> of all time${played}.`);
  else if (total && sp?.first_day && !undated && !['completed', 'beaten'].includes(g.status)) {
    if (g.status === 'playing') out.push(`Playing since ${sp.first_day.slice(0, 4)}.`);
    else { out.push(`Played${yrs(sp.first_day, sp.last_day)}${long ? ', not since' : ''}.`); saidSince = long; }
  }
  // where you are with it
  if (g.status === 'completed' || (ach?.completed && ach.total)) out.push(ach?.completed ? 'Completed, every achievement.' : 'Completed.');
  else if (g.status === 'beaten') out.push(typical && total ? `Beaten, in ${timesTypical(total, typical)} its typical length.` : 'Beaten.');
  else if (fc?.available && fc.state === 'playing') {
    // (the forecast's own words start "About ...": said once)
    const span = fc.text.match(/^(?:about )?(.*?) to finish/i)?.[1];
    out.push(`About <b>${esc(span)}</b> to finish at your pace, around <span class="whole">${fmtDate(new Date(`${fc.finish_day}T12:00`).getTime(), { month: 'short', day: 'numeric' })}</span>.`);
  } else if (fc?.available && fc.state === 'idle' && !long) {
    // how far from the end, and how long it has been quiet ("about": the hours played are mostly assumed)
    const about = fc.assumed_minutes * 2 >= fc.played_minutes && fc.played_minutes > 0;
    const quiet = idle != null && idle > 35 ? `, not played for ${idle < 61 ? `${Math.round(idle / 7)} weeks` : longSpan(idle)}` : ', and not played in four weeks';
    out.push(`${about ? 'About ' : ''}${fmtMin(fc.remaining_minutes, { short: about })} from the end${quiet}.`);
  } else if (g.status === 'dropped') out.push('Set aside.');
  else if (!total && sp?.unlock_first_day) {
    // no time on record, but its achievements say it was played, and when
    out.push(`Played${yrs(sp.unlock_first_day, sp.unlock_last_day)}${long ? ', not since' : ''}.`); saidSince = long;
  } else if (!total && g.meta?.release_date > Date.now()) out.push(`Comes out <span class="whole">${fmtDate(g.meta.release_date, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>.`);
  else if (!total && typical) out.push(`${g.status === 'playing' ? 'Playing, with no time on record yet' : g.last_played_at ? 'No time on record' : 'Not started'}. It usually takes about ${fmtMin(typical, { short: true })}.`);
  else if (long && !saidSince) out.push(`Last played ${longSpan(idle)} ago.`);
  // one more figure, when there is room
  if (out.length < 2 && ach?.total && ach.unlocked && !ach.completed) out.push(`${Math.round(ach.percent || 0)}% of its achievements unlocked.`);
  return out.slice(0, 2).join(' ');
}

/** GET /games/:id/forecast as a card: how long until the game is finished, and what that rests on. */
function forecastCard(f) {
  const span = f.text.match(/^(.*?) to finish/)?.[1];
  const lead = f.state === 'playing' ? `<b>${esc(span)}</b> to finish at this pace, around <span class="whole">${fmtDate(new Date(`${f.finish_day}T12:00`).getTime(), { month: 'short', day: 'numeric' })}</span>.`
    : f.state === 'idle' ? `<b>${f.assumed_minutes * 2 >= f.played_minutes ? 'About ' : ''}${fmtMin(f.remaining_minutes)}</b> left. ${esc(f.quiet || 'Not played in the last four weeks.')}`
      : `<b>Past</b> the ${f.personal_pace ? 'length expected at your pace' : 'typical length'}.`;
  const length = f.personal_pace ? `${fmtMin(f.expected_minutes)} at your pace (${f.pace_ratio}× the typical ${fmtMin(f.typical_minutes)})` : `the typical ${fmtMin(f.typical_minutes)}`;
  // not started: what it would take you, set against what it takes most people
  if (!f.played_minutes && !f.replay && f.state === 'idle') return `<div class="card" id="g-forecast"><div class="card-h"><h2>Finish forecast</h2><span class="tiny muted">${f.basis === 'main' ? 'main story' : 'main + extras'}</span></div>
    <p class="ins-lead">It would take you about <b>${fmtMin(f.expected_minutes, { short: f.expected_minutes >= 600 })}</b>.</p>
    <p class="small muted" style="margin:0">The typical time is ${fmtMin(f.typical_minutes, { short: f.typical_minutes >= 600 })}, and you take ${f.pace_ratio}× that.</p></div>`;
  return `<div class="card" id="g-forecast"><div class="card-h"><h2>Finish forecast</h2><span class="tiny muted">${f.basis === 'main' ? 'main story' : 'main + extras'}</span></div>
    <p class="ins-lead">${lead}</p>
    <div class="split-bar" role="img" aria-label="${f.percent}% of the expected length played"><i style="width:${f.percent}%;background:var(--accent-mark)"></i></div>
    <p class="small muted" style="margin:8px 0 0">${fmtMin(f.played_minutes)} of ${length}${f.state === 'playing' ? ` · ${fmtMin(f.weekly_minutes)} a week lately` : ''}${f.assumed_minutes > 0 ? ` · ${f.assumed_minutes >= f.played_minutes ? 'all' : fmtMin(f.assumed_minutes)} of it assumed from achievements` : ''}</p></div>`;
}

// ---------- IGDB metadata ----------
const BY = { steam: 'its Steam id', title: 'its title', manual: 'you', import: 'the app you imported it from' };
const tagLink = (kind, name) => `<a class="chip" href="${tagHref(kind, name)}" data-link>${esc(name)}</a>`;
const hrs = (m) => fmtMin(m, { short: m >= 600 });

/**
 * Without IGDB the game page has no time to beat, genres or release date, and nothing says they could
 * be there: one card says what they are and where to turn them on, until it is set up or put off.
 */
const IGDB_LATER = 'vestigo-igdb-later';
const IGDB_LATER_DAYS = 60;
function igdbSetupCard(g, ig) {
  if (g.meta || !ig || !shows('lengths') || !shows('genres') || ig.configured || ig.from_env) return '';
  // (not on the iPhone's own engine: setting it up means a Twitch developer account, a desk job)
  if (state.runtime === 'ios') return '';
  try { if (Date.now() - Number(localStorage.getItem(IGDB_LATER) || 0) < IGDB_LATER_DAYS * 86_400_000) return ''; } catch { /* private mode */ }
  // (one row: the game page has a height budget on a phone)
  return `<div class="card igdb-setup" id="g-igdb-setup"><span class="mi">${icon('info', 'ic-18')}</span><a class="grow" href="/settings#metadata" data-link><b>Add time to beat and genres</b><span class="small muted igdb-why"> · free from IGDB, about 2 minutes</span></a><button type="button" class="btn icon ghost sm" data-igdb-later aria-label="Not now" title="Not now">${icon('x')}</button></div>`;
}

// A catalog record can describe a later port or remake. Comparing its
// completion estimate with every hour on the original would be misleading.
function separateCatalogRelease(g) {
  if (!g.meta?.igdb_id) return false;
  if (g.franchise?.parts?.length>1) return true;
  const originals=g.entries.some(e=>!e.excluded && e.meta?.release);
  const years=g.edition?.years || [];
  const catalogYear=g.meta.release_date && new Date(g.meta.release_date).getUTCFullYear();
  if (originals && (!years.length || !catalogYear)) return true;
  return years.length>1 || !!(catalogYear && years.length && !years.includes(catalogYear));
}

/**
 * Steam's players in one line: Valve's word for it, the share that recommend it and how many said so. The
 * last months get a line of their own only when they tell another story than all of them do.
 */
function steamReviewLine(g) {
  const r = g.steam_reviews;
  if (!r) return '';
  const lately = r.recent && r.recent.total >= 30 && Math.abs(r.recent.percent - r.percent) >= 10
    ? `<span class="tiny muted steam-lately">Lately ${r.recent.percent > r.percent ? 'better' : 'worse'}: ${r.recent.percent}% of ${r.recent.total.toLocaleString()} in the last ${Math.round(r.recent.days / 30)} months</span>` : '';
  return `<a class="link" href="${esc(r.url)}" target="_blank" rel="noopener">${r.label ? `${esc(r.label)} · ` : ''}${r.percent}% positive</a> <span class="tiny muted">of ${plural(r.total, 'review')}</span>${lately}`;
}

/** About: genres and the rest of the IGDB record, the typical time to beat against yours. Nothing without IGDB. */
function aboutCard(g) {
  const m = g.meta;
  const details = shows('genres');
  const steam = details ? steamReviewLine(g) : '';
  const steamRow = steam ? `<dl class="kv"><dt>Steam reviews</dt><dd>${steam}</dd></dl>` : '';
  if (!m) return steam ? `<div class="card" id="g-about"><div class="card-h"><h2>About</h2></div>${steamRow}</div>` : '';
  if (!m.igdb_id) {
    if (!details) return '';
    return `<div class="card" id="g-about"><div class="card-h"><h2>About</h2></div>${steamRow}<p class="small muted" style="margin:0">${m.matched_by === 'manual' ? 'You said IGDB has no entry for this game.' : 'IGDB has no game with this title.'} <button class="link linkbtn" id="g-meta-fix">Find it on IGDB</button></p></div>`;
  }
  const separate=separateCatalogRelease(g);
  const people = [
    m.developers.length && ['Developer', m.developers.map((n) => `<a class="link" href="${g.status === 'wishlist' ? tagHref('developer', n) : '/legend/developer/d-' + encodeURIComponent(n.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase())}" data-link>${esc(n)}</a>`).join(', ')],
    m.publishers.length && m.publishers.join() !== m.developers.join() && ['Publisher', m.publishers.slice(0, 2).map(esc).join(', ')],
    m.franchises.length && ['Series', m.franchises.slice(0, 2).map((n) => `<a class="link" href="${tagHref('franchise', n)}" data-link>${esc(n)}</a>`).join(', ')],
    // (IGDB's date is a calendar day at midnight UTC: shown as that day wherever you are)
    m.release_date && [separate ? 'IGDB release' : 'Released', fmtDate(m.release_date, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })],
    m.rating != null && ['IGDB rating', `${Math.round(m.rating)}<span class="tiny muted"> / 100${m.rating_count ? ` · ${m.rating_count.toLocaleString()} ratings` : ''}</span>`],
    steam && ['Steam reviews', steam],
  ].filter(Boolean);
  const own = g.franchise?.parts?.find((p) => p.main);
  const scopedMatch=own?.year && m.release_date && own.year===new Date(m.release_date).getUTCFullYear();
  const t = (separate && !scopedMatch) || !shows('lengths') ? null : m.time_to_beat;
  const mine = own ? own.minutes : g.summary?.total_minutes || g.minutes || 0;
  let ttb = '';
  if (t) {
    const marks = [['Main story', t.main], ['Main + extras', t.extra], ['Everything', t.complete]].filter(([, v]) => v);
    const max = Math.max(mine, ...marks.map(([, v]) => v));
    const ref = t.main || t.extra || t.complete;
    const say = !mine ? '' : mine >= (t.complete || Infinity) ? 'more than a completionist run' : mine >= ref ? `${(mine / ref).toFixed(1)}× the ${t.main ? 'main story' : 'typical time'}` : `about ${hrs(ref - mine)} short of the ${t.main ? 'main story' : 'typical time'}`;
    ttb = `<h3 class="ach-h">Time to beat</h3>
      <div class="ttb">${marks.map(([l, v]) => `<div class="mrow"><span class="ml">${l}</span><span class="mbar"><i style="width:${(v / max) * 100}%;background:var(--accent2)"></i></span><span class="mv">${hrs(v)}</span></div>`).join('')}
      ${mine ? `<div class="mrow"><span class="ml"><b>You</b></span><span class="mbar"><i style="width:${(mine / max) * 100}%;background:var(--accent-mark)"></i></span><span class="mv"><b>${hrs(mine)}</b></span></div>` : ''}</div>
      ${say ? `<p class="tiny muted" style="margin:4px 0 0">You have played ${say}, by IGDB’s typical times${own ? ` (the ${own.year} release only)` : ''}.</p>` : ''}`;
  }
  if (!details) return ttb ? `<div class="card" id="g-about">${ttb.replace('<h3 class="ach-h">Time to beat</h3>', '<div class="card-h"><h2>Time to beat</h2></div>')}</div>` : '';
  const chips = [...m.genres.map((n) => tagLink('genre', n)), ...m.perspectives.map((n) => tagLink('perspective', n)), ...m.modes.map((n) => tagLink('mode', n))];
  return `<div class="card" id="g-about"><div class="card-h"><h2>About</h2><span class="row" style="gap:12px">${state.settings?.gametrack_username ? `<a href="https://gametrack.app/game/${m.igdb_id}" target="_blank" rel="noopener">GameTrack ${icon('external', 'ic-inline')}</a>` : ''}${m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener">IGDB ${icon('external', 'ic-inline')}</a>` : ''}</span></div>
    ${separate && !scopedMatch && shows('lengths') ? `<p class="small muted edition-hint">These details are for ${esc(m.name || 'the IGDB listing')}. Your play history may cover another release, so we’ve left out the time comparison.</p>` : ''}
    ${chips.length ? `<div class="chips" style="margin-bottom:10px">${chips.join('')}</div>` : ''}
    ${people.length ? `<dl class="kv">${people.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>` : ''}
    ${m.themes.length ? `<p class="tiny muted" style="margin:8px 0 0">${m.themes.slice(0, 6).map(esc).join(' · ')}</p>` : ''}
    ${ttb}
    ${m.summary ? `<details style="margin-top:10px"><summary class="small muted" style="cursor:pointer">Summary</summary><p class="small" style="margin:6px 0 0">${esc(m.summary)}</p></details>` : ''}
    <p class="tiny muted" style="margin:12px 0 0">From IGDB${m.name && m.name !== g.title ? ` as “${esc(m.name)}”` : ''}, matched by ${BY[m.matched_by] || m.matched_by}. <button class="link linkbtn" id="g-meta-fix">Wrong game?</button></p></div>`;
}

/** Pick the IGDB game by hand, say there is none, or go back to matching automatically. */
function metaModal(g) {
  const m = modal({
    title: 'Match on IGDB',
    body: `<form class="row" id="mm-f" style="gap:8px"><input class="input grow" id="mm-q" data-search value="${esc(g.title)}" aria-label="Title to search for"><button class="btn">${icon('search')}Search</button></form>
      <div class="list" id="mm-r" style="margin-top:10px" aria-live="polite"></div>`,
    foot: `${g.meta?.locked ? '<button class="btn ghost" id="mm-auto">Match automatically</button>' : ''}<button class="btn ghost" id="mm-none">It isn’t on IGDB</button><span class="grow"></span><button class="btn" data-close>Cancel</button>`,
    onMount(el) {
      const out = el.querySelector('#mm-r');
      let seq = 0; // the latest search wins: the one run on opening must not replace yours
      const search = async () => {
        const my = ++seq;
        out.innerHTML = '<p class="small muted pulse">Searching IGDB…</p>';
        try {
          const r = await api(`/igdb/search?q=${encodeURIComponent(el.querySelector('#mm-q').value)}`);
          if (my !== seq || !el.isConnected) return;
          out.innerHTML = r.length ? r.map((x) => `<div class="item"><div class="grow"><div class="ttl ellipsis">${esc(x.name)}</div><div class="sub">${x.year || 'year unknown'}${x.main ? '' : ' · DLC, bundle or other edition'}${x.id === g.meta?.igdb_id ? ' · matched now' : ''}</div></div><button class="btn sm" data-pick="${x.id}">Use this</button></div>`).join('') : '<p class="small muted">Nothing found: try another spelling.</p>';
        } catch (e) { if (my === seq && el.isConnected) out.innerHTML = `<p class="small" style="color:var(--bad-ink)">${esc(e.message)}</p>${e.status === 422 ? '<p class="small"><a class="link" href="/settings#metadata" data-link data-close>Open Game details in Settings</a></p>' : ''}`; }
      };
      const path = `/games/${g.id}/meta${g.meta_version ? '?if_version=' + encodeURIComponent(g.meta_version) : ''}`;
      let saving = false;
      const set = async (body, msg) => {
        if (saving) return;
        saving = true;
        const controls = el.querySelectorAll('#mm-f input, #mm-f button, [data-pick], #mm-none, #mm-auto');
        controls.forEach(b => { b.disabled = true; });
        try {
          const r = await api(path, body);
          if (!el.isConnected) return;
          m.close();
          changeToast(r.change, rerender, msg);
          rerender();
        } catch (e) {
          if (!el.isConnected) return;
          if (e.status === 409) {
            seq++;
            out.innerHTML = '<p class="small">This game changed while you were choosing. Your selection wasn’t applied.</p><button class="btn primary">Reopen the game</button>';
            const reopen = out.querySelector('button');
            reopen.onclick = () => { m.close(); rerender(); };
            reopen.focus();
            return;
          }
          saving = false;
          controls.forEach(b => { b.disabled = false; });
          fail(e);
        }
      };
      el.querySelector('#mm-f').addEventListener('submit', (e) => { e.preventDefault(); search(); });
      out.addEventListener('click', (e) => { const b = e.target.closest('[data-pick]'); if (b) set({ method: 'PUT', body: { igdb_id: Number(b.dataset.pick) } }, 'Matched'); });
      el.querySelector('#mm-none').addEventListener('click', () => set({ method: 'PUT', body: { igdb_id: null } }, 'Marked as not on IGDB'));
      el.querySelector('#mm-auto')?.addEventListener('click', () => set({ method: 'DELETE' }, 'It will be matched again shortly'));
      search();
    },
  });
}
