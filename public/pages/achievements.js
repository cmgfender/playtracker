import { esc, icon, api, plat, platDot, plural, cover, fmtDate } from '../app.js';
import { achIcon, rarityText, emptyState, whoShort } from './shared.js';
import { BRAND } from '../brand.js';
import { shows } from '../show.js';

// =====================================================================
// Achievements: every achievement and trophy across games (GET /achievements/overview). What an
// Xbox or PlayStation player looks for first; the Trophy case beside it is Vestigo's own awards.
// =====================================================================
const num = (n) => Number(n || 0).toLocaleString();

export async function achievementsPage(view, stale) {
  const o = await api('/achievements/overview?limit=12');
  if (stale()) return;
  const t = o.totals;
  const head = `<div class="page-h"><div><h1>Achievements</h1><p>Every achievement and trophy from your platforms, across all your games</p></div></div>`;
  if (!t.total) {
    view.innerHTML = `${head}<div class="card">${emptyState('trophy', 'No achievements yet', 'Once an account with achievements or trophies (Steam, Xbox, PlayStation) has synced, they all show up here.', '<a class="btn primary" href="/accounts" data-link>Connect an account</a>')}</div>`;
    return;
  }
  const bar = (p) => `<div class="ms-bar" role="img" aria-label="${p}% unlocked"><i style="width:${Math.min(100, p)}%"></i></div>`;
  const platRow = (p) => `<div class="ao-plat"><div class="row between" style="gap:10px"><span class="row" style="gap:6px">${platDot(p.platform)}<b>${esc(plat(p.platform).label)}</b></span><span class="small muted nowrap">${num(p.unlocked)} of ${num(p.total)}</span></div>
    ${bar(p.percent)}
    <div class="tiny muted">${[`${p.percent}%`, plural(p.games, 'game'), p.points_total != null && `${num(p.points)} of ${num(p.points_total)} G`, p.platinum && plural(p.platinum, 'platinum', 'platinums'), p.completed && `${p.completed} at 100%`].filter(Boolean).join(' · ')}</div></div>`;
  // when, points and grade: a line may end after a dot, never inside a date or in front of a dot
  const tail = (x) => [x.unlocked_at && fmtDate(x.unlocked_at, { month: 'short', day: 'numeric', year: 'numeric' }).replace(/ /g, '\u00a0'), x.points && `${x.points}G`, x.grade && esc(x.grade[0].toUpperCase() + x.grade.slice(1))]
    .filter(Boolean).map((t) => `\u00a0· ${t}`).join('');
  const achRow = (x) => `<a class="item ach-row" href="/game/${x.game_id}" data-link>${achIcon(x, { size: 36 })}<div class="grow"><div class="ttl ellipsis">${esc(x.name || 'Achievement')}</div><div class="sub ach-sub"><span class="ach-t">${platDot(x.platform)}${esc(x.title)}${x.account_label ? ` · ${esc(whoShort(x))}` : ''}</span><span>${tail(x)}</span></div></div>${rarityText(x)}</a>`;
  const gameRow = (g, sub) => `<a class="item" href="/game/${g.game_id}" data-link>${cover(g, 'sm')}<div class="grow"><div class="ttl ellipsis">${esc(g.title)}</div><div class="sub">${sub}</div></div>${icon('chevR', 'ic-16 chev')}</a>`;
  const card = (id, title, sub, body) => (body ? `<section class="card" id="${id}"><div class="card-h"><h2>${title}</h2>${sub ? `<span class="tiny muted">${sub}</span>` : ''}</div>${body}</section>` : '');
  view.innerHTML = `${head}
    <section class="card ao-total" id="ao-total">
      <div class="ao-big"><b>${num(t.unlocked)}</b><span>unlocked of ${num(t.total)} · ${t.percent}%</span></div>
      ${bar(t.percent)}
      <div class="row wrap ao-facts">${[t.games_unlocked != null && t.games_unlocked < t.games ? `in ${num(t.games_unlocked)} of ${plural(t.games, 'game')} with achievements` : `in ${plural(t.games, 'game')}`, t.points_total != null && `${num(t.points)} Gamerscore`, t.platinum && plural(t.platinum, 'platinum', 'platinums'), t.completed && `${t.completed} at 100%`].filter(Boolean).map((x) => `<span>${x}</span>`).join('')}</div>
      ${o.platforms.length > 1 ? `<div class="ao-plats">${o.platforms.map(platRow).join('')}</div>` : ''}
    </section>
    <div class="grid grid-2 ao-grid">
      ${card('ao-recent', 'Latest unlocks', '', o.recent.length ? `<div class="list">${o.recent.map(achRow).join('')}</div>` : '')}
      ${!shows('rarity') ? '' : card('ao-rarest', 'Rarest', 'fewest players have these', o.rarest.length ? `<div class="list">${o.rarest.map(achRow).join('')}</div>` : '')}
      ${card('ao-close', 'Closest to 100%', 'fewest left first', o.closest.length ? `<div class="list">${o.closest.map((g) => gameRow(g, `${platDot(g.platform)}${g.account_label ? `${esc(whoShort(g))} · ` : ''}${g.left === 1 ? 'One left' : `${g.left} left`} · ${g.unlocked} of ${g.total}`)).join('')}</div>` : '')}
      ${card('ao-done', 'Platinums and 100%', '', o.completed.length ? `<div class="list">${o.completed.map((g) => gameRow(g, `${(g.platforms || [g.platform]).map(platDot).join('')}${g.platinum ? 'Platinum' : `All ${g.total}`}${g.completed_at ? ` · ${fmtDate(g.completed_at, { month: 'short', year: 'numeric' })}` : ''}`)).join('')}</div>` : '')}
    </div>
    <p class="small muted" style="margin-top:16px">Looking for ${BRAND.name}’s own awards for your play? They are in the <a class="link" href="/milestones" data-link>Trophy case</a>.</p>`;
}
