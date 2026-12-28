import { icon, api, state, plural, NAV_GROUPS, navItems, applyBadges } from '../app.js';
import { DEVICE } from '../device.js';
import { accountRow } from '../household.js';

// =====================================================================
// More (mobile)
// =====================================================================
const MORE_DESC = {
  '/captures': 'Match screenshots and clips to your games',
  '/insights': 'What the data shows', '/milestones': 'The big numbers, reached and close', '/legends': 'Series, makers, eras: your stories', '/accounts': 'Steam, Xbox, PlayStation, Nintendo',
  '/settings': 'Appearance, sync, import, backups, password', '/system': 'Release notes, error log, API usage, diagnostics', '/api': 'Tokens, push endpoint, docs',
};
// (the tile each has in the iPhone app, as the rows of Settings have)
const TILE = { '/captures': '#e11d48', '/accounts': '#3b82f6', '/settings': '#8e8e93', '/system': '#16a34a', '/api': '#6366f1' };
/** The phone's More tab: the sidebar's groups minus the tabs (setup and advanced), with what needs a look counted on each row. */
export async function more(view, stale) {
  const accs = await api('/accounts').catch(() => []);
  if (stale()) return;
  const paused = accs.filter((a) => !a.enabled).length;
  const counts = {
    '/system': '<span class="badge bad hide" data-count="errors"></span>',
  };
  // Accounts says how many and how many are paused instead of describing itself
  // on the iPhone there is no password, API or server log
  const device = state.runtime === 'ios' ? { '/settings': 'Appearance, sync, import, backups', '/system': 'Error log and storage' } : {};
  const desc = { ...MORE_DESC, ...device, ...(accs.length ? { '/accounts': `${plural(accs.length, 'account')}${paused ? ` · ${paused} paused` : ''}` } : {}) };
  const items = navItems().filter((n) => !n.tab);
  const row = (n) => `<a class="item more-row" href="${n.href}" data-link><span class="mi" style="--c:${TILE[n.path] || '#8e8e93'}">${icon(n.icon, 'ic-18')}</span><span class="grow"><span class="ttl">${n.label}</span><span class="sub">${desc[n.path] || ''}</span></span>${counts[n.path] || ''}${icon('chevR', 'ic-16 chev')}</a>`;
  view.innerHTML = `<div class="page-h"><div><h1>More</h1><p>Accounts, settings and system tools</p></div></div>
    ${window.vestigoApp ? accountRow() : ''}
    ${window.vestigoApp ? `<button class="more-feature" style="width:100%;text-align:left;margin-bottom:12px" data-app-settings><span class="mi">${icon('settings', 'ic-18')}</span><span class="grow"><span class="ttl">${DEVICE} app</span><span class="sub">${window.vestigoApp.demo ? 'Sample library settings' : window.vestigoApp.mode === 'device' ? `On this ${DEVICE} · library, iCloud` : 'Server and library'}</span></span>${icon('chevR', 'ic-16 chev')}</button>` : ''}
    ${NAV_GROUPS.map((g) => [g, items.filter((n) => n.group === g)]).filter(([, list]) => list.length).map(([g, list], i) => `<section class="more-sec" data-sec="${g.toLowerCase().replace(/\W+/g, '-')}" aria-labelledby="mg-${i}"><h2 class="nav-group" id="mg-${i}">${g}</h2><div class="card pad-0">${list.map(row).join('')}</div></section>`).join('')}
    ${state.authEnabled ? `<button class="btn" style="margin-top:16px;width:100%" data-action="logout">${icon('logout')}Sign out</button>` : ''}`;
  view.querySelector('[data-app-settings]')?.addEventListener('click', () => window.vestigoApp?.openSettings?.());
  applyBadges();
}
