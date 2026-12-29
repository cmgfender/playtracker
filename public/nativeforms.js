// What a form has in the iPhone app and a browser's doesn't: − and + beside a number, and iOS's wheel
// for how long you played. The page's own boxes stay underneath: they hold the value and are what is saved.
import { exactPlaytime } from './playtext.js';

const HOLD = 400; const AGAIN = 90; // a button held down: ms before it repeats, and between repeats
const SETTLE = 500; // several taps are one change

/** A number setting as iOS shows one: its value with its unit, then − and +. Held, a button keeps counting. */
export function steppers(root) {
  for (const box of root.querySelectorAll('.setting > input[type=number]')) {
    const name = box.getAttribute('aria-label') || box.closest('.setting').querySelector('.t')?.textContent || 'Number';
    const by = Number(box.dataset.by) || 1;
    const all = document.createElement('span');
    all.className = 'step-row';
    box.replaceWith(all);
    all.innerHTML = '<label class="step-n"></label><span class="stepper" role="group"><button type="button" data-step="-1"><i></i></button><button type="button" data-step="1"><i></i></button></span>';
    const [n, group] = all.children;
    n.append(box);
    if (box.dataset.unit) n.insertAdjacentHTML('beforeend', `<span aria-hidden="true">${box.dataset.unit}</span>`);
    // (the unit beside the number says it now)
    const about = all.closest('.setting').querySelector('.d');
    if (box.dataset.unit && about) about.textContent = about.textContent.replace(/^In minutes\. /, '');
    group.setAttribute('aria-label', name);
    const buttons = [...group.children];
    const [less, more] = buttons;
    less.setAttribute('aria-label', 'Less');
    more.setAttribute('aria-label', 'More');
    const min = Number(box.min); const max = Number(box.max);
    const now = () => (box.value === '' ? Number(box.dataset.was ?? box.defaultValue) : Number(box.value));
    const fit = () => {
      box.style.width = `${Math.max(1, box.value.length) + 0.6}ch`;
      less.disabled = now() <= min; more.disabled = now() >= max;
    };
    let settle = null; let told = box.value;
    const tell = () => { clearTimeout(settle); settle = null; if (box.value !== told) box.dispatchEvent(new Event('change', { bubbles: true })); };
    // to the next round step: 7 by fives goes to 10, not 12
    const step = (d) => {
      const at = now();
      const to = Math.min(max, Math.max(min, d > 0 ? (Math.floor(at / by) + 1) * by : (Math.ceil(at / by) - 1) * by));
      if (to === at) return false;
      box.value = String(to);
      fit();
      window.vestigoApp?.haptic?.('selection');
      clearTimeout(settle);
      settle = setTimeout(tell, SETTLE);
      return true;
    };
    for (const b of buttons) {
      const d = Number(b.dataset.step);
      let held = null; let repeated = false;
      const stop = () => { clearTimeout(held); held = null; };
      // (a page that goes away under the finger never says it was let go: it would count on to its end, and save that)
      const again = () => { repeated = true; held = b.isConnected && step(d) ? setTimeout(again, AGAIN) : null; };
      b.addEventListener('pointerdown', () => { stop(); repeated = false; held = setTimeout(again, HOLD); });
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, stop);
      b.addEventListener('click', () => { stop(); if (!repeated) step(d); repeated = false; }); // (a tap, VoiceOver or a key)
    }
    box.addEventListener('input', fit);
    // (as saved, or put back: what the box says once the page has answered the change)
    box.addEventListener('change', () => { clearTimeout(settle); settle = null; told = box.value; setTimeout(fit); });
    box.addEventListener('focus', () => box.select());
    new MutationObserver(fit).observe(box, { attributes: true, attributeFilter: ['data-was'] });
    fit();
  }
}

/** A box in a row of its own has no outline: an empty one says that it wants something, as iOS's do. */
export function emptyBoxes(root) {
  for (const box of root.querySelectorAll('.cells .field > .input:is([type=password], [type=url], :not([type])):not([placeholder]), .cells .field > .input[placeholder=""]')) {
    box.placeholder = /optional/i.test(box.closest('.field').querySelector('label')?.textContent || '') ? 'Optional' : 'Required';
  }
}

/**
 * How long you played, on iOS's wheel (window.vestigoApp.duration): `at` holds the number boxes, hours
 * [name=h] and minutes [name=m], or [name=minutes] alone. An app without the wheel keeps the boxes.
 */
export function durationField(at, { max }) {
  if (!at || typeof window.vestigoApp?.duration !== 'function') return;
  const h = at.querySelector('[name=h]');
  const m = at.querySelector('[name=m], [name=minutes]');
  const get = () => (Number(h?.value) || 0) * 60 + (Number(m.value) || 0);
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'dur-pill';
  const show = () => { b.textContent = get() ? exactPlaytime(get()) : 'Choose'; b.setAttribute('aria-label', `Duration, ${b.textContent}`); };
  at.classList.add('dur');
  at.append(b);
  show();
  b.addEventListener('click', async () => {
    const r = b.getBoundingClientRect();
    const minutes = await window.vestigoApp.duration({ minutes: get(), max, dark: document.documentElement.dataset.theme !== 'light', rect: { x: r.left, y: r.top, width: r.width, height: r.height } }).catch(() => null);
    if (!b.isConnected) return;
    if (minutes === null || minutes === undefined) { at.classList.remove('dur'); b.remove(); m.focus(); return; } // (no wheel could be shown)
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > max || minutes === get()) return; // (false: left as it was)
    if (h) h.value = String(Math.floor(minutes / 60));
    m.value = String(h ? minutes % 60 : minutes);
    m.dispatchEvent(new Event('input', { bubbles: true }));
    show();
  });
  // the chips under it, and anything else in the form that fills the boxes in
  const form = at.closest('form, .modal');
  form.addEventListener('click', () => setTimeout(show));
  form.addEventListener('input', show);
}
