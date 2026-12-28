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

/** A sheet's own content drags it down. `close` shuts it; `haptic` is felt as it goes. */
export function dragSheet(m, close, haptic) {
  let d = null;
  m.addEventListener('touchstart', (e) => {
    d = null;
    if (e.touches.length !== 1 || !matchMedia('(max-width: 600px)').matches || m.classList.contains('palette')) return;
    if (e.target.closest(`.mh, ${FIELD}`) || !scrolledUp(e.target, m)) return;
    d = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now(), dy: 0, on: false };
  }, { passive: true });
  m.addEventListener('touchmove', (e) => {
    if (!d) return;
    const dx = e.touches[0].clientX - d.x; const dy = e.touches[0].clientY - d.y;
    if (!d.on) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (dy <= 0 || Math.abs(dx) > dy || !e.cancelable) { d = null; return; } // a scroll, or sideways
      d.on = true;
      m.classList.add('dragging');
    }
    e.preventDefault();
    d.dy = Math.max(0, dy);
    m.style.transform = `translateY(${d.dy}px)`;
  }, { passive: false });
  const end = (e) => {
    if (!d?.on) { d = null; return; }
    const { dy, t } = d; d = null;
    m.classList.remove('dragging');
    const flick = dy > 40 && dy / Math.max(1, performance.now() - t) > 0.6;
    if (e.type === 'touchend' && (dy > m.offsetHeight / 3 || flick)) { haptic('light'); close(); } else m.style.transform = '';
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
