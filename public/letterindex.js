// The letters down the right edge of a long A–Z list, as in iOS's own lists: touch or slide along them
// and the list goes there. They are a shortcut for a finger; VoiceOver goes by the list's headings.

/** As many letters as fit in `room` places: all of them, or every few with a dot for the ones between. */
export function fitting(letters, room) {
  if (letters.length <= room) return letters;
  if (room < 5) return [];
  const n = Math.floor((room - 1) / 2) + 1; // letters with a dot after each but the last
  return Array.from({ length: n }, (_, i) => letters[Math.round((i * (letters.length - 1)) / (n - 1))]).flatMap((l, i) => (i ? ['•', l] : [l]));
}

/**
 * `letters`: [{ letter, offset }] in the list's order. `go(entry, settled)` moves the list there; settled
 * says the finger rests or has left, so games still to be read are worth asking for. The letters stand in the
 * middle of what shows of the list, below `under` (the search and filters, which move up as the page scrolls).
 */
export function letterIndex(host, letters, { go, haptic, under }) {
  const el = document.createElement('div');
  el.className = 'lib-index';
  el.setAttribute('aria-hidden', 'true');
  el.dataset.noswipe = '';
  host.append(el);
  const draw = () => {
    const line = parseFloat(getComputedStyle(el).lineHeight) || 14;
    el.innerHTML = fitting(letters.map((l) => l.letter), Math.floor(el.clientHeight / line)).map((l) => `<span>${l}</span>`).join('');
  };
  let last = null; let rest = null;
  const at = (y) => {
    const box = [el.firstElementChild, el.lastElementChild].map((s) => s?.getBoundingClientRect());
    if (!box[0]) return;
    const part = (y - box[0].top) / Math.max(1, box[1].bottom - box[0].top);
    const now = letters[Math.min(letters.length - 1, Math.max(0, Math.floor(part * letters.length)))];
    if (now === last) return;
    last = now;
    haptic('selection');
    go(now, false);
    clearTimeout(rest);
    rest = setTimeout(() => go(now, true), 140);
  };
  const end = () => {
    if (!last) return;
    clearTimeout(rest);
    go(last, true);
    last = null;
    el.classList.remove('on');
  };
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    el.setPointerCapture?.(e.pointerId);
    el.classList.add('on');
    at(e.clientY);
  });
  el.addEventListener('pointermove', (e) => { if (last) at(e.clientY); });
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  let top = null;
  const place = () => {
    const now = Math.round(under.getBoundingClientRect().bottom);
    if (now === top || now <= 0) return;
    top = now;
    el.style.top = `${now + 8}px`;
  };
  addEventListener('scroll', place, { passive: true });
  const size = new ResizeObserver(() => { place(); draw(); }); // (a page still being made ready has no height yet)
  size.observe(el);
  return { remove() { clearTimeout(rest); size.disconnect(); removeEventListener('scroll', place); el.remove(); } };
}
