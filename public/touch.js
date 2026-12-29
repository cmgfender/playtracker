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

/** The sheet's own height now, half or full; its room for either. */
const heights = (m) => {
  const style = getComputedStyle(m);
  const full = Math.min(parseFloat(style.getPropertyValue('--full')) || Infinity, parseFloat(style.maxHeight) || Infinity);
  return { now: m.offsetHeight, half: Math.min(full, Math.round((window.visualViewport?.height || innerHeight) * HALF)), full };
};
const HALF = 0.56; // (app.css .modal[data-detent=half])
/** Stand a sheet of two heights at 'half' or 'full'. */
function standAt(m, detent) {
  m.style.height = '';
  if (detent === 'half') m.scrollTop = 0;
  m.dataset.detent = detent;
  const grab = m.querySelector('.grab');
  grab?.setAttribute('aria-expanded', String(detent === 'full'));
  grab?.setAttribute('aria-label', detent === 'full' ? 'Make this sheet shorter' : 'Make this sheet taller');
}
/**
 * A long sheet to read or pick from opens half way up, as iOS's own do, with the page still in sight above it.
 * Pulled up, by its content too, it stands at its full height; pulled down from there it stops half way, then goes.
 * A tap on its grabber changes the height as well. A sheet that is short anyway, or a form, has its one height.
 */
export function twoHeights(m) {
  const room = window.visualViewport?.height || innerHeight;
  if (!matchMedia('(max-width: 600px)').matches || document.documentElement.classList.contains('big-type') || room < 500 || m.offsetHeight < room * (HALF + 0.08)) return;
  m.style.setProperty('--full', `${m.offsetHeight}px`);
  const grab = Object.assign(document.createElement('button'), { type: 'button', className: 'grab' });
  let changed = 0;
  const change = () => { changed = Date.now(); standAt(m, m.dataset.detent === 'half' ? 'full' : 'half'); };
  grab.addEventListener('click', () => { if (Date.now() - changed > 400) change(); });
  m.grabbed = change; // (a finger on it may be a drag: modal() tells once it lifts)
  m.querySelector('.mh').prepend(grab);
  standAt(m, 'half');
  // the keyboard needs the room
  m.addEventListener('focusin', (e) => { if (e.target.matches(TYPED)) standAt(m, 'full'); });
}

/** `sheetFollow` for a sheet of two heights: it grows and shrinks between them, and below the half it goes down. */
function heightFollow(m, ov) {
  const { now, half, full } = heights(m);
  let h = now;
  return {
    move(to) {
      h = now - to;
      const over = Math.max(0, h - full); const under = Math.max(0, half - h);
      m.style.height = `${Math.min(full, Math.max(half, h))}px`;
      m.style.transform = under ? `translateY(${under}px)` : over ? `translateY(${-Math.min(40, 2.5 * Math.sqrt(over))}px)` : '';
      ov?.style.setProperty('--shown', String(1 - Math.min(1, under / half)));
    },
    /** Where it comes to rest: the height nearest to where the finger was taking it. */
    rest(speed) {
      const to = h - speed * 160;
      const at = [full, half, 0].reduce((a, b) => (Math.abs(b - to) < Math.abs(a - to) ? b : a));
      if (at) standAt(m, at === full ? 'full' : 'half');
      return { closes: !at, left: Math.min(half, h) };
    },
    back() { standAt(m, m.dataset.detent); },
  };
}

/**
 * A sheet under a finger, as iOS moves one: it follows the finger down while the page behind comes back
 * out of the dark, gives a little when pulled up past its place, and when let go carries on at the
 * finger's speed. `move(dy)` as the finger moves; `release(cancelled)` answers whether to close it.
 */
export function sheetFollow(m) {
  const ov = m.closest('.overlay');
  const stretches = document.documentElement.classList.contains('in-app');
  const two = m.dataset.detent ? heightFollow(m, ov) : null;
  let dy = 0; let v = 0; let last = null;
  return {
    move(to, now = performance.now()) {
      if (last && now > last.t) v = 0.6 * ((to - last.y) / (now - last.t)) + 0.4 * v; // px a millisecond, evened out
      last = { y: to, t: now };
      dy = to;
      if (two) { two.move(to); return; }
      // (pulled up, it gives less the further it goes: 100px of finger is 25px of sheet)
      const y = to >= 0 ? to : stretches ? -Math.min(40, 2.5 * Math.sqrt(-to)) : 0;
      m.style.transform = y ? `translateY(${y}px)` : '';
      ov?.style.setProperty('--shown', String(1 - Math.min(1, Math.max(0, to) / Math.max(1, m.offsetHeight))));
    },
    release(cancelled = false) {
      const stale = !last || performance.now() - last.t > 120; // a finger that stopped before it lifted throws nothing
      const speed = stale ? 0 : v;
      const rest = two && !cancelled ? two.rest(speed) : null;
      if (two && cancelled) two.back();
      const closes = rest ? rest.closes : !two && !cancelled && dy > 0 && speed > -0.2 && (dy > m.offsetHeight / 3 || (dy > 24 && speed > 0.5));
      if (closes && speed > 0.5) {
        // the rest of the way at the speed it was thrown
        m.style.setProperty('--out-ms', `${Math.round(Math.min(300, Math.max(140, (rest ? rest.left : m.offsetHeight - dy) / speed)))}ms`);
        m.style.setProperty('--out-ease', 'cubic-bezier(.25, .6, .5, 1)');
      }
      if (!closes) { m.style.transform = ''; ov?.style.removeProperty('--shown'); }
      return closes;
    },
  };
}

/** A sheet's own content drags it down (and one at half its height up). `close` shuts it; `haptic` is felt as it goes. */
export function dragSheet(m, close, haptic) {
  let d = null;
  m.addEventListener('touchstart', (e) => {
    d = null;
    if (e.touches.length !== 1 || !matchMedia('(max-width: 600px)').matches || m.classList.contains('palette')) return;
    if (e.target.closest(`.mh, ${FIELD}`) || (m.dataset.detent !== 'half' && !scrolledUp(e.target, m))) return;
    d = { x: e.touches[0].clientX, y: e.touches[0].clientY, on: false };
  }, { passive: true });
  m.addEventListener('touchmove', (e) => {
    if (!d) return;
    const dx = e.touches[0].clientX - d.x; const dy = e.touches[0].clientY - d.y;
    if (!d.on) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if ((dy <= 0 && m.dataset.detent !== 'half') || Math.abs(dx) > Math.abs(dy) || !e.cancelable) { d = null; return; } // a scroll, or sideways
      d.on = true;
      d.sheet = sheetFollow(m);
      m.classList.add('dragging');
    }
    e.preventDefault();
    d.sheet.move(m.dataset.detent ? dy : Math.max(0, dy));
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

/**
 * Swipe a row to the left, as a row in an iOS list: its actions come out from under it and stay until
 * one is tapped or anything else is touched. Swiped most of the way across, it is the outer one.
 * A session has Edit and Delete (which asks first, as it does in the session's sheet); a game in the
 * Library's list has Add play and Favorite, done by `game(id, action)`.
 */
export function swipeRows(haptic, { game = null } = {}) {
  const EACH = 76; // one action's width
  let s = null; // the swipe under the finger
  let open = null; // the row left open: { row, acts }
  let swallow = false; // the tap that only closes an open row opens nothing
  const ease = 'transform .3s cubic-bezier(.32, .72, 0, 1)';
  const shut = (o = open) => {
    if (!o) return;
    if (o.row === open?.row) open = null;
    o.row.style.transition = ease;
    o.row.style.transform = '';
    setTimeout(() => { if (open?.row === o.row) return; o.acts.remove(); o.row.classList.remove('swiping'); o.row.style.transition = ''; }, 310);
  };
  /** The row under a touch that has actions, and what makes them. */
  const swipeable = (target) => {
    const sess = target.closest?.('#view .sess');
    const edit = sess?.querySelector('[data-edit-session]');
    if (edit?.getClientRects().length) {
      return { row: sess, make: (acts) => {
        acts.innerHTML = '<button type="button" class="sa-edit">Edit</button><button type="button" class="sa-del"></button>';
        acts.firstChild.dataset.editSession = edit.dataset.editSession;
        acts.lastChild.dataset.removeSession = edit.dataset.editSession;
        acts.lastChild.textContent = edit.dataset.takes || 'Remove';
        // (the tap lands on the page's own listener as it bubbles; the row closes behind it)
        acts.addEventListener('click', () => shut({ row: sess, acts }));
      } };
    }
    const li = game && target.closest?.('#lib-items:not(.selecting) .lib-list > a.li[data-game]');
    if (!li || document.documentElement.classList.contains('read-only')) return null;
    return { row: li, make: (acts) => {
      acts.innerHTML = `<button type="button" class="sa-play" data-act="play">Add play</button><button type="button" class="sa-fav" data-act="favorite">${li.dataset.fav ? 'Unfavorite' : 'Favorite'}</button>`;
      // (inside the game's link: the tap is the action's alone)
      acts.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        const act = e.target.closest('[data-act]')?.dataset.act;
        shut({ row: li, acts });
        if (act) game(Number(li.dataset.game), act);
      });
    } };
  };
  document.addEventListener('touchstart', (e) => {
    s = null; swallow = false;
    if (open) {
      if (open.acts.contains(e.target)) return; // its own buttons
      const was = open.row;
      shut();
      if (was.contains(e.target)) { swallow = true; return; } // a touch on the open row only closes it
    }
    const found = e.touches.length === 1 && e.touches[0].clientX >= 24 && swipeable(e.target); // (the left edge is the app's swipe back)
    if (!found || found.row.classList.contains('swiping') || sideways(e.target, found.row.parentElement)) return;
    s = { ...found, x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now(), dx: 0, on: false, full: false };
  }, { passive: true });
  document.addEventListener('click', (e) => {
    if (!swallow) return;
    swallow = false;
    e.preventDefault(); e.stopPropagation();
  }, true);
  document.addEventListener('touchmove', (e) => {
    if (!s) return;
    const dx = e.touches[0].clientX - s.x; const dy = e.touches[0].clientY - s.y;
    if (!s.on) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (dx >= 0 || Math.abs(dy) > Math.abs(dx) || !e.cancelable) { s = null; return; }
      s.on = true;
      s.row.classList.add('swiping');
      s.row.style.transition = '';
      s.acts = document.createElement('div');
      s.acts.className = 'sess-acts';
      s.make(s.acts);
      s.row.append(s.acts);
    }
    e.preventDefault();
    s.dx = Math.min(0, dx);
    s.row.style.transform = `translateX(${s.dx}px)`;
    const full = -s.dx > s.row.offsetWidth * 0.6;
    if (full !== s.full) { s.full = full; s.acts.classList.toggle('full', full); haptic('light'); }
  }, { passive: false });
  const end = (e) => {
    if (!s?.on) { s = null; return; }
    const { row, acts, full, dx, t } = s; s = null;
    const flick = -dx > 30 && -dx / Math.max(1, performance.now() - t) > 0.5;
    if (e.type !== 'touchend' || (!full && !flick && -dx < EACH)) { shut({ row, acts }); return; }
    if (full) { acts.lastChild.click(); return; }
    open = { row, acts };
    row.style.transition = ease;
    row.style.transform = `translateX(${-2 * EACH}px)`;
  };
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', end);
  // a page drawn again under an open row starts closed
  addEventListener('popstate', () => { open = null; });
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
