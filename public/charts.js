import { esc, fmtMin, dateText, plat, navigate, haptic } from './app.js';
import { curveColumns, spanWords } from './curve-spans.js';
import { cssColor } from './older.js';

/*
 * Charts: hand-written SVG drawn at the real pixel size of their box.
 *
 * How a chart gets on screen
 *   1. A chart function (barChart, heatmap, or chart(kind, …) for a new kind) returns a placeholder
 *      string, <div class="chart KIND" data-chart="ID">, and keeps { kind, data, opts } in a module Map.
 *   2. After inserting the HTML, call mountCharts(root) (bindTips is the old name). It draws every chart
 *      in root at its clientWidth x clientHeight, so 11px axis text is 11px and nothing is stretched,
 *      and watches it with one shared ResizeObserver: the first draw happens as soon as the box has a
 *      size (a chart in a hidden view draws when the view shows, before paint), later size changes
 *      redraw after 100ms. Charts that leave the DOM are unobserved and forgotten (liveCharts() counts
 *      the ones kept, for tests).
 *   Heights come from CSS (.chart.bar[data-size=page|card|small], smaller at <=600px) or opts.height.
 *
 * Adding a chart type
 *   registerChart('kind', (data, opts, box) => ({ svg, label, w?, h?, defs? }))
 *   export const myChart = (data, opts) => chart('kind', data, opts);
 *   - box = { w, h }: the CSS pixels available. Return the inner SVG markup, an aria-label summary
 *     (every chart is <svg role="img" aria-label=…>), and w/h only when the drawing is wider than the
 *     box (it then scrolls: pass opts.scroll = 'what it shows' to make the box a keyboard-focusable,
 *     labelled scroller, and opts.onDraw(el, first) to e.g. scroll it to the latest data).
 *   - opts.cls adds classes to the box, opts.size / opts.height size it.
 *   - opts.keys = 'what it shows' makes the box a focusable, labelled group whose arrow keys step
 *     through the marks (Up / Down by opts.keyRow, for grids), showing each tooltip and reading it
 *     out through a polite live line. box.id is the chart's id, for ids of its own <defs>.
 *   Shared machinery for draw functions:
 *   - niceScale(max, { target, unit }): round ticks. unit 'min' steps 5/10/15/20/30m, then 1, 2, 4, 6, 8,
 *     10, 12, 16, 20, 24, 30, 40, 50, 60, 80, 100…h (labels via fmtMin short, never two alike); unit
 *     'count' steps 1-2-5. Returns { max, step, ticks, fmt }.
 *   - plotArea(box, labels, pad?): left padding that fits the widest y label (>= 30px), 20px for x labels.
 *   - yAxis(area, scale, fmt?): gridlines (dashed), the solid baseline and the y labels.
 *   - xLabels(area, items[{ x, text }]): x labels, thinned so none overlap and none leave the box.
 *   - barTop(x, y, w, h, r): a bar path with only its top corners rounded.
 *   - hit(x, y, w, h, tip, top?, href?, at?): a transparent hover target; its tooltip shows `tip` at height `top`.
 *     `at` is the x of the point it stands for, where that is not its middle (areas and curves).
 *   - summarize(title, items, fmt?): "Title: 122h total, busiest Oct 2 with 17h 25m" (items { value, name|label }).
 *   - textWidth(s): width of 11px axis text, estimated.
 *   - HATCH defs: fill="url(#pt-hatch)" marks estimated history (#pt-hatch-ov overlays a heatmap cell);
 *     hatchDef(id, colour) is the same hatch in a series' own colour.
 *
 * Kinds: bar, heat, punch (weekday x hour grid), hist (histogram with median / p90 marks), area
 * (stacked area over time), lanes (swimlanes: a row of bars per game), curve (a game's cumulative
 * play with sessions and unlocks per period), scatter (completion vs hours), lines (several series
 * over the same periods: lines, or grouped bars); erastrip (eras on a month axis) is registered in insights.js.
 */

// ---------- core ----------
const KINDS = {};
const charts = new Map(); // id -> { kind, data, opts, el, w, h, born, timer }
let nextId = 0;
let epoch = 0; // mountCharts() calls so far: a chart string never inserted is dropped one call later

export function registerChart(kind, draw) { KINDS[kind] = draw; }

/** Placeholder for a chart of a registered kind; drawn by mountCharts(). */
export function chart(kind, data, opts = {}) {
  const id = `c${++nextId}`;
  charts.set(id, { kind, data, opts, el: null, w: 0, h: 0, born: epoch });
  const attrs = [
    opts.size ? `data-size="${opts.size}"` : '',
    opts.height ? `style="height:${opts.height}px"` : '',
    // a drawing wider than its box scrolls: focusable, so arrow keys scroll it, and named
    opts.scroll ? `tabindex="0" role="group" aria-label="${esc(opts.scroll)}"` : '',
    // keyboard tooltips: focusable, arrow keys step through the marks and a live line reads each one
    !opts.scroll && opts.keys ? `tabindex="0" role="group" aria-label="${esc(opts.keys)}" data-keys` : '',
  ].filter(Boolean).join(' ');
  const live = opts.keys && !opts.scroll ? '<div class="vh chart-live" aria-live="polite"></div>' : '';
  return `<div class="chart ${kind}${opts.cls ? ` ${opts.cls}` : ''}" data-chart="${id}" ${attrs}><div class="tip" aria-hidden="true"></div>${live}</div>`;
}

/** `size`: the box as already measured, when several charts are drawn at once (mountCharts then notes the heights too). */
function draw(c, size) {
  const { el } = c;
  const [w, h] = size || [el.clientWidth, el.clientHeight];
  if (!w) return false; // not laid out yet (hidden view): the observer draws it once it is
  const first = !c.w;
  const out = KINDS[c.kind](c.data, c.opts, { w, h, id: el.dataset.chart });
  const W = out.w || w;
  const H = out.h || h;
  el.querySelector(':scope > svg')?.remove();
  // SVG references resolve across the entire page, including hidden charts.
  el.toggleAttribute('data-fine', !!out.fine); // (marks too small for the patterns: the legend beside it follows)
  const graphic = ((out.defs || '') + out.svg).replace(/(id="|url\(#)([a-zA-Z][\w-]*)(?=[")])/g, (_, prefix, id) => prefix + el.dataset.chart + '-' + id);
  el.insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(out.label)}">${cssColor(graphic)}</svg>`);
  c.w = w; c.h = size ? h : el.clientHeight; // a drawing that sets its own height has just changed the box's
  c.opts.onDraw?.(el, first);
  c.restoreTip?.();
  return true;
}

function forget(id, c) {
  clearTimeout(c.timer);
  if (c.el) ro?.unobserve(c.el);
  charts.delete(id);
}
function sweep() {
  for (const [id, c] of charts) if (c.el ? !c.el.isConnected : c.born < epoch) forget(id, c);
}

const ro = typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => {
  for (const e of entries) {
    const c = charts.get(e.target.dataset.chart);
    if (!c || c.el !== e.target) { ro.unobserve(e.target); continue; }
    if (!e.target.isConnected) continue;
    const w = e.target.clientWidth;
    const h = e.target.clientHeight;
    if (!w || (w === c.w && h === c.h)) continue;
    clearTimeout(c.timer);
    // first sight: draw now (this runs before paint, so no empty frame); a resize settles first
    if (!c.w) draw(c); else c.timer = setTimeout(() => { if (c.el.isConnected) draw(c); }, 100);
  }
  sweep();
}) : null;

/** Draw the charts inside root and keep them sized; wires up their tooltips. */
export function mountCharts(root = document) {
  sweep();
  epoch++;
  const fresh = [...root.querySelectorAll('[data-chart]')].map((el) => [el, charts.get(el.dataset.chart)]).filter(([el, c]) => c && c.el !== el);
  // every box is measured before any chart is drawn: a drawing between two measurements lays the page out again
  const sizes = fresh.map(([el]) => [el.clientWidth, el.clientHeight]);
  fresh.forEach(([el, c], i) => {
    c.el = el;
    draw(c, sizes[i]);
    ro?.observe(el);
    bindTip(el, c);
  });
  for (const [el, c] of fresh) if (c.w) c.h = el.clientHeight;
}
export const bindTips = mountCharts;
/** How many charts are kept alive (drawn or waiting to be): for leak tests. */
export const liveCharts = () => { sweep(); return charts.size; };

function bindTip(ch, c) {
  const tip = ch.querySelector(':scope > .tip');
  if (!tip) return;
  // in the iPhone app a chart is read as Health's are: a finger runs along it, a line marks where it is,
  // each new mark is felt, and what it says stands over the plot
  const native = inApp();
  const scrubs = native && (ACROSS.has(c.kind) || SPREAD.has(c.kind));
  // (a chart that scrolls sideways would cut off what stands over it: there it belongs to the box around)
  if (native && c.opts.scroll && ch.parentElement) { ch.parentElement.classList.add('tip-host'); tip.classList.add('over'); ch.before(tip); }
  const across = ACROSS.has(c.kind);
  let rule = null;
  let shown = null;
  const mark = (t, r, sl) => {
    if (!rule) { rule = document.createElement('div'); rule.className = 'rule'; rule.setAttribute('aria-hidden', 'true'); ch.append(rule); }
    const tr = t.getBoundingClientRect();
    const x = t.dataset.at ? Number(t.dataset.at) : tr.left - r.left + sl + tr.width / 2;
    rule.style.left = `${x}px`;
    // (it comes down to a bar's top; through a curve, to the rows under it)
    rule.style.height = `${(c.kind === 'bar' || c.kind === 'hist') && t.dataset.top ? Math.max(2, Number(t.dataset.top) - 2) : tr.bottom - r.top}px`;
    rule.classList.toggle('dot', !!t.dataset.at);
    if (t.dataset.at) rule.style.setProperty('--y', `${t.dataset.top}px`);
    return x;
  };
  // what the callout would stand on makes way for it: whatever is level with it over the chart (so it doesn't
  // flicker as the finger goes along), and the chart's own labels it covers
  let hidden = [];
  const clear = () => { for (const e of hidden) e.classList.remove('chart-read'); hidden = []; };
  const makeWay = () => {
    const a = tip.getBoundingClientRect(); const box = ch.getBoundingClientRect();
    const next = [];
    const level = (e) => {
      const b = e.getBoundingClientRect();
      if (e === tip || !b.height || b.bottom <= a.top || b.top >= a.bottom || b.right <= box.left || b.left >= box.right) return;
      if (b.height > 120 && e.children.length) [...e.children].forEach(level); else next.push(e);
    };
    for (let e = ch; e && e.id !== 'view' && !e.matches('.card'); e = e.parentElement) for (let p = e.previousElementSibling; p; p = p.previousElementSibling) level(p);
    for (const e of ch.querySelectorAll(':scope > svg text')) {
      const b = e.getBoundingClientRect();
      if (b.right > a.left && b.left < a.right && b.bottom > a.top && b.top < a.bottom) next.push(e);
    }
    for (const e of hidden) if (!next.includes(e)) e.classList.remove('chart-read');
    for (const e of next) e.classList.add('chart-read');
    hidden = next;
  };
  let at = -1;
  const live = ch.querySelector(':scope > .chart-live');
  const show = (t) => {
    ch.querySelector('.kf')?.classList.remove('kf');
    shown = t || null;
    rule?.classList.toggle('on', !!t && across);
    if (native) { if (!t) clear(); ch.querySelector('.rd')?.classList.remove('rd'); }
    if (!t) { tip.classList.remove('on'); return; }
    const r = ch.getBoundingClientRect();
    const tr = t.getBoundingClientRect();
    const sl = ch.scrollLeft;
    if (native) tip.innerHTML = callout(t.dataset.tip, c.kind); else tip.textContent = t.dataset.tip;
    // centred on the mark, but kept inside the chart (a long tip near an edge would widen the page)
    const half = Math.max(40, Math.min(tip.offsetWidth, r.width) / 2);
    if (native) {
      const x = across ? mark(t, r, sl) : tr.left - r.left + tr.width / 2;
      if (across) rule.classList.add('on'); else if (scrubs) t.classList.add('rd');
      const [dx, dy] = c.opts.scroll ? [ch.offsetLeft, ch.offsetTop] : [0, 0];
      tip.style.left = `${dx + Math.min(r.width - half, Math.max(half, x))}px`;
      // over the plot, clear of the finger; under the app's top bar it would not be seen
      const bar = document.querySelector('#app .topbar')?.getBoundingClientRect().bottom || 0;
      // (nor does it leave the card for what stands above that)
      const card = ch.closest('.card')?.getBoundingClientRect().top ?? -Infinity;
      tip.style.top = `${dy + Math.max(-tip.offsetHeight - 4, bar + 4 - r.top, card + 4 - r.top)}px`;
      tip.classList.add('on');
      makeWay();
      return;
    }
    tip.style.left = `${Math.min(sl + r.width - half, Math.max(sl + half, tr.left - r.left + sl + tr.width / 2))}px`;
    tip.style.top = `${Math.max(16, t.dataset.top ? Number(t.dataset.top) : tr.top - r.top)}px`;
    tip.classList.add('on');
  };
  const clearSelection = () => {
    at = -1;
    if (live) live.textContent = '';
  };
  const point = (e) => {
    if (scrubs && e.pointerType === 'touch') return; // (scrub() below)
    // Bringing the chart into view can move a mark under a stationary mouse.
    if (at >= 0 && e.type === 'pointermove' && !e.movementX && !e.movementY) return;
    if (at >= 0) clearSelection();
    show(e.target.closest?.('[data-tip]'));
  };
  ch.addEventListener('pointermove', point);
  ch.addEventListener('pointerdown', point);
  // a finger lifting off "leaves" at once: on touch the tip stays until a tap elsewhere
  ch.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch' && at < 0) show(null); });
  // marks with an href open it on click; on a touch screen the first tap shows the tip, a second opens
  let touch = false; let armed = null;
  const away = (e) => {
    if (ch.contains(e.target)) return;
    armed = null;
    show(null);
    document.removeEventListener('pointerdown', away, true);
  };
  ch.addEventListener('pointerdown', (e) => {
    touch = e.pointerType === 'touch';
    if (touch) document.addEventListener('pointerdown', away, true);
  });
  ch.addEventListener('click', (e) => {
    const t = e.target.closest?.('[data-href]');
    if (!t) { armed = null; return; }
    if (touch && armed !== t) { armed = t; return; }
    navigate(t.dataset.href);
  });
  if (scrubs) scrub(ch, c, { across, show: (t) => { if (at >= 0) clearSelection(); show(t); }, shown: () => shown });
  if (!ch.hasAttribute('data-keys')) return;
  // keyboard: Left / Right step through the marks in drawing order, Up / Down by opts.keyRow (a grid's row), Home / End
  const off = () => {
    armed = null;
    clearSelection();
    show(null);
  };
  const select = (mark) => {
    armed = null;
    show(mark);
    mark.classList.add('kf');
    if (live) live.textContent = mark.dataset.tip;
  };
  // Resize replaces the SVG, including its highlight and tooltip anchors.
  c.restoreTip = () => {
    if (at < 0) return;
    const mark = ch.querySelectorAll(':scope > svg [data-tip]')[at];
    if (mark) select(mark); else off();
  };
  ch.addEventListener('keydown', (e) => {
    const marks = [...ch.querySelectorAll(':scope > svg [data-tip]')];
    if (!marks.length) return;
    const row = charts.get(ch.dataset.chart)?.opts.keyRow || 1;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: row, ArrowUp: -row }[e.key];
    let next;
    if (step) next = at < 0 || at >= marks.length ? (step > 0 ? 0 : marks.length - 1) : Math.max(0, Math.min(marks.length - 1, at + step));
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = marks.length - 1;
    else if (e.key === 'Escape' && tip.classList.contains('on')) { e.preventDefault(); off(); return; } else if (e.key === 'Enter' && marks[at]?.dataset.href) { e.preventDefault(); navigate(marks[at].dataset.href); return; } else return;
    e.preventDefault();
    at = next;
    select(marks[at]);
  });
  ch.addEventListener('blur', off);
}

// ---------- reading a chart with a finger (the iPhone app) ----------
const inApp = () => { try { return document.documentElement.classList.contains('in-app'); } catch { return false; } };
/** Charts read along their x axis, wherever the finger is up or down; and grids and dots, where the nearest mark counts. */
const ACROSS = new Set(['bar', 'hist', 'area', 'curve', 'lines']);
const SPREAD = new Set(['heat', 'punch', 'lanes', 'scatter', 'erastrip']);

/** "Dec 2: 3h · 2 sessions" as a small heading, the figure, and the rest under it. */
export function callout(text, kind) {
  // (a lane or a dot is named after a game, whose title can hold a colon of its own: "Halo: Reach · Dec: 3h")
  const cut = kind === 'lanes' || kind === 'scatter' ? text.lastIndexOf(': ') : text.indexOf(': ');
  if (cut < 0) return `<b>${esc(text)}</b>`;
  const [first, ...rest] = text.slice(cut + 2).split(' · ');
  // ("3h (1h tracked, 2h estimated)": the figure alone is the large one)
  const [, figure, how] = /^([^(]+) \((.+)\)$/.exec(first) || [null, first, ''];
  // ("6h 25m before tracking" under 6h 25m: only what kind of time it is)
  if (how) rest.unshift(how.startsWith(`${figure} `) ? how.slice(figure.length + 1) : how);
  const value = figure[0].toUpperCase() + figure.slice(1);
  return `<small>${esc(text.slice(0, cut))}</small><b>${esc(value)}</b>${rest.length ? `<span>${esc(rest.join(' · '))}</span>` : ''}`;
}

/**
 * A finger along the chart shows the mark it is nearest to, each new one with a haptic. Up and down
 * still scrolls the page (touch-action in app.css). A chart that itself scrolls sideways (the year
 * heatmap) is held a moment first, as in iOS.
 */
function scrub(ch, c, { across, show, shown }) {
  const HOLD = 280; const REST = 90; const SLACK = 8;
  let on = null; // { id, x, y, marks, moved, live, timer }
  const nearest = (s, x, y) => {
    let best = null; let near = Infinity;
    for (const m of s.marks) {
      const dx = Math.max(m.r.left - x, 0, x - m.r.right);
      const dy = across ? 0 : Math.max(m.r.top - y, 0, y - m.r.bottom);
      const d = dx * dx + dy * dy;
      if (d < near) { near = d; best = m.el; }
    }
    return best;
  };
  const read = (s, x, y) => {
    if (!s.marks[0]?.el.isConnected) s.marks = marks(); // (drawn again under the finger)
    const t = nearest(s, x, y);
    if (!t || t === shown()) return;
    if (s.moved || s.held) haptic('selection');
    show(t);
  };
  const marks = () => [...ch.querySelectorAll(':scope > svg [data-tip]')].map((el) => ({ el, r: el.getBoundingClientRect() }));
  const end = (e) => {
    if (!on || (e && e.pointerId !== on.id)) return;
    clearTimeout(on.timer);
    if (on.moved && on.live) show(null); // (a chart run over lets go with the finger; one tapped keeps its mark)
    on = null;
  };
  ch.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || !e.isPrimary) { end(); return; } // (a second finger is a pinch)
    const s = { id: e.pointerId, x: e.clientX, y: e.clientY, marks: marks(), moved: false, held: false, live: !c.opts.scroll, timer: 0 };
    on = s;
    // (not at once: a finger that only scrolls the page past the chart shows nothing)
    s.timer = setTimeout(() => { if (on !== s) return; if (!s.live) { s.live = true; s.held = true; } read(s, s.x, s.y); }, s.live ? REST : HOLD);
  });
  ch.addEventListener('pointermove', (e) => {
    if (!on || e.pointerId !== on.id) return;
    const dx = Math.abs(e.clientX - on.x); const dy = Math.abs(e.clientY - on.y);
    if (!on.moved && !on.held && Math.hypot(dx, dy) > SLACK) {
      if (dy > dx) { end(e); show(null); return; } // (up or down: the page's own scroll)
      on.moved = true;
    } else if (on.held) on.moved = true;
    if (!on.live) { if (on.moved) { end(e); show(null); } return; }
    if (on.moved) read(on, e.clientX, e.clientY);
  });
  ch.addEventListener('pointerup', (e) => {
    // a quick tap: the mark under it
    if (on && e.pointerId === on.id && !on.moved) read(on, on.x, on.y);
    end(e);
  });
  // (the page began to scroll)
  ch.addEventListener('pointercancel', (e) => { if (on && e.pointerId === on.id) { end(e); show(null); } });
  // held, it reads instead of scrolling
  ch.addEventListener('touchmove', (e) => { if (on?.held && e.cancelable) e.preventDefault(); }, { passive: false });
}

// ---------- shared drawing helpers ----------
const r1 = (v) => Math.round(v * 10) / 10;
/** Width of 11px axis text (system UI font), estimated: digits and short words average ~6.2px. */
// axis text is sized in rem (0.6875rem): with larger text (Dynamic Type on an iPhone) each label is
// wider, so the room labels need grows with the root font size, or months overlap ("NovDec")
const remScale = () => { try { return (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16; } catch { return 1; } };
export const textWidth = (s) => String(s).length * 6.9 * remScale();
/** Width of a game's title in 12px semibold, letter by letter: capitals are twice as wide as "il". */
const titleWidth = (s) => [...String(s)].reduce((w, c) => w + (/[MWm@%…\u2E80-\uFFFF]/.test(c) ? 11 : /[A-Z&]/.test(c) ? 8.3 : /[iljtfrI.,:;'’|! ]/.test(c) ? 4 : 6.8), 0) * remScale();
/** A title cut with an ellipsis to fit `room` px. */
export function fitTitle(s, room) {
  if (titleWidth(s) <= room) return s;
  let t = [...s];
  while (t.length > 1 && titleWidth(`${t.join('')}…`) > room) t = t.slice(0, -1);
  return `${t.join('').trimEnd()}…`;
}

// tick steps in minutes: 5-30m, then 1, 2, 4, 6, 8, 10, 12, 16, 20, 24, 30, 40, 50, 60, 80, 100…h
const HOUR_STEPS = [1, 2, 4, 6, 8, 10, 12, 16, 20, 24, 30, 40, 50, 60, 80];
for (let k = 10; k <= 1e4; k *= 10) HOUR_STEPS.push(...[10, 12, 16, 20, 24, 30, 40, 50, 60, 80].map((x) => x * k));
const MIN_STEPS = [5, 10, 15, 20, 30, ...HOUR_STEPS.map((x) => x * 60)];
const COUNT_STEPS = [];
for (let k = 1; k <= 1e9; k *= 10) COUNT_STEPS.push(k, 2 * k, 5 * k);

/** Round axis ticks from 0 to at least `max`: at most `target` steps, each label distinct. */
export function niceScale(max, { target = 4, unit = 'min' } = {}) {
  const steps = unit === 'min' ? MIN_STEPS : COUNT_STEPS;
  const top0 = Math.max(0, Number(max) || 0);
  // minute steps only up to one hour: 20m steps to 80m would read 0, 20m, 40m, 1h, 1h
  const step = steps.find((s) => Math.ceil(top0 / s) <= target && (unit !== 'min' || s >= 60 || Math.ceil(top0 / s) * s <= 60)) || steps[steps.length - 1];
  const top = Math.max(unit === 'min' && !top0 ? 60 : step, Math.ceil(top0 / step) * step);
  const st = unit === 'min' && !top0 ? 30 : step;
  const ticks = [];
  for (let t = 0; t <= top + 1e-9; t += st) ticks.push(t);
  const fmt = unit === 'min' ? (t) => (t ? fmtMin(t, { short: true }) : '0') : (t) => (t ? t.toLocaleString() : '0');
  return { max: top, step: st, ticks, fmt };
}

/** Plot area inside a box: left padding fits the widest y label. */
export function plotArea({ w, h }, yLabels = [], { top = 8, bottom = 20, right = 2 } = {}) {
  // ("30m" is as long as "24h" and wider: an m takes the room of two digits)
  const wide = (t) => textWidth(t) + (/m/.test(t) ? 4.5 * remScale() : 0);
  const side = Math.max(30, Math.ceil(Math.max(0, ...yLabels.map(wide))) + 8);
  // (in the iPhone app the values stand to the right of the plot, as in Health)
  const trail = inApp();
  const left = trail ? 2 : side;
  return { x: left, y: top, w: Math.max(1, w - left - (trail ? Math.max(side, right) : right)), h: Math.max(1, h - top - bottom), W: w, H: h, trail };
}

/** A word level with something in the plot, on the side the values are on. */
const beside = (a, y, text, gap) => `<text x="${a.trail ? a.x + a.w + gap : a.x - gap}" y="${y}" text-anchor="${a.trail ? 'start' : 'end'}">${esc(text)}</text>`;
/** Dashed gridlines at each tick above 0, a solid baseline at 0, labels right-aligned left of the plot. */
export function yAxis(a, scale, fmt = scale.fmt) {
  return scale.ticks.map((t) => {
    const y = r1(a.y + a.h - (t / scale.max) * a.h);
    return `<line class="${t ? 'gridline' : 'baseline'}" x1="${a.x}" x2="${a.x + a.w}" y1="${y}" y2="${y}"/>${beside(a, y + 3.5, fmt(t), 6)}`;
  }).join('');
}

/** X labels centred on x, kept inside the box and dropped where they would touch the previous one. */
export function xLabels(a, items) {
  let lastRight = -Infinity;
  let out = '';
  for (const { x, text } of items) {
    if (!text) continue;
    const half = textWidth(text) / 2;
    // never left of the plot (the y axis labels end there) or past the right edge (with a little
    // room: the width is estimated, and some labels render a pixel or two wider)
    const cx = Math.min(a.W - half - 2, Math.max(a.x - 2 + half, x));
    if (cx - half < lastRight + 6) continue;
    lastRight = cx + half;
    out += `<text x="${r1(cx)}" y="${a.H - 5}" text-anchor="middle">${esc(text)}</text>`;
  }
  return out;
}

/**
 * The x axis of a series of periods: every k-th label, so none is narrower than its text. Labels that
 * open a year (`year: true`) go first, and the others fill the room between them.
 */
function periodLabels(a, labels, X) {
  const every = everyFor(labels, a.W - a.x);
  if (!labels.some((l) => l.year)) return xLabels(a, labels.map((l, i) => ({ x: X(i), text: i % every === 0 ? l.label : '' })));
  const placed = [];
  const place = (l, i) => {
    const half = textWidth(l.label) / 2;
    const cx = Math.min(a.W - half - 2, Math.max(a.x - 2 + half, X(i)));
    if (placed.some((p) => cx - half < p.r + 6 && cx + half > p.l - 6)) return;
    placed.push({ i, l: cx - half, r: cx + half, cx, text: l.label });
  };
  labels.forEach((l, i) => { if (l.year) place(l, i); });
  let from = 0;
  labels.forEach((l, i) => { if (l.year) from = i; else if ((l.pause || (i - from) % every === 0) && l.label) place(l, i); });
  return placed.sort((p, q) => p.i - q.i).map((p) => `<text x="${r1(p.cx)}" y="${a.H - 5}" text-anchor="middle">${esc(p.text)}</text>`).join('');
}

/** A bar whose top corners are rounded (radius r) and whose foot sits square on the baseline. */
export function barTop(x, y, w, h, r = 4) {
  r = Math.max(0, Math.min(r, w / 2, h));
  return `M${r1(x)},${r1(y + h)}V${r1(y + r)}Q${r1(x)},${r1(y)} ${r1(x + r)},${r1(y)}H${r1(x + w - r)}Q${r1(x + w)},${r1(y)} ${r1(x + w)},${r1(y + r)}V${r1(y + h)}Z`;
}

/** Transparent hover target; the tooltip shows `tip`, placed at height `top` (default: the target's top). */
export const hit = (x, y, w, h, tip, top, href, at) => `<rect class="hit${href ? ' go' : ''}" x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="transparent" data-tip="${esc(tip)}"${top !== undefined ? ` data-top="${r1(top)}"` : ''}${href ? ` data-href="${esc(href)}"` : ''}${at !== undefined ? ` data-at="${r1(at)}"` : ''}/>`;

/** "Title: 122h total, busiest Oct 2 with 17h 25m" ("Title: nothing played" when empty). */
export function summarize(title, items, fmt = (v) => fmtMin(v)) {
  const total = items.reduce((a, d) => a + (d.value || 0), 0);
  if (!total) return `${title}: nothing played`;
  const top = items.reduce((a, d) => (d.value > a.value ? d : a), items[0]);
  return `${title}: ${fmt(total)} total, busiest ${top.name || top.label} with ${fmt(top.value)}`;
}

// The patterns of history, one for each thing it rests on (see BASIS_FILL): estimates hatched, imported
// sessions dotted on a near-solid fill, estimates you confirmed cross-hatched, estimates anchored by an
// achievement unlock striped across, hours assumed for a game its platform reports no time for as open
// dots on a pale fill (the lightest: the least certain). Each in any colour: the accent, or a platform's.
const mix = (color, pct) => `color-mix(in srgb, ${color} ${pct}%, transparent)`;
const PATTERN = {
  estimated: (id, c) => `<pattern id="${id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="${mix(c, 22)}"/><line x1="0" y1="0" x2="0" y2="6" stroke="${mix(c, 70)}" stroke-width="2.2"/></pattern>`,
  imported: (id, c) => `<pattern id="${id}" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="${mix(c, 72)}"/><circle cx="3" cy="3" r="1.15" fill="var(--panel)" fill-opacity=".75"/></pattern>`,
  confirmed: (id, c) => `<pattern id="${id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="${mix(c, 26)}"/><line x1="0" y1="0" x2="0" y2="6" stroke="${mix(c, 78)}" stroke-width="1.6"/><line x1="0" y1="0" x2="6" y2="0" stroke="${mix(c, 78)}" stroke-width="1.6"/></pattern>`,
  anchored: (id, c) => `<pattern id="${id}" width="6" height="5" patternUnits="userSpaceOnUse"><rect width="6" height="5" fill="${mix(c, 22)}"/><line x1="0" y1="1.2" x2="6" y2="1.2" stroke="${mix(c, 75)}" stroke-width="2"/></pattern>`,
  assumed: (id, c) => `<pattern id="${id}" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="${mix(c, 14)}"/><circle cx="3" cy="3" r="1.5" fill="none" stroke="${mix(c, 80)}" stroke-width="1"/></pattern>`,
};
const ACCENT = 'var(--accent-mark)';
// (pt-hatch is written out: the one id older pages and saved charts know the estimated fill by)
export const HATCH = '<defs><pattern id="pt-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="color-mix(in srgb, var(--accent-mark) 22%, transparent)"/><line x1="0" y1="0" x2="0" y2="6" stroke="color-mix(in srgb, var(--accent-mark) 70%, transparent)" stroke-width="2.2"/></pattern>'
  + '<pattern id="pt-hatch-ov" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="4" stroke="var(--panel)" stroke-opacity=".55" stroke-width="1.6"/></pattern>'
  + `${PATTERN.imported('vg-imported', ACCENT)}${PATTERN.confirmed('vg-confirmed', ACCENT)}${PATTERN.anchored('vg-anchored', ACCENT)}${PATTERN.assumed('vg-assumed', ACCENT)}</defs>`;
// a kind of history in a platform's colour: the pattern is made when first asked for, and a chart
// carries the ones its marks use
const TINTED = new Map(); // id -> <pattern>
/** The fill for `basis` (estimated, confirmed...) played on `platform`: its pattern, in the platform's colour. */
export function historyFill(basis, platform) {
  if (!PATTERN[basis]) return BASIS_FILL[basis] || 'url(#pt-hatch)';
  const id = `vgp-${basis}-${String(platform).toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
  if (!TINTED.has(id)) TINTED.set(id, PATTERN[basis](id, plat(platform).color));
  return `url(#${id})`;
}
/** HATCH plus the tinted patterns the marks of a chart refer to. */
const defsFor = (marks) => { let extra = ''; for (const [id, def] of TINTED) if (marks.includes(`url(#${id})`)) extra += def; return extra ? HATCH.replace('</defs>', `${extra}</defs>`) : HATCH; };
/** The kinds of history in words, for tooltips. */
const HISTORY_KINDS = [['imported', 'imported'], ['confirmed', 'confirmed by you'], ['anchored', 'dated by unlocks'], ['estimated', 'estimated'], ['assumed', 'assumed from achievements']];
/** The fill of each kind of history: imported sessions, estimates you confirmed, unlock-anchored, other estimates. */
export const BASIS_FILL = { imported: 'url(#vg-imported)', confirmed: 'url(#vg-confirmed)', anchored: 'url(#vg-anchored)', estimated: 'url(#pt-hatch)', assumed: 'url(#vg-assumed)' };

// ---------- bar chart ----------
// Stack order, bottom up: neighbours differ in lightness (Steam and PlayStation 2.7:1 apart in dark),
// other keys follow in their own order, estimated history always on top.
const STACK_ORDER = ['steam', 'psn', 'xbox', 'nintendo', 'retroachievements', 'romm', 'gamevault', 'lichess', 'guildwars2', 'questarr', 'chesscom', 'activitywatch', 'pcgames', 'gamescrobbler', 'tetrio', 'drop', 'gaseous', 'onlinego', 'homeassistant', 'rescuetime', 'zaparoo', 'muos', 'lishogi', 'tachi', 'itch', 'custom', 'manual', 'import'];
const HISTORY_ORDER = { imported: 60, confirmed: 70, anchored: 80, estimated: 98, assumed: 99 };
const stackRank = (k) => HISTORY_ORDER[k] ?? (STACK_ORDER.includes(k) ? STACK_ORDER.indexOf(k) : 50);

// Bars narrower than this can't show a 6px pattern: every kind of history is one paler shade there.
const PATTERN_MIN = 11;
/** The segments of a narrow bar: tracked play as it is, all history of one color added up into a paler shade of it. */
function plainHistory(stack) {
  const out = []; const pale = new Map();
  for (const s of stack) {
    if (!(s.key in HISTORY_ORDER)) { out.push(s); continue; }
    const c = s.flat || ACCENT;
    if (!pale.has(c)) { pale.set(c, { key: 'estimated', value: 0, color: `color-mix(in srgb, ${c} 48%, var(--panel))` }); out.push(pale.get(c)); }
    pale.get(c).value += s.value;
  }
  return out;
}

registerChart('bar', (data, opts, box) => {
  const { color = 'var(--accent-mark)', unit = 'min' } = opts;
  const n = Math.max(1, data.length);
  const max = Math.max(0, ...data.map((d) => d.value));
  const scale0 = niceScale(max, { unit, target: Math.max(2, Math.min(5, Math.floor((box.h - 28) / 34))) });
  const fmt = opts.formatTick || scale0.fmt;
  const a = plotArea(box, scale0.ticks.map(fmt));
  const slot = a.w / n;
  const gap = Math.max(1, Math.min(6, slot * 0.28));
  const bw = Math.max(1, Math.min(opts.maxBar || 44, slot - gap));
  const rad = Math.min(4, bw / 2);
  const fine = bw < PATTERN_MIN;
  let marks = '';
  let hits = '';
  data.forEach((d, i) => {
    const x = a.x + i * slot + (slot - bw) / 2;
    const tip = d.tip || `${d.name || d.label}: ${fmtMin(d.value)}`;
    let topY = a.y + a.h;
    if (d.stack && d.stack.length) {
      const segs = (fine ? plainHistory(d.stack) : d.stack).filter((z) => z.value > 0).sort((p, q) => stackRank(p.key) - stackRank(q.key));
      segs.forEach((s, j) => {
        const h = (s.value / scale0.max) * a.h;
        topY -= h;
        // a 1px line in the card colour splits the segments; only the top one is rounded
        const shape = j === segs.length - 1 ? `<path class="mk" d="${barTop(x, topY, bw, h, rad)}"` : `<rect class="mk" x="${r1(x)}" y="${r1(topY)}" width="${r1(bw)}" height="${r1(h)}"`;
        marks += `${shape} data-key="${esc(s.key || '')}" fill="${s.color}" stroke="var(--panel)" stroke-width="${fine ? 0.5 : 1}"/>`;
      });
    } else if (d.value > 0) {
      const h = Math.max(2, (d.value / scale0.max) * a.h);
      topY -= h;
      marks += `<path class="mk" d="${barTop(x, topY, bw, h, rad)}" fill="${d.color || color}"/>`;
    }
    hits += hit(a.x + i * slot, a.y, slot, a.h, d.href ? `${tip} · ${opts.hrefHint || 'open'}` : tip, topY, d.href);
  });
  // labels at most every 32px (wider labels need more), thinned again if they would touch
  const mid = (i) => a.x + i * slot + slot / 2;
  // (a pause between months, "4 yrs", is named where the months leave room)
  const labels = data.some((d) => d.pause) ? periodLabels(a, data.map((d) => ({ label: d.label, pause: d.pause, year: !!d.label && !d.pause })), mid)
    : opts.labelEvery ? xLabels(a, data.map((d, i) => ({ x: mid(i), text: i % opts.labelEvery === 0 ? d.label : '' }))) : periodLabels(a, data, mid);
  return {
    fine: fine && data.some((d) => d.stack?.some((s) => s.value > 0 && s.key in HISTORY_ORDER)),
    defs: defsFor(marks),
    svg: `<g class="axis">${yAxis(a, scale0, fmt)}${labels}</g>${marks}${hits}`,
    label: opts.summary ? opts.summary(data) : summarize(opts.title || 'Playtime', data),
  };
});

/**
 * Bar chart. data: [{ label, name?, value, color?, stack?: [{ key, value, color }], tip?, href? }]
 * A bar with an href opens it on click, and on Enter when the chart has opts.keys; opts.hrefHint
 * ends its tooltip ("… · see sessions").
 * `pause: true` marks a column that stands for months left out: the other labels go before its own.
 * `label` is the x axis text, `name` the longer form used in tooltips and the summary.
 * opts: { title (aria summary), size: 'page' | 'card' | 'small', color, unit: 'min' | 'count',
 *   labelEvery, formatTick, maxBar (px), summary(data) }
 */
export const barChart = (data, opts = {}) => chart('bar', data, { size: 'card', ...opts });

// ---------- year heatmap ----------
registerChart('heat', ({ year, days, estimated = {}, weekStartsOn = 1 }, opts, box) => {
  const start = new Date(year, 0, 1);
  const offset = (start.getDay() - weekStartsOn + 7) % 7;
  const top = 18; const left = 30; let gap = 3;
  let cell = Math.max(11, Math.min(15, Math.floor((box.w - left) / 54) - gap));
  // a column a little too narrow for the whole year (the game page's at 1280-1440 wide) takes
  // smaller cells rather than hiding January and the weekday names; a phone still scrolls
  if (left + 54 * (cell + gap) > box.w) {
    const fit = Math.floor((box.w - left) / 54) - 2;
    if (fit >= 8) { gap = 2; cell = fit; }
  }
  const pitch = cell + gap;
  const max = heatTop(days);
  const color = heatColor(max);
  let rects = '';
  let months = '';
  const d = new Date(start);
  let lastMonth = -1;
  const today = new Date();
  let total = 0; let played = 0; let best = null; let todayX = null; let lastX = null;
  while (d.getFullYear() === year) {
    const idx = Math.floor((d - start) / 864e5 + 0.5) + offset;
    const col = Math.floor(idx / 7);
    const row = idx % 7;
    const key = `${year}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const m = days[key] || 0;
    const future = d > today;
    const est = estimated[key] || 0;
    const mostlyEst = m && est >= m / 2;
    const name = dateText(d, { weekday: 'short', month: 'short', day: 'numeric' });
    const tip = `${name}: ${m ? fmtMin(m) : 'no play'}${est ? ` (${fmtMin(est)} estimated)` : ''}`;
    const x = left + col * pitch; const y = top + row * pitch;
    if (m) { total += m; played++; lastX = x; if (!best || m > best.value) best = { value: m, name: dateText(d, { month: 'short', day: 'numeric' }) }; }
    if (d.toDateString() === today.toDateString()) todayX = x;
    rects += `<rect class="hit" x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.5" fill="${future ? 'transparent' : color(m)}" ${future ? 'stroke="var(--line)" stroke-dasharray="2 2"' : ''} data-tip="${esc(tip)}"/>`;
    // estimated days keep their intensity colour, with a hatch overlay
    if (mostlyEst && !future) rects += `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.5" fill="url(#pt-hatch-ov)" pointer-events="none"/>`;
    if (d.getMonth() !== lastMonth) {
      lastMonth = d.getMonth();
      // a month starting in the last column of the year has no room for its name
      if (col < 52) months += `<text x="${x}" y="12">${dateText(d, { month: 'short' })}</text>`;
    }
    d.setDate(d.getDate() + 1);
  }
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dayLabels = [1, 3, 5].map((r) => `<text x="0" y="${top + r * pitch + cell - 2}">${wd[(r + weekStartsOn) % 7]}</text>`).join('');
  // (where it opens: the last week with play, so a game played in spring is not a page of empty autumn)
  opts.openX = (lastX ?? todayX) === null ? null : (lastX ?? todayX) + cell;
  return {
    defs: HATCH,
    w: left + 54 * pitch,
    h: top + 7 * pitch,
    svg: `<g class="axis">${months}${dayLabels}</g>${rects}`,
    label: total ? `${year}: ${fmtMin(total)} on ${played} day${played === 1 ? '' : 's'}, busiest ${best.name} with ${fmtMin(best.value)}` : `${year}: nothing played`,
  };
});

/**
 * The minutes at the top of the scale. One marathon day would leave every other day in the palest
 * shade, so the scale ends a little over a long day (9 in 10 are shorter); the darkest shade starts
 * at a round half hour, which the legend names.
 */
export function heatTop(days) {
  const played = Object.values(days).filter((m) => m > 0).sort((x, y) => x - y);
  const max = Math.max(60, played.at(-1) || 0);
  const long = played.length >= 10 ? Math.min(max, 1.5 * played[Math.floor((played.length - 1) * 0.9)]) : max;
  return Math.max(30, Math.floor((long * 0.6) / 30) * 30) / 0.6;
}
function heatColor(max) {
  const levels = [0, 0.15, 0.35, 0.6, 1];
  return (m) => {
    if (!m) return 'var(--track)';
    const lvl = levels.findIndex((l) => m / max <= l);
    return `color-mix(in srgb, var(--accent-mark) ${[0, 30, 50, 75, 100][lvl < 0 ? 4 : lvl]}%, var(--track))`;
  };
}

/** Every day of a year; scrolls sideways where it does not fit and opens on the latest week with play. */
export function heatmap(year, days, { weekStartsOn = 1, estimated = {} } = {}) {
  const max = heatTop(days);
  const color = heatColor(max);
  return chart('heat', { year, days, estimated, weekStartsOn }, {
    scroll: `Activity in ${year}, by day`,
    // first draw: the last week with play (else today's, or the year's end) at the right edge
    onDraw(el, first) {
      if (!first) return;
      const x = charts.get(el.dataset.chart)?.opts.openX;
      el.scrollLeft = x ? Math.max(0, x + 8 - el.clientWidth) : el.scrollWidth;
    },
  }) + `<div class="row small muted heat-legend" aria-hidden="true">${Object.keys(estimated).length ? '<span class="hatch-dot dot"></span> estimated &nbsp;&nbsp;' : ''}Less ${[0, 0.1, 0.3, 0.55, 1].map((f) => `<span style="background:${color(f * max)}"></span>`).join('')} Over ${fmtMin(Math.round(max * 0.6))}</div>`;
}

// ---------- small fixed-size pieces ----------
/** KPI background trend: up to 14 points as mini bars, else an area. Under 3 points there is no trend (on January 2, "This year" was one stray square). */
export function sparkline(values, { color = 'var(--accent-mark)' } = {}) {
  const n = values.length;
  if (n < 3) return '';
  const max = Math.max(1, ...values);
  if (n <= 14) return `<div class="spark spark-bars" aria-hidden="true">${values.map((v) => `<i style="height:${v > 0 ? Math.max(6, (v / max) * 100) : 0}%"></i>`).join('')}</div>`;
  const gradient = `spark-${++nextId}`;
  const pts = values.map((v, i) => `${(i / (n - 1)) * 100},${40 - (v / max) * 36}`);
  return `<svg class="spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="${gradient}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".5"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    <path d="M0,40 L${pts.join(' L')} L100,40 Z" fill="url(#${gradient})"/><polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`;
}

export function donut(segments, { label = '', sub = '', title = 'Share' } = {}) {
  const total = segments.reduce((a, s) => a + s.value, 0) || 1;
  const r = 52; const c = 2 * Math.PI * r;
  let off = 0;
  const positive = segments.filter(s => s.value > 0);
  const arcs = positive.map((s) => {
    const len = (s.value / total) * c;
    const el = `<circle r="${r}" cx="70" cy="70" fill="none" stroke="${s.color}" stroke-width="16" stroke-dasharray="${positive.length === 1 ? len : len - Math.min(2, len * 0.1)} ${c}" stroke-dashoffset="${-off}" transform="rotate(-90 70 70)"><title>${esc(s.label)}: ${fmtMin(s.value)}</title></circle>`;
    off += len;
    return el;
  }).join('');
  const aria = `${title}: ${segments.map((s) => `${s.label} ${Math.round((s.value / total) * 100)}%`).join(', ')}`;
  return `<svg viewBox="0 0 140 140" role="img" aria-label="${esc(aria)}"><circle r="${r}" cx="70" cy="70" fill="none" stroke="var(--track)" stroke-width="16"/>${arcs}
    <text x="70" y="68" text-anchor="middle" fill="var(--text)" font-size="${Math.min(20, r1(115 / Math.max(1, label.length)))}" font-weight="800">${esc(label)}</text>
    <text x="70" y="86" text-anchor="middle" fill="var(--muted)" font-size="12">${esc(sub)}</text></svg>`;
}

/** Horizontal bars of top games. */
export function topList(games, { coverFn, limit = 10 } = {}) {
  const max = Math.max(1, ...games.map((g) => g.minutes));
  return games.slice(0, limit).map((g, i) => `
    <a class="hbar" href="/game/${g.game_id}" data-link>
      ${coverFn(g)}
      <div style="min-width:0"><div class="ellipsis" style="font-weight:600">${esc(g.title)}</div>
        <div class="track" style="display:flex"><i style="width:${((g.minutes - (g.estimated_minutes || 0)) / max) * 100}%;background:${i === 0 ? 'var(--accent-grad)' : 'var(--accent-mark)'};opacity:${1 - i * 0.05}"></i>${g.estimated_minutes ? `<i class="hatch-bg" style="width:${(g.estimated_minutes / max) * 100}%" title="${fmtMin(g.estimated_minutes)} estimated from history"></i>` : ''}</div></div>
      <div class="hb-val nowrap">${fmtMin(g.minutes, { short: g.minutes > 600 })}<div class="tiny muted">${g.sessions ? `${g.sessions.toLocaleString()} sess.` : g.estimated_minutes ? 'est.' : ''}</div></div>
    </a>`).join('');
}

export function platformLegend(list, extra = '') {
  return `<div class="legend">${list.map((p) => `<span><i class="dot" style="background:${plat(p.platform).color}"></i>${esc(plat(p.platform).label)} · ${fmtMin(p.minutes, { short: true })}</span>`).join('')}${extra}</div>`;
}

// ---------- shared by the kinds below ----------
/** The estimated-history hatch in a series' own colour, as a <pattern id=…> for a chart's <defs>. */
export const hatchDef = (id, color) => `<pattern id="${id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="color-mix(in srgb, ${color} 22%, transparent)"/><line x1="0" y1="0" x2="0" y2="6" stroke="color-mix(in srgb, ${color} 75%, transparent)" stroke-width="2.2"/></pattern>`;
/** "Mon" / "Monday" for getDay() index d (Jan 7 2024 was a Sunday). */
export const dayName = (d, weekday = 'short') => dateText(new Date(2024, 0, 7 + d), { weekday });
const ticksFor = (box, reserve = 28) => Math.max(2, Math.min(5, Math.floor((box.h - reserve) / 34)));
/** Labels every k-th slot so none is narrower than its text; xLabels() thins again if they would touch. */
const everyFor = (labels, width) => {
  const lw = Math.max(32, Math.max(0, ...labels.map((l) => textWidth(l.label || ''))) + 10);
  return Math.max(1, Math.ceil(labels.length / Math.max(1, Math.floor(width / lw))));
};
const sum = (xs) => xs.reduce((a, v) => a + (v || 0), 0);
const pts = (list) => list.map(([x, y]) => `${r1(x)},${r1(y)}`).join(' ');

// ---------- punchcard: weekday x hour ----------
/**
 * data: { minutes: number[7][24] (index 0 = Sunday, as getDay()), weekStartsOn }. Rows follow the
 * week start. opts.hourLabel(h) names an hour ("6p" or "18"). Its height follows its width.
 */
registerChart('punch', ({ minutes, weekStartsOn = 1 }, opts, box) => {
  const hl = opts.hourLabel || ((h) => String(h));
  const left = 36; const top = 2; const bottom = 22; const gap = 2;
  const pitch = Math.max(7, (box.w - left) / 24);
  const ch = Math.round(Math.max(18, Math.min(26, pitch * 0.85)));
  const max = Math.max(1, ...minutes.flat());
  const color = heatColor(max);
  let cells = ''; let days = ''; let total = 0; let best = null;
  for (let r = 0; r < 7; r++) {
    const d = (r + weekStartsOn) % 7;
    const y = top + r * ch;
    days += `<text x="0" y="${r1(y + ch / 2 + 3.5)}">${esc(dayName(d))}</text>`;
    for (let hr = 0; hr < 24; hr++) {
      const m = minutes[d]?.[hr] || 0;
      total += m;
      if (m && (!best || m > best.m)) best = { m, d, hr };
      const tip = `${dayName(d, 'long')} ${hl(hr)}–${hl((hr + 1) % 24)}: ${m ? fmtMin(m) : 'no play'}`;
      cells += `<rect class="hit" x="${r1(left + hr * pitch + gap / 2)}" y="${r1(y + gap / 2)}" width="${r1(pitch - gap)}" height="${r1(ch - gap)}" rx="2.5" fill="${color(m)}" data-tip="${esc(tip)}"/>`;
    }
  }
  const H = top + 7 * ch + bottom;
  const every = pitch * 3 >= 30 ? 3 : 6;
  const hours = xLabels({ x: left, W: box.w, H }, Array.from({ length: 24 }, (_, hr) => ({ x: left + hr * pitch + pitch / 2, text: hr % every === 0 ? hl(hr) : '' })));
  const title = opts.title || 'When you play';
  return {
    h: H,
    svg: `<g class="axis">${days}${hours}</g>${cells}`,
    label: total ? `${title}: ${fmtMin(total)} of timed play, busiest ${dayName(best.d, 'long')} ${hl(best.hr)} with ${fmtMin(best.m)}` : `${title}: nothing played`,
  };
});
/** Weekday x hour grid; arrow keys walk it (Up / Down by a day). */
export const punchcard = (data, opts = {}) => chart('punch', data, { keyRow: 24, ...opts });

// ---------- histogram ----------
/**
 * data: { buckets: [{ label, min, max (null = open), count, minutes }], median, p90 } (minutes).
 * Bars count sessions; a solid line marks the median, a dashed one the 90th percentile.
 */
registerChart('hist', ({ buckets, median, p90 }, opts, box) => {
  const n = Math.max(1, buckets.length);
  const scale = niceScale(Math.max(0, ...buckets.map((b) => b.count)), { unit: 'count', target: ticksFor(box, 48) });
  const a = plotArea(box, scale.ticks.map(scale.fmt), { top: 22 });
  const y = (v) => a.y + a.h - (v / scale.max) * a.h;
  const slot = a.w / n;
  const bw = Math.max(2, slot - Math.max(2, Math.min(8, slot * 0.18)));
  const name = (b) => b.label.replace('-', '–');
  let marks = ''; let hits = '';
  buckets.forEach((b, i) => {
    const x = a.x + i * slot + (slot - bw) / 2;
    if (b.count) marks += `<path class="mk" d="${barTop(x, y(b.count), bw, a.y + a.h - y(b.count), 4)}" fill="var(--accent-mark)"/>`;
    hits += hit(a.x + i * slot, a.y, slot, a.h, `${name(b)}: ${b.count.toLocaleString()} session${b.count === 1 ? '' : 's'}${b.minutes ? ` (${fmtMin(b.minutes)})` : ''}`, y(b.count));
  });
  const at = (v) => {
    const i = buckets.findIndex((b) => v >= b.min && (b.max == null || v < b.max));
    if (i < 0) return null;
    const b = buckets[i];
    return a.x + (i + (b.max == null ? 0.2 : (v - b.min) / (b.max - b.min))) * slot;
  };
  const lines = [];
  if (median) lines.push({ x: at(median), text: `median ${fmtMin(median)}`, dash: '' });
  if (p90) lines.push({ x: at(p90), text: `90% under ${fmtMin(p90)}`, dash: '4 3' });
  const placed = lines.filter((l) => l.x != null);
  // side by side when they would touch: the left label ends at its line, the right one starts at its line
  const close = placed.length === 2 && Math.abs(placed[1].x - placed[0].x) < (textWidth(placed[0].text) + textWidth(placed[1].text)) / 2 + 8;
  let ref = '';
  placed.forEach((l, k) => {
    const w = textWidth(l.text);
    let anchor = 'middle'; let tx = l.x;
    if (close) { anchor = k === 0 ? 'end' : 'start'; tx = k === 0 ? l.x - 3 : l.x + 3; }
    const left0 = anchor === 'end' ? tx - w : anchor === 'start' ? tx : tx - w / 2;
    tx += Math.max(0, 2 - left0) - Math.max(0, left0 + w - a.W + 2);
    ref += `<line class="ref" x1="${r1(l.x)}" x2="${r1(l.x)}" y1="${a.y - 6}" y2="${a.y + a.h}" stroke-dasharray="${l.dash}"/><text x="${r1(tx)}" y="12" text-anchor="${anchor}">${esc(l.text)}</text>`;
  });
  const every = everyFor(buckets.map((b) => ({ label: name(b) })), a.w);
  const labels = xLabels(a, buckets.map((b, i) => ({ x: a.x + i * slot + slot / 2, text: i % every === 0 ? name(b) : '' })));
  const count = sum(buckets.map((b) => b.count));
  const title = opts.title || 'Session lengths';
  return {
    svg: `<g class="axis">${yAxis(a, scale)}${labels}${ref}</g>${marks}${hits}`,
    label: count ? `${title}: ${count.toLocaleString()} session${count === 1 ? '' : 's'}${median ? `, median ${fmtMin(median)}` : ''}${p90 ? `, 90% under ${fmtMin(p90)}` : ''}` : `${title}: no sessions`,
  };
});
export const histogram = (data, opts = {}) => chart('hist', data, { size: 'card', cls: 'bar', ...opts });

// ---------- stacked area over time ----------
/**
 * data: { labels: [{ label, name }], series: [{ name, color, tracked: number[], estimated: number[] }] }.
 * Tracked play of every series stacks bottom up; their estimated history stacks on top, hatched in
 * each series' colour.
 */
registerChart('area', ({ labels, series }, opts, box) => {
  const n = labels.length;
  const layers = [
    ...series.map((s, j) => ({ s, j, vals: s.tracked, est: false })),
    ...series.map((s, j) => ({ s, j, vals: s.estimated || [], est: true })),
  ].filter((l) => l.vals.some((v) => v > 0));
  const totals = labels.map((_, i) => sum(layers.map((l) => l.vals[i])));
  const scale = niceScale(Math.max(0, ...totals), { unit: 'min', target: ticksFor(box) });
  const a = plotArea(box, scale.ticks.map(scale.fmt), { right: 4 });
  const X = (i) => (n === 1 ? a.x + a.w / 2 : a.x + (i / (n - 1)) * a.w);
  const Y = (v) => a.y + a.h - (v / scale.max) * a.h;
  const xs = n === 1 ? [a.x, a.x + a.w] : labels.map((_, i) => X(i));
  const at = (vals, i) => (n === 1 ? vals[0] : vals[i]) || 0;
  let base = xs.map(() => 0);
  let defs = '';
  let marks = '';
  for (const l of layers) {
    const top = xs.map((_, i) => base[i] + at(l.vals, i));
    const id = `${box.id}-h${l.j}`;
    if (l.est) defs += hatchDef(id, l.s.color);
    marks += `<polygon class="mk" data-key="${esc(l.est ? 'estimated' : l.s.name)}" points="${pts([...xs.map((x, i) => [x, Y(top[i])]), ...xs.map((x, i) => [x, Y(base[i])]).reverse()])}" fill="${l.est ? `url(#${id})` : l.s.color}" stroke="var(--panel)" stroke-width="1" stroke-linejoin="round"/>`;
    base = top;
  }
  if (layers.length) marks += `<polyline points="${pts(xs.map((x, i) => [x, Y(base[i])]))}" fill="none" stroke="var(--text)" stroke-opacity=".5" stroke-width="1.2"/>`;
  const slot = n === 1 ? a.w : a.w / (n - 1);
  let hits = '';
  labels.forEach((lb, i) => {
    const parts = series.map((s) => ({ s, t: s.tracked[i] || 0, e: (s.estimated || [])[i] || 0 })).filter((p) => p.t + p.e > 0);
    const est = sum(parts.map((p) => p.e));
    const tip = `${lb.name}: ${totals[i] ? fmtMin(totals[i]) : 'no play'}${parts.length > 1 ? ` · ${parts.map((p) => `${p.s.name} ${fmtMin(p.t + p.e, { short: p.t + p.e >= 600 })}`).join(', ')}` : ''}${est ? ` · ${fmtMin(est)} estimated` : ''}`;
    const x0 = Math.max(a.x, X(i) - slot / 2);
    hits += hit(x0, a.y, Math.min(a.x + a.w, X(i) + slot / 2) - x0, a.h, tip, Y(totals[i]), undefined, X(i));
  });
  const xl = periodLabels(a, labels, X);
  return {
    defs: `<defs>${defs}</defs>`,
    svg: `<g class="axis">${yAxis(a, scale)}${xl}</g>${marks}${hits}`,
    label: opts.summary ? opts.summary() : summarize(opts.title || 'Playtime', labels.map((l, i) => ({ value: totals[i], name: l.name }))),
  };
});
export const areaChart = (data, opts = {}) => chart('area', data, { size: 'card', cls: 'bar', ...opts });

// ---------- swimlanes ----------
/**
 * data: { labels: [{ label, name }], rows: [{ title, tracked: number[], estimated: number[], minutes, others? }] }.
 * A lane per game with a bar per period (tracked solid, estimated history hatched on top); the
 * "others" lane has its own scale. Its height follows the number of lanes.
 */
registerChart('lanes', ({ labels, rows }, opts, box) => {
  const n = Math.max(1, labels.length);
  const labelW = Math.round(Math.min(170, Math.max(84, box.w * 0.26)));
  const rowH = 30; const top = 2; const bottom = 22;
  const x0 = labelW + 8;
  const plotW = Math.max(1, box.w - x0);
  const slot = plotW / n;
  const bw = Math.max(1, slot - Math.min(3, slot * 0.3));
  const peak = (r) => Math.max(1, ...r.tracked.map((t, i) => t + (r.estimated[i] || 0)));
  const gmax = Math.max(1, ...rows.filter((r) => !r.others).map(peak));
  let lanes = ''; let marks = ''; let hits = '';
  rows.forEach((r, k) => {
    const y = top + k * rowH;
    const foot = y + rowH - 5;
    const room = rowH - 10;
    const max = r.others ? peak(r) : gmax;
    const t = fitTitle(r.title, labelW);
    lanes += `<rect x="${x0}" y="${y + 2}" width="${r1(plotW)}" height="${rowH - 4}" rx="5" fill="var(--track)"/><text class="lane-t${r.others ? ' others' : ''}" x="0" y="${r1(y + rowH / 2 + 4)}">${esc(t)}</text>`;
    for (let i = 0; i < n; i++) {
      const tr = r.tracked[i] || 0; const es = r.estimated[i] || 0;
      if (tr + es <= 0) continue;
      const hh = Math.max(2, ((tr + es) / max) * room);
      const ht = hh * (tr / (tr + es));
      const x = x0 + i * slot + (slot - bw) / 2;
      if (ht > 0) marks += `<rect x="${r1(x)}" y="${r1(foot - ht)}" width="${r1(bw)}" height="${r1(ht)}" rx="${Math.min(1.5, bw / 2)}" fill="${r.others ? 'var(--line-strong)' : 'var(--accent-mark)'}"/>`;
      if (hh - ht > 0.5) marks += `<rect x="${r1(x)}" y="${r1(foot - hh)}" width="${r1(bw)}" height="${r1(hh - ht)}" fill="url(#pt-hatch)"/>`;
      hits += hit(x0 + i * slot, y + 2, slot, rowH - 4, `${r.title} · ${labels[i].name}: ${fmtMin(tr + es)}${es ? ` (${fmtMin(es)} estimated)` : ''}`, foot - hh);
    }
  });
  const H = top + rows.length * rowH + bottom;
  const xl = periodLabels({ x: x0, W: box.w, H }, labels, (i) => x0 + i * slot + slot / 2);
  const games = rows.filter((r) => !r.others);
  const title = opts.title || 'What you played';
  return {
    defs: HATCH,
    h: H,
    svg: `${lanes}<g class="axis">${xl}</g>${marks}${hits}`,
    label: games.length ? `${title}: ${games.length} game${games.length === 1 ? '' : 's'}, most played ${games[0].title} with ${fmtMin(games[0].minutes)}` : `${title}: nothing played`,
  };
});
export const swimlanes = (data, opts = {}) => chart('lanes', data, opts);

// ---------- a game's cumulative curve ----------
/**
 * data: { series: [{ key ("YYYY-MM"), name, minutes, tracked, estimated, sessions, unlocked, cumulative_tracked,
 * cumulative_estimated, by_basis?, cumulative_by_basis? }] }, month by month from the first play to today.
 *
 * Drawn as columns (curve-spans.js): months with play keep a slot each, a long pause is a narrow
 * break cut through the plot ("4 yrs" over it), the quiet months since the last play are a short
 * dashed tail ("Quiet since May 2012"), so a game played for six months in 2011 reads as those six
 * months and not as fourteen flat years. History sits under tracked play, each kind in its own
 * pattern, the whole area fading toward the baseline so a block of assumed hours never outweighs
 * the line. Under the plot: sessions per month (bars) and unlocks (dots).
 */
const MONTH_SHORT = (key) => dateText(`${key}-01T12:00`, { month: 'short' });
const monthYear = (key) => `${MONTH_SHORT(key)} ’${key.slice(2, 4)}`;
const MONTH_LONG = (key) => dateText(`${key}-01T12:00`, { month: 'long', year: 'numeric' });
/** What a month's minutes rest on, in words: "6h assumed from achievements", "3h (1h tracked, 2h estimated)". */
function monthKinds(s) {
  const parts = s.by_basis
    ? [[s.by_basis.tracked || 0, 'tracked'], ...HISTORY_KINDS.map(([k, l]) => [s.by_basis[k] || 0, l])].filter(([m]) => m > 0)
    : [[s.tracked || 0, 'tracked'], [s.estimated || 0, 'estimated']].filter(([m]) => m > 0);
  if (!s.minutes) return 'no play';
  if (parts.length === 1) return parts[0][1] === 'tracked' ? `${fmtMin(s.minutes)} played` : `${fmtMin(s.minutes)} ${parts[0][1]}`;
  return `${fmtMin(s.minutes)} (${parts.map(([m, l]) => `${fmtMin(m)} ${l}`).join(', ')})`;
}
registerChart('curve', ({ series }, opts, box) => {
  const cols = curveColumns(series);
  const n = cols.length;
  const months = cols.filter((c) => c.kind === 'month');
  const hasS = series.some((s) => s.sessions); const hasU = series.some((s) => s.unlocked);
  // (with larger text the first row stands a little further down, clear of the axis' 0)
  const drop = 6 + Math.round(12 * Math.max(0, remScale() - 1));
  const strips = (hasS ? 22 : 0) + (hasU ? 22 : 0) + (hasS || hasU ? drop - 6 : 0);
  const tot = (c) => (c.s ? c.s.cumulative_tracked + c.s.cumulative_estimated : 0);
  const totals = cols.map(tot);
  const total = totals.at(-1) || 0;
  const scale = niceScale(Math.max(0, ...totals), { unit: 'min', target: ticksFor(box, 28 + strips) });
  const a = plotArea(box, [...scale.ticks.map(scale.fmt), ...(strips ? ['Sessions'] : [])], { top: cols.some((c) => c.kind === 'gap') ? 24 : 8, bottom: 20 + strips, right: 6 });
  const Y = (v) => a.y + a.h - (v / scale.max) * a.h;
  const foot = a.y + a.h;

  // ---- where each column sits: breaks and the tail have a fixed width, months share the rest
  const tail = cols.at(-1)?.kind === 'tail' ? cols.at(-1) : null;
  const G = a.w < 420 ? 22 : 30;
  const gapsW = cols.filter((c) => c.kind === 'gap').length * G;
  let quiet = null; let T = 0;
  if (tail) {
    // (many breaks leave it less room, or it would be written over the curve)
    const room = Math.min(a.w * 0.36, a.w * 0.6 - gapsW);
    const say = [`Quiet since ${MONTH_LONG(tail.since.key)}`, `Quiet since ${tail.since.key.slice(0, 4)}`, `Since ${tail.since.key.slice(0, 4)}`].find((t) => textWidth(t) + 16 <= room);
    quiet = say || null;
    // (nothing said over it: the last month played is named under the plot, clear of "Now")
    T = say ? textWidth(say) + 16 : Math.max(36, a.w * 0.12, textWidth(monthYear(tail.since.key)) / 2 + textWidth('Now') + 10);
  }
  // each step to the next column: [fixed px, month slots]. Into a break, half its width; out of one,
  // the other half and a month (the climb of the month after a pause is drawn over a month, not 15px)
  const steps = cols.slice(1).map((c, k) => (c.kind === 'tail' ? [T, 0] : c.kind === 'gap' ? [G / 2, 0] : cols[k].kind === 'gap' ? [G / 2, 1] : [0, 1]));
  const units = steps.reduce((s, [, k]) => s + k, 0);
  // breaks give way so that the months keep room; the tail keeps its width, for what is written at it.
  // With no month-to-month steps they share all of it
  const squeeze = units ? Math.min(1, Math.max(a.w * 0.5 - T, a.w * 0.3) / Math.max(1, gapsW)) : (a.w - T) / Math.max(1, gapsW);
  const wide = steps.map(([f], k) => (cols[k + 1].kind === 'tail' ? f : f * squeeze));
  const u = units ? (a.w - wide.reduce((s, f) => s + f, 0)) / units : 0;
  const xs = [a.x];
  steps.forEach(([, k], i) => xs.push(xs.at(-1) + wide[i] + k * u));
  if (n === 1) xs[0] = a.x + a.w / 2;
  const X = (i) => xs[i];

  // ---- the area: kinds of history bottom up, then tracked play; up to the last month played
  const end = tail ? n - 1 : n;
  const ax = xs.slice(0, end);
  const val = (c, k) => (c.s ? (c.s.cumulative_by_basis ? c.s.cumulative_by_basis[k] || 0 : 0) : 0);
  const band = (lo, hi) => pts([...ax.map((x, i) => [x, Y(hi[i])]), ...ax.map((x, i) => [x, Y(lo[i])]).reverse()]);
  let area = '';
  const area1 = n === 1 ? [[a.x, a.x + a.w]] : null;
  if (!area1) {
    if (series[0]?.cumulative_by_basis) {
      let lo = ax.map(() => 0);
      for (const k of ['assumed', 'estimated', 'anchored', 'confirmed', 'imported', 'tracked']) {
        const hi = lo.map((y, i) => y + val(cols[i], k));
        if (hi.some((y, i) => y > lo[i])) area += `<polygon class="mk" data-key="${k}" points="${band(lo, hi)}" fill="${k === 'tracked' ? 'color-mix(in srgb, var(--accent-mark) 55%, transparent)' : BASIS_FILL[k]}"/>`;
        lo = hi;
      }
    } else {
      const est = ax.map((_, i) => cols[i].s?.cumulative_estimated || 0);
      const all = ax.map((_, i) => totals[i]);
      if (est.some((x) => x > 0)) area += `<polygon class="mk" data-key="estimated" points="${band(ax.map(() => 0), est)}" fill="url(#pt-hatch)"/>`;
      area += `<polygon class="mk" data-key="tracked" points="${band(est, all)}" fill="color-mix(in srgb, var(--accent-mark) 55%, transparent)"/>`;
    }
  } else {
    // one month (nothing before it): a flat band across
    const s = cols[0].s;
    const est = s.cumulative_estimated; const all = est + s.cumulative_tracked;
    if (est > 0) area += `<rect class="mk" data-key="estimated" x="${a.x}" y="${r1(Y(est))}" width="${r1(a.w)}" height="${r1(foot - Y(est))}" fill="url(#pt-hatch)"/>`;
    area += `<rect class="mk" data-key="tracked" x="${a.x}" y="${r1(Y(all))}" width="${r1(a.w)}" height="${r1(Y(est) - Y(all))}" fill="color-mix(in srgb, var(--accent-mark) 55%, transparent)"/>`;
  }
  // the fill fades toward the baseline: the line carries the story, the patterns say what it rests on
  const fade = `${box.id}-fade`;
  const defs = HATCH.replace('</defs>', `<linearGradient id="${fade}-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity=".42"/></linearGradient>`
    + `<mask id="${fade}" maskUnits="userSpaceOnUse" x="${a.x - 2}" y="${a.y - 2}" width="${a.w + 4}" height="${a.h + 4}"><rect x="${a.x - 2}" y="${a.y - 2}" width="${a.w + 4}" height="${a.h + 4}" fill="url(#${fade}-g)"/></mask></defs>`);
  let marks = `<g mask="url(#${fade})">${area}</g>`;
  const lineEnd = n === 1 ? [[a.x, Y(total)], [a.x + a.w, Y(total)]] : ax.map((x, i) => [x, Y(totals[i])]);
  marks += `<polyline points="${pts(lineEnd)}" fill="none" stroke="var(--accent-mark)" stroke-width="2.25" stroke-linejoin="round" stroke-linecap="round"/>`;
  // a long pause: the plot is cut through, on a slant, where the months were left out
  let cuts = '';
  cols.forEach((c, i) => {
    if (c.kind !== 'gap') return;
    const x = X(i); const lean = 5; const w = 3.5;
    cuts += `<polygon class="cut" points="${pts([[x - w - lean, foot + 3], [x + w - lean, foot + 3], [x + w + lean, a.y - 2], [x - w + lean, a.y - 2]])}" fill="var(--panel)"/>`
      + `<line x1="${r1(x - w - lean)}" y1="${r1(foot + 3)}" x2="${r1(x - w + lean)}" y2="${r1(a.y - 2)}" stroke="var(--line-strong)" stroke-opacity=".5" stroke-width="1"/>`
      + `<line x1="${r1(x + w - lean)}" y1="${r1(foot + 3)}" x2="${r1(x + w + lean)}" y2="${r1(a.y - 2)}" stroke="var(--line-strong)" stroke-opacity=".5" stroke-width="1"/>`;
  });
  marks += cuts;
  // since the last play: the total held, dashed, to today
  let note = '';
  const lastX = tail ? X(n - 2) : X(n - 1);
  if (tail) {
    const y = Y(total);
    marks += `<line x1="${r1(lastX)}" y1="${r1(y)}" x2="${r1(X(n - 1))}" y2="${r1(y)}" stroke="var(--accent-mark)" stroke-opacity=".6" stroke-width="1.5" stroke-dasharray="2 4" stroke-linecap="round"/>`;
    if (quiet) {
      const above = y - a.y >= 18;
      note = `<text class="quiet" x="${r1(X(n - 1))}" y="${r1(above ? y - 8 : y + 16)}" text-anchor="end">${esc(quiet)}</text>`;
    }
  }
  if (total > 0 && n > 1) marks += `<circle cx="${r1(lastX)}" cy="${r1(Y(total))}" r="3.5" fill="var(--accent-mark)" stroke="var(--panel)" stroke-width="2"/>`;

  // ---- sessions and unlocks under the plot, at each month
  let strip = ''; let side = '';
  let sy = foot + drop;
  const mi = cols.map((c, i) => (c.kind === 'month' ? i : -1)).filter((i) => i >= 0);
  if (hasS) {
    const mx = Math.max(1, ...series.map((s) => s.sessions));
    const w = Math.max(1.5, Math.min(10, (u || a.w) * 0.6));
    mi.forEach((i) => {
      const s = cols[i].s;
      if (!s.sessions) return;
      const hh = Math.max(2, (s.sessions / mx) * 16);
      strip += `<rect x="${r1(X(i) - w / 2)}" y="${r1(sy + 16 - hh)}" width="${r1(w)}" height="${r1(hh)}" rx="1" fill="var(--mark2)"/>`;
    });
    side += beside(a, sy + 12, 'Sessions', a.trail ? 12 : 8);
    sy += 22;
  }
  if (hasU) {
    const mx = Math.max(1, ...series.map((s) => s.unlocked));
    mi.forEach((i) => { const s = cols[i].s; if (s.unlocked) strip += `<circle cx="${r1(X(i))}" cy="${sy + 8}" r="${r1(2 + 4 * Math.sqrt(s.unlocked / mx))}" fill="var(--star)"/>`; });
    side += beside(a, sy + 12, 'Unlocks', a.trail ? 12 : 8);
  }

  // ---- hover: each column, from halfway to the one before to halfway to the next
  const lastMonth = mi.at(-1);
  let hits = '';
  cols.forEach((c, i) => {
    if (c.kind === 'lead') return;
    const x0 = i === 0 ? a.x : (X(i - 1) + X(i)) / 2;
    const x1 = i === n - 1 ? a.x + a.w : (X(i) + X(i + 1)) / 2;
    const so = `${fmtMin(totals[i])} ${i >= lastMonth ? 'in all' : 'so far'}`;
    let tip;
    if (c.kind === 'gap') tip = `${MONTH_LONG(c.from)} to ${MONTH_LONG(c.to)}: no play for ${spanWords(c.months)} · ${so}`;
    else if (c.kind === 'tail') tip = `Since ${MONTH_LONG(c.since.key)}: no play for ${spanWords(c.months)} · ${so}`;
    else {
      const s = c.s;
      tip = `${s.name || MONTH_LONG(s.key)}: ${monthKinds(s)}${s.sessions ? ` · ${s.sessions} session${s.sessions === 1 ? '' : 's'}` : ''}${s.unlocked ? ` · ${s.unlocked} unlocked` : ''} · ${so}`;
    }
    hits += hit(x0, a.y, Math.max(1, x1 - x0), a.h + strips, tip, Y(totals[i]), undefined, X(i));
  });

  // ---- labels: today first, then the first month of each year (with its year), then the rest. How long a
  // pause was stands over the plot, so it never takes the place of a year
  const yearsOnly = months.length > Math.floor(a.w / 34);
  const want = [];
  cols.forEach((c, i) => {
    if (c.kind === 'gap') want.push({ x: X(i), text: spanWords(c.months, { short: true }), p: 0, cls: 'brk', y: 13 });
    else if (c.kind === 'tail') want.push({ x: X(i), text: 'Now', p: 0, end: true });
    else if (c.kind === 'month') {
      const k = c.s.key; const first = i === 1 || c.after_gap || i === 0;
      const jan = k.endsWith('-01');
      // too many months for a name each: the years, and the quarters between them where they fit
      if (yearsOnly) {
        // (a year is named once: play taken up again within it says the month)
        const again = want.some((w) => w.text === k.slice(0, 4));
        if ((jan || first) && !again) want.push({ x: X(i), text: k.slice(0, 4), p: 1 });
        else if (first) want.push({ x: X(i), text: MONTH_SHORT(k), p: 2 });
        else if (['-04', '-07', '-10'].includes(k.slice(4))) want.push({ x: X(i), text: MONTH_SHORT(k), p: 2 });
      } else want.push({ x: X(i), text: jan || first ? monthYear(k) : MONTH_SHORT(k), p: jan || first ? 1 : 2 });
    }
  });
  if (tail && !quiet) want.push({ x: X(n - 2), text: yearsOnly ? tail.since.key.slice(0, 4) : monthYear(tail.since.key), p: 0 });
  const placed = [];
  for (const p of [0, 1, 2]) {
    for (const l of want.filter((w) => w.p === p)) {
      const half = textWidth(l.text) / 2;
      const cx = l.end ? Math.min(a.W - half - 4, l.x) : Math.min(a.W - half - 2, Math.max(a.x - 2 + half, l.x));
      if (placed.some((q) => q.y === l.y && cx - half < q.r + 6 && cx + half > q.l - 6)) continue;
      placed.push({ ...l, cx, l: cx - half, r: cx + half });
    }
  }
  const xl = placed.map((l) => `<text${l.cls ? ` class="${l.cls}"` : ''} x="${r1(l.cx)}" y="${l.y ?? a.H - 5}" text-anchor="middle">${esc(l.text)}</text>`).join('');

  const title = opts.title || 'Playtime over time';
  const played = months.filter((c) => c.s.minutes > 0);
  const lastS = series.at(-1);
  const sinceLast = tail ? `, quiet since ${MONTH_LONG(tail.since.key)}` : '';
  return {
    defs,
    svg: `<g class="axis">${yAxis(a, scale)}${xl}${side}${note}</g>${marks}${strip}${hits}`,
    label: lastS ? `${title}: ${fmtMin(total)} from ${played[0] ? MONTH_LONG(played[0].s.key) : series[0].name} to ${played.at(-1) ? MONTH_LONG(played.at(-1).s.key) : lastS.name}${sinceLast}, ${fmtMin(lastS.cumulative_tracked)} tracked${lastS.cumulative_estimated ? ` and ${fmtMin(lastS.cumulative_estimated)} estimated history` : ''}` : `${title}: nothing played`,
  };
});
export const curveChart = (data, opts = {}) => chart('curve', data, { cls: 'bar', size: 'page', ...opts });

// ---------- scatter: completion vs hours ----------
/**
 * data: { points: [{ x (minutes), y (0-100), tip, color? }] } in drawing order (keyboard order too).
 * x is logarithmic in hours (1, 3, 10, 30, 100…), from just under the shortest game. Many games get
 * smaller, fainter dots, each still as easy to press.
 */
registerChart('scatter', ({ points }, opts, box) => {
  const hrs = points.map((p) => Math.max(1, p.x / 60));
  const steps = [1, 3, 10, 30, 100, 300, 1000, 3000, 10_000, 30_000, 100_000];
  const lo = steps.filter((s) => s <= Math.min(...hrs, 10)).at(-1) || 1;
  const hi = steps.find((s) => s >= Math.max(...hrs, lo * 9)) || steps.at(-1);
  const yScale = { max: 100, ticks: [0, 25, 50, 75, 100], fmt: (t) => `${t}%` };
  const a = plotArea(box, ['100%%'], { top: 10, right: 8 }); // room for "100%" (the % is wider than the estimate)
  const L = (hh) => Math.log10(hh);
  const X = (m) => a.x + ((L(Math.max(lo, m / 60)) - L(lo)) / (L(hi) - L(lo))) * a.w;
  const Y = (p) => a.y + a.h - (Math.max(0, Math.min(100, p)) / 100) * a.h;
  let grid = ''; const xl = [];
  for (const d of steps.filter((s) => s >= lo && s <= hi)) {
    const x = X(d * 60);
    if (d > lo) grid += `<line class="gridline" x1="${r1(x)}" x2="${r1(x)}" y1="${a.y}" y2="${a.y + a.h}"/>`;
    xl.push({ x, text: fmtMin(d * 60, { short: true }) });
  }
  // as many dots as cover a quarter of the plot keep their size; more shrink, down to 2.5
  const r = r1(Math.max(2.5, Math.min(4.5, Math.sqrt((a.w * a.h * 0.25) / (Math.PI * Math.max(1, points.length))))));
  const look = r < 4.5 ? `fill-opacity=".7" stroke="transparent" stroke-width="${r1(2 * (5.25 - r))}" pointer-events="all"` : 'fill-opacity=".85" stroke="var(--panel)" stroke-width="1.5"';
  const dots = points.map((p) => `<circle class="pt" cx="${r1(X(p.x))}" cy="${r1(Y(p.y))}" r="${r}" fill="${p.color || 'var(--accent-mark)'}" ${look} data-tip="${esc(p.tip)}"/>`).join('');
  const avg = points.length ? Math.round(sum(points.map((p) => p.y)) / points.length) : 0;
  const title = opts.title || 'Completion vs hours';
  return {
    svg: `<g class="axis">${yAxis(a, yScale)}${grid}${xLabels(a, xl)}</g>${dots}`,
    label: points.length ? `${title}: ${points.length} game${points.length === 1 ? '' : 's'}, ${avg}% complete on average` : `${title}: no games with achievements`,
  };
});
export const scatterChart = (data, opts = {}) => chart('scatter', data, { cls: 'bar', size: 'page', ...opts });

// ---------- several series over the same periods ----------
/**
 * data: { labels: [{ label, name }], series: [{ name, color, values: (number|null)[], estimated?: number[] }] }.
 * opts.mode 'lines' (default; null values leave a gap) or 'bars' (grouped; each bar's estimated
 * history hatched on top in the series' colour).
 */
registerChart('lines', ({ labels, series }, opts, box) => {
  const n = Math.max(1, labels.length);
  const bars = opts.mode === 'bars';
  const scale = niceScale(Math.max(0, ...series.flatMap((s) => s.values.filter((x) => x != null))), { unit: 'min', target: ticksFor(box) });
  const a = plotArea(box, scale.ticks.map(scale.fmt));
  const slot = a.w / n;
  const X = (i) => a.x + i * slot + slot / 2;
  const Y = (v) => a.y + a.h - (v / scale.max) * a.h;
  let defs = ''; let marks = '';
  if (bars) {
    const k = Math.max(1, series.length);
    const bw = Math.max(1, Math.min(16, (slot * 0.8 - (k - 1)) / k));
    series.forEach((s, j) => {
      defs += hatchDef(`${box.id}-h${j}`, s.color);
      s.values.forEach((v, i) => {
        if (!v) return;
        const e = Math.min(v, (s.estimated || [])[i] || 0);
        const x = X(i) - (k * bw + (k - 1)) / 2 + j * (bw + 1);
        const ht = ((v - e) / scale.max) * a.h; const he = (e / scale.max) * a.h;
        const foot = a.y + a.h;
        if (ht > 0) marks += e ? `<rect class="mk" x="${r1(x)}" y="${r1(foot - ht)}" width="${r1(bw)}" height="${r1(ht)}" fill="${s.color}"/>` : `<path class="mk" d="${barTop(x, foot - ht, bw, ht, 3)}" fill="${s.color}"/>`;
        if (he > 0) marks += `<path class="mk" data-key="estimated" d="${barTop(x, foot - ht - he, bw, he, 3)}" fill="url(#${box.id}-h${j})"/>`;
      });
    });
  } else {
    series.forEach((s, j) => {
      let run = [];
      const flush = () => { if (run.length > 1) marks += `<polyline points="${pts(run)}" fill="none" stroke="${s.color}" stroke-width="${j === series.length - 1 ? 2.5 : 2}" stroke-linejoin="round" stroke-linecap="round"/>`; run = []; };
      s.values.forEach((v, i) => { if (v == null) flush(); else run.push([X(i), Y(v)]); });
      flush();
      s.values.forEach((v, i) => { if (v != null) marks += `<circle cx="${r1(X(i))}" cy="${r1(Y(v))}" r="${n > 24 ? 1.5 : 3}" fill="${s.color}"/>`; });
    });
  }
  let hits = '';
  labels.forEach((l, i) => {
    const parts = series.filter((s) => s.values[i] != null).map((s) => `${s.name} ${fmtMin(s.values[i])}${(s.estimated || [])[i] ? ` (${fmtMin(s.estimated[i])} est.)` : ''}`);
    const top = Math.min(...series.map((s) => (s.values[i] != null ? Y(s.values[i]) : a.y + a.h)));
    hits += hit(a.x + i * slot, a.y, slot, a.h, `${l.name}: ${parts.join(' · ') || 'no play'}`, top);
  });
  const xl = periodLabels(a, labels, X);
  const title = opts.title || 'Playtime';
  return {
    defs: `<defs>${defs}</defs>`,
    svg: `<g class="axis">${yAxis(a, scale)}${xl}</g>${marks}${hits}`,
    label: opts.summary ? opts.summary() : `${title}: ${series.map((s) => `${s.name} ${fmtMin(sum(s.values))}`).join(', ') || 'nothing played'}`,
  };
});
export const lineChart = (data, opts = {}) => chart('lines', data, { size: 'card', cls: 'bar', ...opts });
