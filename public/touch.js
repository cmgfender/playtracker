// Touches an iPhone app answers and a web page doesn't: a sheet dragged down from anywhere in it once
// it is scrolled to its top, and a session row swiped aside for its action.

const FIELD = 'input, textarea, select, [contenteditable], .seg, .chips, canvas, svg.chart, [data-noswipe]';
const sideways = (el, end) => {
  for (let a = el; a && a !== end; a = a.parentElement) {
    if (a.scrollWidth > a.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(a).overflowX)) return true;
  }
  return false;
};
const scrolledUp = (el, end) => {
  for (let a = el; a; a = a.parentElement) {
    if (a.scrollTop > 0) return false;
    if (a === end) break;
  }
  return true;
};

/**
 * A sheet under a finger, as iOS moves one: it follows the finger down while the page behind comes back
 * out of the dark, gives a little when pulled up past its place, and when let go carries on at the
 * finger's speed. `move(dy)` as the finger moves; `release(cancelled)` answers whether to close it.
 */
export function sheetFollow(m) {
  const ov = m.closest('.overlay');
  const stretches = document.documentElement.classList.contains('in-app');
  let dy = 0; let v = 0; let last = null;
  return {
    move(to, now = performance.now()) {
      if (last && now > last.t) v = 0.6 * ((to - last.y) / (now - last.t)) + 0.4 * v; // px a millisecond, evened out
      last = { y: to, t: now };
      dy = to;
      // (pulled up, it gives less the further it goes: 100px of finger is 25px of sheet)
      const y = to >= 0 ? to : stretches ? -Math.min(40, 2.5 * Math.sqrt(-to)) : 0;
      m.style.transform = y ? `translateY(${y}px)` : '';
      ov?.style.setProperty('--shown', String(1 - Math.min(1, Math.max(0, to) / Math.max(1, m.offsetHeight))));
    },
    release(cancelled = false) {
      const stale = !last || performance.now() - last.t > 120; // a finger that stopped before it lifted throws nothing
      const speed = stale ? 0 : v;
      const closes = !cancelled && dy > 0 && speed > -0.2 && (dy > m.offsetHeight / 3 || (dy > 24 && speed > 0.5));
      if (closes && speed > 0.5) {
        // the rest of the way at the speed it was thrown
        m.style.setProperty('--out-ms', `${Math.round(Math.min(300, Math.max(140, (m.offsetHeight - dy) / speed)))}ms`);
        m.style.setProperty('--out-ease', 'cubic-bezier(.25, .6, .5, 1)');
      }
      if (!closes) { m.style.transform = ''; ov?.style.removeProperty('--shown'); }
      return closes;
    },
  };
}

/** A sheet's own content drags it down. `close` shuts it; `haptic` is felt as it goes. */
export function dragSheet(m, close, haptic) {
  let d = null;
  m.addEventListener('touchstart', (e) => {
    d = null;
    if (e.touches.length !== 1 || !matchMedia('(max-width: 600px)').matches || m.classList.contains('palette')) return;
    if (e.target.closest(`.mh, ${FIELD}`) || !scrolledUp(e.target, m)) return;
    d = { x: e.touches[0].clientX, y: e.touches[0].clientY, on: false };
  }, { passive: true });
  m.addEventListener('touchmove', (e) => {
    if (!d) return;
    const dx = e.touches[0].clientX - d.x; const dy = e.touches[0].clientY - d.y;
    if (!d.on) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (dy <= 0 || Math.abs(dx) > dy || !e.cancelable) { d = null; return; } // a scroll, or sideways
      d.on = true;
      d.sheet = sheetFollow(m);
      m.classList.add('dragging');
    }
    e.preventDefault();
    d.sheet.move(Math.max(0, dy));
  }, { passive: false });
  const end = (e) => {
    if (!d?.on) { d = null; return; }
    const { sheet } = d; d = null;
    m.classList.remove('dragging');
    if (sheet.release(e.type !== 'touchend')) { haptic('light'); close(); }
  };
  m.addEventListener('touchend', end);
  m.addEventListener('touchcancel', end);
}

/** Swipe a session to the left: past a third of its width (or on a flick) it opens for editing. */
export function swipeRows(haptic) {
  let s = null;
  const reset = () => {
    if (!s) return;
    const { row, act } = s; s = null;
    row.style.transition = 'transform .25s cubic-bezier(.32, .72, 0, 1)';
    row.style.transform = '';
    setTimeout(() => { act?.remove(); row.classList.remove('swiping'); row.style.transition = ''; }, 260);
  };
  document.addEventListener('touchstart', (e) => {
    reset();
    const row = e.target.closest?.('#view .sess');
    const edit = row?.querySelector('[data-edit-session]');
    // (the left edge is the app's swipe back)
    if (!edit || !edit.getClientRects().length || e.touches.length !== 1 || e.touches[0].clientX < 24 || row.classList.contains('swiping') || sideways(e.target, row.parentElement)) return;
    s = { row, edit, x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now(), dx: 0, on: false, armed: false };
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!s) return;
    const dx = e.touches[0].clientX - s.x; const dy = e.touches[0].clientY - s.y;
    if (!s.on) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (dx >= 0 || Math.abs(dy) > Math.abs(dx) || !e.cancelable) { s = null; return; }
      s.on = true;
      s.row.classList.add('swiping');
      s.act = Object.assign(document.createElement('div'), { className: 'sess-act', textContent: 'Edit' });
      s.act.setAttribute('aria-hidden', 'true');
      s.row.append(s.act);
    }
    e.preventDefault();
    s.dx = Math.min(0, dx);
    s.row.style.transform = `translateX(${s.dx}px)`;
    const armed = -s.dx > s.row.offsetWidth / 3;
    if (armed !== s.armed) { s.armed = armed; if (armed) haptic('light'); }
  }, { passive: false });
  const end = (e) => {
    if (!s?.on) { s = null; return; }
    const { edit, armed, dx, t } = s;
    const flick = -dx > 40 && -dx / Math.max(1, performance.now() - t) > 0.6;
    reset();
    if (e.type === 'touchend' && (armed || flick)) edit.click();
  };
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', end);
}

const TYPED = 'input:not([type]), input[type=text], input[type=search], input[type=number], input[type=email], input[type=url], input[type=password], input[type=tel]';
/** The field after this one in its sheet. */
const nextField = (f) => {
  const all = [...(f.closest('.modal')?.querySelectorAll(TYPED) || [])].filter((x) => x === f || (x.getClientRects().length && !x.disabled && !x.readOnly && !x.closest('.search')));
  return all[all.indexOf(f) + 1];
};
/** What Return does in a field: 'search', 'go' (a form is sent), 'next' (another field follows in the sheet) or 'done'. */
function returnKey(f) {
  if (f.type === 'search' || f.closest('.search')) return 'search';
  if (f.form?.querySelector('button:not([type]), [type=submit]')) return 'go';
  return nextField(f) ? 'next' : 'done';
}
/** The keyboard's Return key says what it does, and does it: on to the next field, or the keyboard goes away. */
export function returnKeys() {
  const named = new WeakSet(); // (worked out again each time: fields come and go in a sheet)
  const name = (e) => {
    const f = e.target;
    if (!f.matches?.(TYPED) || (f.hasAttribute('enterkeyhint') && !named.has(f))) return;
    named.add(f);
    f.enterKeyHint = returnKey(f);
  };
  document.addEventListener('touchstart', name, { passive: true, capture: true }); // (before iOS brings the keyboard up)
  document.addEventListener('focusin', name, true);
  document.addEventListener('keydown', (e) => {
    const f = e.target;
    if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || !f.matches?.(TYPED) || f.closest('.palette')) return;
    const what = returnKey(f);
    if (what === 'go') return;
    if (what === 'next') { e.preventDefault(); nextField(f).focus(); } else setTimeout(() => f.blur()); // (a form of one field is sent first)
  });
}

/** Scrolling what a search found puts the keyboard away, as it does in iOS's own lists. The words stay. */
export function scrollHidesKeyboard() {
  let y = null;
  document.addEventListener('touchstart', (e) => {
    const f = document.activeElement;
    y = e.touches.length === 1 && f?.matches?.('input') && (f.type === 'search' || f.closest('.search')) && f.getAttribute('role') !== 'combobox' && e.target !== f ? e.touches[0].clientY : null;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (y === null || Math.abs(e.touches[0].clientY - y) < 12) return;
    y = null;
    document.activeElement?.blur?.();
  }, { passive: true });
}
