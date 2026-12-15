import { exactPlaytime } from '../playtext.js';
import { api, cover, esc, fail, fmtDate, fmtTime, icon, modal, navigate, plat, rerender, toast } from '../app.js';
import { changeToast, effectHtml, fixCall, fixSheet, gamePickInput, stillPlayingSheet } from './fix.js';
import { openFix } from './game.js';
import { addPlaySteps } from './addplay.js';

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

const source = e => esc(e.account_name || e.meta?.played_on || e.platform_label || plat(e.platform).label);
const describe = x => x.action.type === 'merge' ? `Merge ${esc(x.other)} into ${esc(x.title)}` :
  `Stop counting ${source(x.copies.find(e => e.id === x.action.entry))} · ${exactPlaytime(x.action.expected)} in ${esc(x.title)}`;

// Only the response actually displayed by fixSheet may authorize a save.
export function correction(build, cta, fields = {}) {
  let preview;
  return { id: 'correct', cta, ...fields,
    preview(p) {
      preview = p;
      return effectHtml(p.effect, p.kind);
    },
    request(dry, el) {
      const actions = build(el);
      if (dry) return api('/librarian/apply?dry_run=true', { method: 'POST', body: { actions } })
        .then(r => ({ ...r, actions }));
      if (!preview?.version || JSON.stringify(actions) !== JSON.stringify(preview.actions)) throw new Error('Review the latest totals first.');
      return api('/librarian/apply', { method: 'POST', body: { actions, version: preview.version } });
    },
  };
}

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
        desc: 'Leave ' + label(e) + ' out of totals. Both copies stay in your library.',
      });
    });
    return fixSheet({ title: 'Is this the same play?', lead: `<b>${esc(first.title)}</b> · ${esc(first.why)}. If these were separate plays, cancel to keep both totals.`, choices, pick: 'skip' + first.action.entry });
  }
  const lead = items.map(x => `<strong>${describe(x)}</strong><br>${esc(x.why)}${x.copies ? '<br>' + x.copies.map(e => source(e) + ' · ' + exactPlaytime(e.playtime_min)).join(' / ') : ''}`).join('<br><br>');
  fixSheet({ title: items.length > 1 ? 'Review selected fixes' : 'Review correction', lead,
    choices: [correction(() => items.map(x => x.action), items.length > 1 ? 'Apply together' : items[0].action.type === 'merge' ? 'Merge games' : 'Stop counting copy')] });
}

function hours(g, e, move) {
  const pick = move ? gamePickInput('destination', { exclude: [g.id] }) : {};
  const minutes = el => Math.round(Number(el.querySelector('#lr-hours').value) * 60) + Number(el.querySelector('#lr-min').value);
  const value = move ? e.baseline_min : e.playtime_min;
  const unknown = !move && !value && e.kind==='playthrough';
  const input = `<div class="lr-fields"><label>Hours<input class="input" id="lr-hours" type="number" min="0" required value="${Math.floor(value / 60)}"></label>
    <label>Minutes<input class="input" id="lr-min" type="number" min="0" max="59" required value="${value % 60}"></label></div>
    ${move ? `<div class="lr-fields"><label>Platform<input class="input" id="lr-platform" required value="${esc(e.meta?.played_on || e.platform_label || e.platform)}"></label><label>Year (optional)<input class="input" id="lr-year" type="number" min="1950"></label></div>Move to${pick.input}` : ''}`;
  const build = el => [{ type: move ? 'transfer' : 'hours', entry: e.id, game: g.id, expected: e.playtime_min, minutes: minutes(el),
    ...(move ? { target: pick.picked(el), platform: el.querySelector('#lr-platform').value, year: Number(el.querySelector('#lr-year').value) || undefined } : {}) }];
  fixSheet({ title: move ? 'Move earlier play' : unknown ? 'How long did you play?' : 'Correct total time',
    lead: `<b>${esc(g.title)} · ${source(e)}</b><br>` + (move ? `Move up to ${exactPlaytime(value)} to another release. Recorded sessions stay here.` :
      unknown ? 'Enter your total time, including any play after the ending. No date needed.' :
      `Currently ${exactPlaytime(value)}. Enter the total you want. New play adds to it. Your recorded sessions stay as they are.`),
    choices: [correction(build, move ? 'Move play' : 'Save time', { input, mount: pick.mount,
      ready: el => [...el.querySelectorAll('.lr-fields input')].every(i => i.validity.valid) && (move ? pick.ready(el) && minutes(el) > 0 && minutes(el) <= value : minutes(el) !== value),
      waiting: move ? 'Choose a destination and up to ' + exactPlaytime(value) + '.' : 'Enter a new total to compare.' })] });
}

export async function tools(id, issue, stale = () => false) {
  const [g, ledger] = await Promise.all([api('/games/' + id), api('/librarian/hours/' + id)]);
  if (stale()) return;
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
      choices: [correction(el => [{ type: 'merge', game: id, source: pick.picked(el) }], 'Merge games', pick)] });
  };
  const split = e => () => fixSheet({ title: 'Separate this release?', lead: esc(e.title) + ' · ' + source(e),
    choices: [correction(() => [{ type: 'split', game: id, entry: e.id }], 'Separate release')] });
  const platform = e => () => fixSheet({ title: 'Correct platform', lead: source(e), choices: [{ id: 'platform', cta: 'Set platform',
    input: '<label>Played on<input class="input" placeholder="PS2" id="lr-console"></label>',
    ready: el => !!el.querySelector('#lr-console').value.trim(),
    request: (dry, el) => fixCall('/entries/' + e.id, { method: 'PATCH', body: { played_on: el.querySelector('#lr-console').value } })(dry) }] });
  const afterEnding = e => () => {
    const kept = !!e.meta?.kept_playing;
    const action = kept ? 'Remove this detail' : 'Save this detail';
    return fixSheet({title:kept ? 'Remove “kept playing”?' : 'Played after the ending?',
      lead:esc(g.title)+' · '+source(e),
      choices:[{id:'after',cta:action,preview:()=>`<p>${kept?'Remove the note about playing after the ending.':'Remember that you beat it and kept playing.'} Your finish date, status and hours stay the same.</p>`,
        request:fixCall('/entries/'+e.id,{method:'PATCH',body:{kept_playing:!kept}})}]});
  };
  const manualPlays=g.entries.filter(e=>e.kind==='playthrough' && !e.excluded);
  const noTime = !ledger.total && manualPlays.length;
  const progress = manualPlays.some(e=>e.meta?.kept_playing) ? 'Beat it and kept playing' : ({beaten:'Beaten',completed:'100% complete',paused:'Taking a break',dropped:'Stopped playing',playing:'Still playing'})[g.status] || 'Played';
  modal({ title: esc(g.title), body: `<div class="lr-tools">${noTime ? `<p>${progress} · Hours unknown</p>` : explainHours(ledger)}
    ${issue ? `<p>${esc(issue.why)}</p>` : ''}
    <h3>What would you like to change?</h3>
    <div class="lr-intent">
      ${button('Add a time I played', () => addPlaySteps(g))}
      ${button('When I started or finished', fix('dates'))}
      ${button('Edit a play session', () => navigate('/sessions?game_id=' + id))}
      ${button('View game', () => navigate('/game/' + id))}
    </div>
    ${g.entries.map(e => `<section><h3>${source(e)} · ${e.kind==='playthrough' && !e.playtime_min ? 'Hours unknown' : exactPlaytime(e.playtime_min)}${e.excluded ? ' · Not counted' : ''}</h3>
      ${e.title !== g.title ? `<p class="muted">${esc(e.title)}</p>` : ''}
      <div class="lr-intent">
        ${button(!e.playtime_min && e.kind==='playthrough' ? 'Add hours' : 'Correct hours', () => hours(g, e, false))}
        ${e.kind==='playthrough' && !e.excluded && (e.meta?.kept_playing || ['beaten','completed'].includes(g.status)) ?
          button(e.meta?.kept_playing ? 'Remove “kept playing”' : 'I kept playing after I beat it',afterEnding(e)) : ''}
        ${e.history?.minutes ? button('Change play dates', fix('hist:' + e.id)) : ''}
        ${e.platform === 'manual' || e.kind === 'playthrough' ? button('Change system', platform(e)) : ''}
        ${e.baseline_min && !e.excluded ? button('Move play to another game', () => hours(g, e, true)) : ''}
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
  // Optional metadata should never inflate the count the person came here to review.
  const bucket = x => x.state === 'open' && x.group === 'Details' ? 'details' : x.state;
  const count = key => issues.filter(x => bucket(x) === key).length;
  let state = count('open') || !count('details') ? 'open' : 'details', group = 'All', limit = 30, seq = 0;
  const selected = new Set();
  function heading() {
    const details = count('details');
    const priority = count('open');
    if (!checked && hidden) return `${reviewArt}<div><h2>All your games are hidden</h2>
      <p>Hidden games stay out of suggestions. Their playtime still counts unless you exclude it.</p>
      <a class="btn sm" href="/library?hidden=only" data-link>View hidden games</a></div>`;
    return `${reviewArt}<div><strong>${icon('check')} ${checked.toLocaleString()} game${checked === 1 ? '' : 's'} checked</strong>
      <h2>${!checked ? 'Your first review' : priority ? priority.toLocaleString() + (priority === 1 ? ' item' : ' items') + ' to review' : 'All caught up'}</h2>
      <p>${details ? `${details} optional detail${details === 1 ? '' : 's'} · ` : ''}${checked ? 'Preview changes before saving.' : 'Add a game or connect a library to get suggestions.'}</p></div>`;
  }
  view.innerHTML = `<div class="page-h"><h1>Library review</h1><a class="btn sm" href="/librarian/fixes" data-link>${icon('history')}Recent fixes</a></div>
    ${repairs ? `<section class="card"><strong>Review earlier transfer totals</strong><p>An older undo changed your lifetime hours. Check the recorded totals before making a correction.</p><a class="btn" data-link href="/librarian/fixes?review=transfers">Review transfers (${repairs})</a></section>` : ''}
    <section class="lr-hero">${heading()}</section>
    <div class="lr-health">
      ${explainHours(ledger)}
      <div class="lr-actions">
      <button class="btn sm" id="lr-new">New since review</button>
      <button class="btn sm" id="lr-mark" title="Remember this scan on this device">Mark scan reviewed</button>
      <button class="btn sm" id="lr-points">${icon('history')}Restore points</button></div>
      <span class="muted small">Checked ${esc(fmtTime(scanned_at))} · Review markers stay on this device.</span></div>
    <div class="lr-grid"><section><div class="search lr-filter">${icon('search')}<input type="search" class="input" id="lr-filter" placeholder="Filter suggestions…" aria-label="Filter suggestions by game, platform or reason"></div><div id="lr-tabs"></div><div id="lr-list"></div></section>
    <details class="card lr-aside"${matchMedia('(min-width:851px)').matches ? ' open' : ''}><summary>${icon('search')}Fix a game${icon('chevR')}</summary><p class="muted small">Adjust hours, move play between releases or fill in missing history.</p>
      <div class="search">${icon('search')}<input class="input" type="search" id="lr-search" placeholder="Find a game to fix…" aria-label="Find a game"></div>
      <div class="list" id="lr-results" aria-live="polite"></div>
      <div class="lr-shortcuts"><a href="/librarian/dates" data-link>${icon('history')}Date old games</a><a href="/librarian/duplicates" data-link>${icon('merge')}Compare copies</a><a href="/sessions" data-link>${icon('clock')}Edit sessions</a></div></details></div>`;
  const q = s => view.querySelector(s);
  function draw() {
    if (state === 'new' && !newCount()) state = 'open';
    const rows = issues.filter(x => state === 'new' ? fresh(x) : bucket(x) === state);
    const groups = ['All', ...new Set(rows.map(x => x.group))];
    q('#lr-new').textContent = 'New since review · ' + newCount();
    q('#lr-new').disabled = !newCount();
    q('#lr-new').setAttribute('aria-pressed', String(state === 'new'));
    if (!groups.includes(group)) group = 'All';
    const term = q('#lr-filter').value.trim().toLowerCase();
    const filtered = rows.filter(x => [x.title,x.other,x.why,x.group,x.platform,...(x.copies || []).map(e => e.platform)].join(' ').toLowerCase().includes(term)).filter(x => group === 'All' || x.group === group);
    const index = new Map(issues.map((x,i) => [x,i]));
    q('#lr-tabs').innerHTML = `<div class="lr-states">${[['open','Review'],['details','Optional'],['later','Later'],['kept','Kept']].map(([key,label]) => `<button data-state="${key}" aria-pressed="${key === state}">${label} <span>${count(key)}</span></button>`).join('')}</div>
      ${groups.length > 2 ? `<div class="lr-groups">${groups.map(k => `<button data-group="${k}" aria-pressed="${group === k}">${k} ${k === 'All' ? rows.length : rows.filter(x => x.group === k).length}</button>`).join('')}</div>` : ''}
      ${selected.size ? `<button class="btn primary" id="lr-batch">Review selected (${selected.size})</button>` : ''}`;
    // Without IGDB, missing covers and release dates can only be typed by hand: say how to fill them all at once.
    const hint = state === 'details' && !igdb && filtered.length ? `<p class="card lr-hint">${icon('info')}<span>Connect <a class="link" href="/settings#metadata" data-link>Game details</a> to fill in covers, release dates and database matches for every game at once.</span></p>` : '';
    q('#lr-list').innerHTML = hint + filtered.slice(0,limit).map(x => `<article class="lr-item card" data-row="${index.get(x)}">
      <a href="/game/${x.game}" data-link aria-label="${esc(x.title)}">${cover(x)}</a>
      <div class="grow"><div class="lr-tag">${fresh(x) ? 'New · ' : ''}${x.group}${x.evidence ? ' · ' + esc(x.evidence) : ''}${x.platform ? ' · ' + esc(x.platform) : ''}</div>
        <h3><button data-game="${x.game}">${esc(x.title)}${x.other ? ' / ' + esc(x.other) : ''}</button></h3>
        <p>${esc(x.why)}</p>
        ${x.copies ? `<div class="lr-sources">${x.copies.map(e => `<span>${source(e)} <b>${exactPlaytime(e.playtime_min)}</b></span>`).join('')}</div>` : ''}
        <div class="lr-actions" role="group" aria-label="${esc([x.title,x.group,x.platform].filter(Boolean).join(', '))}"><button class="btn sm primary" data-review>Review</button>
          ${x.state === 'open' ? '<button class="btn sm ghost" data-decide="later" title="Review in seven days">Later</button><button class="btn sm ghost" data-decide="kept">Keep as is</button>' : '<button class="btn sm ghost" data-decide="open">Reopen</button>'}</div></div>
      ${x.action && x.state === 'open' ? `<input type="checkbox" aria-label="Select ${esc(x.title)}" ${selected.has(x) ? 'checked' : ''}>` : ''}</article>`).join('') +
      (filtered.length > limit ? '<button class="btn" id="lr-more">Show more</button>' : '') +
      (!filtered.length ? `<p class="card lr-empty">${term ? 'No matching suggestions here. Try another filter or game.' : state === 'details' ? 'No optional details to add.' : state === 'later' ? 'Items you defer return to the queue after seven days.' : state === 'kept' ? 'Suggestions you keep as is will appear here.' : !checked ? (hidden ? 'Unhide a game in Library to get suggestions for it.' : 'Suggestions will appear here when you add games.') : count('details') ? 'Your review is complete. Open Optional to fill in missing details.' : 'Your review is complete. Use Fix a game for manual changes.'}</p>` : '');
  }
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
        const r = await api('/games?hidden=all&limit=10&q=' + encodeURIComponent(term));
        if (token === seq && !stale()) q('#lr-results').innerHTML = r.items.map(g => `<button class="item" data-game="${g.id}">${cover(g)} ${esc(g.title)}${g.hidden ? ' · Hidden' : ''}</button>`).join('') || '<p>No games found</p>';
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
        const r = await api('/librarian/decision', { method: 'POST', body: { id: x.id, state: d.decide } });
        x.state = d.decide;
        q('.lr-hero').innerHTML = heading();
        selected.delete(x);
        changeToast(r.change, rerender, x.state === 'later' ? 'Deferred for seven days' : null);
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
    } catch (err) { b.disabled = false; fail(err); }
  });
  if (new URLSearchParams(location.search).has('restore')) await restorePoints().catch(fail);
  const game = Number(new URLSearchParams(location.search).get('game'));
  if (game) {
    history.replaceState(history.state, '', '/librarian/review');
    await tools(game).catch(fail);
  }
}

// A saved correction is already reflected in the minutes below. Never add it twice.
function explainHours(h) {
  const row = (label, minutes) => `<div class="lr-line"><span>${label}</span><b>${exactPlaytime(minutes)}</b></div>`;
  return `<details class="lr-explain"><summary>Explain my hours · ${exactPlaytime(h.total)}</summary>
    ${row('Recorded sessions', h.recorded)}${row('Dated history', h.dated)}${row('Undated history', h.undated)}
    ${h.excluded ? row('Excluded from totals',h.excluded) : ''}
    ${row('In all-time charts',h.charted)}
    <p class="muted small">Charts use play with dates. ${h.include ? 'Dated history is included.' : 'Your settings hide dated history.'} Shorter ranges only include play within their dates.</p>
    ${h.chart_difference ? `<p role="alert">The chart differs from the dated records by ${exactPlaytime(Math.abs(h.chart_difference))}. Compare dates before editing.</p>` : ''}
    ${h.difference ? `<p role="alert">The records differ by ${exactPlaytime(Math.abs(h.difference))}. Check the source sessions before changing hours.</p>` : ''}</details>`;
}

// Use the server preview, including changes that leave all totals equal.
function restoreComparison(file, preview) {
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
    <p>Saved ${esc(fmtDate(file.at))} · ${esc(fmtTime(file.at))}</p>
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
      <p>Accounts, sign-ins and settings stay. Vestigo saves a safety copy first.</p></div>
    <label class="lr-confirm"><input type="checkbox" id="lr-understand">Replace my current library records</label>
  </section>`;
}

async function restorePoints() {
  const list = await api('/backups');
  if (!list.dir) return toast('Recovery requires a library saved on disk.');
  if (!list.can_download) return toast('Sign in or open Vestigo on the server to restore a library.');
  const files = list.files;
  modal({ title:'Restore points', body:`<p>Preview an earlier library or save a copy now. A restore replaces the records in this library, including on devices that use it.</p>
    <button class="btn" id="lr-save-copy">Save a copy now</button>
    ${files.map((f,i) => `<div class="lr-line"><div class="grow"><b>${esc(fmtDate(f.at))} · ${esc(fmtTime(f.at))}</b>
    <div class="small muted">${esc(f.kind.replaceAll('-', ' '))} · ${(f.bytes/1048576).toFixed(1)} MB</div></div>
    <button class="btn sm" data-preview="${i}">Preview</button></div>`).join('') || '<p>No saved copies yet.</p>'}`,
    onMount(el,close) {
      el.addEventListener('click', async ev => {
        const b = ev.target.closest('#lr-save-copy,[data-preview]');
        if (!b || el.getAttribute('aria-busy')) return;
        el.setAttribute('aria-busy','true');
        b.disabled = true;
        try {
          if (b.id === 'lr-save-copy') {
            await api('/backups',{method:'POST'});
            if (el.isConnected) { close(); await restorePoints(); }
            return;
          }
          const file = files[Number(b.dataset.preview)];
          const path = '/backups/' + encodeURIComponent(file.name) + '/restore';
          const p = await api(path + '?dry_run=true',{method:'POST',body:{}});
          if (!el.isConnected) return;
          close();
          modal({title:'Restore this library?', body:restoreComparison(file,p),
            foot:'<button class="btn" data-close>Cancel</button><button class="btn danger solid" id="lr-restore" disabled>Restore library</button>',
            onMount(sheet, done) {
              const go = sheet.querySelector('#lr-restore');
              const check = sheet.querySelector('#lr-understand');
              check.onchange = () => { go.disabled = !check.checked; };
              go.onclick = async () => {
                go.disabled = true;
                check.disabled = true;
                try {
                  const r = await api(path,{method:'POST',body:{token:p.token}});
                  done();
                  try { localStorage.removeItem('vestigo.librarian.review'); } catch { /* storage unavailable */ }
                  toast('Library restored. Safety copy saved as ' + r.safety);
                  rerender();
                } catch (err) { done(); fail(err); }
              };
            } });
        } catch (err) { fail(err); }
        finally { el.removeAttribute('aria-busy'); b.disabled = false; }
      });
    } });
}

