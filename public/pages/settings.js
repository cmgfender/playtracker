import { mountHousehold, householdTab, family } from '../household.js';
import { backupLabels, backupSize } from './backups.js';
import {
  $, $$, esc, fmtHours, ago, fmtDate, fmtTime, icon, api, toast, fail, fieldProblem, modal, confirmBox, rerender, navigate, state, applyTheme, paintAccent, plat, plural,
  accentOf, scrollMotion, appCanGoBack, keepPlace, slideStep, sessionGuard, CONTACT, palette, stillWanted, navItems, applyBadges,
} from '../app.js';
import { parseLayout, layoutEditor } from './dashboard.js';
import { scheduleFields, bindScheduleFields, showScheduleFields, readSchedule } from './accounts.js';
import { clockWords, saveSettings } from './shared.js';
import { reportingPane, bindReporting, reportValue } from './reporting.js';
import { FOR } from './accounts.js';
import { homePane, bindHome, homeValue } from './homeassistant.js';
import { correction, fixSheet, todayKey } from './fix.js';
import { setup } from './captures.js';
import { exactPlaytime } from '../playtext.js';
import { appFile, gameTrackFiles, gogSelection, isPage, ofPage, readText, unzip, zipEntries, zipImporter } from '../chosenfile.js';
import { BRAND } from '../brand.js';
import { DEVICE, PHONE_LAYOUT } from '../device.js';
import { SHOW_GROUPS } from '../show.js';
import { startTimerSheet } from './timer.js';
import { dropFiles } from '../touch.js';
import { emptyBoxes, steppers } from '../nativeforms.js';

// =====================================================================
// Settings
// =====================================================================
/** Assumed hours (GET /history/assumed) in words: what the switch adds, or would add. */
function assumedInfo(a, ig) {
  if (!a) return '';
  const h = (m) => `${fmtHours(m)}h`;
  const where = a.by_platform.map((p) => `${esc(plat(p.platform).label)} ${h(p.minutes)}`).join(' · ');
  const top = a.top.slice(0, 3).map((g) => `<a href="/game/${g.game_id}" data-link class="link">${esc(g.title)}</a> (${h(g.minutes)})`).join(', ');
  const none = a.no_typical ? ` IGDB has no typical time for ${a.no_typical === a.games ? (a.games === 1 ? 'it' : 'them') : `${a.no_typical} of them`}: ${a.no_typical === 1 ? 'that guess rests' : 'those guesses rest'} on your unlocks alone.` : '';
  // the library's own games with real hours scale the guesses of a platform (ownScale)
  const tuned = (a.tuned || []).map((t) => ` Your ${plural(t.games, `${esc(plat(t.platform).label)} game`)} with real hours run ${Math.round(Math.abs(t.scale - 1) * 100)}% ${t.scale > 1 ? 'longer' : 'shorter'} than such guesses, so the ${esc(plat(t.platform).label)} guesses are ${t.scale > 1 ? 'raised' : 'lowered'} to match.`).join('');
  if (!a.games) {
    return `<p class="small muted" style="margin:10px 0 0">No game in your library needs it right now: every game with achievements has playtime too.</p>`;
  }
  return a.enabled
    ? `<p class="small" style="margin:10px 0 0"><span class="badge good">On</span> <b>${h(a.counted_minutes)}</b> across <b>${plural(a.counted_games, 'game')}</b> are in your totals as <i class="dot basis-assumed" style="display:inline-block;width:9px;height:9px;border-radius:2px"></i> Assumed hours${where ? ` (${where})` : ''}.${none}${tuned}</p>`
    : `<p class="small" style="margin:10px 0 0"><span class="badge">Off</span> These games count 0 hours. Turning it on would add about <b>${h(a.minutes)}</b> across <b>${plural(a.games, 'game')}</b>${where ? ` (${where})` : ''}${top ? `, the most for ${top}` : ''}.${none}${tuned}</p>`;
}

// where notifications can go besides a plain webhook: what each needs, and where to find it
const CHANNEL = {
  discord: { name: 'Discord', url: ['Webhook URL', 'https://discord.com/api/webhooks/…', 'In Discord, open Edit channel › Integrations › Webhooks, choose New webhook, then Copy webhook URL. A forum works too. For one thread, add ?thread_id= and its ID to the end.'] },
  fluxer: { name: 'Fluxer', url: ['Webhook URL', 'https://.../webhooks/...', 'In the channel’s settings in Fluxer, open Webhooks, choose Create webhook, then Copy webhook URL. Your own Fluxer server works too. For one thread, add ?thread_id= and its ID to the end.'] },
  ntfy: { name: 'ntfy', url: ['Topic address', 'https://ntfy.sh/your-topic', 'Subscribe to the same topic in the ntfy app. Anyone who knows its name can read it, so pick one that is hard to guess.'], token: ['Access token', 'Only if the topic needs one.'], optional: true },
  gotify: { name: 'Gotify', url: ['Server address', 'http://gotify.local:8080', ''], token: ['App token', 'In Gotify, open Apps and create an application.'] },
  telegram: { name: 'Telegram', token: ['Bot token', 'Message @BotFather in Telegram, send /newbot and copy the token.'], chat: ['Chat ID', '123456789', 'Send your new bot a message first. A bot such as @userinfobot tells you your ID.'] },
  apprise: { name: 'Apprise', url: ['Address with your key', 'http://apprise.local:8000/notify/your-key', 'Save your services in Apprise under a key first. Vestigo sends to all of them.'], token: ['Login', 'Only if your Apprise asks for one. Type it as name:password.'], optional: true, chat: ['Tag (optional)', '', 'Only the services with this tag get the message.'] },
};
/** What is wrong with the details typed for a channel, and at which box: null when they can be tried. */
export function channelProblem(kind, { url = '', token = '', chat = '', saved = '' }) {
  // (the saved address comes without its private part: left as it is, it stays the saved one)
  const kept = url.includes('••') && url === saved;
  if (url.includes('••') && !kept) return { at: kind === 'webhook' ? '#nt-hook' : '#nt-url', text: 'Paste the whole address again. Its private part is hidden here.' };
  if (kind === 'webhook') return !url || /^https?:\/\/[^/]/.test(url) ? null : { at: '#nt-hook', text: 'Paste the whole webhook URL. It starts with https://' };
  if (kind === 'discord') return kept || /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+\/?(?:\?[^#\s]*)?$/.test(url) ? null
    : { at: '#nt-url', text: 'Paste the whole webhook URL from Discord. It starts with https://discord.com/api/webhooks/' };
  if (kind === 'fluxer') return kept || /^https?:\/\/[^/?#\s@]+\/(?:[^?#\s]*\/)?webhooks\/\d{15,20}\/[\w-]{20,200}\/?(?:\?[^#\s]*)?$/.test(url) && !/^https?:\/\/(?:[\w-]+\.)*discord(?:app)?\.com\//i.test(url) ? null
    : { at: '#nt-url', text: /discord(?:app)?\.com\//i.test(url) ? 'That is a Discord link. Choose Discord under Send to.' : 'Paste the whole webhook URL from Fluxer. It has /webhooks/ in it, then a number and a long code.' };
  if (kind === 'ntfy' && !kept && !/^https?:\/\/[^/]+\/[^/?#]+\/?$/.test(url)) return { at: '#nt-url', text: 'Type the server and the topic, such as https://ntfy.sh/your-topic' };
  if (kind === 'gotify' && !/^https?:\/\/[^/]/.test(url)) return { at: '#nt-url', text: 'Type the address you open Gotify at, starting with http:// or https://' };
  if (kind === 'apprise') return !kept && !/^https?:\/\/[^?#]+\/notify\/[\w-]+\/?$/.test(url) ? { at: '#nt-url', text: 'Type the address with /notify/ and your key, such as http://apprise.local:8000/notify/my-key' }
    : token && token !== true && !/^[^:]+:./.test(token) ? { at: '#nt-token', text: 'Type the login as name:password.' }
    : chat && !/^[\w\-, ]{1,100}$/.test(chat) ? { at: '#nt-chat', text: 'A tag has only letters, numbers and dashes, such as phone.' } : null;
  if (!token && kind !== 'ntfy') return { at: '#nt-token', text: kind === 'telegram' ? 'Paste the token @BotFather gave you.' : 'Paste the app token from Gotify.' };
  if (kind === 'telegram' && !/^(-?\d+|@\w+)$/.test(chat)) return { at: '#nt-chat', text: 'The chat ID is a number, such as 123456789. A channel’s is its @name.' };
  return null;
}
function channelForm(kind, s) {
  const c = CHANNEL[kind];
  const hidden = s.webhook_kind === kind && s.webhook_url?.includes('••') ? 'Saved, with its private part hidden. To change it, paste a whole address. ' : '';
  if (!c) return `<div class="field"><label for="nt-hook">Webhook URL</label><input class="input" id="nt-hook" data-str="webhook_url" value="${esc(s.webhook_kind === 'webhook' ? s.webhook_url : '')}" placeholder="https://hooks.slack.com/services/…" autocomplete="off" autocapitalize="none" spellcheck="false"><div class="help">${hidden}A private address that posts to one channel. Slack and Home Assistant can make one. For Discord or Fluxer, choose it under Send to.</div></div>`;
  const saved = s.webhook_kind === kind;
  const field = (id, [label, placeholder, help], value) => `<div class="field"><label for="${id}">${label}</label><input class="input" id="${id}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" autocapitalize="none" spellcheck="false">${help ? `<div class="help">${help}</div>` : ''}</div>`;
  return `<form class="stack" autocomplete="off">
    ${c.url ? field('nt-url', [c.url[0], c.url[1], hidden + c.url[2]], saved ? s.webhook_url : '') : ''}
    ${c.token ? `<div class="field"><label for="nt-token">${c.token[0]}${c.optional ? ' (optional)' : ''}</label><input class="input" id="nt-token" type="password" autocomplete="new-password" placeholder="${saved && s.webhook_token_set ? 'Saved' : ''}"><div class="help">${c.token[1]}</div></div>` : ''}
    ${c.chat ? field('nt-chat', c.chat, saved ? s.webhook_chat : '') : ''}
    <div class="row wrap"><button class="btn primary" id="nt-save">${icon('check')}Save &amp; send a test</button>${saved && s.webhook_ready ? '<button type="button" class="btn ghost danger" id="nt-off">Turn off</button>' : ''}</div>
  </form>`;
}

const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];


/** A setting's "09:00" as a clock says it here: 9:00 AM, or 09:00. */
const clock = (t) => fmtTime(new Date(`2000-01-01T${t}`).getTime());

/** The backups kept: the last one, the next, any error, and the files (download / delete). */
export function backupBox(b) {
  if (!b) return '<p class="small muted">Backups couldn’t be read.</p>';
  if (!b.dir) return '';
  const err = b.last_error ? `<p class="small" style="color:var(--bad-ink);margin:6px 0">The last backup failed ${ago(b.last_error.at)}: ${esc(b.last_error.message)}. It is tried again a few hours later.</p>` : '';
  const line = b.last ? `Last backup ${ago(b.last.at)} (${backupSize(b.last.bytes)})` : b.files.length ? 'Safety copies available' : 'No backup yet';
  const next = b.enabled && b.next_at ? ` · next ${b.next_at - Date.now() < 60_000 ? 'in a minute' : `${fmtDate(b.next_at)} ${new Date(b.next_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`.replace(/\s/g, '\u00a0')}` : b.enabled ? '' : ' · automatic backups are off';
  const labels = backupLabels(b.files);
  const rows = b.files.map((f,i) => `<div class="item bk-row"><div class="grow">${labels[i].html}</div>
    <div class="bk-tools">
    ${b.can_download === false ? '' : `<a class="btn sm ghost" href="/api/v1/backups/${encodeURIComponent(f.name)}${f.read_version ? '?if_version=' + encodeURIComponent(f.read_version) : ''}" data-bk-get="${esc(f.name)}" download="${esc(f.name.replace(/\.gz$/, ''))}" aria-label="Download ${esc(f.name)}">${icon('download')}</a>`}<button class="btn sm ghost danger" data-bk-del="${esc(f.name)}" data-bk-version="${esc(f.version || '')}" aria-label="Delete ${esc(f.name)}">${icon('trash')}</button></div></div>`).join('');
  return `${err}<div class="bk-intro"><p class="small muted">${line}${next}</p>
     <div class="bk-actions"><button class="btn sm" id="bk-now">${icon('plus')}Back up now</button>
       ${b.files.length && b.can_download ? `<a class="btn sm ghost" href="/librarian/review?restore=1" data-link>${icon('history')}Restore points</a>` : ''}</div></div>
     ${state.runtime!=='ios' ? `<details class="bk-location"><summary>Backup folder</summary><code>${esc(b.dir)}</code></details>` : ''}
    ${b.files.length ? `<details class="bk-files"><summary class="bk-count">${plural(b.files.length,'saved copy','saved copies')} · ${backupSize(b.total_bytes)}</summary><div class="list" style="margin-top:6px">${rows}</div>${b.can_download === false ? '<p class="small muted" style="margin:6px 0 0"><a class="link" href="#security">Set a password</a> to download backups from here: each holds your account keys. They are on the server in the backups folder.</p>' : ''}</details>` : ''}`;
}

/** IGDB in one badge: not set up, matching, or how many games have metadata. */
function igdbBadge(st) {
  if (!st.configured) return '<span class="badge">Off</span>';
  if (st.running) return '<span class="badge accent">Matching…</span>';
  return st.last_error ? '<span class="badge bad">Error</span>' : `<span class="badge good">${plural(st.coverage.matched, 'game')}</span>`;
}

/** What IGDB has done: matched so far, the pass running now, the last error. */
export function igdbStatus(st) {
  if (!st.configured) return st.credentials ? '<span class="muted">Turned off.</span>' : '';
  const c = st.coverage;
  const pct = c.total ? Math.round(((c.matched + c.unmatched) / c.total) * 100) : 0;
  const by = [c.by.steam && `${c.by.steam.toLocaleString()} by Steam id`, c.by.title && `${c.by.title.toLocaleString()} by title`, c.by.manual && `${c.by.manual} by you`].filter(Boolean).join(', ');
  return `${st.running ? `<div class="split-bar" style="margin-bottom:8px" role="progressbar" aria-valuemin="0" aria-valuemax="${st.total}" aria-valuenow="${st.done}" aria-label="Matching games"><i style="width:${st.total ? (st.done / st.total) * 100 : 0}%;background:var(--accent-mark)"></i></div>
      <p style="margin:0 0 6px">${st.phase === 'details' ? 'Reading details' : 'Matching'}: ${st.done.toLocaleString()} of ${st.total.toLocaleString()} games in this pass…</p>` : ''}
    <p class="muted" style="margin:0">${c.matched.toLocaleString()} of ${c.total.toLocaleString()} games have metadata${by ? ` (${by})` : ''}${c.unmatched ? ` · ${c.unmatched.toLocaleString()} not found` : ''}${c.pending ? ` · ${c.pending.toLocaleString()} still to look up` : ''} · ${pct}% looked at.</p>
    ${st.last_error ? `<p style="color:var(--bad-ink);margin:6px 0 0">The last pass failed ${ago(st.last_error.at)}: ${esc(st.last_error.message)}</p>` : ''}
    ${!st.running ? `<button class="btn sm" id="ig-run" style="margin-top:8px">${icon('sync')}Match now</button>` : ''}`;
}

/** The Yamtrack send in one badge: not set up, off, sending, failing, or in step. */
function ytBadge(st) {
  if (!st?.configured) return '<span class="badge">Not set up</span>';
  if (st.busy) return '<span class="badge accent">Sending…</span>';
  if (st.last && !st.last.ok) return '<span class="badge bad">Not sent</span>';
  if (!st.auto) return '<span class="badge">Auto-send off</span>';
  return st.pending ? `<span class="badge accent">${st.pending.toLocaleString()} to send</span>` : '<span class="badge good">In step</span>';
}

/** What the send has done: the last send (or why it failed), what is waiting, and Send now. */
export function ytStatus(st) {
  if (!st?.configured) return '';
  const l = st.last;
  const names = l?.titles?.length ? `: ${l.titles.map(esc).join(', ')}${l.sent > l.titles.length ? ` and ${(l.sent - l.titles.length).toLocaleString()} more` : ''}` : '';
  const last = !l ? 'Nothing sent yet.'
    : !l.ok ? `<span style="color:var(--bad-ink)">The last send, ${ago(l.at)}, failed: ${esc(l.error)}</span>${st.auto ? ' It is tried again on its own.' : ''}`
      : l.sent ? `Sent ${plural(l.sent, 'game')} ${ago(l.at)}${names}.` : `Checked ${ago(l.at)}: Yamtrack already had everything.`;
  if (st.busy) return `<p style="margin:0" class="pulse">Sending${st.pending ? ` ${plural(st.pending, 'game')}` : ''} to Yamtrack…</p>`;
  const waiting = st.pending == null ? '' : st.pending ? ` ${plural(st.pending, 'game')} changed since${st.auto ? ', sent after the next sync' : ''}.` : (l?.ok ? ' Nothing new since.' : '');
  return `<p style="margin:0">${last}${waiting}</p>
    <div class="row wrap" style="margin-top:10px"><button class="btn sm${st.pending ? ' primary' : ''}" id="yt-send" ${st.busy ? 'disabled' : ''}>${icon('sync')}${st.pending ? `Send ${plural(st.pending, 'game')} now` : 'Send now'}</button>${l?.ok && l.sent ? '<button class="btn sm ghost" id="yt-all">Send every game again</button>' : ''}</div>`;
}

/** What was last read from your GameTrack profile, or why it couldn't be. */
export function gtStatus(st) {
  if (!st?.configured) return '';
  const l = st.last;
  const parts = (n) => [n.statuses && plural(n.statuses, 'status', 'statuses'), n.dates && plural(n.dates, 'finish date'), n.ratings && plural(n.ratings, 'rating')].filter(Boolean).join(', ');
  const some = (titles, total) => `${titles.map(esc).join(', ')}${total > titles.length ? ` and ${(total - titles.length).toLocaleString()} more` : ''}`;
  const n = l?.news;
  return `<p style="margin:0">${st.busy ? '<span class="pulse">Reading your profile…</span>' : !l ? 'Not read yet.'
    : l.ok ? `Checked ${ago(l.at)}.` : `<span style="color:var(--bad-ink)">${esc(l.error)}</span>`}${n ? ` Last filled in ${ago(n.at)}: ${parts(n)} for ${some(n.titles, n.games)}.` : l?.ok ? ' Nothing to fill in yet.' : ''}</p>
    ${l?.missing ? `<p class="muted" style="margin:6px 0 0">${plural(l.missing, 'game')} there ${l.missing === 1 ? 'isn’t' : 'aren’t'} in ${BRAND.name}: ${some(l.missing_titles, l.missing)}. To add ${l.missing === 1 ? 'it' : 'them'} with ${l.missing === 1 ? 'its' : 'their'} hours, <a class="link" href="#import">import your GameTrack file</a>.</p>` : ''}
    <div class="row wrap" style="margin-top:10px"><button class="btn sm" id="gt-read" ${st.busy ? 'disabled' : ''}>${icon('sync')}Check now</button><a class="btn sm ghost" href="${esc(st.profile_url)}" target="_blank" rel="noopener">Your profile ${icon('external', 'ic-inline')}</a></div>`;
}

/**
 * What to show: a switch for each kind of information (show.js), and what charts count from before tracking.
 * (The iPhone's own library has captures too, from its Photos album: the app says so.)
 */
function showPane(s, onDevice) {
  const off = (s.hide_info || '').split(',');
  const row = ([kind, name, desc, where]) => (where === 'server' && onDevice && !window.vestigoApp?.captureAlbum ? '' : `<div class="setting"><div><div class="t">${name}</div><div class="d">${desc}</div></div><label class="switch"><input type="checkbox" switch data-show="${kind}" ${off.includes(kind) ? '' : 'checked'} ${kind === 'rarity' && off.includes('achievements') ? 'disabled' : ''} aria-label="${name}"><span></span></label></div>`);
  const groups = SHOW_GROUPS.map(([g, rows]) => [g, rows.map(row).join('')]).filter(([, html]) => html);
  return `<div class="card set-pane cells" id="show"><div class="card-h"><h2>What to show</h2></div>
          <p class="small muted" style="margin-top:-6px">Turn off what you don’t want to see here, in widgets and on Apple TV. Nothing is deleted, and it all comes back when you turn it on again.</p>
          ${groups.map(([g, html]) => `<h3 class="ach-h">${g}</h3>${html}`).join('')}
          <h3 class="ach-h">Charts</h3>
          <div class="setting"><div><div class="t">Hours before ${BRAND.name}</div><div class="d">Start charts and reviews with the estimated play from before tracking. Your lifetime total always counts it</div></div><label class="switch"><input type="checkbox" switch id="show-est" ${s.stats_estimates === 'exclude' ? '' : 'checked'} aria-label="Hours before ${BRAND.name}"><span></span></label></div>
          <button type="button" class="btn" id="show-all" style="margin-top:12px" ${s.hide_info ? '' : 'hidden'}>Show everything</button>
        </div>`;
}

/** The display settings each section can put back to how they were at first. */
const LOOKS = {
  appearance: ['theme', 'accent', 'ui_density', 'time_format', 'start_page'],
  library: ['library_view', 'cover_size', 'cover_titles', 'default_library_sort', 'library_hide_unplayed'],
  home: ['dashboard_layout'],
};
/** Those of a section that are not as they were at first: { key: what it was }. */
function changedLooks(id, s, defaults) {
  const is = (k, v) => (k === 'accent' ? accentOf({ accent: v }) : v);
  return Object.fromEntries(LOOKS[id].filter((k) => k in (defaults || {}) && is(k, s[k]) !== is(k, defaults[k])).map((k) => [k, defaults[k]]));
}
/** The button under a section, there only when it would change something. */
const defaultsRow = (id, s, note = '') => `<div class="row wrap" data-defaults-row="${id}" style="margin-top:12px" ${Object.keys(changedLooks(id, s, s.display_defaults)).length ? '' : 'hidden'}><button type="button" class="btn" data-defaults="${id}">Back to defaults</button>${note ? `<span class="small muted">${note}</span>` : ''}</div>`;

const ACCENTS = BRAND.accents;
function segSetting(key, title, opts, s, desc = '', { menu = !!window.vestigoApp } = {}) {
  // (in the app a choice is a row that says what is chosen, with iOS's menu behind it)
  if (menu) return `<div class="setting"><div><div class="t">${title}</div>${desc ? `<div class="d">${desc}</div>` : ''}</div><select class="input" data-str="${key}" style="width:auto">${opts.map(([v, l]) => `<option value="${v}" ${String(s[key]) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`;
  return `<div class="setting"><div><div class="t">${title}</div>${desc ? `<div class="d">${desc}</div>` : ''}</div><div class="seg" data-seg="${key}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(s[key]) === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
}

/**
 * Inside the iOS app (window.vestigoApp, set by the app before the page loads): where the library
 * lives, and the way to the app's own settings (server, library, iCloud).
 */
function appCard() {
  const a = window.vestigoApp;
  const where = a.demo ? `Sample library on this ${DEVICE} only`
    : a.mode === 'device' ? `On this ${DEVICE}. Check iCloud status in App settings.` : `Your server${a.server ? `: ${esc(a.server)}` : ''}`;
  return `<div class="card set-pane cells" id="ios-app"><div class="card-h"><h2>${DEVICE} app</h2></div>
    <div class="setting"><div><div class="t">Your library</div><div class="d">${where}</div></div><button class="btn sm" data-app-settings>${icon('settings')}App settings</button></div>
    <p class="small muted" style="margin:0">App settings also has the weekly recap, Calendar, search and Siri, widgets, ${a.mode === 'device' ? 'iCloud, ' : ''}and diagnostics.</p></div>`;
}

/**
 * Captures: where the pictures come from, what became of them, and the way to all of it. The phone's
 * album is the app's own: what it holds never reaches this page, so the app puts its buttons in
 * [data-capture-source] and draws the results itself. A server folder's results are read when the
 * section is opened (capturesStatus); in the app only on its own page, as there.
 */
function capturesPane(onDevice) {
  const phone = !!window.vestigoApp?.captureAlbum;
  if (onDevice && !phone) return '';
  return `<div class="card set-pane" id="captures"><div class="card-h"><h2>Captures</h2></div>
    <p class="small muted" style="margin-top:-6px">Your screenshots and clips, matched to the games they show. Matching never changes a picture or your playtime.</p>
    ${phone ? `<h3>Photos on this ${DEVICE}</h3>
    <p class="small">See every matched game with its pictures, go through the ones that still need a game, or change the album.</p>
    <div class="row wrap" data-capture-source data-capture-settings></div>
    <p class="small muted">Your pictures stay in Photos, and which ones you chose stays on this ${DEVICE}.</p>` : ''}
    ${onDevice ? '' : `<h3>Server folder</h3>
    <div id="cap-st" aria-live="polite">${phone ? '<p class="small">Screenshots and clips in a folder on your server. Anyone who can open your library can see them.</p><a class="btn" href="/captures?show=games" data-link>See matched games</a>' : '<p class="small muted">Checking the folder…</p>'}</div>`}
    <details style="margin-top:12px"><summary class="small" style="cursor:pointer">How matching works</summary>
      <ul class="small muted" style="margin:8px 0 0;padding-left:18px">
        <li><b>By name:</b> a file named after its game, as Xbox, PlayStation and most recorders do, is matched for you. So is a Steam screenshot, by its game’s number.</li>
        <li><b>By time:</b> when the name says nothing, a tracked session or an achievement earned within minutes decides. When it’s less certain, the likely game is suggested and you confirm.</li>
        <li><b>By you:</b> your choice always wins, and you can change it from the picture at any time.</li>
      </ul></details></div>`;
}

/** What the server's folder holds: how many matched, to which games, and what is left to do. */
async function capturesStatus(box, refresh = false) {
  const gone = () => !box.isConnected;
  try {
    const r = await api(`/captures${refresh ? '?refresh=1' : ''}`, { live: true });
    if (gone()) return;
    if (!r?.configured) { box.innerHTML = setup; return; }
    const titles = new Map(r.games.map((g) => [g.id, g.title]));
    const games = new Map();
    for (const f of r.items) if (titles.has(f.assigned)) games.set(f.assigned, (games.get(f.assigned) || 0) + 1);
    const matched = [...games.values()].reduce((a, n) => a + n, 0);
    const review = r.items.filter((f) => !f.assigned && !f.dismissed && !f.hidden).length;
    const top = [...games].sort((a, b) => b[1] - a[1]).slice(0, 5);
    box.innerHTML = !r.items.length ? '<p class="small">The folder is connected and has no pictures or clips yet.</p><button type="button" class="btn sm" data-refresh>Check again</button>'
      : `<p><b>${matched.toLocaleString()} of ${plural(r.items.length, 'capture')}</b> matched to ${plural(games.size, 'game')}.${review ? ` ${review.toLocaleString()} still ${review === 1 ? 'needs' : 'need'} a game.` : ''}</p>
        <div class="row wrap"><a class="btn primary" href="/captures?show=games" data-link>See matched games</a>${review ? `<a class="btn" href="/captures?show=review" data-link>Review ${review.toLocaleString()}</a>` : ''}<button type="button" class="btn ghost" data-refresh>Check again</button></div>
        ${top.length ? `<div class="list" style="margin-top:12px">${top.map(([id, n]) => `<a class="item" href="/captures?game=${id}" data-link><span class="grow ttl">${esc(titles.get(id))}</span><span class="set-val">${plural(n, 'capture')}</span>${icon('chevR', 'ic-16 chev')}</a>`).join('')}</div>` : ''}`;
  } catch (e) {
    if (!gone()) box.innerHTML = `<p class="small" role="alert">${esc(e.message)}</p><button type="button" class="btn sm" data-refresh>Try again</button>`;
  }
}

/**
 * Help & contact: the two addresses people write to (only the addresses, never a person's name), what to
 * send with a problem, the version, and the privacy policy. Diagnostics are never sent on their own: in the
 * iPhone app they are shown first and go only from the person's own Mail; on a server they are a download.
 */
function helpCard(health) {
  const ver = health?.version ? `${BRAND.name} ${health.version}${health.revision ? ` (${String(health.revision).slice(0, 7)})` : ''}` : BRAND.name;
  const subject = encodeURIComponent(`${BRAND.name} help (${health?.version ? `version ${health.version}` : 'web'})`);
  const inApp = !!window.vestigoApp;
  return `<div class="card set-pane cells" id="help"><div class="card-h"><h2>Help &amp; contact</h2></div>
    <div class="setting"><div><div class="t">Get help</div><div class="d">Something not working, or a question about your numbers: <a class="link" href="mailto:${CONTACT.help}?subject=${subject}">${CONTACT.help}</a></div></div><a class="btn sm" href="mailto:${CONTACT.help}?subject=${subject}">${icon('mail')}Email</a></div>
    <div class="setting"><div><div class="t">Everything else</div><div class="d">Ideas, press and general questions: <a class="link" href="mailto:${CONTACT.info}">${CONTACT.info}</a></div></div></div>
    <div class="setting"><div><div class="t">Diagnostics</div><div class="d">${inApp
    ? 'Send diagnostics, in App settings, writes an email to help with the app’s version and recent errors. You see all of it before anything is sent, and it leaves out keys, passwords and addresses.'
    : 'Download them from <a class="link" href="/system" data-link>System</a> and attach the file to your email. Look it over first: it holds your server’s error log and account names.'}</div></div>${inApp ? `<button class="btn sm" data-app-settings>${icon('settings')}App settings</button>` : ''}</div>
    <div class="setting"><div><div class="t">Version</div><div class="d">${esc(ver)}${state.runtime === 'ios' || window.vestigoApp?.mode === 'device' ? '' : ' · <a class="link" href="/system?release-notes" data-link>Release notes</a>'}</div></div></div>
    <div class="setting"><div><div class="t">Privacy</div><div class="d">No account and no tracking: your library stays on your server or your ${DEVICE}. Nothing is sent to the developer unless you email us yourself.</div></div></div>
  </div>`;
}

/** The "Install app" row: an Install button when the browser offers one, else how (or why not). */
function installRow() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const d = !window.isSecureContext ? 'Install and offline need HTTPS, e.g. through your reverse proxy.'
    : standalone ? `Installed: ${BRAND.name} opens in its own window, and pages you opened work offline.`
      : state.installPrompt ? 'Its own window and icon, and pages you opened work offline.'
        : 'Use your browser’s Install or Add to Home Screen option. Pages you opened work offline.';
  return `<div class="setting" id="install"><div><div class="t">Install app</div><div class="d">${d}</div></div>${window.isSecureContext && !standalone && state.installPrompt ? `<button class="btn sm" id="inst-go">${icon('download')}Install</button>` : ''}</div>`;
}

/** A "Saved" tick beside a settings control for 1.5s; the live line says what was saved. */
function savedTick(at, what) {
  const row = at?.closest('.setting');
  const host = row?.querySelector('.t') || at?.closest('.field')?.querySelector('label') || (at?.matches('button') ? at.parentElement : at);
  if (!host) return;
  host.querySelector('.saved')?.remove();
  host.insertAdjacentHTML('beforeend', `<span class="saved" aria-hidden="true">${icon('check')}Saved</span>`);
  const tick = host.lastElementChild;
  const st = $('#set-st');
  if (st) st.textContent = `${what || row?.querySelector('.t')?.firstChild?.textContent?.trim() || 'Setting'} saved`;
  setTimeout(() => tick.classList.add('gone'), 1500);
  setTimeout(() => tick.remove(), 1900);
}

/**
 * The sections, in the groups the list shows them, as iOS Settings does: [id, name, icon, tile colour, more words search knows them by].
 * Each id is its card's id (and the #hash that opens it); a section this page doesn't have (no IGDB, on the iPhone) is left out.
 */
export const SETTINGS_INDEX = [
  ['', [['ios-app', `${DEVICE} app`, 'settings', '#8e8e93', 'server library icloud device widget widgets siri search calendar weekly recap background refresh diagnostics']]],
  ['People', [
    ['household', 'Household', 'home', '#7656ff', 'members invitations devices privacy profiles switch family child children kids partner share people user pair account'],
  ]],
  ['Display', [
    ['appearance', 'Appearance', 'theme', BRAND.accent, 'theme dark light black auto mode night colour color accent density compact playtime time format hours decimal week monday sunday start page first install app home screen'],
    ['library', 'Library', 'library', '#3b82f6', 'covers grid list sort titles never played unplayed hide view size'],
    ['home', 'Today page', 'home', '#f59e0b', 'home dashboard sections order show hide'],
    ['show', 'What to show', 'eye', '#06b6d4', 'hide show turn off information display achievements trophies rarity streaks comparisons devices ratings stars notes time to beat genres captures suggestions estimated hours clutter simple'],
  ]],
  ['Tracking', [
    ['schedule', 'Sync schedule', 'sync', '#22c55e', 'how often check accounts interval hourly daily weekly automatic'],
    ['detection', 'Sessions', 'clock', '#14b8a6', 'session detection shortest minutes impossible playtime overage too much steam two weeks recent import learn play pattern group same titles merge duplicate editions'],
    ['captures', 'Captures', 'captures', '#e11d48', 'screenshots clips pictures photos videos album folder match matches results review gallery'],
    ['assumed', 'Games with no hours', 'history', '#64748b', 'assumed estimate playtime xbox 360 ps3 vita achievements zero'],
  ]],
  ['Your data', [
    ['import', 'Import', 'upload', '#0ea5e9', 'csv json gametrack trueachievements yamtrack floppy savepoint slaanesh switch spreadsheet paste file zip'],
    ['export', 'Export & backups', 'download', '#16a34a', 'backup backups sqlite database csv json download keep restore copy damage check integrity'],
    ['metadata', 'Game details', 'info', '#a855f7', 'igdb twitch metadata genres developers series release dates time to beat match steam reviews'],
  ]],
  ['Connected apps', [
    ['yamtrack', 'Yamtrack', 'share', '#ec4899', 'send sync auto export tracker'],
    ['gametrack', 'GameTrack', 'check', '#f97316', 'finished ratings dates username profile sync tracker import'],
    ['homeassistant', 'Home Assistant', 'home', '#18bcf2', 'smart home hacs automation voice assist lights console plug timer webhook'],
    ['reporting', 'Report to other apps', 'share', '#8b5cf6', 'send share romm ryot tracker webhook automatic'],
  ]],
  ['Alerts & access', [
    ['notifications', 'Notifications', 'bell', '#ef4444', 'webhook discord fluxer slack ntfy gotify telegram push phone milestone home assistant n8n weekly summary alerts'],
    ['security', 'Password', 'lock', '#6b7280', 'security login sign in log out logout sign out protect reverse proxy'],
    ['tokens', 'TV, calendar & API tokens', 'key', '#eab308', 'spreadsheet link google sheets excel csv calendar link upcoming releases wishlist release dates feed ics ical google apple outlook subscribe apple tv pair token api scripts home assistant homepage playnite revoke mcp model context protocol ai assistant claude chatgpt codex cursor vs code'],
  ]],
  ['Help', [
    ['help', 'Help & contact', 'mail', '#0a84ff', 'support email contact question problem bug feedback diagnostics logs version about privacy policy'],
  ]],
];
/** What people look for in Settings that lives elsewhere: found here too, and opened where it is. */
const inBrowser = () => state.runtime !== 'ios';
const ELSEWHERE = [
  { id: 'my-password', title: 'Your password and recovery code', sub: 'Household', ic: 'lock', c: '#6b7280', kw: 'change my personal password forgot recovery code login', when: () => !!family?.me, go: (open) => { householdTab('Privacy'); open('household'); } },
  { id: 'captures', title: 'Captures', sub: 'Its own page', ic: 'captures', c: '#06b6d4', kw: 'capture captures screenshot screenshots clips videos photos pictures album folder match', when: inBrowser, go: () => navigate('/captures') },
  { id: 'timer', title: 'Start a timer', sub: 'Times a game while you play it', ic: 'clock', c: '#14b8a6', kw: 'play timer stopwatch live now playing', when: () => !window.vestigoApp?.readOnly, go: () => startTimerSheet() },
  { id: 'accounts', title: 'Accounts', sub: 'Connect, sync now or disconnect', ic: 'user', c: 'var(--accent)', kw: 'accounts connect add account link unlink disconnect sign in sync now refresh reconnect steam xbox playstation psn nintendo', go: () => navigate('/accounts') },
  { id: 'fixes', title: 'Recent fixes', sub: 'See and undo what you changed', ic: 'history', c: '#64748b', kw: 'undo revert mistake changed history go back', go: () => navigate('/librarian/fixes') },
  { id: 'checkup', title: 'Checkup', sub: 'Finds wrong hours, dates and duplicates', ic: 'check', c: '#22c55e', kw: 'wrong hours incorrect fix repair duplicate duplicates dates missing tidy up clean', go: () => navigate('/librarian/checkup') },
  { id: 'restore', title: 'Restore points', sub: 'Go back to a saved copy', ic: 'history', c: '#16a34a', kw: 'restore backup recover go back undo lost', go: () => navigate('/librarian/review?restore=1') },
  { id: 'news', title: 'Release notes', sub: 'What’s new, and updates', ic: 'info', c: '#0a84ff', kw: 'what’s what\'s new release notes changes update updates upgrade version', when: () => inBrowser() && window.vestigoApp?.mode !== 'device', go: () => navigate('/system?release-notes') },
];
/** Asked for often and not a setting at all: said, not "nothing found". */
/** Buttons whose words say nothing without what is around them: no result of a search. */
const PLAIN_BUTTON = /^(connect|disconnect|change|save( & test)?|send now|check( again| now)?|try again|download|see matched games|email|remove|revoke)$/i;
/** What else people call a service. */
const SERVICE_WORDS = { steam: 'valve steam deck', xbox: 'microsoft game pass series one 360', psn: 'psn sony ps3 ps4 ps5 vita trophies', nintendo: 'switch parental controls' };
const wordsOf = (s) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const NO_SETTING = [[/^(lang|locale|translat)/i, `${BRAND.name} is in English. Dates and numbers follow your ${window.vestigoApp ? DEVICE : 'browser'}’s language.`],
  [/^(font|text ?size|bigger text|larger text|zoom)/i, `Text follows the size set ${window.vestigoApp ? `on your ${DEVICE}, under Settings › Display & Brightness › Text Size` : 'in your browser. Zoom works too'}.`],
  [/^(24|12)[ -]?h|^(am|pm)\b|^clock/i, `Clock times follow your ${window.vestigoApp ? DEVICE : 'browser'}: 24-hour if that is what it uses.`],
  [/^time ?zone/i, window.vestigoApp?.mode === 'device' ? `Days and times follow your ${DEVICE}’s time zone.` : 'Days and times follow the server’s time zone. System, under Advanced, shows which.'],
  [/^(reset|erase|start over|delete (everything|all|my)|wipe)/i, `${BRAND.name} has no button that erases everything. To take a service’s games out, disconnect it in Accounts. To go back to how your library was, open Restore points.`]];
const THEME_NAME = { dark: 'Dark', black: 'Black', light: 'Light', auto: 'Auto' };

/** A number or time that can't be saved is said in plain words, and the box shows what is saved again (never an emptied number as 0). */
const usable = (el) => {
  if (!el.matches('input[type=number], input[type=time]')) return true;
  if (el.value && el.checkValidity()) { el.dataset.was = el.value; return true; }
  el.value = el.dataset.was ?? el.defaultValue;
  toast(el.type === 'time' ? 'Choose a time.' : `Type a whole number from ${el.min} to ${el.max}.`, { bad: true });
  return false;
};

/**
 * Settings as a list of sections that open one at a time: beside the list on a wide screen, in its
 * place on a phone (a step in history, so Back and the app's swipe-back return to the list). The #hash
 * names the open section, so links, a reload and rerender() land on it. Search finds any one setting.
 */
function settingsNav(view, stale, { s, auth, tokens, ig, yt, gt, bk, reports, home, secFirst, version, accs = null }) {
  const split = view.querySelector('#set-split');
  const list = view.querySelector('#set-list');
  const hits = view.querySelector('#set-hits');
  const q = view.querySelector('#set-q');
  const h1 = view.querySelector('#set-h1');
  const backBtn = view.querySelector('.set-back');
  const narrow = matchMedia(PHONE_LAYOUT);
  const panes = [...view.querySelectorAll('.set-pane')];
  const has = (id) => panes.some((p) => p.id === id);
  const groups = SETTINGS_INDEX.map(([g, rows]) => [g, rows.filter(([id]) => has(id))]).filter(([, rows]) => rows.length);
  const meta = Object.fromEntries(groups.flatMap(([g, rows]) => rows.map(([id, name, ic, c, kw]) => [id, { id, name, ic, c, group: g,
    kw: window.vestigoApp ? kw.replace('trueachievements ', '') : kw }]))); // its script runs in a computer's browser: not offered in the iPhone app
  const warn = (t) => `<span class="set-val warn">${t}</span>`;
  // what each row says on its right, as iOS shows a setting's value
  const values = (st) => ({
    appearance: `${THEME_NAME[st.theme] || 'Auto'} · ${(ACCENTS.find(([c]) => c === accentOf(st))?.[1] || 'Custom').replace(' (default)', '')}`,
    library: st.library_view === 'list' ? 'List' : 'Covers',
    // (on the iPhone checks come while the app is open and when iOS allows: a clock time it can't keep is not shown)
    show: st.hide_info ? `${st.hide_info.split(',').length} hidden` : 'Everything',
    schedule: state.runtime === 'ios' ? 'While the app is open' : esc(clockWords(st.schedule_label)).replace(/ (?=[ap]m\b)/gi, '\u00a0'),
    detection: `Shortest ${st.min_session_minutes} min`,
    assumed: st.assumed_hours ? 'On' : 'Off',
    export: !bk ? 'Status unknown' : !bk.dir ? 'Backups unavailable' : { daily: 'Daily backups', weekly: 'Weekly backups', off: 'Backups off' }[st.backup_mode] || '',
    metadata: !ig ? '' : !ig.configured ? 'Off' : ig.last_error ? warn('Error') : plural(ig.coverage.matched, 'game'),
    yamtrack: !yt?.configured ? 'Not set up' : st.yamtrack_auto ? 'Auto-send on' : 'Auto-send off',
    gametrack: !gt?.configured ? 'Not set up' : gt.last && !gt.last.ok ? warn('Not read') : esc(gt.username),
    homeassistant: homeValue(home),
    reporting: reportValue(reports?.filter((t) => t.id !== 'homeassistant')),
    notifications: st.webhook_ready ? `${CHANNEL[st.webhook_kind]?.name || 'Webhook'}${st.weekly_summary ? ' · weekly' : ''}` : 'Off',
    household: family?.me ? esc(family.me.name) : '',
    security: auth.password_source === 'env' ? 'Set by the server' : auth.auth_enabled ? 'On' : warn('Not set'),
    tokens: tokens.length ? plural(tokens.length, 'token') : '', // (its name leaves no room for "None")
    help: version ? `Version ${esc(version)}` : '',
  });
  const row = ({ id, name, ic, c }, v) => `<button type="button" class="item set-row" data-open="${id}"><span class="mi set-ic" style="--c:${c}">${icon(ic, 'ic-16')}</span><span class="grow ttl">${esc(name)}</span><span class="set-val" data-val="${id}">${v[id] || ''}</span>${icon('chevR', 'ic-16 chev')}</button>`;
  const v0 = values(s);
  // The pages beside Settings (your accounts, the system tools): rows of this list, so a wide screen's
  // sidebar needs one entry for all of setup.
  const PAGE_ROW = {
    '/accounts': ['var(--accent)', () => (!accs ? '' : accs.length ? plural(accs.length, 'account') : warn('None yet'))],
    '/system': ['var(--muted)', () => '<span class="badge bad hide" data-count="errors"></span>'],
    '/api': ['var(--muted)', () => 'Docs'],
  };
  const pageRow = (n) => `<a class="item set-row set-link" href="${n.href}" data-link><span class="mi set-ic" style="--c:${PAGE_ROW[n.path][0]}">${icon(n.icon, 'ic-16')}</span><span class="grow ttl">${esc(n.label)}</span><span class="set-val">${PAGE_ROW[n.path][1]()}</span>${icon('chevR', 'ic-16 chev')}</a>`;
  const pageGroup = (group, title, id) => {
    const pages = navItems().filter((n) => n.under === '/settings' && n.group === group && PAGE_ROW[n.path]);
    return pages.length ? `<section class="set-group" aria-labelledby="${id}"><h2 class="nav-group" id="${id}">${title}</h2><div class="card pad-0">${pages.map(pageRow).join('')}</div></section>` : '';
  };
  list.innerHTML = `${secFirst ? `<button type="button" class="set-alert" data-open="security">${icon('lock', 'ic-16')}<span><b>No password set.</b> Anyone on your network can open ${BRAND.name}. Set one.</span></button>` : ''}
    ${pageGroup('Setup', 'Your accounts', 'sg-accounts')}
    ${groups.map(([g, rows], i) => `<section class="set-group"${g ? ` aria-labelledby="sg-${i}"` : ''}>${g ? `<h2 class="nav-group" id="sg-${i}">${g}</h2>` : ''}<div class="card pad-0">${rows.map(([id]) => row(meta[id], v0)).join('')}</div></section>`).join('')}
    ${pageGroup('Advanced', 'Advanced', 'sg-advanced')}`;
  applyBadges();
  const rows = [...list.querySelectorAll('.set-row[data-open]')];

  // ---- search: every row, field, button and heading of every section, found by its words or the section's
  const index = [];
  const seen = new Set();
  const add = (pane, el, title, more = '') => {
    title = title.replace(/\s+/g, ' ').replace(/Saved$/, '').trim();
    if (!title || seen.has(`${pane.id}|${title}`)) return;
    seen.add(`${pane.id}|${title}`);
    const m = meta[pane.id];
    index.push({ pane: pane.id, el, title, sec: m.name, text: `${title} ${more} ${m.name} ${m.kw}`.toLowerCase(), own: `${title} ${more}`.toLowerCase() });
  };
  for (const p of panes) {
    if (!meta[p.id]) continue;
    add(p, null, meta[p.id].name);
    p.querySelectorAll('.setting').forEach((el) => add(p, el, el.querySelector('.t')?.textContent || '', el.querySelector('.d')?.textContent || ''));
    p.querySelectorAll('.field').forEach((el) => !el.closest('.rep-off') && add(p, el, el.querySelector('label')?.textContent || '', el.querySelector('.help')?.textContent || ''));
    p.querySelectorAll('h3, [data-rep] h2, .btn, label.btn').forEach((el) => {
      const title = el.textContent || el.getAttribute('aria-label') || '';
      if (!el.closest('.setting, .field, .item') && !(el.matches('.btn') && (PLAIN_BUTTON.test(title.trim()) || el.closest('.rep-off')))) add(p, el, title, el.matches('.rep-off h2') ? el.closest('summary').textContent : '');
    });
    // (each app the import guides name: "epic" or "retroarch" leads to how to bring its hours over)
    p.querySelectorAll('.imp-guide p > b:first-child').forEach((el) => add(p, el.parentElement, `Import from ${el.textContent}`, el.parentElement.textContent));
  }
  for (const x of ELSEWHERE) {
    if (meta[x.id] || (x.when && !x.when())) continue; // (a section of its own answers for it)
    elsewhere(x);
  }
  // the services to connect are read when a search begins: "xbox" leads to connecting it, not only to settings that name it
  q.addEventListener('focus', async () => {
    const list = await api('/platforms').catch(() => null);
    if (stale() || !list) return;
    for (const p of list.filter((x) => !x.push)) {
      const linked = accs?.some((a) => a.platform === p.id);
      elsewhere({ title: linked ? p.label : `Connect ${p.label}`, sub: linked ? 'Connected. See it in Accounts' : 'A place you play', ic: 'user', c: 'var(--accent)', kw: `connect account ${SERVICE_WORDS[p.id] || ''} ${FOR[p.id] || ''}`,
        go: () => navigate(linked ? '/accounts' : `/accounts?add=${encodeURIComponent(p.id)}`) });
    }
    if (q.value) search();
  }, { once: true });
  function elsewhere(x) {
    index.push({ pane: '', el: null, go: x.go, ic: x.ic, c: x.c, title: x.title, sec: x.sub, text: `${x.title} ${x.kw}`.toLowerCase(), own: `${x.title} ${x.kw}`.toLowerCase() });
  }
  const find = (text) => {
    const words = wordsOf(text);
    if (!words.length) return text.trim() ? [] : null;
    // from the start of a word ("itch" is not Twitch or Switch); anywhere in one only when that finds nothing
    const starts = (s, w) => wordsOf(s).some((x) => x.startsWith(w));
    const within = (s, w) => s.includes(w);
    const score = (x, has) => (x.title.toLowerCase().startsWith(words[0]) ? 0 : words.every((w) => has(x.title.toLowerCase(), w)) ? 1 : words.every((w) => has(x.own, w)) ? 2 : 3) + (x.el ? 0.5 : 0);
    for (const has of [starts, within]) {
      // (a row that only its section's words name stays out: the section itself is there)
      const res = index.filter((x) => words.every((w) => has(x.text, w)) && (!x.el || words.some((w) => has(x.own, w))));
      if (res.length) return res.map((x) => [score(x, has), x]).sort((a, b) => a[0] - b[0]).slice(0, 30).map(([, x]) => x);
    }
    return [];
  };
  let found = [];
  const search = () => {
    const res = find(q.value);
    hits.hidden = !res;
    list.hidden = !!res;
    if (!res) return;
    found = res;
    const note = NO_SETTING.find(([re]) => re.test(q.value.trim()))?.[1];
    hits.innerHTML = res.length
      ? `${note ? `<p class="small muted set-none">${note}</p>` : ''}<div class="card pad-0">${res.map((x, i) => `<button type="button" class="item set-hit" data-hit="${i}"><span class="mi set-ic" style="--c:${x.c || meta[x.pane].c}">${icon(x.ic || meta[x.pane].ic, 'ic-16')}</span><span class="grow"><span class="ttl">${esc(x.title)}</span><span class="sub">${x.el || x.go ? esc(x.sec) : 'Section'}</span></span>${icon('chevR', 'ic-16 chev')}</button>`).join('')}</div>`
      : `<p class="small muted set-none">${note || `No setting matches “${esc(q.value.trim())}”.`}</p><button type="button" class="btn" data-search-all>${icon('search')}Search all of ${BRAND.name}</button>`;
    $('#set-st').textContent = res.length ? `${plural(res.length, 'result')}` : 'No results';
  };
  q.addEventListener('input', search);
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && q.value) { e.preventDefault(); q.value = ''; search(); }
    if (e.key === 'Enter' && found.length && !hits.hidden) { e.preventDefault(); hits.querySelector('.set-hit')?.click(); }
    else if (e.key === 'Enter' && !hits.hidden) { e.preventDefault(); palette(q.value.trim()); }
  });
  // (an account, a page or a game is no setting: the search of everything knows those)
  hits.addEventListener('click', (e) => { if (e.target.closest('[data-search-all]')) palette(q.value.trim()); });

  // ---- opening and closing a section
  const defaultId = secFirst ? 'security' : has('ios-app') ? 'ios-app' : 'appearance';
  let last = null;
  const fromHash = () => {
    let id = '';
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { /* a broken hash: the list */ }
    const el = id ? view.querySelector(`#${CSS.escape(id)}`) : null;
    const pane = el?.closest('.set-pane');
    return pane && meta[pane.id] ? { id: pane.id, el: el === pane ? null : el } : null;
  };
  const show = (id) => {
    const want = id || (narrow.matches ? null : defaultId);
    const inside = !!id && narrow.matches;
    split.classList.toggle('in', inside);
    panes.forEach((p) => p.classList.toggle('on', p.id === want));
    rows.forEach((r) => { const on = r.dataset.open === want; r.classList.toggle('on', on); if (on) r.setAttribute('aria-current', 'true'); else r.removeAttribute('aria-current'); });
    backBtn.hidden = !inside;
    h1.textContent = inside ? meta[id].name : 'Settings';
    const top = document.querySelector('#app .top-title');
    if (top) top.textContent = h1.textContent;
    if (want) last = want;
  };
  const flash = (el) => {
    const behavior = scrollMotion();
    // (inside something folded: open it first)
    for (let d = el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
    el.scrollIntoView({ behavior, block: 'center' });
    el.classList.remove('set-flash');
    void el.offsetWidth;
    el.classList.add('set-flash');
    setTimeout(() => el.classList.remove('set-flash'), 1800);
    el.querySelector('input:not([type=hidden]), select, textarea, button, summary')?.focus({ preventScroll: true });
  };
  const open = (id, target) => {
    if (!meta[id]) return;
    // on a phone the iPhone app's row opens the app's own settings at once: its pane only held a button to them
    if (id === 'ios-app' && !target && narrow.matches && window.vestigoApp?.openSettings) { window.vestigoApp.openSettings(); return; }
    if (narrow.matches) {
      keepPlace();
      history.pushState({ n: (history.state?.n || 0) + 1, tab: history.state?.tab, set: id }, '', `/settings#${id}`);
    } else history.replaceState(history.state, '', `/settings#${id}`);
    if (narrow.matches) {
      slideStep('push', () => {
        show(id);
        appCanGoBack();
        if (target) { flash(target); return; }
        window.scrollTo({ top: 0 });
        h1.tabIndex = -1;
        h1.focus({ preventScroll: true });
      });
      return;
    }
    show(id);
    appCanGoBack();
    if (target) flash(target);
    else if (window.scrollY > split.offsetTop) window.scrollTo({ top: 0, behavior: scrollMotion() });
  };
  const back = () => {
    if (history.state?.set) { history.back(); return; }
    history.replaceState({ n: history.state?.n || 0, tab: history.state?.tab }, '', '/settings');
    toList();
  };
  const toList = () => {
    show(null);
    appCanGoBack();
    window.scrollTo({ top: window.vestigoApp ? history.state?.y || 0 : 0 }); // (in the app, where the list was left)
    list.querySelector(`[data-open="${last}"]`)?.focus({ preventScroll: true });
  };
  list.addEventListener('click', (e) => { const b = e.target.closest('[data-open]'); if (b) open(b.dataset.open); });
  hits.addEventListener('click', (e) => {
    const b = e.target.closest('[data-hit]');
    const x = b && found[b.dataset.hit];
    if (x) x.go ? x.go(open) : open(x.pane, x.el);
  });
  backBtn.addEventListener('click', back);
  // a link within the page to another section (#metadata) opens it in place
  view.querySelector('.set-panes').addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    const el = view.querySelector(a.getAttribute('href'));
    const pane = el?.closest('.set-pane');
    if (!pane) return;
    e.preventDefault();
    open(pane.id, el === pane ? null : el);
  });
  // Back, swipe-back and the browser's own Back move between the list and a section without loading the page again
  state.onPop = (tapped) => {
    if (stale() || !split.isConnected || (location.pathname.replace(/\/+$/, '') || '/') !== '/settings') return false;
    const h = fromHash();
    const step = () => { if (h) { show(h.id); appCanGoBack(); } else toList(); };
    if (tapped) slideStep('pop', step); else step(); // (a swipe has moved the page already)
    return true;
  };
  const onWidth = () => { if (!stale() && split.isConnected) show(fromHash()?.id); };
  narrow.addEventListener('change', onWidth);
  state.onLeave = () => narrow.removeEventListener('change', onWidth);
  return {
    start() {
      const h = fromHash() || (new URLSearchParams(location.search).has('pair') && has('tokens') ? { id: 'tokens' } : null);
      show(h?.id);
      if (h?.el) setTimeout(() => flash(h.el), 60);
    },
    refresh(st) {
      // (what needs something set first shows once it is)
      const send = $('#wk-send');
      if (send) send.hidden = !st.webhook_ready;
      const time = $('#bk-time');
      if (time) time.hidden = st.backup_mode === 'off';
      for (const el of $$('[data-defaults-row]')) el.hidden = !Object.keys(changedLooks(el.dataset.defaultsRow, st, s.display_defaults)).length;
      const v = values(st);
      for (const el of list.querySelectorAll('[data-val]')) if (el.dataset.val in v) el.innerHTML = v[el.dataset.val];
    },
  };
}

const CAL_SESSIONS = '<p>Your last two years of play. Anyone with the link can see which games you played, when and for how long. Your notes stay out, and you can turn the link off here at any time.</p>';
const CAL_RELEASES = '<p>The day each game on your Steam wishlist, or marked Wishlist here, comes out. Anyone with the link can see those games, but not what you play. You can turn the link off here at any time.</p>';
/** What the link for upcoming releases would show now (GET /releases/upcoming). */
function upcomingNote(u) {
  const next = u.releases.filter((r) => !r.out);
  const day = (r) => r.date_text || fmtDate(new Date(`${r.on}T12:00`).getTime(), { month: 'long', day: 'numeric', year: 'numeric' });
  return `${next.length ? `<p><b>${plural(next.length, 'game')} to come.</b> Next: ${next.slice(0, 3).map((r) => `${esc(r.title)} (${esc(day(r))})`).join(', ')}.</p>` : '<p><b>No game with a release date yet.</b> New ones show up on their own.</p>'}${u.undated ? `<p>${plural(u.undated, 'more game')} ${u.undated === 1 ? 'has' : 'have'} no month or day yet and ${u.undated === 1 ? 'is' : 'are'} added once ${u.undated === 1 ? 'it does' : 'they do'}.</p>` : ''}${u.steam && !u.steam.games ? '<p>Steam shows no wishlist. If yours is not empty, set your Steam profile to Public.</p>' : ''}`;
}

/**
 * Copies `text`, which `at` shows. A page on plain http, as most home servers are, has no clipboard of its own:
 * the text is put where it is shown, selected and copied from there.
 */
async function copyFrom(at, text) {
  let done = await navigator.clipboard?.writeText(text).then(() => true, () => false);
  if (!done) { at.textContent = text; getSelection().selectAllChildren(at); done = document.execCommand('copy'); }
  toast(done ? 'Copied' : 'Select the text and copy it');
}

export async function settings(view, stale) {
  const onDevice = state.runtime === 'ios';
  const [s, tokens, auth, bk, ig, yt, health, reports, home, gt] = await Promise.all([api('/settings'), onDevice ? [] : api('/tokens'), api('/auth/status'), api('/backups').catch(() => null), api('/igdb/status').catch(() => null), onDevice ? null : api('/yamtrack/status').catch(() => null), api('/health').catch(() => null), api('/reporting').catch(() => null), api('/homeassistant').catch(() => null), api('/gametrack/status').catch(() => null)]);
  if (stale()) return;
  // (for the row that leads to Accounts: how many are connected)
  const [assumed, accs] = await Promise.all([api('/history/assumed').catch(() => null), api('/accounts').catch(() => null)]);
  if (stale()) return;
  const sw = (key, title, desc) => `<div class="setting"><div><div class="t">${title}</div><div class="d">${desc}</div></div><label class="switch"><input type="checkbox" switch data-set="${key}" ${s[key] ? 'checked' : ''} aria-label="${esc(title)}"><span></span></label></div>`;
  const accent = accentOf(s);
  // Security: first on the page while anyone on the network can open Vestigo, else in its place
  const securityCard = onDevice || family ? '' : `<div class="card set-pane cells" id="security"><div class="card-h"><h2>Password</h2></div>
          ${auth.password_source === 'env' ? `<p class="small muted">Password is set with <code>${esc(auth.password_env || 'VESTIGO_PASSWORD')}</code> and can’t be changed here.</p>` : `
          <form class="stack" id="pw-f">${auth.auth_enabled ? '<div class="field"><label for="pw-current">Current password</label><input class="input" id="pw-current" type="password" name="current" autocomplete="current-password"></div>' : `<p class="small muted" style="margin:0">No password set: anyone on your network can open ${BRAND.name}. Set one before you make it reachable from the internet.</p>`}
            <div class="field"><label for="pw-new">${auth.auth_enabled ? 'New password' : 'Password'}</label><input class="input" id="pw-new" type="password" name="password" autocomplete="new-password"><div class="help">At least 6 characters.</div></div>
            <div class="field"><label for="pw-again">${auth.auth_enabled ? 'New password again' : 'Password again'}</label><input class="input" id="pw-again" type="password" name="again" autocomplete="new-password"></div>
            <div class="row wrap"><button class="btn${auth.auth_enabled ? '' : ' primary'}">${auth.auth_enabled ? 'Change password' : 'Set password'}</button>${auth.auth_enabled ? '<button type="button" class="btn ghost danger" id="pw-remove">Remove password</button>' : ''}</div></form>`}
        </div>`;
  const secFirst = !onDevice && !auth.auth_enabled && auth.password_source !== 'env';
  view.innerHTML = `
    <div class="page-h set-head"><div><button type="button" class="set-back" hidden>${icon('back', 'ic-16')}Settings</button><h1 id="set-h1">Settings</h1></div><span class="vh" role="status" id="set-st"></span></div>
    <div class="set-split" id="set-split">
      <nav class="set-nav" aria-label="Settings sections">
        <div class="search set-search">${icon('search', 'ic-16')}<input class="input" type="search" id="set-q" placeholder="Search settings" aria-label="Search settings" autocomplete="off" spellcheck="false" enterkeyhint="search"></div>
        <div id="set-hits" class="set-hits" hidden></div>
        <div id="set-list" class="set-list"></div>
      </nav>
      <div class="set-panes">
        ${onDevice ? '' : '<div class="card set-pane" id="household"></div>'}
        ${window.vestigoApp ? appCard() : ''}
        <div class="card set-pane cells" id="appearance"><div class="card-h"><h2>Appearance</h2><span class="tiny muted">Saved for every device</span></div>
          ${segSetting('theme', 'Theme', [['dark', 'Dark'], ['black', 'Black'], ['light', 'Light'], ['auto', 'Auto']], s, 'Black is pure black for OLED screens', { menu: false })}
          <div class="setting"><div><div class="t" id="accent-t">Accent</div></div><div class="row wrap" role="group" aria-labelledby="accent-t">${ACCENTS.map(([c, name]) => `<button class="swatch" data-accent="${c}" style="--c:${c}" aria-label="${name}" title="${name}" aria-pressed="${accent === c}"></button>`).join('')}
            <input type="color" class="swatch" id="accent-custom" value="${esc(accent)}" title="Custom color" aria-label="Custom accent color"></div></div>
          ${segSetting('ui_density', 'Spacing', [['comfortable', 'Comfortable'], ['compact', 'Compact']], s, 'Compact fits more on screen')}
          ${segSetting('time_format', 'Playtime written as', [['hm', '1h 5m'], ['decimal', '1.1h']], s)}
          <div class="setting"><div><div class="t">Currency</div><div class="d">For the prices you type under “How you have it”</div></div><select class="input" data-str="currency" style="width:auto" aria-label="Currency">${[...new Set(['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'BRL', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'MXN', 'NZD', 'INR', 'KRW', 'CNY', s.currency || 'USD'])].map((c) => `<option value="${esc(c)}" ${(s.currency || 'USD') === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
          <div class="setting"><div><div class="t">Week starts on</div><div class="d">For “this week”, weekly charts, the weekly summary and weekly backups</div></div><select class="input" data-num="week_starts_on" style="width:auto"><option value="1" ${s.week_starts_on === 1 ? 'selected' : ''}>Monday</option><option value="0" ${s.week_starts_on === 0 ? 'selected' : ''}>Sunday</option></select></div>
          <div class="setting"><div><div class="t">Start page</div><div class="d">What opens when you launch ${BRAND.name}</div></div><select class="input" data-str="start_page" style="width:auto">${[['home', 'Today'], ['library', 'Library'], ['stats', 'Activity'], ['sessions', 'Sessions']].map(([v, l]) => `<option value="${v}" ${s.start_page === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          ${window.vestigoApp ? '' : installRow()}
          ${defaultsRow('appearance', s, 'Currency and the first day of the week stay as they are.')}
        </div>
        <div class="card set-pane cells" id="library"><div class="card-h"><h2>Library</h2></div>
          ${segSetting('library_view', 'Default view', [['grid', 'Covers'], ['list', 'List']], s)}
          ${segSetting('cover_size', 'Cover size', [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']], s)}
          ${segSetting('cover_titles', 'Titles on covers', [['auto', 'If no cover'], ['always', 'Always'], ['never', 'Never']], s, '“If no cover” names only the games without a picture')}
          <div class="setting"><div class="t">Default sort</div><select class="input" data-str="default_library_sort" style="width:auto">${[['recent', 'Recently played'], ['playtime', 'Most played'], ['title', 'A–Z'], ['trending', 'Trending'], ['added', 'Recently added'], ['rating', 'Top rated'], ['reviews', 'Best Steam reviews']].map(([v, l]) => `<option value="${v}" ${s.default_library_sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          ${sw('library_hide_unplayed', 'Hide never-played games', 'Owned games you have never launched stay out of the library unless you ask for them')}
          ${defaultsRow('library', s)}
        </div>
        <div class="card set-pane" id="home"><div class="card-h"><h2>Today page</h2></div>
          <p class="small muted" style="margin-top:-6px" id="lay-h">Which sections the Today page shows, and in what order.</p>
          <div id="set-layout"></div>
          ${defaultsRow('home', s)}
        </div>
        ${showPane(s, onDevice)}
        <div class="card set-pane cells" id="schedule"><div class="card-h"><h2>Sync schedule</h2><span class="badge accent" id="sched-label">${esc(clockWords(s.schedule_label))}</span></div>
          <p class="small muted" style="margin-top:-6px">${onDevice ? `How often ${BRAND.name} checks your accounts while the app is open. In the background iOS chooses when it may check, so those checks can come later than this. The playtime added between two checks becomes one session. Saved as you change it.` : `How often ${BRAND.name} checks your accounts. The playtime added between two checks becomes one session, so checking more often gives more exact session times. An account can have its own schedule. Saved as you change it.`}</p>
          <form class="stack" id="sched-f">${scheduleFields(s)}</form>
        </div>
        ${capturesPane(onDevice)}
        <div class="card set-pane cells" id="assumed"><div class="card-h"><h2>Games with no playtime</h2></div>
          <p class="small muted" style="margin-top:-6px">Xbox 360, PS3 and PS Vita games report your achievements and when you last played, but no hours. They sit at 0h in every total and chart.</p>
          <div class="setting"><div><div class="t">Assume their hours</div><div class="d">Estimate each game’s hours from when you unlocked its achievements, how rare they are and the game’s typical length. Off by default: with it off, your totals hold only hours a platform reported or you entered.</div></div><label class="switch"><input type="checkbox" switch id="as-on" ${s.assumed_hours ? 'checked' : ''} aria-label="Assume hours for games with no playtime"><span></span></label></div>
          <div id="as-info">${assumedInfo(assumed, ig)}</div>
          <details style="margin-top:12px"><summary class="small" style="cursor:pointer">How the estimate works</summary>
            <ul class="small muted" style="margin:8px 0 0;padding-left:18px">
              <li><b>The hours are a guess:</b> unlocks less than three hours apart are one sitting. More sittings, longer ones, more days from your first unlock to your last play and rarer achievements all mean more hours. IGDB’s typical time for the game × the share of its achievements you unlocked weighs in, more the larger the share; a game IGDB has no time for is guessed from your unlocks alone. It is never less than your unlocks show, never more than the days you played could hold, and never over 200h. A game you marked beaten or completed counts a good part of its main story. The kind of game counts too: a racing or arcade sitting is shorter than a role-playing one.</li>
              <li><b>Xbox 360 games with a little time:</b> when Xbox does report time for an Xbox 360 game, that is only your play on a newer console. Your years on the 360 are guessed from the achievements you earned before 2015, and added beside it.</li>
              <li><b>How good a guess:</b> tested on 473 Xbox and PlayStation games that do report hours, it was within a factor of two for two games in three, and closest for games played over many sittings. Each game’s page shows the range its hours likely fall in.</li>
              <li><b>The dates are not:</b> they come from your unlock times and the last-played date, so the hours land in the weeks you played.</li>
              <li><b>Always told apart:</b> assumed hours have their own pattern and name in every chart and on the game’s page. They never count toward streaks, sessions, today or this week.</li>
              <li><b>Nothing reported is changed:</b> with this off, no assumed hour is left anywhere. One game drops its own when its platform reports time or you add its hours by hand; to leave one game out, use “Fix this game” on its page.</li>
            </ul></details>
        </div>
        <div class="card set-pane cells" id="detection"><div class="card-h"><h2>Sessions</h2></div>
          <div class="setting"><div><div class="t">Shortest session</div><div class="d">In minutes. Play shorter than this isn’t lost: it is added to the next session</div></div><input class="input" type="number" inputmode="numeric" min="0" max="120" data-unit="min" data-num="min_session_minutes" value="${s.min_session_minutes}" style="width:90px" aria-label="Shortest session, in minutes"></div>
          <div class="setting"><div><div class="t">Leeway for too much playtime</div><div class="d">In minutes. A platform sometimes reports more new play than fits since the last check. Anything beyond that time and this leeway counts as older play, not as a session</div></div><input class="input" type="number" inputmode="numeric" min="0" max="600" data-by="5" data-unit="min" data-num="max_overage_minutes" value="${s.max_overage_minutes}" style="width:90px" aria-label="Leeway for too much playtime, in minutes"></div>
          ${sw('use_recent_on_import', 'Start with Steam’s last two weeks', 'When you connect Steam, the play it reports for the last two weeks becomes a session. Off, it counts as older play')}
          ${sw('history_learn', `Date older play the way you play`, `${BRAND.name} learns from the games it tracked from start to finish, and spreads hours from before tracking the same way`)}
          ${sw('auto_merge_titles', 'One entry for the same game', 'A game you have on Steam, Xbox and PlayStation is one game in your library, also when its editions differ')}
        </div>
        <div class="card set-pane" id="import"><div class="card-h"><h2>Import</h2></div>
          <p class="small muted imp-intro">Preview a file or paste your games. You’ll see how your library would change before you save anything.</p>
          <div class="imp-upload">
            <label class="btn primary">${icon('upload')}Choose a file<input type="file" id="imp-file" class="vh" multiple accept=".csv,.tsv,.json,.txt,.zip,.xml,.lrtl,.cfg,.db,.sqlite,.dat,.cache,.ini,.yml,.sfo,.storedata,.lss,.html,.lua,text/csv,text/tab-separated-values,application/json,application/zip,text/xml"></label>
            ${window.vestigoApp ? '' : `<label class="btn desk-only">${icon('library')}Choose a folder<input type="file" id="imp-folder" class="vh" webkitdirectory></label>`}
            <div class="small muted">A spreadsheet, or the file or folder another app keeps its play time in</div>
          </div>
          <details id="import-gog" class="imp-guide">
            <summary>Import GOG games <span class="muted">· Heroic, Lutris or Galaxy</span></summary>
            <p>Bring in playtime and dates for GOG games only. Preview the changes first. Choose a newer file later to update your hours.</p>
            <div class="imp-upload" style="text-align:left;overflow-wrap:anywhere">
              <b>Heroic · Linux and Steam Deck</b>
              <div class="small muted">Close Heroic. Choose <code>~/.config/heroic</code> or, for Flatpak, <code>~/.var/app/com.heroicgameslauncher.hgl/config/heroic</code>. Press Ctrl+H to show hidden folders. Only played GOG titles and their times are sent.</div>
              ${window.vestigoApp ? '' : `<label class="btn">${icon('library')}Choose Heroic folder<input id="imp-gog-folder" type="file" class="vh" webkitdirectory></label>`}
              <b>Lutris · Linux and Steam Deck</b>
              <div class="small muted">Close Lutris. Choose <code>~/.local/share/lutris/pga.db</code> or, for Flatpak, <code>~/.var/app/net.lutris.Lutris/data/lutris/pga.db</code>.</div>
              <b>GOG Galaxy · Windows</b>
              <div class="small muted">Exit Galaxy. Choose <code>galaxy-2.0.db</code> in <code>C:\\ProgramData\\GOG.com\\Galaxy\\storage</code> or the export script’s <code>gameDB.csv</code>.</div>
              <div class="small muted">${onDevice ? 'Your app previews database files on this device.' : 'Your server receives the entire database for preview. Galaxy files can include sign-in keys. Only use a server you trust, or choose the CSV instead.'} You can also select Heroic’s <code>timestamp.json</code> and <code>gog_library.json</code> together.</div>
              <label class="btn">${icon('upload')}Choose GOG files<input type="file" id="imp-gog-file" class="vh" multiple accept=".db,.db-wal,.json,.csv"></label>
            </div>
          </details>
          <details id="imp-paste"><summary>Paste from a spreadsheet or JSON</summary>
            <p class="small muted">Include your column names in the first row. A title is enough if you don’t know the hours.</p>
            <textarea class="input mono" id="imp-text" aria-label="CSV or JSON to import" rows="4" placeholder="title,platform,playtime_hours&#10;Hades,Switch,42"></textarea>
            <button class="btn" id="imp-go">Preview pasted data</button>
          </details>
          <div id="imp-r" class="small" tabindex="-1" aria-live="polite"></div>
          <details class="imp-guide"><summary>How to format a spreadsheet</summary>
            <p>Use one game per row. Copy cells directly from your spreadsheet or save as CSV. Put quotes around a name or number that contains a comma in a comma-separated file.</p>
            <pre>title,platform,playtime_hours
"Lake, Side",PC,1.5
Hades,Switch,
Celeste,PC,1:30</pre>
            <p>For 90 minutes, use <code>1.5</code>, <code>1:30</code> or <code>1h 30m</code> in <code>playtime_hours</code>. For whole minutes, use <code>playtime_minutes</code>. Leave the time empty if you’re unsure.</p>
            <p>Optional details include <code>status</code>, <code>rating</code>, <code>notes</code>, <code>first_played</code>, <code>last_played</code>, <code>date_added</code> and <code>play_count</code>. For <code>status</code>, use backlog, playing, paused, beaten, completed, dropped or wishlist. JSON can include individual <code>sessions</code>. Hours without sessions count toward lifetime play as history.</p>
          </details>
          <details class="imp-guide"><summary>Moving from a launcher or emulator <span class="muted"><span class="imp-dot">· </span>RetroArch, PCSX2, Dolphin, LaunchBox, Playnite…</span></summary>
            <p><b>RetroArch</b> · Choose the <code>logs</code> folder inside <code>playlists</code>. Each game’s hours and last play come in.</p>
            <p><b>Batocera, ES-DE and EmulationStation</b> · Choose your <code>roms</code> or <code>gamelists</code> folder. Only its game lists are read, never the games.</p>
            <p><b>LaunchBox</b> · Choose the <code>Data/Platforms</code> folder.</p>
            <p><b>Playnite</b> · Add Library Exporter Advanced, tick Sources, Platforms, Time Played, Last Played and Completion Status, then export with Playnite in English.</p>
            <p><b>GOG Galaxy</b> · ${onDevice ? 'Exit' : 'To have GOG and Epic follow along by themselves, connect them under <a class="link" href="/accounts" data-link>Accounts</a>. For one import: exit'} GOG Galaxy, then choose <code>galaxy-2.0.db</code> in <code>C:\\ProgramData\\GOG.com\\Galaxy\\storage</code> (paste that into File Explorer, because Windows hides the folder). Hours and last play come in, also for Epic and other stores you connected to Galaxy. The file goes only to your ${BRAND.name} server, which reads play times and names from it and doesn’t keep it. If several people use Galaxy there, only the one who played most is included. The <code>gameDB.csv</code> of the GOG Galaxy Export Script works too.</p>
            <p><b>Heroic</b> · Choose its <code>heroic</code> folder, in <code>~/.config</code> on Linux. For Flatpak it is in <code>~/.var/app/com.heroicgameslauncher.hgl/config</code>. Only play times and game names are read.</p>
            <p><b>Lutris</b> · In a terminal, run <code>lutris -lj &gt; lutris.json</code> and choose the file.</p>
            <p><b>Nintendo Switch</b> · With the NX Activity Log homebrew app, export your data and choose the JSON file. Every session the console logged comes in at its real time. If several people play, only the one who played most comes in.</p>
            <p><b>Cemu</b> · Choose <code>settings.xml</code> from Cemu’s folder.</p>
            <p><b>PCSX2 and DuckStation</b> · Choose the emulator’s data folder. Its <code>playtime.dat</code> has the hours and <code>gamelist.cache</code> the names.</p>
            <p><b>Dolphin</b> · Choose the <code>Dolphin Emulator</code> folder, with <code>Config</code> and <code>Cache</code> in it.</p>
            <p><b>PPSSPP</b> · Choose the <code>PSP</code> folder. Names come from your saves, so a game with no save may be left out.</p>
            <p><b>RPCS3</b> · Choose its folder, with <code>GuiConfigs</code> in it.</p>
            <p><b>OpenEmu</b> · Close OpenEmu, then choose the <code>Game Library</code> folder.</p>
            <p><b>Prism Launcher and MultiMC</b> · Choose the <code>instances</code> folder. Your instances are added up as one Minecraft.</p>
          </details>
          <details class="imp-guide"><summary>Moving from a play time tracker <span class="muted"><span class="imp-dot">· </span>Call of Duty, Overwatch, World of Warcraft, Gaming Gaiden, LiveSplit…</span></summary>
            <p>Each session comes in with its date. Close the app before you copy its file.</p>
            <p><b>Gaming Gaiden</b> · Choose <code>GamingGaiden.db</code> from its folder, <code>%ALLUSERSPROFILE%\\GamingGaiden</code>.</p>
            <p><b>Vaultime</b> · Export your sessions as JSON or CSV and choose the file.</p>
            <p><b>Onion on a Miyoo handheld</b> · On the SD card, choose <code>play_activity_db.sqlite</code> in <code>Saves/CurrentProfile/play_activity</code>.</p>
            <p><b>PlayTime on a Steam Deck</b> · Choose the plugin’s <code>storage.db</code>. Steam’s own games stay out, because your Steam account has them.</p>
            <p><b>LiveSplit</b> · Choose your <code>.lss</code> files, or the folder with them. Attempts close together become one session. A game an account already counts stays out.</p>
            <p><b>Call of Duty</b> · Ask Activision for a copy of your data on <a class="link" href="https://support.activision.com/privacy" target="_blank" rel="noopener">its privacy page</a>. When it arrives, choose the ZIP or the page inside it. Every match has its start and end, Warzone included when Activision lists it. Only the match times and the console leave your browser. Hours your accounts already count aren’t added again.</p>
            <p><b>Overwatch</b> · Ask Blizzard for a copy of your data on <a class="link" href="https://www.blizzard.com/en-us/privacy" target="_blank" rel="noopener">its privacy page</a>, with your account in English. Choose the web page it sends. Your heroes, wins and eliminations show on Overwatch’s page. Only those leave your browser, not the chats or purchases also in the page. Hours your accounts already count are not added again.</p>
            <p><b>World of Warcraft</b> · Needs the add-on Broker Played Time, SavedInstances or Altoholic, because Blizzard doesn’t share your hours. Log in with each character once, close the game, then choose the <code>_retail_</code> or <code>_classic_</code> folder inside your World of Warcraft folder. Only the add-on’s files are read. Your characters are added up as one game, and Classic is kept apart.</p>
            <p><b>GameDiary on a PSP</b> · Make a backup in GameDiary and choose <code>backup.json</code>.</p>
          </details>
          <details class="imp-guide"><summary>Moving from another tracker <span class="muted"><span class="imp-dot">· </span>GameTrack, HowLongToBeat, Grouvee, Yamtrack…</span></summary>
            <p><b>Grouvee</b> · Export your collection as CSV and choose the file.</p>
            <p><b>Gamery</b> · Export your library as CSV and choose the file as it is, without opening it in a spreadsheet first. It has progress, scores and reviews, but no hours.</p>
            <p><b>HowLongToBeat</b> · Export your games from your profile and choose the CSV file.</p>
            <p><b>Slaanesh</b> · Open <code>/api/games</code> at its address, save the page as a file and choose it here. Status, hours, dates, ratings and comments come in.</p>
            <p><b>Savepoint</b> · On its Agents page, choose Export JSON and select the file here. Status, ratings, hours and what you wrote come in.</p>
            <p><b>GameTrack</b> · Choose Settings › Export in GameTrack. Select the ZIP file here. Unlock dates help place earlier hours on your timeline.</p>
            <p><b>Floppy</b> · Choose Settings › Data Management, export a CSV and select it here. Vestigo reads your games, time, status, scores, dates and notes.</p>
            <p><b>Yamtrack</b> · Choose Settings › Import / Export › Export CSV. Vestigo reads your games, time, status, scores and notes. Movies, shows and books stay out.</p>
            ${window.vestigoApp ? '' : `<p><b>TrueAchievements</b> · For older games missing from your Xbox history, open your game collection on TrueAchievements and run <a href="/tools/trueachievements.js" target="_blank" rel="noopener" class="link">the collection script</a> in the browser console. Paste its output or select the JSON file here to review what it found.</p>`}
          </details>
        </div>
        <div class="card set-pane cells" id="export"><div class="card-h"><h2>Export & backups</h2></div>
          ${[['Everything, to move or keep', 'Every game, session and achievement (JSON). Import it in another Vestigo', '/api/v1/export', 'Download everything as JSON'],
    ['For a spreadsheet', 'One row for each game (CSV), for Excel or Google Sheets', '/api/v1/export?format=csv', 'Download a CSV for a spreadsheet'],
    ['For Ryot', 'Games matched to IGDB (JSON), for Ryot’s Media history import. Ryot adds a file again each time you import it, so next time choose a day to get only what’s new since then.<label class="row wrap" style="gap:8px;margin-top:8px">New since <input class="input sm" type="date" id="ryot-since" aria-label="New since, for the Ryot file" style="width:auto;min-width:min(9.5rem,100%)"></label>', '/api/v1/export/ryot', 'Download a file for Ryot'],
    ...(bk?.can_download === false ? [] : [['A full backup', 'The library file itself (SQLite), with your settings and account sign-ins. Keep it private', '/api/v1/backup', 'Download a full SQLite backup']]),
  ].map(([title, desc, href, says]) => `<div class="setting"><div><div class="t">${title}</div><div class="d">${desc}</div></div><a class="btn sm" href="${href}" download aria-label="${says}">${icon('download')}Download</a></div>`).join('')}
          <p class="small muted">The first three leave out hours estimated from achievements. After an import of everything they are worked out again, for most games once you sign in to the same accounts, so your playtime may look lower until then.${bk?.can_download === false ? ' Full backups download once <a class="link" href="#security">a password is set</a>: each holds your account keys.' : ''}</p>
          <p class="small muted">${window.vestigoApp?.demo ? 'You’re viewing the sample library. Exports contain sample data only.'
            : onDevice ? `Your library is on this ${DEVICE}. Check iCloud status in App settings before switching devices or removing the app.`
            : bk && !bk.dir ? 'This server keeps the library in memory. Restarting it clears the library.'
            : 'Check <a href="/system" data-link class="link">System</a> for the database location. On Unraid, map the container’s <code>/data</code> folder to persistent storage.'}</p>
          <h2 style="margin:16px 0 2px" id="backups">Automatic backups</h2>
          ${!bk ? '<p class="small muted">Backup status couldn’t be loaded. Reopen Settings to try again.</p>'
            : !bk.dir ? '<p class="small muted">Automatic backups are unavailable for this temporary library. Export a copy before closing it.</p>'
            : `${segSetting('backup_mode', 'Schedule', [['daily', 'Daily'], ['weekly', 'Weekly'], ['off', 'Off']], s, `${onDevice ? `Copies of your library kept on this ${DEVICE}` : 'Copies of your library kept on this server'}${s.backup_mode === 'weekly' ? `, on ${WEEKDAY[s.week_starts_on ?? 1]}s` : ''}`)}
          <div class="setting" id="bk-time"${s.backup_mode === 'off' ? ' hidden' : ''}><div><div class="t">Time</div></div><input class="input" type="time" data-str="backup_time" value="${esc(s.backup_time)}" style="width:auto" aria-label="Backup time"></div>
          <div class="setting"><div><div class="t">Keep</div><div class="d">Keep this many recent backups, including ones you save here. Vestigo saves safety copies separately.</div></div><input class="input" type="number" inputmode="numeric" min="1" max="90" data-num="backup_keep" value="${s.backup_keep}" style="width:90px" aria-label="Backups kept"></div>
          <div id="bk-box">${backupBox(bk)}</div>`}
          ${bk && !bk.dir ? '' : segSetting('library_check', 'Check for damage', [['always', 'Every time'], ['weekly', 'Weekly']], s, `${BRAND.name} checks your library when it ${onDevice ? 'opens' : 'starts'}. Weekly makes a large library open sooner, but damage could go unnoticed for up to a week. It still checks after an update, or if ${BRAND.name} stopped in the middle of a change.`)}
        </div>
        <div class="card set-pane cells" id="yamtrack"><div class="card-h"><h2>Yamtrack</h2><span id="yt-badge">${onDevice ? '' : ytBadge(yt)}</span></div>
          <p class="small muted" style="margin-top:-6px">Keep your <a class="link" href="https://github.com/FuzzyGrim/Yamtrack" target="_blank" rel="noopener">Yamtrack</a> in step with what you play. ${BRAND.name} sends each game’s time, status, rating and notes to your Yamtrack server after a sync. Yamtrack merges them in: time only goes up and nothing you set there is replaced.</p>
          ${onDevice ? '' : `${yt?.configured ? `<details id="yt-acct" class="yt-acct"><summary><span class="grow"><span class="t">Signed in as ${esc(yt.username)}</span><span class="d mono">${esc(yt.url.replace(/^https?:\/\//, ''))}</span></span><span class="btn sm ghost" aria-hidden="true">Change</span></summary>` : ''}<form class="stack" id="yt-f" autocomplete="off"${yt?.configured ? ' style="margin-top:12px"' : ''}>
            <div class="field"><label for="yt-url">Yamtrack address</label><input class="input" id="yt-url" type="url" inputmode="url" value="${esc(s.yamtrack_url || '')}" placeholder="http://192.168.1.10:8000" spellcheck="false"></div>
            <div class="grid grid-2" style="gap:12px">
              <div class="field"><label for="yt-user">Username</label><input class="input" id="yt-user" value="${esc(s.yamtrack_username || '')}" autocomplete="off" autocapitalize="none" spellcheck="false"></div>
              <div class="field"><label for="yt-pass">Password</label><input class="input" id="yt-pass" type="password" autocomplete="new-password" placeholder="${s.yamtrack_password_set ? 'Saved' : ''}" aria-describedby="${s.yamtrack_password_set ? 'yt-pass-d' : ''}">${s.yamtrack_password_set ? '<div class="help" id="yt-pass-d">Type a new one to replace it</div>' : ''}</div>
            </div>
            <div class="row wrap"><button class="btn primary">${icon('check')}Save &amp; test</button>${yt?.configured ? '<button type="button" class="btn ghost danger" id="yt-off">Disconnect</button>' : ''}</div>
          </form>${yt?.configured ? '</details>' : ''}
          <div class="setting" style="margin-top:6px"><div><div class="t">Send after every sync</div><div class="d">${yt?.configured ? 'New play goes over a minute after a sync; changes you make by hand within half an hour.' : 'Save your Yamtrack sign-in above first.'}</div></div><label class="switch"><input type="checkbox" switch id="yt-auto" ${s.yamtrack_auto ? 'checked' : ''} ${yt?.configured ? '' : 'disabled'} aria-label="Send to Yamtrack after every sync"><span></span></label></div>
          <div id="yt-st" class="small" style="margin-top:10px" aria-live="polite">${ytStatus(yt)}</div>`}
          <div class="row wrap" style="margin-top:12px;align-items:center"><a class="btn sm" href="/api/v1/export/yamtrack" download>${icon('download')}CSV for Yamtrack</a><span class="tiny muted">Import it in Yamtrack under Import › Yamtrack.</span></div>
          <details style="margin-top:12px"><summary class="small" style="cursor:pointer">How it works</summary>
            <ul class="small muted" style="margin:8px 0 0;padding-left:18px">
              <li><b>One row per game:</b> its time on every platform added up, its status (Playing is In progress, Beaten and Completed are Completed, Backlog is Planning), your stars as a score out of 10, and your notes.</li>
              <li><b>The same entry every time:</b> a game IGDB matched goes to its IGDB entry, the one Yamtrack lists. One without a match goes as a manual entry of its own. <a class="link" href="#metadata">Game details</a> matches more of them.</li>
              <li><b>Only what changed:</b> after the first send, only games whose time, status, rating or notes changed go again.</li>
              <li><b>Signs in like you do:</b> Yamtrack has no API to write to, so ${BRAND.name} signs in with your username and password and uses Yamtrack’s own CSV import, in its merge mode. The password is kept on this server and never shown again. Yamtrack accounts that sign in only through single sign-on can use the CSV instead.</li>
            </ul></details>
        </div>
        <div class="card set-pane cells" id="gametrack"><div class="card-h"><h2>GameTrack</h2></div>
          <p class="small muted" style="margin-top:-6px">${BRAND.name} reads your public <a class="link" href="https://gametrack.app" target="_blank" rel="noopener">GameTrack</a> profile about once an hour. When you finish or rate a game there, the date, the rating and Beaten show up here too. No password needed.</p>
          <form class="stack" id="gt-f" autocomplete="off">
            <div class="field"><label for="gt-user">GameTrack username</label><input class="input" id="gt-user" value="${esc(s.gametrack_username || '')}" placeholder="joe" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" aria-describedby="gt-user-d"><div class="help" id="gt-user-d">Your account can’t be private: that is under Edit profile in GameTrack.</div></div>
            <p class="small" id="gt-err" role="alert" style="margin:0;color:var(--bad-ink)" hidden></p>
            <div class="row wrap"><button class="btn primary">${icon('check')}${gt?.configured ? 'Save' : 'Connect'}</button>${gt?.configured ? '<button type="button" class="btn ghost danger" id="gt-off">Disconnect</button>' : ''}</div>
          </form>
          <div id="gt-st" class="small" style="margin-top:12px" aria-live="polite">${gtStatus(gt)}</div>
          <details style="margin-top:12px"><summary class="small" style="cursor:pointer">How it works</summary>
            <ul class="small muted" style="margin:8px 0 0;padding-left:18px">
              <li><b>Only gaps are filled:</b> a status, date or rating you set here stays. A game marked Playing, Paused or Backlog moves to Beaten when you finish it in GameTrack and haven’t played it since.</li>
              <li><b>Beaten, not Completed:</b> the profile doesn’t say if you did everything. Choose Completed yourself, or import your GameTrack file, which does.</li>
              <li><b>No hours:</b> those come from your accounts, so nothing is counted twice.</li>
              <li><b>Your 50 latest finishes:</b> GameTrack lists no more. For older ones, <a class="link" href="#import">import your GameTrack file</a> once.</li>
              <li><b>One way:</b> GameTrack has no way for ${BRAND.name} to send anything back.</li>
            </ul></details>
        </div>
        ${homePane(home)}
        ${reportingPane(reports)}
        ${ig ? `<div class="card set-pane cells" id="metadata"><div class="card-h"><h2>Game details</h2><span id="ig-badge">${igdbBadge(ig)}</span></div>
          <p class="small muted" style="margin-top:-6px">Optional. With <a class="link" href="https://www.igdb.com" target="_blank" rel="noopener">IGDB</a> (run by Twitch), ${BRAND.name} adds genres, developers, series, release dates and typical times to beat to your games. That adds genres to Activity and Insights, a Genre filter in the library, and an About card on each game. Only game titles and Steam app ids are sent.</p>
          ${ig.credentials ? sw('igdb_wikidata', 'Also look on Wikidata', 'For games IGDB’s search does not find, such as one sold under another name in your country. Their titles and Steam app ids then go to Wikidata too.') : ''}
          ${ig.from_env ? '<p class="small muted">The client id and secret are set with <code>VESTIGO_IGDB_CLIENT_ID</code> / <code>VESTIGO_IGDB_CLIENT_SECRET</code>.</p>' : `<form class="stack" id="ig-f" autocomplete="off">
            <div class="field"><label for="ig-id">Twitch client ID</label><input class="input" id="ig-id" value="${esc(s.igdb_client_id || '')}" autocomplete="off" autocapitalize="none" spellcheck="false"></div>
            <div class="field"><label for="ig-secret">Client secret</label><input class="input" id="ig-secret" type="password" autocomplete="new-password" placeholder="${s.igdb_secret_set ? 'Saved (type a new one to replace it)' : ''}" spellcheck="false"></div>
            <details><summary class="small muted" style="cursor:pointer">How to get these (free, 2 minutes)</summary><ol class="small" style="margin:6px 0 0;padding-left:18px">
              <li>Sign in at <a class="link" href="https://dev.twitch.tv/console/apps" target="_blank" rel="noopener">dev.twitch.tv/console/apps</a> (a Twitch account with two-factor authentication).</li>
              <li><b>Register Your Application</b>: any name, OAuth redirect URL <code>http://localhost</code>, category <b>Application Integration</b>, client type <b>Confidential</b>.</li>
              <li>Open it: copy the <b>Client ID</b>, then <b>New Secret</b> and copy the secret.</li></ol></details>
            <div class="row wrap"><button class="btn primary">${icon('check')}Save &amp; test</button>${ig.credentials ? '<button type="button" class="btn ghost danger" id="ig-off">Remove</button>' : ''}</div></form>`}
          <div id="ig-st" class="small" style="margin-top:12px" aria-live="polite">${igdbStatus(ig)}</div>
          ${sw('steam_reviews', 'Steam reviews', `The share of Steam’s players who recommend each game, and what they call it (cozy, dark), for your Steam games${ig.credentials ? ' and others IGDB finds on Steam' : ''}. Only Steam app ids are sent to Valve, without your key or account.`)}
        </div>` : ''}
        <div class="card set-pane cells" id="notifications"><div class="card-h"><h2>Notifications</h2></div>
          <p class="small muted" style="margin-top:-6px">${onDevice ? `Messages to your phone (ntfy, Gotify, Telegram) or a chat or home app (Discord, Fluxer, Slack, Home Assistant), sent when this ${DEVICE} checks your accounts: while the app is open, and in the background when iOS allows, so they can come late.` : 'Messages from this server to your phone (ntfy, Gotify, Telegram) or a chat or home app (Discord, Fluxer, Slack, Home Assistant).'}${window.vestigoApp ? ` Alerts on this ${DEVICE} are set in the ${DEVICE} app section.` : ` Alerts on an iPhone are set in the ${BRAND.name} iPhone app.`}</p>
          <div class="setting"><div><label class="t" for="nt-kind">Send to</label></div><select class="input" id="nt-kind" style="width:auto">${[...Object.entries(CHANNEL).map(([k, c]) => [k, c.name]), ['webhook', 'Slack or another webhook']].map(([k, n]) => `<option value="${k}" ${s.webhook_kind === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
          <div id="nt-to">${channelForm(s.webhook_kind, s)}</div>
          ${s.webhook_ready ? '' : '<p class="small muted" id="nt-none">Nothing is sent until this is filled in. The choices below apply from then on.</p>'}
          <div class="setting"><div class="t">Send when</div><select class="input" data-str="webhook_on" style="width:auto"><option value="sessions" ${s.webhook_on === 'sessions' ? 'selected' : ''}>New sessions or errors</option><option value="always" ${s.webhook_on === 'always' ? 'selected' : ''}>Every sync</option><option value="errors" ${s.webhook_on === 'errors' ? 'selected' : ''}>Errors only</option></select></div>
          ${sw('alert_completed', 'Games at 100%', 'When you unlock the last achievement, or earn the platinum')}
          ${sw('alert_milestones', 'Milestones', 'When you reach one, such as 1,000 hours or your 100th game')}
          ${sw('alert_sign_in', 'Sign-ins about to end', 'A week before a PlayStation sign-in runs out, so syncing never stops')}
          ${sw('weekly_summary', 'Weekly summary', `Last week’s hours, top games, new games and achievements, sent on ${WEEKDAY[s.week_starts_on ?? 1]}s (the first day of your week)`)}
          <div class="setting"><div><div class="t">Summary time</div></div><input class="input" type="time" data-str="weekly_summary_time" value="${esc(s.weekly_summary_time)}" style="width:auto" aria-label="Weekly summary time"></div>
          <div class="row wrap" style="margin-top:8px"><button class="btn sm" id="wk-preview">${icon('eye')}Preview</button><button class="btn sm" id="wk-send" ${s.webhook_ready ? '' : 'hidden'}>${icon('external')}Send last week’s now</button></div>
        </div>
        ${securityCard}
        ${helpCard(health)}
        ${onDevice ? '' : `<div class="card set-pane cells" id="tokens"><div class="card-h"><h2>TV, calendar &amp; API tokens</h2></div>
          <div class="setting"><div><div class="t">Calendar</div><div class="d">See your play sessions, or upcoming releases, in Apple Calendar, Google Calendar or Outlook</div></div><button class="btn sm" id="cal-new">Calendar link</button></div>
          <div class="setting"><div><div class="t">Spreadsheet</div><div class="d">See your games, or your play by day, in Google Sheets or Excel</div></div><button class="btn sm" id="sheet-new">Spreadsheet link</button></div>
          <div class="setting"><div><div class="t">Apple TV</div><div class="d">Connect the ${BRAND.name} app on your TV with the letters it shows</div></div><button class="btn sm" id="tok-pair">Pair a TV</button></div>
          <div class="setting"><div><div class="t">AI assistant (MCP)</div><div class="d">Ask Claude, Codex, Cursor or another app that speaks MCP about your games</div></div><button class="btn sm" id="mcp-new">MCP key</button></div>
          <div class="setting"><div><div class="t">API token</div><div class="d">A key for scripts and other apps, such as Playnite or a Homepage widget. <a href="/api" data-link class="link">API docs</a></div></div><button class="btn sm" id="tok-new">${icon('key')}New token</button></div>
          <div class="list">${tokens.map((t) => `<div class="item"><div class="grow"><div class="ttl">${esc(t.name)}</div><div class="sub"><span class="mono">${esc(t.prefix)}…</span>${t.scope === 'read' ? ' · read only' : t.scope === 'home' ? ' · Home Assistant, nothing else' : t.scope === 'helper' ? ' · Vestigo PC Game Tool, sends play time and nothing else' : t.scope === 'calendar' ? ' · your sessions, nothing else' : t.scope === 'calendar-releases' ? ' · upcoming releases, nothing else' : t.scope === 'sheet-games' ? ' · your games, nothing else' : t.scope === 'sheet-plays' ? ' · your play by day, nothing else' : t.scope === 'mcp' ? ' · MCP, read only' : t.scope === 'mcp-write' ? ' · MCP, can log play and set status and rating' : ''} · created ${fmtDate(t.created_at)} · ${t.last_used_at ? `used ${ago(t.last_used_at)}` : 'never used'}</div></div><button class="btn sm ghost danger" data-revoke="${t.id}">Revoke</button></div>`).join('') || '<p class="small muted">Links, TVs and tokens you make are listed here, each with a button to turn it off.</p>'}</div>
        </div>`}
      </div>
    </div>`;
  bindScheduleFields(view);
  // the list of sections that open one at a time, and the search over every setting
  mountHousehold(view.querySelector('#household'), auth, api);
  const nav = settingsNav(view, stale, { s, auth, tokens, ig, yt, gt, bk, reports, home, secFirst, version: health?.version, accs });
  $('#inst-go')?.addEventListener('click', async () => {
    const p = state.installPrompt;
    if (!p) return;
    p.prompt();
    const { outcome } = await p.userChoice.catch(() => ({}));
    if (outcome === 'accepted') { state.installPrompt = null; rerender(); }
  });
  // a change is confirmed by a "Saved" tick beside its control (and the #set-st live line), not a toast
  // (and one that could not be saved goes back to what is saved: only an address someone typed stays, to try again)
  const boxes = (at) => [...(at.form?.elements || [at])].filter((el) => el.matches('select, input:not([type=text], [type=url], [type=password])'));
  const kept = new Map();
  const note = (el) => kept.set(el, el.type === 'checkbox' ? el.checked : el.value);
  $$('select, input', view).forEach(note);
  const putBack = (at) => {
    for (const el of boxes(at).filter((x) => kept.has(x))) el[el.type === 'checkbox' ? 'checked' : 'value'] = kept.get(el);
    if (at.form === schedF) showScheduleFields(view);
  };
  const schedLabel = $('#sched-label'); const showAll = $('#show-all'); // (kept: by the time a change is saved, this page may have been left)
  const save = async (patch, at, what) => {
    try { const r = await api('/settings', { method: 'PUT', body: patch }); state.settings = { ...state.settings, ...r }; boxes(at).forEach(note); schedLabel.textContent = clockWords(r.schedule_label); applyTheme(state.settings); savedTick(at, what); nav.refresh(state.settings); return r; } catch (e) { putBack(at); fail(e); }
  };
  // the schedule saves as it changes, like every other setting here (a time or number once it is committed)
  const schedF = $('#sched-f');
  schedF.addEventListener('submit', (e) => e.preventDefault());
  schedF.addEventListener('change', (e) => usable(e.target) && save(readSchedule(view), e.target, 'Sync schedule'));
  $$('[data-set]', view).forEach((el) => el.addEventListener('change', () => save({ [el.dataset.set]: el.checked }, el)));
  // what to show: one setting names the kinds that are off; one save at a time, each from the switches as they stand
  const showBoxes = $$('[data-show]', view);
  const saveShow = async (at) => {
    // (a kind this page has no switch for, such as Captures without a server or the app, stays as it is)
    const kept = (state.settings?.hide_info || '').split(',').filter((k) => k && !showBoxes.some((el) => el.dataset.show === k));
    const off = showBoxes.filter((el) => !el.checked).map((el) => el.dataset.show);
    showBoxes.forEach((el) => { el.disabled = true; });
    await save({ hide_info: [...kept, ...off].join(',') }, at, 'What to show');
    // (as saved: a save that failed puts the switch back)
    const now = (state.settings?.hide_info || '').split(',').filter(Boolean);
    for (const el of showBoxes) { el.checked = !now.includes(el.dataset.show); el.disabled = el.dataset.show === 'rarity' && now.includes('achievements'); }
    showAll.hidden = !now.length;
    if (!stale()) (at.hidden ? showBoxes[0] : at).focus({ preventScroll: true });
  };
  showBoxes.forEach((el) => el.addEventListener('change', () => saveShow(el)));
  showAll.addEventListener('click', (e) => { showBoxes.forEach((el) => { el.checked = true; }); saveShow(e.currentTarget); });
  $('#show-est').addEventListener('change', (e) => save({ stats_estimates: e.target.checked ? 'include' : 'exclude' }, e.target, 'Charts'));
  // assumed hours: the line under the switch says what it just did
  $('#as-on').addEventListener('change', async (e) => {
    const el = e.currentTarget;
    el.disabled = true;
    const r = await save({ assumed_hours: el.checked }, el, 'Assumed hours');
    el.disabled = false;
    if (!r) return;
    const a = await api('/history/assumed').catch(() => null);
    if (a && $('#as-info')) $('#as-info').innerHTML = assumedInfo(a, ig);
  });
  if (window.vestigoApp) { steppers(view); emptyBoxes(view); }
  $$('[data-num]', view).forEach((el) => el.addEventListener('change', () => usable(el) && save({ [el.dataset.num]: Number(el.value) }, el)));
  $$('[data-str]', view).filter((el) => !el.closest('#nt-to')).forEach((el) => el.addEventListener('change', () => usable(el) && save({ [el.dataset.str]: el.value }, el)));
  $$('[data-seg]', view).forEach((g) => g.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    const mark = (v) => $$('button', g).forEach((x) => x.classList.toggle('on', x.dataset.v === v));
    const was = $('button.on', g)?.dataset.v;
    mark(b.dataset.v);
    if (!await save({ [g.dataset.seg]: b.dataset.v }, g)) mark(was);
  }));
  const accentBox = $('#accent-custom'); const accentTitle = $('#accent-t'); const layoutTitle = $('#lay-h');
  const showAccent = (c) => {
    $$('[data-accent]', view).forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.accent === c)));
    accentBox.value = c;
  };
  const setAccent = async (c) => {
    showAccent(c);
    if (await save({ accent: c }, accentTitle, 'Accent')) return;
    showAccent(accentOf(state.settings));
    applyTheme(state.settings); // (the page wore the new color already)
  };
  $$('[data-accent]', view).forEach((b) => b.addEventListener('click', () => setAccent(b.dataset.accent)));
  accentBox.addEventListener('input', (e) => paintAccent(e.target.value)); // live preview, with its readable ink
  accentBox.addEventListener('change', (e) => setAccent(e.target.value));
  let layoutTimer;
  const showLayout = layoutEditor($('#set-layout'), parseLayout(s.dashboard_layout), (v) => {
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(async () => {
      if (!await save({ dashboard_layout: v }, layoutTitle, 'Today page')) showLayout(parseLayout(state.settings.dashboard_layout));
    }, 400);
  });
  // back to how a section was at first, with a way back from that too
  $$('[data-defaults]', view).forEach((b) => b.addEventListener('click', async () => {
    clearTimeout(layoutTimer);
    const patch = changedLooks(b.dataset.defaults, state.settings, s.display_defaults);
    const was = Object.fromEntries(Object.keys(patch).map((k) => [k, state.settings[k]]));
    b.disabled = true;
    try {
      await saveSettings(patch);
      if (!stale()) await rerender();
      // (the page you are on by then is drawn again: Today's sections and how hours are written are part of it)
      toast('Back to defaults', { action: { label: 'Undo', run: () => saveSettings(was).then(() => rerender()).catch(fail) } });
    } catch (e) { b.disabled = false; fail(e); }
  }));
  dropFiles($('#import'), $('#imp-file'));
  // Imports preview first (dry run: nothing changes), then apply on confirm.
  const li = (cond, html) => (cond ? `<li>${html}</li>` : '');
  const repeatSummary = r => {
    if (!r.unchanged || r.unchanged !== r.games || r.file_corrections?.length || r.kept_hours || r.protected_hours?.length
      || r.raised_synced || r.logged_minutes || r.kept_sessions || r.kept_plays || r.skipped_sessions || r.invalid_playtimes || r.entries_created || r.entries_updated
      || r.synced_updated || r.details_filled || r.sessions || r.sessions_restored || r.warnings?.length) return '';
    if (!r.skipped) return '<li>Nothing new — everything in this file is already here.</li>';
    const readable = r.unchanged === 1 ? 'The readable row is' : 'All ' + r.unchanged + ' readable rows are';
    return '<li>' + readable + ' already in your library.' + (r.dry_run ? '' : ' No hours were added.') + '</li>';
  };
  // a preview names what it would add, so a wrong file is seen before it is imported
  const fileNames = (r) => (!r.dry_run || !r.titles?.length ? '' : `<p class="small" style="margin:8px 0 0"><b>${r.games === 1 ? 'The game' : 'The games'}:</b> ${r.titles.map(esc).join(', ')}${r.games > r.titles.length ? ` and ${plural(r.games - r.titles.length, 'more', 'more')}` : ''}</p>`)
    + (!r.dry_run || !r.unread_columns?.length ? '' : `<p class="small" style="margin:6px 0 0;color:var(--warn-ink)">${icon('info', 'ic-inline')} Only the names can be used. This file has nothing about playing: its other columns are ${r.unread_columns.map((x) => `“${esc(x)}”`).join(', ')}. Check that these are games.</p>`);
  const fileSummary = (r) => `${r.source_app ? `<p class="small" style="margin:8px 0 0">Read as ${/^[aeio]/i.test(r.source_app) ? 'an' : 'a'} <b>${esc(r.source_app)}</b> library.</p>` : ''}${fileNames(r)}<ul class="small" style="margin:6px 0 0;padding-left:18px">
      ${li(r.left_out, `<span class="muted">${plural(r.left_out, 'game')} with no play left out</span>`)}
      ${(r.notes || []).map((n) => `<li>${esc(n)}</li>`).join('')}
      ${li(r.merged_synced, `${plural(r.merged_synced, 'game')} already tracked by a linked account.${r.raised_synced ? '' : r.merged_synced === 1 ? ' Its hours stay the same.' : ' Their hours stay the same.'}`)}
      ${li(r.raised_synced, `More time counted for ${plural(r.raised_synced, 'game')} where the file reports more hours. Check overlapping hours in Library › Tidy up.`)}
      ${li(r.sessions_restored, `${plural(r.sessions_restored, 'recorded session')} replace estimates.`)}
      ${li(r.kept_hours, `<span style="color:var(--warn)">Some corrections don’t match your current library. Your hours stay in place for ${(r.kept_hour_titles || []).map(esc).join(', ')}${r.kept_hours > 5 ? ' and others' : ''}. Open each game to review its hours.</span>`)}
      ${li(r.file_corrections?.length, 'The file includes different totals. Your hours stay in place unless you choose to change them after import.')}
      ${li(r.entries_created, `${r.entries_created} new game entr${r.entries_created === 1 ? 'y' : 'ies'}`)}
      ${li(r.entries_updated, `${r.entries_updated} existing manual or imported entr${r.entries_updated === 1 ? 'y' : 'ies'} joined (totals only grow, never shrink)`)}
      ${li(r.sessions, `${r.sessions} session${r.sessions === 1 ? '' : 's'} (${exactPlaytime(r.tracked_minutes)})`)}
      ${li(r.logged_minutes, `${exactPlaytime(r.logged_minutes)} of the new time is play you logged yourself, so it is counted once.`)}
      ${li(r.baseline_minutes, `${exactPlaytime(r.baseline_minutes)} ${r.library?.after?.excluded_minutes > r.library?.before?.excluded_minutes ? 'in history, including excluded copies' : 'added as history'}`)}
      ${li(r.kept_sessions, `<span style="color:var(--warn)">Keeping your edits to ${plural(r.kept_sessions, 'session')} for ${(r.kept_session_titles || []).map(esc).join(', ')}. Changed or deleted sessions won’t be added again.</span>`)}
      ${li(r.kept_plays, `<span style="color:var(--warn)">${plural(r.kept_plays, 'saved play')} differ${r.kept_plays === 1 ? 's' : ''} from this file. Your version stays. No extra time will be added for ${(r.kept_play_titles || []).map(esc).join(', ')}${r.kept_plays > 5 ? ' and others' : ''}. Open the game to review your play history.</span>`)}
      ${li(r.skipped_sessions, `<span style="color:var(--warn)">${plural(r.skipped_sessions,'session')} left out because the date or duration was invalid or in the future. Check ${(r.skipped_session_titles || []).map(esc).join(', ')}. Valid sessions and usable totals still count.</span>`)}
      ${li(r.invalid_playtimes, `<span style="color:var(--warn)">Couldn’t read ${plural(r.invalid_playtimes, 'playtime total')}. These totals won’t count. Existing time and valid sessions are kept. Check ${(r.invalid_playtime_titles || []).map(esc).join(', ')}${r.invalid_playtimes > 5 ? ' and others' : ''}.</span>`)}
      ${li(r.details_filled, `${r.details_filled} game${r.details_filled === 1 ? ' gets' : 's get'} new details such as dates, ratings or favorites. Your existing details are kept.`)}
      ${li(r.skipped, `<span class="muted">${r.skipped} row${r.skipped === 1 ? '' : 's'} skipped (no title or unreadable)</span>`)}
      ${(r.warnings || []).slice(0, 5).map((w) => `<li style="color:var(--warn)">${esc(w)}</li>`).join('')}
      ${repeatSummary(r)}
    </ul>`;
  const gameTrackSummary = (r) => {
    const names = (list) => (list.length <= 3 ? list.map(esc).join(', ') : `<details style="display:inline-block;vertical-align:top"><summary class="tiny muted" style="cursor:pointer">${plural(list.length, 'game')}</summary><div class="tiny">${list.map(esc).join(', ')}</div></details>`);
    const i = r.import || {};
    const added = r.hours_added || [];
    // the one part that adds time: named, so a game counted twice is seen before it happens
    const named = added.length ? `<details style="margin-top:4px"><summary class="tiny muted" style="cursor:pointer">Which games</summary><ul class="tiny" style="margin:4px 0 0;padding-left:18px">${added.slice(0, 60).map((a) => `<li>${esc(a.title)} <span class="muted">· ${exactPlaytime(a.minutes)}, ${esc(a.platform === 'import' ? 'platform not given' : plat(a.platform).label)}</span></li>`).join('')}${added.length > 60 ? `<li class="muted">and ${added.length - 60} more</li>` : ''}</ul></details>` : '';
    return `<ul class="small" style="margin:6px 0 0;padding-left:18px">
      ${li(true, `${r.gametrack_games.toLocaleString()} GameTrack games read`)}
      ${li(r.skipped_synced, `${r.skipped_synced} game${r.skipped_synced === 1 ? '' : 's'} your accounts here already count: ${r.skipped_synced === 1 ? 'its hours are' : 'their hours are'} not added again`)}
      ${li(r.imported_titles, `${r.imported_titles} game${r.imported_titles === 1 ? '' : 's'} with playtime no account here tracks: ${exactPlaytime(added.reduce((n, a) => n + a.minutes, 0))} added${i.sessions ? `, ${plural(i.sessions, 'diary session')} on their days` : ''}${named}`)}
      ${li(r.already_imported, `${r.already_imported} game${r.already_imported === 1 ? '' : 's'} from an earlier GameTrack import: unchanged`)}
      ${li(r.anchors, `${r.anchors?.toLocaleString()} achievement, trophy, diary and start dates place earlier hours${r.anchored_entries ? ` of ${plural(r.anchored_entries, 'game')}` : ''}`)}
      ${li(r.achievements_imported, `${r.achievements_imported?.toLocaleString()} achievements and trophies added to games that had none listed yet`)}
      ${li(r.statuses || r.ratings || r.covers, `${plural(r.statuses, 'status', 'statuses')}, ${plural(r.ratings, 'rating')}, ${plural(r.covers, 'cover')} filled in where empty`)}
      ${li(r.dates, `${plural(r.dates, 'start or finish date')} filled in where empty`)}
      ${li(r.matches, `${r.matches} game${r.matches === 1 ? '' : 's'} matched to the IGDB entry GameTrack has ${r.matches === 1 ? 'for it' : 'for them'} (details arrive with the next IGDB lookup)`)}
      ${li(r.wishlist_added, `${r.wishlist_added} wish-listed games added`)}
      ${li(r.unplayed_added, `${plural(r.unplayed_added, 'game')} you own with no playtime added`)}
      ${li(r.hours_raised?.length, `${plural(r.hours_raised?.length, 'game')} with more hours in GameTrack than your accounts report. The higher total counts, and “Same play?” on the game lets you change that: ${names((r.hours_raised || []).map((a) => `${a.title} (+${exactPlaytime(a.minutes)})`))}`)}
      ${li(r.separate_titles?.length, `Same name, different games, kept apart: ${names(r.separate_titles || [])}`)}
      ${li(r.joined_titles?.length, `Listed more than once in GameTrack, added as one game: ${names(r.joined_titles || [])}`)}
      ${li(r.dates_left_out, `<span class="muted">${plural(r.dates_left_out, 'start or finish date')} left out: GameTrack stamped the same moment on many games at once</span>`)}
      ${li(r.unread?.length, `<span style="color:var(--warn)">Some rows couldn’t be read: ${(r.unread || []).map((u) => `${esc(u.table.replace(/_/g, ' '))} (${u.read.toLocaleString()} of ${u.wrote.toLocaleString()})`).join(', ')}</span>`)}
      ${li(r.not_carried?.lists || r.not_carried?.challenges, `<span class="muted">Not brought over, because Vestigo has no place for them: ${[r.not_carried?.lists && plural(r.not_carried.lists, 'custom list'), r.not_carried?.challenges && plural(r.not_carried.challenges, 'challenge')].filter(Boolean).join(' and ')}</span>`)}
    </ul>${r.dry_run ? '<div class="small muted" style="margin-top:6px">Importing saves a copy of your library first (<a class="link" href="#backups">Backups</a>), and importing the same file again changes nothing.</div>' : r.backup ? `<div class="small muted" style="margin-top:6px">A copy of your library from just before was saved: ${esc(r.backup)} (<a class="link" href="#backups">Backups</a>).</div>` : ''}`;
  };
  const out = $('#imp-r');
  const fileInput = $('#imp-file');
  const folderInput = $('#imp-folder');
  const gogFile = $('#imp-gog-file'), gogFolder = $('#imp-gog-folder');
  const pasted = $('#imp-text');
  const previewButton = $('#imp-go');
  const signedIn = sessionGuard();
  let selection = 0;
  let importing = false;
  // Invalidate the previous action as soon as the user chooses a source,
  // before reading a file or waiting for the preview to return.
  const current = id => id === selection && !stale() && signedIn();
  const importError = message => `<div class="card" style="padding:12px;border-color:var(--bad);color:var(--bad)">${esc(message)}</div>`;
  // Keep feedback and actions clear of both fixed bars. If the person
  // moved elsewhere while a request ran, leave their focus alone.
  const revealImport = () => {
    const el = document.activeElement;
    if (el && el !== document.body && ![out, fileInput, folderInput, gogFile, gogFolder, previewButton, pasted].includes(el)) return;
    out.focus({preventScroll:true});
    out.scrollIntoView({block:'start'});
  };
  /** A file that can't hold a list of games as it is: what it is, and what to do instead. */
  const otherKind = (name) => {
    const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() || '';
    if (['xls', 'xlsx', 'ods', 'numbers'].includes(ext)) return 'This is a spreadsheet file Vestigo can’t open. In your spreadsheet app, save or export it as CSV, then choose that file.';
    if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'mp4', 'mov'].includes(ext)) return 'This is a picture or video, not a list of games. Choose a spreadsheet saved as CSV, or a file from one of the apps below.';
    if (['pdf', 'doc', 'docx', 'pages', 'rtf'].includes(ext)) return 'This is a document, not a list of games. Put your games in a spreadsheet, one on each row, and save it as CSV.';
    return '';
  };
  const showProblem = message => {
    out.innerHTML = importError(message);
    revealImport();
  };
  const correctionList = (r, preview) => !r.file_corrections?.length ? '' :
    `<details open><summary>Review hours from this file (${r.file_corrections.length})</summary>
      ${r.file_corrections.map((x, i) => `<div class="row wrap" style="margin-top:8px">
        <div class="grow"><b>${esc(x.title)} · ${esc(x.account || plat(x.platform).label)}</b>
        <div class="small">Here ${exactPlaytime(x.before)} · File ${exactPlaytime(x.after)}</div></div>
        ${preview ? '' : `<button type="button" class="btn sm" id="imp-review-${i}">Review hours</button>`}</div>`).join('')}</details>`;
  const impact = r => {
    const {before, after} = r.library || {};
    if (!before || !after || ![before,after].every(v => ['games','minutes','excluded_minutes'].every(key => Number.isSafeInteger(v[key]) && v[key] >= 0))) return '';
    const total = (name, value) => `<div><span class="tiny muted">${name}</span><strong>${exactPlaytime(value.minutes)}</strong>${plural(value.games, 'game')}</div>`;
    const added = after.excluded_minutes - before.excluded_minutes;
    const delta = after.minutes - before.minutes;
    const comparison = `<div class="imp-totals">${total(r.dry_run ? 'In your library' : 'Before', before)}${total(r.dry_run ? 'After import' : 'Now', after)}</div>`;
    // The history line already shows the full increase for a simple import.
    if (!added && delta > 0 && delta === r.baseline_minutes && !r.sessions) return comparison;
    const counted = delta > 0 ? `${exactPlaytime(delta)} more lifetime play.`
      : delta < 0 ? `${exactPlaytime(-delta)} less lifetime play.` : 'Lifetime hours stay the same.';
    return `${comparison}
      <div class="small">${counted}${added > 0 ? ` ${exactPlaytime(added)} of new play stays excluded from totals.` : ''}</div>`;
  };
  const query = (dry, previewId) => dry ? '?dry_run=true' : previewId ? '?if_preview=' + encodeURIComponent(previewId) : '';
  const previewThenApply = async ({ label, send, summary, count = 'games', detail = 'entries_created', fromPaste = false, returnTo = fileInput, chooseProfile, changeProfile }) => {
    const id = selection;
    const valid = (r, preview) => [count, detail].every(key => Number.isSafeInteger(r?.[key]) && r[key] >= 0)
      && (preview ? r.dry_run === true : r.dry_run === undefined || r.dry_run === false);
    out.innerHTML = `<span class="pulse muted">Checking ${esc(label)}…</span>`;
    try {
      const p = await send(true);
      if (!current(id)) return;
      if (chooseProfile && p?.dry_run === true && p.profiles?.length) return chooseProfile(p.profiles);
      if (!valid(p, true)) {
        out.innerHTML = importError('Couldn’t verify the preview. Check your connection and preview again.');
        return;
      }
      if (!p[count]) {
        out.innerHTML = `<div class="card"><b>No games to import</b>${summary(p)}<p>${p.other_media ? `Only games transfer from ${esc(p.yamtrack_app || 'Yamtrack')}. Choose an export with games to continue.` : 'Check that the file contains games and each game has a title, then preview again.'}</p></div>`;
        return;
      }
      out.innerHTML = `<div class="card" style="padding:12px"><b>Preview: ${esc(label)}</b>${impact(p)}${summary(p)}${correctionList(p, true)}
        ${p.protected_hours?.length ? `<p>Your corrections still apply to these totals.</p>${p.protected_hours.map(x => `<div>${esc(x.title)} · ${exactPlaytime(x.reported)} reported, ${exactPlaytime(x.counted)} counted</div>`).join('')}` : ''}
        <div class="small muted" style="margin-top:6px">Nothing has changed yet. Imports fill gaps and add history. Your existing details stay in place.</div>
        <div class="row wrap" style="margin-top:10px"><button class="btn primary sm" id="imp-apply">${icon('check')}Import</button>${changeProfile ? '<button class="btn sm" id="imp-person">Change person</button>' : ''}<button class="btn sm ghost" id="imp-cancel">Cancel</button></div></div>`;
      if (changeProfile) $('#imp-person').addEventListener('click', () => {
        if (!current(id) || importing) return;
        selection++;
        changeProfile();
        revealImport();
      });
      $('#imp-cancel').addEventListener('click', () => {
        if (!current(id)) return;
        selection++;
        out.innerHTML = '';
        const back = fromPaste && $('#imp-paste').open ? pasted : returnTo;
        back.focus();
      });
      $('#imp-apply').addEventListener('click', async () => {
        if (!current(id) || importing) return;
        const write = ++selection;
        importing = true;
        const controls = [fileInput, folderInput, gogFile, gogFolder, pasted, previewButton].filter(Boolean);
        controls.forEach(el => { el.disabled = true; });
        out.innerHTML = '<span class="pulse muted">Importing…</span>';
        try {
          const r = await send(false, p.preview_id);
          if (!current(write)) return;
          if (!valid(r, false) || r[count] !== p[count]) throw new Error('Missing import receipt');
          out.innerHTML = `<div class="card" style="padding:12px;border-color:var(--good)"><b style="color:var(--good)">✓ Imported ${esc(label)}</b>${impact(r)}${summary(r)}${correctionList(r, false)}<a class="btn sm" style="margin-top:10px" href="/library" data-link>View library</a></div>`;
          for (const [i, x] of (r.file_corrections || []).entries()) {
            const button = $('#imp-review-' + i);
            button.addEventListener('click', () => {
              if (!current(write) || button.disabled) return;
              fixSheet({
                title: 'Use the hours from the file?',
                onRefresh: () => { if (current(write)) navigate('/game/' + x.action.game); },
                lead: `<b>${esc(x.title)} · ${esc(x.account || plat(x.platform).label)}</b><br>Change ${exactPlaytime(x.before)} to ${exactPlaytime(x.after)}. Recorded sessions stay in place.`,
                choices: [correction(() => [x.action], 'Use ' + exactPlaytime(x.after), {
                  done() { button.disabled = true; button.textContent = 'Saved'; },
                })],
              });
            });
          }
        } catch (e) {
          if (!current(write)) return;
          if (e.status === 412) {
            out.innerHTML = `<div class="card"><b>Review the changes again</b><p>${esc(e.message)}</p>
              <button class="btn" type="button" id="imp-recheck">Preview again</button></div>`;
            $('#imp-recheck').addEventListener('click', () => {
              if (!current(write) || importing) return;
              selection++;
              previewThenApply({label, send, summary, count, detail, fromPaste, returnTo, chooseProfile, changeProfile});
            });
          } else if (e.status >= 400 && e.status < 500) out.innerHTML = importError(e.message);
          else out.innerHTML = importError('Couldn’t confirm the import. Check your library before previewing this file again.') +
            '<a href="/library" data-link class="btn sm">Check library</a>';
        } finally {
          importing = false;
          controls.forEach(el => { el.disabled = false; });
          if (current(write)) revealImport();
        }
      });
    } catch (e) { if (current(id)) out.innerHTML = importError(e.message); }
    finally { if (current(id)) revealImport(); }
  };
  const taSummary = (r) => `<ul class="small" style="margin:6px 0 0;padding-left:18px">
      ${li(true, `${plural(r.games, 'game')} in this TrueAchievements collection`)}
      ${li(r.matched, `${plural(r.matched, 'game')} your Xbox account already syncs${r.matched_by_score || r.matched_by_time ? ` (${[r.matched_by_score ? `${r.matched_by_score} found by the achievements earned` : '', r.matched_by_time ? `${r.matched_by_time} by time played` : ''].filter(Boolean).join(', ')}, as their names differ)` : ''}: ${r.achievements_imported || r.achievements_updated ? 'they gain only the unlocks Xbox has not listed' : 'nothing to add'}`)}
      ${li(r.hours_raised, `${plural(r.hours_raised, 'game')} gain${r.hours_raised === 1 ? 's' : ''} the Xbox time Xbox no longer reports (${exactPlaytime(r.history_minutes)} in all, as history: dated from your unlocks, never as play this week)`)}
      ${li(r.joined_imported, `${plural(r.joined_imported, 'game')} an earlier import brought in gain ${r.joined_imported === 1 ? 'its' : 'their'} achievement list`)}
      ${li(r.created, `${plural(r.created, 'game')} Xbox no longer lists added as Xbox games`)}
      ${li(r.achievements_imported || r.achievements_updated, `${plural(r.achievements_imported, 'achievement')} added, ${r.achievements_updated} given an unlock or detail`)}
      ${li(r.skipped, `<span class="muted">${plural(r.skipped, 'game')} you own but never played left out</span>`)}
      ${li(r.skipped_apps, `<span class="muted">${plural(r.skipped_apps, 'app')} (Netflix and the like) left out</span>`)}
      ${li(r.left_out, `<span class="muted">${plural(r.left_out, 'Xbox One / Series game')} not found under ${r.left_out === 1 ? 'its' : 'their'} TrueAchievements name left out, so no hours are counted twice: your Xbox account lists ${r.left_out === 1 ? 'it' : 'them'} under another name</span>`)}
    </ul>${r.raised_titles?.length ? `<details class="small" style="margin-top:6px"><summary class="muted" style="cursor:pointer">Hours added</summary><p class="small" style="margin:6px 0 0">${r.raised_titles.map((x) => `${esc(x.title)} ${exactPlaytime(x.from)} to ${exactPlaytime(x.to)}`).join(', ')}</p></details>` : ''}${r.left_out_titles?.length ? `<details class="small" style="margin-top:6px"><summary class="muted" style="cursor:pointer">Left out</summary><p class="small" style="margin:6px 0 0">${r.left_out_titles.map(esc).join(', ')}</p></details>` : ''}${r.created_titles?.length ? `<details class="small" style="margin-top:6px"><summary class="muted" style="cursor:pointer">Games added</summary><p class="small" style="margin:6px 0 0">${r.created_titles.map(esc).join(', ')}</p></details>` : ''}
    ${r.dry_run ? '<div class="small muted" style="margin-top:6px">Importing saves a copy of your library first (<a class="link" href="#backups">Backups</a>), and importing the same collection again changes nothing.</div>' : r.backup ? `<div class="small muted" style="margin-top:6px">A copy of your library from just before was saved: ${esc(r.backup)}.</div>` : ''}`;
  const doImport = (text, name = '') => {
    let body; let headers = {};
    const isJson = /\.json$/i.test(name) || /^\s*[[{]/.test(text);
    try { body = isJson ? JSON.parse(text.replace(/^\uFEFF/, '')) : text; } catch { showProblem('That file is not valid JSON. Check for missing quotes, commas or brackets and try again.'); return; }
    if (isJson && body && body.source === 'trueachievements' && Array.isArray(body.games)) {
      return previewThenApply({ fromPaste: !name, label: name || 'TrueAchievements collection', summary: taSummary, detail: 'matched', send: (dry, id) => api(`/import/trueachievements${query(dry, id)}`, { method: 'POST', body }) });
    }
    if (!isJson) headers = { 'Content-Type': 'text/csv' };
    return previewThenApply({ fromPaste: !name, label: name || 'pasted data', send: (dry, id) => api(`/import${query(dry, id)}`, { method: 'POST', body, headers }), summary: fileSummary });
  };
  // a Yamtrack export names media_type and media_id in its header
  const isYamtrack = (text) => { const h = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0].toLowerCase(); return /\bmedia_type\b/.test(h) && /\bmedia_id\b/.test(h); };
  const yamtrackSummary = (r) => `<ul class="small" style="margin:6px 0 0;padding-left:18px">
      ${li(true, `${plural(r.yamtrack_games, 'game')} in this ${esc(r.yamtrack_app || 'Yamtrack')} export${r.other_media ? ` <span class="muted">(${plural(r.other_media, 'other entry', 'other entries')}, films, shows and books, left out)</span>` : ''}`)}
    </ul>${fileSummary(r)}
    ${r.matches ? `<p class="small muted" style="margin:6px 0 0">${plural(r.matches, 'game')} ${r.matches === 1 ? 'takes' : 'take'} the IGDB entry ${esc(r.yamtrack_app || 'Yamtrack')} has (details arrive with the next IGDB lookup).</p>` : ''}
    ${r.dry_run ? '<div class="small muted" style="margin-top:6px">Importing saves a copy of your library first (<a class="link" href="#backups">Backups</a>).</div>' : r.backup ? `<div class="small muted" style="margin-top:6px">A copy of your library from just before was saved: ${esc(r.backup)}.</div>` : ''}`;
  const doYamtrack = (text, name) => previewThenApply({
    fromPaste: !name, label: name || 'pasted data', summary: yamtrackSummary, count: 'yamtrack_games',
    send: (dry, id) => api(`/import/yamtrack${query(dry, id)}`, { method: 'POST', body: text, headers: { 'Content-Type': 'text/csv' } }),
  });
  const doGameTrack = (label, body, type) => previewThenApply({
    label, summary: gameTrackSummary, count: 'gametrack_games', detail: 'imported_titles',
    send: (dry, id) => api(`/import/gametrack${query(dry, id)}`, { method: 'POST', body, headers: { 'Content-Type': type } }),
  });
  const doApp = (label, body, type) => previewThenApply({
    label, summary: fileSummary,
    send: (dry, id) => api(`/import/apps${query(dry, id)}`, { method: 'POST', body, headers: { 'Content-Type': type } }),
  });
  // a database or an emulator's list is not text: it goes as base64
  const isText = (name) => /\.(csv|tsv|txt|json|xml|lrtl|cfg|ini|yml|lss|lua)$/i.test(name);
  // PPSSPP keeps its sign-ins beside its play times: only the play times are sent
  const textOf = async (file, name) => { const t = readText(await file.arrayBuffer()); return /ppsspp\.ini$/i.test(name) ? /^\[PlayTime\][^[]*/im.exec(t)?.[0] || '' : t; };
  const base64 = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^[^,]*,?/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  for (const input of [gogFile, gogFolder]) input?.addEventListener('change', async () => {
    if (importing || !input.files?.length) return;
    const picked = [...input.files];
    input.value = '';
    const id = ++selection;
    out.innerHTML = '<span class="pulse muted">Reading GOG playtime…</span>';
    try {
      const files = await gogSelection(picked, input === gogFolder, base64);
      if (!current(id)) return;
      const chooseProfile = profiles => {
        const choice = selection;
        out.innerHTML = `<div class="card"><b>Which Galaxy games are yours?</b>
          <p>${profiles.length === 1 ? 'This profile differs from your last import.' : 'More than one person used Galaxy on this computer.'} Choose a profile to preview the titles before importing.</p>
          <div class="row wrap">${profiles.map((x,i) => `<button type="button" class="btn" style="white-space:normal" id="imp-profile-${i}">Profile ${i+1} · ${esc(plural(x.games, 'game'))} · ${esc(exactPlaytime(x.minutes))}${x.previous ? ' · Last imported' : ''}</button>`).join('')}
          <button class="btn ghost" id="imp-cancel">Cancel</button></div></div>`;
        profiles.forEach((x,i) => $('#imp-profile-'+i).addEventListener('click', () => {
          if (!current(choice) || importing) return;
          selection++;
          return previewGog(x.key, profiles);
        }));
        $('#imp-cancel').addEventListener('click', () => {
          if (!current(choice)) return;
          selection++;
          out.innerHTML = '';
          input.focus();
        });
      };
      const previewGog = (profile, profiles) => {
        const body = JSON.stringify({store:'gog', files, profile});
        return previewThenApply({
          label:'GOG games', summary:fileSummary, returnTo:input, chooseProfile,
          changeProfile: profiles?.length > 1 ? () => chooseProfile(profiles) : null,
          send:async (dry, ticket) => {
            const result = await api('/import/apps' + query(dry, ticket), {method:'POST', body, headers:{'Content-Type':'application/json'}});
            if (result?.store !== 'gog' || (dry && !result.preview_id && !Array.isArray(result.profiles)))
              throw new Error('Couldn’t verify a GOG-only import. Update Vestigo and preview again.');
            return result;
          },
        });
      };
      return previewGog();
    } catch (e) { if (current(id)) showProblem(e.message); }
  });
  /** Several files, or a folder: only what is needed is read, and sent with its folders' names. */
  const readFiles = async (picked, label, needed) => {
    const id = ++selection;
    const all = picked.map((f) => ({ f, name: f.webkitRelativePath || f.name }));
    // (Safari unpacks a ZIP it downloads: a GameTrack export is then a folder of its tables)
    const tables = new Set(gameTrackFiles(all.map((x) => x.name)));
    const files = all.filter((x) => (tables.size ? tables.has(x.name) : needed(x.name)));
    if (!files.length) { showProblem('No play time from an app Vestigo reads was found in this folder. See “Moving from a launcher or emulator” for the folder to choose.'); return; }
    if (files.reduce((a, x) => a + x.f.size, 0) > 64 * 1024 * 1024) { showProblem(files.some((x) => /galaxy-2\.0\.db$/i.test(x.name)) ? 'This GOG Galaxy database is too large to read here. Use the GOG Galaxy Export Script and choose the gameDB.csv it makes.' : 'These files are too large to import at once.'); return; }
    out.innerHTML = `<span class="pulse muted">Reading ${plural(files.length, 'file')}…</span>`;
    let body;
    try { body = JSON.stringify({ files: await Promise.all(files.map(async (x) => (isText(x.name) ? { name: x.name, text: await textOf(x.f, x.name) } : { name: x.name, base64: await base64(x.f) }))) }); } catch {
      if (current(id)) showProblem('Couldn’t read these files. Check that they’re downloaded, then choose them again.');
      return;
    }
    if (current(id)) await (tables.size ? doGameTrack : doApp)(label, body, 'application/json');
  };
  folderInput?.addEventListener('change', () => {
    const picked = [...folderInput.files];
    if (!picked.length || importing) return;
    folderInput.value = '';
    return readFiles(picked, picked[0].webkitRelativePath.split('/')[0] || 'this folder', appFile);
  });
  fileInput.addEventListener('change', async () => {
    const chosen = [...fileInput.files];
    const f = chosen[0];
    if (!f || importing) return;
    fileInput.value = '';
    // (a phone and a drag offer every kind of file, whatever the button asks for)
    const kind = chosen.length === 1 && otherKind(f.name);
    if (kind) { selection++; showProblem(kind); return; }
    if (chosen.length > 1 || /\.(xml|lrtl|cfg|db|sqlite|dat|cache|ini|yml|sfo|storedata|lss|lua)$/i.test(f.name)) return readFiles(chosen, chosen.length > 1 ? plural(chosen.length, 'file') : f.name, () => true);
    const id = ++selection;
    out.innerHTML = `<span class="pulse muted">Reading ${esc(f.name)}…</span>`;
    let bytes; let { name } = f;
    try { bytes = await f.arrayBuffer(); } catch {
      if (current(id)) showProblem('Couldn’t read this file. Check that it’s downloaded, then choose it again.');
      return;
    }
    if (!current(id)) return;
    // (a phone can hand a ZIP over without its ending: its first bytes tell)
    if (/\.zip$/i.test(name) || (bytes.byteLength > 4 && new DataView(bytes).getUint32(0) === 0x504b0304)) {
      const damaged = 'This ZIP is damaged or not complete. Copy or download it again, then choose it.';
      const inside = zipEntries(bytes);
      if (!inside) { showProblem(damaged); return; }
      const to = zipImporter(inside);
      if (to === 'gametrack') return doGameTrack(name, f, 'application/zip');
      if (to === 'apps' || typeof globalThis.DecompressionStream !== 'function') return doApp(name, f, 'application/zip');
      try { bytes = await unzip(bytes, to.file); } catch {
        if (current(id)) showProblem(damaged);
        return;
      }
      if (!current(id)) return;
      name = to.file.name.split('/').pop();
    }
    const text = readText(bytes);
    if (isPage(name)) return doApp(name, JSON.stringify({ files: [{ name, text: ofPage(text) }] }), 'application/json');
    return isYamtrack(text) ? doYamtrack(text, name) : doImport(text, name);
  });
  pasted.addEventListener('input', () => {
    if (importing) return;
    selection++;
    out.innerHTML = '';
  });
  previewButton.addEventListener('click', () => {
    if (importing) return;
    selection++;
    const text = pasted.value;
    if (!text.trim()) { showProblem('Paste a CSV or JSON export to preview it.'); return; }
    return isYamtrack(text) ? doYamtrack(text) : doImport(text);
  });
  $('#pw-f')?.addEventListener('input', (e) => fieldProblem(e.currentTarget));
  const pwForm = $('#pw-f');
  const savePassword = async (password) => {
    const r = await api('/auth/password', { method: 'PUT', body: { current: pwForm.current?.value, password } });
    state.authEnabled = r.auth_enabled;
    toast(`${r.auth_enabled ? 'Password saved' : 'Password removed'}${r.tokens_revoked ? `. ${r.tokens_revoked} token${r.tokens_revoked === 1 ? '' : 's'} that could make changes ${r.tokens_revoked === 1 ? 'was' : 'were'} revoked: make new ones under TV, calendar & API tokens` : ''}`);
    rerender();
  };
  pwForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { current, password, again } = pwForm;
    if (current && !current.value) return fieldProblem(pwForm, current, 'Type your current password.');
    if (!password.value) return fieldProblem(pwForm, password, current ? 'Type a new password. To stop using one, choose Remove password.' : 'Type a password.');
    if (password.value.length < 6) return fieldProblem(pwForm, password, 'Use at least 6 characters.');
    if (password.value !== again.value) return fieldProblem(pwForm, again, 'The two passwords are not the same. Type the same one twice.');
    try { await savePassword(password.value); } catch (err) { fail(err); }
  });
  // Removing it opens the library to the whole network, so it is its own button and asks first.
  $('#pw-remove')?.addEventListener('click', async () => {
    if (!pwForm.current.value) return fieldProblem(pwForm, pwForm.current, 'Type your current password first.');
    if (!(await confirmBox(`Anyone who can reach this server will be able to open ${BRAND.name}, and change or delete what is in it.`, { ok: 'Remove password', danger: true, title: 'Remove the password?' }))) return;
    try { await savePassword(''); } catch (err) { fail(err); }
  });
  // Yamtrack: save and test the sign-in, the auto-send switch, send now, and follow a send while it runs
  let ytTimer;
  const ytShow = (st) => {
    if (stale() || !$('#yt-st')) return;
    $('#yt-st').innerHTML = ytStatus(st); $('#yt-badge').innerHTML = ytBadge(st);
    clearTimeout(ytTimer);
    if (st?.busy) ytTimer = setTimeout(async () => { if (!stale()) ytShow(await api('/yamtrack/status').catch(() => st)); }, 2000);
  };
  if (yt?.busy) ytShow(yt);
  $('#yt-f')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = e.submitter || $('#yt-f button.primary');
    const body = { yamtrack_url: $('#yt-url').value.trim(), yamtrack_username: $('#yt-user').value.trim() };
    if ($('#yt-pass').value) body.yamtrack_password = $('#yt-pass').value;
    if (!body.yamtrack_url || !body.yamtrack_username || (!body.yamtrack_password && !s.yamtrack_password_set)) {
      const empty = [['#yt-url', body.yamtrack_url, 'Type the address you open Yamtrack at.'], ['#yt-user', body.yamtrack_username, 'Type your Yamtrack username.'], ['#yt-pass', '', 'Type your Yamtrack password.']].find(([, v]) => !v);
      fieldProblem($('#yt-f'), $(empty[0]), empty[2]);
      return;
    }
    // the saved password goes only to the address and user it was saved for (the server drops it on a change)
    if (!body.yamtrack_password && s.yamtrack_password_set && (body.yamtrack_url.replace(/\/+$/, '') !== String(s.yamtrack_url || '').replace(/\/+$/, '') || body.yamtrack_username !== s.yamtrack_username)) { fieldProblem($('#yt-f'), $('#yt-pass'), 'Type the password again for the new address or username.'); return; }
    b.disabled = true;
    const label = b.innerHTML;
    b.innerHTML = `${icon('sync')}Signing in…`;
    try {
      // signed in first, saved only then: a sign-in that fails changes nothing (the page and what is saved agree)
      const r = await api('/yamtrack/test', { method: 'POST', body });
      await api('/settings', { method: 'PUT', body });
      $('#yt-pass').value = '';
      toast(`Signed in to Yamtrack at ${r.url}`);
      rerender();
    } catch (err) { fail(err); b.disabled = false; b.innerHTML = label; }
  });
  $('#yt-auto')?.addEventListener('change', async (e) => {
    const el = e.currentTarget;
    const st = await api('/yamtrack/status').catch(() => yt);
    if (el.checked && st?.pending > 25 && !(await confirmBox(`The first send carries ${plural(st.pending, 'game')}. Yamtrack merges them into what it has: time only goes up, and nothing you set there is replaced.`, { ok: 'Turn on and send', title: 'Send your games to Yamtrack?' }))) { el.checked = false; return; }
    el.disabled = true;
    const r = await save({ yamtrack_auto: el.checked }, el, 'Auto-send');
    el.disabled = false;
    if (!r) return;
    ytShow({ ...(await api('/yamtrack/status').catch(() => st)), busy: el.checked && st?.pending > 0 });
  });
  const ytSend = async (all) => {
    if (all && !(await confirmBox('Every game goes to Yamtrack again. Nothing there goes down or is replaced; use this if entries were deleted in Yamtrack.', { ok: 'Send all', title: 'Send every game again?' }))) return;
    ytShow({ ...(await api('/yamtrack/status').catch(() => yt)), busy: true });
    try {
      const r = await api(`/yamtrack/send${all ? '?all=true' : ''}`, { method: 'POST' });
      ytShow(r);
      if (r.last?.sent) toast(`Sent ${plural(r.last.sent, 'game')} to Yamtrack. It imports them in the background.`);
    } catch (err) { fail(err); ytShow(await api('/yamtrack/status').catch(() => yt)); }
  };
  $('#yt-st')?.addEventListener('click', (e) => {
    if (e.target.closest('#yt-send')) ytSend(false);
    else if (e.target.closest('#yt-all')) ytSend(true);
  });
  $('#yt-off')?.addEventListener('click', async () => {
    if (!(await confirmBox(`${BRAND.name} stops sending to Yamtrack and forgets the address, username and password. What Yamtrack already has stays there.`, { ok: 'Disconnect', danger: true, title: 'Disconnect Yamtrack?' }))) return;
    try { await api('/settings', { method: 'PUT', body: { yamtrack_url: '', yamtrack_username: '', yamtrack_password: '', yamtrack_auto: false } }); rerender(); } catch (err) { fail(err); }
  });
  // GameTrack: say what the profile would fill in, then save its name and read it
  const gtShow = (st) => { if (!stale() && $('#gt-st')) $('#gt-st').innerHTML = gtStatus(st); };
  const gtRead = async () => {
    gtShow({ ...gt, configured: true, busy: true });
    try { const st = await api('/gametrack/read', { method: 'POST' }); gtShow(st); return st; } catch (err) { fail(err); gtShow(await api('/gametrack/status').catch(() => gt)); return null; }
  };
  // A slow preview belongs only to the form and spelling that requested it.
  // An edit, leaving this pane or disconnecting invalidates its permission to save.
  let gtRevision = 0;
  const gtUser = $('#gt-user');
  const gtButton = $('#gt-f button.primary');
  const gtLabel = gtButton?.innerHTML;
  const gtCancel = () => {
    gtRevision++;
    if (gtButton) { gtButton.disabled = false; gtButton.innerHTML = gtLabel; }
  };
  gtUser?.addEventListener('input',gtCancel);
  $('#gt-f')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (gtButton.disabled) return;
    const request = ++gtRevision, username = gtUser.value;
    const current = () => request === gtRevision && !stale() && gtUser.isConnected && gtUser.value === username && gtUser.closest('.set-pane')?.classList.contains('on');
    gtButton.disabled = true;
    $('#gt-err').hidden = true;
    gtButton.innerHTML = `${icon('sync')}Looking…`;
    try {
      const r = await api('/gametrack/check', { method: 'POST', body: { username } });
      if (!current()) return;
      const fills = [r.statuses && plural(r.statuses, 'status', 'statuses'), r.dates && plural(r.dates, 'finish date'), r.ratings && plural(r.ratings, 'rating')].filter(Boolean).join(', ');
      const names = `${r.titles.join(', ')}${r.games > r.titles.length ? ` and ${(r.games - r.titles.length).toLocaleString()} more` : ''}`;
      if (r.games && !(await confirmBox(`This fills in ${fills} for ${names}. No rating or date you set is replaced.`, { ok: 'Connect', title: `Connect ${r.username}?` }))) return;
      if (!current()) return;
      const saved = await api('/settings', { method: 'PUT', body: { gametrack_username: r.username } });
      if (!current()) return;
      state.settings = { ...state.settings, ...saved };
      const st = await api('/gametrack/read', { method: 'POST' });
      if (!current() || st.username?.toLowerCase() !== r.username.toLowerCase()) return;
      toast(st.last?.news ? `GameTrack connected. ${plural(st.last.news.games, 'game')} filled in.` : 'GameTrack connected. Nothing to fill in yet.');
      rerender();
    } catch (err) {
      if (!current()) return;
      $('#gt-err').textContent = err.message;
      $('#gt-err').hidden = false;
    } finally {
      if (request === gtRevision) gtCancel();
    }
  });
  $('#gt-st')?.addEventListener('click', (e) => { if (e.target.closest('#gt-read')) gtRead(); });
  $('#gt-off')?.addEventListener('click', async () => {
    gtCancel();
    if (!(await confirmBox(`${BRAND.name} stops reading your GameTrack profile. What it filled in stays.`, { ok: 'Disconnect', danger: true, title: 'Disconnect GameTrack?' })) || stale()) return;
    try { state.settings = { ...state.settings, ...await api('/settings', { method: 'PUT', body: { gametrack_username: '' } }) }; rerender(); } catch (err) { fail(err); }
  });
  bindReporting(reports?.filter((t) => t.id !== 'homeassistant'), stale);
  bindHome(home, stale);
  if (home?.report) bindReporting([home.report], stale, { at: 'homeassistant', value: ([st]) => homeValue({ ...home, report: st }), redrawn: () => rerender() });
  // IGDB: save and test the credentials, match now, follow a pass while it runs
  let igTimer;
  const igShow = (st) => {
    if (stale() || !$('#ig-st')) return; // left the page while a status call was out
    $('#ig-st').innerHTML = igdbStatus(st); $('#ig-badge').innerHTML = igdbBadge(st);
    clearTimeout(igTimer);
    if (st.running) igTimer = setTimeout(async () => { if (!stale() && $('#ig-st')) igShow(await api('/igdb/status').catch(() => st)); }, 3000);
  };
  if (ig) igShow(ig);
  $('#ig-f')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = $('#ig-f');
    const body = { igdb_client_id: $('#ig-id').value.trim() };
    const secret = $('#ig-secret').value.trim();
    if (secret) body.igdb_client_secret = secret;
    if (!body.igdb_client_id) return fieldProblem(f, $('#ig-id'), 'Paste the client ID from Twitch.');
    if (!secret && (!s.igdb_secret_set || body.igdb_client_id !== s.igdb_client_id)) return fieldProblem(f, $('#ig-secret'), 'Paste the client secret from Twitch.');
    const b = f.querySelector('button.primary');
    const label = b.innerHTML;
    b.disabled = true;
    b.innerHTML = `${icon('sync')}Testing…`;
    try {
      // tried first, saved only then: details that fail change nothing
      await api('/igdb/test', { method: 'POST', body });
      state.settings = { ...state.settings, ...await api('/settings', { method: 'PUT', body: { ...body, igdb_enabled: true } }) };
      toast('IGDB works: matching your games now');
      rerender();
    } catch (err) { fail(err); b.disabled = false; b.innerHTML = label; }
  });
  $('#ig-off')?.addEventListener('click', async () => {
    if (!(await confirmBox(`${BRAND.name} stops asking IGDB. The metadata already matched stays; remove the client id and secret?`, { ok: 'Remove', danger: true, title: 'Remove IGDB?' }))) return;
    try { await api('/settings', { method: 'PUT', body: { igdb_client_id: '', igdb_client_secret: '' } }); rerender(); } catch (err) { fail(err); }
  });
  $('#ig-st')?.addEventListener('click', async (e) => {
    if (!e.target.closest('#ig-run')) return;
    try { igShow(await api('/igdb/run', { method: 'POST' })); } catch (err) { fail(err); }
  });
  const channelBox = $('#nt-to');
  let channel = s; // as last saved
  // what is missing or mistyped is said at its own box, before anything is sent
  const wrongIn = (p) => { fieldProblem(channelBox, p && $(p.at), p?.text); return !!p; };
  $('#nt-kind').addEventListener('change', (e) => { channelBox.innerHTML = channelForm(e.target.value, channel); });
  channelBox.addEventListener('input', () => fieldProblem(channelBox));
  channelBox.addEventListener('change', async (e) => { if (e.target.matches('[data-str]') && !wrongIn(channelProblem('webhook', { url: e.target.value.trim(), saved: channel.webhook_kind === 'webhook' ? channel.webhook_url : '' }))) channel = { ...channel, ...await save({ webhook_kind: 'webhook', [e.target.dataset.str]: e.target.value }, e.target) }; });
  channelBox.addEventListener('submit', async (e) => {
    e.preventDefault();
    const kind = $('#nt-kind').value;
    const b = $('#nt-save');
    const body = { webhook_kind: kind, webhook_url: $('#nt-url')?.value.trim() || '', webhook_chat: $('#nt-chat')?.value.trim() || '' };
    if ($('#nt-token')?.value.trim()) body.webhook_token = $('#nt-token').value.trim();
    if (wrongIn(channelProblem(kind, { url: body.webhook_url, saved: channel.webhook_kind === kind ? channel.webhook_url : '', chat: body.webhook_chat, token: body.webhook_token || (channel.webhook_kind === kind && channel.webhook_token_set) }))) return;
    b.disabled = true;
    try {
      // sent first, saved only once it went through
      await api('/notifications/test', { method: 'POST', body });
      await api('/settings', { method: 'PUT', body });
      toast(`Test message sent through ${CHANNEL[kind].name}`);
      rerender();
    } catch (err) { fail(err); b.disabled = false; }
  });
  channelBox.addEventListener('click', async (e) => {
    if (!e.target.closest('#nt-off')) return;
    try { await api('/settings', { method: 'PUT', body: { webhook_kind: 'webhook', webhook_url: '', webhook_token: '', webhook_chat: '' } }); toast('Notifications are off'); rerender(); } catch (err) { fail(err); }
  });
  $('#wk-preview').addEventListener('click', async () => {
    try {
      const wanted = stillWanted();
      const w = await api('/summary/week?weeks_ago=1');
      if (wanted()) modal({ title: 'Weekly summary', body: `<p class="small muted" style="margin-top:0">What is sent on ${WEEKDAY[state.settings?.week_starts_on ?? 1]} at ${esc(clock(state.settings?.weekly_summary_time || '09:00'))}${state.settings?.webhook_ready ? '' : ' (once you choose where to send it)'}:</p><pre class="code" style="white-space:pre-wrap">${esc(w.text)}</pre>`, foot: '<button class="btn" data-close>Close</button>' });
    } catch (e) { fail(e); }
  });
  $('#wk-send').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try { await api('/summary/week/send', { method: 'POST' }); toast('Weekly summary sent'); } catch (err) { fail(err); } finally { b.disabled = false; }
  });
  // a half-typed or a future day must not quietly download everything again
  const ryotSince = $('#ryot-since'); const ryotFile = $('#export a[href="/api/v1/export/ryot"]');
  ryotSince.max = todayKey();
  ryotSince.addEventListener('input', () => { ryotFile.href = '/api/v1/export/ryot' + (ryotSince.value ? '?since=' + ryotSince.value : ''); });
  ryotFile.addEventListener('click', (e) => { if (!ryotSince.reportValidity()) e.preventDefault(); });
  const bkBox = $('#bk-box');
  // redraw the list keeping it open, and put focus back near where it was
  const bkRedraw = async (focus) => {
    const open = !!bkBox.querySelector('.bk-files')?.open;
    const folderOpen = !!bkBox.querySelector('.bk-location')?.open;
    const b = await api('/backups').catch(() => null);
    if (stale() || !bkBox.isConnected) return;
    bkBox.innerHTML = backupBox(b);
    const d = bkBox.querySelector('.bk-files');
    if (d && open) d.open = true;
    const folder = bkBox.querySelector('.bk-location');
    if (folder && folderOpen) folder.open = true;
    (focus(bkBox) || bkBox.querySelector('#bk-now'))?.focus();
  };
  bkBox?.addEventListener('click', async (e) => {
    const go = e.target.closest('#bk-now');
    const del = e.target.closest('[data-bk-del]');
    const get = e.target.closest('[data-bk-get]');
    if (get && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      // Give a stale list a useful recovery path before starting a browser
      // download. The download itself still verifies the opened file.
      e.preventDefault();
      if (get.hasAttribute('aria-busy')) return;
      get.setAttribute('aria-busy','true');
      try {
        const b = await api('/backups');
        if (stale() || !get.isConnected) return;
        const current = b.files.find(f=>f.name === get.dataset.bkGet);
        const shown = new URL(get.href).searchParams.get('if_version');
        if (b.can_download === false || !current || (shown && shown !== current.read_version)) {
          toast(b.can_download === false ? 'Sign in to download backups.' : 'This backup changed. Choose a copy from the updated list.');
          await bkRedraw(box=>box.querySelector('.bk-count'));
          return;
        }
        const link = document.createElement('a');
        link.href = get.href;
        link.download = get.download;
        document.body.append(link);
        link.click();
        link.remove();
      } catch (err) { fail(err); }
      finally { get.removeAttribute('aria-busy'); }
    } else if (go) {
      go.disabled = true;
      go.innerHTML = `${icon('sync')}Backing up…`;
      try { const r = await api('/backups', { method: 'POST' }); toast(`Backup saved: ${r.name}`); } catch (err) { fail(err); }
      await bkRedraw(() => null);
    } else if (del) {
      const rows = [...bkBox.querySelectorAll('[data-bk-del]')];
      const at = rows.indexOf(del);
      if (!(await confirmBox(`Delete ${del.dataset.bkDel}? This cannot be undone.`, { ok: 'Delete', danger: true, title: 'Delete backup?' }))) return;
      const version = del.dataset.bkVersion ? '?if_version=' + encodeURIComponent(del.dataset.bkVersion) : '';
      try { await api(`/backups/${encodeURIComponent(del.dataset.bkDel)}${version}`, { method: 'DELETE' }); } catch (err) { fail(err); }
      await bkRedraw((box) => { const left = box.querySelectorAll('[data-bk-del]'); return left[Math.min(at, left.length - 1)] || box.querySelector('.bk-count'); });
    }
  });
  let made = false; // a token or link was made: the list shows it once the sheet closes
  $('#tok-new')?.addEventListener('click', () => modal({
    onClose() { if (made) rerender(); },
    title: 'New API token',
    body: '<div class="field"><label>Name</label><input class="input" id="tok-name" placeholder="Home Assistant"></div><div class="setting"><div><div class="t">Read only</div><div class="d">Stats and the library only: no settings, accounts or changes. Right for dashboards and TVs.</div></div><label class="switch"><input type="checkbox" switch id="tok-read" aria-label="Read only"><span></span></label></div><div id="tok-out"></div>',
    foot: '<button class="btn" data-close>Close</button><button class="btn primary" id="tok-go">Create</button>',
    onMount(el) {
      el.querySelector('#tok-go').addEventListener('click', async (ev) => {
        try {
          const r = await api('/tokens', { method: 'POST', body: { name: el.querySelector('#tok-name').value || 'API token', scope: el.querySelector('#tok-read').checked ? 'read' : 'full' } });
          ev.target.remove();
          el.querySelector('#tok-out').innerHTML = `<p class="small muted">Copy it now — it won’t be shown again.</p><pre class="code" style="white-space:pre-wrap;word-break:break-all">${esc(r.token)}</pre><button class="btn sm" id="tok-copy">Copy</button>`;
          el.querySelector('#tok-copy').addEventListener('click', () => copyFrom(el.querySelector('#tok-out pre'), r.token));
          made = true;
        } catch (e) { fail(e); }
      });
    },
  }));
  $('#cal-new')?.addEventListener('click', () => modal({
    onClose() { if (made) rerender(); },
    title: 'Calendar link',
    body: `<p>See your games in Apple Calendar, Google Calendar, Outlook or any app that can subscribe to a calendar. It keeps itself up to date.</p>
      <div class="field"><label for="cal-shows">Show</label><select class="input" id="cal-shows"><option value="calendar">Your play sessions</option><option value="calendar-releases">Upcoming releases from your wishlists</option></select></div>
      <div id="cal-about" class="small muted" aria-live="polite">${CAL_SESSIONS}</div><div id="cal-out"></div>`,
    foot: '<button class="btn" data-close>Close</button><button class="btn primary" id="cal-go">Make the link</button>',
    onMount(el) {
      const shows = el.querySelector('#cal-shows');
      shows.addEventListener('change', async () => {
        const about = el.querySelector('#cal-about');
        about.innerHTML = shows.value === 'calendar' ? CAL_SESSIONS : CAL_RELEASES;
        if (shows.value === 'calendar') return;
        const u = await api('/releases/upcoming').catch(() => null);
        if (u && shows.value !== 'calendar' && about.isConnected) about.innerHTML = CAL_RELEASES + upcomingNote(u);
      });
      el.querySelector('#cal-go').addEventListener('click', async (ev) => {
        ev.target.disabled = true; shows.disabled = true;
        try {
          const r = await api('/tokens', { method: 'POST', body: { scope: shows.value } });
          const url = location.origin + r.path;
          const https = location.protocol === 'https:';
          ev.target.remove();
          el.querySelector('#cal-out').innerHTML = `<p class="small muted">Copy it now. It won’t be shown again.</p><pre class="code" id="cal-url" style="white-space:pre-wrap;word-break:break-all">${esc(url)}</pre>
            <div class="row wrap" style="gap:8px"><button class="btn sm" id="cal-copy">Copy</button>${window.vestigoApp ? '' : `<a class="btn sm" id="cal-open" href="${esc(url.replace(/^https?:/, 'webcal:'))}">Open in your calendar app</a>`}</div>
            <p class="small muted" style="margin-top:10px">${https ? 'Google Calendar and Outlook.com fetch it from the internet, so this address must be reachable from outside your home.' : 'This address is not https. Apple Calendar and Thunderbird can use it on your own network. Google Calendar and Outlook.com fetch it from the internet, so they need an address that is reachable from outside your home.'}</p>`;
          el.querySelector('#cal-copy').addEventListener('click', () => copyFrom(el.querySelector('#cal-url'), url));
          made = true;
        } catch (e) { ev.target.disabled = false; shows.disabled = false; fail(e); }
      });
    },
  }));
  $('#sheet-new')?.addEventListener('click', () => modal({
    onClose() { if (made) rerender(); },
    title: 'Spreadsheet link',
    body: `<p>See your library in Google Sheets or Excel. It is read again each time the spreadsheet refreshes, so it stays up to date.</p>
      <div class="field"><label for="sheet-shows">Show</label><select class="input" id="sheet-shows"><option value="sheet-games">Your games: status, hours, rating</option><option value="sheet-plays">Your play, day by day</option></select></div>
      <p class="small muted">Anyone with the link can see this table. Your notes and hidden games stay out, and you can revoke the link here at any time.</p><div id="sheet-out"></div>`,
    foot: '<button class="btn" data-close>Close</button><button class="btn primary" id="sheet-go">Make the link</button>',
    onMount(el) {
      const shows = el.querySelector('#sheet-shows');
      el.querySelector('#sheet-go').addEventListener('click', async (ev) => {
        ev.target.disabled = true; shows.disabled = true;
        try {
          const r = await api('/tokens', { method: 'POST', body: { scope: shows.value } });
          const url = location.origin + r.path; const formula = `=IMPORTDATA("${url}")`;
          ev.target.remove();
          el.querySelector('#sheet-out').innerHTML = `<p class="small muted">Copy it now. It won’t be shown again.</p><pre class="code" id="sheet-url" style="white-space:pre-wrap;word-break:break-all">${esc(url)}</pre>
            <div class="row wrap" style="gap:8px"><button class="btn sm" id="sheet-copy">Copy link</button><button class="btn sm" id="sheet-formula">Copy for Google Sheets</button></div>
            <ul class="small muted" style="margin:10px 0 0;padding-left:18px"><li>Excel: Data › From Web, then paste the link.</li><li>Google Sheets: paste what the second button copies into an empty cell. Google fetches it from the internet, so this address must be reachable from outside your home.</li></ul>`;
          const copy = (text) => copyFrom(el.querySelector('#sheet-url'), text);
          el.querySelector('#sheet-copy').addEventListener('click', () => copy(url));
          el.querySelector('#sheet-formula').addEventListener('click', () => copy(formula));
          made = true;
        } catch (e) { ev.target.disabled = false; shows.disabled = false; fail(e); }
      });
    },
  }));
  $('#mcp-new')?.addEventListener('click', () => modal({
    onClose() { if (made) rerender(); },
    title: 'AI assistant (MCP)',
    body: `<p>Ask an assistant what you played, how long a game took you, or what to play tonight. It works with any app that can use an MCP server.</p>
      <div class="field" style="margin-bottom:12px"><label for="mcp-name">Name</label><input class="input" id="mcp-name" maxlength="80" autocomplete="off" placeholder="The app that will use it"></div>
      <div class="setting"><div><div class="t">Let it make changes</div><div class="d">It can log play and set a game’s status and rating. You can undo each one under Recent fixes.</div></div><label class="switch"><input type="checkbox" id="mcp-write" aria-label="Let it make changes"><span></span></label></div>
      <p class="small muted">What the assistant looks up goes to the company that runs it. Your notes, hidden games and account names stay out. You can revoke the key here at any time.</p><div id="mcp-out"></div>`,
    foot: '<button class="btn" data-close>Close</button><button class="btn primary" id="mcp-go">Make the key</button>',
    onMount(el) {
      const name = el.querySelector('#mcp-name'); const write = el.querySelector('#mcp-write');
      el.querySelector('#mcp-go').addEventListener('click', async (ev) => {
        ev.target.disabled = true; name.disabled = true; write.disabled = true;
        try {
          const r = await api('/tokens', { method: 'POST', body: { name: name.value.trim() || 'MCP', scope: write.checked ? 'mcp-write' : 'mcp' } });
          const url = location.origin + r.path; const header = `Authorization: Bearer ${r.token}`;
          ev.target.remove();
          const code = (id, text) => `<pre class="code" id="${id}" style="white-space:pre-wrap;word-break:break-all">${esc(text)}</pre>`;
          el.querySelector('#mcp-out').innerHTML = `<p class="small muted">Copy these now. The key won’t be shown again.</p>
            <div class="t">Address</div>${code('mcp-url', url)}<div class="t">Header, with your key</div>${code('mcp-header', header)}
            <div class="row wrap" style="gap:8px"><button class="btn sm" id="mcp-copy-url">Copy address</button><button class="btn sm" id="mcp-copy-header">Copy header</button><button class="btn sm" id="mcp-copy-code">Copy for Claude Code</button></div>
            <ul class="small muted" style="margin:10px 0 0;padding-left:18px"><li>The last button copies a command to paste into a terminal.</li><li>Other apps: the <a class="link" href="${esc(r.guide)}" target="_blank" rel="noopener">setup steps</a>.</li><li>An app on your computer can use this address at home. An assistant on a website needs one that is https and reachable from the internet.</li></ul>`;
          const copies = (button, from, text) => el.querySelector(button).addEventListener('click', () => copyFrom(el.querySelector(from), text));
          copies('#mcp-copy-url', '#mcp-url', url);
          copies('#mcp-copy-header', '#mcp-header', header);
          copies('#mcp-copy-code', '#mcp-header', `claude mcp add --transport http --scope user vestigo ${url} --header "${header}"`);
          made = true;
        } catch (e) { ev.target.disabled = false; name.disabled = false; write.disabled = false; fail(e); }
      });
    },
  }));
  $('#tok-pair')?.addEventListener('click', () => modal({
    title: 'Pair a TV',
    body: `<p class="small muted">Open ${BRAND.name} on the TV and choose this server. Type the six letters it shows. The TV can show your library but never change it. It is then listed here, where you can turn it off at any time.</p><div class="field"><label for="pair-code">Code</label><input class="input mono" id="pair-code" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="9" placeholder="KXMRTA"></div>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="pair-go">Pair</button>',
    onMount(el) {
      const go = async () => {
        try {
          const r = await api('/pair/approve', { method: 'POST', body: { code: el.querySelector('#pair-code').value, for: 'tv' } });
          toast(`${r.name} is paired`);
          el.querySelector('[data-close]').click();
          rerender();
        } catch (e) { fail(e); }
      };
      el.querySelector('#pair-go').addEventListener('click', go);
      el.querySelector('#pair-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      el.querySelector('#pair-code').focus();
    },
  }));
  // /settings?pair=KXMRTA: the QR code on the TV's pairing screen, scanned with a phone. Pair a TV
  // opens with the code filled in, one tap to go
  const pairCode = new URLSearchParams(location.search).get('pair');
  if (pairCode && location.hash === '#homeassistant') {
    history.replaceState({}, '', '/settings#homeassistant');
    const code = $('#ha-code');
    if (code) {
      const more = code.closest('details');
      if (more) more.open = true;
      code.value = pairCode.replace(/[\s-]/g, '').toUpperCase();
      code.form.querySelector('button.primary')?.focus();
    }
  } else if (pairCode && $('#tok-pair')) {
    history.replaceState({}, '', '/settings');
    $('#tok-pair').click();
    const input = document.querySelector('#pair-code');
    if (input) { input.value = pairCode.replace(/[^A-Za-z0-9-]/g, '').slice(0, 9).toUpperCase(); document.querySelector('#pair-go')?.focus(); }
  }
  view.querySelectorAll('[data-app-settings]').forEach((b) => b.addEventListener('click', () => window.vestigoApp?.openSettings?.()));
  // the server's captures are listed when their section opens, not with every visit to Settings
  // (in the app only whether there is a folder: without one there are no matched games to see here)
  const capBox = $('#cap-st');
  if (capBox) {
    const pane = capBox.closest('.set-pane');
    const read = window.vestigoApp?.captureAlbum ? async () => {
      const r = await api('/captures/folder', { live: true }).catch(() => null);
      if (r?.configured === false && capBox.isConnected) capBox.innerHTML = `<p class="small">Not set up, and not needed for the album on this ${DEVICE}. It is for screenshots and clips that are already on your server.</p><a class="btn" href="/captures" data-link>About the server folder</a>`;
    } : () => capturesStatus(capBox);
    const seen = new MutationObserver(() => { if (pane.classList.contains('on')) { seen.disconnect(); read(); } });
    seen.observe(pane, { attributes: true, attributeFilter: ['class'] });
    capBox.addEventListener('click', (e) => {
      if (!e.target.closest('[data-refresh]')) return;
      capBox.innerHTML = '<p class="small muted">Checking the folder…</p>';
      capturesStatus(capBox, true);
    });
  }
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-revoke]');
    if (!b) return;
    if (!(await confirmBox('Anything using this token will stop working. This cannot be undone.', { ok: 'Revoke', danger: true, title: 'Revoke token?' }))) return;
    await api(`/tokens/${b.dataset.revoke}`, { method: 'DELETE' }); rerender();
  });
  nav.start();
}
