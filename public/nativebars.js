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
    title: title?.textContent || '',
    titleShown: !!title?.classList.contains('shown'),
    under: top.classList.contains('under'), // the page has scrolled beneath the bar
    back: shown(back) ? back.querySelector('.bl').textContent || 'Back' : null,
    // which tab's pages, and how deep: a deeper page pushes in the bar, a shallower one pops
    tab, depth: Number(depth) || 0,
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

/** The room the app's bars take: `top` from the page's top edge, `bottom` above the home indicator, `cover` what the app keeps over every page. */
function fit({ top, bottom, cover }) {
  const root = document.documentElement.style;
  const px = (n) => `${Math.max(0, Math.round(Number(n) || 0))}px`;
  root.setProperty('--topbar-h', `calc(${px(top)} - env(safe-area-inset-top, 0px))`);
  root.setProperty('--nav-h', px(bottom));
  root.setProperty('--app-cover', px(cover));
}

export function nativeBars(app) {
  document.documentElement.classList.add('native-bars');
  let last = '';
  const tell = () => {
    const now = barState();
    const text = JSON.stringify(now);
    if (text === last) return;
    last = text;
    app.barState(now);
  };
  app.bars((message) => { if (message?.tap) tap(message.tap); else if (message?.fit) fit(message.fit); });
  // the bars' own changes, the shell being drawn, a sheet opening (#app is hidden from screen readers), the theme and accent
  const seen = new MutationObserver((changes) => {
    if (changes.some((c) => c.target.id === 'app' && c.type === 'childList')) watch();
    tell();
  });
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
