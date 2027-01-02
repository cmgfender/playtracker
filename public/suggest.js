// "What should I play?": one picker for the Home card and the dialog (command palette, P).
// A main pick with its reasons and two alternates for the time and mood chosen; Pick again draws
// the next ones without repeating, Hide 7 days snoozes a game, Never (under More) leaves it out for good
// (both undone from the toast or from "Set aside"). More holds what else there is to say about a
// pick. A game already has a status and a rating, so most of it sets those (I want to play this:
// Backlog; I played it already: Beaten, Completed, Dropped or Playing); only "Not for me" and "Too
// long for now" are kept by the picker itself.
// "Not in my library" shows games you do not have instead (IGDB's, by what you might rate them): no
// session to fit and no status to set, so it has a card of its own (outside()).
import { esc, fmtMin, plural, platDot, plat, STATUSES, cover, icon, api, toast, fail, modal, navigate, state, stillWanted } from './app.js';
import { logSessionModal, addPlaySheet, addGameModal, changeToast } from './pages.js';
import { shows, shownReasons } from './show.js';

const LS = 'vg-suggest'; // this device's last time / mood / platform choice
export const TIMES = [[15, '15m', '15 minutes'], [30, '30m', '30 minutes'], [60, '1h', '1 hour'], [120, '2h', '2 hours'], ['long', 'Long', 'A long session']];
export const MODES = [['auto', 'Best match'], ['quick', 'Quick fix'], ['keep', 'Keep going'], ['finish', 'Finish something'], ['new', 'Start something new'], ['tried', 'Give it a real try'], ['rediscover', 'Rediscover'], ['surprise', 'Surprise me'], ['outside', 'Not in my library']];
const WHO = [['', 'Anyone'], ['solo', 'Just me'], ['couch', 'Couch'], ['online', 'Online']];
const SNOOZE_DAYS = 7;
const LONG_DAYS = 30; // "Too long for now"
const TIME_HOLDS = 6 * 3_600_000; // the time you have is about now: after this it starts from what you usually play at the hour

function prefs() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch { /* private mode */ }
  return {
    minutes: TIMES.some(([v]) => String(v) === String(p.minutes)) ? p.minutes : 60,
    mode: MODES.some(([v]) => v === p.mode) ? p.mode : 'auto',
    platform: typeof p.platform === 'string' ? p.platform : '',
    chase: !!p.chase,
    at: Number(p.at) || 0, // when the time was last chosen
  };
}
function savePrefs(p) { try { localStorage.setItem(LS, JSON.stringify({ ...p, q: undefined, who: undefined })); } catch { /* private mode */ } }

// Home's round in progress, kept across re-renders of the page (seed, games already shown, the answer)
let homeRound = null;
const roundKey = (p) => `${p.minutes}|${p.mode}|${p.platform}|${p.chase}|${p.q || ''}|${p.who || ''}`;

/** A typical length as said aloud: to the nearest 5 minutes from half an hour up. */
export const about = (m) => fmtMin(m >= 30 ? Math.round(m / 5) * 5 : m);

const idOf = (x) => x.game_id ?? x.igdb_id;

/** Platform, status, typical session and achievements of a pick, for its meta line. */
function metaLine(p) {
  const parts = [];
  if (p.platforms.length) parts.push(`<span class="sg-plats">${p.platforms.map((x) => `<span>${platDot(x)}${esc(plat(x).label)}</span>`).join('')}</span>`);
  if (p.status !== 'unset' && STATUSES[p.status]) parts.push(`<span class="badge ${STATUSES[p.status].cls}">${esc(STATUSES[p.status].label)}</span>`);
  if (p.typical_session_source === 'game' && !p.reasons.some((r) => r.id === 'fit' || r.id === 'fit_long')) parts.push(`<span>about ${about(p.typical_session_minutes)} a session</span>`);
  if (p.achievements?.total && shows('achievements')) parts.push(`<span title="Achievements">${icon('trophy', 'ic-inline')} ${p.achievements.unlocked}/${p.achievements.total}<span class="vh"> achievements</span></span>`);
  return parts.join('');
}

const skeleton = '<div class="sg-main sg-skel" aria-hidden="true"><div class="cover skel"></div><div class="grow"><div class="skel" style="height:20px;width:55%"></div><div class="skel" style="height:13px;width:80%;margin-top:12px"></div><div class="skel" style="height:13px;width:70%;margin-top:8px"></div></div></div>';

/**
 * Mount the picker in `host`. card: Home's card (with its heading); otherwise the dialog body.
 * platforms: the library's platform keys (a filter shows when there are several).
 */
export function mountSuggest(host, { card = true, platforms = [], close = null } = {}) {
  let p = prefs();
  p.q = (card && homeRound?.q) || ''; // what was typed: for this visit, not kept as a choice
  p.who = (card && homeRound?.who) || ''; // who is here is about now, too
  let seq = 0;
  const hid = card ? 'sg-h' : null;
  host.innerHTML = `${card ? `<div class="card-h"><h2 id="${hid}">What should I play?</h2><span class="tiny muted sg-count" data-sg-count></span></div>` : ''}
    <div class="sg-ctl">
      <div class="seg sg-time" aria-label="Time you have">${TIMES.map(([v, l, full]) => `<button type="button" data-sg-min="${v}" class="${String(p.minutes) === String(v) ? 'on' : ''}" aria-label="${full}">${l}</button>`).join('')}</div>
      <select class="input sg-sel" data-sg-mode aria-label="Mood">${MODES.map(([v, l]) => `<option value="${v}" ${p.mode === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${platforms.length > 1 ? `<select class="input sg-sel" data-sg-plat aria-label="Platform"><option value="">All platforms</option>${platforms.map((x) => `<option value="${esc(x)}" ${p.platform === x ? 'selected' : ''}>${esc(plat(x).label)}</option>`).join('')}</select>` : ''}
      <select class="input sg-sel" data-sg-who aria-label="Who’s playing">${WHO.map(([v, l]) => `<option value="${v}" ${p.who === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button type="button" class="chip${p.chase ? ' on' : ''}" data-sg-chase ${p.mode === 'finish' ? '' : 'hidden'} title="Also beaten games that have achievements left">Include beaten</button>
      <form class="sg-ask" role="search" data-sg-ask><input class="input" type="search" name="q" maxlength="160" autocomplete="off" enterkeyhint="search" aria-label="Say what you’re after" placeholder="Mood, genre or game" value="${esc(p.q)}"><button type="submit" class="btn icon" aria-label="Find">${icon('search')}</button></form>
    </div>
    <div class="sg-body" data-sg-body aria-busy="true">${skeleton}</div>
    <div class="vh" aria-live="polite" data-sg-live></div>`;
  if (p.platform && !platforms.includes(p.platform)) p.platform = '';
  const input = host.querySelector('[data-sg-ask] input');
  const body = host.querySelector('[data-sg-body]');
  /** The choices that mean something in this mood: a game you do not have has no session to fit. */
  const controls = () => {
    host.querySelector('[data-sg-chase]').hidden = p.mode !== 'finish';
    host.querySelector('.sg-time').hidden = p.mode === 'outside';
    const platform = host.querySelector('[data-sg-plat]');
    if (platform) platform.classList.toggle('sg-wide', platform.selectedOptions[0].text.length > 13);
  };
  controls();
  const times = (minutes = p.minutes) => host.querySelectorAll('[data-sg-min]').forEach((b) => b.classList.toggle('on', b.dataset.sgMin === String(minutes)));
  const live = host.querySelector('[data-sg-live]');
  const say = (t) => { live.textContent = ''; requestAnimationFrame(() => { live.textContent = t; }); };

  const fresh = () => ({ q: p.q, who: p.who, key: roundKey(p), seed: null, first: null, seen: [], data: null, order: null });
  const told = new Set(); // games this page has said were on screen
  let looking = null;
  let watcher = null;
  let round = card && homeRound?.key === roundKey(p) ? homeRound : fresh();
  if (card) homeRound = round;

  async function load({ announce = false, again = false } = {}) {
    const my = ++seq;
    body.setAttribute('aria-busy', 'true');
    const q = { mode: p.mode, count: '3' };
    if (p.minutes != null && p.mode !== 'outside') q.minutes = String(p.minutes);
    if (p.mode !== 'outside' && Math.abs(Date.now() - p.at) > TIME_HOLDS) q.usual = 'true';
    if (p.platform) q.platform = p.platform;
    if (p.chase && p.mode === 'finish') q.chase = 'true';
    if (p.q) q.q = p.q;
    if (p.who) q.who = p.who;
    if (round.seed != null) q.seed = String(round.seed);
    if (round.seen.length) q.exclude = round.seen.join(',');
    try {
      let d = await api(`/suggest?${new URLSearchParams(q)}`);
      if (my !== seq || !host.isConnected) return;
      // every match has been shown: start over from the best ones
      if (!d.picks.length && round.seen.length) {
        round.seen = [];
        delete q.exclude;
        // the first round's seed: near-ties fall the same way, so it really is the best match again
        if (round.first != null) q.seed = String(round.first);
        d = await api(`/suggest?${new URLSearchParams(q)}`);
        if (my !== seq || !host.isConnected) return;
        if (again && d.picks.length) toast('That was every match: starting over');
      }
      round.seed = d.seed;
      round.first ??= d.seed;
      round.data = d;
      if (d.usual) { p.minutes = d.usual.minutes; round.key = roundKey(p); }
      round.order = d.picks.map((_, i) => i);
      draw();
      if (announce) say(d.picks.length ? `Suggested: ${d.picks[0].title}${d.picks.length > 1 ? `, or ${d.picks.slice(1).map((x) => x.title).join(' or ')}` : ''}` : 'Nothing to suggest');
    } catch (e) {
      if (my !== seq || !host.isConnected) return;
      body.removeAttribute('aria-busy');
      body.innerHTML = `<p class="muted small" style="margin:0">Suggestions did not load: ${esc(e.message)}. <button class="link linkbtn" data-sg-act="retry">Try again</button></p>`;
    }
  }

  /** What was made of the words typed. */
  function askedNote(d) {
    const quoted = (list) => list.map((w) => `“${esc(w)}”`).join(', ');
    return !d.asked ? '' : `<p class="small muted sg-note" data-sg-asked><span>${d.asked.understood.length
      ? `Looking for: <b>${d.asked.understood.map(esc).join(' · ')}</b>.${d.asked.ignored.length ? ` Didn’t match ${quoted(d.asked.ignored)}.` : ''}`
      : 'Vestigo didn’t catch that. Try “cozy”, “90s RPGs” or “like Hades”.'}</span> <button class="link linkbtn" data-sg-act="unask">Clear</button></p>`;
  }

  const tryAnother = '<div class="sg-try"><span>Try</span>' + ['Cozy', 'Short sessions', 'Story rich', 'Exploring'].map((v) => `<button type="button" class="btn sm" data-sg-act="example">${v}</button>`).join('') + '</div>';

  function draw() {
    const d = round.data;
    times(d.asked?.session?.minutes);
    const picks = round.order.map((i) => ({ ...d.picks[i], reasons: shownReasons(d.picks[i].reasons) }));
    const keep = focusKey();
    body.removeAttribute('aria-busy');
    const count = host.querySelector('[data-sg-count]');
    if (count) count.textContent = d.considered ? `${plural(d.considered, 'game')} considered` : '';
    if (d.mode === 'outside') { outside(d, picks); restoreFocus(keep); return; }
    const setAside = d.excluded_counts.snoozed + d.excluded_counts.never + (d.excluded_counts.not_for_me || 0);
    const foot = `<p class="sg-foot tiny muted"><span>${d.usual ? `Set to ${TIMES.find(([v]) => v === d.usual.minutes)[2].toLowerCase()}: about what you play on ${esc(d.usual.when)}. ` : ''}Picks include games you may need to install${p.platform ? ` on ${esc(plat(p.platform).label)}` : ''}.</span>${setAside ? ` <button class="link linkbtn" data-sg-act="manage">${plural(setAside, 'game')} set aside</button>` : d.taken_up || d.forecast ? ' <button class="link linkbtn" data-sg-act="manage">How picks turned out</button>' : ''} <button class="link linkbtn" data-sg-act="taste">Your taste</button></p>`;
    const asked = askedNote(d);
    const mood = !d.tonight ? '' : `<p class="small muted sg-note" data-sg-tonight><span>Not in the mood for ${d.tonight.games.map((g) => esc(g.title)).join(', ')}. Back to normal at ${new Date(d.tonight.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.</span> <button class="link linkbtn" data-sg-act="cheer">Reset</button></p>`;
    if (!picks.length) {
      const ex = d.excluded_counts;
      const why = [ex.not_who && `${plural(ex.not_who, 'game')} not known to be for ${{ solo: 'playing alone', couch: 'playing together on the couch', online: 'playing online' }[p.who] || 'that'}`, ex.platform && `${plural(ex.platform, 'game')} on other platforms`, setAside && `${plural(setAside, 'game')} set aside`, ex.completed + ex.dropped + ex.beaten && `${plural(ex.completed + ex.dropped + ex.beaten, 'game')} finished or dropped`,
        ex.ruled_out && `${plural(ex.ruled_out, 'game')} of a kind you never want (Your taste)`, ex.just_played && 'the game you are in the middle of', ex.wishlist && `${plural(ex.wishlist, 'game')} on your wishlist`, ex.hidden && plural(ex.hidden, 'hidden game')].filter(Boolean);
      body.innerHTML = `${asked}${mood}<div class="sg-empty"><p class="small" style="margin:0"><b>Nothing to suggest with these choices.</b>${asked ? ' Try different words or clear your search.' : why.length ? ` Left out: ${why.join(', ')}.` : ' Add games or connect an account, and picks appear here.'}</p>${asked ? tryAnother : ''}</div>${foot}`;
      return;
    }
    const [m, ...alts] = picks;
    const label = MODES.find(([v]) => v === d.mode)?.[1] || d.mode;
    // steam:// starts a game on a computer: on a phone, and in the iPhone app, the button did nothing
    const launch = state.runtime !== 'ios' && !window.vestigoApp && matchMedia('(any-pointer: fine)').matches ? m.launch_url : null;
    // an alternate's line: what sets it apart (the time fit and the status say little next to the main pick), else what it is
    const line = (a) => (a.reasons.find((r) => ['vibe', 'before_sequel', 'forecast', 'series_next', 'like_liked', 'edition', 'last_sitting'].includes(r.id))?.text || a.about
      || a.reasons.find((r) => !['fit', 'fit_long', 'series_before', 'reviews_worse', 'busy_long', 'status', 'passed', 'taste', 'tonight'].includes(r.id))?.text || a.reasons[0]?.text || '');
    const reroll = `<button type="button" class="btn${launch ? '' : ' primary'}" data-sg-act="again">${icon('shuffle')}Pick again</button>`;
    body.innerHTML = `${asked}${mood}${m.mode_match ? '' : `<p class="small muted sg-nomatch">Nothing in your library fits “${esc(label)}” yet; this is the closest.</p>`}
      <div class="sg-main">
        <a class="sg-cover" href="/game/${m.game_id}" data-link tabindex="-1" aria-hidden="true">${cover(m)}</a>
        <div class="sg-info">
          <h3 class="sg-title"><a href="/game/${m.game_id}" data-link>${esc(m.title)}</a></h3>
          <div class="sg-meta small muted">${metaLine(m)}</div>
        </div>
        <div class="sg-detail">
          ${m.about ? `<p class="sg-about small">${esc(m.about)}</p>` : ''}
          <ul class="sg-why">${m.reasons.map((r) => {
            const info = r.id === 'fit_long' || r.id === 'series_before' || r.id === 'reviews_worse' || r.id === 'busy_long' || r.id === 'alike' || r.id === 'passed' || r.id === 'taste' || r.id === 'tonight' || (r.id === 'fit' && m.typical_session_source !== 'game');
            return `<li class="${info ? 'neg' : ''}" data-r="${esc(r.id)}">${icon(info ? 'info' : 'check', 'ic-16')}<span>${esc(r.text)}${r.id === 'series_before' ? ` <a class="link" href="/game/${r.value}" data-link>See it</a>` : ''}</span></li>`;
          }).join('')}</ul>
        </div>
        <div class="sg-act">
          <div class="sg-act-go">
            ${launch ? `<a class="btn primary" href="${esc(launch)}" data-sg-act="play" aria-label="Play on Steam">${icon('play')}Play</a>` : reroll}
            <button type="button" class="btn" data-sg-act="log">${icon('plus')}Add play</button>
          </div>
          <div class="sg-act-more">
            ${launch ? reroll : ''}
            <button type="button" class="btn ghost" data-sg-act="snooze" title="Leave it out for ${SNOOZE_DAYS} days">${icon('moon')}Hide ${SNOOZE_DAYS} days</button>
            <button type="button" class="btn ghost" data-sg-act="tell" title="Played it already, not for you, and more">${icon('more')}More</button>
          </div>
        </div>
      </div>
      ${alts.length ? `<div class="sg-alts"><div class="eyebrow" id="sg-or-${hid || 'd'}">Or try</div><ul class="sg-alt-list" aria-labelledby="sg-or-${hid || 'd'}">${alts.map((a, i) => `<li><button type="button" class="sg-alt" data-sg-swap="${i + 1}" >
        ${cover(a).replace('<div class="cover', '<div aria-hidden="true" class="cover')}<span class="grow"><span class="ttl ellipsis">${esc(a.title)}</span><span class="sub">${esc(line(a))}</span></span>${icon('chevR', 'ic-16')}</button></li>`).join('')}</ul></div>` : ''}
      ${foot}`;
    restoreFocus(keep);
    look(m);
  }

  /** Games you do not have: the guess at your rating, what it rests on, and a way onto the wish list. */
  function outside(d, picks) {
    const no = d.excluded_counts.not_for_me;
    const foot = `<p class="sg-foot tiny muted"><span>Games from IGDB${p.platform ? ` for ${esc(plat(p.platform).label)}` : ' for what you play on'}. Ones you have or wished for are left out.</span>${no ? ` <button class="link linkbtn" data-sg-act="manage">${plural(no, 'game')} set aside</button>` : ''}${d.excluded_counts.ruled_out ? ` <button class="link linkbtn" data-sg-act="taste">${plural(d.excluded_counts.ruled_out, 'game')} of a kind you never want</button>` : ''}</p>`;
    const asked = askedNote(d);
    const empty = (b, text) => { body.innerHTML = `<div class="sg-empty"><p class="small" style="margin:0"><b>${b}</b> ${text}</p></div>`; };
    if (d.needs === 'igdb') return empty('This needs game details from IGDB.', 'Vestigo only knows the games in your library by itself. IGDB is free: <a class="link" href="/settings#metadata" data-link>set it up in Settings</a>.');
    if (d.needs === 'platform') return empty('Vestigo can’t tell which games you could play.', p.platform ? 'It doesn’t know what this platform runs. Choose another one.' : 'Connect an account, or add a game and say what you played it on.');
    if (!picks.length) { body.innerHTML = `${asked}<div class="sg-empty"><p class="small" style="margin:0"><b>Nothing to suggest with these choices.</b> ${d.asked ? 'No game IGDB rates fits those words that you don’t have.' : d.who ? 'No well-known game you don’t have is known to be for that.' : 'You have every well-known game here, or set it aside.'}</p>${asked ? tryAnother : ''}</div>${foot}`; return; }
    const n = d.no_forecast;
    const best = 'These are the ones IGDB’s players rate highest.';
    const how = !shows('ratings') ? '' : d.forecast ? `Highest guess first, from the ${d.forecast.ratings.toLocaleString()} games you rated. On those, a guess is off by about ${Math.round(d.forecast.error * 5) / 10} stars.`
      : n.why === 'few' ? `Vestigo can’t guess your ratings yet: that takes ${n.needs} rated games, and you have ${n.rated}. ${best}`
        : `Vestigo can’t guess your ratings: tested on the ${n.rated.toLocaleString()} games you rated, its guesses weren’t good enough to go by. ${best}`;
    const [m, ...alts] = picks;
    const link = (inner, more = '') => (m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener"${more}>${inner}</a>` : inner);
    body.innerHTML = `${asked}${how ? `<p class="small muted sg-note" data-sg-how><span>${how}</span></p>` : ''}
      <div class="sg-main">
        <div class="sg-cover">${cover(m)}</div>
        <div class="sg-info">
          <h3 class="sg-title">${link(esc(m.title))}</h3>
          <div class="sg-meta small muted"><span>${m.year}</span>${m.played_on.length ? `<span>${m.played_on.map(esc).join(', ')}</span>` : ''}${m.genres.length && shows('genres') ? `<span>${m.genres.map(esc).join(', ')}</span>` : ''}</div>
        </div>
        <div class="sg-detail">
          ${m.about ? `<p class="sg-about small">${esc(m.about)}</p>` : ''}
          <ul class="sg-why">${m.reasons.map((r) => { const info = r.id === 'reviews_worse' || r.id === 'taste'; return `<li class="${info ? 'neg' : ''}" data-r="${esc(r.id)}">${icon(info ? 'info' : 'check', 'ic-16')}<span>${esc(r.text)}</span></li>`; }).join('')}</ul>
        </div>
        <div class="sg-act">
          <div class="sg-act-go"><button type="button" class="btn primary" data-sg-act="wish">${icon('plus')}Add to wishlist</button></div>
          <div class="sg-act-more">
            <button type="button" class="btn" data-sg-act="again">${icon('shuffle')}Pick again</button>
            <button type="button" class="btn ghost" data-sg-act="had" title="Add it to your library">${icon('check')}I’ve played it</button>
            <button type="button" class="btn ghost" data-sg-act="no" title="Never suggest this game">${icon('ban')}Not for me</button>
            <button type="button" class="btn ghost" data-sg-act="tune" title="Ask for more or less of what this game is">${icon('sliders')}Tune</button>
            ${m.url ? `<a class="btn ghost" href="${esc(m.url)}" target="_blank" rel="noopener">${icon('info')}See on IGDB</a>` : ''}
          </div>
        </div>
      </div>
      ${alts.length ? `<div class="sg-alts"><div class="eyebrow" id="sg-or-${hid || 'd'}">Or try</div><ul class="sg-alt-list" aria-labelledby="sg-or-${hid || 'd'}">${alts.map((a, i) => `<li><button type="button" class="sg-alt" data-sg-swap="${i + 1}">
        ${cover(a).replace('<div class="cover', '<div aria-hidden="true" class="cover')}<span class="grow"><span class="ttl ellipsis">${esc(a.title)}</span><span class="sub">${esc(a.reasons[0]?.text || String(a.year))}</span></span>${icon('chevR', 'ic-16')}</button></li>`).join('')}</ul></div>` : ''}
      ${foot}`;
  }

  /** wish: onto the wish list. no: not for me. Both can be taken back from the toast. */
  let sending = false;
  async function answer(act, game) {
    if (sending) return;
    sending = true;
    const say = (action) => api('/suggest/outside', { method: 'POST', body: { igdb_id: game.igdb_id, action } });
    const reload = () => host.isConnected && load({ announce: true });
    try {
      const r = await say(act === 'wish' ? 'wishlist' : 'less');
      if (act === 'wish') changeToast(r.change, reload, `${game.title} is on your wishlist`);
      else toast(`${game.title} will not be suggested again`, { action: { label: 'Undo', run: async () => { try { await say('reset'); toast('Undone'); reload(); } catch (e) { fail(e); } } } });
      await load({ announce: true });
    } catch (e) { fail(e); } finally { sending = false; }
  }

  // the main pick, on screen for a moment: one shown day after day and never taken up moves down
  // (services/passed.js). Nothing here is needed, so a failure is silent
  const tell = (game, what) => api('/suggest/seen', { method: 'POST', body: { game_id: game.game_id, what } }).catch(() => {});
  function look(game) {
    clearTimeout(looking);
    watcher?.disconnect();
    const box = body.querySelector('.sg-main');
    if (!box || told.has(game.game_id) || typeof IntersectionObserver !== 'function') return;
    watcher = new IntersectionObserver(([e]) => {
      clearTimeout(looking);
      if (!e.isIntersecting) return;
      looking = setTimeout(() => {
        if (!host.isConnected || document.hidden || told.has(game.game_id)) return;
        told.add(game.game_id);
        tell(game, 'seen');
      }, 1200);
    }, { threshold: 0.6 });
    watcher.observe(box);
  }

  // focus survives a redraw: the same action, or the same alternate slot
  function focusKey() {
    const a = document.activeElement;
    if (!a || !body.contains(a)) return null;
    for (const k of ['data-sg-act', 'data-sg-swap']) if (a.hasAttribute(k)) return `[${k}="${a.getAttribute(k)}"]`;
    return null;
  }
  function restoreFocus(sel) {
    if (!sel) return;
    (body.querySelector(sel) || body.querySelector('[data-sg-act="again"]'))?.focus({ preventScroll: true });
  }

  const main = () => round.data?.picks[round.order?.[0]];
  const taken = (game) => { if (game) { told.add(game.game_id); tell(game, 'opened'); } };
  async function snooze(game) {
    try {
      await api('/suggest/feedback', { method: 'POST', body: { game_id: game.game_id, action: 'snooze', days: SNOOZE_DAYS } });
      toast(`Not now: ${game.title} is left out for ${SNOOZE_DAYS} days`, {
        action: { label: 'Undo', run: async () => { try { await api('/suggest/feedback', { method: 'POST', body: { game_id: game.game_id, action: 'reset' } }); toast('Undone'); if (host.isConnected) load({ announce: true }); } catch (e) { fail(e); } } },
      });
      await load({ announce: true });
    } catch (e) { fail(e); }
  }

  host.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-sg-min], [data-sg-chase], [data-sg-act], [data-sg-swap], a[data-link]');
    if (!t || !host.contains(t)) return;
    if (t.matches('a[data-link]')) { taken(main()); if (close) { e.preventDefault(); close(); navigate(t.getAttribute('href')); } return; }
    if (t.dataset.sgMin) {
      const session = round.data?.asked?.session;
      if (session && input.value.trim() === p.q) input.value = session.rest;
      p.minutes = t.dataset.sgMin === 'long' ? 'long' : Number(t.dataset.sgMin);
      p.at = Date.now();
      times();
      return changed();
    }
    if (t.matches('[data-sg-chase]')) { t.classList.toggle('on'); p.chase = t.classList.contains('on'); return changed(); }
    if (t.dataset.sgSwap) {
      const i = Number(t.dataset.sgSwap);
      [round.order[0], round.order[i]] = [round.order[i], round.order[0]];
      draw();
      say(`Showing ${main().title}`);
      return;
    }
    const act = t.dataset.sgAct;
    const m = main();
    if (act === 'retry') return load();
    if (act === 'unask' || act === 'example') {
      input.value = act === 'example' ? t.textContent : '';
      input.focus({ preventScroll: true });
      return changed();
    }
    if (act === 'cheer') { try { await api('/suggest/tonight', { method: 'POST', body: { clear: true } }); await load({ announce: true }); } catch (err) { fail(err); } return; }
    if (act === 'taste') return tasteModal(() => host.isConnected && load({ announce: true }));
    if (act === 'manage') return manageModal(() => host.isConnected && load({ announce: true }));
    if (!m) return;
    if (act === 'wish' || act === 'no') return answer(act, m);
    if (act === 'had') { close?.(); return addGameModal({ title: m.title, note: 'Say roughly when and how long you played it, and how it went.' }).catch(fail); }
    if (['log', 'play', 'tell'].includes(act)) taken(m);
    if (act === 'again') {
      round.seen.push(...round.data.picks.map(idOf));
      round.seed += 1;
      return load({ announce: true, again: true });
    }
    if (act === 'snooze') return snooze(m);
    const again = () => host.isConnected && load({ announce: true });
    const tune = () => tuneModal(m, { ...p, seed: round.data.seed }, again);
    if (act === 'tune') return tune();
    if (act === 'tell') return tellModal(m, again, tune);
    if (act === 'log') {
      close?.();
      const minutes = round.data.asked?.session?.minutes ?? (p.minutes === 'long' ? 240 : p.minutes ?? m.typical_session_minutes);
      return logSessionModal({ id: m.game_id, title: m.title, cover_url: m.cover_url }, undefined, { minutes });
    }
    if (act === 'play') toast(`Opening ${m.title} in Steam`);
  });
  host.addEventListener('change', (e) => {
    if (e.target.matches('[data-sg-mode]')) {
      p.mode = e.target.value;
      controls();
      changed();
    } else if (e.target.matches('[data-sg-plat]')) { p.platform = e.target.value; controls(); changed(); } else if (e.target.matches('[data-sg-who]')) { p.who = e.target.value; changed(); }
  });
  // The native search field's clear button doesn't submit the form.
  input.addEventListener('input', (e) => {
    if (!e.isComposing && !input.value && p.q) changed();
  });
  host.querySelector('[data-sg-ask]').addEventListener('submit', (e) => {
    e.preventDefault();
    changed();
  });
  function changed() {
    p.q = input.value.trim();
    savePrefs(p);
    round = fresh();
    if (card) homeRound = round;
    load({ announce: true });
  }

  if (round.data && round.seed != null) { draw(); load(); } else load();
}

/** The picker in a dialog: from the command palette, the P key, or anywhere Home's card is hidden. */
export async function suggestModal() {
  const wanted = stillWanted();
  const lt = await api('/stats/lifetime').catch(() => null);
  if (!wanted()) return;
  modal({
    title: 'What should I play?',
    wide: true,
    cls: 'sg-dialog',
    body: '<div class="sg sg-in-dialog"></div>',
    onMount(el, close) { mountSuggest(el.querySelector('.sg'), { card: false, platforms: (lt?.platforms || []).map((x) => x.platform), close }); },
  });
}

// ---------------------------------------------------------------- more to say about a pick
const send = (game, action, days) => api('/suggest/feedback', { method: 'POST', body: { game_id: game.game_id, action, ...(days ? { days } : {}) } });
const mark = (game, status) => api(`/games/${game.game_id}`, { method: 'PATCH', body: { status } });
const HOW = [['beaten', 'Finished it', 'Marks it Beaten.'], ['completed', 'Did everything', 'Marks it Completed (100%).'], ['dropped', 'Dropped it', 'Marks it Dropped.'], ['playing', 'Still playing it', 'Marks it Playing.']];

/** What else you can say about a pick: { game_id, title, cover_url, status, rating, minutes, commitment }. */
function tellModal(game, onChange, onTune) {
  const opt = ([k, label, sub]) => `<button type="button" class="sg-fb-opt" data-fb-say="${k}"><b>${label}</b><span>${sub}</span></button>`;
  const group = (h, list) => `<fieldset><legend class="eyebrow">${h}</legend>${list.map(opt).join('')}</fieldset>`;
  const first = group('Yes', [['want', 'I want to play this', game.status === 'backlog' ? 'Already in your backlog. You can see later what came of it.' : 'Goes in your backlog.']])
    + group('I know it', [
      ['played', 'I played this already', 'Before Vestigo, or somewhere it cannot see. Say how it went.'],
      ...(game.minutes > 0 ? [['dropped', 'Tried it, it did not grab me', 'Marks it Dropped.'], ['paused', 'Worth another try', 'Marks it Paused: you mean to come back.']] : []),
    ])
    + group('No', [
      ['mood', 'Not in the mood tonight', 'Leaves it out and leans away from games like it. Back to normal by morning.'],
      ['never', 'Never suggest this game', 'Bring it back anytime from Set aside.'],
      ['less', 'Not for me', 'Leaves it out, and games much like it move down a little.'],
      ...(game.commitment ? [['long', 'Too long for now', `${about(game.commitment.minutes)} is a lot to start. Back in ${LONG_DAYS} days.`]] : []),
    ])
    + group('Your picks in general', [['tune', 'Tune your picks', 'More or less of what this game is, shorter or longer, newer or older. See what changes before you keep it.']]);
  modal({
    title: 'More about this pick',
    cls: 'sg-fb',
    body: `<div class="sg-fb-game">${cover(game, '', 'width:36px')}<b>${esc(game.title)}</b></div><div data-fb-step>${first}</div>`,
    onMount(el, close) {
      let busy = false; let asked = false;
      const done = (text, undo) => {
        toast(text, { action: { label: 'Undo', run: async () => { try { await undo(); toast('Undone'); await onChange?.(); } catch (e) { fail(e); } } } });
        close();
        onChange?.();
      };
      const status = async (to, { rate = false } = {}) => {
        const was = game.status;
        await mark(game, to);
        done(`${game.title} is marked ${STATUSES[to].label}`, () => mark(game, was));
        if (rate && game.rating == null) rateModal(game, onChange);
      };
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-fb-say]');
        if (!b || busy) return;
        const k = b.dataset.fbSay;
        if (k === 'tune') { close(); onTune(); return; }
        if (k === 'played') {
          asked = true;
          el.querySelector('[data-fb-step]').innerHTML = group('How did it go?', HOW);
          el.querySelector('[data-fb-say]').focus();
          return;
        }
        busy = true;
        try {
          if (k === 'want') {
            const was = game.status;
            if (was !== 'backlog') await mark(game, 'backlog');
            await send(game, 'wanted');
            done(was === 'backlog' ? `Noted: ${game.title} is one you want to play` : `${game.title} is in your backlog`, async () => { await send(game, 'reset'); if (was !== 'backlog') await mark(game, was); });
          } else if (k === 'never') {
            await send(game, 'never');
            done(`${game.title} will not be suggested again`, () => send(game, 'reset'));
          } else if (k === 'less') {
            await send(game, 'less');
            done(`${game.title} is left out, and games much like it move down`, () => send(game, 'reset'));
          } else if (k === 'mood') {
            const say = (body) => api('/suggest/tonight', { method: 'POST', body: { game_id: game.game_id, ...body } });
            await say({});
            done(`No ${game.title} tonight, and less like it`, () => say({ undo: true }));
          } else if (k === 'long') {
            await send(game, 'snooze', LONG_DAYS);
            done(`Too long for now: ${game.title} is left out for ${LONG_DAYS} days`, () => send(game, 'reset'));
          } else await status(k, { rate: k === 'dropped' || (asked && k !== 'playing') });
        } catch (err) { busy = false; fail(err); }
      });
    },
  });
}

/** You know the game: your rating teaches the next suggestions, and the play itself can be added. Both optional. */
function rateModal(game, onChange) {
  modal({
    title: 'How was it?',
    cls: 'sg-fb',
    body: `<div class="sg-fb-game">${cover(game, '', 'width:36px')}<b>${esc(game.title)}</b></div>
      <div class="stars" role="group" aria-label="Rating">${[1, 2, 3, 4, 5].map((i) => `<button type="button" data-fb-star="${i * 2}" aria-label="Rate ${i} of 5">${icon('star')}</button>`).join('')}</div>
      <p class="small muted" style="margin:8px 0 0">Your ratings teach “What should I play?” what you enjoy. Skip it if you don’t remember.</p>`,
    foot: `<button type="button" class="btn" data-fb-add>${icon('plus')}Add when you played it</button><button type="button" class="btn primary" data-close>Skip</button>`,
    onMount(el, close) {
      el.addEventListener('click', async (e) => {
        if (e.target.closest('[data-fb-add]')) { close(); addPlaySheet({ id: game.game_id, title: game.title, cover_url: game.cover_url }, { onDone: () => onChange?.() }); return; }
        const b = e.target.closest('[data-fb-star]');
        if (!b) return;
        const rating = Number(b.dataset.fbStar);
        try {
          await api(`/games/${game.game_id}`, { method: 'PATCH', body: { rating } });
          el.querySelectorAll('[data-fb-star]').forEach((x) => x.classList.toggle('on', Number(x.dataset.fbStar) <= rating));
          el.querySelector('.mf [data-close]').textContent = 'Done';
          toast(`Rated ${rating / 2} of 5`);
          onChange?.();
        } catch (err) { fail(err); }
      });
    },
  });
}

/** How close the forecasts came, in a line: only on games rated after their forecast was shown. */
function graded(f) {
  const kept = `${plural(f.saved, 'forecast')} kept from before you played`;
  if (!f.graded) return `${kept}. Rate one of those games and this says how close the forecast was.`;
  return `${kept}. You have since rated ${f.graded}: off by ${f.error / 2} stars on average, against ${f.usual_error / 2} for always guessing your usual rating.`;
}

/** What came of the picks you took up, in a line. */
function cameOf(o) {
  if (!o.started) return `You took up ${plural(o.wanted, 'pick')}. None started yet.`;
  const parts = [`${o.stuck} stuck`, o.finished && `${o.finished} finished`, o.liked && `${o.liked} rated 4 of 5 or more`, o.bounced && `${o.bounced} left after under an hour`].filter(Boolean);
  return `Of ${plural(o.wanted, 'pick')} you took up, you started ${o.started}: ${parts.join(', ')}.`;
}

/** Games snoozed or never suggested, each with a way back. */
async function manageModal(onChange) {
  const wanted = stillWanted();
  let list;
  try { list = await api('/suggest/feedback'); } catch (e) { return fail(e); }
  if (!wanted()) return;
  const aside = [...list.items, ...(list.outside || [])];
  const row = (f) => `<div class="item" data-fb="${f.game_id ?? `x${f.igdb_id}`}">${cover(f, '', 'width:36px')}<div class="grow"><div class="ttl ellipsis">${esc(f.title)}</div><div class="sub">${f.action === 'never' ? 'Never suggested' : f.action === 'less' ? 'Not for you' : `Not now, until ${new Date(f.until).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`}</div></div><button type="button" class="btn sm" data-fb-reset="${idOf(f)}"${f.game_id ? '' : ' data-fb-outside'} aria-label="Allow again: ${esc(f.title)}">Allow again</button></div>`;
  modal({
    title: 'Set aside',
    body: `${list.outcomes?.wanted ? `<p class="small" data-fb-came style="margin:0 0 12px">${esc(cameOf(list.outcomes))}</p>` : ''}${list.forecasts?.saved ? `<p class="small" data-fb-graded style="margin:0 0 12px">${esc(graded(list.forecasts))}</p>` : ''}${aside.length ? `<p class="small muted" style="margin:0 0 10px">Games left out of “What should I play?”.</p><div class="list">${aside.map(row).join('')}</div>` : '<p class="muted" style="margin:0">Nothing is set aside.</p>'}`,
    onMount(el) {
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-fb-reset]');
        if (!b) return;
        try {
          const id = Number(b.dataset.fbReset);
          if ('fbOutside' in b.dataset) await api('/suggest/outside', { method: 'POST', body: { igdb_id: id, action: 'reset' } });
          else await api('/suggest/feedback', { method: 'POST', body: { game_id: id, action: 'reset' } });
          const r = b.closest('[data-fb]');
          toast(`${r.querySelector('.ttl').textContent} can be suggested again`);
          (r.nextElementSibling?.querySelector('button') || r.previousElementSibling?.querySelector('button') || el.querySelector('.mh h2'))?.focus();
          r.remove();
          if (!el.querySelector('[data-fb]')) el.querySelector('.mb').innerHTML = '<p class="muted" style="margin:0">Nothing is set aside.</p>';
          onChange?.();
        } catch (err) { fail(err); }
      });
    },
  });
}

// ---------------------------------------------------------------- your taste
const TASTE = [['genre', 'Genres'], ['theme', 'Themes'], ['developer', 'Makers']];
const LEANS = [['less', 'Less'], ['same', 'Same'], ['more', 'More']];
// a genre or theme can be ruled out: its games leave the picks
const NEVER = ['genre', 'theme'];
// what a choice usually comes down to: { name, label, the words for less, same and more }
const DIALS = [['length', 'Length', 'Shorter', 'Longer'], ['age', 'Age', 'Older', 'Newer'], ['known', 'How well known', 'Hidden gems', 'Well known'], ['praise', 'Reviews', '', 'Well reviewed']];
/** Less, Same and More (Never too, for a genre or theme) of one thing. sub: a line of facts. */
const leanRow = (kind, name, on, sub = '') => `<div class="sg-taste-row"><div class="grow"><div class="ttl">${esc(name)}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div><div class="seg" aria-label="${esc(name)}">${[...(NEVER.includes(kind) ? [['never', 'Never']] : []), ...LEANS].map(([v, l]) => `<button type="button" data-taste="${v}" data-kind="${kind}" data-name="${esc(name)}" class="${v === on ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;

/**
 * Tune the picks from one of them: more or less of what it is, and the dials. The next picks are shown as
 * they would be, and nothing is kept until you say so. p: the picker's choices.
 */
async function tuneModal(game, p, onChange) {
  const wanted = stillWanted();
  let d;
  try { d = await api(`/suggest/taste${game.game_id ? `?game_id=${game.game_id}` : ''}`); } catch (e) { return fail(e); }
  if (!wanted()) return;
  const is = game.traits || d.traits;
  const kinds = shows('genres');
  const was = (kind, name) => d.tuned[kind][name] || 'same';
  const part = (label, list) => (list.length ? `<h3 class="sg-sub">${label}</h3>${list.map(([kind, name]) => leanRow(kind, name, was(kind, name))).join('')}` : '');
  const of = (kind) => is[kind].map((name) => [kind, name]);
  const dials = DIALS.filter(([name]) => name !== 'length' || shows('lengths'));
  const dial = ([name, label, less, more]) => `<div class="sg-taste-row sg-dial"><div class="grow"><div class="ttl">${label}</div></div><div class="seg" aria-label="${label}">${[['less', less], ['same', 'Any'], ['more', more]].filter(([, l]) => l).map(([v, l]) => `<button type="button" data-taste="${v}" data-kind="dial" data-name="${name}" class="${v === was('dial', name) ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
  const changes = new Map(); // kind|name -> what would be kept
  modal({
    title: 'Tune your picks',
    cls: 'sg-fb sg-tune',
    body: `<div class="sg-fb-game">${cover(game, '', 'width:36px')}<b>${esc(game.title)}</b></div>
      ${part('How it feels', of('vibe'))}${kinds ? part('What it is', [...of('genre'), ...of('theme'), ...of('developer')]) : ''}
      <h3 class="sg-sub">In general</h3>${dials.map(dial).join('')}`,
    foot: '<div class="sg-next" data-tune-next aria-live="polite"><p class="small muted">Change something to see what your picks would be.</p></div><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" data-tune-keep disabled>Keep</button>',
    onMount(el, close) {
      const next = el.querySelector('[data-tune-next]');
      const keep = el.querySelector('[data-tune-keep]');
      let seq = 0; let timer = null;
      async function look() {
        const my = ++seq;
        const body = { changes: [...changes.values()], mode: p.mode, seed: p.seed, chase: p.chase && p.mode === 'finish' };
        if (p.minutes != null && p.mode !== 'outside') body.minutes = p.minutes;
        if (p.platform) body.platform = p.platform;
        if (p.q) body.q = p.q;
        if (p.who) body.who = p.who;
        try {
          const r = await api('/suggest/taste/preview', { method: 'POST', body });
          if (my !== seq || !el.isConnected) return;
          const had = new Map(r.before.map((x, i) => [idOf(x), i]));
          const note = (x, i) => (!had.has(idOf(x)) ? 'New' : had.get(idOf(x)) > i ? 'Moved up' : had.get(idOf(x)) < i ? 'Moved down' : '');
          const same = r.after.length === r.before.length && r.after.every((x, i) => had.get(idOf(x)) === i);
          next.innerHTML = `<h3 class="sg-sub">Your picks would be</h3><ol class="sg-next-list">${r.after.map((x, i) => `<li>${cover(x, '', 'width:32px')}<span class="nm">${esc(x.title)}</span>${note(x, i) ? `<span class="to">${note(x, i)}</span>` : ''}</li>`).join('')}</ol>${
            !r.after.length ? '<p class="small muted">Nothing would be left to suggest.</p>'
              : same ? `<p class="small muted">${p.mode === 'keep' ? 'Keep going is about what you are playing, so this does not change it.' : 'The same first three. These are nudges: later picks may still change.'}</p>` : ''}`;
        } catch (e) { if (my === seq && el.isConnected) next.innerHTML = `<p class="small muted">The picks could not be shown: ${esc(e.message)}.</p>`; }
      }
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-taste], [data-tune-keep]');
        if (!b || b.disabled) return;
        if (b.matches('[data-taste]')) {
          const { kind, name, taste: lean } = b.dataset;
          for (const x of b.parentElement.children) x.classList.toggle('on', x === b);
          if (lean === was(kind, name)) changes.delete(`${kind}|${name}`); else changes.set(`${kind}|${name}`, { kind, name, lean });
          keep.disabled = !changes.size;
          clearTimeout(timer);
          if (changes.size) timer = setTimeout(look, 200);
          else { seq++; next.innerHTML = '<p class="small muted">Change something to see what your picks would be.</p>'; }
          return;
        }
        b.disabled = true;
        const list = [...changes.values()];
        // ("a lot" on a dial comes back with it)
        const back = list.map(({ kind, name }) => ({ kind, name, lean: was(kind, name), ...(kind === 'dial' && d.tuned.firm[name] ? { firm: true } : {}) }));
        try {
          await api('/suggest/taste', { method: 'POST', body: { changes: list } });
          toast('Your picks are tuned. Change it any time in Your taste', { action: { label: 'Undo', run: async () => { try { await api('/suggest/taste', { method: 'POST', body: { changes: back } }); toast('Undone'); onChange?.(); } catch (err) { fail(err); } } } });
          close();
          onChange?.();
        } catch (err) { b.disabled = false; fail(err); }
      });
    },
  });
}

/** What the library says you go for, with Less, Same and More on each (services/gametaste.js). */
async function tasteModal(onChange) {
  const wanted = stillWanted();
  let d;
  try { d = await api('/suggest/taste'); } catch (e) { return fail(e); }
  if (!wanted()) return;
  const FEW = 5;
  // what Settings › What to show turned off is not said here either (a choice made before still counts)
  const stars = shows('ratings'); const kinds = shows('genres');
  const line = (kind, x) => {
    const on = d.tuned[kind][x.name] || 'same';
    const facts = [x.games && plural(x.games, 'game'), x.minutes >= 1 && about(x.minutes), stars && x.average != null && `${(x.average / 2).toFixed(1)} of 5`].filter(Boolean).join(' · ');
    return leanRow(kind, x.name, on, facts);
  };
  const part = ([kind, label]) => {
    const extra = Object.keys(d.tuned[kind]).filter((n) => !d[kind].some((x) => x.name === n)).map((name) => ({ name, games: 0, minutes: 0, average: null }));
    const all = [...d[kind], ...extra];
    // what you set is never folded away
    const top = all.filter((x, i) => i < FEW || d.tuned[kind][x.name]);
    const rest = all.filter((x) => !top.includes(x));
    return all.length ? `<h3 class="sg-sub">${label}</h3>${top.map((x) => line(kind, x)).join('')}${rest.length ? `<details><summary>${rest.length} more</summary>${rest.map((x) => line(kind, x)).join('')}</details>` : ''}` : '';
  };
  const dial = ([name, label, less, more]) => {
    const on = d.tuned.dial[name] || 'same';
    return `<div class="sg-taste-row sg-dial"><div class="grow"><div class="ttl">${label}</div></div><div class="seg" aria-label="${label}">${[['less', less], ['same', 'Any'], ['more', more]].filter(([, l]) => l).map(([v, l]) => `<button type="button" data-taste="${v}" data-kind="dial" data-name="${name}" class="${v === on ? 'on' : ''}">${l}</button>`).join('')}</div><button type="button" class="chip sm sg-lot${d.tuned.firm[name] ? ' on' : ''}" data-firm="${name}" aria-pressed="${!!d.tuned.firm[name]}" aria-label="A lot: ${label}"${on === 'same' ? ' hidden' : ''}>A lot</button></div>`;
  };
  // what you set first, then the rest folded away
  const vibes = [...d.vibe].sort((a, b) => !!d.tuned.vibe[b] - !!d.tuned.vibe[a]);
  const set = Math.max(FEW, Object.keys(d.tuned.vibe).length);
  const vibe = (name) => leanRow('vibe', name, d.tuned.vibe[name] || 'same');
  const feels = `<h3 class="sg-sub">How it feels</h3>${vibes.slice(0, set).map(vibe).join('')}${vibes.length > set ? `<details><summary>${vibes.length - set} more</summary>${vibes.slice(set).map(vibe).join('')}</details>` : ''}`;
  const found = kinds ? TASTE.map(part).join('') : '';
  const parts = `<h3 class="sg-sub">What you’re after</h3>${DIALS.filter(([name]) => name !== 'length' || shows('lengths')).map(dial).join('')}<p class="tiny muted" style="margin:4px 0 0">“A lot” pulls twice as hard.${kinds ? ' “Never” on a genre or theme leaves its games out, except one you’re playing.' : ''}</p>${feels}${found || !kinds ? found : '<p class="small muted">Play a game for an hour or rate one, and its genres appear here.</p>'}`;
  const notes = () => (stars && kinds ? d.doubts : []).map((x) => `You asked for ${x.lean} ${x.name}, but your ratings say the opposite, so it counts half.`).join(' ');
  modal({
    title: 'Your taste',
    body: `<p class="small muted" style="margin:0">${d.games ? `From ${plural(d.games, 'game')} you played for an hour or rated${stars && d.usual != null ? `, ${(d.usual / 2).toFixed(1)} of 5 on average` : ''}. ` : ''}These nudge “What should I play?”. What you play and rate still decides.</p>
      <p class="small" data-taste-note aria-live="polite">${esc(notes())}</p>${parts}<p style="margin:16px 0 0"><button type="button" class="btn sm" data-taste-clear>Start over</button></p>`,
    onMount(el) {
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-taste], [data-taste-clear], [data-firm]');
        if (!b || b.disabled || (b.matches('[data-taste]') && b.classList.contains('on'))) return;
        b.disabled = true;
        try {
          const clear = b.matches('[data-taste-clear]');
          const lot = b.dataset.firm ? el.querySelector(`[data-firm="${b.dataset.firm}"]`) : b.dataset.kind === 'dial' ? el.querySelector(`[data-firm="${b.dataset.name}"]`) : null;
          // a lot: on the way the dial already points; changing the dial takes it off
          const body = clear ? { clear: true } : b.dataset.firm ? { kind: 'dial', name: b.dataset.firm, lean: d.tuned.dial[b.dataset.firm], firm: !d.tuned.firm[b.dataset.firm] } : { kind: b.dataset.kind, name: b.dataset.name, lean: b.dataset.taste };
          await api('/suggest/taste', { method: 'POST', body });
          if (!b.dataset.firm) for (const x of clear ? el.querySelectorAll('[data-taste]') : b.parentElement.children) x.classList.toggle('on', clear ? x.dataset.taste === 'same' : x === b);
          for (const x of clear ? el.querySelectorAll('[data-firm]') : lot ? [lot] : []) {
            const on = !clear && !!body.firm;
            x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on));
            x.hidden = clear || body.lean === 'same';
          }
          d = await api('/suggest/taste');
          el.querySelector('[data-taste-note]').textContent = notes();
          onChange?.();
        } catch (err) { fail(err); } finally { b.disabled = false; }
      });
    },
  });
}
