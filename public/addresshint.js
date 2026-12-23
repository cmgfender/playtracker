// What to know about a typed server address before it is tried, for the forms that ask for one
// (Accounts, Settings › Report to other apps).
import { esc, state } from './app.js';

/** Http to these stays at home: an IP address, a bare name or one ending in .local. */
const atHome = (host) => /^\[|^\d{1,3}(?:\.\d{1,3}){3}$|\.local$/i.test(host) || !host.includes('.');

/** One sentence about `value`, or ''. ios: Vestigo itself runs on the iPhone. */
export function addressHint(value, label, ios) {
  const typed = String(value || '').trim();
  if (!typed) return '';
  let u;
  try { u = new URL(/^https?:\/\//i.test(typed) ? typed : `http://${typed}`); } catch { return ''; }
  if (/^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/i.test(u.hostname)) {
    return ios ? `That address means this iPhone. Use the address of the computer ${label} runs on.`
      : `That address means the computer, or the container, Vestigo runs in. If ${label} runs elsewhere, use that computer’s address.`;
  }
  if (!ios || u.protocol !== 'http:') return '';
  return atHome(u.hostname) ? 'This works while your iPhone is on your home network.'
    : 'iPhone apps can only open this address with https:// in front.';
}

/** Keep the hint under every address field in `form` up to date. */
export function bindAddressHints(form, label) {
  for (const input of form.querySelectorAll('[data-address]')) {
    const out = form.querySelector(`#${CSS.escape(input.id)}-hint`);
    const show = () => { out.innerHTML = esc(addressHint(input.value, label, state.runtime === 'ios')); };
    input.addEventListener('input', show);
    show();
  }
}
