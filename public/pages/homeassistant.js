// Settings › Home Assistant: connect it with a code, say what it may do, and answer which game a
// console play was. On the iPhone there is no server to pair with: only the private link is offered.
import { $, esc, ago, icon, api, toast, fail, modal, confirmBox, fieldProblem, fmtDate, fmtMin, plural, rerender, state } from '../app.js';
import { BRAND } from '../brand.js';
import { card } from './reporting.js';
import { gamePicker } from './shared.js';

const HACS = 'https://my.home-assistant.io/redirect/hacs_repository/?owner=cmgfender&repository=vestigo-homeassistant&category=integration'; // its listing in the store, opened in their own Home Assistant
const NOT_HEARD = 30 * 60_000; // the integration reads the server every few minutes

const heard = (home) => Math.max(0, ...home.keys.map((k) => k.last_used_at || 0));
const quiet = (home) => home.keys.length > 0 && Date.now() - Math.max(heard(home), ...home.keys.map((k) => k.created_at)) > NOT_HEARD;
const delayed = (home) => home.report?.on && home.report.last?.ok === false;
const issue = (home) => quiet(home) ? 'Not reached' : delayed(home) ? 'Updates delayed' : '';

const connection = (home) => issue(home) || (home.keys.length && !heard(home) ? 'Code accepted' : 'Connected');

/** What Settings' own list says on the right. */
export function homeValue(home) {
  if (!home) return '';
  if (home.plays.length) return `<span class="set-val warn">${plural(home.plays.length, 'question')}</span>`;
  if (issue(home)) return `<span class="set-val warn">${issue(home)}</span>`;
  return home.keys.length || home.report?.on ? connection(home) : 'Off';
}

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function question(p) {
  const overnight = new Date(p.start).toDateString() !== new Date(p.end).toDateString();
  const until = (overnight ? fmtDate(Date.parse(p.end)) + ', ' : '') + clock(p.end);
  return `<div class="item ha-play" data-play="${esc(p.id)}"><div class="grow"><div class="ttl">What did you play on ${esc(p.console || p.name)}?</div>
    <div class="sub">${fmtDate(Date.parse(p.start))}, ${clock(p.start)} to ${until} · ${fmtMin(p.minutes, { precise: true })}</div>
    <div class="row wrap" style="margin-top:8px">${p.games.map((g) => `<button type="button" class="btn sm" data-ha-game="${g.game_id}">${esc(g.title)}</button>`).join('')}<button type="button" class="btn sm" data-ha-other>${p.games.length ? 'Another game' : 'Choose the game'}</button><button type="button" class="btn sm ghost" data-ha-none>Not a game</button></div></div></div>`;
}

function questions(home) {
  return home.plays.length ? `<h3 class="ha-h">Which game was it?</h3><p class="small muted" style="margin:0">A console was on that no linked account reports. Nothing is counted until you answer.</p><div class="list">${home.plays.map(question).join('')}</div>` : '';
}

const allow = (on, attr) => `<div class="setting"><div><div class="t">Let Home Assistant make changes</div><div class="d">Start and stop the timer, log play, and set a status or rating. You can undo logged play in ${BRAND.name}.</div></div><label class="switch"><input type="checkbox" switch ${attr} ${on ? 'checked' : ''} aria-label="Let Home Assistant make changes"><span></span></label></div>`;

function connected(home) {
  const at = heard(home);
  const line = quiet(home) ? `<span style="color:var(--bad-ink)">${at ? `Last heard from ${ago(at)}.` : 'Home Assistant hasn’t checked in yet.'}</span> Check that Home Assistant is running and that the Vestigo integration there shows no error.`
    : at ? `Last heard from ${ago(at)}.` : 'Return to Home Assistant to finish setup. Then check the connection here.';
  return `<p style="margin:0" data-ha-line>${line}</p>
    ${!at || quiet(home) ? '<button type="button" class="btn sm" data-ha-check>Check connection</button>' : ''}
    ${delayed(home) ? `<div class="small" role="status"><p>The last live update failed ${ago(home.report.last.at)}. Check that Home Assistant is running and can receive updates from this server.</p><button type="button" class="btn sm" data-ha-retry>Retry live update</button></div>` : ''}
    ${home.keys.length > 1 ? `<p class="small muted">${home.keys.length} connections share this permission. Disconnect removes all of them.</p>` : ''}
    <div style="margin-top:12px">${allow(home.changes, 'data-ha-changes')}</div>
    <div class="row wrap" style="margin-top:12px"><button type="button" class="btn ghost danger" data-ha-off>Disconnect</button></div>`;
}

function connect(paired = false) {
  return `<ol class="ha-steps">
      <li>In Home Assistant, open HACS and search for ${BRAND.name}, or <a class="link" href="${esc(HACS)}" target="_blank" rel="noopener">open its store listing</a>. Choose Download, then restart Home Assistant.</li>
      <li>Under Settings › Devices &amp; services, add ${BRAND.name}. It usually finds this server on its own.</li>
      <li>Enter the six letters from Home Assistant below.</li>
    </ol>
    <form class="stack" data-ha-pair autocomplete="off">
      <div class="field"><label for="ha-code">Code</label><input class="input mono" id="ha-code" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="18" placeholder="KXMRTA"></div>
      ${paired ? '<p class="small muted">The new connection shares the permission above. Only the last connection to register for live updates receives them.</p>' : allow(false, 'id="ha-allow"')}
      <div class="row wrap"><button class="btn primary">${icon('check')}Connect</button></div>
    </form>`;
}

export function homePane(home) {
  const onDevice = state.runtime === 'ios';
  const paired = !!home?.keys.length;
  const link = home?.report && !paired ? home.report : null; // (a paired one gives its own link)
  return `<div class="card set-pane" id="homeassistant"><div class="card-h"><h2>Home Assistant</h2>${paired ? `<span class="badge ${issue(home) ? 'bad' : heard(home) ? 'good' : ''}">${connection(home)}</span>` : ''}</div>
    <p class="small muted" style="margin-top:-6px">${onDevice ? `See what you are playing and your hours in Home Assistant, and use them in automations. Sent while the app is open. To let Home Assistant start the timer or log play too, use a ${BRAND.name} server.` : 'See what you are playing in Home Assistant, dim the lights when a game starts, start the timer from a button, and ask about your hours by voice.'}</p>
    ${home ? questions(home) : '<p class="small muted">This could not be read. Reload the page to try again.</p>'}
    ${paired ? connected(home) : ''}
    ${!home || onDevice ? '' : paired || link?.configured ? `<details style="margin-top:16px"><summary class="link" style="cursor:pointer">${paired ? 'Pair another connection' : 'Connect with a code'}</summary>
      ${link?.configured ? '<p class="small muted">When the integration registers for live updates, it replaces your private link.</p>' : ''}${connect(paired)}</details>` : connect()}
    ${link ? `<div class="ha-link" data-rep-list>${card(link, onDevice || link.configured ? {} : { name: 'Connect with a private link instead', about: 'When Home Assistant cannot reach this server, but this server can reach Home Assistant. It then only shows, and cannot make changes.' })}</div>` : ''}</div>`;
}

export function bindHome(home, stale) {
  const box = $('#homeassistant');
  if (!box || !home) return;
  const answer = async (id, game, anyway) => {
    try {
      const r = await api(`/homeassistant/plays/${encodeURIComponent(id)}`, { method: 'POST', body: { game_id: game, anyway } });
      toast(`Added to ${r.session.title}`);
      if (!stale()) rerender();
    } catch (err) {
      if (err.data?.details?.code === 'already_counted' && await confirmBox(`${esc(err.message)} Add this play as well?`, { ok: 'Add it', title: 'Already counted' })) return answer(id, game, true);
      if (err.data?.details?.code !== 'already_counted') fail(err);
    }
  };
  box.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-ha-pair]');
    if (!f) return;
    e.preventDefault();
    const code = $('#ha-code', f);
    const letters = code.value.replace(/[\s-]/g, '').toUpperCase();
    if (!/^[A-Z]{6}$/.test(letters)) return fieldProblem(f, code, 'Type the six letters Home Assistant shows.');
    const changes = $('#ha-allow', f)?.checked;
    try {
      const r = await api('/pair/approve', { method: 'POST', body: { code: letters, for: 'homeassistant', changes } });
      toast(`Code accepted for ${r.name}`);
      if (!stale()) rerender();
    } catch (err) { if (err.status === 400 || err.status === 404) fieldProblem(f, code, err.message); else fail(err); }
  });
  box.addEventListener('change', async (e) => {
    const el = e.target.closest('[data-ha-changes]');
    if (!el) return;
    el.disabled = true;
    try { await api('/homeassistant', { method: 'PUT', body: { changes: el.checked } }); toast(el.checked ? 'Home Assistant can make changes' : 'Home Assistant can only look'); } catch (err) { el.checked = !el.checked; fail(err); }
    el.disabled = false;
  });
  box.addEventListener('click', async (e) => {
    const play = e.target.closest('[data-play]')?.dataset.play;
    const b = e.target.closest('button');
    if (!b) return;
    if ('haCheck' in b.dataset) return rerender();
    if ('haRetry' in b.dataset) {
      b.disabled = true;
      try {
        await api('/reporting/homeassistant/send?all=true', { method: 'POST' });
        if (!stale()) rerender();
      } catch (err) { fail(err); } finally { b.disabled = false; }
      return;
    }
    if (b.dataset.haGame) return answer(play, Number(b.dataset.haGame));
    if ('haNone' in b.dataset) {
      try { await api(`/homeassistant/plays/${encodeURIComponent(play)}`, { method: 'DELETE' }); if (!stale()) rerender(); } catch (err) { fail(err); }
    } else if ('haOther' in b.dataset) {
      let picked = null;
      modal({
        title: 'Which game was it?',
        body: '<div class="field"><label for="ha-pick">Game</label><input class="input" id="ha-pick" autocomplete="off" placeholder="Search your library"></div>',
        foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="ha-pick-go" disabled>Add the play</button>',
        onMount(el, close) {
          const go = el.querySelector('#ha-pick-go');
          gamePicker(el.querySelector('#ha-pick'), (g) => { picked = g; go.disabled = !g; });
          go.addEventListener('click', () => { if (picked) { close(); answer(play, picked.id); } });
          el.querySelector('#ha-pick').focus();
        },
      });
    } else if ('haOff' in b.dataset) {
      if (!(await confirmBox(`Home Assistant stops hearing from ${BRAND.name}, and all its connections stop working.${home.plays.length ? ' Unanswered console plays will be removed.' : ''} Your saved games and hours stay as they are.`, { ok: 'Disconnect', danger: true, title: 'Disconnect Home Assistant?' }))) return;
      try { await api('/homeassistant', { method: 'DELETE' }); if (!stale()) rerender(); } catch (err) { fail(err); }
    }
  });
}
