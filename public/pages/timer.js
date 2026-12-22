// The play timer: a bar on every page while it runs (the game, the time, Pause and Stop), and the
// ways to start one. The server keeps the timer, so a phone can stop what a laptop started: the bar
// asks for it again whenever the page comes back into view.
import { $, esc, icon, api, toast, fail, modal, cover, fmtMin, haptic, rerender, state, confirmBox } from '../app.js';
import { changeToast, expectedGame } from './fix.js';
import { gamePicker } from './shared.js';

const readOnly = () => document.documentElement.classList.contains('read-only');
let timer = null; // the last answer of GET /timer, while one is running
let at = 0; // when it came (performance.now(): a wrong clock on this device changes nothing)
let tick = 0;
let asked = 0;

const seconds = () => (timer ? timer.seconds + (timer.paused ? 0 : Math.floor((performance.now() - at) / 1000)) : 0);
const two = (n) => String(n).padStart(2, '0');
/** 75 -> "1:15"; 3675 -> "1:01:15" */
export const clockText = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}` : `${Math.floor(s / 60)}`) + `:${two(s % 60)}`;

function take(answer) {
  timer = answer?.running ? answer : null;
  at = performance.now();
  paintTimer();
}

/** Draw the bar for the timer as last known. Called again when the shell is rebuilt. */
export function paintTimer() {
  const bar = $('#timer-bar');
  document.documentElement.classList.toggle('has-timer', !!(timer && bar));
  clearInterval(tick);
  if (!bar) return;
  if (!timer) { bar.replaceChildren(); return; }
  const name = esc(timer.title);
  const inner = `<span class="tm-cover" aria-hidden="true">${cover({ title: timer.title, cover_url: timer.game?.cover_url })}</span><span class="tm-text"><span class="tm-title ellipsis">${name}</span><span class="tm-sub"><span class="tm-state">${timer.paused ? 'Paused' : 'Playing'}</span> · <span class="tm-time"></span></span></span>`;
  bar.innerHTML = `${timer.game ? `<a class="tm-game" href="/game/${timer.game.id}" data-link>${inner}</a>` : `<span class="tm-game">${inner}</span>`}
    <button type="button" class="btn icon ghost" data-tm="${timer.paused ? 'resume' : 'pause'}" aria-label="${timer.paused ? 'Resume' : 'Pause'} the timer" title="${timer.paused ? 'Resume' : 'Pause'}">${icon(timer.paused ? 'play' : 'pause')}</button>
    <button type="button" class="btn primary sm" data-tm="stop" aria-label="Stop the timer and save">Stop</button>`;
  const time = bar.querySelector('.tm-time');
  const draw = () => { time.textContent = clockText(seconds()); };
  draw();
  if (!timer.paused) tick = setInterval(draw, 1000);
}

/** Ask the server which timer is running. Quiet when it cannot say: the bar keeps what it knew. */
export async function refreshTimer() {
  if (readOnly() || state.needLogin) return take(null);
  const mine = ++asked;
  try {
    const answer = await api('/timer', { live: true });
    if (mine === asked) take(answer);
  } catch { /* out of reach, or a server from before timers */ }
}

/** One change at a time; an answer that says the timer moved on shows what is true now. */
let busy = false;
async function change(path, body, opts = {}) {
  if (busy) return null;
  busy = true;
  const mine = ++asked;
  try {
    const answer = await api(`/timer${path}`, { method: 'POST', body, ...opts });
    return { answer, mine };
  } finally { busy = false; }
}

async function pauseOrResume(which) {
  try {
    const r = await change(`/${which}`, { id: timer.id });
    if (r) { haptic('light'); if (r.mine === asked) take(r.answer); $(`#timer-bar [data-tm="${which === 'pause' ? 'resume' : 'pause'}"]`)?.focus({ preventScroll: true }); }
  } catch (e) { fail(e); refreshTimer(); }
}

async function stop(extra = {}) {
  const t = timer;
  const r = await change('/stop', { id: t.id, ...extra });
  if (!r) return false;
  if (r.mine === asked) take(null);
  haptic('success');
  if (r.answer.saved) { changeToast(r.answer.change, rerender, `Logged ${fmtMin(r.answer.session.minutes)} of ${r.answer.session.title}`); rerender(); } else toast('Under a minute, so nothing was saved');
  return true;
}

async function stopPressed() {
  try { await stop(); } catch (e) {
    const code = e.data?.code;
    if (code === 'timer_forgotten' || code === 'timer_game_gone') { take(e.data.timer); return finishSheet(code === 'timer_forgotten'); }
    fail(e);
    refreshTimer();
  }
}

/** A timer left running overnight (how long was it really?), or one whose game was deleted (which game?). */
function finishSheet(long) {
  const gone = !timer.game;
  let picked = null;
  const hours = Math.floor(seconds() / 3600);
  modal({
    title: long ? 'How long did you play?' : 'Which game was this?',
    body: `<form class="stack" id="tm-form"><p class="muted" style="margin:0">${long ? `The timer for ${esc(timer.title)} has been running for ${hours} hours.` : `${esc(timer.title)} is no longer in your library. Pick the game this time belongs to.`}</p>
      ${long ? `<div class="grid grid-2"><div class="field"><label for="tm-h">Hours</label><input class="input" id="tm-h" type="number" min="0" max="168" step="1" inputmode="numeric" value=""></div><div class="field"><label for="tm-m">Minutes</label><input class="input" id="tm-m" type="number" min="0" max="59" step="1" inputmode="numeric" value=""></div></div>` : ''}
      ${gone ? '<div class="field"><label for="tm-g">Game</label><input class="input" id="tm-g" placeholder="Search your library" autocomplete="off"></div>' : ''}
      <p class="fx-warn" id="tm-err" role="alert" hidden></p></form>`,
    foot: '<button class="btn danger" data-tm-discard>Discard</button><span class="grow"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-tm-save>Save</button>',
    onMount(el, close) {
      if (gone) gamePicker(el.querySelector('#tm-g'), (g) => { picked = g; });
      const err = el.querySelector('#tm-err');
      const say = (text) => { err.textContent = text; err.hidden = !text; };
      const save = async () => {
        const extra = {};
        if (long) {
          const h = Number(el.querySelector('#tm-h').value || 0); const m = Number(el.querySelector('#tm-m').value || 0);
          extra.minutes = h * 60 + m;
          if (!Number.isInteger(h) || !Number.isInteger(m) || extra.minutes < 1) return say('Enter how long you played, in whole hours and minutes.');
        }
        if (gone) {
          if (!picked) return say('Pick a game first.');
          extra.game_id = picked.id; extra.expected_game = expectedGame(picked);
        }
        say('');
        try { if (await stop(extra)) close(); } catch (e) { say(e.message); }
      };
      el.querySelector('#tm-form').addEventListener('submit', (e) => { e.preventDefault(); save(); });
      el.querySelector('[data-tm-save]').addEventListener('click', save);
      el.querySelector('[data-tm-discard]').addEventListener('click', async () => {
        try { await api(`/timer?${new URLSearchParams({ id: timer.id })}`, { method: 'DELETE' }); close(); take(null); toast('Timer discarded'); } catch (e) { say(e.message); }
      });
    },
  });
}

/** Start timing a game. A game an account already counts, or a timer already running, asks first. */
export async function startTimer(g, { anyway = false } = {}) {
  try {
    const r = await change('/start', { game_id: g.id, expected_game: expectedGame(g), anyway });
    if (!r) return;
    haptic('success');
    if (r.mine === asked) take(r.answer);
    toast(`Timing ${g.title}`);
  } catch (e) {
    const code = e.data?.code;
    if (code === 'already_counted') {
      if (await confirmBox(esc(e.message), { title: 'Count this play twice?', ok: 'Time it anyway' })) return startTimer(g, { anyway: true });
      return;
    }
    if (code === 'timer_running') {
      take(e.data.timer);
      if (timer.game?.id === g.id) return toast('This game is already being timed');
      if (!await confirmBox(`${esc(timer.title)} is being timed now (${clockText(seconds())}). Stop it, save its time and start ${esc(g.title)}?`, { title: 'Switch the timer?', ok: 'Stop and start' })) return;
      await stopPressed();
      if (!timer) await startTimer(g, { anyway });
      return;
    }
    fail(e);
  }
}

/** Start with no game in hand: search for one. */
export function startTimerSheet() {
  if (readOnly()) return;
  let picked = null;
  modal({
    title: 'Start a timer',
    autofocus: true,
    body: '<form class="stack" id="tm-start"><p class="muted" style="margin:0">Times your play while you play it. Best for consoles and games no linked account counts.</p><div class="field"><label for="tm-pick">Game</label><input class="input" id="tm-pick" placeholder="Search your library" autocomplete="off"></div></form>',
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" data-tm-go disabled>Start</button>',
    onMount(el, close) {
      const go = el.querySelector('[data-tm-go]');
      gamePicker(el.querySelector('#tm-pick'), (g) => { picked = g; go.disabled = !g; });
      const start = () => { if (picked) { close(); startTimer(picked); } };
      go.addEventListener('click', start);
      el.querySelector('#tm-start').addEventListener('submit', (e) => { e.preventDefault(); start(); });
    },
  });
}

document.addEventListener('click', (e) => {
  const b = e.target.closest?.('#timer-bar [data-tm]');
  if (!b || !timer) return;
  if (b.dataset.tm === 'stop') stopPressed(); else pauseOrResume(b.dataset.tm);
});
// started or stopped on another device while this page was away
document.addEventListener('visibilitychange', () => { if (!document.hidden && $('#timer-bar')) refreshTimer(); });
