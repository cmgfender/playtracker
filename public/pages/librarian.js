import { api, cover, esc, fail, fmtMin, icon, modal, navigate, plat, rerender, toast } from '../app.js';
import { changeToast, effectHtml, fixCall, fixSheet, gamePickInput, stillPlayingSheet } from './fix.js';
import { openFix } from './game.js';
import { addPlaySteps } from './addplay.js';

const art = `<svg class="lr-art" viewBox="0 0 254 156" aria-hidden="true">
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
  `Stop counting ${source(x.copies.find(e => e.id === x.action.entry))} · ${fmtMin(x.action.expected)} in ${esc(x.title)}`;

// Only the response actually displayed by fixSheet may authorize a save.
function correction(build, cta, fields = {}) {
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

function review(items) {
  const [first] = items;
  if (items.length === 1 && first.copies) {
    const choices = first.copies.map(e => {
      const keep = first.copies.find(other => other.id !== e.id);
      return correction(() => [{ ...first.action, entry: e.id, expected: e.playtime_min }], 'Count once', {
        id: 'skip' + e.id, label: 'Keep ' + source(keep) + ' · ' + fmtMin(keep.playtime_min),
        desc: 'Leave ' + source(e) + ' out of totals. Both copies stay in your library.',
      });
    });
    return fixSheet({ title: 'Is this the same play?', lead: `<b>${esc(first.title)}</b> · ${esc(first.why)}. If you played both separately, cancel and choose Keep as is.`, choices, pick: 'skip' + first.action.entry });
  }
  const lead = items.map(x => `<strong>${describe(x)}</strong><br>${esc(x.why)}${x.copies ? '<br>' + x.copies.map(e => source(e) + ' · ' + fmtMin(e.playtime_min)).join(' / ') : ''}`).join('<br><br>');
  fixSheet({ title: items.length > 1 ? 'Review selected fixes' : 'Review correction', lead,
    choices: [correction(() => items.map(x => x.action), items.length > 1 ? 'Apply together' : items[0].action.type === 'merge' ? 'Merge games' : 'Stop counting copy')] });
}

function hours(g, e, move) {
  const pick = move ? gamePickInput('destination', { exclude: [g.id] }) : {};
  const minutes = el => Math.round(Number(el.querySelector('#lr-hours').value) * 60) + Number(el.querySelector('#lr-min').value);
  const value = move ? e.baseline_min : e.playtime_min;
  const input = `<div class="lr-fields"><label>Hours<input class="input" id="lr-hours" type="number" min="0" required value="${Math.floor(value / 60)}"></label>
    <label>Minutes<input class="input" id="lr-min" type="number" min="0" max="59" required value="${value % 60}"></label></div>
    ${move ? `<div class="lr-fields"><label>Platform<input class="input" id="lr-platform" required value="${esc(e.meta?.played_on || e.platform_label || e.platform)}"></label><label>Year (optional)<input class="input" id="lr-year" type="number" min="1950"></label></div>Move to${pick.input}` : ''}`;
  const build = el => [{ type: move ? 'transfer' : 'hours', entry: e.id, game: g.id, expected: e.playtime_min, minutes: minutes(el),
    ...(move ? { target: pick.picked(el), platform: el.querySelector('#lr-platform').value, year: Number(el.querySelector('#lr-year').value) || undefined } : {}) }];
  fixSheet({ title: move ? 'Move earlier play' : 'Correct total time',
    lead: `<b>${esc(g.title)} · ${source(e)}</b><br>` + (move ? `Move up to ${fmtMin(value)} to another release. Recorded sessions stay here.` :
      `Currently ${fmtMin(value)}. Your correction carries forward as new play arrives. To change recorded sessions, edit them individually.`),
    choices: [correction(build, move ? 'Move play' : 'Save time', { input, mount: pick.mount,
      ready: el => [...el.querySelectorAll('.lr-fields input')].every(i => i.validity.valid) && (move ? pick.ready(el) && minutes(el) > 0 : minutes(el) !== value),
      waiting: move ? 'Choose a destination and amount.' : 'Enter a new total to compare.' })] });
}

async function tools(id, issue) {
  const g = await api('/games/' + id);
  const en = g.entries.find(e => e.id === issue?.entry);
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
  modal({ title: esc(g.title), body: `<div class="lr-tools">
    ${issue ? `<p>${esc(issue.why)}</p>` : ''}
    <div class="row wrap">${button('Add missing play', () => addPlaySteps(g))}${button('Completion dates', fix('dates'))}
      ${button('Edit sessions', () => navigate('/sessions?game_id=' + id))}${button('Match metadata', fix('igdb'))}
      ${button('Merge games', merge)}${button('Game details', () => navigate('/game/' + id))}</div>
    ${g.entries.map(e => `<section><b>${source(e)} · ${fmtMin(e.playtime_min)}${e.excluded ? ' · Excluded' : ''}</b><p class="muted">${esc(e.title)}${e.adjustment_min ? ` · Saved correction ${e.adjustment_min > 0 ? '+' : '−'}${fmtMin(Math.abs(e.adjustment_min))}` : ''}</p><div class="row wrap">
      ${button('Correct hours', () => hours(g, e, false))}
      ${e.baseline_min && !e.excluded ? button('Move play', () => hours(g, e, true)) : ''}
      ${e.history?.minutes ? button('Play dates', fix('hist:' + e.id)) : ''}
      ${e.platform === 'manual' || e.kind === 'playthrough' ? button('Platform', platform(e)) : ''}
      ${button('Counting rules', fix('copy:' + e.id))}
      ${g.entries.length > 1 ? button('Separate release', split(e)) : ''}</div></section>`).join('')}</div>`,
    onMount(el, close) {
      el.addEventListener('click', async ev => {
        const b = ev.target.closest('[data-tool]');
        if (!b) return;
        close();
        try { await actions[b.dataset.tool](); } catch (err) { fail(err); }
      });
    } });
}

export async function librarian(view, stale) {
  const { checked, issues } = await api('/librarian');
  if (stale()) return;
  let state = 'open', group = 'All', limit = 30, seq = 0;
  const selected = new Set();
  const count = key => issues.filter(x => x.state === key).length;
  const open = count('open');
  const details = issues.filter(x => x.state === 'open' && x.group === 'Details').length;
  const priority = open - details;
  view.innerHTML = `<div class="page-h"><h1>Librarian</h1><a class="btn sm" href="/fixes" data-link>${icon('history')}Recent fixes</a></div>
    <section class="lr-hero">${art}<div><strong>${icon('check')} ${checked.toLocaleString()} game${checked === 1 ? '' : 's'} checked</strong>
      <h2>${priority ? priority.toLocaleString() + (priority === 1 ? ' item' : ' items') + ' to review' : 'All caught up'}</h2>
      <p>${details ? `Plus ${details} optional detail${details === 1 ? '' : 's'}. ` : ''}Preview each fix before saving.</p></div></section>
    <div class="lr-grid"><section><div id="lr-tabs"></div><div id="lr-list"></div></section>
    <aside class="card lr-aside"><h2>Fix a game</h2><p class="muted small">Adjust hours, move play between releases or fill in missing history.</p>
      <div class="search">${icon('search')}<input class="input" type="search" id="lr-search" placeholder="Find a game…" aria-label="Find a game"></div>
      <div class="list" id="lr-results" aria-live="polite"></div>
      <div class="lr-shortcuts"><a href="/history" data-link>${icon('history')}Date old games</a><a href="/duplicates" data-link>${icon('merge')}Compare copies</a><a href="/sessions" data-link>${icon('clock')}Edit sessions</a></div></aside></div>`;
  const q = s => view.querySelector(s);
  function draw() {
    const rows = issues.filter(x => x.state === state);
    const groups = ['All', ...new Set(rows.map(x => x.group))];
    if (!groups.includes(group)) group = 'All';
    const filtered = rows.filter(x => group === 'All' || x.group === group);
    const index = new Map(issues.map((x,i) => [x,i]));
    q('#lr-tabs').innerHTML = `<div class="lr-states">${[['open','Queue'],['later','Later'],['kept','Kept']].map(([key,label]) => `<button data-state="${key}" aria-pressed="${key === state}">${label} <span>${count(key)}</span></button>`).join('')}</div>
      ${rows.length ? `<div class="lr-groups">${groups.map(k => `<button data-group="${k}" aria-pressed="${group === k}">${k} ${k === 'All' ? rows.length : rows.filter(x => x.group === k).length}</button>`).join('')}</div>` : ''}
      ${selected.size ? `<button class="btn primary" id="lr-batch">Review selected (${selected.size})</button>` : ''}`;
    q('#lr-list').innerHTML = filtered.slice(0,limit).map(x => `<article class="lr-item card" data-row="${index.get(x)}">
      <a href="/game/${x.game}" data-link aria-label="${esc(x.title)}">${cover(x)}</a>
      <div class="grow"><div class="lr-tag">${x.group}${x.platform ? ' · ' + esc(x.platform) : ''}</div>
        <h3><button data-game="${x.game}">${esc(x.title)}${x.other ? ' / ' + esc(x.other) : ''}</button></h3>
        <p>${esc(x.why)}</p>
        ${x.copies ? `<div class="lr-sources">${x.copies.map(e => `<span>${source(e)} <b>${fmtMin(e.playtime_min)}</b></span>`).join('')}</div>` : ''}
        <div class="lr-actions"><button class="btn sm primary" data-review>Review</button>
          ${state === 'open' ? '<button class="btn sm ghost" data-decide="later" title="Review in seven days">Later</button><button class="btn sm ghost" data-decide="kept">Keep as is</button>' : '<button class="btn sm ghost" data-decide="open">Reopen</button>'}</div></div>
      ${x.action && state === 'open' ? `<input type="checkbox" aria-label="Select ${esc(x.title)}" ${selected.has(x) ? 'checked' : ''}>` : ''}</article>`).join('') +
      (filtered.length > limit ? '<button class="btn" id="lr-more">Show more</button>' : '') +
      (!rows.length ? `<p class="card lr-empty">${state === 'later' ? 'Items you defer return to the queue after seven days.' : state === 'kept' ? 'Suggestions you keep as is will appear here.' : 'No pending suggestions. You can still search for a game to make a correction.'}</p>` : '');
  }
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
        if (token === seq && !stale()) q('#lr-results').innerHTML = r.items.map(g => `<button class="item" data-game="${g.id}">${cover(g)} ${esc(g.title)}</button>`).join('') || '<p>No games found</p>';
      } catch (err) { fail(err); }
    }, 180);
  };
  view.addEventListener('click', async ev => {
    const b = ev.target.closest('button,input[type=checkbox]');
    if (!b) return;
    const d = b.dataset;
    const x = issues[b.closest('[data-row]')?.dataset.row];
    try {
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
        selected.delete(x);
        changeToast(r.change, rerender, x.state === 'later' ? 'Deferred for seven days' : null);
      }
      draw();
    } catch (err) { b.disabled = false; fail(err); }
  });
  const game = Number(new URLSearchParams(location.search).get('game'));
  if (game) {
    history.replaceState(history.state, '', '/librarian');
    await tools(game).catch(fail);
  }
}
