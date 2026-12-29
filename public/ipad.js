// What an iPad asks of the page and an iPhone doesn't: a trackpad's pointer over it, a sidebar that folds
// to a slim strip, and a window that turns and changes size with the place you were reading kept.

import { DEVICE } from './device.js';

const root = document.documentElement;

// ---------- a pointer ----------
// iPadOS answers (hover: hover) with no even while a trackpad moves a pointer over the page: its first
// pointer is a finger. So the hover rules of the style sheets are turned on by the pointer itself, and off
// again at the next touch, or what a finger tapped would stay lit.
const HOVER = /\((any-)?hover:\s*(hover|none)\)/;
const hoverRules = new Map(); // a rule: its own condition
function findRules(list) {
  for (const rule of list) {
    if (!rule.media) continue;
    if (HOVER.test(rule.media.mediaText) && !hoverRules.has(rule)) hoverRules.set(rule, rule.media.mediaText);
    findRules(rule.cssRules);
  }
}
const YES = '(min-width: 0px)'; const NO = '(max-width: 0px)'; // (kept as conditions: a rule can ask for more than hover)
function setPointer(on) {
  if (root.classList.contains('has-pointer') === on) return;
  root.classList.toggle('has-pointer', on);
  if (on) for (const sheet of document.styleSheets) { try { findRules(sheet.cssRules); } catch { /* not ours to read */ } }
  for (const [rule, own] of hoverRules) rule.media.mediaText = on ? own.replace(HOVER, (_, any, what) => (what === 'hover' ? YES : NO)) : own;
}

function followPointer() {
  if (DEVICE !== 'iPad' || matchMedia('(hover: hover)').matches) return; // (an iPhone has none, a Mac answers for itself)
  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') setPointer(true); }, { passive: true });
  addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') setPointer(false); }, { passive: true, capture: true });
}

// ---------- the sidebar, folded ----------
const FOLDED = 'vestigo-side-folded';
const folded = () => root.classList.contains('side-folded');
/** The fold button says what it does next. */
export function markFold() {
  const b = document.querySelector('#app .side-fold');
  if (!b) return;
  b.setAttribute('aria-expanded', String(!folded()));
  b.setAttribute('aria-label', folded() ? 'Show sidebar' : 'Hide sidebar');
}
export function foldSidebar(on = !folded()) {
  hold();
  root.classList.toggle('side-folded', on);
  try { if (on) localStorage.setItem(FOLDED, '1'); else localStorage.removeItem(FOLDED); } catch { /* private mode */ }
  markFold();
  dispatchEvent(new Event('resize')); // the page's room changed, though the window's did not
}

// ---------- your place, while the window turns or changes size ----------
// Every row above changes height with the width, and WebKit leaves the scroll where it was, in points: the
// game you were looking at is then screens away. What stands at the top of the page is noted whenever
// scrolling stops, and put back there after the window changed.
const still = () => !document.querySelector('.overlay');
/** Where the page begins to show: under the top bar, or at the window's own top beside the sidebar. */
const line = () => { const bar = document.querySelector('#app .topbar'); const r = bar?.getBoundingClientRect(); return r?.height && getComputedStyle(bar).position === 'sticky' ? Math.max(0, r.bottom) : 0; };
let place = null; let holding = 0; let noting = 0;

function findPlace() {
  let el = document.getElementById('view');
  if (!el || el.hidden || scrollY < 40) return null;
  const from = line();
  for (let deep = 0; deep < 12; deep += 1) {
    const next = [...el.children].find((c) => {
      const r = c.getBoundingClientRect();
      return r.height && r.bottom > from + 12 && !/sticky|fixed|absolute/.test(getComputedStyle(c).position);
    });
    if (!next) break;
    el = next;
    if (el.offsetHeight < 260 && el.getBoundingClientRect().top >= from) break; // a row, a tile, a small card
  }
  if (el.id === 'view') return null;
  const r = el.getBoundingClientRect();
  // (a page drawn anew for its new width has other elements: the nearest one with a name is looked up again)
  const named = el.closest('[id]:not(#view)');
  return { el, share: (r.top - from) / (r.height || 1), top: r.top - from, id: named?.id, idTop: named ? named.getBoundingClientRect().top - from : 0 };
}
const note = () => { clearTimeout(noting); noting = setTimeout(() => { if (Date.now() > holding && still()) place = findPlace(); }, 120); };

function putBack() {
  if (!place || !still()) return;
  const el = place.el.isConnected ? place.el : place.id && document.getElementById(place.id);
  if (!el || !el.getClientRects().length) return;
  const r = el.getBoundingClientRect();
  const want = el !== place.el ? place.idTop : place.top < 0 ? place.share * r.height : place.top;
  const by = r.top - line() - want;
  if (Math.abs(by) > 2) scrollBy({ top: by, behavior: 'instant' });
}
/** The window is changing: until it has settled (bars drawn, charts redrawn) the place is put back, unless you scroll. */
function hold() {
  if (!place && Date.now() > holding) place = findPlace();
  if (!place) return;
  holding = Date.now() + 700;
  requestAnimationFrame(putBack);
  for (const ms of [80, 250, 600]) setTimeout(() => { if (Date.now() <= holding) putBack(); }, ms);
}
const letGo = () => { holding = 0; };

function keepPlaceOnResize() {
  let wide = innerWidth;
  addEventListener('scroll', note, { passive: true });
  addEventListener('resize', () => { if (innerWidth === wide) return; wide = innerWidth; hold(); });
  for (const how of ['wheel', 'touchstart', 'keydown']) addEventListener(how, letGo, { passive: true });
  addEventListener('popstate', () => { place = null; letGo(); });
}

/** Everything above, once, in the app. */
export function ipad() {
  try { root.classList.toggle('side-folded', localStorage.getItem(FOLDED) === '1'); } catch { /* private mode */ }
  followPointer();
  keepPlaceOnResize();
}

// ---------- covers under the arrow keys ----------
/** The game the arrow key leads to from `at`, in a grid or a list of them as they are laid out now. */
export function nextTile(all, at, key) {
  const i = all.indexOf(at);
  if (i < 0) return null;
  if (key === 'ArrowLeft') return all[i - 1] || null;
  if (key === 'ArrowRight') return all[i + 1] || null;
  const top = all[0].offsetTop;
  const across = Math.max(1, all.findIndex((t) => t.offsetTop > top) < 0 ? all.length : all.findIndex((t) => t.offsetTop > top));
  if (key === 'ArrowUp') return all[i - across] || null;
  // (down from the last full row: the last game, not nothing)
  if (key === 'ArrowDown') return all[i + across] || (Math.floor(i / across) < Math.floor((all.length - 1) / across) ? all.at(-1) : null);
  return null;
}
