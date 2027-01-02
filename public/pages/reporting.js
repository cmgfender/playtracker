// Settings › Report to other apps: one card per service Vestigo can send what you play to (GET /reporting).
import { $, $$, esc, ago, icon, api, toast, fail, modal, confirmBox, fieldProblem, plural, state } from '../app.js';
import { BRAND } from '../brand.js';
import { bindAddressHints } from '../addresshint.js';

export function reportBadge(st) {
  if (!st.configured) return '';
  if (st.busy) return '<span class="badge accent">Sending…</span>';
  if (st.last && !st.last.ok) return '<span class="badge bad">Not sent</span>';
  if (!st.on) return '<span class="badge">Off</span>';
  return st.pending && !st.snapshot ? `<span class="badge accent">${st.pending.toLocaleString()} to send</span>` : '<span class="badge good">Up to date</span>';
}

/** What Settings' own list says on the right. */
export function reportValue(list) {
  if (!list) return '';
  const on = list.filter((t) => t.on);
  if (on.some((t) => t.last && !t.last.ok)) return '<span class="set-val warn">Not sent</span>';
  return on.length ? on.map((t) => esc(t.label)).join(', ') : 'Off';
}

/** The last send, what is waiting, and what can't go. */
function progress(st) {
  if (!st.configured) return '';
  const l = st.last;
  const more = l?.titles?.length ? `: ${l.titles.map(esc).join(', ')}${st.unit === 'game' && l.sent > l.titles.length ? ` and ${(l.sent - l.titles.length).toLocaleString()} more` : ''}` : '';
  let did;
  if (st.busy) did = `Sending to ${esc(st.label)}…`;
  else if (!l) did = 'Nothing sent yet.';
  else if (!l.ok) did = `<span style="color:var(--bad-ink)">The last send, ${ago(l.at)}, failed: ${esc(l.error)}.</span>${st.on ? ' It is tried again on its own.' : ''}`;
  else if (st.snapshot) did = `Last sent ${ago(l.at)}.`;
  else did = l.sent ? `Sent ${plural(l.sent, st.unit)} ${ago(l.at)}${more}.` : `Checked ${ago(l.at)}: nothing new to send.`;
  if (!st.busy && l?.ok && l.passed) did += ` ${plural(l.passed, st.unit)} had no match in ${esc(st.label)}.`;
  if (!st.busy && l?.ok && l.refused) did += ` <span style="color:var(--bad-ink)">${plural(l.refused, st.unit)} did not go: ${esc(l.why)}.</span>`;
  const waits = !st.busy && st.pending && !st.snapshot ? ` ${plural(st.pending, st.unit)} waiting.` : '';
  const left = st.unmatched ? `<p class="tiny muted" style="margin:6px 0 0">${plural(st.unmatched, 'game')} left out: no IGDB match yet. <a class="link" href="#metadata">Game details</a> finds more.</p>` : '';
  return `<p style="margin:0"${st.busy ? ' class="pulse"' : ''}>${did}${waits}</p>${left}
    <div class="row wrap" style="margin-top:10px"><button type="button" class="btn sm" data-rep-send ${st.busy || !(st.pending || st.snapshot) ? 'disabled' : ''}>${icon('sync')}Send now</button></div>`;
}

function form(st) {
  const id = (k) => `rep-${st.id}-${k}`;
  return `<form class="stack" data-rep-form autocomplete="off">
    ${st.fields.map((f) => `<div class="field"><label for="${id(f.key)}">${esc(f.label)}${f.optional && !f.options ? ' <span class="muted">(optional)</span>' : ''}</label>
      ${f.options ? `<select class="input" id="${id(f.key)}" name="${esc(f.key)}"${f.help ? ` aria-describedby="${id(f.key)}-d"` : ''}>${f.options.map(([v, says]) => `<option value="${esc(v)}" ${(f.value || f.options[0][0]) === v ? 'selected' : ''}>${esc(says)}</option>`).join('')}</select>`
        : `<input class="input" ${f.key === 'url' ? 'data-address inputmode="url" ' : ''} id="${id(f.key)}" name="${esc(f.key)}" type="${f.secret ? 'password' : 'text'}" value="${esc(f.value)}" placeholder="${esc(f.secret && f.set ? 'Saved' : f.placeholder || '')}" autocomplete="${f.secret ? 'new-password' : 'off'}" autocapitalize="none" spellcheck="false" aria-describedby="${id(f.key)}-d">`}
      <div class="help" id="${id(f.key)}-d">${f.secret && f.set ? 'Saved. Paste a new one to replace it. ' : ''}${esc(f.help || '')}</div>${f.key === 'url' ? `<div class="help" id="${id(f.key)}-hint" aria-live="polite"></div>` : ''}</div>`).join('')}
    <div class="row wrap"><button class="btn primary">${icon('check')}Save &amp; test</button>${st.configured ? '<button type="button" class="btn ghost danger" data-rep-off>Disconnect</button>' : ''}</div>
  </form>`;
}

export function card(st, { name = st.label, about = st.about } = {}) {
  const when = state.runtime === 'ios' ? 'After each sync while the app is open.'
    : st.snapshot ? 'When a game starts or stops, and a minute after a sync.' : 'A minute after a sync. Changes you make by hand go within half an hour.';
  const notes = st.notes.length ? `<details style="margin-top:12px"><summary class="small" style="cursor:pointer">How it works</summary><ul class="small muted" style="margin:8px 0 0;padding-left:18px">${st.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></details>` : '';
  const link = `<a class="link" href="${esc(st.site)}" target="_blank" rel="noopener">About ${esc(st.label)}</a>`;
  // one not in use is a line that opens: its name and what it does
  if (!st.configured) {
    return `<details class="rep rep-off" data-rep="${esc(st.id)}"><summary><span class="grow"><h2>${esc(name)}</h2><span class="small muted">${esc(about)}</span></span><span data-rep-badge></span>${icon('chevR', 'ic-16 chev')}</summary>
      <div class="rep-set">${form(st)}${notes}<p class="small" style="margin:12px 0 0">${link}</p></div></details>`;
  }
  return `<section class="rep" data-rep="${esc(st.id)}" aria-labelledby="rep-h-${esc(st.id)}">
    <div class="card-h"><h2 id="rep-h-${esc(st.id)}">${esc(st.label)}</h2><span data-rep-badge>${reportBadge(st)}</span></div>
    <p class="small muted" style="margin-top:-6px">${esc(st.about)} ${link}</p>
    <details class="yt-acct"><summary><span class="grow"><span class="t">Connected</span><span class="d mono">${esc(st.where)}</span></span><span class="btn sm ghost" aria-hidden="true">Change</span></summary><div style="margin-top:12px">${form(st)}</div></details>
      <div class="setting" style="margin-top:6px"><div><div class="t">Send automatically</div><div class="d">${when}</div></div><label class="switch"><input type="checkbox" switch data-rep-on ${st.on ? 'checked' : ''} aria-label="Send to ${esc(st.label)} automatically"><span></span></label></div>
      <div class="small" style="margin-top:10px" data-rep-line aria-live="polite">${progress(st)}</div>
    ${notes}
  </section>`;
}

// What the ones not in use are for, so a long list can be read at a glance. One not named here goes last.
const GROUPS = [
  ['Keep a list of your games', ['notion', 'airtable', 'grist', 'baserow', 'obsidian', 'trilium', 'silverbullet', 'neodb', 'ryot', 'savepoint', 'floppy', 'slaanesh', 'videogametrackarr']],
  ['Post when you finish a game', ['mastodon', 'bluesky', 'discord', 'fluxer', 'slack', 'matrix', 'micropub']],
  ['Goals and your own servers', ['beeminder', 'beaverhabits', 'habitica', 'solidtime', 'memos', 'trmnl', 'romm', 'questarr']],
];
/** The ones you use first, then the rest by what they are for. */
function cards(list) {
  const used = list.filter((t) => t.configured);
  const off = list.filter((t) => !t.configured);
  const groupOf = (t) => { const i = GROUPS.findIndex(([, ids]) => ids.includes(t.id)); return i < 0 ? GROUPS.length - 1 : i; };
  // (more than fit on a screen: a box that finds one by its name or by what it does)
  const find = off.length > 8 ? `<div class="search rep-find">${icon('search', 'ic-16')}<input class="input" type="search" data-rep-find placeholder="Find an app" aria-label="Find an app" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="search"></div><p class="small muted" data-rep-none role="status" hidden></p>` : '';
  return used.map(card).join('') + find + GROUPS.map(([name], i) => {
    const mine = off.filter((t) => groupOf(t) === i);
    return mine.length ? `<div class="rep-group" role="group" aria-label="${name}"><p class="rep-for">${name}</p>${mine.map(card).join('')}</div>` : '';
  }).join('');
}

export function reportingPane(list) {
  return `<div class="card set-pane" id="reporting"><div class="card-h"><h2>Report to other apps</h2></div>
    <p class="small muted" style="margin-top:-6px">${BRAND.name} can send what you play to other apps you already use. All of this is optional, and nothing is sent until you set one up and turn it on.</p>
    <div data-rep-list>${list ? cards(list.filter((t) => t.id !== 'homeassistant')) : '<p class="small muted">This couldn’t be read. Reload the page to try again.</p>'}</div></div>`;
}

/** Games are waiting as it is turned on: 'all' sends them, 'now' starts with later changes, null leaves it off. */
function askStart(st) {
  return new Promise((resolve) => {
    let picked = null;
    const m = modal({
      title: `Send your library to ${esc(st.label)}?`,
      body: `<p class="muted" style="margin:0">${plural(st.pending, st.unit)} can go to ${esc(st.label)} now.${st.offer ? ` ${esc(st.offer)}` : ''} Or leave them out, and only send what changes from here on.</p>`,
      foot: `<button class="btn" data-start="now">Only from now on</button><button class="btn primary" data-start="all">Send ${plural(st.pending, st.unit)}</button>`,
      onMount: (el, close) => el.querySelectorAll('[data-start]').forEach((b) => b.addEventListener('click', () => { picked = b.dataset.start; close(); })),
    });
    const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); resolve(picked); } });
    obs.observe(document.body, { childList: true });
  });
}

/** at: the section that holds the cards; value: what Settings' own list then says of it. */
export function bindReporting(list, stale, { at = 'reporting', value = reportValue, redrawn = null } = {}) {
  const box = $(`#${at} [data-rep-list]`);
  if (!box || !list) return;
  const now = new Map(list.map((t) => [t.id, t]));
  const timers = new Map();
  const root = (id) => box.querySelector(`[data-rep="${CSS.escape(id)}"]`);
  const url = (id, rest = '') => `/reporting/${encodeURIComponent(id)}${rest}`;
  // the status alone: a form being filled in is left as it is
  const show = (st) => {
    if (stale() || !root(st.id)) return;
    now.set(st.id, st);
    root(st.id).querySelector('[data-rep-badge]').innerHTML = reportBadge(st);
    const el = root(st.id).querySelector('[data-rep-line]');
    if (el) el.innerHTML = progress(st);
    const v = $(`[data-val="${at}"]`);
    if (v) v.innerHTML = value([...now.values()]);
    clearTimeout(timers.get(st.id));
    if (st.busy) timers.set(st.id, setTimeout(() => refresh(st.id), 1500));
  };
  const refresh = async (id) => {
    if (stale()) return;
    const st = (await api('/reporting').catch(() => null))?.find((t) => t.id === id);
    if (st) show(st);
  };
  const hints = (id) => { const f = root(id)?.querySelector('[data-rep-form]'); if (f) bindAddressHints(f, now.get(id).label); };
  const redraw = (st) => { if (redrawn) return stale() ? null : redrawn(st); if (!stale() && root(st.id)) { root(st.id).outerHTML = card(st); show(st); hints(st.id); } };
  for (const t of list) hints(t.id);
  $('[data-rep-find]', box)?.addEventListener('input', (e) => {
    const words = e.target.value.trim().toLowerCase().split(/\s+/);
    let shown = 0;
    for (const el of $$('.rep-off', box)) {
      const text = el.querySelector('summary').textContent.toLowerCase();
      el.hidden = !words.every((w) => text.includes(w));
      shown += !el.hidden;
    }
    for (const g of $$('.rep-group', box)) g.hidden = !g.querySelector('.rep-off:not([hidden])');
    const none = $('[data-rep-none]', box);
    none.hidden = shown > 0;
    none.textContent = shown ? '' : `${BRAND.name} can’t send to “${e.target.value.trim()}” yet. Notifications can post to any app that takes a webhook.`;
  });
  const put = (id, body) => api(url(id), { method: 'PUT', body });

  box.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-rep-form]');
    if (!f) return;
    e.preventDefault();
    const { rep: id } = f.closest('[data-rep]').dataset;
    const config = {};
    for (const x of now.get(id).fields) {
      const v = f.elements[x.key].value.trim();
      if (v || !x.secret) config[x.key] = v;
    }
    const empty = now.get(id).fields.find((x) => !x.optional && !(x.secret && x.set) && !config[x.key]);
    fieldProblem(f, empty && f.elements[empty.key], empty && 'Fill this in first.');
    if (empty) return;
    const b = f.querySelector('button.primary');
    const label = b.innerHTML;
    b.disabled = true;
    b.innerHTML = `${icon('sync')}Testing…`;
    try {
      // tried first, saved only then: details that fail change nothing
      const r = await api(url(id, '/test'), { method: 'POST', body: { config } });
      redraw(await put(id, { config }));
      toast(r.message);
    } catch (err) {
      const at = f.elements[err.data?.details?.field];
      if (at) fieldProblem(f, at, `${err.message.replace(/[.\s]*$/, '')}.`); else fail(err);
      b.disabled = false; b.innerHTML = label;
    }
  });
  box.addEventListener('input', (e) => { const f = e.target.closest('[data-rep-form]'); if (f) fieldProblem(f); });
  box.addEventListener('change', async (e) => {
    const el = e.target.closest('[data-rep-on]');
    if (!el) return;
    const st = now.get(el.closest('[data-rep]').dataset.rep);
    const start = el.checked && st.pending && !st.snapshot ? await askStart(st) : 'all';
    if (!start) { el.checked = false; return; }
    el.disabled = true;
    try {
      const next = await put(st.id, el.checked ? { on: true, start } : { on: false });
      show({ ...next, busy: next.busy || (next.on && next.pending > 0) });
    } catch (err) { el.checked = !el.checked; fail(err); }
    el.disabled = false;
  });
  box.addEventListener('click', async (e) => {
    const st = now.get(e.target.closest('[data-rep]')?.dataset.rep);
    if (!st) return;
    if (e.target.closest('[data-rep-send]')) {
      show({ ...st, busy: true });
      try {
        const r = await api(url(st.id, `/send${st.snapshot ? '?all=true' : ''}`), { method: 'POST' });
        show(r);
        if (r.last?.sent) toast(r.snapshot ? `Sent to ${r.label}` : `Sent ${plural(r.last.sent, r.unit)} to ${r.label}`);
      } catch (err) { fail(err); refresh(st.id); }
    } else if (e.target.closest('[data-rep-off]')) {
      if (!(await confirmBox(`${BRAND.name} stops sending to ${esc(st.label)} and forgets its details. What ${esc(st.label)} already has stays there.`, { ok: 'Disconnect', danger: true, title: `Disconnect ${st.label}?` }))) return;
      try { redraw(await api(url(st.id), { method: 'DELETE' })); } catch (err) { fail(err); }
    }
  });
  for (const el of $$('[data-rep]', box)) if (now.get(el.dataset.rep)?.busy) show(now.get(el.dataset.rep));
}
