import { $, esc, fmtMin, fmtHours, fmtDate, plat, platDot, cover, icon, api, fail, rerender, plural, navigate, ago, state, applyBadges } from '../app.js';
import { fixSheet, fixCall, changeToast, statusSuggestSheet, stillPlayingSheet, playthroughSheet } from './fix.js';
import { dateWords } from './statusdates.js';
import { whenDialog } from './when.js';

// =====================================================================
// Checkup (Tidy up): the whole library at a glance. Fix in one go (dates and statuses Vestigo can
// fill in, each reviewed as a ticked list with one Undo), Worth a look (things that may be wrong),
// and one game's checkup (everything known about it, where each fact comes from, what to fix).
// GET /librarian/checkup, /librarian/checks/:id, /games/:id/checkup (services/librarian.js).
// =====================================================================

/** Each check in words: what it does, why, its button, and the date it fills. */
const FILLS = {
  'start-dates': { ic: 'play', title: 'Add start dates you already have', what: 'start date', cta: (n) => `Add ${plural(n, 'start date')}`,
    why: 'When you first played: from your platforms, plays you added, or games Vestigo watched from the very first minute. Never a guess.',
    lead: 'A start date says when you first played a game. These come from what your platforms report and what you told Vestigo, never from a guess. Untick any you know is wrong.' },
  'completed-dates': { ic: 'trophy', title: 'Add 100% dates from achievements', what: '100% date', cta: (n) => `Add ${plural(n, '100% date')}`,
    why: 'Completed games with every achievement: the day the last one unlocked is the day you finished.',
    lead: 'These games are Completed and every achievement is unlocked, so the day of the last one is the day you got to 100%.' },
  'dropped-dates': { ic: 'clock', title: 'Add dropped dates', what: 'dropped date', cta: (n) => `Add ${plural(n, 'dropped date')}`,
    why: 'Dropped games with no date: the last day you played them is likely when you stopped.',
    lead: 'The last day you played each of these is likely when you stopped. Tick the ones that are right.' },
};
const FINDINGS = {
  'before-release': { title: 'Played before it came out', why: 'Play dated before the release date: matched to the wrong game, or the dates are off.' },
  'start-after-play': { title: 'Started after you played it', why: 'Your start date is later than your first play or first achievement.' },
  'finished-no-play': { title: 'Finished, but no play at all', why: 'Marked Beaten or Completed with no hours and no achievements.' },
  gone: { title: 'Gone from your account', why: 'A platform stopped listing it (a refund, a removal, family sharing ended). Its hours still count.' },
  'too-long': { title: 'Far longer than the game takes', why: 'Five times a full playthrough or more: left running, or counted twice.' },
  'no-details': { title: 'No game details', why: 'Not matched, so no release date or time to beat.', quiet: true },
};
/** Where a fill's value comes from, in words. */
const fromWords = (x) => ({
  platform: x.sure === false ? `${plat(x.platform).label} says ${x.at ? fmtDate(x.at, { day: 'numeric', month: 'short', year: 'numeric' }) : 'then'}, but another copy was played before Vestigo was watching` : `${plat(x.platform).label} says you first played it then`,
  yours: 'From a play you added',
  file: 'From the file you imported',
  tracked: 'Vestigo saw your very first session',
  first_achievement: `Your first achievement came ${x.at ? fmtDate(x.at, { day: 'numeric', month: 'short', year: 'numeric' }) : 'then'}`,
  achievements: 'The day your last achievement unlocked',
  last_play: 'The last day you played it',
}[x.from] || '');
const covers = (list) => `<span class="tidy-covers" aria-hidden="true">${(list || []).map((g) => `<span>${cover({ title: g.title, cover_url: g.cover_url, id: g.game_id })}</span>`).join('')}</span>`;
const pill = (n, cls = '') => `<span class="badge ${cls}">${Number(n).toLocaleString()}</span>`;

/** The sidebar badge: what may be wrong (findings that need you, not the quiet ones) and "Still playing?". */
export const waitingCount = (c) => c.findings.filter((f) => !FINDINGS[f.id]?.quiet).reduce((a, f) => a + f.count, 0) + c.still_playing.count;

// ---------------------------------------------------------------------
// The Checkup page
// ---------------------------------------------------------------------
export async function tidyPage(view, stale) {
  const [c, rev] = await Promise.all([api('/librarian/checkup'), api('/history/review?limit=1').catch(() => null)]);
  if (stale()) return;
  state.badges = { ...state.badges, tidy: waitingCount(c) };
  applyBadges();
  const m = c.meters;
  const hist = rev?.meter ? Object.values(rev.meter).reduce((a, x) => a + x, 0) : 0;
  const good = rev?.meter ? rev.meter.high + rev.meter.manual + rev.meter.medium : 0;
  const meter = (label, have, of, sub, href, unit = '') => `<a class="kpi tidy-meter" href="${href}" data-link>
      <div class="label">${label}</div><div class="value">${unit ? fmtHours(have, 0) : have.toLocaleString()}<small>of ${unit ? `${fmtHours(of, 0)}h` : of.toLocaleString()}</small></div>
      <div class="tidy-bar" aria-hidden="true"><i style="width:${of ? Math.round((have / of) * 100) : 100}%"></i></div><div class="sub">${sub}</div></a>`;
  const quick = (id, ic, title, why, n, sample, cta = `Review ${n.toLocaleString()}`) => `<div class="item tidy-quick" data-quick="${id}">
      <span class="tidy-ic" aria-hidden="true">${icon(ic)}</span>
      <div class="grow"><div class="ttl">${title} ${pill(n, 'accent')}</div><div class="small muted">${why}</div>${covers(sample)}</div>
      <button class="btn sm primary" data-quick="${id}">${cta}</button></div>`;
  const quicks = [
    c.statuses.count && quick('statuses', 'library', 'Set statuses your platforms show', 'Every achievement or a Platinum means Completed, play in the last three weeks means Playing, never played means Backlog.', c.statuses.count, c.statuses.sample),
    ...c.fills.filter((f) => f.count).map((f) => quick(f.id, FILLS[f.id].ic, FILLS[f.id].title, `${FILLS[f.id].why}${f.sure < f.count ? ` ${f.sure ? `${f.sure.toLocaleString()} sure, ` : ''}${(f.count - f.sure).toLocaleString()} likely.` : ''}`, f.count, f.sample)),
    c.still_playing.count && quick('still', 'clock', 'Playing, but not touched in 3 months', 'Move them to On hold or Dropped, or keep them as Playing.', c.still_playing.count, c.still_playing.sample),
  ].filter(Boolean);
  const looks = c.findings.filter((f) => f.count);
  const dupN = m.duplicates.counted_twice + m.duplicates.suggestions + m.duplicates.different_games;
  const look = (id, n, sample) => `<a class="fix-item${FINDINGS[id].quiet ? '' : ' warn'}" href="/librarian/checkup/check/${id}" data-link>
      <span class="fix-ic" aria-hidden="true">${icon(FINDINGS[id].quiet ? 'search' : 'info')}</span>
      <span class="grow"><span class="t">${FINDINGS[id].title}</span><span class="d">${n === 1 && sample?.[0] ? esc(sample[0].title) : FINDINGS[id].why}</span></span>
      ${pill(n, FINDINGS[id].quiet ? '' : 'warn')}<span class="fix-chev" aria-hidden="true">${icon('chevR')}</span></a>`;
  const tool = (href, ic, t, d, n = 0) => `<a class="fix-item" href="${href}" data-link><span class="fix-ic" aria-hidden="true">${icon(ic)}</span><span class="grow"><span class="t">${t}</span><span class="d">${d}</span></span>${n ? pill(n, 'warn') : ''}<span class="fix-chev" aria-hidden="true">${icon('chevR')}</span></a>`;
  view.innerHTML = `<div class="page-h"><div><h1>Checkup</h1><p>Vestigo looks over your whole library for what is missing or looks wrong. You see every change before it is made, and one Undo takes a whole batch back.</p></div></div>
    <div class="stack">
      <div class="tidy-find" role="search"><label class="tidy-search">${icon('search')}<span class="sr-only">Check one game</span>
        <input id="tidy-q" type="search" autocomplete="off" placeholder="Check one game: everything Vestigo knows, and what to fix" aria-controls="tidy-hits"></label>
        <div class="tidy-hits list" id="tidy-hits" hidden></div></div>
      <div class="kpis k4 tidy-meters">
        ${meter('Games with a status', m.statuses.have, m.statuses.of, m.statuses.can_fill ? `${m.statuses.can_fill.toLocaleString()} more your platforms can tell` : 'Nothing to suggest', '/library')}
        ${meter('Start dates known', m.start_dates.have, m.start_dates.of, m.start_dates.can_fill ? `${m.start_dates.can_fill.toLocaleString()} known for sure` : m.start_dates.likely ? `${m.start_dates.likely.toLocaleString()} likely` : 'Of the games you played', '/librarian/checkup/check/start-dates')}
        ${meter('Hours on good dates', good, hist, rev?.total ? `${plural(rev.total, 'game')} to date` : 'All dated from clues or by you', '/librarian/dates', 'h')}
        ${meter('Games counted once', Math.max(0, m.statuses.of - m.duplicates.counted_twice), m.statuses.of, dupN ? `${plural(dupN, 'pair')} to look at` : 'Nothing counted twice', '/librarian/duplicates')}
      </div>
      <section class="card" aria-labelledby="tidy-quick-h"><div class="card-h"><h2 id="tidy-quick-h">Fix in one go</h2><span class="small muted">You check the list first</span></div>
        <div class="list">${quicks.join('') || `<p class="muted row" style="gap:8px">${icon('check', 'ic-inline')}Nothing to fill in right now.</p>`}</div></section>
      <section class="card fix-card" aria-labelledby="tidy-look-h"><div class="card-h"><h2 id="tidy-look-h">Worth a look</h2><span class="small muted">May be wrong: open one to see why</span></div>
        ${looks.length ? `<div class="fix-list">${looks.map((f) => look(f.id, f.count, f.sample)).join('')}</div>` : `<p class="muted row" style="gap:8px">${icon('check', 'ic-inline')}Nothing looks wrong.</p>`}</section>
      <section class="card fix-card" aria-labelledby="tidy-tools-h"><div class="card-h"><h2 id="tidy-tools-h">Tools</h2></div><div class="fix-list">
        ${tool('/librarian/duplicates', 'dupes', 'Duplicates', 'Games counted twice and names to merge', dupN)}
        ${tool('/librarian/dates', 'history', 'Dates of old play', rev?.total ? `${plural(rev.total, 'game')} played before Vestigo: say roughly when` : 'Say roughly when you played games from before Vestigo')}
        ${tool('/librarian/fixes', 'undo', 'Recent fixes', 'Everything you changed, with Undo')}
      </div></section>
    </div>`;
  bindSearch(view);
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-quick]');
    if (!b) return;
    const id = b.dataset.quick;
    try {
      if (id === 'statuses') { const r = await api('/statuses/suggestions'); if (r.total) statusSuggestSheet(r); return; }
      if (id === 'still') { const r = await api('/still-playing'); stillPlayingSheet(r.items || r); return; }
      navigate(`/librarian/checkup/check/${id}`);
    } catch (err) { fail(err); }
  });
}

/** "Check one game": your library's titles as you type; Enter or a tap opens the checkup. */
function bindSearch(view) {
  const q = view.querySelector('#tidy-q'); const out = view.querySelector('#tidy-hits');
  let names = null; let t = 0;
  const show = async () => {
    const s = q.value.trim().toLowerCase();
    if (s.length < 2) { out.hidden = true; return; }
    names ||= await api('/games/names').then((r) => r.items || r).catch(() => []);
    const hits = names.filter((g) => (g.title || '').toLowerCase().includes(s)).slice(0, 8);
    out.hidden = false;
    out.innerHTML = hits.map((g) => `<a class="item" href="/librarian/checkup/game/${g.id}" data-link>${cover({ title: g.title, cover_url: g.cover_url, id: g.id })}<span class="grow ttl ellipsis">${esc(g.title)}</span>${icon('chevR', 'ic-16')}</a>`).join('') || '<p class="small muted" style="padding:10px 0">No game by that name.</p>';
  };
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(show, 120); });
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const a = out.querySelector('a'); if (a) { e.preventDefault(); navigate(a.getAttribute('href')); } } });
}

// ---------------------------------------------------------------------
// One check: a fill (ticked list, What changes, one button) or a finding (each game with its fix)
// ---------------------------------------------------------------------
export async function checkPage(view, id, stale) {
  const r = await api(`/librarian/checks/${encodeURIComponent(id)}`);
  if (stale()) return;
  const back = `<a class="small link tidy-back" href="/librarian/checkup" data-link>${icon('back', 'ic-inline')}Checkup</a>`;
  if (r.kind === 'fill') return fillPage(view, id, r, back);
  return findingPage(view, id, r, back);
}

function fillPage(view, id, r, back) {
  const F = FILLS[id];
  const sure = r.items.filter((x) => x.sure); const likely = r.items.filter((x) => !x.sure);
  const row = (x) => `<label class="item tidy-pick"><input type="checkbox" data-g="${x.game_id}" data-v="${esc(x.value)}"${x.sure ? ' checked' : ''}>
      ${cover({ title: x.title, cover_url: x.cover_url, id: x.game_id })}
      <span class="grow"><a class="ttl" href="/librarian/checkup/game/${x.game_id}" data-link>${esc(x.title)}</a><span class="tiny muted">${x.platform && x.from === 'platform' ? `${platDot(x.platform)} ` : ''}${esc(fromWords(x))}</span></span>
      <span class="tidy-val"><b>${esc(dateWords(x.value))}</b>${x.sure ? '<span class="badge good">Sure</span>' : '<span class="badge">Likely</span>'}</span></label>`;
  const group = (h, list, note = '', on = true) => (list.length ? `<section class="card" data-group="${on ? 'sure' : 'likely'}"><div class="card-h"><h2>${h} ${pill(list.length, on ? 'good' : '')}</h2><button type="button" class="btn sm ghost" data-all="${on ? 'sure' : 'likely'}">${on ? 'Untick all' : 'Tick all'}</button></div>
      ${note ? `<p class="small muted" style="margin-top:-6px">${note}</p>` : ''}<div class="list">${list.map(row).join('')}</div></section>` : '');
  view.innerHTML = `<div class="page-h"><div>${back}<h1>${F.title}</h1><p>${F.lead}</p></div></div>
    ${r.items.length ? `<div class="stack">
      ${group('Sure', sure)}
      ${group('Likely', likely, id === 'start-dates' ? 'You played these before Vestigo was watching, so the first day is not known. The earliest clue is used, and only its month. Off until you tick them.' : 'Off until you tick them.', false)}
      <section class="card tidy-apply" aria-live="polite"><h3>What changes</h3><p class="small" id="tidy-say"></p>
        <p class="tiny muted" style="margin-top:6px">One Undo takes them all back, from the message that follows or from Recent fixes.</p>
        <div class="row wrap" style="gap:8px;margin-top:10px;justify-content:flex-end"><a class="btn ghost" href="/librarian/checkup" data-link>Cancel</a><button class="btn primary" id="tidy-go">${icon('check')}<span></span></button></div></section>
    </div>` : `<div class="empty"><div class="em-ic">${icon('check')}</div><h2>Nothing to fill in</h2><p>Every game Vestigo can date this way already has its ${F.what}.</p><a class="btn" href="/librarian/checkup" data-link>Back to the Checkup</a></div>`}`;
  if (!r.items.length) return;
  const picked = () => [...view.querySelectorAll('.tidy-pick input:checked')].map((i) => ({ game_id: Number(i.dataset.g), value: i.dataset.v }));
  const say = () => {
    const n = picked().length;
    $('#tidy-say').textContent = n ? `${plural(n, 'game')} get${n === 1 ? 's' : ''} a ${F.what}. Hours, charts and totals stay the same${id === 'start-dates' ? '' : '; Year in review counts each one in the year of its date'}. Games that already have a ${F.what} are left alone.` : 'Nothing is ticked.';
    const go = $('#tidy-go'); go.disabled = !n; go.querySelector('span').textContent = n ? F.cta(n) : 'Tick a game first';
  };
  say();
  view.addEventListener('change', (e) => { if (e.target.matches('.tidy-pick input')) say(); });
  view.addEventListener('click', async (e) => {
    const all = e.target.closest('[data-all]');
    if (all) {
      const boxes = [...view.querySelectorAll(`[data-group="${all.dataset.all}"] .tidy-pick input`)];
      const on = !boxes.every((b) => b.checked);
      boxes.forEach((b) => { b.checked = on; }); all.textContent = on ? 'Untick all' : 'Tick all'; say();
      return;
    }
    if (e.target.closest('#tidy-go')) {
      const items = picked();
      if (!items.length) return;
      const go = $('#tidy-go'); go.disabled = true;
      try {
        const res = await api(`/librarian/checks/${id}/apply`, { method: 'POST', body: { items } });
        changeToast(res.change, rerender, res.count ? `Added ${plural(res.count, F.what)}${res.stale ? ` (${res.stale} had changed and were left alone)` : ''}` : 'Nothing changed: those games have dates now');
        navigate('/librarian/checkup', { replace: true });
      } catch (err) { fail(err); go.disabled = false; }
    }
  });
}

/** A finding's line for one game, in words. */
function findingWhy(id, x) {
  const w = x.why || {};
  if (id === 'before-release') return `First played ${esc(dateWords(w.first_play))}${w.from === 'first_achievement' ? ' (an achievement)' : ''}, but it came out ${esc(dateWords(w.released))}.`;
  if (id === 'start-after-play') return `You set Started ${esc(dateWords(w.started_on))}, but you played it by ${esc(dateWords(w.first_play))}.`;
  if (id === 'finished-no-play') return `Marked ${w.status === 'completed' ? 'Completed' : 'Beaten'}, with no hours and no achievements.`;
  if (id === 'gone') return `${esc(w.account_name || plat(w.platform).label)} stopped listing it ${ago(w.since)}. Its ${fmtMin(w.minutes)} still count.`;
  if (id === 'too-long') return `${fmtMin(w.minutes, { short: true })} counted, about ${w.times} times a full playthrough (${fmtMin(w.typical, { short: true })}).`;
  if (id === 'no-details') return 'Not matched: no release date or time to beat.';
  return '';
}
/** A finding's own fix for one game: [label, data-act]. */
function findingActs(id, x) {
  const w = x.why || {};
  if (id === 'start-after-play' && w.value) return [[`Use ${dateWords(w.value)}`, 'use-start']];
  if (id === 'gone') return [['Stop counting it', 'stop-count']];
  if (id === 'finished-no-play') return [['Add the play', 'add-play']];
  return [['Open the game', 'open']];
}

function findingPage(view, id, r, back) {
  const F = FINDINGS[id];
  const row = (x) => `<div class="item tidy-finding" data-g="${x.game_id}" style="align-items:flex-start">
      ${cover({ title: x.title, cover_url: x.cover_url, id: x.game_id })}
      <div class="grow"><a class="ttl" href="/librarian/checkup/game/${x.game_id}" data-link>${esc(x.title)}</a><div class="small muted" style="margin:2px 0 8px">${findingWhy(id, x)}</div>
        <div class="row wrap" style="gap:8px">${findingActs(id, x).map(([l, a], i) => `<button class="btn sm${i ? ' ghost' : ' primary'}" data-act="${a}">${esc(l)}</button>`).join('')}
        <button class="btn sm ghost" data-act="right">This is right</button></div></div></div>`;
  view.innerHTML = `<div class="page-h"><div>${back}<h1>${F.title}</h1><p>${F.why} Fix each one, or say it is right and it won’t be listed again. Both can be undone.</p></div></div>
    ${r.items.length ? `<div class="card"><div class="list">${r.items.map(row).join('')}</div></div>`
      : `<div class="empty"><div class="em-ic">${icon('check')}</div><h2>Nothing here</h2><p>No game looks like this now.</p><a class="btn" href="/librarian/checkup" data-link>Back to the Checkup</a></div>`}`;
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const el = b.closest('.tidy-finding'); const gid = Number(el.dataset.g);
    const x = r.items.find((y) => y.game_id === gid);
    try {
      await findingAct(id, b.dataset.act, x, gid);
    } catch (err) { fail(err); }
  });
}

/** Run a finding's fix (shared by its page and a game's checkup). */
async function findingAct(id, act, x, gid) {
  const title = esc(x.title);
  if (act === 'right') {
    const res = await api(`/librarian/checks/${id}/dismiss`, { method: 'POST', body: { game_ids: [gid] } });
    changeToast(res.change, rerender, `${x.title}: marked as right`);
    rerender();
  } else if (act === 'open') {
    navigate(`/game/${gid}`);
  } else if (act === 'use-start') {
    fixSheet({ title: `Start ${title} ${x.why.value.length === 10 ? 'on' : 'in'} ${esc(dateWords(x.why.value))}?`, lead: `You set ${esc(dateWords(x.why.started_on))}, but you were playing it by ${esc(dateWords(x.why.first_play))}.`,
      choices: [{ id: 'use', label: '', cta: `Use ${esc(dateWords(x.why.value))}`, request: fixCall(`/games/${gid}/dates`, { method: 'PATCH', body: { started_on: x.why.value } }) }] });
  } else if (act === 'stop-count') {
    fixSheet({ title: `Stop counting the copy that is gone?`, lead: `${title}: ${esc(x.why.account_name || plat(x.why.platform).label)} no longer lists it. Its ${fmtMin(x.why.minutes)} leave your totals; nothing is deleted.`,
      choices: [{ id: 'stop', label: '', cta: 'Stop counting it', request: fixCall(`/entries/${x.why.entry_id}`, { method: 'PATCH', body: { excluded: true } }) }] });
  } else if (act === 'add-play') {
    playthroughSheet(await api(`/games/${gid}`));
  }
}

// ---------------------------------------------------------------------
// One game's checkup
// ---------------------------------------------------------------------
const MARK = { released: 'Released', first_platform: 'First played (platform)', first_yours: 'Your play', first_file: 'First played (file)', first_tracked: 'First session', first_achievement: 'First achievement', tracking_start: 'Vestigo started', last_played: 'Last played' };

export async function gameCheckupPage(view, idStr, stale) {
  const id = Number(idStr);
  const [g, k] = await Promise.all([api(`/games/${id}`), api(`/games/${id}/checkup`)]);
  if (stale()) return;
  const s = k.suggestions;
  const day = (t) => (t ? fmtDate(t, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
  // what to fix: each a sentence, why, and the fix as the first button
  const todo = [];
  const sug = (sev, t, why, acts) => todo.push(`<div class="item tidy-todo" style="align-items:flex-start"><span class="badge ${sev === 'warn' ? 'warn' : 'accent'}">${sev === 'warn' ? 'Check' : 'Suggestion'}</span>
      <div class="grow"><div class="ttl">${t}</div><div class="small muted" style="margin:2px 0 8px">${why}</div><div class="row wrap" style="gap:8px">${acts.map(([l, a, extra = ''], i) => `<button class="btn sm${i ? ' ghost' : ' primary'}" data-act="${a}" ${extra}>${esc(l)}</button>`).join('')}</div></div></div>`);
  for (const f of s.findings) sug('warn', FINDINGS[f.id].title, findingWhy(f.id, f), [...findingActs(f.id, f).map(([l, a]) => [l, a, `data-finding="${f.id}"`]), ['This is right', 'right', `data-finding="${f.id}"`]]);
  for (const f of s.fills) {
    const v = esc(dateWords(f.value));
    sug('accent', `Add a ${FILLS[f.id].what}: ${v}?`, `${esc(fromWords(f))}.${f.sure ? '' : ' Only the month is used: you may have started a little earlier.'}`, [[`Use ${dateWords(f.value)}`, 'fill', `data-fill="${f.id}"`], ['Not this', 'skip-fill', `data-fill="${f.id}"`]]);
  }
  if (s.status) sug('accent', `Set it to ${esc({ completed: 'Completed', playing: 'Playing', backlog: 'Backlog' }[s.status.status] || s.status.status)}?`, `${esc(s.status.why)}. It has no status yet.`, [['Set it', 'status'], ['Not this', 'skip-status']]);
  if (s.still_playing) sug('accent', 'Still playing?', `Marked Playing, ${s.still_playing.last_played_at ? `last played ${ago(s.still_playing.last_played_at)}` : 'with no play in 3 months'}.`, [['Answer', 'still']]);
  const rough = g.entries.filter((e) => e.history && !e.excluded && e.history.confidence === 'low' && !e.history.manual && e.history.mode === 'auto');
  for (const e of rough) sug('warn', `${fmtMin(e.history.minutes, { short: e.history.minutes >= 600 })} on rough dates`, `Played before Vestigo was watching${e.account_name ? ` on ${esc(e.account_name)}` : ''}. ${e.history.window ? `Spread over ${esc(fmtDate(e.history.window[0], { month: 'short', year: 'numeric' }))} – ${esc(fmtDate(e.history.window[1], { month: 'short', year: 'numeric' }))} by a rough guess.` : 'On no date yet.'} The hours are real and always count; only the dates are a guess.`, [['Say when you played', 'when', `data-entry="${e.id}"`], ['The guess is fine', 'confirm', `data-entry="${e.id}"`]]);
  if (s.duplicates.counted_twice) sug('warn', 'Maybe counted twice', 'Two copies may report the same play.', [['Open Duplicates', 'dupes']]);
  for (const p of s.duplicates.merge) sug('warn', 'Maybe the same game twice', `${esc(g.title)} and ${esc(p.other.title)} look like one game.`, [['Open Duplicates', 'dupes']]);
  // what Vestigo knows, each with where it comes from
  const fp = k.first_play;
  const firstText = fp?.sure ? [esc(dateWords(fp.sure.on)), esc(fromWords({ ...fp.sure, at: fp.sure.t }))] : fp?.likely ? [`Likely ${esc(dateWords(fp.likely.on))}`, esc(fromWords({ ...fp.likely, at: fp.likely.t, sure: false }))] : ['Not known', 'No platform says, and it was played before Vestigo'];
  const ach = g.achievements;
  const D = g.dates || {};
  const dateCell = (r) => (D[r]?.on ? esc(dateWords(D[r].on)) : '—');
  const facts = [
    ['Hours', fmtMin(g.minutes), g.entries.length > 1 ? `${g.entries.filter((e) => !e.excluded).length} copies together` : esc(g.entries[0]?.account_name || plat(g.entries[0]?.platform).label || '')],
    ['Tracked by Vestigo', g.summary?.tracked_minutes ? `${fmtMin(g.summary.tracked_minutes)} in ${plural(g.summary.sessions, 'session')}` : 'None yet', g.summary?.tracking_since ? `since ${day(g.summary.tracking_since)}` : ''],
    ['Before Vestigo', g.summary?.baseline_minutes || g.summary?.estimated_minutes ? fmtMin((g.summary.baseline_minutes || 0) + (g.summary.estimated_minutes || 0)) : 'None', 'What the platforms reported when Vestigo started'],
    ['First played', firstText[0], firstText[1]],
    ['Last played', k.last_played_at ? day(k.last_played_at) : 'Not known', ''],
    ['Achievements', ach?.total ? `${ach.unlocked} of ${ach.total}${fp?.first_unlock ? ` · first ${day(fp.first_unlock)}` : ''}` : 'None read', ach?.total ? 'From your platforms' : ''],
    ['Released', k.release ? day(k.release.at) : 'Not known', k.release ? 'Game details' : (k.details ? 'Not matched' : 'Game details are off')],
    ['Status', esc({ unset: 'No status', backlog: 'Backlog', playing: 'Playing', paused: 'On hold', completed: 'Completed (100%)', beaten: 'Beaten', dropped: 'Dropped', wishlist: 'Want to play' }[g.status] || g.status), g.status === 'unset' ? '' : 'You set it'],
    ['Started · Beaten · 100%', `${dateCell('started')} · ${dateCell('beaten')} · ${dateCell('completed')}`, ['started', 'beaten', 'completed'].some((r) => D[r]?.on) ? 'Your dates' : 'No dates yet'],
    ...(g.franchise?.name ? [['Series', `${esc(g.franchise.name)}${g.franchise.position ? ` · ${g.franchise.position} of ${g.franchise.of}` : ''}`, 'Series guide']] : []),
  ];
  const marks = k.marks.filter((x) => MARK[x.key]);
  const lo = marks[0]?.at; const hi = Math.max(Date.now(), marks.at(-1)?.at || 0);
  const pos = (t) => (hi > lo ? ((t - lo) / (hi - lo)) * 100 : 50);
  view.innerHTML = `<div class="page-h"><div><a class="small link tidy-back" href="/librarian/checkup" data-link>${icon('back', 'ic-inline')}Checkup</a></div></div>
    <div class="tidy-gh">${cover(g)}<div class="grow"><h1>${esc(g.title)}</h1><p class="muted">Everything Vestigo knows about this game, where it comes from, and what to fix.</p>
      <div class="row wrap" style="gap:6px">${[...new Set(g.entries.filter((e) => !e.excluded).map((e) => e.platform))].map((p) => `<span class="badge">${platDot(p)} ${esc(plat(p).label)}</span>`).join('')}<span class="badge">${fmtMin(g.minutes)}</span>${todo.length ? `<span class="badge warn">${plural(todo.length, 'thing')} to look at</span>` : '<span class="badge good">All good</span>'}</div></div>
      <a class="btn sm" href="/game/${g.id}" data-link>Open game page</a></div>
    <div class="tidy-gcols">
      <div class="stack">
        <section class="card"><div class="card-h"><h2>What to fix</h2></div>
          <div class="list">${todo.join('') || `<p class="muted row" style="gap:8px">${icon('check', 'ic-inline')}Nothing to fix. Something still wrong? “Fix this game” on its page has every fix.</p>`}</div></section>
        ${marks.length > 1 ? `<section class="card"><div class="card-h"><h2>When it was played</h2><span class="tiny muted">Every clue, oldest first</span></div>
          <ol class="tidy-marks">${marks.map((x) => `<li style="--x:${pos(x.at).toFixed(1)}%"><b>${MARK[x.key]}</b><span>${day(x.at)}</span></li>`).join('')}</ol></section>` : ''}
      </div>
      <section class="card"><div class="card-h"><h2>What Vestigo knows</h2></div>
        <dl class="tidy-facts">${facts.map(([a, b, c]) => `<div><dt>${a}</dt><dd><b>${b}</b>${c ? `<span>${c}</span>` : ''}</dd></div>`).join('')}</dl></section>
    </div>`;
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    try {
      if (b.dataset.finding) { const f = s.findings.find((x) => x.id === b.dataset.finding); return findingAct(f.id, act, f, id); }
      if (act === 'fill' || act === 'skip-fill') {
        const f = s.fills.find((x) => x.id === b.dataset.fill);
        const body = act === 'fill' ? { items: [{ game_id: id, value: f.value }] } : { items: [], skip: [{ game_id: id }] };
        if (act === 'skip-fill') { const res = await api(`/librarian/checks/${f.id}/apply`, { method: 'POST', body }); changeToast(res.change, rerender, 'Won’t suggest it again'); return rerender(); }
        return fixSheet({ title: `${FILLS[f.id].what[0].toUpperCase()}${FILLS[f.id].what.slice(1)}: ${esc(dateWords(f.value))}?`, lead: `${esc(fromWords(f))}. Hours and charts stay the same.`,
          choices: [{ id: 'fill', label: '', cta: `Use ${esc(dateWords(f.value))}`, request: fixCall(`/librarian/checks/${f.id}/apply`, { body }) }] });
      }
      if (act === 'status' || act === 'skip-status') {
        const body = act === 'status' ? { items: [{ game_id: id, status: s.status.status }] } : { items: [], skip: [{ game_id: id, status: s.status.status }] };
        const res = await api('/statuses/suggestions/apply', { method: 'POST', body });
        changeToast(res.change, rerender); return rerender();
      }
      if (act === 'still') return stillPlayingSheet([s.still_playing]);
      if (act === 'when') return whenDialog(Number(b.dataset.entry), { onDone: rerender });
      if (act === 'confirm') { const res = await api(`/entries/${b.dataset.entry}/history`, { method: 'PATCH', body: { confirm: true } }); changeToast(res.change, rerender, 'Kept Vestigo’s guess'); return rerender(); }
      if (act === 'dupes') return navigate('/librarian/duplicates');
    } catch (err) { fail(err); }
    return undefined;
  });
}
