import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// Run the real navigation functions with a small browser history. A tab can
// contain pages pushed by the router and panes pushed directly by Settings.
const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
function phone() {
  const location = new URL('https://fixture.invalid/library');
  const stack = [{ state: { tab: '/library', n: 0 }, url: location.href }];
  const history = {
    get state() { return stack.at(-1).state; },
    replaceState(state, _, url) {
      if (url) location.href = new URL(url, location).href;
      stack[stack.length - 1] = { state, url: location.href };
    },
    pushState(state, _, url) {
      stack.push({});
      this.replaceState(state, _, url);
    },
    back() {
      stack.pop();
      location.href = stack.at(-1).url;
    },
  };
  const code = src.slice(src.indexOf('export function navigate('), src.indexOf('const navActive =')).replaceAll('export ', '');
  const window = { vestigoApp: {}, scrollY: 0, scrollTo({top}) { this.scrollY = top; } };
  let saved;
  const actions = new Function('history', 'location', 'window', 'sessionStorage', `
    const NAV = [{ tab:true, path:'/library' }, { tab:true, path:'/stats' }];
    const tabStacks = {}, state = {}, routed = 0;
    const scrollBack = (y) => window.scrollTo({ top: y });
    let scrolledOn = null; const placeKey = () => '', ROOT_VIEWS = new Set(), backTo = (n) => { while (history.state.n > n) history.back(); }; // (kept pages: ui-e2e-phone-navigation)
    let slide = null; const sliding = () => {}; // (the page moves: ui-e2e-phone-native)
    const route = () => {}, barTitle = () => location.pathname, $ = () => null;
    const renewed = () => false; // (an update of the server: ui-e2e-after-update)
    ${code}
    return { navigate, switchTab, keepPlace };
  `)(history, location, window, { setItem(_, value) { saved = value; } });
  return { ...actions, history, location, window, saved: () => saved };
}

test('a nested Settings section survives switching tabs and Back returns to the list', async () => {
  const p = phone();
  p.navigate('/more');
  p.navigate('/settings');
  p.keepPlace();
  p.history.pushState({ n: 3, tab: '/library', set: 'export' }, '', '/settings#export');
  p.window.scrollY = 183;
  await p.switchTab('/stats');
  await p.switchTab('/library');
  assert.equal(p.location.hash, '#export');
  assert.equal(p.history.state.set, 'export');
  assert.equal(p.window.scrollY, 183);
  p.history.back();
  assert.equal(p.location.pathname + p.location.hash, '/settings');
  assert.equal(p.history.state.set, undefined);
  p.history.back();
  assert.equal(p.location.pathname, '/more');
});

test('returning to Remember keeps the original Librarian back link and query', async () => {
  const p = phone();
  p.navigate('/librarian');
  p.navigate('/librarian/remember?system=ps2');
  await p.switchTab('/stats');
  await p.switchTab('/library');
  assert.equal(p.history.state.lrHome, true);
  assert.equal(p.location.search, '?system=ps2');
  p.history.back();
  assert.equal(p.location.pathname, '/librarian');
});

test('unrelated fragments and transient history values stay out of the saved tab', async () => {
  const p = phone();
  p.navigate('/settings#unrecognized=private');
  p.history.replaceState({ ...p.history.state, draft: 'sensitive' });
  await p.switchTab('/stats');
  assert.doesNotMatch(p.saved(), /private|sensitive/);
});

test('Library totals match Librarian for short sessions, partial hours and decimal time', () => {
  const library = readFileSync(new URL('../public/pages/library.js', import.meta.url), 'utf8');
  // An unavailable library also writes this status element. Exercise the
  // successful response path even if the error handler appears first.
  const line = library.split('\n').find(s => s.includes("$('#lib-count').textContent =") && s.includes('r.total_minutes'));
  assert.ok(line, 'Library renders the successful response total');
  const format = src.slice(src.indexOf('export function fmtMin('), src.indexOf('export const plural')).replace('export ', '');
  const count = new Function('state', 'r', `const platforms = {games:2}, el = {}, $ = () => el;
    ${format}
    ${line}
    return el.textContent;`);
  assert.equal(count({}, {total:1, total_minutes:15}), '1 game · 15m total');
  assert.equal(count({}, {total:2, total_minutes:810}), '2 games · 13h 30m total');
  assert.equal(count({settings:{time_format:'decimal'}}, {total:2, total_minutes:810}), '2 games · 13.5h total');
});
