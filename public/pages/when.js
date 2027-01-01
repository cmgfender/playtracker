// "When did you play this?" with everything known about it: the release, the day it was added to
// the library, first and last played, the first and last achievement, the first tracked session -
// so history is dated from evidence instead of a guess. Also the period picker of the Improve
// history answers, and Add a game (your library and IGDB as you type, the hours played before).
import { esc, gameIdentity, fmtMin, fmtDate, plat, platDot, cover, icon, api, toast, fail, fieldProblem, modal, plural, STATUSES, navigate, rerender, stillWanted } from '../app.js';
import { exactPlaytime } from '../playtext.js';
import { memoryKey, memorySearch } from '../memories.js';
import { changeToast, effectHtml, playedOnList, uncertainSave, reviewSave } from './fix.js';
import { BRAND } from '../brand.js';

const DAYF = { year: 'numeric', month: 'short', day: 'numeric' };
const MONF = { year: 'numeric', month: 'short' };
const day = (t) => fmtDate(t, DAYF);
const DAY = 864e5;
/** An IGDB release (a calendar day at midnight UTC) as noon of that day here. */
const igdbDay = (t) => { if (!t) return null; const d = new Date(t); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12).getTime(); };

/** A time as the value of an <input type=date> (its local day). */
export const dateValue = (t) => (t ? new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : '');
/** An <input type=date> value as the API takes it: noon on a start day, 8 pm on an end day. */
const apiTime = (v, end) => (v ? `${v}T${end ? '20' : '12'}:00:00` : null);

// ---------------------------------------------------------------------
// Period picker: "Mostly played in [2018] [Apr – Jun] [ ] until [2019]"
// ---------------------------------------------------------------------
export const PERIODS = [['year', 'Whole year', 0, 11], ['q1', 'Jan – Mar', 0, 2], ['q2', 'Apr – Jun', 3, 5], ['q3', 'Jul – Sep', 6, 8], ['q4', 'Oct – Dec', 9, 11],
  ...['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map((m, i) => [`m${i}`, m, i, i])];

/** The years to offer: from the oldest evidence (or `back` years) to `hi`, newest first; with no guess, "Year…" first, to be picked. */
export function yearOptions(hi, lo, guess) {
  const out = guess == null ? ['<option value="" selected>Year…</option>'] : [];
  for (let y = hi; y >= lo; y--) out.push(`<option value="${y}" ${y === guess ? 'selected' : ''}>${y}</option>`);
  return out.join('');
}

export function periodPicker({ hi, lo, guess, until = null, label = 'Mostly played in', extra = [] }) {
  return `<span class="small">${label}</span>
    <select class="input sm" name="y" style="width:auto" aria-label="Year">${yearOptions(hi, lo, guess)}</select>
    <select class="input sm" name="p" style="width:auto" aria-label="Period">${[...PERIODS,...extra].map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
    <label class="small row" style="gap:4px"><input type="checkbox" name="span" ${until ? 'checked' : ''}> until</label>
    <select class="input sm${until ? '' : ' hide'}" name="y2" style="width:auto" aria-label="Until year">${yearOptions(hi, lo, until ?? guess)}</select>`;
}

/** Toggle the until-year with its checkbox (call from a change listener). */
export function periodChange(e) {
  if (e.target.name === 'span') e.target.closest('[data-period]')?.querySelector('[name=y2]')?.classList.toggle('hide', !e.target.checked);
}

/** When a year or a month begins: its 1st at noon (at midnight while that noon is still to come). */
export function periodStart(y, m0 = 0) {
  const noon = new Date(y, m0, 1, 12).getTime();
  return noon > Date.now() ? new Date(y, m0, 1).getTime() : noon;
}

/** The picked period as [start, end] times: the 1st at noon to the last day at 8 pm (never after now); null with no year picked. */
export function readPeriod(root) {
  if (!root.querySelector('[name=y]').value) return null;
  const y = Number(root.querySelector('[name=y]').value);
  const [, , m0, m1] = PERIODS.find(([k]) => k === root.querySelector('[name=p]').value);
  const y2 = root.querySelector('[name=span]').checked && root.querySelector('[name=y2]').value ? Math.max(y, Number(root.querySelector('[name=y2]').value)) : y;
  const start = periodStart(y, m0);
  const end = Math.min(Date.now(), new Date(y2, m1 + 1, 0, 20).getTime());
  return [start, Math.max(start, end)];
}

// ---------------------------------------------------------------------
// Your eras ("College", "After the wedding") as a time to pick: GET /legends/eras
// ---------------------------------------------------------------------
/** Your own eras, oldest first ([] when there are none or they can't be read). */
export const myEras = () => api('/legends/eras').then((r) => r.items || []).catch(() => []);

/** An era as [start, end] times: its first day at noon to its last at 8 pm (still going, or ending later: now). */
export function eraSpan(era) {
  const start = new Date(`${era.from}T12:00:00`).getTime();
  const end = era.to ? Math.min(Date.now(), new Date(`${era.to}T20:00:00`).getTime()) : Date.now();
  return [start, Math.max(start, end)];
}

/** "2012 – 2016", "2019 – now", "2021". */
export function eraYears(era) {
  const a = era.from.slice(0, 4); const b = era.to ? era.to.slice(0, 4) : 'now';
  return a === b ? a : `${a} – ${b}`;
}

// ---------------------------------------------------------------------
// The evidence: a strip of unlocks by month (or year) with the dates on it, and the list
// ---------------------------------------------------------------------
const STRIP_MARKS = ['release', 'release_igdb', 'added', 'first_played', 'last_played', 'first_tracked'];

/** Achievements per month (or year) before tracking, the window shaded, the platform's dates as ticks. */
export function evidenceStrip(ctx, win) {
  const times = ctx.unlocks?.times || [];
  const hi = ctx.tracking_start;
  const pts = [...ctx.marks.filter((m) => m.key !== 'account' && m.key !== 'tracking' && m.at < hi).map((m) => m.at), ...(times.length ? [times[0]] : []), ...(win || []).filter(Boolean)];
  if (!pts.length) return '';
  const lo = Math.min(...pts);
  if (!(hi > lo)) return '';
  const byYear = hi - lo > 6 * 365 * DAY;
  const d0 = new Date(lo);
  const bins = [];
  for (let t = byYear ? new Date(d0.getFullYear(), 0, 1).getTime() : new Date(d0.getFullYear(), d0.getMonth(), 1).getTime(); t <= hi;) {
    const d = new Date(t);
    const next = (byYear ? new Date(d.getFullYear() + 1, 0, 1) : new Date(d.getFullYear(), d.getMonth() + 1, 1)).getTime();
    bins.push([t, next]);
    t = next;
  }
  const counts = bins.map(([a, b]) => times.filter((x) => x >= a && x < b).length);
  const max = Math.max(1, ...counts);
  const x0 = bins[0][0]; const x1 = bins.at(-1)[1];
  const pct = (t) => ((Math.min(Math.max(t, x0), x1) - x0) / (x1 - x0)) * 100;
  const binName = ([a]) => (byYear ? String(new Date(a).getFullYear()) : fmtDate(a, MONF));
  const band = win && (win[0] || win[1]) ? `<span class="win" style="left:${pct(win[0] ?? x0)}%;width:${Math.max(0.6, pct(win[1] ?? hi) - pct(win[0] ?? x0))}%"></span>` : '';
  const ticks = ctx.marks.filter((m) => STRIP_MARKS.includes(m.key)).map((m) => `<b class="mk k-${m.key}" style="left:${pct(m.at)}%" title="${esc(m.label)}: ${day(m.at)}"></b>`).join('');
  const years = byYear ? bins.map(([a]) => new Date(a).getFullYear()) : [...new Set(bins.map(([a]) => new Date(a).getFullYear()))];
  const axis = years.length > 1 ? [years[0], ...(years.length > 2 ? [years[Math.floor(years.length / 2)]] : []), years.at(-1)] : [binName(bins[0]), binName(bins.at(-1))];
  return `<div class="htl" role="img" aria-label="${esc(times.length ? `${plural(times.length, 'achievement')} before tracking, ${byYear ? 'by year' : 'by month'}` : 'The dates known about this game')}">
      <div class="bars">${counts.map((n, i) => `<i style="height:${n ? Math.max(10, (n / max) * 100) : 0}%" title="${binName(bins[i])}: ${plural(n, 'achievement')}"></i>`).join('')}</div>
      ${band}${ticks}<div class="ax">${axis.map((a) => `<span>${esc(a)}</span>`).join('')}</div></div>
    <div class="htl-key tiny muted">${times.length ? '<span><i class="sw k-unlock"></i>Achievements</span>' : ''}<span><i class="sw k-win"></i>Dates set</span><span><i class="sw k-tick"></i>Release, added, played</span></div>`;
}

/** "21 achievements before tracking: Jul 2017 (15), Aug 2017 (4)…" */
function unlockLine(u) {
  if (!u?.before_tracking) return '';
  const top = [...u.by_month].sort((a, b) => b.n - a.n || a.key.localeCompare(b.key)).slice(0, 3)
    .sort((a, b) => a.key.localeCompare(b.key)).map((x) => `${fmtDate(new Date(`${x.key}-15T12:00`).getTime(), MONF)} (${x.n})`);
  return `${plural(u.before_tracking, 'achievement')} before tracking${u.by_month.length > 3 ? `, over ${u.by_month.length} months; most in` : ':'} ${top.join(', ')}`;
}

/** One line of evidence for a list row: "Released 2017 · achievements Jul 2017 – Sep 2017 (21) · last played Dec 2023 (Xbox)". */
export function evidenceLine(it) {
  const m = Object.fromEntries((it.marks || []).map((x) => [x.key, x]));
  const month = (t) => fmtDate(t, MONF).replace(/ /g, '\u00a0'); // "Mar 2026" stays on one line
  const rel = m.release || m.release_igdb;
  const parts = [
    rel && `released ${new Date(rel.at).getFullYear()}`,
    m.added && `added ${month(m.added.at)}`,
    m.first_played && `first played ${month(m.first_played.at)}`,
    m.first_unlock && (m.last_unlock ? `achievements ${month(m.first_unlock.at)} – ${month(m.last_unlock.at)} (${it.unlocks?.before_tracking})` : `an achievement ${month(m.first_unlock.at)}`),
    m.last_played && `last played ${month(m.last_played.at)}`,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ').replace(/^./, (c) => c.toUpperCase()) : '';
}

/** The earliest and latest evidence of play (first played / first unlock … last unlock / last played), or null. */
export function evidenceSpan(ctx) {
  const pick = (keys, f) => {
    const ms = keys.map((k) => ctx.marks.find((m) => m.key === k)).filter((m) => m && m.at <= ctx.tracking_start);
    return ms.length ? ms.reduce((a, b) => (f(b.at, a.at) ? b : a)) : null;
  };
  const s = pick(['first_played', 'first_unlock'], (x, y) => x < y);
  const e = pick(['last_unlock', 'last_played'], (x, y) => x > y);
  if (!s || !e || e.at <= s.at) return null;
  const name = { first_played: 'first played', first_unlock: 'the first achievement', last_unlock: 'the last achievement', last_played: 'last played' };
  // [start, end, "from the first achievement to last played"]
  return [s.at, e.at, `from ${name[s.key]} to ${name[e.key]}`];
}

/** How sure a guessed date is, in words: the clues behind it rather than a grade. */
export const sureWord = (c) => ({ high: 'from strong clues', medium: 'from some clues', low: 'a rough guess for now' }[c] || 'a guess');

/** What a copy's history dates are now, in a sentence: Vestigo's guess, yours, or none. */
export function nowDated(h, { fmt = MONF } = {}) {
  if (!h) return '';
  if (h.mode === 'undated') return 'Left out of charts by you: the hours count, on no date';
  const mine = h.manual && !h.manual.confirmed ? h.manual : null;
  const w = mine ? [mine.start, mine.end] : h.window;
  if (!w || (!w[0] && !w[1])) return 'No dates yet: the hours count, on no date';
  const span = `<b>${w[0] ? fmtDate(w[0], fmt) : '…'} – ${w[1] ? fmtDate(w[1], fmt) : '…'}</b>`;
  if (h.manual?.stretches?.length) return `You set ${h.manual.stretches.length} stretches, from ${span}`;
  if (h.manual?.confirmed) return `You confirmed ${span}`;
  if (mine) return `You set ${span}`;
  return `${BRAND.name}’s guess: ${span}, ${sureWord(h.confidence)}`;
}

export const conflictList = (list) => (list?.length ? `<ul class="hconf">${list.map((c) => `<li>${icon('info', 'ic-inline')}${esc(c.text)}</li>`).join('')}</ul>` : '');

// ---------------------------------------------------------------------
// The dialog
// ---------------------------------------------------------------------
/**
 * Set when an entry's history was played, with its evidence beside the fields.
 * `entry` (from GET /games/:id) and `game` fill in for an entry with no history yet (a game added by hand).
 */
export async function whenDialog(entryId, { entry = null, game = null, expectedCopy = entry?.copy_version, onDone = rerender } = {}) {
  const byHand = entry ? entry.account_id == null && entry.platform === 'manual' : false;
  const wanted = stillWanted();
  let ctx;
  try {
    ctx = await api(`/entries/${entryId}/history/context`);
  } catch (e) {
    if (!byHand) return fail(e);
    // no hours before it yet: only the release IGDB has
    const rel = igdbDay(game?.meta?.release_date);
    ctx = { entry_id: entryId, platform: 'manual', minutes: 0, tracking_start: entry.first_seen_at, mode: 'auto', window: null, manual: null, marks: [...(rel ? [{ key: 'release_igdb', label: 'Released', at: rel, source: 'IGDB', use: 'start' }] : []), { key: 'tracking', label: `Added to ${BRAND.name}`, at: entry.first_seen_at }], unlocks: { times: [], by_month: [], before_tracking: 0 }, others: [], conflicts: [] };
  }
  if (!wanted()) return;
  if (expectedCopy && ctx.copy_version && expectedCopy !== ctx.copy_version) {
    toast('This copy changed. Check the current hours and try again.', { bad:true });
    return rerender();
  }
  const expected_copy = expectedCopy || ctx.copy_version;
  const manual = ctx.manual;
  const cur = manual ? [manual.start, manual.end] : ctx.window || [null, null];
  const span = evidenceSpan(ctx);
  const where = `${platDot(ctx.platform)} ${esc(ctx.account_name || plat(ctx.platform).label)}`;
  const markRow = (m) => {
    const btn = m.key === 'tracking' || m.key === 'first_tracked' || m.key === 'account' ? ''
      : `<button type="button" class="btn sm ghost" data-use="${m.use === 'end' ? 'e' : 's'}" data-at="${m.at}">${m.use === 'end' ? 'End here' : 'Start here'}</button>`;
    return `<div class="hm-row"><span class="hm-l"><i class="hm-k k-${m.key}"></i>${esc(m.label)}</span>
      <span class="hm-v"><b>${day(m.at)}</b>${m.detail ? ` · “${esc(m.detail)}”` : ''}${m.source ? ` <span class="muted">· ${esc(m.source)}</span>` : ''}</span><span class="hm-b">${btn}</span></div>`;
  };
  const others = (ctx.others || []).map((o) => `<div class="tiny muted">${platDot(o.platform)} Also ${fmtMin(o.minutes)} on ${esc(o.account_name || plat(o.platform).label)}${o.window ? `, ${o.manual ? 'set to' : 'estimated'} <span class="whole">${fmtDate(o.window[0], MONF)} –</span> <span class="whole">${fmtDate(o.window[1], MONF)}</span>` : ''}</div>`).join('');
  const memory = entry?.kind === 'playthrough';
  const hrsShort = (x) => memory ? exactPlaytime(x) : fmtMin(x, { short: x >= 600 });
  // played in stretches ("100 hours in 2024, then 1 in 2026"): a row each, oldest first
  const stretches0 = manual?.stretches?.length ? manual.stretches.map(([a, b, mins], i, all) => [a, b, i === all.length - 1 ? null : mins]) : null;
  const strRow = ([a, b, mins], i) => `<div class="hx-str" data-str>
      <div class="field"><label for="h-ss${i}">From</label><input class="input" id="h-ss${i}" type="date" data-s value="${dateValue(a)}" max="${dateValue(ctx.tracking_start)}"></div>
      <div class="field"><label for="h-se${i}">To</label><input class="input" id="h-se${i}" type="date" data-e value="${dateValue(b)}" max="${dateValue(ctx.tracking_start)}"></div>
      <div class="field"><label for="h-sh${i}">Hours</label><input class="input" id="h-sh${i}" type="number" min="0" step="0.5" inputmode="decimal" data-h value="${mins != null ? Math.round((mins / 60) * 10) / 10 : ''}" placeholder="the rest"></div>
      <button type="button" class="btn ghost icon" data-str-del aria-label="Remove this stretch">${icon('x')}</button></div>`;
  const nowLine = nowDated({ ...ctx, confidence: ctx.confidence });
  const clueCount = ctx.marks.filter((x) => x.key !== 'tracking' && x.key !== 'account').length;
  const m = modal({
    title: byHand ? 'When did you play it before adding it?' : `When did you play these ${hrsShort(ctx.minutes)}?`,
    wide: true,
    body: `${byHand ? `<p class="fx-lead">Hours you played before adding it on ${day(ctx.tracking_start)}. Say when, and they land in those months and years.</p>`
      : memory ? `<div class="hx-explain"><p>You added <b>${exactPlaytime(ctx.minutes)}</b> on ${where}. Dates decide where those hours appear in charts. Your total stays the same.</p>
        <p class="hx-now">${manual ? nowLine : 'If you don’t remember when, close this without saving'}.</p></div>`
      : `<div class="hx-explain"><p><b>${fmtMin(ctx.minutes)}</b> on ${where} were played before ${BRAND.name} started watching on ${day(ctx.tracking_start)}. The platform reports the hours, not when you played them.</p>
        <p class="hx-now">${nowLine}.</p>
        <p class="tiny muted">The hours are real and always count. Only their dates are a guess, and the dates decide which days, months and years they show up in.</p></div>`}
      ${ctx.enrich_pending ? '<p class="small" style="color:var(--warn-ink)">Achievement times for this game are still being read: they may tell more in a few minutes.</p>' : ''}
      <form id="h-f" class="stack" style="margin-top:14px">
        ${byHand ? `<div class="field"><label for="h-hours">Hours played before you added it</label><input class="input" id="h-hours" name="hours" type="number" min="0" step="0.5" inputmode="decimal" value="${ctx.minutes ? Math.round((ctx.minutes / 60) * 10) / 10 : ''}" style="max-width:160px"></div>` : ''}
        <div id="h-one" ${stretches0 ? 'hidden' : ''}>
        <div class="grid grid-2"><div class="field"><label for="h-s">Started playing</label><input class="input" id="h-s" type="date" name="s" value="${dateValue(cur[0])}"></div>
        <div class="field"><label for="h-e">Last played</label><input class="input" id="h-e" type="date" name="e" value="${dateValue(cur[1])}" max="${dateValue(ctx.tracking_start)}"></div></div>
        ${span ? `<div class="row wrap hx-fit"><button type="button" class="btn sm" id="h-fit">${icon('check')}Use the evidence: ${fmtDate(span[0], MONF)} – ${fmtDate(span[1], MONF)}</button><span class="tiny muted">${esc(span[2])}</span></div>` : ''}
        ${byHand ? '' : `<button type="button" class="link linkbtn fx-more" id="h-split">${icon('history', 'ic-inline')}Played it in more than one stretch?${icon('chevR', 'ic-inline')}</button>`}
        </div>
        ${byHand ? '' : `<fieldset class="hx-strs" id="h-strs" ${stretches0 ? '' : 'hidden'}><legend>Your stretches</legend>
          <p class="tiny muted" style="margin:0 0 8px">Say when each stretch was and how many hours it had. Each one’s hours are spread evenly over it, and nothing lands in the gaps. Leave one stretch’s hours empty and it takes the rest of the ${fmtMin(ctx.minutes)}.</p>
          <div id="h-str-list">${(stretches0 || [[cur[0], cur[1], null], [null, null, null]]).map((r, i) => strRow(r, i)).join('')}</div>
          <div class="row wrap" style="gap:8px;margin-top:8px"><button type="button" class="btn sm ghost" id="h-str-add">${icon('plus')}Add a stretch</button>
            <button type="button" class="link linkbtn tiny" id="h-one-back">Use one start and end instead</button></div></fieldset>`}
        <div id="h-conf" aria-live="polite">${conflictList(ctx.conflicts)}</div>
      </form>
      <section class="fx-preview" id="h-fx" aria-live="polite" aria-label="What changes" hidden><h3>What changes</h3><div class="fx-body"></div></section>
      <details class="hx-clues"${byHand ? '' : ' open'}><summary>The clues${clueCount ? ` (${clueCount})` : ''}</summary>
        <div id="h-strip">${evidenceStrip(ctx, cur)}</div>
        ${ctx.marks.length ? `<div class="hm-list">${ctx.marks.map(markRow).join('')}</div>` : ''}
        ${ctx.unlocks.before_tracking ? `<p class="tiny muted" style="margin:6px 0 0">${esc(unlockLine(ctx.unlocks))}</p>` : ''}
        ${others}</details>
      <p class="fx-undo tiny muted">${icon('undo', 'ic-inline')}<span>You can undo this after, here or in <a class="link" href="/librarian/fixes" data-link>Recent fixes</a>.</span></p>`,
    // (a game added by hand has no evidence to date it from: automatic would leave it undated)
    foot: `${manual && !byHand ? `<button class="btn ghost" id="h-reset">Go back to ${BRAND.name}’s guess</button>` : ''}<span class="grow"></span><button class="btn" data-close>Cancel</button><button class="btn primary" id="h-save">Use these dates</button>`,
    onMount(el, close) {
      const s = el.querySelector('[name=s]'); const e = el.querySelector('[name=e]');
      const t = (inp, end) => (inp.value ? new Date(apiTime(inp.value, end)).getTime() : null);
      let seq = 0; let timer;
      // the evidence against the dates as they are typed: the strip's band, and what disagrees
      const check = () => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
          const my = ++seq;
          if (split()) {
            const fx = el.querySelector('#h-fx');
            el.querySelector('#h-conf').innerHTML = '';
            const p = await preview();
            if (my !== seq || !el.isConnected) return;
            fx.hidden = !p;
            if (p) fx.querySelector('.fx-body').innerHTML = p.error ? `<p class="fx-warn">${icon('info', 'ic-inline')}${esc(p.error)}</p>` : effectHtml(p.effect, 'history');
            return;
          }
          const win = [t(s, false), t(e, true)];
          el.querySelector('#h-strip').innerHTML = evidenceStrip(ctx, win);
          if ((!ctx.minutes && !byHand) || (!win[0] && !win[1])) { el.querySelector('#h-conf').innerHTML = ''; el.querySelector('#h-fx').hidden = true; return; }
          if (win[0] && win[1] && win[1] < win[0]) { el.querySelector('#h-conf').innerHTML = conflictList([{ text: 'Last played is before the start' }]); el.querySelector('#h-fx').hidden = true; return; }
          const q = new URLSearchParams(Object.entries({ start: s.value ? apiTime(s.value) : '', end: e.value ? apiTime(e.value, true) : '' }).filter(([, v]) => v));
          const [r, p] = await Promise.all([api(`/entries/${entryId}/history/context?${q}`).catch(() => null), preview()]);
          if (my !== seq || !el.isConnected) return;
          if (r) el.querySelector('#h-conf').innerHTML = conflictList(r.conflicts);
          const fx = el.querySelector('#h-fx');
          fx.hidden = !p?.effect;
          if (p?.effect) fx.querySelector('.fx-body').innerHTML = effectHtml(p.effect, 'history');
        }, 220);
      };
      // "What changes": the server's preview of these dates (dry_run), as the fix sheets show it
      const split = () => !!el.querySelector('#h-strs') && !el.querySelector('#h-strs').hidden;
      const strBody = () => ({ expected_copy, stretches: [...el.querySelectorAll('[data-str]')].map((r) => {
        const h = r.querySelector('[data-h]').value;
        return { first_played_at: apiTime(r.querySelector('[data-s]').value), last_played_at: apiTime(r.querySelector('[data-e]').value, true), minutes: h === '' ? null : Math.round(Number(h) * 60) };
      }) });
      const strReady = () => [...el.querySelectorAll('[data-str]')].every((r) => r.querySelector('[data-s]').value && r.querySelector('[data-e]').value);
      const body = () => {
        if (split()) return strBody();
        const b = { expected_copy, first_played_at: apiTime(s.value), last_played_at: apiTime(e.value, true), mode: 'auto' };
        if (byHand) { const h = Number(el.querySelector('[name=hours]').value || 0); if (h >= 0) b.minutes = Math.round(h * 60); }
        return b;
      };
      const preview = () => {
        if (split()) return strReady() ? api(`/entries/${entryId}/history?dry_run=true`, { method: 'PATCH', body: strBody() }).catch((err) => ({ error: err.message })) : null;
        if (!s.value && !e.value) return null;
        if (s.value && e.value && e.value < s.value) return null;
        return api(`/entries/${entryId}/history?dry_run=true`, { method: 'PATCH', body: body() }).catch(() => null);
      };
      el.querySelector('[name=hours]')?.addEventListener('input', check);
      s.addEventListener('input', check); e.addEventListener('input', check);
      el.querySelector('#h-strs')?.addEventListener('input', check);
      const showSplit = (on) => {
        el.querySelector('#h-one').hidden = on; el.querySelector('#h-strs').hidden = !on;
        el.querySelector('#h-fx').hidden = true; check();
        (on ? el.querySelector('#h-strs [data-s]') : s)?.focus();
      };
      el.querySelector('#h-split')?.addEventListener('click', () => showSplit(true));
      el.querySelector('#h-one-back')?.addEventListener('click', () => showSplit(false));
      el.querySelector('#h-str-add')?.addEventListener('click', () => {
        const list = el.querySelector('#h-str-list');
        if (list.children.length >= 12) return;
        list.insertAdjacentHTML('beforeend', strRow([null, null, null], Date.now() % 1e6));
        list.lastElementChild.querySelector('[data-s]').focus();
      });
      el.querySelector('#h-str-list')?.addEventListener('click', (ev) => {
        const d = ev.target.closest('[data-str-del]');
        if (!d) return;
        const list = el.querySelector('#h-str-list');
        if (list.children.length <= 2) return toast('Two stretches at least: for one, use one start and end', { bad: true });
        d.closest('[data-str]').remove(); check();
      });
      el.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-use]');
        if (b) { (b.dataset.use === 's' ? s : e).value = dateValue(Number(b.dataset.at)); check(); }
      });
      el.querySelector('#h-fit')?.addEventListener('click', () => { s.value = dateValue(span[0]); e.value = dateValue(span[1]); check(); });
      el.querySelector('#h-reset')?.addEventListener('click', async () => {
        let r;
        try { r = await api(`/entries/${entryId}/history`, { method: 'PATCH', body: { reset:true, expected_copy } }); } catch (err) { return fail(err); }
        close(); changeToast(r.change, onDone, `Back to ${BRAND.name}’s guess`); onDone();
      });
      let saving = false;
      el.querySelector('#h-save').addEventListener('click', async () => {
        if (saving) return;
        if (!split() && s.value && e.value && e.value < s.value) return fieldProblem(el, e, 'Last played is before the start');
        if (split() && !strReady()) { toast('Give every stretch a start and an end', { bad: true }); [...el.querySelectorAll('[data-str] :is([data-s], [data-e])')].find((x) => !x.value)?.focus(); return undefined; }
        const b = body();
        if (byHand) {
          if (!(Number(el.querySelector('[name=hours]').value || 0) >= 0)) return fieldProblem(el, el.querySelector('[name=hours]'), 'Enter the hours as a number');
          if (!b.minutes && !ctx.minutes) { close(); return undefined; }
        }
        saving = true;
        let r;
        try { r = await api(`/entries/${entryId}/history`, { method: 'PATCH', body: b }); } catch (err) { saving = false; return fail(err); }
        close(); changeToast(r.change, onDone, b.minutes === 0 ? 'Hours before tracking removed' : b.stretches ? `Saved as ${b.stretches.length} stretches` : 'Dates saved'); onDone();
        return undefined;
      });
    },
  });
  return m;
}

// ---------------------------------------------------------------------
// Add a game: your library and IGDB as you type, where it was played, the hours played before
// ---------------------------------------------------------------------
/** `title`: filled in for you (an original you played, from its remake's page); `note`: a line above it. */
export async function addGameModal({ title: preset = '', note = '' } = {}) {
  const wanted = stillWanted();
  const ig = await api('/igdb/status').catch(() => null);
  if (!wanted()) return;
  const igdbOn = !!(ig?.configured && ig?.enabled !== false);
  const thisYear = new Date().getFullYear();
  let picked = null; // the IGDB game chosen
  let seq = 0; let timer;
  modal({
    title: 'Add a game',
    wide: true,
    body: `<form class="stack" id="ag" autocomplete="off">
      ${note ? `<p class="small muted" style="margin:0">${esc(note)}</p>` : ''}
      <div class="field"><label for="ag-title">Title</label><input class="input" id="ag-title" name="title" maxlength="300" required placeholder="Super Mario 64" aria-describedby="ag-hint" value="${esc(preset)}">
        <div id="ag-sugg" class="list ag-sugg" hidden></div>
        <p class="tiny muted" id="ag-hint" style="margin:6px 0 0">${igdbOn ? 'Type to look it up on IGDB (cover, release date, platforms) and in your library. Add a console to look there: Aladdin SNES.' : 'Type to find it in your library. A few hundred well-known games are built in, console by console. With IGDB set up (under Game details in Settings) any game is looked up as you type, with its cover and release date.'}</p></div>
      <div id="ag-picked"></div>
      <div class="grid grid-2">
        <div class="field"><label for="ag-on">Played on <span class="dim">(optional)</span></label><input class="input" id="ag-on" name="played_on" list="ag-plats" placeholder="Nintendo 64, Switch, emulator…"><datalist id="ag-plats"></datalist></div>
        <div class="field"><label for="ag-st">Status</label><select class="input" id="ag-st" name="status">${Object.entries(STATUSES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></div>
      </div>
      <fieldset class="ag-hist" id="ag-hist">
        <legend>Played before today <span class="dim">(optional)</span></legend>
        <div class="field"><label for="ag-hours">Hours played so far</label>
          <input class="input" id="ag-hours" name="hours" type="number" min="0" step="0.5" inputmode="decimal" style="max-width:160px" placeholder="0"></div>
        <div class="field"><div class="ag-l" id="ag-when-l">When you played them</div>
          <div class="seg" id="ag-mode" role="group" aria-labelledby="ag-when-l">
            <button type="button" data-mode="period" class="on">A year or period</button><button type="button" data-mode="dates">Exact dates</button><button type="button" data-mode="none">Not sure</button></div>
          <div class="row wrap" id="ag-when" data-period style="gap:6px">${periodPicker({ hi: thisYear, lo: 1970, guess: null, label: 'Played in' })}</div>
          <div class="row wrap" id="ag-era" style="gap:6px" hidden><label class="small" for="ag-era-s">Played during</label><select class="input sm" id="ag-era-s" style="width:auto"></select></div>
          <div class="grid grid-2" id="ag-dates" hidden>
            <div class="field"><label for="ag-s">Started playing</label><input class="input" id="ag-s" type="date" name="s" max="${dateValue(Date.now())}"></div>
            <div class="field"><label for="ag-e">Last played</label><input class="input" id="ag-e" type="date" name="e" max="${dateValue(Date.now())}"></div></div>
          <div id="ag-rel" hidden></div>
          <p class="small" id="ag-sum" aria-live="polite" style="margin:0"></p></div>
        <p class="tiny muted" style="margin:0">Dated like history from a platform (hatched in charts): it never counts as today's play. You can change the hours and the dates later on the game page; sessions from now on are logged there too.</p>
      </fieldset>
      <details><summary class="small muted" style="cursor:pointer">Cover image</summary>
        <div class="field" style="margin-top:8px"><label for="ag-cover">Cover image URL <span class="dim">(optional)</span></label><input class="input" id="ag-cover" name="cover_url" maxlength="2000" placeholder="https://…"></div></details>
    </form>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="ag-save">Add game</button>',
    onMount(el, close) {
      const f = el.querySelector('#ag');
      const sugg = el.querySelector('#ag-sugg');
      const when = el.querySelector('#ag-when');
      // A release year is a lower bound, never a guess about the player's dates.
      const setYears = (release) => {
        const ry = release ? new Date(release).getFullYear() : null;
        const lo = Math.min(ry ?? 1970, thisYear);
        for (const n of ['y', 'y2']) when.querySelector(`[name=${n}]`).innerHTML = yearOptions(thisYear, Math.max(1970, ry ? lo : 1970), null);
      };
      // when the hours were played: a year or period (spread evenly), exact dates, or not known
      const dates = el.querySelector('#ag-dates');
      const eraBox = el.querySelector('#ag-era');
      const eraSel = el.querySelector('#ag-era-s');
      let eras = [];
      const rel = el.querySelector('#ag-rel');
      const sum = el.querySelector('#ag-sum');
      let mode = 'period';
      let touched = false, shelf=[], systems=[], shelves=[];
      // the console filled in for you with the game you chose: replaced with the next one, never over what you typed
      let filled = '';
      const fillOn = (name) => {
        if (f.played_on.value && f.played_on.value !== filled) return;
        f.played_on.value = filled = name || '';
      };
      const selectedCopy=()=>{
        const key=memoryKey(f.played_on.value);
        const p=systems.find(s=>[s.platform,s.label,...s.aliases].some(a=>memoryKey(a)===key));
        const name=memoryKey(f.title.value);
        const hits=p && name ? shelf.filter(g=>g.platform===p.platform &&
          [g.title,...g.aliases].some(x=>memoryKey(x)===name)) : [];
        return hits.length===1 ? hits[0] : null;
      };
      const dayAt = (v, end) => (v ? Math.min(Date.now(), new Date(apiTime(v, end)).getTime()) : null);
      /** What is asked for as it stands: { minutes, start, end, coarse } or { error, at } - also the line under the fields. */
      const read = () => {
        const hours = Number(f.hours.value || 0);
        if (!(hours >= 0)) return { error: 'Enter the hours as a number', at: f.hours };
        const minutes = Math.round(hours * 60);
        if (mode === 'none') return { minutes };
        if (mode === 'dates') {
          const st = dayAt(f.s.value, false); const en = dayAt(f.e.value, true);
          if (st && en && en < st) return { minutes, error: 'Last played is before the start', at: f.e };
          if (!st && !en) return { minutes, error: 'Enter when you started or last played it, or choose "Not sure"', at: f.s, missing: true };
          return { minutes, start: st, end: en };
        }
        const copy = selectedCopy();
        const release = copy ? new Date((copy.release_on || copy.year + '-01-01') + 'T00:00:00').getTime() : picked?.release_date;
        if (mode === 'era') {
          const era = eras.find((x) => String(x.id) === eraSel.value);
          if (!era) return { minutes, error: 'Pick one of your eras, or choose "Not sure"', at: eraSel, missing: true };
          let [st, en] = eraSpan(era);
          if (release && en < release) return { minutes, error: `${era.name} ended before this came out. Pick another era or a year.`, at: eraSel };
          if (release && st < release) st = release;
          return { minutes, start: st, end: en, coarse: true, era };
        }
        const per = readPeriod(when);
        if (!per) return { minutes, error: 'Pick the year you played it, roughly, or choose "Not sure"', at: when.querySelector('[name=y]'), missing: true };
        let [st, en] = per;
        const chosen=Number(when.querySelector('[name=y]').value);
        if (release && en<release) return {minutes,error:'That period is before this release. Check the year or the system.',at:when.querySelector('[name=y]')};
        if (release && st<release) st=release;
        if (copy && copy.year===chosen && when.querySelector('[name=p]').value==='year' && !when.querySelector('[name=span]').checked)
          return {minutes,start:st,end:en,coarse:true,year:chosen,unknownDay:!copy.release_on};
        return { minutes, start: st, end: en, coarse: true };
      };
      const months = (a, b) => (new Date(b).getFullYear() - new Date(a).getFullYear()) * 12 + new Date(b).getMonth() - new Date(a).getMonth() + 1;
      const tell = () => {
        const r = read();
        const h = r.minutes ? fmtMin(r.minutes) : null;
        let line; let warn = false;
        if (r.error && !r.missing) { line = r.error; warn = true; }
        else if (!h) line = mode === 'none' ? 'Nothing is added without hours.' : 'Enter the hours above: these dates say when you played them.';
        else if (r.missing) line = mode === 'dates' ? 'Enter when you started, when you last played, or both.' : mode === 'era' ? 'Pick the era you played it in.' : 'Pick the year, roughly.';
        else if (mode === 'none') line = `${h} count in your totals, but in no year and on no chart until you date them.`;
        else if (r.unknownDay) line = `Played in ${r.year}. ${h} count toward your total. We don’t know the release day, so they stay off the chart.`;
        else if (r.coarse) { const n = months(r.start, r.end); line = `${r.era ? `During ${r.era.name}: ` : ''}${h} spread evenly from ${fmtDate(r.start, MONF)} to ${fmtDate(r.end, MONF)}${n > 1 ? `: about ${fmtMin(Math.round(r.minutes / n))} a month` : ''}.`; }
        else if (r.start && r.end) line = `${h} between ${day(r.start)} and ${day(r.end)}.`;
        else line = r.start ? `${h} from ${day(r.start)}. Add the last day you played to spread them to it.` : `${h} up to ${day(r.end)}. Add the day you started to spread them from it.`;
        if (!warn && picked?.release_date && mode === 'dates' && r.start && r.start < picked.release_date - 86_400_000) { line += ` That starts before it came out (${day(picked.release_date)}).`; warn = true; }
        sum.textContent = line;
        sum.classList.toggle('muted', !warn);
        sum.style.color = warn ? 'var(--warn-ink)' : '';
      };
      const setMode = (m) => {
        // exact dates start from the period already picked
        if (m === 'dates' && (mode === 'period' || mode === 'era') && !f.s.value && !f.e.value) { const r = read(); if (r.coarse) { f.s.value = dateValue(r.start); f.e.value = dateValue(r.end); } }
        mode = m;
        for (const b of el.querySelectorAll('#ag-mode button')) b.classList.toggle('on', b.dataset.mode === m);
        when.hidden = m !== 'period';
        eraBox.hidden = m !== 'era';
        dates.hidden = m !== 'dates';
        showRelease();
        tell();
      };
      const showRelease = () => {
        const r = picked?.release_date;
        rel.hidden = !(r && mode === 'dates');
        rel.innerHTML = rel.hidden ? '' : `<button type="button" class="btn sm ghost" id="ag-rel-b">${icon('check')}Start at its release: ${day(r)}</button>`;
      };
      el.querySelector('#ag-mode').addEventListener('click', (e) => { const b = e.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); });
      rel.addEventListener('click', (e) => { if (e.target.closest('#ag-rel-b')) { f.s.value = dateValue(picked.release_date); touched = true; tell(); } });
      f.hours.addEventListener('input', tell);
      f.title.addEventListener('input',tell);
      f.played_on.addEventListener('input',tell);
      const catalogReady = Promise.all([playedOnList(),api('/librarian/classics')]).then(([names,catalog])=>{
        if (!el.isConnected) return;
        systems=names;
        shelf=[...catalog.items,...(catalog.owned || [])];
        shelves=catalog.systems;
        tell();
      }).catch(()=>{});
      when.addEventListener('change', (e) => { periodChange(e); touched = true; tell(); });
      dates.addEventListener('input', () => { touched = true; tell(); });
      eraSel.addEventListener('change', () => { touched = true; tell(); });
      // your eras, when you have made some: a fourth way to say when
      myEras().then((list) => {
        if (!el.isConnected || !list.length) return;
        eras = list;
        eraSel.innerHTML = `<option value="">Era…</option>${[...list].reverse().map((x) => `<option value="${x.id}">${esc(x.name)} (${eraYears(x)})</option>`).join('')}`;
        el.querySelector('#ag-mode [data-mode=period]').insertAdjacentHTML('afterend', '<button type="button" data-mode="era" role="radio" aria-checked="false">One of your eras</button>');
      });
      tell();
      const showPicked = () => {
        const p = picked;
        el.querySelector('#ag-picked').innerHTML = p ? `<div class="item ag-pick">${p.thumb_url ? `<img src="${esc(p.thumb_url)}" width="45" height="60" alt="" loading="lazy">` : ''}
            <div class="grow"><div class="ttl">${esc(p.name)}</div><div class="sub">${p.release_date ? `Released ${day(p.release_date)}` : 'Release date unknown'}${p.platforms.length ? ` · ${esc(p.platforms.slice(0, 6).join(', '))}${p.platforms.length > 6 ? '…' : ''}` : ''}</div>
            <div class="tiny muted">From IGDB: genres, series and the typical time to beat follow once it is added.</div></div>
            <button type="button" class="btn sm ghost" id="ag-unpick">Not this one</button></div>` : '';
        el.querySelector('#ag-unpick')?.addEventListener('click', clearPick);
        el.querySelector('#ag-plats').innerHTML = (p?.platforms || []).map((x) => `<option value="${esc(x)}">`).join('');
      };
      function clearPick() {
        if (!picked) return;
        if (f.cover_url.value===picked.cover_url) f.cover_url.value='';
        picked=null;
        fillOn('');
        showPicked();
        setYears(null);
        showRelease();
        tell();
      }
      const search = async () => {
        const q = f.title.value.trim();
        const my = ++seq;
        if (q.length < 2) { sugg.hidden = true; return; }
        const remote = igdbOn && q.length >= 3 ? api(`/igdb/search?q=${encodeURIComponent(q)}`).catch(() => []) : Promise.resolve([]);
        const lib = await api(`/games?q=${encodeURIComponent(q)}&limit=4&hidden=all&sort=match&identify=true&close=true`).catch(() => null);
        if (my !== seq || !el.isConnected) return;
        const mine = (lib?.items || []).map((g) => `<a class="item" href="/game/${g.id}" data-mine="${g.id}">${cover(g, 'sm')}<div class="grow"><div class="ttl ellipsis">${esc(g.title)}</div><div class="sub">${esc(gameIdentity(g))}</div></div>${icon(window.vestigoApp ? 'chevR' : 'arrowR', 'ic-inline')}</a>`);
        const local = !lib ? '<p class="small muted">Couldn’t check your library. We’ll check again when you save.</p>'
          : mine.length ? `<div class="tiny muted ag-h">${lib.close ? 'Close names in your library' : 'In your library'}</div>${mine.join('')}` : '';
        sugg.innerHTML = local;
        sugg.hidden = !local;
        const found = await remote;
        if (my !== seq || !el.isConnected) return;
        const theirs = found.slice(0, 6).map((x, i) => `<button type="button" class="item" data-ig="${i}">${x.thumb_url ? `<img src="${esc(x.thumb_url)}" width="34" height="45" alt="" loading="lazy" style="border-radius:6px">` : '<span style="width:34px"></span>'}
            <div class="grow" style="text-align:left"><div class="ttl ellipsis">${esc(x.name)}</div><div class="sub">${x.year || 'year unknown'}${x.platforms.length ? ` · ${esc(x.platforms.slice(0, 5).join(', '))}${x.platforms.length > 5 ? '…' : ''}` : ''}${x.main ? '' : ' · DLC, bundle or edition'}</div></div></button>`);
        for (const x of found) x.release_date = igdbDay(x.release_date);
        sugg._found = found;
        // the built-in games, when IGDB is off or knows none: "mario snes" finds the SNES ones
        if (!found.length) {
          await catalogReady;
          if (my !== seq || !el.isConnected) return;
          const known = memorySearch(q, shelves.map((s) => ({ ...s, aliases: systems.find((x) => x.platform === s.key)?.aliases })));
          sugg._shelf = shelf.filter((g) => known.test(g)).slice(0, 6);
          if (sugg._shelf.length) {
            const label = (g) => shelves.find((s) => s.key === g.platform)?.label || plat(g.platform).label;
            sugg.insertAdjacentHTML('beforeend', `<div class="tiny muted ag-h">Well-known games</div>${sugg._shelf.map((g, i) => `<button type="button" class="item" data-shelf="${i}"><div class="grow" style="text-align:left"><div class="ttl ellipsis">${esc(g.title)}</div><div class="sub">${esc(label(g))} · ${g.year}</div></div></button>`).join('')}`);
            sugg.hidden = false;
          }
        }
        if (theirs.length) {
          sugg.insertAdjacentHTML('beforeend',`<div class="tiny muted ag-h">On IGDB</div>${theirs.join('')}`);
          sugg.hidden = false;
        }
      };
      f.title.addEventListener('input', () => {
        ++seq;
        sugg.hidden=true;
        if (picked && f.title.value.trim()!==picked.name) clearPick();
        clearTimeout(timer);
        timer = setTimeout(() => search().catch(() => {}), 350);
      });
      if (preset) search().catch(() => {});
      sugg.addEventListener('click', (e) => {
        const mine = e.target.closest('[data-mine]');
        if (mine) { e.preventDefault(); close(); navigate(`/game/${mine.dataset.mine}`); return; }
        const known = e.target.closest('[data-shelf]');
        if (known) {
          clearTimeout(timer);
          ++seq;
          clearPick();
          const g = sugg._shelf[Number(known.dataset.shelf)];
          f.title.value = g.title;
          sugg.hidden = true;
          fillOn(systems.find((s) => s.platform === g.platform)?.label || plat(g.platform).label);
          tell();
          f.hours.focus();
          return;
        }
        const b = e.target.closest('[data-ig]');
        if (!b) return;
        clearTimeout(timer);
        ++seq;
        clearPick();
        picked = sugg._found[Number(b.dataset.ig)];
        f.title.value = picked.name;
        fillOn(picked.played_on || (picked.platforms.length === 1 ? picked.platforms[0] : ''));
        if (picked.cover_url && !f.cover_url.value) f.cover_url.value = picked.cover_url;
        sugg.hidden = true;
        setYears(picked.release_date);
        showPicked();
        showRelease();
        tell();
        f.played_on.focus();
      });
      let saving = false; // a second click while the first save is out must not add the game twice
      const review = (matches,body) => {
        if (matches.length===1 && matches[0].title.toLowerCase()===body.title.toLowerCase() &&
          !body.history && !body.cover_url && !body.igdb_id && body.status==='unset' && !matches[0].hidden) {
          close();
          navigate('/game/'+matches[0].id);
          toast('Already in your library. Nothing changed.');
          return;
        }
        const draft=[body.played_on,body.history && exactPlaytime(body.history.minutes),body.status!=='unset' && STATUSES[body.status]?.label].filter(Boolean);
        modal({
          title:'Is this already in your library?',
          body:`<p class="ag-review-note">Nothing has changed. Open an existing game to check it or add play there.</p>
            <div class="list ag-matches">${matches.map(g=>`<button type="button" class="item" data-existing="${g.id}">${cover(g)}
              <span class="grow edition-option"><b>${esc(g.title)}</b><span class="sub">${esc(gameIdentity(g))}</span></span>${icon('chevR','ic-inline')}</button>`).join('')}</div>
            <div class="ag-separate"><b>Another release or copy?</b>
              <p>Keep <strong>${esc(body.title)}</strong>${draft.length ? ' · '+esc(draft.join(' · ')) : ''} as its own game. Its hours will count separately.</p>
              <button type="button" class="btn" id="ag-separate">Add as a separate game</button></div>`,
          foot:'<button type="button" class="btn primary" data-close>Return to my draft</button>',
          onMount(panel,back) {
            panel.querySelectorAll('[data-existing]').forEach(b=>b.onclick=()=>{
              back(); close(); navigate('/game/'+b.dataset.existing);
            });
            panel.querySelector('#ag-separate').onclick=()=>{
              if (saving || !el.isConnected) return;
              back();
              save(true);
            };
          },
        });
      };
      const save = async (separate=false) => {
        if (saving) return;
        const title = f.title.value.trim();
        if (!title) { fieldProblem(f, f.title, 'Enter a title'); return; }
        const past = read();
        if (past.error && (past.minutes > 0 || !past.missing)) { toast(past.error, { bad: true }); past.at.focus(); return; }
        // dates you set, and no hours for them: say so instead of dropping them
        if (!past.minutes && touched && mode !== 'none') { toast('Enter the hours you played, roughly: the dates are for them', { bad: true }); f.hours.focus(); return; }
        // merge:false also protects existing records on earlier servers.
        const body = { title, merge:false, separate_system:true, ...(!separate ? {if_exists:'review'} : {}), ...(picked ? {igdb_id:picked.id} : {}), cover_url: f.cover_url.value, status: f.status.value, played_on: f.played_on.value.trim() || undefined };
        if (past.minutes > 0) {
          body.history = past.year ? {minutes:past.minutes,year:past.year} : { minutes: past.minutes, ...(past.start ? { first_played_at: new Date(past.start).toISOString() } : {}), ...(past.end ? { last_played_at: new Date(past.end).toISOString() } : {}), ...(past.coarse ? { coarse: true } : {}) };
        }
        saving = true;
        let g;
        const selectedId=picked?.id;
        el.inert=true;
        try {
          g = await api('/games', { method: 'POST', body });
          if (g?.matches?.length) {
            saving=false;
            el.inert=false;
            review(g.matches,body);
            return;
          }
          if (!g?.id) throw new Error('Couldn’t confirm the new game. Check Library.');
        } catch (err) {
          el.inert = false;
          if (uncertainSave(err)) return reviewSave(el, close, el.querySelector('#ag-save'), 'library');
          saving = false; fail(err); return;
        }
        // the IGDB game you picked is its match (kept: never matched again on its own)
        // (unless it joined a page that has a match of its own)
        if (selectedId && !g.meta?.igdb_id) await api(`/games/${g.id}/meta${g.meta_version ? '?if_version=' + encodeURIComponent(g.meta_version) : ''}`, { method: 'PUT', body: { igdb_id: selectedId } })
          .catch(() => toast('Game saved. Couldn’t link this edition to IGDB. Check its game details.',{bad:true}));
        close();
        navigate(`/game/${g.id}`);
      };
      el.querySelector('#ag-save').addEventListener('click', () => save());
    },
  });
}
