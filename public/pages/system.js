import { $, $$, esc, ago, fmtDate, fmtTime, platDot, icon, api, toast, fail, confirmBox, rerender, state, plural, CONTACT } from '../app.js';

/** A message as text: an error that quoted a server's HTML page ("<HTML><HEAD>… &#58;&#47;…") without its tags and entities. */
function plainText(m) {
  const s = String(m ?? '');
  if (!/<[a-z!/][^>]*>|&#?\w+;/i.test(s)) return s;
  return new DOMParser().parseFromString(s.replace(/<(?:script|style)[\s\S]*?<\/(?:script|style)>/gi, ' '), 'text/html').body.textContent.replace(/\s+/g, ' ').trim();
}
import { arrow, kpi } from './shared.js';
import { BRAND } from '../brand.js';
import { DEVICE } from '../device.js';

// =====================================================================
// API docs
// =====================================================================
export async function apidocs(view, stale) {
  const res = await fetch('/api/openapi.json');
  const spec = await res.json();
  if (stale()) return;
  const origin = location.origin;
  const groups = {};
  for (const [p, ops] of Object.entries(spec.paths)) for (const [m, op] of Object.entries(ops)) (groups[op.tags[0]] ||= []).push({ p, m, op });
  view.innerHTML = `
    <div class="page-h"><div><h1>API</h1><p>Everything in the UI is available over a JSON REST API. <a href="/api/openapi.json" target="_blank" rel="noopener" class="link">OpenAPI spec${icon('external', 'ic-inline')}<span class="vh"> (opens in a new tab)</span></a></p></div></div>
    <div class="grid grid-2 api-docs">
      <div class="card"><h2>Authentication</h2><p class="small muted">Create a token under Settings › API tokens and send it as a header (or <code>?api_key=</code> for simple widgets). Without a UI password the API is open on your LAN.</p>
        <pre class="code">curl -H "Authorization: Bearer vg_…" ${esc(origin)}/api/v1/widget</pre></div>
      <div class="card"><h2>Push playtime (custom accounts)</h2><p class="small muted">Send lifetime totals from Playnite, a Switch spreadsheet or a script. ${BRAND.name} diffs them like any other sync.</p>
        <pre class="code">curl -X POST ${esc(origin)}/api/v1/accounts/ID/report \\
  -H "Authorization: Bearer vg_…" -H "Content-Type: application/json" \\
  -d '{"games":[{"id":"zelda-totk","title":"Zelda: TotK","playtime_minutes":5230}]}'</pre></div>
      <div class="card"><h2>Add play</h2><pre class="code">curl -X POST ${esc(origin)}/api/v1/sessions -H "Authorization: Bearer vg_…" \\
  -H "Content-Type: application/json" -d '{"game_id":12,"minutes":45,"note":"Chapter 3"}'</pre></div>
      <div class="card"><h2>Dashboards</h2><p class="small muted"><code>GET /api/v1/widget</code> returns flat numbers for Homepage / Homarr / Home Assistant REST sensors. Prometheus metrics live at <code>/metrics</code>.</p>
        <pre class="code">- ${BRAND.name}:
    widget:
      type: customapi
      url: ${esc(origin)}/api/v1/widget?api_key=vg_…
      mappings:
        - field: week_hours
          label: This week
          suffix: h</pre></div>
    </div>
    <div class="card" style="margin-top:16px">${Object.entries(groups).map(([tag, ops]) => `<h2 style="margin:18px 0 8px;text-transform:capitalize">${esc(tag)}</h2>
      <div class="scroll-x"><table class="tbl api-table"><thead class="vh"><tr><th scope="col">Method</th><th scope="col">Address and what it does</th></tr></thead><tbody>${ops.map(({ p, m, op }) => `<tr><td style="width:1%"><span class="method m-${m}">${m.toUpperCase()}</span></td><td><span class="mono">${esc(p)}</span><div class="small muted">${esc(op.summary)}</div>
        ${op.parameters.filter((x) => x.in === 'query').length ? `<div class="tiny dim">query: ${op.parameters.filter((x) => x.in === 'query').map((x) => `<code>${esc(x.name)}</code>${x.description ? ` ${esc(x.description)}` : ''}`).join(' · ')}</div>` : ''}
        ${op.requestBody ? `<div class="tiny dim">body: <code>${esc(Object.values(op.requestBody.content)[0]?.schema?.description || '')}</code>${Object.keys(op.requestBody.content).filter((t) => t !== 'application/json').map((t) => ` <span class="badge">${esc(t)}</span>`).join('')}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>`).join('')}</div>`;
}

// =====================================================================
// System: health, error log, API usage, diagnostics
// =====================================================================
// The template and GitHub both use Markdown. Keep headings and lists, but
// never interpret remote HTML, image addresses or link targets. The one
// exception is a page of Vestigo's own repository, such as a feature request.
const ownPage = (url, repository) => !!repository && url.startsWith(repository)
  && /^[\w./?=&#-]*$/.test(url.slice(repository.length));
function noteText(text, repository) {
  const parts = text.replaceAll('**', '').split(/(!?\[[^[\]]+\]\([^)]+\))/);
  return parts.map((part, i) => {
    if (i % 2 === 0) return esc(part);
    const [, image, label, url] = /^(!?)\[([^[\]]+)\]\(([^)]+)\)$/.exec(part);
    return image || !ownPage(url, repository) ? esc(label)
      : `<a class="link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}${icon('external','ic-inline')}</a>`;
  }).join('');
}
function noteBody(text, version, repository) {
  if (!text) return '<p class="muted">No notes are included for this version.</p>';
  const lines = [];
  let list = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const bullet = /^[-*+]\s+/.test(line);
    if (list !== bullet) lines.push(bullet ? '<ul>' : '</ul>');
    list = bullet;
    if (!line) continue;
    const heading = /^#{1,6}\s+/.test(line);
    const title = line.replace(/^(?:#{1,6}|[-*+])\s+/, '');
    if (heading && (title === 'Vestigo ' + version || title === version)) continue;
    const tag = bullet ? 'li' : heading ? 'h3' : 'p';
    lines.push(`<${tag}>${noteText(title, repository)}</${tag}>`);
  }
  if (list) lines.push('</ul>');
  return lines.join('');
}

function releaseCard(version, open) {
  return `<details class="card server-notes" ${open ? 'open' : ''}>
    <summary>${icon('book')}<span>Release notes</span><span class="badge" data-release-badge>Installed ${esc(version)}</span>${icon('chevD')}</summary>
    <div class="release-actions">
      <button class="btn" type="button" aria-describedby="release-source">Check for updates</button>
      <span class="small muted" id="release-source">Checks GitHub without installing updates.</span>
      <a class="link small" href="https://charleschuckcharlie.com/releases#vestigo" target="_blank" rel="noopener noreferrer">All releases${icon('external','ic-inline')}</a>
    </div>
    <div role="status" class="small" data-release-status></div>
    <div class="release-copy"></div>
  </details>`;
}

function bindReleases(card, sys, stale) {
  const button = card.querySelector('button');
  const status = card.querySelector('[data-release-status]');
  const badge = card.querySelector('[data-release-badge]');
  const copy = card.querySelector('.release-copy');
  function draw({ installed, latest, unavailable, repository }) {
    const newer = latest?.status === 'newer';
    const same = latest?.status === 'current';
    const running = esc(sys.version);
    const published = esc(latest?.version || '');
    badge.classList.toggle('accent', newer);
    badge.textContent = newer ? 'Newer version ' + latest.version : 'Installed ' + sys.version;
    const when = latest ? fmtDate(latest.checked_at) + ' at ' + fmtTime(latest.checked_at) : '';
    let message = '';
    if (unavailable) {
      message = 'Couldn’t check GitHub. Try again shortly.';
      if (latest) message += ' Last successful check on ' + when + '.';
    } else if (same) message = 'Up to date as of ' + when + '.';
    else if (newer) message = 'Update available as of ' + when + '. On Unraid, use the Docker tab to update.';
    else if (latest?.status === 'ahead') message = 'Your server is ahead of the release published on GitHub as of ' + when + '.';
    else if (latest) message = 'Checked GitHub on ' + when + '.';
    status.textContent = message;
    const here = { label: 'Installed · ' + running, body: noteBody((same && latest.notes) || installed, sys.version, repository) };
    const there = latest && !same ? {
      label: (unavailable ? 'Last published version seen' : 'Latest release') + ' · ' + published,
      body: noteBody(latest.notes, latest.version, repository),
    } : null;
    const [primary, secondary] = newer ? [there, here] : [here, there];
    copy.innerHTML = `<h2>${primary.label}</h2>${primary.body}`
      + (secondary ? `<details><summary>${secondary.label}</summary>${secondary.body}</details>` : '');
  }
  draw(sys.releases);
  button.addEventListener('click', async () => {
    if (button.getAttribute('aria-disabled') === 'true') return;
    button.setAttribute('aria-disabled', 'true');
    status.textContent = 'Checking GitHub…';
    try {
      const result = await api('/system/releases/check', { method: 'POST', body: {}, live: true });
      if (stale() || !card.isConnected) return;
      draw(result);
    } catch {
      if (card.isConnected) status.textContent = 'Couldn’t check for updates. Check your server connection and try again.';
    } finally { button.removeAttribute('aria-disabled'); }
  });
}

export async function system(view, stale) {
  const [sys, logs] = await Promise.all([api('/system'), api('/logs?level=error,warn&limit=200')]);
  if (stale()) return;
  // the on-device engine (iPhone app): no Node process, memory or TZ variable to speak of; the phone's own time zone is used
  const onPhone = window.vestigoApp?.mode === 'device' || state.runtime === 'ios';
  const showNotes = !onPhone && sys.releases;
  const openNotes = new URLSearchParams(location.search).has('release-notes');
  const mb = (b) => `${(b / 1048576).toFixed(b > 1e8 ? 0 : 1)} MB`;
  const up = (sec) => sec < 60 ? 'less than a minute' : (sec >= 86400 ? `${Math.floor(sec / 86400)}d ${Math.floor((sec % 86400) / 3600)}h` : sec >= 3600 ? `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m` : `${Math.floor(sec / 60)}m`);
  // Log retention and the current state of an account are independent.
  const issues = sys.accounts.filter(a=>a.enabled && ['error','warning'].includes(a.last_status));
  const backupFailed = !!sys.backups?.last_error;
  const attention = issues.length || backupFailed;
  const health = attention ? ['warn','Needs attention'] : sys.errors_24h ? ['bad', `${sys.errors_24h} error${sys.errors_24h > 1 ? 's' : ''} in 24h`] : sys.warnings_24h ? ['warn', `${sys.warnings_24h} warning${sys.warnings_24h > 1 ? 's' : ''} in 24h`] : ['good', 'Healthy'];
  view.innerHTML = `
    <div class="page-h sys-heading"><div>
      <div class="sys-heading-title"><h1>System</h1><span class="badge ${health[0]}">${health[1]}</span></div>
      <p>${BRAND.name} ${esc(sys.version)} · ${onPhone ? `on this ${DEVICE}` : 'Running for '+up(sys.uptime_s)}</p>
      <p class="sys-zone">${onPhone ? 'Time zone' : sys.tz_env ? 'Server time zone' : 'System time zone'} · ${esc(sys.tz)}</p>${sys.tz_unknown ? `
      <p class="sys-zone">“${esc(sys.tz_unknown)}” wasn’t applied. Daily stats use ${esc(sys.tz)}. Set TZ to a name like America/New_York, then restart.</p>` : ''}</div>
      <div class="row sys-tools"><button class="btn" id="sys-dl">${icon('download')}Diagnostics</button><a class="btn" href="mailto:${CONTACT.help}?subject=${encodeURIComponent(`${BRAND.name} help (version ${sys.version})`)}" title="Attach the diagnostics file to the email">${icon('mail')}Email help</a></div></div>
    ${attention ? `<section class="system-attention" aria-label="Needs attention">
      ${issues.length ? `<a data-link href="/accounts">${icon('sync')}<span>${issues.length===1 ? esc(issues[0].name) + (issues[0].last_status==='error' ? ' couldn’t sync.' : ' synced with a warning.') : issues.length+' accounts have sync issues.'} <b>Review accounts</b></span>${icon('chevR')}</a>` : ''}
      ${backupFailed ? `<a data-link href="/settings#backups">${icon('history')}<span>The last backup failed. <b>Check backups</b></span>${icon('chevR')}</a>` : ''}
    </section>` : ''}
    ${showNotes ? releaseCard(sys.version, openNotes) : ''}
    <div class="kpis">
      ${kpi('Errors (24h)', sys.errors_24h, `${sys.warnings_24h} warning${sys.warnings_24h === 1 ? '' : 's'}`)}
      ${kpi('Requests', sys.http?.requests?.toLocaleString() || 0, `${sys.http?.errors || 0} failed · ${sys.http?.slow || 0} slow`)}
      ${kpi('Database', mb(sys.db_bytes), plural(sys.counts.sessions_tracked, 'session'))}
      ${onPhone ? '' : kpi('Memory', `${sys.memory_mb}<small>MB</small>`, `heap ${sys.heap_mb} MB`)}
      ${kpi('Library', sys.counts.games.toLocaleString(), plural(sys.counts.entries, 'entry', 'entries'))}
    </div>
    <div class="card" style="margin-top:16px"><div class="card-h"><h2>Accounts &amp; API usage</h2><a href="/accounts" data-link>Manage${arrow()}</a></div>
      <div class="scroll-x"><table class="tbl stack"><thead><tr><th>Account</th><th>Last sync</th><th>Next</th><th>API calls (1h / 24h)</th><th>Rate limited</th><th>Reporting model</th><th>Presence</th><th>History dating</th></tr></thead><tbody>
      ${sys.accounts.map((a) => `<tr>
        <td class="nowrap">${platDot(a.platform)} <b>${esc(a.name)}</b>${a.last_status === 'error' ? `<div class="tiny" style="color:var(--bad);max-width:260px;white-space:normal">${esc(a.last_error || '')}</div>` : ''}${a.failed_syncs_7d ? `<div class="tiny muted">${a.failed_syncs_7d} failed sync${a.failed_syncs_7d === 1 ? '' : 's'} in 7 days</div>` : ''}</td>
        <td class="nowrap">${a.last_sync ? `<span class="badge ${a.last_sync.status === 'ok' ? 'good' : a.last_sync.status === 'warning' ? 'warn' : 'bad'}">${esc(a.last_sync.status)}</span> ${ago(a.last_sync.started_at)}<div class="tiny dim">${esc(a.last_sync.trigger)} · ${((a.last_sync.duration_ms || 0) / 1000).toFixed(1)}s</div>` : 'never'}</td>
        <td class="nowrap">${a.push ? 'push' : a.next_sync_at ? ago(a.next_sync_at) : '—'}</td>
        <td class="nowrap">${a.api_usage_hour.calls}${a.hourly_limit ? ` / ${a.hourly_limit}` : ''} · ${a.api_usage_24h.calls}${a.api_usage_24h.errors ? `<div class="tiny" style="color:var(--warn)">${a.api_usage_24h.errors} failed</div>` : ''}
          ${a.api_quota?.remaining != null ? `<div class="tiny dim">service reports ${a.api_quota.remaining} left${a.api_quota.resetAt ? ` · resets ${fmtTime(a.api_quota.resetAt)}` : ''}</div>` : ''}
          ${a.api_quota?.blockedUntil > Date.now() ? `<div class="tiny" style="color:var(--warn)">paused until ${fmtTime(a.api_quota.blockedUntil)}</div>` : ''}</td>
        <td>${a.api_usage_24h.rate_limited ? `<span class="badge warn">${a.api_usage_24h.rate_limited}</span>` : '—'}</td>
        <td class="small" style="min-width:180px">${a.history_model ? `${esc(a.history_model.update)}<div class="tiny dim">last played = ${esc(a.history_model.last_played)}</div>` : '—'}</td>
        <td class="nowrap small">${a.presence ? (a.presence.enabled ? (a.presence.error ? `<span style="color:var(--warn)">${esc(a.presence.error)}</span>` : a.presence.last_poll ? `ok · ${ago(a.presence.last_poll)}` : 'waiting') : 'off') : '—'}</td>
        <td class="small">${!a.can_enrich ? '<span class="muted">from platform dates</span>' : a.enrichment_pending ? `${plural(a.enrichment_pending, 'title')} queued` : 'up to date'}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">No accounts.</td></tr>'}
      </tbody></table></div>
      <div class="row wrap" style="margin-top:12px"><button class="btn sm" id="sys-reinfer">Re-date all history</button><a class="btn sm ghost" href="/librarian/dates" data-link>Date old games${arrow()}</a>${sys.accounts.filter((a) => a.enrichment_pending && a.can_enrich).map((a) => `<button class="btn sm ghost" data-enrich="${a.id}" style="white-space:normal;text-align:left">Fetch history dates for ${esc(a.name)}</button>`).join('')}</div>
    </div>
    <div class="card" style="margin-top:16px"><div class="card-h"><h2>Error log</h2><div class="row wrap" style="min-width:0;max-width:100%">
        <div class="seg" id="log-lvl" aria-label="Show"><button data-l="error,warn" class="on">Errors &amp; warnings</button><button data-l="error">Errors</button><button data-l="warn">Warnings</button></div>
        <button class="btn sm ghost" id="log-clear">${icon('trash')}Clear</button></div></div>
      <div class="search" style="margin-bottom:10px">${icon('search')}<input class="input" id="log-q" aria-label="Filter log" placeholder="Filter messages"></div>
      <div id="log-list"></div>
    </div>
    <div class="grid grid-2" style="margin-top:16px">
      <div class="card"><div class="card-h"><h2>Recent console output</h2>${state.runtime === 'ios' ? '' : '<span class="tiny muted">same as docker logs</span>'}</div><div class="console" role="region" aria-label="Recent console output">${sys.console.map(esc).join('\n') || 'Nothing yet.'}</div></div>
      <div class="card"><div class="card-h"><h2>Storage</h2></div>
        <div class="scroll-x"><table class="tbl cap-table">${[...(onPhone ? [] : [['Node.js', sys.node]]), ['Database file', sys.data_dir || 'in-memory'], ['Size (incl. WAL)', mb(sys.db_bytes)], ...(sys.backups?.dir ? [['Backups', `${sys.backups.last ? `last ${ago(sys.backups.last.at)} (${mb(sys.backups.last.bytes)})` : 'none yet'} · ${sys.backups.kept ?? sys.backups.count} kept${sys.backups.enabled ? '' : ' · automatic backups off'}${sys.backups.last_error ? ` · last attempt failed: ${sys.backups.last_error.message}` : ''}`], ['Backup folder', sys.backups.dir]] : []), ...(sys.igdb?.configured ? [['IGDB metadata', `${sys.igdb.coverage.matched.toLocaleString()} of ${sys.igdb.coverage.total.toLocaleString()} games matched${sys.igdb.coverage.pending ? ` · ${sys.igdb.coverage.pending.toLocaleString()} to look up` : ''}${sys.igdb.running ? ' · matching now' : sys.igdb.last_run_at ? ` · last pass ${ago(sys.igdb.last_run_at)}` : ''}${sys.igdb.last_error ? ` · failed: ${sys.igdb.last_error.message}` : ''}`]] : []), ['Weekly summary', sys.weekly_summary?.enabled ? `on, ${sys.weekly_summary.time}${sys.weekly_summary.last_sent_week ? ` · last sent for the week of ${sys.weekly_summary.last_sent_week}` : ''}` : 'off (or no webhook URL)'], ['Tracked sessions', sys.counts.sessions_tracked.toLocaleString()], ['Estimated history chunks', sys.counts.sessions_estimated.toLocaleString()], ['Rollup rows', sys.counts.rollup_rows.toLocaleString()], ['Pending rollups', sys.counts.rollup_queue], ['Snapshots', sys.counts.snapshots.toLocaleString()], ['Presence spans', sys.counts.presence_spans.toLocaleString()], ['Stored log entries', sys.counts.logs.toLocaleString()], ...(state.runtime === 'ios' ? [] : [['Running as uid', sys.uid ?? '—'], ['UI password', sys.auth_enabled ? 'on' : 'off']])].map(([k, v]) => `<tr><td>${k}</td><td>${esc(v)}</td></tr>`).join('')}</table></div>
        ${state.runtime === 'ios' ? '' : `<p class="tiny muted">Logs are also written to stdout (Unraid: container › Logs). Set <code>LOG_LEVEL=debug</code>, <code>LOG_FORMAT=json</code> or <code>VESTIGO_LOG_FILE=/data/vestigo.log</code> for more.</p>`}</div>
    </div>`;
  if (showNotes) {
    const card = view.querySelector('.server-notes');
    bindReleases(card, sys, stale);
    if (openNotes) requestAnimationFrame(() => {
      if (stale() || !card.isConnected) return;
      card.querySelector('summary').focus({ preventScroll: true });
      card.scrollIntoView({ block: 'start' });
    });
  }
  let level = 'error,warn'; let q = '';
  const drawLogs = (items) => {
    $('#log-list').innerHTML = items.length ? items.map((l) => `<details class="log-row"><summary><span class="lvl lvl-${l.level}">${l.level}</span><span class="tiny muted nowrap">${fmtDate(l.time)} ${fmtTime(l.time)}</span><span class="tiny dim nowrap">${esc(l.source)}</span><span class="grow small" style="word-break:break-word">${esc(plainText(l.message))}</span></summary>
      ${l.context ? `<pre class="code">${esc(JSON.stringify(l.context, null, 2))}</pre>` : ''}${l.stack ? `<pre class="code">${esc(l.stack)}</pre>` : ''}</details>`).join('')
      : `<div class="empty" style="padding:24px"><div class="em-ic">${icon(q ? 'search' : 'check')}</div>${q ? `<h2>No matches</h2><p>Nothing in the log matches “${esc(q)}”.</p>` : `<h2>All clear</h2><p>No ${level === 'warn' ? 'warnings' : 'errors'} logged.</p>`}</div>`;
  };
  drawLogs(logs.items);
  // (only the newest answer is drawn, and none once the page is left)
  let asked = 0;
  const reload = async () => {
    const n = ++asked;
    try {
      const { items } = await api(`/logs?level=${level}&limit=200${q ? `&q=${encodeURIComponent(q)}` : ''}`);
      if (n === asked && !stale()) drawLogs(items);
    } catch (e) { if (n === asked && !stale()) fail(e); }
  };
  $('#log-lvl').addEventListener('click', (e) => { const b = e.target.closest('[data-l]'); if (!b) return; level = b.dataset.l; $$('#log-lvl button').forEach((x) => x.classList.toggle('on', x === b)); reload(); });
  let t;
  $('#log-q').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { q = e.target.value.trim(); reload(); }, 250); });
  $('#log-clear').addEventListener('click', async () => { if (await confirmBox('Every stored log entry will be deleted. This cannot be undone.', { ok: 'Clear', danger: true, title: 'Clear the log?' })) { try { await api('/logs', { method: 'DELETE' }); rerender(); } catch (e) { fail(e); } } });
  $('#sys-reinfer').addEventListener('click', async () => { try { const r = await api('/history/reinfer', { method: 'POST' }); toast(`Re-dated history for ${plural(r.entries, 'title')}`); } catch (e) { fail(e); } });
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-enrich]');
    if (!b) return;
    try { await api(`/accounts/${b.dataset.enrich}/enrich`, { method: 'POST' }); toast('Fetching achievement times / release dates in the background'); } catch (err) { fail(err); }
  });
  $('#sys-dl').addEventListener('click', async () => {
    let read;
    try { read = await Promise.all([api('/system'), api('/logs?limit=1000'), api('/syncs?limit=200')]); } catch (e) { return fail(e); }
    const [d, l, syncs] = read;
    delete d.releases;
    // the iPhone app: when iOS woke it in the background (only the app knows; none from an older one)
    const wakes = await Promise.resolve(window.vestigoApp?.wakeUps?.()).catch(() => null);
    const blob = new Blob([JSON.stringify({ generated_at: new Date().toISOString(), system: d, ...(Array.isArray(wakes) ? { background_wake_ups: wakes } : {}), logs: l.items, syncs }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `vestigo-diagnostics-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  });
}
