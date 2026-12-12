import { icon, api, state, plural, NAV_GROUPS, navItems, applyBadges } from '../app.js';

// =====================================================================
// More (mobile)
// =====================================================================
const MORE_DESC = {
  '/insights': 'What the data shows', '/milestones': 'The big numbers, reached and close', '/legends': 'Series, makers, eras: your stories', '/tidy': 'What is missing or looks wrong, fixed in one go', '/duplicates': 'Games counted twice', '/history': 'Say when you played older games', '/accounts': 'Steam, Xbox, PlayStation, Nintendo', '/fixes': 'Undo a change you made',
  '/settings': 'Appearance, sync, import, backups, password', '/system': 'Error log, API usage, diagnostics', '/api': 'Tokens, push endpoint, docs',
};
/** The phone's More tab: the sidebar's groups minus the tabs (setup, tidying up, advanced), with what needs a look counted on each row. */
export async function more(view, stale) {
  const accs = await api('/accounts').catch(() => []);
  if (stale()) return;
  const paused = accs.filter((a) => !a.enabled).length;
  const counts = {
    '/tidy': '<span class="badge warn hide" data-count="tidy"></span>',
    '/duplicates': '<span class="badge accent hide" data-count="dupes"></span>',
    '/system': '<span class="badge bad hide" data-count="errors"></span>',
  };
  // Accounts says how many and how many are paused instead of describing itself
  // on the iPhone there is no password, API or server log
  const device = state.runtime === 'ios' ? { '/settings': 'Appearance, sync, import, backups', '/system': 'Error log and storage' } : {};
  const desc = { ...MORE_DESC, ...device, ...(accs.length ? { '/accounts': `${plural(accs.length, 'account')}${paused ? ` · ${paused} paused` : ''}` } : {}) };
  const items = navItems().filter((n) => !n.tab);
  const row = (n) => `<a class="item more-row" href="${n.href}" data-link><span class="mi">${icon(n.icon, 'ic-18')}</span><span class="grow"><span class="ttl">${n.label}</span><span class="sub">${desc[n.path] || ''}</span></span>${counts[n.path] || ''}${icon('chevR', 'ic-16 chev')}</a>`;
  view.innerHTML = `<div class="page-h"><div><h1>More</h1><p>Accounts, settings and keeping your data tidy</p></div></div>
    ${window.vestigoApp ? `<button class="more-feature" style="width:100%;text-align:left;margin-bottom:12px" data-app-settings><span class="mi">${icon('settings', 'ic-18')}</span><span class="grow"><span class="ttl">iPhone app</span><span class="sub">${window.vestigoApp.mode === 'device' ? 'On this iPhone · subscription, iCloud' : 'Server, subscription'}</span></span>${icon('chevR', 'ic-16 chev')}</button>` : ''}
    ${NAV_GROUPS.map((g) => [g, items.filter((n) => n.group === g)]).filter(([, list]) => list.length).map(([g, list], i) => `<section class="more-sec" data-sec="${g.toLowerCase().replace(/\W+/g, '-')}" aria-labelledby="mg-${i}"><h2 class="nav-group" id="mg-${i}">${g}</h2><div class="card pad-0">${list.map(row).join('')}</div></section>`).join('')}
    ${state.authEnabled ? `<button class="btn" style="margin-top:16px;width:100%" data-action="logout">${icon('logout')}Log out</button>` : ''}`;
  view.querySelector('[data-app-settings]')?.addEventListener('click', () => window.vestigoApp?.openSettings?.());
  applyBadges();
}
