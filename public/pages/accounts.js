import { bindAddressHints } from '../addresshint.js';
import {
  $, esc, fmtMin, fmtHours, ago, fmtDate, fmtTime, plat, platDot, platIcon, icon, api, toast, undoToast, fail, fieldProblem, modal, confirmBox,
  rerender, state, watchSync, syncStarted, syncMessage, importing, busy, plural,
} from '../app.js';
import { WD, emptyState, clockWords, accountLabels } from './shared.js';
import { exactPlaytime } from '../playtext.js';

import { fixCall, fixSheet, reviewSave, uncertainSave } from './fix.js';
import { BRAND } from '../brand.js';
import { DEVICE } from '../device.js';
import { PC_LINE } from '../pcline.js';

function accountPath(a, unlink = false) {
  const path = '/accounts/' + a.id;
  if (!a.version) return path;
  return path + '?if_version=' + encodeURIComponent(a.version) +
    (unlink && a.removal_version ? '&if_removal=' + encodeURIComponent(a.removal_version) : '');
}

const DAY_MS = 86_400_000;
/**
 * What an account's sign-in needs from you, or null: the platform turned the saved sign-in or key
 * down (bad), or a sign-in Vestigo renews runs out for good within 10 days or has (PlayStation's,
 * about two months after the token was pasted). { level: 'bad' | 'warn', text (plain), act }.
 */
export function signInNote(a, now = Date.now()) {
  if (!a?.enabled || a.sign_in?.waiting) return null;
  const keyed = ['steam', 'retroachievements', 'romm', 'guildwars2', 'questarr', 'gamescrobbler', 'drop', 'gaseous', 'bungie'].includes(a.platform);
  const what = a.platform === 'psn' ? 'paste a new NPSSO token' : keyed ? `check the ${['romm', 'gamescrobbler', 'drop'].includes(a.platform) ? 'token' : ['guildwars2', 'bungie'].includes(a.platform) ? 'API key' : ['questarr', 'gaseous'].includes(a.platform) ? 'username and password' : 'Web API key'}` : 'sign in again';
  const todo = `${what.charAt(0).toUpperCase()}${what.slice(1)} to keep syncing`;
  if (a.sign_in?.problem) {
    const title = `${a.name} turned down the saved ${['romm', 'gamescrobbler', 'drop'].includes(a.platform) ? 'token' : keyed ? 'key' : 'sign-in'}`;
    return { level: 'bad', title, todo, text: `${title}: ${what} to keep syncing`, act: ['romm', 'gamescrobbler', 'drop'].includes(a.platform) ? 'Check the token' : keyed ? 'Check the key' : 'Sign in again' };
  }
  const end = a.sign_in?.expires_at;
  if (!end || end - now > 10 * DAY_MS) return null;
  if (end <= now) return { level: 'bad', title: `${a.name}'s sign-in has ended`, todo, text: `${a.name}'s sign-in has ended: ${what} to keep syncing`, act: 'Sign in again' };
  const days = Math.ceil((end - now) / DAY_MS);
  const title = `${a.name}'s sign-in ends ${days <= 1 ? 'within a day' : `in ${days} days`}`;
  return { level: 'warn', title, todo: `${what.charAt(0).toUpperCase()}${what.slice(1)} before ${fmtDate(end)} to keep syncing`, text: `${title} (${fmtDate(end)}): ${what} before then to keep syncing`, act: 'Sign in again' };
}

/** Escaped text with its web addresses as links (a trailing full stop stays outside the link). */
const linkify = (t) => esc(t).replace(/(https?:\/\/[^\s)]+?)(?=[.,]?(?:\s|$))/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');

// =====================================================================
// Accounts
// =====================================================================
const SCHED_MODES = [['daily', 'Daily'], ['days', 'Every X days'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['hours', 'Every X hours'], ['hourly', 'Hourly'], ['off', 'Manual only']];

export function scheduleFields(s, prefix = '') {
  const mode = s.schedule_mode || 'daily';
  return `<div class="field"><label>Frequency</label><select class="input" name="${prefix}schedule_mode">${SCHED_MODES.map(([v, l]) => `<option value="${v}" ${mode === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="grid grid-2">
      <div class="field" data-when="days hours"><label>Every</label><input class="input" type="number" inputmode="numeric" min="1" max="365" name="${prefix}schedule_every" value="${s.schedule_every ?? 2}"></div>
      <div class="field" data-when="weekly"><label>Weekday</label><select class="input" name="${prefix}schedule_weekday">${WD.map((d, i) => `<option value="${i}" ${Number(s.schedule_weekday) === i ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
      <div class="field" data-when="monthly"><label>Day of month</label><input class="input" type="number" inputmode="numeric" min="1" max="28" name="${prefix}schedule_monthday" value="${s.schedule_monthday ?? 1}"></div>
      <div class="field" data-when="daily days weekly monthly"><label>Time</label><input class="input" type="time" name="${prefix}schedule_time" value="${esc(s.schedule_time || '04:00')}"></div>
    </div>`;
}

/** Only the boxes the chosen kind of schedule needs. */
export function showScheduleFields(root, prefix = '') {
  const sel = root.querySelector(`[name=${prefix}schedule_mode]`);
  root.querySelectorAll('[data-when]').forEach((el) => { el.style.display = el.dataset.when.split(' ').includes(sel.value) ? '' : 'none'; });
}

export function bindScheduleFields(root, prefix = '') {
  const sel = root.querySelector(`[name=${prefix}schedule_mode]`);
  if (!sel) return;
  sel.addEventListener('change', () => showScheduleFields(root, prefix));
  showScheduleFields(root, prefix);
}

export function readSchedule(root, prefix = '') {
  const v = (k) => root.querySelector(`[name=${prefix}${k}]`)?.value;
  return { schedule_mode: v('schedule_mode'), schedule_every: Number(v('schedule_every')), schedule_weekday: Number(v('schedule_weekday')), schedule_monthday: Number(v('schedule_monthday')), schedule_time: v('schedule_time') };
}

function capabilityTable(info) {
  const c = info.capabilities || {};
  const rows = [
    ['Lifetime playtime', c.lifetime], ['Recent playtime', c.recent], ['Last played', c.last_played], ['First played', c.first_played],
    ['Launch count', c.play_count], ['Devices', c.per_device], ['Live presence', c.presence], ['History dating', c.history_anchors], ['Rate limits', c.rate_limit],
  ];
  return `<div class="scroll-x" style="margin-top:8px"><table class="tbl cap-table">${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v ? esc(v) : '<span class="dim">not available</span>'}</td></tr>`).join('')}</table></div>
    ${(c.limitations || []).length ? `<div class="small" style="margin-top:8px"><b>Limitations</b><ul style="margin:6px 0 0;padding-left:18px" class="muted">${c.limitations.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></div>` : ''}`;
}

/** Step 2 and 3 of "What happens next": what this service can say about the past, and about new play. */
function whatHappens(info) {
  const label = esc(info.label);
  if (info.group === 'stats') return ['The numbers show on the game’s page and its series page. Your games, hours and history stay as they are.', 'They are read again at each check.'];
  const past = info.exact ? `Each session ${label} has is added on the day and at the time you played it.`
    : info.capabilities?.history_anchors || info.capabilities?.last_played ? `Hours from before today are dated from what ${label} reports, so your charts don’t start with one huge day.`
      : `Hours from before today count in your totals. ${label} doesn’t say when you played them.`;
  const grows = info.exact ? 'From then on, new sessions are added at each check.' : 'From then on, each time a total grows, that’s a session.';
  const checks = state.runtime !== 'ios' ? 'Your server checks on its schedule, around the clock.'
    : info.presence_interval_sec ? `${BRAND.name} watches what you play while it’s open, and checks again in the background when iOS lets it.`
      : `${BRAND.name} checks while it’s open, and in the background when iOS lets it.`;
  return [past, `${grows} ${checks}`];
}

// The stores most people play on come first. The rest say what they are for: their names alone may
// mean nothing to someone new.
export const FOR = {
  retroachievements: 'Retro games in an emulator', lichess: 'Chess', chesscom: 'Chess', guildwars2: 'One online game', tetrio: 'One online puzzle game',
  gamescrobbler: 'PC games from Epic, GOG, EA, Ubisoft and Battle.net', romm: 'Retro games', gamevault: 'PC games', drop: 'PC games', gaseous: 'Retro games in the browser', questarr: 'Any game',
  activitywatch: 'Any PC game, by the program that runs',
  rescuetime: 'PC games, by the program that runs',
  homeassistant: 'Any game a sensor there names',
  onlinego: 'The board game Go',
  tachi: 'Rhythm games',
  itch: 'PC games from the itch app',
  gog: 'PC games',
  pcgames: 'Battle.net, EA, Ubisoft, Riot and games from no store',
  epic: 'PC games, as your launcher counts them',
  lishogi: 'Shogi (Japanese chess)',
  muos: 'Retro games on a muOS handheld',
  zaparoo: 'Retro games on a MiSTer or handheld',
  bungie: 'Your numbers in both Destiny games, no hours',
};
export function pickGroups(list, linked = []) {
  const here = (p) => { const n = linked.filter((a) => a.platform === p.id).length; return n ? `<span class="badge good" style="margin-left:8px">${n === 1 ? 'Connected' : `${n} connected`}</span>` : ''; };
  const row = (p) => `<button data-p="${p.id}">${platIcon(p.id, 38)}<div><b>${esc(p.label)}</b>${here(p)}<div class="tiny muted">${FOR[p.id] ? `${FOR[p.id]}. Needs: ` : ''}${esc(FOR[p.id] && p.need ? p.need.replace(/^(?:An?|Your|The)\b/, (w) => w.toLowerCase()) : p.need || 'Automatic sync')}${p.minutes ? ` · about ${p.minutes} min` : ''}</div></div>${icon('chevR', 'plat-chev')}</button>`;
  const stores = list.filter((p) => p.group === 'store');
  const own = list.filter((p) => p.group === 'server');
  const numbers = list.filter((p) => p.group === 'stats');
  const more = list.filter((p) => !stores.includes(p) && !own.includes(p) && !numbers.includes(p));
  return stores.map(row).join('') + (more.length ? `<h3 class="plat-for">Other places you play</h3>${more.map(row).join('')}` : '')
    + (numbers.length ? `<h3 class="plat-for">Stats for one game</h3>${numbers.map(row).join('')}` : '')
    + (own.length ? `<details class="plat-own"><summary>Servers and tools you run yourself <span class="muted">(${own.length})</span></summary><div>${own.map(row).join('')}</div></details>` : '');
}

/** What to know before a second account of a service: the browser is still signed in to the first. */
function secondAccount(info, names) {
  const how = { xbox: 'It needs an OpenXBL key of its own: sign in at xbl.io with that Microsoft account in a private browser window, and copy the key from there.',
    steam: 'Enter the other person’s Steam profile. Your API key can read it when their game details are public. Otherwise they need a key of their own.' }[info.id]
    ?? (['psn', 'nintendo'].includes(info.id) ? 'Your browser may still be signed in to the first one. Open the sign-in in a private window, so you connect the other account.' : 'Sign in as the other person.');
  return `<p class="small acc-second" style="margin:0"><b>${names.length === 1 ? `“${esc(names[0])}” is already connected.` : `${names.length} ${esc(info.label)} accounts are already connected.`}</b> This adds another, with its own games and hours. ${how}</p>`;
}

// ---------- GOG, Epic and every other PC game: Vestigo PC Game Tool (public/helper/windows.ps1, launchers.py on Linux) ----------

/** The line to paste on the PC, and the wait until that PC has sent something. */
function pcSheet(info, { done = rerender } = {}) {
  const near = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const at = location.origin;
  const SYSTEMS = {
    windows: {
      name: 'Windows', script: 'windows.ps1',
      steps: [`Open this page on the PC you play on, so you can copy the line below.${info.id === 'epic' ? ' For the hours you already have, connect Epic in GOG Galaxy first, under Settings, then Integrations.' : ''}`,
        'Open the Start menu, type <b>PowerShell</b> and open <b>Windows PowerShell</b>.', 'Paste this line there and press Enter.'],
      what: `Vestigo PC Game Tool: one small program that notices when a game is running and sends ${BRAND.name} its name, its store, and when it started and ended. Your Steam and Xbox hours still come from those accounts. If GOG Galaxy is there, it also sends the hours Galaxy has kept for GOG and Epic. It opens no game, signs in nowhere, listens to nobody and needs no administrator. Windows makes it on your PC from a script you can read.`,
    },
    linux: {
      name: 'Linux or Steam Deck', script: 'launchers.py',
      steps: ['Open this page on the computer where you play with Heroic, Lutris or Prism Launcher, so you can copy the line below. On a Steam Deck, switch to Desktop Mode first.',
        'Open a terminal. On a Steam Deck it is called <b>Konsole</b>.', 'Paste this line there and press Enter.'],
      what: `Vestigo PC Game Tool: a short script that looks at the hours Heroic, Lutris and Prism Launcher keep, every ten minutes, and sends ${BRAND.name} the name, minutes and last play of those games. Steam’s games stay out. It signs in nowhere, listens to nobody and needs no root.`,
    },
  };
  let on = /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent) ? 'linux' : 'windows';
  const what = () => `${SYSTEMS[on].what} <a class="link" href="/helper/${SYSTEMS[on].script}" target="_blank" rel="noopener">Read the script</a>. Every message is signed, and the key itself never crosses your network. To take it off, open this account and disconnect the PC.`;
  const steps = () => SYSTEMS[on].steps.map((x) => `<li>${x}</li>`).join('');
  modal({
    title: 'Set up Vestigo PC Game Tool',
    body: `<div class="seg" role="group" aria-label="What the PC runs" style="margin-bottom:14px">${Object.entries(SYSTEMS).map(([k, x]) => `<button type="button" data-system="${k}" aria-pressed="${k === on}"${k === on ? ' class="on"' : ''}>${x.name}</button>`).join('')}</div>
      <ol class="acc-steps" id="pc-steps" style="margin:0">${steps()}</ol>
      <pre class="code" id="pc-line" tabindex="0" aria-label="The line to paste" style="white-space:pre-wrap;word-break:break-all;margin:12px 0">Making the line…</pre>
      <button class="btn primary" id="pc-copy" disabled>Copy the line</button>
      <p class="small" id="pc-wait" role="status" style="margin:14px 0 0"></p>
      ${near ? '<p class="small muted">This address only works on the computer Vestigo runs on. For another PC, open Vestigo by its address in your network first.</p>' : ''}
      <details id="pc-more" style="margin-top:10px"${on === 'windows' ? '' : ' hidden'}><summary class="small muted" style="cursor:pointer">Are some of your games in a folder of their own?</summary><div class="field" style="margin-top:8px"><label for="pc-folder">The folder they are in</label><input class="input" id="pc-folder" placeholder="D:\\My games" autocomplete="off" autocapitalize="none" spellcheck="false"><div class="help">Only for games from no store. Each game needs a folder of its own in there. A folder called Games on any drive is found by itself.</div></div></details>
      <details style="margin-top:10px"><summary class="small muted" style="cursor:pointer">What does this put on my PC?</summary><p class="small muted" id="pc-what">${what()}</p></details>`,
    foot: '<span class="grow"></span><button class="btn" data-close>Close</button>',
    async onMount(el, close) {
      const line = el.querySelector('#pc-line'); const wait = el.querySelector('#pc-wait'); const copy = el.querySelector('#pc-copy');
      let key = null;
      const folder = el.querySelector('#pc-folder');
      const show = () => { if (key) line.textContent = PC_LINE[on]({ at, key: key.token, sums: key.sums, folder: folder.value.trim() }); };
      folder.addEventListener('input', show);
      for (const b of el.querySelectorAll('[data-system]')) b.addEventListener('click', () => {
        on = b.dataset.system;
        for (const x of el.querySelectorAll('[data-system]')) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }
        el.querySelector('#pc-steps').innerHTML = steps(); el.querySelector('#pc-what').innerHTML = what(); el.querySelector('#pc-more').hidden = on !== 'windows'; show();
      });
      try { key = await api('/galaxy/keys', { method: 'POST', body: {} }); } catch (e) { line.textContent = e.message; return; }
      show(); copy.disabled = false;
      copy.addEventListener('click', async () => {
        // (a page on plain http has no clipboard of its own: the line is selected and copied from where it stands)
        let ok = await navigator.clipboard?.writeText(line.textContent).then(() => true, () => false);
        if (!ok) { getSelection().selectAllChildren(line); ok = document.execCommand('copy'); }
        toast(ok ? 'Copied' : 'Press Ctrl+C to copy the selected line');
      });
      wait.innerHTML = '<span class="badge accent pulse">Waiting for your PC…</span>';
      const here = () => el.isConnected && !el.closest('.closing');
      while (here()) {
        await new Promise((r) => setTimeout(r, 2500));
        if (!here()) break;
        let now; try { now = await api('/galaxy'); } catch { continue; }
        const pc = now.pcs.find((x) => x.id === key.id);
        if (!pc) { wait.textContent = 'This line was turned off. Close this window and start again.'; return; }
        if (!pc.last_used_at || !now.accounts.some((a) => a.last_sync_at)) continue;
        close(); toast('Your PC is connected'); done();
        return;
      }
    },
  });
}

/** Connect GOG or Epic. A PC that already sends for the other one needs nothing more. */
function connectByPc(info, linked) {
  const there = linked.find((a) => a.platform === info.id);
  if (there) { accountModal([info], there, there.name); return; }
  modal({
    title: `Connect ${esc(info.label)}`,
    body: `<div class="stack"><p class="small" style="margin:0"><b>What ${BRAND.name} reads:</b> ${esc(info.about)}</p>
      <p class="small" style="margin:0">${esc(info.notes)}</p>
      <p class="small muted" style="margin:0">You need ${esc(info.need)}. It takes about ${info.minutes} minutes.</p>
      <p class="small" id="pc-problem" role="alert" style="margin:0;color:var(--bad)"></p>
      <details><summary class="small muted" style="cursor:pointer">What ${esc(info.label)} provides &amp; its limits</summary>${capabilityTable(info)}</details></div>`,
    foot: '<button class="btn" data-close>Cancel</button><span class="grow"></span><button class="btn primary" id="pc-go">Continue</button>',
    onMount(el, close) {
      el.querySelector('#pc-go').addEventListener('click', async (ev) => {
        const b = ev.currentTarget; b.disabled = true;
        try {
          await api('/accounts', { method: 'POST', body: { platform: info.id, name: info.label, config: {} } });
          const { pcs } = await api('/galaxy');
          close(); rerender();
          if (pcs.some((x) => x.last_used_at)) toast(`${info.label} is connected. Your PC sends its games within ten minutes.`);
          else pcSheet(info);
        } catch (e) { b.disabled = false; el.querySelector('#pc-problem').textContent = e.message; }
      });
    },
  });
}

/** The PCs that send, in the account's own sheet: each can be disconnected, and another added. */
async function listPcs(at, info, close) {
  let now; try { now = await api('/galaxy'); } catch { at.textContent = 'The list of your PCs could not be read.'; return; }
  const pcs = now.pcs.filter((x) => x.last_used_at);
  const more = Object.entries(now.not_connected).map(([p, n]) => `<p class="small muted" style="margin:0">Your PC also has ${plural(n, `${esc(plat(p).label)} game`)}. To count ${n === 1 ? 'it' : 'them'} too, connect ${esc(plat(p).label)} under Accounts.</p>`).join('');
  at.innerHTML = `${pcs.map((x) => `<div class="row" style="gap:8px"><span class="grow"><b>${esc(x.name)}</b><br><span class="muted">Looked ${ago(x.last_used_at)}</span></span><button type="button" class="btn sm ghost danger" data-pc-off="${x.id}">Disconnect</button></div>`).join('')}
    <div><button type="button" class="btn sm" id="pc-add">${pcs.length ? 'Add another PC' : 'Set up your PC'}</button></div>${more}`;
  at.querySelector('#pc-add').addEventListener('click', () => { close(); pcSheet(info); });
  for (const b of at.querySelectorAll('[data-pc-off]')) b.addEventListener('click', async () => {
    b.disabled = true;
    try { await api(`/tokens/${b.dataset.pcOff}`, { method: 'DELETE' }); toast('Disconnected. Vestigo PC Game Tool removes itself from that PC within ten minutes.'); await listPcs(at, info, close); } catch (e) { b.disabled = false; fail(e); }
  });
}

/** `only`: the one service to connect, asked for by name (/accounts?add=steam), so there is no list to choose from. */
export async function accountModal(platforms, existing = null, label = existing?.name, linked = [], only = null) {
  // the app's sample library has no services to sign in to: say where to do it, not an empty list
  if (window.vestigoApp?.demo) {
    modal({
      title: 'This is the sample library',
      body: `<p style="margin:0">Its accounts are made up, so there is nothing to connect here. To connect Steam, Xbox, PlayStation or Nintendo, open your own library with the button at the top of the screen.</p>`,
    });
    return;
  }
  const inApp = Boolean(window.vestigoApp);
  const pick = (p) => {
    const info = platforms.find((x) => x.id === p);
    if (info.helper && !existing) return connectByPc(info, linked);
    const connect = info.group === 'stats' ? 'Connect' : 'Connect & import';
    const a = existing || { config: {}, name: info.label, enabled: true, schedule: null };
    // (a key says new-password: browsers ignore "off" there, fill in your password for this site, and Save would put it over the key)
    modal({
      title: existing ? `Edit ${esc(label)}` : `Connect ${esc(info.label)}`,
      body: `<form class="stack" id="acc-f" autocomplete="off">
        ${info.about ? `<p class="small" style="margin:0"><b>What ${BRAND.name} reads:</b> ${esc(info.about)}</p>` : `<p class="small muted" style="margin:0">${esc(info.notes)}</p>`}
        ${!existing && info.need ? `<p class="small muted" style="margin:0">You need ${esc(info.need.replace(/^(An?|Your|The|One) /, (w) => w.toLowerCase()))}${info.minutes ? `. It takes about ${info.minutes} minute${info.minutes === 1 ? '' : 's'}` : ''}.</p>` : ''}
        ${!existing && !info.push && linked.some((x) => x.platform === p) ? secondAccount(info, linked.filter((x) => x.platform === p).map((x) => x.name)) : ''}
        ${a.sign_in?.waiting ? '<p class="small">Waiting for iCloud Keychain. You can rename this account now. To change connection settings, wait for your sign-in or enter a new one below.</p>' : ''}
        <div class="field"><label for="acc-name">Display name</label><input class="input" id="acc-name" name="name" value="${esc(a.name)}"></div>
        ${info.fields.map((f, i, all) => `${f.more && f.more !== all[i - 1]?.more ? `<details class="acc-more"${a.config[f.key] ? ' open' : ''}><summary class="small" style="cursor:pointer">${esc(f.more)}</summary><div class="stack" style="margin-top:12px">` : ''}<div class="field"><label for="acc-field-${f.key}">${esc(f.label)}${f.required || (f.sign_in && !f.optional) ? '' : ' <span class="dim">(optional)</span>'}</label>
          ${f.steps?.length ? `<ol class="acc-steps">${((inApp && f.app_steps) || f.steps).map((t) => `<li>${linkify(t)}</li>`).join('')}</ol>` : ''}
          ${f.sign_in ? `<button type="button" class="btn sm" data-sign-in="${f.sign_in === true ? '' : esc(f.sign_in)}" style="justify-self:start">${icon('external')}Open ${esc(info.label)} ${f.sign_in === true ? '' : 'Parental Controls '}sign-in</button>` : ''}
          ${f.type === 'select' ? `<select class="input" id="acc-field-${f.key}" name="cfg_${f.key}">${f.options.map((o) => `<option value="${esc(o)}" ${(a.config[f.key] ?? f.options[0]) === o ? 'selected' : ''}>${esc(o[0].toUpperCase() + o.slice(1))}</option>`).join('')}</select>`
            : f.type === 'textarea' ? `<textarea class="input" id="acc-field-${f.key}" name="cfg_${f.key}" rows="4" placeholder="${esc(f.placeholder || '')}" autocomplete="off" autocapitalize="none" spellcheck="false">${esc(a.config[f.key] ?? '')}</textarea>`
            : `<input class="input" id="acc-field-${f.key}" name="cfg_${f.key}" ${f.key === 'url' ? 'data-address inputmode="url" ' : ''}type="${f.type === 'password' ? 'password' : f.type === 'number' ? 'number' : 'text'}" value="${f.type === 'password' ? '' : esc(a.config[f.key] ?? '')}" placeholder="${f.type === 'password' && a.config[f.key] ? 'Saved' : esc(f.placeholder || '')}" autocomplete="${f.type === 'password' ? 'new-password' : 'off'}" autocapitalize="none" spellcheck="false">`}
          ${f.type === 'password' && a.config[f.key] ? `<div class="help">Leave blank to keep your saved sign-in. Paste a new one to replace it${info.fields.some((x) => x.key === 'url') ? ', or type it again if you change the address' : ''}.</div>` : ''}
          ${f.help ? `<div class="help">${linkify(state.runtime === 'ios' && f.key === 'presence' ? `Checks what you are playing while ${BRAND.name} is open, so those sessions get exact start and end times.` : (inApp && f.app_help) || f.help)}</div>` : ''}${f.key === 'url' ? `<div class="help" id="acc-field-${f.key}-hint" aria-live="polite"></div>` : ''}</div>${f.more && f.more !== all[i + 1]?.more ? '</div></details>' : ''}`).join('')}
        ${info.helper ? '<div id="acc-pcs" class="stack small" aria-live="polite"></div>' : info.push ? `<div class="card small" style="padding:12px">Push totals with <code>POST /api/v1/accounts/${existing ? existing.id : ':id'}/report</code> — see the <a href="/api" data-link class="link">API page</a>.</div>` : `
        ${state.runtime === 'ios' ? '' : `<div class="setting" style="padding:0;border:0"><div><div class="t">Its own check times</div><div class="d">Check this account on a different schedule from your other accounts</div></div><label class="switch"><input type="checkbox" switch id="acc-own" ${a.schedule ? 'checked' : ''}><span></span></label></div>
        <div id="acc-sched" class="stack ${a.schedule ? '' : 'hide'}">${scheduleFields(a.schedule || state.settings || {}, 'a_')}</div>`}`}
        <div id="acc-test-r" class="small"></div>
        ${existing || info.push ? '' : `<div class="acc-next small"><b>What happens next</b><ol>
          <li>${BRAND.name} checks your details and ${info.group === 'stats' ? 'reads your numbers' : 'imports the games and playtime this platform shares'}.</li>
          <li>${whatHappens(info)[0]}</li>
          <li>${whatHappens(info)[1]}</li>
        </ol></div>`}
        <details><summary class="small muted" style="cursor:pointer">What ${esc(info.label)} provides &amp; its limits</summary>${info.about ? `<p class="small muted">${esc(info.notes)}</p>` : ''}${capabilityTable(info)}</details>
      </form>`,
      foot: `${existing ? `<button class="btn danger" id="acc-del" aria-label="Disconnect account" title="Disconnect account">${icon('trash')}</button>` : ''}<span class="grow"></span>${info.push ? '' : '<button class="btn" id="acc-test">Test</button>'}<button class="btn primary" id="acc-save">${existing ? 'Save' : connect}</button>`,
      onMount(el, close) {
        bindScheduleFields(el, 'a_');
        bindAddressHints(el, info.label);
        if (info.helper) listPcs(el.querySelector('#acc-pcs'), info, close);
        // the sign-in page opens in a new tab; the window is opened before the request so it is not blocked
        for (const b of el.querySelectorAll('[data-sign-in]')) b.addEventListener('click', async () => {
          const w = window.open('about:blank', '_blank');
          try {
            const r = await api(`/platforms/${p}/sign-in${b.dataset.signIn ? `?for=${b.dataset.signIn}` : ''}`);
            if (w) { w.opener = null; w.location.href = r.url; } else location.href = r.url;
          } catch (e) { w?.close(); fail(e); }
        });
        el.querySelector('#acc-own')?.addEventListener('change', (e) => el.querySelector('#acc-sched').classList.toggle('hide', !e.target.checked));
        const collect = () => {
          const f = el.querySelector('#acc-f');
          const config = {};
          for (const fl of info.fields) {
            const value = f[`cfg_${fl.key}`].value.trim();
            if (fl.type === 'password' && !value) continue;
            config[fl.key] = value;
          }
          const ownBox = el.querySelector('#acc-own');
          // (on the iPhone there is no per-account schedule to show: one set on a server is kept)
          const schedule = !ownBox ? (a.schedule ?? null) : ownBox.checked ? readSchedule(el, 'a_') : null;
          return { platform: p, name: f.name.value.trim() || info.label, config, schedule };
        };
        // An older or newly downloaded library may lack optional fields.
        // Sending their displayed defaults would change its saved configuration
        // while a separate Keychain item is still on its way.
        const initial = collect();
        const changes = () => {
          const next = collect();
          if (!existing) return next;
          const patch = {};
          if (next.name !== initial.name) patch.name = next.name;
          if (JSON.stringify(next.schedule) !== JSON.stringify(initial.schedule)) patch.schedule = next.schedule;
          const config = Object.fromEntries(Object.entries(next.config).filter(([k, v]) => v !== initial.config[k]));
          if (Object.keys(config).length) patch.config = config;
          return patch;
        };
        const form = el.querySelector('#acc-f');
        const save = el.querySelector('#acc-save');
        const remove = el.querySelector('#acc-del');
        const testButton = el.querySelector('#acc-test');
        const lock = on => {
          form.inert = on;
          if (remove) remove.disabled = on;
          if (testButton) testButton.disabled = on;
        };
        const review = () => {
          lock(true);
          form.inert = false;
          reviewSave(el, close, save, 'accounts');
        };
        // what the server says is wrong with one field is shown at that field, not below the whole form
        const atField = (e, more = '') => {
          const field = el.querySelector(`[name="cfg_${e.data?.details?.field}"]`);
          if (!field) return false;
          fieldProblem(form, field, `${syncMessage(e.message).replace(/[.\s]*$/, '')}.${more}`);
          return true;
        };
        const explain = e => {
          if (atField(e)) return;
          const out = el.querySelector('#acc-test-r');
          out.innerHTML = `<p role="alert" style="color:var(--bad)">${esc(e.message)}</p>`;
          if (existing && (e.status === 404 || (e.status === 409 && (e.message.includes('This account changed') || e.data?.details?.code === 'unlink_changed')))) {
            lock(true);
            form.inert = false;
            for (const field of form.querySelectorAll('input, select, button')) field.disabled = true;
            const reopen = document.createElement('button');
            reopen.className = 'btn primary';
            reopen.textContent = 'Reload accounts';
            reopen.addEventListener('click', () => { close(); rerender(); });
            save.replaceWith(reopen);
            reopen.focus({ preventScroll: true });
          }
          out.scrollIntoView({ block:'nearest' });
        };
        let revision=0;
        const visible=()=>el.isConnected && !el.closest('.closing');
        el.querySelector('#acc-f').addEventListener('input', () => {
          ++revision;
          fieldProblem(form);
          el.querySelector('#acc-test-r').replaceChildren();
          const sv=el.querySelector('#acc-save');
          if (sv.dataset.anyway) { delete sv.dataset.anyway; sv.textContent=connect; }
        });
        el.querySelector('#acc-test')?.addEventListener('click', async (ev) => {
          const ticket=revision;
          const b = ev.currentTarget; b.disabled = true; b.textContent = 'Testing…';
          const out = el.querySelector('#acc-test-r');
          try {
            const body = collect();
            if (existing && !info.fields.some(f => f.type === 'password' && body.config[f.key])) {
              out.innerHTML = '<span class="muted">To check the saved sign-in, close this window and use Sync now. To test a replacement, paste it above.</span>';
              out.scrollIntoView({ block:'nearest' });
              return;
            }
            const r = await api('/accounts/test', { method: 'POST', body: { ...body, ...(existing ? { account_id: existing.id } : {}) } });
            if (ticket!==revision || !visible()) return;
            out.innerHTML = info.group === 'stats' ? `<div class="card" style="padding:12px;border-color:var(--good)"><b style="color:var(--good)">✓ Connected</b>${r.stats ? `. Found ${plural(r.stats, 'number')} about you.` : ''}${r.warning ? `<div style="color:var(--warn)">${esc(r.warning)}</div>` : ''}</div>`
              : `<div class="card" style="padding:12px;border-color:var(--good)"><b style="color:var(--good)">✓ Connected</b> — ${plural(r.games, 'game')}, ${r.played} played, ${fmtHours(r.minutes)}h total.
              <div class="muted">${r.with_dates} of ${plural(r.games, 'title')} have play dates for dating your history${r.account_created_at ? ` · account created ${fmtDate(r.account_created_at, { year: 'numeric', month: 'short' })}` : ''}${r.presence ? ` · presence: ${esc(r.presence)}` : ''} · ${r.api_calls} API calls</div>
              ${r.sample?.length ? `<div class="muted">e.g. ${r.sample.map(esc).join(', ')}</div>` : ''}${r.warning ? `<div style="color:var(--warn)">${esc(r.warning)}</div>` : ''}</div>`;
          } catch (e) { if (ticket===revision && visible() && !atField(e)) out.innerHTML = `<div role="alert" class="card" style="padding:12px;border-color:var(--bad);color:var(--bad)">${esc(syncMessage(e.message))}</div>`; } finally { if (!form.inert && save.isConnected) b.disabled = false; b.textContent = 'Test'; }
        });
        el.querySelector('#acc-save').addEventListener('click', async (ev) => {
          // WEB-2: one request at a time (a double click or a slow network made two accounts)
          const b = ev.currentTarget;
          if (b.disabled) return;
          const ticket=++revision;
          const label = b.textContent; b.disabled = true; b.textContent = existing ? 'Saving…' : 'Connecting…';
          const valid=()=>{
            if (ticket===revision && visible()) return true;
            b.disabled=false;
            b.textContent=existing ? 'Save' : connect;
            return false;
          };
          const body = changes();
          try {
            if (existing) {
              lock(true);
              const result = await api(accountPath(existing), { method: 'PATCH', body });
              if (result?.id !== existing.id || result.platform !== p) return review();
              toast(result.last_status === 'pending' ? pendingSignIn(result) : 'Account saved');
            } else {
              // WEB-7: wrong details are caught before the account is made, and the sheet keeps what you typed.
              // (Not for a sign-in link: a one-time code would be spent by the check. Connect anyway skips it.)
              if (!info.push && !info.fields.some((f) => f.sign_in) && !b.dataset.anyway) {
                const out = el.querySelector('#acc-test-r');
                try { await api('/accounts/test', { method: 'POST', body }); } catch (e) {
                  if (!valid()) return;
                  if (atField(e, ' Nothing was saved.')) {
                    b.disabled = false;
                    b.textContent = connect;
                    return;
                  }
                  const outage=e.status===502 || e.status===503 || e.status===504;
                  out.innerHTML = `<div class="card" role="alert" style="padding:12px;border-color:var(--bad)"><b style="color:var(--bad)">Not connected yet.</b> ${esc(syncMessage(e.message))}<div class="muted">${outage ? 'If '+esc(info.label)+' is down, Connect anyway saves this account and retries later.' : 'Check the details above and try again. Nothing was saved.'}</div></div>`;
                  out.scrollIntoView?.({ block: 'nearest' });
                  if (outage) b.dataset.anyway = '1';
                  b.disabled = false;
                  b.textContent = outage ? 'Connect anyway' : connect;
                  return;
                }
              }
              if (!valid()) return;
              lock(true);
              const since = Date.now();
              const created = await api('/accounts', { method: 'POST', body });
              if (!(created?.id > 0) || created.platform !== p) return review();
              toast(info.push ? 'Account created · waiting for the first report' : info.fields.some((f) => f.sign_in) ? 'Saved — checking the sign-in and importing your library…' : info.group === 'stats' ? 'Connected. Reading your numbers…' : 'Connected — importing your library…');
              if (!info.push) {
                syncStarted(created.id, since);
                setTimeout(() => watchSync(), 1000);
              }
            }
            close(); rerender();
          } catch (e) {
            if (uncertainSave(e)) return review();
            lock(false);
            b.disabled = false;
            b.textContent = label;
            explain(e);
          }
        });
        el.querySelector('#acc-del')?.addEventListener('click', async () => {
          // Counted play includes hidden titles. Excluded copies are removed
          // too, even when this account contributes zero minutes to the total.
          const time = [
            a.minutes && `${exactPlaytime(a.minutes)} counted in your totals`,
            a.excluded_minutes == null ? 'any excluded playtime' :
              a.excluded_minutes && `${exactPlaytime(a.excluded_minutes)} excluded from totals`,
          ].filter(Boolean).join(' and ');
          const hidden = a.hidden_games ? ` This account includes ${plural(a.hidden_games,'hidden game')}.` : '';
          const pause = !a.push && a.enabled ? ' To stop automatic checks and keep everything, cancel and choose Pause.' : '';
          const message = info.group === 'stats' ? `<strong>Unlink <bdi>${esc(label)}</bdi>?</strong><br><br>Its numbers leave your game pages. Your games, hours and history stay. Connect it again to bring the numbers back.`
            : `<strong>Disconnect <bdi>${esc(label)}</bdi>?</strong> This cannot be undone.${hidden}<br><br>` +
            `This removes ${time ? `<strong>${time}</strong>, plus ` : ''}this account’s sessions, session notes and achievements. Reconnecting may only restore totals.${pause}<br><br>` +
            'Your other accounts and manual plays stay. Games with your own status, dates, rating, game notes, favorite, custom name or chosen IGDB match stay too.';
          if (!(await confirmBox(message, { ok: 'Disconnect & delete', danger: true, title: 'Disconnect account?' }))) return;
          ++revision;
          el.inert=true;
          try {
            const result=await api(accountPath(existing,true), { method: 'DELETE' });
            if (!result?.ok) { el.inert=false; return review(); }
            const {kept_games}=result;
            close();
            toast('Account removed'+(kept_games ? ' · Kept '+plural(kept_games,'game')+' with your changes' : ''));
            rerender();
          } catch (e) {
            el.inert=false;
            if (uncertainSave(e)) return review();
            explain(e);
          }
        });
      },
    });
  };
  if (existing) return pick(existing.platform);
  if (platforms.some((p) => p.id === only)) return pick(only);
  modal({
    title: 'Connect an account',
    body: `<p class="small muted" style="margin:0 0 12px">${BRAND.name} reads your play with sign-ins you make yourself. They stay with your library and are only used to read your own play. Connect as many as you like, also two or more of the same service.</p>
      <div class="plat-pick">${pickGroups(platforms.filter((p) => !p.push || p.helper), linked)}</div>
      ${state.runtime === 'ios' ? '<p class="small muted" style="margin:14px 0 0">Something else? Add games and play by hand, or bring them in from a file under Settings › Import.</p>' : platforms.filter((p) => p.push && !p.helper).map((p) => `<p class="small muted" style="margin:14px 0 0">Something else? <button class="link" data-p="${p.id}">Use a Custom account</button> and send totals from a script or tool, or add games and play by hand.</p>`).join('')}`,
    onMount(el, close) { el.querySelectorAll('[data-p]').forEach((b) => b.addEventListener('click', () => { close(); pick(b.dataset.p); })); },
  });
}

/** The schedule as a sentence: "Checks every account daily at 4:00 AM", "Checks only when you ask". */
export function scheduleWords(label) {
  if (!label) return '';
  // on the iPhone a schedule is a wish: iOS decides when the app may check in the background
  if (state.runtime === 'ios') return /^Manual/.test(clockWords(label)) ? 'Checks your accounts only when you ask' : 'Checks while the app is open, and in the background when iOS allows';
  label = clockWords(label);
  if (/^Manual/.test(label)) return 'Checks your accounts only when you ask';
  return `Checks every account ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
}

/** One account's schedule on its card. The iPhone keeps no clock: "Daily at 4:00 AM" never came true there. */
const cardSchedule = (a) => {
  const label = clockWords(a.schedule_label);
  return state.runtime === 'ios' && !/^Manual/.test(label) ? 'Checks while the app is open' : label;
};

/** The header line when accounts are paused: a schedule that checks nothing is not stated as if it ran. */
function pausedWords(accs) {
  const off = accs.filter((a) => !a.enabled && !a.push).length;
  if (state.runtime === 'ios') {
    const enabled = accs.filter(a=>a.enabled && !a.push);
    const manual = enabled.filter(a=>/^Manual/.test(clockWords(a.schedule_label || ''))).length;
    const paused = off ? ' · ' + off + ' paused' : '';
    if (manual && manual===enabled.length) return 'Manual only · Tap Sync now to check an account'+paused;
    if (manual) return 'Some accounts check automatically. Tap Sync now for manual accounts'+paused;
    if (enabled.length) return 'Checks while the app is open, and in the background when iOS allows'+paused;
  }
  if (!off) return '';
  if (off === accs.length) return off === 1 ? 'Paused: automatic checks are off until you resume it' : `All ${off} accounts are paused: automatic checks are off until you resume one`;
  return `${clockWords(scheduleWords(state.settings?.schedule_label))}, except ${off} paused`;
}

export function pendingSignIn(a) {
  if (!a.enabled) return 'Sign-in saved. Resume this account to check it.';
  return a.schedule_label === 'Manual only'
    ? 'Sign-in saved. Tap Sync now to check it.'
    : 'Sign-in saved. Vestigo will check it on the next sync.';
}

function accountBadge(a) {
  if (a.syncing) return '<span class="badge accent pulse">Syncing</span>';
  if (!a.enabled) return '<span class="badge">Paused</span>';
  if (a.sign_in?.waiting) return '<span class="badge accent">Waiting for Keychain</span>';
  if (a.last_status === 'pending') return '<span class="badge accent">Not checked yet</span>';
  if (a.last_status === 'error') return '<span class="badge bad">Error</span>';
  if (a.last_status === 'warning') {
    if (importing(a.last_error) != null) return '<span class="badge accent">Import pending</span>';
    return '<span class="badge warn">Warning</span>';
  }
  return a.last_sync_at ? '<span class="badge good">OK</span>' : '<span class="badge">New</span>';
}

/** One account connected twice: one is kept, with every game either had, each hour counted once. */
function joinSheet(g, labels) {
  const call = fixCall(`/accounts/fold-duplicates?keep=${g.keep}`);
  fixSheet({
    title: 'Join these accounts?',
    lead: `“${esc(labels.get(g.keep))}” stays, with every game either of them has. A game both have is counted once.`,
    choices: [{ id: 'join', label: 'Join them', cta: 'Join accounts', request: async (dry) => (await call(dry)).folds[0] }],
  });
}

export async function accounts(view, stale) {
  const [accs, platforms, twice, historyRows] = await Promise.all([
    api('/accounts'), api('/platforms'), api('/accounts/duplicates').then((r) => r.groups, () => []), api('/syncs?limit=40', { opening: state.runtime === 'ios' }).catch(() => null),
  ]);
  const syncs = Array.isArray(historyRows) ? historyRows : [];
  // a check that found nothing (no new play, game or error) folds away: the ones with news stay in view
  const quiet = (s) => s.status === 'ok' && !s.sessions_created && !s.games_new && !s.minutes_added && !s.baseline_minutes && !s.initial && !s.error;
  const nQuiet = syncs.filter(quiet).length;
  if (stale()) return;
  const labels = accountLabels(accs);
  const statsOnly = (a) => platforms.some((p) => p.id === a.platform && p.group === 'stats');
  const scheduled = accs.filter(a => !a.push);
  const canSyncAll = scheduled.some(a => a.enabled);
  const mixed = scheduled.length && scheduled.length < accs.length;
  const checks = pausedWords(scheduled) || clockWords(scheduleWords(state.settings?.schedule_label));
  const schedule = accs.length && !scheduled.length
    ? accs.every((a) => a.helper) ? 'Your PC sends your hours here every ten minutes while it is on.' : (accs.length === 1 ? 'Your tracker sends reports here.' : 'Your trackers send reports here.') + ' There’s no scheduled import.'
    : `${!accs.length ? 'After you connect · ' : ''}${esc(mixed ? checks.replace('Checks every account','Checks linked platforms') : checks)}${mixed ? ' · Trackers send their own reports' : ''} · <a href="/settings#schedule" data-link class="link">Change schedule</a>`;
  view.innerHTML = `
    <div class="page-h"><div><h1>Accounts</h1><p>${schedule}</p></div>
      <div class="row">${canSyncAll ? `<button class="btn" data-action="sync-all">${icon('sync')}<span class="lbl">Sync all</span></button>` : ''}<button class="btn primary" id="acc-add">${icon('plus')}Connect</button></div></div>
    ${Array.isArray(historyRows) ? '' : '<p role="alert">Sync history is unavailable. <button id="retry-sync-history" class="btn sm">Try again</button></p>'}
    ${state.runtime === 'ios' && !window.vestigoApp?.demo && accs.some(a => a.enabled && !a.push) ? `<details class="card phone-sync-help" style="margin-bottom:14px"><summary style="cursor:pointer;font-weight:650;padding:10px 0">Will my play count if I close ${BRAND.name}?</summary>
      <p>Your saved games stay on this ${DEVICE}. If a service keeps a playtime total, ${BRAND.name} can catch up at the next sync. The exact times of separate sessions may be missing.</p>
      <p>iOS decides when to check in the background. If you swipe ${BRAND.name} away, open it again to resume checks. Tap <b>Sync now</b> below to check an account right away.</p></details>` : ''}
    ${accs.some(a => labels.get(a.id) !== a.name) ? '<p class="small muted">Use Games to check which library belongs to each account. Choose Edit to give it a name you’ll recognize.</p>' : ''}
    ${twice.map((g) => `<div class="card row wrap acc-twice" style="margin-bottom:14px"><div class="grow"><b>${esc(plat(g.platform).label)} account connected ${g.twins.length === 1 ? 'twice' : `${g.twins.length + 1} times`}</b><div class="small">${[g.keep, ...g.twins].map((id) => `“${esc(labels.get(id))}”`).join(' and ')} are the same account, so its hours count more than once.</div></div><button class="btn primary" data-join="${g.keep}">Join them…</button></div>`).join('')}
    ${accs.length ? `<div class="grid grid-2">${accs.map((a) => `<div class="card acct">
      <div class="row">${platIcon(a.platform, 44)}
        <div class="grow"><h2>${esc(labels.get(a.id))}</h2><div class="small muted">${esc(plat(a.platform).label)} · ${a.helper ? 'From your PC' : a.push ? 'API push' : !a.enabled ? 'Automatic checks paused' : esc(cardSchedule(a))}${a.schedule && a.enabled && state.runtime !== 'ios' ? ' <span class="badge">custom</span>' : ''}</div>${a.profile && !a.name.includes(a.profile.name) && accs.some((x) => x.platform === a.platform && x.id !== a.id) ? `<div class="small muted">Signed in as ${esc(a.profile.name)}</div>` : ''}</div>
        ${accountBadge(a)}</div>
      ${a.enabled && a.sign_in?.waiting ? '<div class="small">Your library is here. This sign-in is still coming from iCloud Keychain. Tap <b>Sync now</b> to check again, or edit this account to sign in here.</div>' : ''}
      ${!a.syncing && a.last_status === 'pending' ? `<div class="small muted">${esc(pendingSignIn(a))}</div>` : ''}
      ${a.last_error && (a.enabled || state.runtime !== 'ios') ? `<div class="small" style="color:${a.last_status === 'error' ? 'var(--bad)' : importing(a.last_error) != null ? 'var(--muted)' : 'var(--warn)'}">${esc(syncMessage(a.last_error, a))}</div>` : ''}
      ${(() => {
        const n = signInNote(a);
        if (!n) return '';
        // a turned-down sign-in: the error above already says what happened, the button is the fix
        const said = a.sign_in?.problem && a.last_error;
        return `<div class="small row wrap acct-signin" style="gap:8px;color:var(--${n.level === 'bad' ? 'bad' : 'warn'})">${said ? '<span class="grow"></span>' : `<span class="grow">${esc(n.text)}.</span>`}<button class="btn sm primary" data-edit="${a.id}">${icon('key')}${esc(n.act)}</button></div>`;
      })()}
      ${a.helper && a.enabled && !a.last_sync_at ? `<div class="small row wrap" style="gap:8px"><span class="grow">Nothing has come from your PC yet.</span><button class="btn sm primary" data-pc="${esc(a.platform)}">Set up your PC</button></div>` : ''}
      ${a.helper && !a.enabled ? '<p class="small muted">Paused. Choose Resume, and your PC brings the latest hours within ten minutes.</p>' : a.push && !a.enabled ? '<p class="small muted">Reports are paused. Choose Resume, then send the latest totals from your tracker. Reports sent while paused aren’t saved.</p>' : ''}
      ${a.enabled && a.history_model && !statsOnly(a) ? `<div class="small muted" title="${esc(`How ${plat(a.platform).label} reports history: totals update ${a.history_model.update} · last played = ${a.history_model.last_played}${a.history_model.counters.length ? ` · ${a.history_model.counters.join(', ')}` : ''}`)}">${esc(a.history_model.plain || `Hours update ${a.history_model.update}`)}.</div>` : ''}
      ${a.enabled && !a.push && a.presence ? `<div class="small muted row" style="gap:6px">${a.presence.enabled ? (a.presence.error ? `<span style="color:var(--warn)">Presence: ${esc(syncMessage(a.presence.error))}</span>` : `<span class="live-dot" style="animation:none;background:${a.presence.last_poll ? 'var(--good)' : 'var(--dim)'}"></span>${state.runtime === 'ios' ? 'Live while open' : 'Live presence every ' + (Math.round(a.presence.interval_sec / 60) || 1) + ' min'}${a.presence.last_poll ? ` · checked ${ago(a.presence.last_poll)}` : ''}`) : 'Live presence off'}</div>` : ''}
      ${a.enabled && a.achievements_private ? '<div class="small" style="color:var(--warn)">Steam keeps your achievements private. In Steam, open Edit Profile, then Privacy Settings, and set “Game details” to Public. They are read at the next sync.</div>' : ''}
      ${a.hourly_limit ? `<div class="small muted">API this hour: ${a.api_usage_hour.calls}/${a.hourly_limit}<div class="meter" style="margin-top:4px"><i class="${a.api_usage_hour.calls > a.hourly_limit * 0.8 ? 'hot' : ''}" style="width:${Math.min(100, (a.api_usage_hour.calls / a.hourly_limit) * 100)}%"></i></div></div>` : ''}
      ${statsOnly(a) ? `<p class="small muted">${a.last_sync_at ? `Read ${ago(a.last_sync_at)}${a.next_sync_at && a.enabled ? `, next ${ago(a.next_sync_at)}` : ''}. ` : ''}Its numbers are on the game’s page and its series page. It adds no hours.</p>` : `<div class="meta"><div><b>${(a.title_count ?? a.games ?? 0).toLocaleString()}</b><span>${(a.title_count ?? a.games) === 1 ? 'game' : 'games'}</span></div><div><b>${fmtMin(a.minutes ?? 0, {precise:true})}</b><span>lifetime</span></div><div><b>${a.last_sync_at ? ago(a.last_sync_at) : 'never'}</b><span>${a.helper ? 'PC looked' : a.push ? 'last report' : state.runtime === 'ios' ? 'last sync' : a.next_sync_at && a.enabled ? `next ${ago(a.next_sync_at)}` : 'last sync'}</span></div></div>`}
      ${a.hidden_games || a.excluded_minutes ? `<p class="small muted">${[a.hidden_games && plural(a.hidden_games,'hidden game'), a.excluded_minutes && `${fmtMin(a.excluded_minutes,{precise:true})} excluded from totals`].filter(Boolean).join(' · ')}</p>` : ''}
      ${a.push && !a.helper && a.enabled ? '<div class="small muted">Pause stops incoming reports and live updates. Your saved games stay.</div>' : ''}
      <div class="row wrap acct-acts">
        ${a.push ? '' : `<button class="btn sm${a.syncing ? ' loading' : ''}" data-sync="${a.id}" ${a.syncing ? 'disabled' : ''}>${icon('sync')}<span class="lbl" data-idle="Sync now">${a.syncing ? 'Syncing…' : 'Sync now'}</span></button>`}
        <button class="btn sm ghost" data-edit="${a.id}">${icon('edit')}Edit</button>
        <button class="btn sm ghost" data-toggle="${a.id}">${icon(a.enabled ? 'pause' : 'play')}${a.enabled ? 'Pause' : 'Resume'}</button>
        ${statsOnly(a) ? '' : `<a class="btn sm ghost" href="/library?account_id=${a.id}&amp;played=" data-link>${icon('library')}Games</a>`}
      </div></div>`).join('')}</div>`
    : `<div class="card">${emptyState('accounts', 'No accounts yet', 'Connect Steam, Xbox, PlayStation, Nintendo or another service you play on. The first sync imports your library and existing playtime as history; later syncs turn new playtime into sessions.', `<button class="btn primary" id="acc-add2">${icon('plus')}Connect an account</button>`)}</div>`}
    <a href="/settings#import-gog" data-link class="btn" style="margin-top:16px">${icon('upload')}Import GOG games from a file</a>
    <details class="card plat-reports" style="margin-top:16px"><summary style="cursor:pointer"><h2 style="display:inline">What each platform reports</h2> <span class="small muted plat-how">and how ${BRAND.name} uses it</span></summary>
      <div class="grid grid-2" style="margin-top:14px">${platforms.map((p) => `<div><div class="row" style="margin-bottom:6px"><span class="dot" style="background:${plat(p.id).color};width:10px;height:10px"></span><h3>${esc(p.label)}</h3></div><p class="small muted" style="margin:0 0 6px">${esc(p.notes)}</p>${p.history_model && p.group !== 'stats' ? `<div class="small" style="margin-bottom:6px"><b>Reporting model:</b> totals update ${esc(p.history_model.update)}; last played = ${esc(p.history_model.last_played)}${p.history_model.counters.length ? `; extra counters: ${esc(p.history_model.counters.join(', '))}` : ''}${p.history_model.grouping ? `; versions grouped by ${esc(p.history_model.grouping)}` : ''}</div>` : ''}${capabilityTable(p)}</div>`).join('')}</div>
    </details>
    <div class="card${syncs.length ? '' : ' hide'}" style="margin-top:16px"><div class="card-h"><h2>Sync history</h2></div>
      <div class="scroll-x"><table class="tbl stack sh-tbl${nQuiet && nQuiet < syncs.length ? '' : ' all'}"><thead><tr><th>When</th><th>Account</th><th>Result</th><th>Games</th><th>Sessions</th><th>Played</th><th>History</th></tr></thead><tbody>
      ${syncs.map((s) => `<tr class="${[quiet(s) && 'sh-q', s.status === 'ok' && !s.error && 'sh-ok', !s.sessions_created && 'sh-none', !s.baseline_minutes && 'sh-nohist'].filter(Boolean).join(' ')}"><td class="nowrap">${fmtDate(s.started_at)} ${fmtTime(s.started_at)}<div class="tiny dim">${esc(s.trigger)}${s.initial ? ' · initial import' : ''}</div></td>
        <td class="nowrap">${platDot(s.platform || 'custom')} ${esc(labels.get(s.account_id) || s.account_name || '—')}</td>
        <td>${s.status === 'ok' ? '<span class="badge good">ok</span>' : s.status === 'running' ? '<span class="badge accent pulse">running</span>' : s.status === 'warning' && importing(s.error) != null ? '<span class="badge accent">partial</span>' : `<span class="badge ${s.status === 'warning' ? 'warn' : 'bad'}">${esc(s.status)}</span>`}${s.error ? `<div class="tiny muted" style="max-width:260px">${esc(syncMessage(s.error))}</div>` : ''}</td>
        <td>${s.games_seen}${s.games_new ? ` <span class="tiny muted">(+${s.games_new})</span>` : ''}${s.details?.api ? `<div class="tiny dim">${plural(s.details.api.calls, 'call')}${s.details.api.rate_limited ? ` · ${s.details.api.rate_limited} rate-limited` : ''} · ${((s.duration_ms || 0) / 1000).toFixed(1)}s</div>` : ''}</td><td>${s.sessions_created ? `<a href="/sessions" data-link class="link">${s.sessions_created}<span class="sh-u">${s.sessions_created === 1 ? ' session' : ' sessions'}</span></a>` : 0}</td><td>${fmtMin(s.minutes_added)}</td><td class="muted">${s.baseline_minutes ? `${fmtMin(s.baseline_minutes, { short: true })}<span class="sh-u"> from before tracking</span>` : '—'}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No syncs yet.</td></tr>'}
      </tbody></table></div>
      ${nQuiet && nQuiet < syncs.length ? `<button type="button" class="btn sm ghost" id="sh-more" aria-expanded="false" style="margin-top:8px">${plural(nQuiet, 'check')} found nothing new · Show</button>` : ''}</div>`;
  $('#retry-sync-history')?.addEventListener('click', () => rerender());
  $('#sh-more')?.addEventListener('click', (e) => {
    const t = view.querySelector('.sh-tbl');
    const all = t.classList.toggle('all');
    e.currentTarget.setAttribute('aria-expanded', String(all));
    e.currentTarget.textContent = all ? 'Show only syncs with news' : `${plural(nQuiet, 'check')} found nothing new · Show`;
  });
  $('#acc-add')?.addEventListener('click', () => accountModal(platforms, null, undefined, accs));
  $('#acc-add2')?.addEventListener('click', () => accountModal(platforms, null, undefined, accs));
  const add = new URLSearchParams(location.search).get('add');
  if (add) { history.replaceState(history.state, '', '/accounts'); accountModal(platforms, null, undefined, accs, add); }
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-sync],[data-edit],[data-toggle],[data-join],[data-pc]');
    if (!b) return;
    if (b.dataset.join) return joinSheet(twice.find((g) => g.keep === Number(b.dataset.join)), labels);
    try {
      if (b.dataset.sync) {
        if (b.disabled) return;
        const since = Date.now();
        b.disabled = true;
        busy(b, true);
        try {
          await api(`/accounts/${b.dataset.sync}/sync`, { method: 'POST' });
          toast('Sync started');
          syncStarted(b.dataset.sync, since);
          setTimeout(() => watchSync(), 500);
        } catch (err) {
          b.disabled = false;
          busy(b, false);
          throw err;
        }
      }
      if (b.dataset.pc) { pcSheet(platforms.find((p) => p.id === b.dataset.pc)); return; }
      if (b.dataset.edit) accountModal(platforms, accs.find((a) => a.id === Number(b.dataset.edit)), labels.get(Number(b.dataset.edit)));
      if (b.dataset.toggle) {
        const a = accs.find((x) => x.id === Number(b.dataset.toggle));
        const set = (account, enabled) => api(accountPath(account), { method: 'PATCH', body: { enabled } });
        const changed = await set(a, !a.enabled);
        undoToast(`${labels.get(a.id)} ${a.enabled ? 'paused' : 'resumed'}`, () => set(changed, a.enabled), rerender);
        rerender();
      }
    } catch (err) { fail(err); }
  });
}
