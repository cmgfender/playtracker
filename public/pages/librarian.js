import { backupLabels } from './backups.js';
import { exactPlaytime } from '../playtext.js';
import { api, cover, esc, fail, fmtTime, icon, modal, navigate, plat, plural, rerender, toast, gameIdentity, releaseHint, stillWanted } from '../app.js';
import { expectedGame, changeToast, correction, editPlayHours, playLabels, playSource as source, fixCall, fixSheet, gamePickInput, stillPlayingSheet } from './fix.js';
import { openFix } from './game.js';
import { addPlaySteps } from './addplay.js';
import { BRAND } from '../brand.js';

export const reviewArt = `<svg class="lr-art" viewBox="0 0 254 156" aria-hidden="true">
  <defs><linearGradient id="lr-book" x2="1" y2="1"><stop stop-color="#b8aaff"/><stop offset="1" stop-color="#674ae1"/></linearGradient></defs>
  <g transform="translate(26,6)" stroke-linejoin="round">
    <ellipse cx="108" cy="128" rx="94" ry="10" fill="#191639" opacity=".35"/>
    <path d="M21 98L114 72L179 94V110L85 137L21 116Z" fill="#5444bd"/>
    <path d="M85 122L179 94V108L85 135" fill="#c4bdfa"/>
    <path d="M21 98L114 72L179 94L85 122Z" fill="#9382f6"/>
    <path d="M32 73L120 50L184 72V86L96 112L32 91Z" fill="#207998"/>
    <path d="M96 99L184 72V85L96 110" fill="#cdf4f5"/>
    <path d="M32 73L120 50L184 72L96 99Z" fill="#4fcade"/>
    <path d="M18 50L108 26L176 49V64L86 89L18 67Z" fill="#7354ec"/>
    <path d="M86 74L176 49V62L86 87" fill="#ddd9ff"/>
    <path d="M18 50L108 26L176 49L86 74Z" fill="url(#lr-book)"/>
    <path d="M49 54L97 41M62 58L91 50" stroke="white" opacity=".72" stroke-width="3"/>
    <path d="M101 77L115 73V94L108 90L101 98" fill="#ffac65"/>
    <g stroke-linecap="round"><path d="M166 64L204 105" stroke="#302957" stroke-width="16"/><path d="M169 67L203 104" stroke="#9480f1" stroke-width="10"/>
    <circle cx="146" cy="44" r="32" fill="#262856" stroke="#c3baff" stroke-width="7"/>
    <path d="M131 44L142 55L162 32" fill="none" stroke="#68e2d8" stroke-width="6"/></g>
    <path d="M47 7L50 18L61 21L50 24L47 35L44 24L33 21L44 18ZM202 34L205 43L214 46L205 49L202 58L199 49L190 46L199 43Z" fill="#ffe3a2"/>
  </g></svg>`;

const describe = x => x.action.type === 'merge' ? `Merge ${esc(x.other)} into ${esc(x.title)}` :
  `Stop counting ${source(x.copies.find(e => e.id === x.action.entry))} · ${exactPlaytime(x.action.expected)} in ${esc(x.title)}`;

export { correction } from './fix.js';

// The longer source can include play that predates the tracker. Never
// choose on the user's behalf, including via a multi-game correction.
const differentTotals = item => item.copies?.some(e => e.playtime_min !== item.copies[0].playtime_min);

// An overlap compares two copies. A third copy or a manual entry still counts.
const otherTime = x => x.copies && x.game_minutes > x.copies.reduce((t,e) => t + e.playtime_min, 0);
export function review(items) {
  const [first] = items;
  if (items.length === 1 && first.copies) {
    const label = copy => {
      const same = first.copies.filter(e => source(e) === source(copy));
      return source(copy) + (same.length > 1 ? ' · Copy ' + (same.indexOf(copy) + 1) : '');
    };
    const choices = first.copies.map(e => {
      const keep = first.copies.find(other => other.id !== e.id);
      return correction(() => [{ ...first.action, entry: e.id, expected: e.playtime_min }], 'Count once', {
        id: 'skip' + e.id, label: 'Keep ' + label(keep) + ' · ' + exactPlaytime(keep.playtime_min),
        desc: 'Leave ' + label(e) + ' out of totals. ' +
          (otherTime(first) ? exactPlaytime(first.game_minutes - e.playtime_min) + ' will still count for this game. ' : '') + (e.imported ? 'Both copies stay in your library.' : 'Future time from this account for this game won’t count either.'),
      });
    });
    const choose = differentTotals(first) || otherTime(first);
    const tip = otherTime(first) ? 'Choose which copy to count. Other playtime stays in your total. '
      : choose ? 'The totals differ. Choose which one to count. ' : '';
    return fixSheet({ title: 'Is this the same play?', lead: `<b>${esc(first.title)}</b> · ${esc(first.why)}. ${tip}If these were separate plays, cancel to keep both totals.`, choices, pick: choose ? null : 'skip' + first.action.entry });
  }
  const lead = items.map(x => `<strong>${describe(x)}</strong><br>${esc(x.why)}${x.copies ? '<br>' + x.copies.map(e => source(e) + ' · ' + exactPlaytime(e.playtime_min)).join(' / ') : ''}`).join('<br><br>');
  fixSheet({ title: items.length > 1 ? 'Review selected fixes' : 'Review correction', lead,
    choices: [correction(() => items.map(x => x.action), items.length > 1 ? 'Apply together' : items[0].action.type === 'merge' ? 'Merge games' : 'Stop counting copy')] });
}

export async function tools(id, issue, stale = () => false) {
  const wanted = stillWanted();
  const [g, ledger] = await Promise.all([api('/games/' + id), api('/librarian/hours/' + id)]);
  if (stale() || !wanted()) return;
  const en = g.entries.find(e => e.id === issue?.entry);
  if (issue?.launch) return navigate('/librarian/checkup/game/'+id);
  if (issue?.idle && g.still_playing) return stillPlayingSheet([g.still_playing]);
  if (issue?.date) return navigate(`/sessions?from=${issue.date}&to=${issue.date}`);
  if (issue?.typed && g.same_play_questions?.some(q => q.playthrough_id === issue.typed && q.entry_id === issue.entry)) {
    return openFix(g, `samept:${issue.typed}:${issue.entry}`);
  }
  if (en && issue.group === 'Hours' && en.same_play) return openFix(g, 'same:' + en.id);
  if (en?.history?.minutes && issue.group === 'Dates') return openFix(g, 'hist:' + en.id);
  const actions = [];
  const button = (label, fn) => `<button class="btn sm" data-tool="${actions.push(fn) - 1}">${label}</button>`;
  const fix = what => () => openFix(g, what);
  const merge = () => {
    const pick = gamePickInput('merge', { exclude: [id] });
    return fixSheet({ title: 'Merge into ' + esc(g.title) + '?', lead: 'Choose another game to move its copies, hours and sessions here.',
      choices: [correction(el => [{ type: 'merge', game: id, expected_game: expectedGame(g), source: pick.picked(el), expected_source: pick.expected() }], 'Merge games', pick)] });
  };
  const copyLabel=playLabels(g);
  const split = e => () => fixSheet({ onRefresh:rerender, title: 'Separate this release?', lead: esc(e.title) + ' · ' + copyLabel(e),
    choices: [correction(() => [{ type: 'split', game: id, expected_game: expectedGame(g), expected_copy:e.copy_version, entry: e.id,
      review: issue?.split?.some(copy=>copy.id===e.id) ? issue.review : undefined }], 'Separate release')] });
  const platform = e => () => fixSheet({ onRefresh:rerender, title: 'Correct platform', lead: copyLabel(e), choices: [{ id: 'platform', cta: 'Set platform',
    input: '<label>Played on<input class="input" placeholder="PS2" id="lr-console"></label>',
    ready: el => !!el.querySelector('#lr-console').value.trim(),
    request: (dry, el) => fixCall('/entries/' + e.id, { method: 'PATCH', body: { expected_game: expectedGame(g), expected_copy:e.copy_version, played_on: el.querySelector('#lr-console').value } })(dry) }] });
  const afterEnding = e => () => {
    const kept = !!e.meta?.kept_playing;
    const action = kept ? 'Remove this detail' : 'Save this detail';
    return fixSheet({onRefresh:rerender,title:kept ? 'Remove “kept playing”?' : 'Played after the ending?',
      lead:esc(g.title)+' · '+copyLabel(e),
      choices:[{id:'after',cta:action,preview:()=>`<p>${kept?'Remove the note about playing after the ending.':'Remember that you beat it and kept playing.'} Your finish date, status and hours stay the same.</p>`,
        request:fixCall('/entries/'+e.id,{method:'PATCH',body:{expected_game:expectedGame(g), expected_copy:e.copy_version, kept_playing:!kept}})}]});
  };
  const manualPlays=g.entries.filter(e=>e.kind==='playthrough' && !e.excluded);
  const noTime = !ledger.total && manualPlays.length;
  const progress = manualPlays.some(e=>e.meta?.kept_playing) ? 'Beat it and kept playing' : ({beaten:'Beaten',completed:'100% complete',paused:'Taking a break',dropped:'Stopped playing',playing:'Still playing'})[g.status] || 'Played';
  modal({ title: esc(g.title), body: `<div class="lr-tools">${releaseHint(g) ? `<p class="edition-hint">${esc(gameIdentity(g))}</p>` : ''}${noTime ? `<p>${progress} · Hours unknown</p>` : explainHours(ledger)}
    ${issue ? `<p>${esc(issue.why)}</p>` : ''}
    <h3>What would you like to change?</h3>
    <div class="lr-intent">
      ${button('Add a time I played', () => addPlaySteps(g))}
      ${button('When I started or finished', fix('dates'))}
      ${button('Edit a play session', () => navigate('/sessions?game_id=' + id))}
      ${button('View game', () => navigate('/game/' + id))}
    </div>
    ${g.entries.map(e => `<section aria-labelledby="lr-copy-${e.id}"><h3 id="lr-copy-${e.id}">${copyLabel(e)} · ${e.kind==='playthrough' && !e.playtime_min ? 'Hours unknown' : exactPlaytime(e.playtime_min)}${e.excluded ? ' · Not counted' : ''}</h3>
      ${e.title !== g.title ? `<p class="muted">${esc(e.title)}</p>` : ''}
      <div class="lr-intent">
        ${button(!e.playtime_min && e.kind==='playthrough' ? 'Add hours' : 'Correct hours', () => editPlayHours(g, e, false))}
        ${e.kind==='playthrough' && !e.excluded && (e.meta?.kept_playing || ['beaten','completed'].includes(g.status)) ?
          button(e.meta?.kept_playing ? 'Remove “kept playing”' : 'I kept playing after I beat it',afterEnding(e)) : ''}
        ${e.year_options ? button(e.year_options.year ? 'Change year' : 'Add year',fix('year:'+e.id)) : ''}
        ${e.history?.minutes && (!e.year_options || e.history.manual || e.history.window) ? button('Change play dates', fix('hist:' + e.id)) : ''}
        ${e.platform === 'manual' || e.kind === 'playthrough' ? button('Change system', platform(e)) : ''}
        ${e.baseline_min && !e.excluded ? button('Move play to another game', () => editPlayHours(g, e, true)) : ''}
      </div>
      <details><summary>How these hours count</summary>
        <p>${exactPlaytime(e.playtime_min - (e.baseline_min || 0))} in sessions · ${exactPlaytime(e.baseline_min || 0)} from earlier play${e.adjustment_min ? ` · Saved correction ${e.adjustment_min > 0 ? '+' : '−'}${exactPlaytime(Math.abs(e.adjustment_min))}` : ''}</p>
        ${button('Change what counts', fix('copy:' + e.id))}
      </details>
      ${g.entries.length > 1 ? button('Make this a separate game', split(e)) : ''}</section>`).join('')}
    <section><h3>Wrong game or two copies?</h3><div class="lr-intent">
      ${button('Find the right game details', fix('igdb'))}
      ${button('Combine two games', merge)}</div></section></div>`,
    onMount(el, close) {
      el.addEventListener('click', async ev => {
        const b = ev.target.closest('[data-tool]');
        if (!b) return;
        close();
        try { await actions[b.dataset.tool](); } catch (err) { fail(err); }
      });
    } });
}

export async function libraryReview(view, stale) {
  const { checked, hidden = 0, issues, ledger, scanned_at, repairs, igdb = true } = await api('/librarian');
  const key = 'vestigo.librarian.review';
  let seen = null;
  try { const saved = JSON.parse(localStorage.getItem(key)); if (Array.isArray(saved)) seen = new Set(saved); } catch { /* storage unavailable */ }
  const fresh = x => seen && x.state === 'open' && !seen.has(x.id);
  const newCount = () => issues.filter(fresh).length;
  if (stale()) return;
  // Estimates without a date conflict can wait alongside missing details.
  const bucket = x => x.state === 'open' && (x.group === 'Details' || x.optional_date) ? 'details' : x.state;
  const count = key => issues.filter(x => bucket(x) === key).length;
  let state = count('open') || !count('details') ? 'open' : 'details', group = 'All', limit = 30, seq = 0;
  const selected = new Set();
  function heading() {
    const details = count('details');
    const hours = issues.filter(x => bucket(x) === 'open' && x.group === 'Hours').length;
    const optionalDates = issues.some(x => bucket(x) === 'details' && x.optional_date);
    const priority = count('open');
    if (!checked && hidden) return `${reviewArt}<div><h2>All your games are hidden</h2>
      <p>Hidden games stay out of suggestions. Their playtime still counts unless you exclude it.</p>
      <a class="btn sm" href="/library?hidden=only" data-link>View hidden games</a></div>`;
    return `${reviewArt}<div><strong>${icon('check')} ${checked.toLocaleString()} game${checked === 1 ? '' : 's'} checked</strong>
      <h2>${!checked ? 'Your first review' : priority ? priority.toLocaleString() + (priority === 1 ? ' item' : ' items') + ' to review' : 'All caught up'}</h2>
      <p>${!checked ? 'Add a game or connect a library to get suggestions.'
        : optionalDates ? 'Hours with uncertain dates already count. Add dates and details under Optional whenever you like.'
        : (details ? plural(details,'optional detail') + ' · ' : '') + 'Preview changes before saving.'}</p>
      ${hours ? `<button class="btn primary sm" id="lr-check-hours">Check hours (${hours.toLocaleString()})${icon('chevR','ic-16')}</button>` : ''}</div>`;
  }
  view.innerHTML = `<div class="page-h"><h1>Check hours</h1><a class="btn sm" href="/librarian/fixes" data-link>${icon('history')}Recent fixes</a></div>
    ${repairs ? `<section class="card"><strong>Review earlier transfer totals</strong><p>An older undo changed your lifetime hours. Check the recorded totals before making a correction.</p><a class="btn" data-link href="/librarian/fixes?review=transfers">Review transfers (${repairs})</a></section>` : ''}
    <section class="lr-hero">${heading()}</section>
    <div class="lr-grid"><section><div class="search lr-filter">${icon('search')}<input type="search" class="input" id="lr-filter" placeholder="Filter suggestions" aria-label="Filter suggestions by game, platform or reason"></div><div id="lr-tabs"></div><div id="lr-list"></div></section>
    <div class="lr-side"><details class="card lr-aside"${matchMedia('(min-width:851px)').matches ? ' open' : ''}><summary>${icon('search')}Fix a game${icon('chevR')}</summary><p class="muted small">Adjust hours, move play between releases or fill in missing history.</p>
      <div class="search">${icon('search')}<input class="input" type="search" id="lr-search" placeholder="Find a game to fix" aria-label="Find a game"></div>
      <div class="list" id="lr-results" aria-live="polite"></div>
      <div class="lr-shortcuts"><a href="/librarian/dates" data-link>${icon('history')}Date old games</a><a href="/librarian/duplicates" data-link>${icon('merge')}Compare copies</a><a href="/sessions" data-link>${icon('clock')}Edit sessions</a></div></details>
    <div class="lr-health">
      ${explainHours(ledger, hidden)}
      <div class="lr-actions">
      <button class="btn sm" id="lr-new">New since review</button>
      <button class="btn sm" id="lr-mark" title="Remember this scan on this device">Mark scan reviewed</button>
      <button class="btn sm" id="lr-points">${icon('history')}Restore points</button></div>
      <span class="muted small">Checked ${esc(fmtTime(scanned_at))} · Review markers stay on this device.</span></div></div></div>`;
  const q = s => view.querySelector(s);
  const index = new Map(issues.map((x,i) => [x,i]));
  // Build the text once per scan, including the account names shown on copies.
  const searchText = issues.map(x => {
    const names = e => [e.title, e.account_name, e.platform, e.platform && plat(e.platform).label];
    return [x.other,x.why,x.group,x.evidence,...names(x),...(x.copies || []).flatMap(names),
      ...(x.split || []).flatMap(names)].join(' ').toLowerCase();
  });
  function draw() {
    if (state === 'new' && !newCount()) state = 'open';
    const rows = issues.filter(x => state === 'new' ? fresh(x) : bucket(x) === state);
    const groups = ['All', ...new Set(rows.map(x => x.group))];
    q('#lr-new').textContent = 'New since review · ' + newCount();
    q('#lr-new').disabled = !newCount();
    q('#lr-new').hidden = !newCount();
    q('#lr-new').setAttribute('aria-pressed', String(state === 'new'));
    if (!groups.includes(group)) group = 'All';
    const term = q('#lr-filter').value.trim().toLowerCase();
    const matches = x => !term || searchText[index.get(x)].includes(term);
    const matched = rows.filter(matches);
    const filtered = matched.filter(x => group === 'All' || x.group === group);
    const totals = new Map();
    for (const x of issues) if (matches(x)) totals.set(bucket(x), (totals.get(bucket(x)) || 0) + 1);
    q('#lr-tabs').innerHTML = `<div class="lr-states">${[['open','Review'],['details','Optional'],['later','Later'],['kept','Kept']].map(([key,label]) => `<button data-state="${key}" aria-pressed="${key === state}">${label} <span>${(totals.get(key) || 0).toLocaleString()}</span></button>`).join('')}</div>
      ${groups.length > 2 ? `<div class="lr-groups">${groups.map(k => `<button data-group="${k}" aria-pressed="${group === k}">${k} ${(k === 'All' ? matched.length : matched.filter(x => x.group === k).length).toLocaleString()}</button>`).join('')}</div>` : ''}
      ${selected.size ? `<button class="btn primary" id="lr-batch">Review selected (${selected.size})</button>` : ''}`;
    // Without IGDB, missing covers and release dates can only be typed by hand: say how to fill them all at once.
    const hint = state === 'details' && !igdb && filtered.some(x => x.group === 'Details') ? `<p class="card lr-hint">${icon('info')}<span>Connect <a class="link" href="/settings#metadata" data-link>Game details</a> to fill in covers, release dates and database matches for every game at once.</span></p>` : '';
    q('#lr-list').innerHTML = hint + filtered.slice(0,limit).map(x => `<article class="lr-item card" data-row="${index.get(x)}">
      <a href="/game/${x.game}" data-link aria-label="${esc(x.title)}">${cover(x)}</a>
      <div class="grow"><div class="lr-tag">${fresh(x) ? 'New · ' : ''}${x.group}${x.evidence ? ' · ' + esc(x.evidence) : ''}${x.platform ? ' · ' + esc(x.platform) : ''}</div>
        <h3><button data-game="${x.game}">${esc(x.title)}${x.other ? ' / ' + esc(x.other) : ''}</button></h3>
        <p>${esc(x.why)}</p>
        ${x.copies ? `<div class="lr-sources">${x.copies.map(e => `<span>${source(e)} <b>${exactPlaytime(e.playtime_min)}</b></span>`).join('')}</div>` : ''}
        <div class="lr-actions" role="group" aria-label="${esc([x.title,x.group,x.platform].filter(Boolean).join(', '))}">${x.action && x.state !== 'open' ? '' : '<button class="btn sm primary" data-review>Review</button>'}
          ${x.state === 'open' ? '<button class="btn sm ghost" data-decide="later" title="Review in seven days">Later</button><button class="btn sm ghost" data-decide="kept">Keep as is</button>' : '<button class="btn sm ghost" data-decide="open">Reopen</button>'}</div></div>
      ${x.action && x.state === 'open' && !differentTotals(x) && !otherTime(x) ? `<input type="checkbox" aria-label="Select ${esc(x.title)}" ${selected.has(x) ? 'checked' : ''}>` : ''}</article>`).join('') +
      (filtered.length > limit ? '<button class="btn" id="lr-more">Show more</button>' : '') +
      (!filtered.length ? `<p class="card lr-empty">${term ? 'No matches in this view. Try another tab or clear the search.' : state === 'details' ? 'No optional dates or details to add.' : state === 'later' ? 'Items you defer return to the queue after seven days.' : state === 'kept' ? 'Suggestions you keep as is will appear here.' : !checked ? (hidden ? 'Unhide a game in Library to get suggestions for it.' : 'Suggestions will appear here when you add games.') : count('details') ? 'Your review is complete. Open Optional to add dates or details.' : 'Your review is complete. Use Fix a game for manual changes.'}</p>` : '');
  }
  q('#lr-check-hours')?.addEventListener('click', () => {
    state = 'open';
    group = 'Hours';
    q('#lr-filter').value = '';
    selected.clear();
    limit = 30;
    draw();
    const button = q('[data-group=Hours]') || q('[data-state=open]');
    button.focus({ preventScroll:true });
    button.scrollIntoView({ block:'center' });
  });
  q('#lr-filter').oninput = () => { selected.clear(); limit = 30; draw(); };
  draw();
  let timer;
  q('#lr-search').oninput = ev => {
    const term = ev.target.value.trim();
    const token = ++seq;
    clearTimeout(timer);
    q('#lr-results').innerHTML = '';
    if (!term) return;
    timer = setTimeout(async () => {
      try {
        const r = await api('/games?hidden=all&limit=10&sort=match&identify=true&close=true&q=' + encodeURIComponent(term));
        if (token === seq && !stale()) q('#lr-results').innerHTML = (r.close ? '<p class="small muted">No exact match. Close names:</p>' : '') + r.items.map(g => `<button class="item" data-game="${g.id}">${cover(g)}<span class="grow edition-option"><b>${esc(g.title)}</b><span class="sub">${esc(gameIdentity(g))}</span></span></button>`).join('') || '<p>No games found</p>';
      } catch (err) { fail(err); }
    }, 180);
  };
  view.addEventListener('click', async ev => {
    const b = ev.target.closest('button,input[type=checkbox]');
    if (!b) return;
    const d = b.dataset;
    const x = issues[b.closest('[data-row]')?.dataset.row];
    try {
      if (b.id === 'lr-points') return await restorePoints();
      if (b.id === 'lr-mark') {
        const ids = issues.filter(x => x.state === 'open').map(x => x.id);
        localStorage.setItem(key,JSON.stringify(ids));
        seen = new Set(ids);
        if (state === 'new') { state = 'open'; group = 'All'; selected.clear(); }
        toast('Review saved on this device');
        return draw();
      }
      if (b.id === 'lr-new') {
        state = state === 'new' ? 'open' : 'new';
        group = 'All';
        limit = 30;
        selected.clear();
        return draw();
      }
      if (d.game) return await tools(Number(d.game));
      if (b.id === 'lr-batch') return review([...selected]);
      if (d.state || d.group) {
        state = d.state || state;
        group = d.group || 'All';
        limit = 30;
        selected.clear();
      } else if (b.id === 'lr-more') limit += 30;
      else if (!x) return;
      else if (b.type === 'checkbox') {
        if (!b.checked) selected.delete(x);
        else if (selected.size >= 50 || [...selected].some(y => [y.game, y.action.source].some(id => id && (id === x.game || id === x.action.source)))) {
          b.checked = false;
          return toast('Choose up to 50 independent fixes. Review each game once.');
        } else selected.add(x);
      } else if ('review' in d) return x.action ? review([x]) : await tools(x.game, x);
      else if (d.decide) {
        b.disabled = true;
        const r = await api('/librarian/decision', { method: 'POST', body: { id:x.id, state:d.decide, expected_state:x.state, review:x.review } });
        x.state = d.decide;
        selected.delete(x);
        changeToast(r.change, rerender, x.state === 'later' ? 'Deferred for seven days' : null);
        if (stale()) return; // (saved, and this page was left meanwhile)
        q('.lr-hero').innerHTML = heading();
      }
      const previous = b.closest('[data-row]');
      const position = previous ? [...q('#lr-list').querySelectorAll('[data-row]')].indexOf(previous) : -1;
      draw();
      // Rebuilding the queue removes the focused button. Continue where the person was.
      if (d.state || d.group) {
        q(d.state ? '[data-state][aria-pressed=true]' : '[data-group][aria-pressed=true]')?.focus({preventScroll:true});
      } else if (d.decide || b.type === 'checkbox') {
        const items = view.querySelectorAll('#lr-list [data-row]');
        const target = items[Math.min(position,items.length-1)];
        (target?.querySelector(d.decide ? '[data-review]' : 'input[type=checkbox]') || q('.lr-states [aria-pressed=true]') || q('#lr-new'))?.focus({preventScroll:true});
      }
    } catch (err) {
      b.disabled = false;
      fail(err);
      if (err.status === 409 && !stale()) rerender();
    }
  });
  if (new URLSearchParams(location.search).has('restore')) {
    history.replaceState(history.state,'','/librarian/review');
    await restorePoints().catch(fail);
  }
  const game = Number(new URLSearchParams(location.search).get('game'));
  if (game) {
    history.replaceState(history.state, '', '/librarian/review');
    await tools(game).catch(fail);
  }
}

// A saved correction is already reflected in the minutes below. Never add it twice.
function explainHours(h, hidden = 0) {
  const row = (label, minutes) => `<div class="lr-line"><span>${label}</span><b>${exactPlaytime(minutes)}</b></div>`;
  return `<details class="lr-explain"><summary>Explain my hours · ${exactPlaytime(h.total)}</summary>
    ${row('Recorded sessions', h.recorded)}${row('Dated history', h.dated)}${row('Undated history', h.undated)}
    ${hidden ? '<p class="muted small">Hidden games keep their hours in your lifetime total.</p>' : ''}
    ${h.undated ? '<p class="muted small">Undated hours already count toward lifetime play. Only add dates if you know them.</p>' : ''}
    ${h.excluded ? row('Excluded from totals',h.excluded) : ''}
    ${row('In all-time charts',h.charted)}
    <p class="muted small">Charts use play with dates. ${h.include ? 'Dated history is included.' : 'Your settings hide dated history.'} Shorter ranges only include play within their dates.</p>
    ${h.chart_difference ? `<p role="alert">The chart differs from the dated records by ${exactPlaytime(Math.abs(h.chart_difference))}. Compare dates before editing.</p>` : ''}
    ${h.difference ? `<p role="alert">The records differ by ${exactPlaytime(Math.abs(h.difference))}. Check the source sessions before changing hours.</p>` : ''}</details>`;
}

// Use the server preview, including changes that leave all totals equal.
function restoreComparison(file, preview, selected) {
  const {before, after, games} = preview;
  const label = {
    sessions:'Playtime records', achievements:'Achievements', dismissed_duplicates:'Review decisions',
    entries:'Game copies', game_meta:'Game details', game_tags:'Tag groups', snapshots:'Playtime snapshots',
    suggest_feedback:'Suggestion feedback', minutes:'Playtime', norm_title:'Title', updated_at:'Last updated',
    created_at:'Date added', cover_url:'Cover', merge_locked:'Merge preference',
  };
  const fields = names => [...new Set(names.map(k => label[k] || k.replaceAll('_',' ')))].join(', ');
  const records = Object.entries(games.recordsChanged || {}).filter(([,n]) => n);
  const row = (title, key) => {
    const value = data => key === 'minutes' ? exactPlaytime(data.minutes) : data[key].toLocaleString();
    return `<tr><th scope="row">${title}</th><td>${value(before)}</td><td><b>${value(after)}</b></td></tr>`;
  };
  const game = g => g ? esc(g.title) + ' · ' + exactPlaytime(g.minutes) : 'Not in library';
  const examples = games.examples.map(x => `<div class="lr-example">
      <div>Now · ${game(x.before)}</div><div>After · ${game(x.after)}</div>
      ${x.fields?.length ? '<div class="muted">' + esc(fields(x.fields)) + '</div>' : ''}</div>`);
  return `<section class="lr-restore-preview">
    <div class="bk-picked">
      ${selected.html}
    </div>
    ${preview.upgraded ? `<p>This backup is from an older version of ${BRAND.name}. We updated a temporary copy for comparison. The original backup stays unchanged.</p>` : ''}
    <table aria-label="Library comparison"><thead><tr><th scope="col">Library</th><th scope="col">Now</th><th scope="col">After restore</th></tr></thead>
      <tbody>${row('Games','games')}${row('Play sessions','sessions')}${row('Playtime','minutes')}</tbody></table>
    <p><b>${games.added} added · ${games.removed} removed · ${games.modified} changed</b></p>
    <details><summary class="link">View changes and saved file</summary>
      ${records.length ? '<h4>Records that change</h4>' : ''}
      ${records.map(([k,n]) => `<div class="lr-line"><span>${esc(fields([k]))}</span><b>${n}</b></div>`).join('')}
      ${games.recordsChanged?.sessions ? '<p class="small muted">Playtime records include imported hours and estimates as well as play sessions.</p>' : ''}
      ${examples.length ? '<h4>Examples</h4>' + examples.join('') : ''}
      <p class="small muted">${esc(file.name)}</p>
    </details>
    <div class="lr-restore-notice"><b>Recent fixes and current activity will be cleared.</b>
      <p>This replaces your games, copies, details, tags, sessions, snapshots, achievements and review decisions.</p>
      <p>Accounts, sign-ins and settings stay. ${BRAND.name} saves a safety copy first.</p></div>
    <label class="lr-confirm"><input type="checkbox" id="lr-understand">Replace my current library records</label>
  </section>`;
}

async function restorePoints(notice = '') {
  const wanted = stillWanted();
  const list = await api('/backups');
  if (!wanted()) return;
  if (!list.dir) return toast('Recovery requires a library saved on disk.');
  if (!list.can_download) return toast(`Sign in or open ${BRAND.name} on the server to restore a library.`);
  const files = list.files;
  const labels = backupLabels(files);
  // A dismissed sheet can stay connected until its exit animation finishes.
  let dismissed = false;
  modal({ title:'Restore points', onClose() { dismissed = true; }, body:`<div class="bk-intro">
    ${notice ? `<p class="bk-notice" role="alert">${esc(notice)}</p>` : ''}
    <p>${files.length ? 'Compare a saved copy with your library. Previewing won’t change anything.' : 'No saved copies yet. Save your library now so you can return to it later.'}</p>
    <button class="btn sm" id="lr-save-copy">${icon('plus')}Save a copy now</button></div>
    ${files.map((f,i) => `<div class="lr-line bk-row" data-kind="${esc(f.kind)}">
      ${labels[i].html}
      <button class="btn sm" data-preview="${i}" aria-label="Preview ${esc(labels[i].text)}">Preview${icon('chevR','ic-16')}</button></div>`).join('')}`,
    onMount(el,close) {
      const active = () => !dismissed && el.isConnected;
      const actions = '#lr-save-copy,[data-preview]';
      const busy = waiting => {
        if (waiting) el.setAttribute('aria-busy','true');
        else el.removeAttribute('aria-busy');
        for (const button of el.querySelectorAll(actions)) button.disabled = waiting;
      };
      el.addEventListener('click', async ev => {
        const b = ev.target.closest(actions);
        if (!b || !active() || el.getAttribute('aria-busy')) return;
        busy(true);
        try {
          if (b.id === 'lr-save-copy') {
            await api('/backups',{method:'POST'});
            if (active()) { close(); await restorePoints(); }
            return;
          }
          const file = files[Number(b.dataset.preview)];
          const path = '/backups/' + encodeURIComponent(file.name) + '/restore';
          const guard = file.read_version ? 'if_version=' + encodeURIComponent(file.read_version) : '';
          const p = await api(path + '?dry_run=true' + (guard ? '&' + guard : ''),{method:'POST',body:{}});
          if (!active()) return;
          close();
          modal({title:'Restore this library?', body:restoreComparison(file,p,labels[Number(b.dataset.preview)]),
            foot:'<button class="btn" data-close>Cancel</button><button class="btn danger solid" id="lr-restore" disabled>Restore library</button>',
            onMount(sheet, done) {
              const go = sheet.querySelector('#lr-restore');
              const check = sheet.querySelector('#lr-understand');
              check.onchange = () => { go.disabled = !check.checked; };
              go.onclick = async () => {
                go.disabled = true;
                check.disabled = true;
                try {
                  const r = await api(path + (guard ? '?' + guard : ''),{method:'POST',body:{token:p.token}});
                  done();
                  try { localStorage.removeItem('vestigo.librarian.review'); } catch { /* storage unavailable */ }
                  toast('Library restored. Safety copy saved as ' + r.safety);
                  rerender();
                } catch (err) { done(); fail(err); }
              };
            } });
        } catch (err) {
          if (b.hasAttribute('data-preview') && !active()) return;
          if (b.hasAttribute('data-preview') && [404,409].includes(err.status)) {
            close();
            const message = err.status===404 ? 'This copy is no longer available. Choose a different backup.' : err.message;
            try { return await restorePoints(message); } catch (reload) { return fail(reload); }
          }
          fail(err);
        } finally { if (active()) busy(false); }
      });
    } });
}

