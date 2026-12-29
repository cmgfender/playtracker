// The iPhone app's own tab bar and top bar. The page keeps its bars (app.js draws and updates them as
// everywhere else) but doesn't show them: iOS draws the same thing over the page, and a tap there is a
// tap on the page's own button. An app without `bars` keeps the page's.

const BUTTONS = { add: '.top-add', search: '[data-action="palette"]', settings: '.top-more' };
const shown = (el) => !!el && !el.hidden && getComputedStyle(el).display !== 'none';

let paint = null; const painted = new Map();
/** Any CSS colour as #rrggbb (a computed one can be a color-mix). */
function hex(color) {
  if (painted.has(color)) return painted.get(color);
  paint ||= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  if (!paint) return '';
  paint.clearRect(0, 0, 1, 1);
  paint.fillStyle = color;
  paint.fillRect(0, 0, 1, 1);
  painted.set(color, `#${[...paint.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`);
  return painted.get(color);
}

/** A sheet is up, or a household's dialog: it covers the bars. */
const covered = (app) => app.hasAttribute('aria-hidden') || !!document.querySelector('dialog[open], #hh-retry');

/** The sheet leaves the top bar in sight: it is a short one, or stands at half its height. */
function belowTop(app, top) {
  if (!app.hasAttribute('aria-hidden') || document.querySelector('dialog[open], #hh-retry')) return false;
  const sheets = [...document.querySelectorAll('.overlay:not(.closing) > .modal')];
  return sheets.length > 0 && sheets.every((m) => m.parentElement.getBoundingClientRect().top + m.offsetTop >= top.getBoundingClientRect().bottom);
}

/** What the bars say now, or null on a page without them (signing in, the sidebar's wide layout). */
export function barState() {
  const app = document.getElementById('app');
  const top = app?.querySelector('.topbar');
  const tabs = app?.querySelector('.tabbar');
  if (!shown(top) || !shown(tabs)) return null;
  const root = document.documentElement;
  const back = top.querySelector('.top-back');
  const title = top.querySelector('.top-title');
  const [tab = '', depth = '0'] = (top.dataset.at || '').split(' ');
  return {
    covered: covered(app),
    topStays: belowTop(app, top), // dimmed behind the sheet, as iOS leaves it
    title: title?.textContent || '',
    titleShown: !!title?.classList.contains('shown'),
    under: top.classList.contains('under'), // the page has scrolled beneath the bar
    back: shown(back) ? back.querySelector('.bl').textContent || 'Back' : null,
    // which tab's pages, and how deep: a deeper page pushes in the bar, a shallower one pops
    tab, depth: Number(depth) || 0,
    trail: shown(back) ? pagesBelow() : [], // held, Back lists them
    // the tab bar may shrink to its open tab while the page is read; not under what sits on it
    shrinks: !root.classList.contains('has-timer') && !document.querySelector('.bulk-bar:not([hidden])'),
    buttons: Object.entries(BUTTONS).map(([id, sel]) => [id, top.querySelector(sel)]).filter(([, el]) => shown(el))
      .map(([id, el]) => ({ id, label: el.getAttribute('aria-label') || '', badge: shown(el.querySelector('.pip:not(.hide)')) })),
    tabs: [...tabs.querySelectorAll('a')].filter(shown)
      .map((a) => ({ id: a.dataset.nav, label: a.querySelector('span')?.textContent || '', active: a.classList.contains('active'),
        badge: !!a.querySelector('.lr-pip:not(.hide)'), says: a.getAttribute('aria-label') || '' })),
    dark: root.dataset.theme !== 'light',
    follows: root.hasAttribute('data-theme-auto'), // the page's theme is the phone's own
    ground: hex(getComputedStyle(root).getPropertyValue('--bg')), // what shows past the page's edges
    tint: hex(getComputedStyle(root).getPropertyValue('--accent-ink') || getComputedStyle(root).getPropertyValue('--accent')),
  };
}

/** A tap in the app's bars. */
function tap(id) {
  const app = document.getElementById('app');
  if (!app || covered(app)) return;
  const el = id === 'back' ? app.querySelector('.topbar .top-back')
    : BUTTONS[id] ? app.querySelector(`.topbar ${BUTTONS[id]}`)
      : [...app.querySelectorAll('.tabbar a')].find((a) => a.dataset.nav === id);
  if (shown(el)) el.click();
}

/** A page picked from held Back's menu, by how many pages back it is. */
function hop(steps) {
  const app = document.getElementById('app');
  if (!app || covered(app) || steps < 1) return;
  const { depth = 0 } = barState() || {};
  if (steps <= depth) backTo(depth - steps); else tap('back');
}

/** The room the app's bars take: `top` from the page's top edge, `bottom` above the home indicator, `cover` what the app keeps over every page. */
function fit({ top, bottom, cover }) {
  const root = document.documentElement.style;
  const px = (n) => `${Math.max(0, Math.round(Number(n) || 0))}px`;
  root.setProperty('--topbar-h', `calc(${px(top)} - env(safe-area-inset-top, 0px))`);
  root.setProperty('--nav-h', px(bottom));
  root.setProperty('--app-cover', px(cover));
}

/** `pagesBelow`: the names of the pages under this one, the nearest first; `backTo(n)`: to the one `n` deep. */
let pagesBelow = () => []; let backTo = () => {};
export function nativeBars(app, pages) {
  ({ pagesBelow, backTo } = pages);
  document.documentElement.classList.add('native-bars');
  let last = '';
  const tell = () => {
    const now = barState();
    const text = JSON.stringify(now);
    if (text === last) return;
    last = text;
    app.barState(now);
  };
  app.bars((message) => { if (message?.tap) tap(message.tap); else if (Number.isInteger(message?.back)) hop(message.back); else if (message?.fit) fit(message.fit); });
  // the bars' own changes, the shell being drawn, a sheet opening (#app is hidden from screen readers), the theme and accent
  const seen = new MutationObserver((changes) => {
    if (changes.some((c) => c.target.id === 'app' && c.type === 'childList')) watch();
    if (changes.some((c) => c.target === document.body)) { sizes?.disconnect(); document.querySelectorAll('.overlay > .modal').forEach((m) => sizes?.observe(m)); }
    tell();
  });
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(tell) : null; // (a sheet that grows can reach the top bar)
  const watch = () => {
    seen.disconnect();
    const host = document.getElementById('app');
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-theme-auto', 'style'] });
    if (document.body) seen.observe(document.body, { childList: true }); // (a dialog is put beside the page)
    if (!host) return;
    seen.observe(host, { childList: true, attributes: true, attributeFilter: ['aria-hidden'] });
    for (const bar of host.querySelectorAll('.topbar, .tabbar')) seen.observe(bar, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'aria-label', 'data-at'] });
  };
  addEventListener('resize', tell);
  watch();
  tell();
}
