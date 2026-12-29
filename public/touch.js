// Touches an iPhone app answers and a web page doesn't: a sheet dragged down from anywhere in it once
// it is scrolled to its top, a session row swiped aside for its action or held for its menu, stars rated
// by sliding over them, and a game dragged out by its name.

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
      haptic('ready');
    }
    e.preventDefault();
    s.dx = Math.min(0, dx);
    s.row.style.transform = `translateX(${s.dx}px)`;
    const full = -s.dx > s.row.offsetWidth * 0.6;
    if (full !== s.full) { s.full = full; s.acts.classList.toggle('full', full); haptic(full ? 'medium' : 'light'); }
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

const WORDS = 'input:not([type]), input[type=text], input[type=search], input[type=url], input[type=email]';
/** What a field is typed with: a search, a name (a game, a console, a person's own label), an address, or plain words (null). */
function wording(f) {
  if (f.type === 'url' || f.type === 'email' || f.inputMode === 'url' || /_url$/.test(f.name)) return { inputmode: f.type === 'email' ? 'email' : 'url', autocapitalize: 'none' };
  if (f.type === 'search' || f.closest('.search') || f.matches('[role=combobox], [data-search]') || /^(?:search|find|filter|check one)\b/i.test(f.placeholder)) return { autocapitalize: 'none' };
  if (f.hasAttribute('list') || f.matches('[name=title], [name=name], [id$=-console], [id$=-platform], [id$=-name], [data-gp]')) return { autocapitalize: 'words' };
  return null;
}
/**
 * The keyboard leaves names alone: iOS corrected "Nier" to "Never" in a search, and began an address with
 * a capital. A field that says for itself how it is typed keeps that; notes and sentences are still corrected.
 */
export function plainTyping() {
  const set = (e) => {
    const f = e.target;
    const how = f.matches?.(WORDS) && !f.readOnly && wording(f);
    if (!how) return;
    for (const [name, value] of Object.entries({ ...how, autocorrect: 'off', spellcheck: 'false' })) if (!f.hasAttribute(name)) f.setAttribute(name, value);
  };
  document.addEventListener('touchstart', set, { passive: true, capture: true }); // (iOS reads them as the keyboard comes up)
  document.addEventListener('focusin', set, true);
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

/**
 * Stars rated as iOS has it: a finger slid along them fills them as it goes, with a tick for each, and
 * the one it is lifted from is the rating. A tap does what it always did (once more on the same one clears it).
 */
export function slideStars(haptic) {
  let s = null;
  const paint = (on) => s.all.forEach((b, i) => b.classList.toggle('on', on[i]));
  const drop = () => { paint(s.was); s.group.classList.remove('sliding'); };
  document.addEventListener('touchstart', (e) => {
    if (s?.on) drop(); // (a second finger: nothing is rated)
    const group = e.touches.length === 1 && e.target.closest?.('.stars');
    s = null;
    if (!group || document.documentElement.classList.contains('read-only')) return;
    const all = [...group.querySelectorAll('button:not([disabled])')];
    if (all.length > 1) s = { group, all, was: all.map((b) => b.classList.contains('on')), x: e.touches[0].clientX, y: e.touches[0].clientY, at: -1, on: false };
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!s) return;
    const { clientX: x, clientY: y } = e.touches[0];
    if (!s.on) {
      const dx = Math.abs(x - s.x); const dy = Math.abs(y - s.y);
      if (dx < 8 && dy < 8) return;
      if (dy > dx || !e.cancelable) { s = null; return; } // a scroll
      s.on = true;
      s.group.classList.add('sliding');
      haptic('ready');
    }
    e.preventDefault();
    // (short of the first star is the first: a slide never clears a rating)
    const at = Math.max(0, s.all.findLastIndex((b) => b.getBoundingClientRect().left <= x));
    if (at === s.at) return;
    s.at = at;
    paint(s.all.map((_, i) => i <= at));
    haptic('selection');
  }, { passive: false });
  const end = (e) => {
    if (!s?.on) { s = null; return; }
    if (e.cancelable) e.preventDefault(); // (no tap of its own after a slide)
    const { all, at, was } = s;
    drop(); s = null;
    if (e.type !== 'touchend') return;
    // already the rating: its button would take it away
    const checked = all[at].hasAttribute('aria-checked') ? all[at].getAttribute('aria-checked') === 'true' : was[at] && !was[at + 1];
    if (!checked && all[at].isConnected) all[at].click();
  };
  document.addEventListener('touchend', end, { passive: false });
  document.addEventListener('touchcancel', end);
}

/**
 * A session row held still answers with iOS's menu of what its swipe has. `menu(row)` shows it and says
 * whether it could. A held game link has the app's own menu, with the session's actions in it.
 */
export function holdRows(haptic, menu) {
  const HOLD = 450;
  let h = null; // the row under a finger that has not moved
  let swallow = false; // the tap that ends a hold does nothing
  const off = () => { if (h) { clearTimeout(h.timer); h = null; } };
  document.addEventListener('touchstart', (e) => {
    off(); swallow = false;
    const row = e.touches.length === 1 && e.target.closest?.('#view .sess:not(.swiping)');
    if (!row?.querySelector('[data-edit-session]')?.getClientRects().length || e.target.closest('a[href], button, input, summary')) return;
    if (document.documentElement.classList.contains('read-only')) return;
    const mine = { row, x: e.touches[0].clientX, y: e.touches[0].clientY };
    mine.timer = setTimeout(async () => {
      if (h !== mine) return;
      h = null;
      if (!row.isConnected) return;
      swallow = true;
      haptic('medium');
      row.classList.add('held-row');
      try { await menu(row); } finally { row.classList.remove('held-row'); }
    }, HOLD);
    h = mine;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (h && Math.hypot(e.touches[0].clientX - h.x, e.touches[0].clientY - h.y) > 8) off();
  }, { passive: true });
  document.addEventListener('touchend', off);
  document.addEventListener('touchcancel', off);
  addEventListener('scroll', off, { passive: true });
  document.addEventListener('click', (e) => {
    if (!swallow || !e.isTrusted) return;
    swallow = false;
    e.preventDefault(); e.stopPropagation();
  }, true);
}

/**
 * A game lifted and dragged into another app (Messages, Notes) is its name, not the address of someone's own
 * server. Nothing else of the page comes loose, and a file let go over it never takes its place.
 */
export function dragGames() {
  document.addEventListener('dragstart', (e) => {
    const el = e.target.closest?.('a, img');
    if (!el) return; // (chosen words)
    const a = el.closest('a[href^="/game/"]');
    const named = a && [a, ...document.querySelectorAll(`#view a[href="${CSS.escape(a.getAttribute('href'))}"]`)].map((x) => x.querySelector('.ttl, .lib-name') || (x.matches('.ttl') ? x : null)).find(Boolean);
    const name = (named || a?.querySelector('.ph .full'))?.textContent.trim();
    if (!name || !e.dataTransfer) { e.preventDefault(); return; }
    e.dataTransfer.clearData();
    e.dataTransfer.setData('text/plain', name);
    e.dataTransfer.effectAllowed = 'copy';
  });
  const files = (e) => { if (!e.defaultPrevented && e.dataTransfer?.types.includes('Files') && !e.target.closest?.('input[type=file]')) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } };
  document.addEventListener('dragover', files);
  document.addEventListener('drop', files);
}

/** Files let go over `zone` are chosen in `input`, as if from its own list of files. */
export function dropFiles(zone, input) {
  const has = (e) => e.dataTransfer?.types.includes('Files') && !input.disabled;
  zone.addEventListener('dragover', (e) => {
    if (!has(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    zone.classList.add('dropping');
  });
  zone.addEventListener('dragleave', (e) => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('dropping'); });
  zone.addEventListener('drop', (e) => {
    zone.classList.remove('dropping');
    if (!has(e)) return;
    e.preventDefault();
    if (!e.dataTransfer.files.length) return; // (a folder dragged from some browsers)
    input.files = e.dataTransfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
