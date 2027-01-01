import {
  $, esc, fmtMin, fmtHours, ago, fmtDate, fmtTime, plat, platDot, platIcon, STATUSES, cover, icon, api, toast, fail, modal,
  rerender, state, syncMessage, importing, plural, dayLabel, refreshYear, haptic, stillWanted,
} from '../app.js';
import { barChart, sparkline, heatmap, topList, platformLegend, mountCharts } from '../charts.js';
import { mountSuggest } from '../suggest.js';
import { firstImport, showHours, arrow, stackedSeries, estimatedLegend, kpi, hoursVal, sessionRows, groupByDay, addPlaySheet, bindSessionEdits, H, D, dayKey, saveSettings } from './shared.js';
import { accountModal, signInNote, pendingSignIn } from './accounts.js';
import { stillPlayingSheet, whichDaysSheet, statusSuggestSheet, REVIEW_PAGE_SIZE } from './fix.js';
import { addGameModal } from './when.js';
import { BRAND } from '../brand.js';
import { PHONE_LAYOUT } from '../device.js';
import { shows, showsTrophy, showsFact, allTrophies } from '../show.js';

// =====================================================================
// Dashboard
// =====================================================================
/** How often a schedule syncs, and that in words: [ms, 'daily'] (null: manual only). */
function scheduleEvery(s) {
  const n = Math.max(1, Math.floor(Number(s.schedule_every) || 1));
  switch (s.schedule_mode) {
    case 'hourly': return [H, 'hourly'];
    case 'hours': return [n * H, n === 1 ? 'hourly' : `every ${n} hours`];
    case 'daily': return [D, 'daily'];
    case 'days': return [n * D, n === 1 ? 'daily' : `every ${n} days`];
    case 'weekly': return [7 * D, 'weekly'];
    case 'monthly': return [31 * D, 'monthly'];
    default: return null;
  }
}
/** "4:00 AM" within a day, else the date. */
const soon = (t) => (t - Date.now() < D ? fmtTime(t) : `${fmtDate(t)} ${fmtTime(t)}`);

/**
 * Is tracking working? bad: an account's last sync failed; warn: accounts paused, or a sync is
 * overdue by half its interval again; good: up to date. Null without accounts.
 */
function trackingHealth(accounts) {
  if (!accounts.length) return null;
  const on = accounts.filter((a) => a.enabled);
  // Fictitious accounts are paused by design. Real libraries still need sync warnings.
  if (!on.length && window.vestigoApp?.demo) return null;
  const failing = on.filter((a) => a.last_status === 'error' && !a.syncing);
  if (failing.length) return { level: 'bad', text: `${failing[0].name} sync failed${failing.length > 1 ? ` (+${failing.length - 1} more)` : ''}`, action: 'Fix' };
  const warning = on.find(a => a.last_status === 'warning' && !a.syncing && importing(a.last_error) == null);
  if (warning) return { level: 'warn', text: `${warning.name} needs attention`, action: 'Accounts' };
  const waiting = on.find(a => a.sign_in?.waiting);
  if (waiting) return { level: 'warn', text: `${waiting.name} is waiting for iCloud Keychain`, action: 'Accounts' };
  const paused = accounts.length - on.length;
  if (paused) return { level: 'warn', text: `${plural(paused, 'account')} paused`, action: 'Resume' };
  if (on.some((a) => a.syncing)) return { level: 'good', text: 'Syncing now' };
  const pulled = on.filter((a) => !a.push);
  const unreported = on.find(a => a.push && !a.last_sync_at);
  const late = pulled.map((a) => ({ a, every: scheduleEvery(a.schedule || state.settings || {}) }))
    .filter(({ a, every }) => every && a.last_sync_at && Date.now() - a.last_sync_at > 1.5 * every[0])
    .sort((x, y) => x.a.last_sync_at - y.a.last_sync_at);
  if (pulled.length) {
    const pending = pulled.find(a => a.last_status === 'pending');
    if (pending) return { level:'warn', text:`${pending.name} sign-in hasn’t been checked yet` };
    const waiting = pulled.find(a => !a.last_sync_at);
    if (waiting) return { level:'warn', text:`${waiting.name} hasn’t synced yet` };
    if (late.length) {
      const { a, every } = late[0];
      const text = state.runtime === 'ios' || pulled.length > 1
        ? `${a.name} last synced ${ago(a.last_sync_at)}` : `Last sync ${ago(a.last_sync_at)} (expected ${every[1]})`;
      return { level:'warn', text };
    }
    const partial = pulled.find(a => a.last_status === 'warning' && importing(a.last_error) != null);
    if (partial) return { level: 'progress', text: `${partial.name} importing · ${plural(importing(partial.last_error), 'title')} left` };
  }
  if (unreported) return { level:'progress', text:`${unreported.name} is waiting for its first report` };
  if (pulled.length) {
    // One recently updated account cannot vouch for every other service.
    const oldest = pulled.reduce((a,b) => a.last_sync_at < b.last_sync_at ? a : b);
    if (pulled.length > 1) return { level:'good', text:`${plural(pulled.length,'account')} synced · oldest sync ${ago(oldest.last_sync_at)}` };
    if (state.runtime === 'ios') return { level:'good', text:'Last sync ' + ago(oldest.last_sync_at) };
  }
  if (!pulled.length) return { level:'good', text:`Last report ${ago(Math.max(...on.map(a => a.last_sync_at)))}` };
  const last = pulled[0].last_sync_at;
  const next = Math.min(...pulled.map((a) => a.next_sync_at || Infinity));
  return { level: 'good', text: ['Up to date', `synced ${ago(last)}`, Number.isFinite(next) && `next\u00a0${soon(next).replace(/ /g, '\u00a0')}`].filter(Boolean).join(' · ') };
}

// ---------- first run: a checklist of what is really there ----------
const OVERVIEW_KEY = 'vg-library-overview';
let overviewDismissed = false;
const FIRSTRUN = 'vg-firstrun'; // '1' while this device shows the checklist, 'done' once it is dismissed
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

async function checklistData(accounts, hasData, pre = {}) {
  const [syncs, dupes, hist] = await Promise.all([
    accounts.length ? api(`/syncs?limit=${Math.max(10, accounts.length * 3)}`).catch(() => []) : [],
    'dupes' in pre ? pre.dupes : hasData ? api('/duplicates?summary=true').catch(() => null) : null,
    'hist' in pre ? pre.hist : hasData ? api('/history/summary').catch(() => null) : null,
  ]);
  return { accounts, hasData, syncs, dupes, hist, platNames: pre.platNames || knownPlatNames };
}

let knownPlatNames = []; // the platforms this server or iPhone can read, kept for the checklist's live updates

/** "Steam, Xbox, PlayStation or Nintendo" */
const platList = (names, last = 'or') => (names.length > 1 ? `${names.slice(0, -1).join(', ')} ${last} ${names.at(-1)}` : names[0] || '');

/** First run: what Vestigo does, in three steps, with a worked example of the third. */
function howItWorks(platNames) {
  const step = (n, title, text) => `<li><span class="hiw-n" aria-hidden="true">${n}</span><div><b>${title}</b><div class="small muted">${text}</div></div></li>`;
  return `<section class="hiw" aria-labelledby="hiw-h"><h2 id="hiw-h" class="hiw-h">How ${BRAND.name} works</h2><ol>
    ${step(1, 'Connect your accounts', `${esc(platList(platNames, 'and') || 'Your platforms')}. ${BRAND.name} only reads your own play.`)}
    ${step(2, 'Your history comes in', `${BRAND.name} imports the games and hours each platform shares. Older dates may be estimates.`)}
    ${step(3, 'New play becomes sessions', `When a game’s playtime increases, ${BRAND.name} records the difference as a session.
      <span class="hiw-ex"><span>Hades</span><span>41h 20m</span>${icon('arrowR', 'ic-inline')}<span>43h 00m</span><span class="hiw-eq">= 1h 40m session</span></span>`)}
  </ol></section>`;
}

function firstActions(accounts, platforms) {
  const pending = firstImport(accounts);
  const tile = { accounts: 'var(--accent)', plus: '#22c55e', book: '#f59e0b', upload: '#0ea5e9' }; // Import's is the one it has in Settings
  const label = (name, detail, symbol) => `<span class="mi set-ic" style="--c:${tile[symbol]}" aria-hidden="true">${icon(symbol)}</span><span class="grow"><strong>${name}</strong><span class="first-detail" id="first-${symbol}">${detail}</span></span>${icon('chevR','ic-16')}`;
  return `<h2 id="ck-title">Getting started</h2>
    <div class="first-actions">
      ${pending
        ? `<a class="btn first-connect" href="/accounts" data-link aria-label="Check accounts" aria-describedby="first-accounts">${label('Check accounts',pending.text,'accounts')}</a>`
        : `<button class="btn first-connect" data-ck="connect" aria-label="Connect an account" aria-describedby="first-accounts">${label('Connect an account',esc(platList(platforms.length > 5 ? [...platforms.slice(0, 4), `${platforms.length - 4} more`] : platforms) || 'Import games and hours'),'accounts')}</button>`}
      <button class="btn" id="dash-log" aria-label="Add play" aria-describedby="first-plus">${label('Add play','Say what you played, like “2 hours of Hades”','plus')}</button>
      <a class="btn" href="/librarian/remember" data-link aria-label="Remember old games" aria-describedby="first-book">${label('Remember old games','Pick a console. Dates and hours are optional.','book')}</a>
      <a class="btn" href="/settings#import" data-link aria-label="Import CSV / JSON" aria-describedby="first-upload">${label('Import CSV / JSON','From a spreadsheet, Playnite, GameTrack and more','upload')}</a>
    </div>`;
}

/** The steps, each done or not from the data: connect, first import (per account, live), duplicates, history dating, a password. */
function checklist({ accounts, hasData, syncs, dupes, hist, platNames = [] }, { first = false } = {}) {
  const connected = accounts.length > 0;
  // An account whose first check failed is saved, not connected: its error stays on step 1.
  const reads = accounts.some((a) => a.push || a.last_sync_at || !['error', 'pending'].includes(a.last_status));
  // A person can build a full library by hand or from a file.
  const manual = hasData && !connected;
  const pendingImport = accounts.some(a => a.enabled &&
    (a.syncing || !a.last_sync_at || ['pending', 'error', 'warning'].includes(a.last_status)));
  const status = (a) => {
    const s = syncs.find((x) => x.account_id === a.id);
    if (a.syncing || s?.status === 'running') return ['pulse', a.push ? 'Waiting for a report…' : 'Importing your library…'];
    if (!a.enabled) return ['', 'Paused'];
    if (a.last_status === 'pending') return ['', pendingSignIn(a)];
    if (a.last_status === 'error') return ['bad', `Failed: ${syncMessage(a.last_error) || 'see Accounts'}`];
    if (a.last_status === 'warning') return [importing(a.last_error) == null ? 'warn' : '', syncMessage(a.last_error, a) || 'Check Accounts'];
    if (s) return ['good', `${plural(s.games_seen || 0, 'game')} ${a.push ? 'reported' : 'imported'}`];
    return ['', a.push ? 'Waiting for the first report' : 'Waiting for the first sync'];
  };
  const nd = dupes ? dupes.counts.suggestions + dupes.counts.double_counted + (dupes.counts.different_games || 0) : 0;
  const rows = hist?.rows || [];
  const histMin = rows.reduce((t, r) => t + r.minutes, 0);
  const solid = rows.filter((r) => r.confidence === 'high' || r.confidence === 'medium').reduce((t, r) => t + r.minutes, 0);
  const pctSolid = histMin ? Math.round((solid / histMin) * 100) : 100;
  const progress = () => `<ul class="ck-acc">${accounts.map((a) => { const [cls, t] = status(a); return `<li class="${cls}">${platDot(a.platform)}<b>${esc(a.name)}</b><span>${esc(t)}</span></li>`; }).join('')}</ul>`;
  const connect = `<button class="btn sm primary" data-ck="connect">${icon('plus')}Connect an account</button>`;
  const platforms = esc(platList(platNames) || 'Your game platforms');
  const later = `${platNames.length ? `With ${platforms} connected, ` : 'Once an account is connected, '}games and new play come in by themselves.`;
  const steps = [
    { title: 'Connect an account', done: reads,
      text: reads ? esc(accounts.map((a) => a.name).join(', ')) : connected ? progress()
        : manual ? `Optional. ${later}`
          : `${platforms}. Each takes a minute or two, and Connect shows you how.`,
      act: connected ? '<a class="btn sm primary" href="/accounts" data-link>Check accounts</a>' : connect },
    ...(manual ? [] : [{ title: 'First import', done: connected && hasData && !pendingImport,
      text: reads ? progress() : 'Your library and lifetime hours arrive with the first sync, dated as history.' }]),
    { title: 'Review duplicates', done: hasData && !!dupes && !nd,
      text: !hasData ? 'Editions and copies on several platforms, looked for after the import.' : !dupes ? 'Couldn’t check for duplicates.' : nd ? `${plural(nd, 'possible duplicate')} found` : 'No possible duplicates found',
      act: hasData && !dupes ? '<a class="btn sm" href="/librarian/duplicates" data-link>Check duplicates</a>' : hasData && nd ? '<a class="btn sm" href="/librarian/duplicates" data-link>Review</a>' : '' },
    { title: 'Date old playtime', done: hasData && !!hist && pctSolid >= 80,
      text: !hasData ? 'Hours played before tracking are dated from what the platforms report.' : !hist ? 'Couldn’t check play dates.' : histMin ? `${fmtMin(histMin)} already counts toward your total. ${pctSolid}% has reliable dates. Add more dates if you remember them.` : 'No history before tracking to date',
      act: hasData && !hist ? '<a class="btn sm" href="/librarian/dates" data-link>Check dates</a>' : hasData && pctSolid < 80 ? '<a class="btn sm" href="/librarian/dates" data-link>Date old games</a>' : '' },
    ...(state.authEnabled || state.runtime === 'ios' ? [] : [{ title: 'Protect with a password', done: false, text: 'Until you set one, anyone who can reach this server can see and change your data.', act: `<a class="btn sm" href="/settings#security" data-link>${icon('key')}Set a password</a>` }]),
  ];
  const active = steps.findIndex((s) => !s.done);
  const done = steps.filter((s) => s.done).length;
  // A library made by hand with nothing left to check: only the offer to connect stays, until it is dismissed.
  if (manual && !first && done === steps.length - 1) {
    return `<div class="ck-h"><h2 id="ck-steps">${steps[0].title}</h2><span class="small muted">Optional</span><button class="btn ghost sm" data-ck="dismiss">Dismiss</button></div>
      <div class="row wrap ck-connect"><p class="small muted grow">${later}</p>${connect}</div>`;
  }
  const list = `<div class="ck-h"><h2 id="ck-steps">${first ? 'Account setup' : 'Finish setting up'}</h2><span class="small muted">${done} of ${steps.length} done</span>${first ? '' : '<button class="btn ghost sm" data-ck="dismiss">Dismiss</button>'}</div>
    <ol class="checklist" aria-labelledby="ck-steps">${steps.map((s, i) => `<li class="ck${s.done ? ' done' : ''}${i === active ? ' active' : ''}"${i === active ? ' aria-current="step"' : ''}><span class="ck-n" aria-hidden="true">${s.done ? icon('check') : i + 1}</span><div class="grow"><b>${s.title}</b><span class="vh">${s.done ? ', done' : i === active ? ', next' : ''}</span><div class="small muted">${s.text}</div></div>${s.act && !s.done && !(first && i === 0) ? s.act : ''}</li>`).join('')}</ol>`;
  if (!first) return list;
  const security = state.authEnabled || state.runtime === 'ios' ? '' :
    '<p class="small first-protect">Anyone who can reach this server can change your library. <a class="link" href="/settings#security" data-link>Set a password</a></p>';
  return firstActions(accounts,platNames) + security + (connected ? list :
    `<details class="first-guide"><summary>How account setup works${icon('chevR', 'ic-16')}</summary>${list}${howItWorks(platNames)}</details>`);
}

/** Connect opens the dialog right here, Dismiss hides the checklist for good; while an import runs the checklist follows it. */
function bindChecklist(root, hasData, syncing) {
  const host = root.querySelector('#checklist');
  if (!host) return;
  host.addEventListener('click', async (e) => {
    if (e.target.closest('#dash-log')) return addPlaySheet();
    const b = e.target.closest('[data-ck]');
    if (!b) return;
    if (b.dataset.ck === 'connect') {
      b.disabled = true;
      try {
        const platforms = await api('/platforms');
        if (!platforms?.length) throw new Error('No platforms available yet. Try again.');
        if (b.isConnected) accountModal(platforms);
      } catch (err) { if (b.isConnected) fail(err); }
      finally { b.disabled = false; }
    }
    if (b.dataset.ck === 'dismiss') { lsSet(FIRSTRUN, 'done'); host.remove(); toast('Checklist dismissed'); }
  });
  const follow = async () => {
    if (!host.isConnected) return;
    const accs = await api('/accounts').catch(() => null);
    if (!accs || !host.isConnected) return;
    const games = hasData || (await api('/stats/lifetime').catch(() => ({ games: 0 }))).games > 0;
    if (!hasData && games && !accs.some((a) => a.syncing)) { rerender(); return; } // the import is in: the full Home
    const data = await checklistData(accs, games);
    if (!host.isConnected) return;
    host.innerHTML = checklist(data, { first: !hasData });
    if (accs.some((a) => a.syncing)) setTimeout(follow, 2500);
  };
  if (syncing) setTimeout(follow, 2500);
}
/**
 * "▲ 1h 20m vs last week · 3 games · 5 sessions". Like with like: this week so far (it starts on the
 * day set in Settings) against the same days of last week, tracked play only, as the heading.
 */
function weekLine(d) {
  const wk = d.week;
  const tracked = new Map(d.month.series.map((x) => [x.key, x.minutes - (x.estimated || 0)]));
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const days = ((today.getDay() - (state.settings?.week_starts_on ?? 1) + 7) % 7) + 1; // so far, today included
  let before = 0;
  for (let i = 0; i < days; i++) before += tracked.get(dayKey(today.getTime() - (7 + i) * D)) || 0;
  const diff = Math.round(wk.total_minutes - before);
  if (!diff && !wk.total_minutes && !wk.sessions) return `${plural(d.lifetime.games, 'game')} in your library`;
  const played = `${plural(wk.games_played, 'game')} · ${plural(wk.sessions, 'session')}`;
  if (!shows('comparisons')) return played;
  const delta = diff ? `${icon(diff > 0 ? 'up' : 'down', 'ic-inline')}<span class="vh">${diff > 0 ? 'up' : 'down'}</span> ${fmtMin(Math.abs(diff))} vs last week` : 'Same as last week';
  return `${delta} · ${played}`;
}
// A library can already be full on a new browser. Reuse the summary here so
// the first useful action never has to wait for another library search.
function libraryOverview(life, headline) {
  const href = (platform) => {
    const q = new URLSearchParams();
    if (platform) q.set('platform', platform);
    if (state.settings?.library_hide_unplayed) q.set('played', '');
    return '/library' + (q.size ? '?' + q : '');
  };
  const tag = headline ? 'h1' : 'h2';
  const excludedOnly = !life.total_minutes && life.excluded_minutes > 0;
  const total = life.total_minutes ? `${fmtMin(life.total_minutes, { precise:true })} total`
    : excludedOnly ? `${fmtMin(life.excluded_minutes, { precise:true })} excluded from totals`
    : life.games_played ? 'Hours unknown' : 'No playtime recorded yet';
  const allHidden = life.games > 0 && life.hidden_games === life.games;
  const about = allHidden ? 'All your games are hidden. View them without changing which games are hidden.'
    : excludedOnly ? 'Your playtime is saved. Check which copies count before adding more hours.'
    : !life.total_minutes && life.games_played ? 'Your progress counts even without hours. Add the time only if you remember it.'
    : !life.total_minutes ? 'Find a game to add past play, or log your next session.'
    : !life.sessions ? 'Past hours already count. This week shows only tracked sessions.'
    : '';
  const platforms = allHidden ? [] : life.platforms.slice(0, 4);
  return `<section class="card library-overview" aria-label="Your library">
    <div class="lo-summary">
      <div class="eyebrow">Your library</div>
      <button id="lo-dismiss" class="btn ghost icon" aria-label="Dismiss library overview" title="Dismiss library overview">${icon('x')}</button>
      <${tag}>${plural(life.games, 'game')}</${tag}>
      <div class="lo-stats">${total}${life.assumed_minutes ? ` including ${fmtMin(life.assumed_minutes, { precise:true })} estimated` : ''}${life.games_played ? ` · ${life.games_played.toLocaleString()} played` : ''}</div>
      ${about ? `<p class="small muted">${about}</p>` : ''}
      ${life.total_minutes || life.excluded_minutes || life.hidden_games ? `<button type="button" class="link linkbtn hours-link" id="lo-hours">How hours add up ${icon('chevR','ic-14')}</button>` : ''}
    </div>
    <div class="lo-go">
      <div class="lo-actions">
        ${allHidden ? '<a class="btn primary" href="/library?hidden=only&amp;played=" data-link>View hidden games</a>' : `<button type="button" class="btn${life.total_minutes ? '' : ' primary'}" data-action="palette">${icon('search')}Find a game</button>
        <a class="btn" href="${href()}" data-link>Browse library</a>`}
        <button class="btn lo-add" id="fab-log">${icon('plus')}Add play</button>
      </div>
      ${platforms.length > 1 ? `<nav aria-label="Browse by platform">${platforms.map(({platform}) =>
        `<a data-link href="${esc(href(platform))}">${platDot(platform)}${esc(plat(platform).label)}</a>`).join('')}</nav>` : ''}
    </div>
  </section>`;
}

// Account problems need a visible way out even if there are dozens of library suggestions.
function attentionPanel(attention, sample, notice) {
  if (!attention.length) return '';
  const bad = attention.some(x => x[4] === 'bad');
  const title = notice ? 'Account checks' : sample ? 'Try these features' : 'Library suggestions';
  const items = `<div class="attn" role="group" aria-label="${title}">${attention.map(([href, ic, what, act, cls = '']) => (href.startsWith('#')
        ? `<button type="button" class="attn-card ${cls}" data-attn="${href.slice(1)}">${icon(ic)}<span class="grow"><b>${what}</b><span class="small muted">${act}</span></span>${icon('chevR', 'ic-16')}</button>`
        : `<a class="attn-card ${cls}" href="${href}" data-link>${icon(ic)}<span class="grow"><b>${what}</b><span class="small muted">${act}</span></span>${icon('chevR', 'ic-16')}</a>`)).join('')}</div>`;
  if (notice && attention.length === 1) return `<section class="card fixes dash-alert${bad ? ' bad' : ''}">${items}</section>`;
  return `<details class="card fixes${bad ? ' bad' : ''}"${notice || attention.length === 1 || !matchMedia(PHONE_LAYOUT).matches ? ' open' : ''}>
    <summary>${notice ? '<span class="fx-dot" aria-hidden="true"></span>' : icon('book','ic-16')}
      <b>${title}</b><span class="small muted grow">${sample ? '' : attention.length}</span>${icon('chevD','ic-16 fx-chev')}</summary>
    ${items}</details>`;
}

export async function dashboard(view, stale) {
  const layout = parseLayout(state.settings?.dashboard_layout);
  const on = new Set(layout.filter((x) => x.on).map((x) => x.key));
  const year = new Date().getFullYear();
  // (on January 1 the new year is blank: the calendar stays on the year just over until there is play in this one)
  const calendar = async () => {
    const h = await api(`/stats/heatmap?year=${year}`);
    if (Object.keys(h.days).length || new Date().getMonth()) return h;
    const before = await api(`/stats/heatmap?year=${year - 1}`);
    return Object.keys(before.days).length ? before : h;
  };
  // What the sections need is asked for with the summary, not after it has answered. A device
  // still showing the first-run checklist may have an empty library, which draws none of it:
  // there it waits for the summary to say so. The server works out one answer at a time, and of
  // requests that reach it together it may take a slow one first: so the slow sections (Last week,
  // Did you know, the Trophy case: a second or more on a big library right after a sync) are asked
  // for only once the rest has answered, and the page is drawn without waiting for them; they fill
  // their places as they come in.
  const fast = () => Promise.all([
    on.has('heatmap') ? calendar().catch(() => null) : null,
    on.has('backlog') ? api('/games?status=playing,backlog&sort=recent&limit=16').catch(() => null) : null,
    api('/duplicates?summary=true').catch(() => null),
    api('/history/summary').catch(() => null),
    api('/summary/brief').catch(() => null),
    api('/still-playing').catch(() => null),
    api('/which-days').catch(() => null),
    api('/same-play').catch(() => null),
    api('/statuses/suggestions?summary=true').catch(() => null), // (a big library's whole list was most of what this page downloaded)
  ]);
  const slow = () => ({
    recap: on.has('recap') ? api('/summary/week?weeks_ago=1').catch(() => null) : null,
    facts: on.has('facts') ? api('/stats/facts?limit=4').catch(() => null) : null,
    almost: on.has('almost') ? api(`/stats/milestones?limit=${allTrophies() ? 1 : 40}`).catch(() => null) : null,
  });
  const summary = api('/summary');
  const years = reviewYear() ? refreshYear() : null; // (whether that year has play to review)
  const early = lsGet(FIRSTRUN) === '1' ? null : fast();
  const d = await summary;
  if (stale()) return;
  const hasData = d.lifetime.games > 0;
  // before the first import there is nothing to tidy: the sidebar leaves that group out until then
  document.documentElement.classList.toggle('no-data', !hasData);
  const greeting = (() => { const h = new Date().getHours(); return h < 5 ? 'Late night session?' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; })();
  const syncing = d.accounts.some((a) => a.syncing);

  if (!hasData && state.household?.me && !d.accounts.length) {
    view.innerHTML = `<div class="page-h"><div><h1>Welcome, ${esc(state.household.me.name)}</h1>
      <p>Your games, notes and playtime are private to your library.</p></div></div>
      <div class="card hh-stack"><h2>Start your library</h2>
      <p class="muted">Add a game by hand or bring in your own play history.</p>
      <div class="row wrap"><button type="button" class="btn primary" id="hh-first">${icon('plus')}Add your first game</button>
      <a class="btn" href="/accounts" data-link>My accounts</a>
      <a class="btn" href="/settings#household" data-link>Shared games</a></div></div>`;
    view.querySelector('#hh-first').onclick = () => addGameModal().catch(fail);
    return;
  }
  if (!hasData) {
    lsSet(FIRSTRUN, lsGet(FIRSTRUN) === 'done' ? 'done' : '1');
    const plats = await api('/platforms').catch(() => []);
    const platNames = plats.filter((p) => !p.push).map((p) => p.label);
    knownPlatNames = platNames;
    const ck = await checklistData(d.accounts, false, { platNames });
    if (stale()) return;
    view.innerHTML = `<div class="page-h"><div><h1>Welcome to ${BRAND.name}</h1><p>${window.vestigoApp?.readOnly ? 'No games here yet.' : ck.accounts.length ? 'You can also add games by hand at any time.' : 'Build your play history. Connecting an account is optional.'}</p></div></div>
      <div class="card onboard fade-in"><div id="checklist">${checklist(ck, { first: true })}</div></div>`;
    bindChecklist(view, false, syncing);
    return;
  }

  const wk = d.week; const mo = d.month;
  const streak = mo.streaks.current;
  const [heat, upNext, dupes, hist, brief, still, gaps, same, sugg] = await (early || fast());
  await years;
  if (stale()) return;
  const asked = { slow: slow() };
  // a slow section that answers within a moment is drawn with the page (no card popping in when
  // the answers were ready); the others get a place, filled when they come
  const ready = {};
  const pending = Object.entries(asked.slow).filter(([, p]) => p).map(([k, p]) => p.then((v) => { ready[k] = { v }; }));
  await Promise.race([Promise.all(pending), new Promise((r) => setTimeout(r, 150))]);
  // the first-run checklist stays on Home (on the device that saw it) until it is dismissed
  const ck = lsGet(FIRSTRUN) === '1' ? checklist(await checklistData(d.accounts, true, { dupes, hist })) : '';
  if (stale()) return;
  const health = trackingHealth(d.accounts);
  const sample = window.vestigoApp?.demo === true;
  const overview = !sample && lsGet(FIRSTRUN) == null && !overviewDismissed && !lsGet(OVERVIEW_KEY)
    && (!state.settings?.dashboard_layout || state.settings.dashboard_layout === DEFAULT_LAYOUT);
  const lead = overview && !d.lifetime.sessions && !brief?.text;
  // things to look at, each only while there is something to do
  const nDupes = dupes ? dupes.counts.suggestions + dupes.counts.double_counted + (dupes.counts.different_games || 0) : 0;
  const nRough = (hist?.rows || []).filter((r) => r.confidence === 'low').reduce((t, r) => t + r.entries, 0);
  const attention = [
    // a sign-in to renew (turned down, or running out within 10 days): its own fix, in its own words
    ...d.accounts.map((a) => [a, signInNote(a)]).filter(([, n]) => n).map(([, n]) => ['/accounts', 'info', esc(n.title), esc(n.todo), n.level === 'bad' ? 'bad' : '']),
    health && ['warn', 'bad'].includes(health.level) && !(health.level === 'bad' && d.accounts.filter((a) => a.enabled && a.last_status === 'error' && !a.syncing).every((a) => a.sign_in?.problem))
      && ['/accounts', health.level === 'bad' ? 'info' : 'sync', ...healthFix(health, d.accounts), health.level === 'bad' ? 'bad' : ''],
    // only a real double count says "counted twice": merge suggestions are separate copies, each counted once
    nDupes && ['/librarian/duplicates', 'dupes', dupes.counts.double_counted
      ? `${plural(dupes.counts.double_counted, 'pair')} of copies may count the same hours twice`
      : (nDupes === 1 ? 'A possible duplicate' : `${nDupes} possible duplicates`), dupes.counts.double_counted ? 'Compare hours before excluding a copy' : 'Merge copies of one game, or keep them apart'],
    nRough && ['/librarian/dates', 'history', `${plural(nRough, 'entry', 'entries')} with uncertain dates`, 'These hours already count. Add dates to improve your charts.'],
    same?.items?.length && [`/game/${same.items[0].game_id}`, 'dupes', (() => { const n = new Set(same.items.map((x) => x.game_id)).size; return n === 1 ? `${esc(same.items[0].title)}: the same play twice?` : `${n} games may count the same play twice`; })(), 'Both count until you say if it was one play or two'],
    gaps?.items?.length && ['#which-days', 'clock', (() => { const n = new Set(gaps.items.map((x) => x.game_id)).size; return n === 1 ? `Which days did you play ${esc(gaps.items[0].title)}?` : `${n} games played over days without a sync`; })(), `${fmtMin(gaps.items[0].minutes)} came in at once: spread over those days until you say`],
    // statuses for a library that has hardly any (a new one, an import): not a nag on a library you keep yourself
    sugg?.total >= 3 && (d.lifetime.status?.unset || 0) >= d.lifetime.games / 2 ? ['#status-suggest', 'library', ...suggestPrompt(sugg)]
      // (on any library: a Backlog or Paused game you have taken up again, in the same list)
      : (() => { const m = (sugg?.items || []).filter((x) => x.from); return m.length && ['#status-suggest', 'library', m.length === 1 ? `Playing ${esc(m[0].title)} again?` : `${m.length} games you are playing are still marked Backlog or Paused`, m.length === 1 ? esc(m[0].why) : 'Move them to Playing'] })(),
    still?.items?.length && ['#still-playing', 'clock', still.items.length === 1 ? `Still playing ${esc(still.items[0].title)}?` : `${still.items.length} games marked Playing, not played in 3 months`, 'Say if you still are'],
    d.errors_24h && ['/system', 'info', `${plural(d.errors_24h, 'problem')} checking your accounts today`, 'See the log', 'bad'],
  ].filter(Boolean).filter(([href]) => shows('tidy') || href === '/accounts' || href === '/system');
  const isNotice = ([href]) => !sample && (href === '/accounts' || href === '/system');
  const noTracked = !wk.sessions && !mo.tracked_minutes;
  // Jump back in: games with real play in the last two weeks; a 1-minute launch is not one to jump back into
  // (when every game is that small, they still show: the row is never empty while there was play)
  const JUMP_MIN = 15;
  const jump = d.now_playing.some((g) => g.recent_minutes >= JUMP_MIN) ? d.now_playing.filter((g) => g.recent_minutes >= JUMP_MIN) : d.now_playing;
  const playingNow = (d.playing_now || []).filter((p) => p.source !== 'timer');
  const html = {
    kpis: () => `<div class="kpis${shows('streaks') ? '' : ' k4'} fade-in">
      ${kpi(wk.range?.from && new Date().getDay() !== new Date(wk.range.from).getDay() ? `Since ${new Date(wk.range.from).toLocaleDateString(undefined, { weekday: 'long' })}` : 'This week', fmtMin(wk.total_minutes), noTracked ? 'Sessions appear after you play' : `${plural(wk.sessions, 'session')} · ${plural(wk.games_played, 'game')}`, sparkline(Array.from({ length: 7 }, (_, i) => wk.series[i]?.minutes ?? 0)), 'feature')}
      ${kpi('Today', fmtMin(d.today.total_minutes), d.today.top_games[0] ? esc(d.today.top_games[0].title) : 'Nothing yet')}
      ${kpi('Last 30 days', hoursVal(mo.tracked_minutes), mo.estimated_minutes ? `tracked only · ${fmtMin(mo.avg_per_day_minutes)}/day · +${fmtHours(mo.estimated_minutes)}h est.` : `${fmtMin(mo.avg_per_day_minutes)}/day avg`)}
      ${!shows('streaks') ? '' : streak ? kpi('Streak', `${streak.toLocaleString()}<small> day${streak === 1 ? '' : 's'}</small>`, `Best: ${plural(mo.streaks.longest, 'day')}`)
        : kpi('Best streak', `${mo.streaks.longest.toLocaleString()}<small> day${mo.streaks.longest === 1 ? '' : 's'}</small>`, mo.streaks.longest ? 'Play today to start a new one' : 'Days in a row with play')}
      ${kpi('Lifetime', hoursVal(d.lifetime.total_minutes), `${d.lifetime.games_played.toLocaleString()} of ${plural(d.lifetime.games, 'game')} played${d.lifetime.assumed_minutes ? ` · ${fmtHours(d.lifetime.assumed_minutes)}h estimated from achievements` : ''}`)}
    </div>`,
    // (a game on the play timer has the timer's own bar, on every page)
    live: () => (playingNow.length ? `<div class="card live-card"><div class="row wrap">${playingNow.map((p) => `<a class="row" href="${p.game_id ? `/game/${p.game_id}` : '/accounts'}" data-link style="min-width:0;flex:1">${cover({ title: p.title, cover_url: p.cover_url }, '', 'width:44px;')}<div style="min-width:0"><div class="small" style="color:var(--good);font-weight:700"><span class="live-dot"></span>Playing now · ${esc(p.account_label || plat(p.platform).label)}</div><div class="ttl ellipsis" style="font-weight:700">${esc(p.title)}</div><div class="tiny muted">for ${fmtMin(Math.max(1, p.minutes))}</div></div></a>`).join('')}</div></div>` : ''),
    suggest: () => d.lifetime.hidden_games === d.lifetime.games || !d.lifetime.platforms.length ? '' : '<div class="card sg" id="dash-suggest" role="region" aria-labelledby="sg-h"></div>',
    jump: () => (jump.length ? `<div class="card"><div class="card-h"><h2>Jump back in</h2><a href="/library?sort=trending" data-link>See all</a></div>
      <div class="carousel">${jump.map((g) => `<a class="tile" href="/game/${g.id}" data-link>${cover(g)}<div class="t">${esc(g.title)}</div><div class="m">${g.platforms.map(platDot).join('')} ${fmtMin(g.recent_minutes)} in 2 wks</div></a>`).join('')}</div></div>` : ''),
    chart: () => `<div class="card"><div class="card-h"><h2>Last 30 days</h2><a href="/stats" data-link>Activity${arrow()}</a></div>
        ${barChart(stackedSeries(mo), { size: 'card', title: 'Playtime per day, last 30 days' })}${platformLegend(mo.platforms, estimatedLegend(mo))}</div>`,
    top: () => `<div class="card"><div class="card-h"><h2>Top games, last 30 days</h2></div>
        ${mo.top_games.length ? topList(mo.top_games, { coverFn: (g) => cover(g), limit: 6 }) : '<p class="muted">No play in the last 30 days.</p>'}</div>`,
    recent: () => `<div class="card"><div class="card-h"><h2>Recent sessions</h2><a href="/sessions" data-link>All sessions${arrow()}</a></div>
        <div class="list dated" id="dash-recent">${d.recent_sessions.length ? groupByDay(d.recent_sessions.slice(0, 6)).map((grp) => `<div class="day-h"><span>${dayLabel(grp.day)}</span><span>${fmtMin(grp.minutes)}</span></div>${sessionRows(grp.items, { dated: true })}`).join('') : '<p class="muted">No sessions yet. Use Add play to log a session. Past hours on their own don’t create sessions.</p>'}</div></div>`,
    accounts: () => `<div class="card"><div class="card-h"><h2>Accounts</h2><a href="/accounts" data-link>Manage${arrow()}</a></div>
        <div class="list">${d.accounts.map((a) => `<div class="item">${platIcon(a.platform)}
          <div class="grow"><div class="ttl ellipsis">${esc(a.name)}</div><div class="sub">${a.syncing ? '<span class="pulse">Syncing…</span>' : state.runtime === 'ios' && !a.enabled ? 'Automatic checks off'
            : a.last_status === 'pending' ? esc(pendingSignIn(a))
            : a.last_status === 'error' ? `<span style="color:var(--bad)">Error · ${esc(syncMessage(a.last_error) || '')}</span>`
            : a.last_status === 'warning' ? `<span style="color:${importing(a.last_error) == null ? 'var(--warn)' : 'var(--muted)'}">${esc(syncMessage(a.last_error, a) || 'Check Accounts')}</span>`
            : a.push ? (a.last_sync_at ? `Last report ${ago(a.last_sync_at)}` : 'No reports yet') : a.last_sync_at ? `Synced ${ago(a.last_sync_at)}` : 'Not synced yet'}</div></div>
          ${!a.enabled ? '<span class="badge">Paused</span>' : a.helper ? '<span class="badge" title="GOG Galaxy on your PC sends its hours">PC</span>' : a.push ? '<span class="badge" title="Totals are pushed through the API">API</span>' : `<span class="tiny muted nowrap">${a.next_sync_at ? (state.runtime === 'ios' ? 'Automatic' : `next ${soon(a.next_sync_at)}`) : 'Manual'}</span>`}</div>`).join('') || '<p class="muted">No accounts linked.</p>'}
        </div>
        <div class="row" style="margin-top:12px"><button class="btn sm" data-action="sync-all">${icon('sync')}<span class="lbl">Sync now</span></button><a class="btn sm ghost" href="/accounts?add=1" data-link>${icon('plus')}Add</a></div></div>`,
    heatmap: () => (heat ? `<div class="card"><div class="card-h"><h2>${heat.year} at a glance</h2><a href="/stats" data-link>Activity${arrow()}</a></div>${heatmap(heat.year, heat.days, { weekStartsOn: state.settings?.week_starts_on ?? 1, estimated: heat.estimated_days || {} })}</div>` : ''),
    recap: () => (ready.recap ? recapCard(ready.recap.v) : slot('recap')),
    almost: () => (ready.almost ? almostCard(ready.almost.v) : slot('almost')),
    week: () => weekCard(brief),
    // only while there is something to say: a day without facts shows no empty card
    facts: () => (!ready.facts ? slot('facts') : factsCard(ready.facts.v)),
    backlog: () => (upNext ? `<div class="card"><div class="card-h"><h2>Up next</h2><a href="/library?status=playing" data-link>Library${arrow()}</a></div>
      ${upNext.items.length ? `<div class="carousel">${upNext.items.map((g) => `<a class="tile" href="/game/${g.id}" data-link>${cover(g)}<div class="t">${esc(g.title)}</div><div class="m">${g.platforms.map(platDot).join('')} ${STATUSES[g.status]?.label || ''}</div></a>`).join('')}</div>`
        : '<p class="muted small" style="margin:0">Mark games as <b>Playing</b> or <b>Backlog</b> on their page and they show up here.</p>'}</div>` : ''),
  };
  // a run of half-width sections: two columns, the first, third… on the left and the second,
  // fourth… on the right, each column stacking on its own (a tall card no longer leaves a hole
  // beside a short one); a half-width section alone goes full width
  const blocks = [];
  const shown = layout.filter((x) => x.on && html[x.key]).map((x) => ({ ...x, out: html[x.key]() })).filter((x) => x.out);
  for (let i = 0; i < shown.length; i++) {
    const run = [];
    while (i < shown.length && DASH_SECTIONS[shown[i].key].half) run.push(shown[i++].out);
    if (run.length > 1) blocks.push(`<div class="grid grid-main dash-cols"><div class="stack">${run.filter((_, k) => k % 2 === 0).join('')}</div><div class="stack">${run.filter((_, k) => k % 2 === 1).join('')}</div></div>`);
    else if (run.length) blocks.push(run[0]);
    if (i < shown.length) blocks.push(shown[i].out);
  }
  view.innerHTML = `
    ${lead ? libraryOverview(d.lifetime, true) : ''}
    <div class="page-h dash-h${lead ? ' lo-head' : ''}">${lead ? '' : `<div>${briefHead(brief, greeting, d, wk)}</div>`}
      <div class="row wrap dash-act">${['good', 'progress'].includes(health?.level) ? `<a class="health h-${health.level}" href="/accounts" data-link><span class="hdot" aria-hidden="true"></span><span>${esc(health.text)}${health.action ? ` · <u>${health.action}</u>` : ''}</span></a>` : ''}
        <button class="btn ghost sm desk-only" id="dash-custom" aria-label="Customize Today" title="Customize Today">${icon('sliders')}<span>Customize</span></button><button class="btn desk-only" id="dash-log">${icon('plus')}Add play</button></div></div>
    <div class="dash">
    ${overview && !lead ? libraryOverview(d.lifetime, false) : ''}
    ${ck ? `<div class="card checklist-card" id="checklist">${ck}</div>` : ''}
    ${attentionPanel(attention.filter(isNotice), false, true)}
    ${attentionPanel(attention.filter(x => !isNotice(x)), sample, false)}
    ${blocks.join('\n') || `<div class="card muted">Every section is hidden. <a href="#" id="dash-custom2" class="link">Customize</a> to bring some back.</div>`}
    </div>
    <div class="dash-foot mob-only"><button class="btn ghost sm" id="dash-custom3">${icon('sliders')}Customize Today</button></div>
    ${overview ? '' : `<button class="fab" id="fab-log" aria-label="Add play">${icon('plus')}</button>`}`;
  mountCharts(view);
  // the slow sections not drawn yet: each fills its place when it answers (or leaves none)
  const cards = { recap: recapCard, facts: factsCard, almost: almostCard };
  for (const [k, p] of Object.entries(asked.slow)) {
    if (!p || ready[k]) continue;
    p.then((v) => {
      const el = !stale() && view.querySelector(`[data-dash-slot="${k}"]`);
      if (!el) return;
      const out = cards[k](v);
      if (out) el.outerHTML = out.replace('class="card', 'class="card fade-in'); else el.remove();
    });
  }
  view.querySelector('[data-attn="still-playing"]')?.addEventListener('click', () => stillPlayingSheet(still.items));
  view.querySelector('[data-attn="status-suggest"]')?.addEventListener('click', async () => {
    const wanted = stillWanted();
    try {
      const all = await api('/statuses/suggestions');
      if (wanted()) statusSuggestSheet(all);
    } catch (e) { fail(e); }
  });
  view.querySelector('[data-attn="which-days"]')?.addEventListener('click', () => whichDaysSheet(gaps.items[0]));
  if ($('#dash-suggest')) mountSuggest($('#dash-suggest'), { platforms: d.lifetime.platforms.map((x) => x.platform) });
  $('#dash-log')?.addEventListener('click', () => addPlaySheet());
  $('#fab-log').addEventListener('click', () => addPlaySheet());
  $('#lo-hours')?.addEventListener('click', () => showHours(d.lifetime));
  $('#lo-dismiss')?.addEventListener('click', async () => {
    overviewDismissed = true;
    lsSet(OVERVIEW_KEY, 'done');
    await rerender();
    const heading = view.querySelector('h1');
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  });
  const custom = (e) => { e?.preventDefault(); layoutModal(); };
  $('#dash-custom').addEventListener('click', custom);
  $('#dash-custom3').addEventListener('click', custom);
  $('#dash-custom2')?.addEventListener('click', custom);
  bindSessionEdits(view);
  bindChecklist(view, true, false);
}

/** A fact of GET /stats/facts as a line: its number in bold, its game a link. */
export function factLine(f) {
  // the title is linked where the fact says it starts: searching for it finds the "You" of "You
  // came back to You", and the number is looked for around the link, never in its markup
  const at = !f.game_id || !f.title ? -1 : Number.isInteger(f.title_at) && f.text.startsWith(f.title, f.title_at) ? f.title_at : f.text.indexOf(f.title);
  let bolded = false;
  const part = (s) => {
    const t = esc(s); const b = esc(f.bold || '');
    const i = bolded || !b ? -1 : t.indexOf(b);
    if (i < 0) return t;
    bolded = true;
    return `${t.slice(0, i)}<b>${b}</b>${t.slice(i + b.length)}`;
  };
  if (at < 0) return part(f.text);
  const before = part(f.text.slice(0, at));
  return `${before}<a class="link" href="/game/${f.game_id}" data-link>${esc(f.title)}</a>${part(f.text.slice(at + f.title.length))}`;
}

// ---------- home layout ----------
const DASH_SECTIONS = {
  kpis: { label: 'Stat cards', desc: 'This week, today, 30 days, streak, lifetime' },
  live: { label: 'Playing now', desc: 'While presence sees a game running' },
  facts: { label: 'Did you know', desc: 'On this day, round numbers passed, records and comebacks' },
  jump: { label: 'Jump back in', desc: 'Played in the last two weeks' },
  suggest: { label: 'What should I play?', desc: 'A pick for the time you have' },
  recap: { label: 'Last week', desc: 'Hours, top games, achievements and the change from the week before' },
  almost: { label: 'Trophy case', desc: 'Your newest trophy and the milestones you are closest to', half: true },
  week: { label: 'Last 7 days', desc: 'Each day against your usual day', half: true },
  chart: { label: 'Last 30 days', desc: 'Daily chart', half: true },
  top: { label: 'Top games, last 30 days', desc: 'Most played games', half: true },
  recent: { label: 'Recent sessions', desc: '', half: true },
  accounts: { label: 'Accounts', desc: 'Sync status', half: true },
  heatmap: { label: 'Year heatmap', desc: 'Every day of this year' },
  backlog: { label: 'Up next', desc: 'Games marked Playing or Backlog' },
};
const DEFAULT_LAYOUT = 'live,suggest,almost,week,facts,jump,recap,top,recent,-kpis,-chart,-accounts,-heatmap,-backlog';

export function parseLayout(str) {
  const out = String(str || DEFAULT_LAYOUT).split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => ({ key: x.replace(/^-/, ''), on: !x.startsWith('-') })).filter((x) => DASH_SECTIONS[x.key]);
  for (const k of Object.keys(DASH_SECTIONS)) if (!out.some((x) => x.key === k)) out.push({ key: k, on: false });
  return out;
}
const layoutString = (list) => list.map((x) => (x.on ? x.key : `-${x.key}`)).join(',');

// (the arrows stay for VoiceOver, Switch Control and a keyboard)
const GRIP = '<span class="lay-grip" data-noswipe aria-hidden="true"><i></i></span>';

/** The iPhone app: a row held by its handle follows the finger, and the others make room. `drop(from, to)` once it is let go. */
function dragRows(host, drop) {
  const EDGE = 110; // this close to an end of the screen the list scrolls along
  host.addEventListener('touchstart', (e) => {
    const row = e.target.closest('.lay-grip')?.closest('.layout-row');
    if (!row || e.touches.length !== 1) return;
    e.preventDefault(); // (no scroll, no pull to refresh)
    const rows = [...host.querySelectorAll('.layout-row')];
    const from = rows.indexOf(row);
    const tops = rows.map((r) => r.offsetTop);
    const sheet = host.closest('.modal');
    const at = () => (sheet ? sheet.scrollTop : window.scrollY);
    const y0 = e.touches[0].clientY; const s0 = at(); const h = row.offsetHeight;
    let y = y0; let to = from; let frame = 0;
    const place = () => {
      const last = rows.length - 1;
      const dy = Math.max(tops[0] - tops[from], Math.min(tops[last] + rows[last].offsetHeight - h - tops[from], y - y0 + at() - s0));
      const top = tops[from] + dy;
      // it takes the place of each row whose middle it has passed
      let n = from;
      while (n < last && top + h > tops[n + 1] + rows[n + 1].offsetHeight / 2) n++;
      while (n > 0 && top < tops[n - 1] + rows[n - 1].offsetHeight / 2) n--;
      if (n !== to) { to = n; haptic('selection'); }
      rows.forEach((r, i) => {
        r.style.transform = i === from ? `translateY(${dy}px)` : i > from && i <= to ? `translateY(${-h}px)` : i < from && i >= to ? `translateY(${h}px)` : '';
      });
    };
    const roll = () => {
      const by = y < EDGE + 50 ? (y - EDGE - 50) / 9 : y > innerHeight - EDGE ? (y - innerHeight + EDGE) / 9 : 0;
      if (by) { (sheet || window).scrollBy(0, by); place(); }
      frame = requestAnimationFrame(roll);
    };
    const move = (ev) => { ev.preventDefault(); y = ev.touches[0].clientY; place(); };
    const end = (ev) => {
      cancelAnimationFrame(frame);
      row.removeEventListener('touchmove', move); row.removeEventListener('touchend', end); row.removeEventListener('touchcancel', end);
      host.classList.remove('sorting');
      rows.forEach((r) => { r.classList.remove('held'); r.style.transform = ''; });
      if (ev.type === 'touchend') haptic('rigid');
      if (ev.type === 'touchend' && to !== from) drop(from, to);
    };
    row.addEventListener('touchmove', move, { passive: false });
    row.addEventListener('touchend', end);
    row.addEventListener('touchcancel', end);
    host.classList.add('sorting');
    row.classList.add('held');
    haptic('medium');
    frame = requestAnimationFrame(roll);
  }, { passive: false });
}

/** Show/hide and reorder home sections; calls onChange(layoutString) on every edit. */
export function layoutEditor(host, layout, onChange) {
  const list = layout.map((x) => ({ ...x }));
  const draw = () => {
    host.innerHTML = `<div class="layout-list">${list.map((x, i) => `<div class="layout-row ${x.on ? '' : 'off'}" data-i="${i}">
      <label class="switch"><input type="checkbox" switch data-on ${x.on ? 'checked' : ''} aria-label="Show ${esc(DASH_SECTIONS[x.key].label)}"><span></span></label>
      <div class="grow">${esc(DASH_SECTIONS[x.key].label)}${DASH_SECTIONS[x.key].desc || DASH_SECTIONS[x.key].half ? ` <span class="d">${esc(DASH_SECTIONS[x.key].desc || '')}${DASH_SECTIONS[x.key].half ? `<i>${DASH_SECTIONS[x.key].desc ? ' · ' : ''}half width</i>` : ''}</span>` : ''}</div>
      <button class="btn icon ghost sm" data-up ${i === 0 ? 'disabled' : ''} aria-label="Move up">${icon('up')}</button><button class="btn icon ghost sm" data-down ${i === list.length - 1 ? 'disabled' : ''} aria-label="Move down">${icon('down')}</button>${window.vestigoApp ? GRIP : ''}</div>`).join('')}</div>
      <p class="tiny muted layout-half" style="margin:8px 0 0">Half-width sections next to each other share two columns.</p>`;
  };
  // the list is redrawn on every edit: focus goes back to the control used, in the row's new place
  // (its other arrow when that one is disabled at the top or bottom), so the same key works again
  const refocus = (i, sel) => {
    const row = host.querySelector(`[data-i="${i}"]`);
    (row?.querySelector(`${sel}:not([disabled])`) || row?.querySelector('[data-up]:not([disabled]), [data-down]:not([disabled])'))?.focus();
  };
  host.addEventListener('click', (e) => {
    const row = e.target.closest('[data-i]');
    if (!row) return;
    const i = Number(row.dataset.i);
    const to = e.target.closest('[data-up]') ? i - 1 : e.target.closest('[data-down]') ? i + 1 : -1;
    if (to < 0 || to >= list.length) return;
    [list[to], list[i]] = [list[i], list[to]];
    draw(); refocus(to, to < i ? '[data-up]' : '[data-down]'); onChange(layoutString(list));
  });
  host.addEventListener('change', (e) => {
    const row = e.target.closest('[data-i]');
    if (!row || !e.target.matches('[data-on]')) return;
    list[Number(row.dataset.i)].on = e.target.checked;
    draw(); refocus(row.dataset.i, '[data-on]'); onChange(layoutString(list));
  });
  if (window.vestigoApp) dragRows(host, (from, to) => { list.splice(to, 0, ...list.splice(from, 1)); draw(); onChange(layoutString(list)); });
  draw();
  // (put back to what is saved, with the focus where it was)
  return (saved) => {
    const at = host.contains(document.activeElement) ? document.activeElement : null;
    const i = at?.closest('[data-i]')?.dataset.i;
    const sel = ['[data-on]', '[data-up]', '[data-down]'].find((x) => at?.matches(x));
    list.splice(0, list.length, ...saved.map((x) => ({ ...x })));
    draw();
    if (sel) refocus(i, sel);
  };
}

export function layoutModal() {
  let next = null;
  modal({
    title: 'Customize Today',
    body: '<div id="lay-ed"></div>',
    foot: '<button class="btn ghost" id="lay-reset">Reset</button><span class="grow"></span><button class="btn" data-close>Cancel</button><button class="btn primary" id="lay-save">Save</button>',
    onMount(el, close) {
      let host = el.querySelector('#lay-ed');
      const mount = (layout) => {
        const fresh = host.cloneNode(false); // drop the old editor's listeners
        host.replaceWith(fresh); host = fresh;
        layoutEditor(host, layout, (v) => { next = v; });
      };
      mount(parseLayout(state.settings?.dashboard_layout));
      el.querySelector('#lay-reset').addEventListener('click', () => { next = DEFAULT_LAYOUT; mount(parseLayout(DEFAULT_LAYOUT)); });
      el.querySelector('#lay-save').addEventListener('click', async () => {
        try { if (next) await saveSettings({ dashboard_layout: next }); close(); rerender(); } catch (err) { fail(err); }
      });
    },
  });
}

/** Did you know (GET /stats/facts): only while there is something to say, so a day without facts shows no empty card. */
function factsCard(facts) {
  const list = (facts?.facts || []).filter(showsFact);
  return list.length ? `<div class="card" id="dash-facts"><div class="card-h"><h2>Did you know</h2><a href="/insights" data-link>Insights${arrow()}</a></div><ul class="hl">${list.map((f) => `<li>${factLine(f)}</li>`).join('')}</ul></div>` : '';
}

/** Last week in numbers (GET /summary/week): what the weekly webhook summary sends, on Home. */
function recapCard(w) {
  if (!w || (!w.minutes && !w.previous_minutes)) return '';
  const day = (k) => new Date(`${k}T12:00`).getTime();
  const span = `${fmtDate(day(w.week.start_day))} – ${fmtDate(day(w.week.end_day))}`;
  const ch = w.change_percent;
  const change = !shows('comparisons') ? '' : ch == null ? (w.minutes ? 'nothing the week before' : '') : ch === 0 ? 'same as the week before'
    : `${icon(ch > 0 ? 'up' : 'down', 'ic-inline')}<span class="vh">${ch > 0 ? 'up' : 'down'}</span> ${Math.abs(ch)}% vs the week before`;
  const a = w.achievements;
  const busiest = w.busiest_day;
  const extra = [
    w.new_games.length && `New: ${w.new_games.slice(0, 3).map((g) => `<a class="link" href="/game/${g.game_id}" data-link>${esc(g.title)}</a>`).join(', ')}${w.new_games.length > 3 ? ` and ${w.new_games.length - 3} more` : ''}`,
    a.rarest && shows('rarity') && `Rarest unlock: <a class="link" href="/game/${a.rarest.game_id}" data-link>${esc(a.rarest.name || 'Hidden')}</a> (${a.rarest.rarity < 10 ? a.rarest.rarity.toFixed(1) : Math.round(a.rarest.rarity)}%)`,
    busiest && shows('achievements') && `Busiest: ${esc(busiest.weekday)}, ${fmtMin(busiest.minutes)}`,
  ].filter(Boolean);
  return `<div class="card recap"><div class="card-h"><h2>Week of ${fmtDate(day(w.week.start_day))}</h2><a href="/sessions?from=${w.week.start_day}&to=${w.week.end_day}" data-link>${span}${arrow()}</a></div>
    ${w.minutes ? `<div class="recap-b">
      <div class="strip-box"><div class="kpis k4 strip">
        ${kpi('Played', hoursVal(w.minutes), change)}
        ${kpi('Sessions', String(w.sessions), plural(w.days_played, 'day'))}
        ${kpi('Games', String(w.games_played), w.new_games.length ? `${w.new_games.length} new` : '')}
        ${!shows('achievements') ? busiest ? kpi('Busiest', fmtMin(busiest.minutes), esc(busiest.weekday)) : '' : kpi('Achievements', String(a.unlocked), a.points ? `${a.points.toLocaleString()} G` : a.platinums.length ? `${plural(a.platinums.length, 'platinum')}` : '')}
      </div>${extra.length ? `<p class="small muted recap-x">${extra.join(' · ')}</p>` : ''}</div>
      <div>${topList(w.top_games, { coverFn: (g) => cover(g), limit: 3 })}</div>
    </div>` : `<p class="muted small" style="margin:0">No tracked play last week${shows('comparisons') ? ` (${fmtMin(w.previous_minutes)} the week before)` : ''}.</p>`}</div>`;
}

/** The place a slow section fills when it answers: as tall as a short card, so the page does not jump far. */
const slot = (k) => `<div class="card dash-slot" data-dash-slot="${k}" aria-busy="true"><div class="card-h"><h2>${DASH_SECTIONS[k].label}</h2></div><div class="skel"></div></div>`;

// ---------- Today: the brief and its cards ----------
/** In December this year, in January the year just over, else undefined. */
const reviewYear = () => { const now = new Date(); return { 11: now.getFullYear(), 0: now.getFullYear() - 1 }[now.getMonth()]; };
/**
 * December and January: the year's review, one tap from Today (it otherwise lives under You), as a link
 * on the line under the brief (the pick keeps the first screen), until it has been opened once
 * (and once more when the year is whole). Never
 * for a year without play: it opened on an empty page.
 */
function reviewLink() {
  const year = reviewYear();
  if (!year || (state.playedYears && !state.playedYears.includes(year))) return '';
  try {
    const seen = localStorage.getItem(`vestigo-wr-seen-${year}`);
    if (seen === 'whole' || (seen && year === new Date().getFullYear())) return '';
  } catch { /* private mode */ }
  return `<a class="dash-year" href="/wrapped/${year}" data-link>${icon('trail', 'ic-inline')}Your ${year} in review is ready${icon('chevR', 'ic-inline')}</a>`;
}
function suggestPrompt({total,counts}) {
  if (total > REVIEW_PAGE_SIZE) {
    return counts.backlog === total
      ? ['Choose games to play later', `Search ${total.toLocaleString()} games with no play recorded. Add only the ones you want to your backlog.`]
      : ['Organize your games', `Review ${total.toLocaleString()} suggestions by title, platform or status. You choose what to save.`];
  }
  return [`${total.toLocaleString()} games could use a status`, suggestLine(counts)];
}
/** What the suggested statuses are, as the quick fix's second line: "3 finished, 5 playing, 12 waiting". */
function suggestLine(n) {
  const parts = [n.completed && `${n.completed} at 100%`, n.playing && `${n.playing} you are playing`, n.backlog && `${n.backlog} with no play recorded`].filter(Boolean);
  return parts.length ? `${parts.join(', ')}. Choose which to update.` : 'Choose which to update.';
}
/** The brief's parts (GET /summary/brief) as markup: figures bold, games linked. */
function briefText(parts) {
  return parts.map((p) => (typeof p === 'string' ? esc(p) : p.g ? `<a href="/game/${p.g}" data-link>${esc(p.t)}</a>` : `<b>${esc(p.b)}</b>`)).join('');
}
/** Home's heading: the brief as the title, today and the streak under it. Before any tracked play, this week's figure as before. */
function briefHead(b, greeting, d, wk) {
  const streak = shows('streaks') ? d.month.streaks.current : 0;
  const t = d.today;
  // (the brief names no hidden game: played most today, it is not named here either)
  const top = t.top_games[0]?.game_id === b?.today?.game_id ? t.top_games[0] : null;
  const todayLine = t.total_minutes ? `${fmtMin(t.total_minutes)} today${top ? `, ${top.minutes < t.total_minutes ? 'mostly' : 'all'} ${esc(top.title)}` : ''}` : 'Nothing played yet today';
  const sub = [todayLine, streak >= 2 && `${streak}-day streak${streak >= (d.month.streaks.longest || 0) && streak > 2 ? ', your longest' : ''}`].filter(Boolean).join(' · ');
  if (!b?.text && !d.lifetime.sessions && d.lifetime.games) {
    return `<div class="eyebrow">${greeting}</div><h1>${plural(d.lifetime.games, 'game')} in your library</h1><p>${d.lifetime.total_minutes ? `${fmtMin(d.lifetime.total_minutes, { precise:true })} total` : 'No hours yet'} · Weekly totals start with your first tracked session${reviewLink() ? ` · ${reviewLink()}` : ''}</p>`;
  }
  if (!b?.text) return `<div class="eyebrow">${greeting}</div><h1>${wk.total_minutes ? `${fmtMin(wk.total_minutes)} this week` : 'Nothing played this week yet'}</h1><p>${weekLine(d)}${reviewLink() ? ` · ${reviewLink()}` : ''}</p>`;
  // (and this week a year ago, when there was one to remember)
  const ago = b.last_year?.parts ? `<p class="brief-ago small muted">${briefText(b.last_year.parts)}</p>` : '';
  return `<div class="eyebrow">${greeting}</div><h1 class="brief">${briefText(!shows('comparisons') && b.plain_parts || b.parts)}</h1><p>${sub}${reviewLink() ? ` · ${reviewLink()}` : ''}</p>${ago}`;
}
/** A tracking problem as a quick fix, in plain words: [what, what to do]. */
function healthFix(h, accounts) {
  if (h.level === 'bad') return [esc(h.text.replace(/ sync failed/, ' couldn’t be checked')), 'See what went wrong'];
  if (h.action === 'Accounts') return [esc(h.text), 'Review the sync warning'];
  const paused = accounts.filter((a) => !a.enabled).length;
  if (paused) return [paused === accounts.length ? `${BRAND.name} isn’t checking your accounts right now` : `${plural(paused, 'account')} ${paused === 1 ? 'isn’t' : 'aren’t'} being checked`, 'Turn it back on'];
  return [esc(h.text), 'Check your accounts'];
}
/** The milestones nearest to being reached (GET /stats/milestones' coming), with what is left. */
function almostCard(m) {
  const near = (m?.coming || []).filter((x) => x.current > 0 && x.percent >= 50 && showsTrophy(x)).slice(0, 3);
  // the newest trophy, while it is new (the last 30 days)
  const latest = m?.reached?.find(showsTrophy);
  const fresh = latest?.day && (Date.now() - new Date(`${latest.day}T12:00`).getTime()) / 86_400_000 <= 30 ? latest : null;
  if (!near.length && !fresh) return '';
  const left = (x) => {
    const n = x.target - x.current;
    // (and, at the last 30 days' pace, around when: the server's eta)
    const eta = x.eta ? ` · ~${new Date(`${x.eta}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : '';
    if (/hours$/.test(x.kind)) return (n < 1 ? `${Math.max(1, Math.round(n * 60))}m to go` : `${Math.ceil(n)}h to go`) + eta;
    if (x.kind === 'career_years') return n < 1 ? 'under a year to go' : `${plural(Math.ceil(n), 'year')} to go`;
    return ['streak', 'weeks'].includes(x.kind) ? `${plural(Math.ceil(n), x.kind === 'weeks' ? 'week' : 'day')} to go` : `${Math.ceil(n).toLocaleString()} to go`;
  };
  const what = (x) => (x.game_id && x.title ? esc(x.text).replace(esc(x.title), `<a class="link" href="/game/${x.game_id}" data-link>${esc(x.title)}</a>`) : esc(x.text));
  const when = fresh && new Date(`${fresh.day}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `<div class="card" id="dash-almost"><div class="card-h"><h2>Trophy case</h2><a href="/milestones" data-link>See all${arrow()}</a></div>
    ${fresh ? `<div class="tc-new">${icon('trophy', 'ic-18')}<span class="grow"><span class="tc-lbl">New</span><span class="tc-what">${what(fresh)}</span></span><span class="small muted nowrap">${when}</span></div>` : ''}
    ${near.length ? `<div class="near">${near.map((x) => `<div class="near-r"><div class="row between"><span class="near-t">${what(x)}</span><span class="small muted nowrap">${left(x)}</span></div>
      <div class="ms-bar" role="img" aria-label="${x.percent}% of the way"><i style="width:${x.percent}%"></i></div></div>`).join('')}</div>` : ''}</div>`;
}
/** The last 7 days, a bar each, against the usual day (a dashed line). */
function weekCard(b) {
  if (!b?.days?.length || !b.minutes) return '';
  const usual = shows('comparisons') ? b.usual_day_minutes || 0 : 0;
  const top = Math.max(usual, ...b.days.map((x) => x.minutes), 1);
  const wd = (k) => new Date(`${k}T12:00`).toLocaleDateString(undefined, { weekday: 'short' });
  return `<div class="card" id="dash-week"><div class="card-h"><h2>Last 7 days</h2><a href="/stats?range=7d" data-link>Activity${arrow()}</a></div>
    <div class="wk7" role="img" aria-label="${esc(b.days.map((x) => `${wd(x.day)} ${fmtMin(x.minutes)}`).join(', '))}${usual ? `; your usual day ${fmtMin(usual)}` : ''}">
      ${usual ? `<div class="wk7-u" style="bottom:${(usual / top) * 100}%"></div>` : ''}
      ${b.days.map((x, i) => `<div class="wk7-c"><i class="${i === b.days.length - 1 ? 'on' : ''}" style="height:${x.minutes ? Math.max(3, (x.minutes / top) * 100) : 0}%"></i></div>`).join('')}
    </div>
    <div class="wk7-d">${b.days.map((x) => `<span>${wd(x.day).slice(0, 2)}</span>`).join('')}</div>
    <p class="small muted" style="margin:10px 0 0">${usual ? `The dashed line is your usual day, about ${fmtMin(usual)}.` : shows('comparisons') ? 'After two weeks of play, a line shows your usual day.' : ''}</p>
    ${b.games?.length ? `<ol class="wk7-top" aria-label="Most played in the last 7 days">${b.games.slice(0, 3).map((g) => `<li><a href="/game/${g.game_id}" data-link class="ellipsis">${esc(g.title)}</a><span>${fmtMin(g.minutes)}</span></li>`).join('')}</ol>` : ''}</div>`;
}
