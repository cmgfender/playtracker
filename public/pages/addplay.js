// "Add past play": a time you played a game that Vestigo didn't see, one question at a time. Where
// (the consoles it was on, the likely one first), when (when it came out, a year or two later, a
// year you pick, one of your eras, or you don't remember), about how long (its typical times) and whether you
// finished it, then what your library will show, then Save, with Undo. Nothing is typed unless you
// choose to.
//
// On a remake, remaster or re-release whose original came out years before (Metal Gear Solid 4's
// Master Collection, 2026; the PS3 game, 2008), the original's consoles come first: a play of the
// 2008 release lands on this same page, in 2008, saying which release it was (release: "original").
import { esc, fmtMin, icon, api, modal, rerender, stillWanted } from '../app.js';
import { consoleIndex, consoleOf, LAUNCH } from '../playtext.js';
import { changeToast } from './fix.js';
import { BRAND } from '../brand.js';
import { myEras, eraYears } from './when.js';

const thisYear = () => new Date().getFullYear();

/** A play as one line: "PlayStation 3 · 2008 · the 2008 release". */
const yearsOf = (a, b) => { const x = a ? new Date(a).getFullYear() : null; const y = b ? new Date(b).getFullYear() : x; return x && y && x !== y ? `${x} – ${y}` : String(x || y || ''); };

/**
 * Open "Add past play" for game g (the game page's data). opts.release: 'original' starts on the
 * original's consoles (the button "Played the 2008 release?"); opts.onSame(entryId) is called when
 * the play may be the hours an account already counts from before tracking ("Yes, it's those").
 */
export async function addPlaySteps(g, { release = null, onDone = rerender, onSame = null, onType = null } = {}) {
  const wanted = stillWanted();
  // what to offer: worked out by the server (the iPhone runs the same), IGDB's consoles where it is set up
  const [opt, plats, eras] = await Promise.all([api(`/games/${g.id}/play-options`), api('/playthroughs/platforms').catch(() => ({ items: [] })), myEras()]);
  if (!wanted()) return;
  const idx = consoleIndex(plats.items);
  const orel = opt.releases.find((r) => r.release === 'original') || null;
  const trel = opt.releases.find((r) => r.release === 'this');
  const o = opt.original;
  const vYear = trel?.year || null;
  const vName = o ? (trel.kind === 'remake' ? `the ${vYear} remake` : trel.kind === 'remaster' ? `the ${vYear} remaster` : `the ${vYear} version`) : '';
  const ttb = opt.typical;
  const st = { step: 'where', on: null, rel: release === 'original' && o ? 'original' : null, when: null, year: null, era: null, minutes: null, finished: null, separate: false };
  const origOn = orel?.consoles || []; const thisOn = trel?.consoles || [];
  const relYear = () => (st.rel === 'original' ? o.year : vYear);
  const option = (attrs, label, small = '', pick = false) => `<button type="button" class="ap-opt${pick ? ' pick' : ''}" ${attrs}><span class="ap-l">${label}</span>${small ? `<small>${small}</small>` : ''}</button>`;
  const head = (n, q) => `<p class="ap-step">Add past play${n ? ` · ${n} of ${askFin() ? 4 : 3}` : ''}</p><h3 class="ap-q">${q}</h3>`;
  const title = esc(o ? o.title.replace(/\s*\((?:19|20)\d{2}\)$/, '') : g.title);

  function where() {
    const grid = (cs, rel, small, pickOne) => `<div class="ap-grid">${cs.map((c) => option(`data-on="${esc(c.platform)}" data-rel="${rel}"`, esc(c.label), small, pickOne && cs.length === 1)).join('')}</div>`;
    const body = o
      ? `<p class="ap-group">The ${o.year} release${o.game_id ? ' · has its own page' : ''}</p>${grid(origOn.slice(0, 4), 'original', '', true)}
         <p class="ap-group">${esc(vName[0].toUpperCase() + vName.slice(1))}</p>${grid(thisOn.slice(0, 4), 'this', '', false)}`
      : grid(thisOn, 'this', vYear ? `${vYear} or later` : '', false);
    return `${head(1, `Where did you play ${title}?`)}
      ${body}
      ${option('data-pick-on', 'Something else', 'Type the console')}
      <div class="ap-other" hidden><input class="input" list="ap-cons" placeholder="Nintendo 64, PS2, a friend’s Xbox…" aria-label="Console"><datalist id="ap-cons">${plats.items.map((p) => `<option value="${esc(p.label)}">`).join('')}</datalist><button type="button" class="btn primary" data-on-typed>Next</button></div>
      ${onType ? '<p class="ap-alt"><button type="button" class="link linkbtn" data-type-it>Or type it in your own words</button></p>' : ''}`;
  }
  // your eras that weren't over before this release came out, newest first
  const releaseDay = () => {
    const rel = st.rel === 'original' ? orel : trel;
    return rel?.release_days?.[st.platform] || rel?.release_on || (relYear() ? relYear() + '-01-01' : '');
  };
  const fit = () => eras.filter((e) => !e.to || e.to >= releaseDay()).reverse();
  function when() {
    const y = relYear();
    const now = thisYear();
    const opts = [];
    if (y) opts.push(option('data-when="release"', 'When it came out', String(y), true));
    if (y && y + 1 <= now) opts.push(option('data-when="later"', 'A year or two later', `${y + 1}${y + 2 <= now ? ` – ${y + 2}` : ''}`));
    const years = []; for (let x = now; x >= (y || 1975); x--) years.push(x);
    return `${head(2, `When did you play it on ${esc(st.label)}?`)}
      ${opts.join('')}
      <div class="ap-opt ap-year"><span class="ap-l">Pick a year</span><select class="input" aria-label="Year" data-year><option value="">Year</option>${years.map((x) => `<option>${x}</option>`).join('')}</select></div>
      ${fit().length ? `<div class="ap-opt ap-year"><span class="ap-l">One of your eras</span><select class="input" aria-label="Era" data-era><option value="">Era</option>${fit().map((e) => `<option value="${e.id}">${esc(e.name)} (${eraYears(e)})</option>`).join('')}</select></div>` : ''}
      ${option('data-when="none"', 'I don’t remember')}`;
  }
  function long() {
    const t = ttb ? [['main', 'Story only'], ['extra', 'Plus extras'], ['complete', 'Everything']].filter(([k]) => ttb[k] > 0).map(([k, l]) => [l, ttb[k]]) : [];
    const rough = t.length ? t : [['A few hours', 3 * 60], ['About 10 hours', 600], ['About 30 hours', 1800], ['About 100 hours', 6000]];
    return `${head(3, 'About how long did you play?')}
      <div class="ap-grid">${rough.map(([l, m]) => option(`data-min="${Math.round(m)}"`, l, t.length ? `~${fmtMin(m, { short: true })}` : '')).join('')}
        ${option('data-min="typed"', 'Type hours')}</div>
      <div class="ap-other" data-hours hidden><input class="input" type="number" min="0" max="10000" inputmode="decimal" placeholder="Hours" aria-label="Hours"><button type="button" class="btn primary" data-hours-go>Next</button></div>
      ${option('data-min="0"', 'Not sure')}`;
  }
  // (asked only when the game isn't marked finished already)
  const askFin = () => opt.ask_finished;
  const fin = () => `${head(4, 'Did you finish it?')}
      ${option('data-fin="yes"', 'Yes', st.when==='none' ? 'No finish date needed' : 'Use the end of this play')}
      ${option('data-fin="more"', 'I beat it and kept playing', 'Keep the finish date separate. Count my time once.')}${option('data-fin="no"', 'No')}${option('data-fin="unsure"', 'Not sure')}`;
  function body() {
    const b = { platform: st.platform, separate: st.separate };
    if (st.rel === 'original') b.release = 'original';
    if (st.when === 'release') { if (st.rel === 'original' || !opt.has_release_date) b.year = relYear(); else b.at_release = true; }
    if (st.when === 'later') { const y = relYear(); b.first_played_at = `${y + 1}-01-01`; b.last_played_at = y+2>=thisYear() ? Date.now() : `${y+2}-12-31`; b.coarse = true; }
    if (st.when === 'year') b.year = st.year;
    if (st.when === 'era') {
      const day = releaseDay();
      b.first_played_at = st.era.from < day ? day : st.era.from;
      b.last_played_at = st.era.to && st.era.to < new Date().toISOString().slice(0, 10) ? st.era.to : Date.now();
      b.coarse = true;
    }
    if (st.minutes) b.minutes = st.minutes;
    if (st.finished === 'yes' || st.finished === 'more') b.status = 'beaten';
    if (st.finished === 'more') b.kept_playing = true;
    return b;
  }
  const playLine = () => [st.label, st.when === 'release' ? relYear() : st.when === 'later' ? `${relYear() + 1}${relYear() + 2 <= thisYear() ? ` – ${relYear() + 2}` : ''}` : st.when === 'year' ? st.year : st.when === 'era' ? `${st.era.name} (${eraYears(st.era)})` : 'no date', st.finished === 'more' ? 'beat it and kept playing' : st.finished === 'yes' ? 'finished' : ''].filter(Boolean).join(' · ');
  function check(p) {
    // the original is in your library: the play goes on its page, not this one
    if (st.rel === 'original' && o.game_id) {
      return `<h3 class="ap-q">${esc(o.title)} will show</h3>
      <div class="ap-prev"><div class="ap-line new"><span>${esc(playLine())}<br><small>new</small></span><b>${st.minutes ? `~${fmtMin(st.minutes)}` : 'no hours'}</b></div></div>
      <p class="small muted">${esc(o.title)} is in your library, so this play goes on its page. This page keeps its own hours. You can undo it.</p>`;
    }
    const e = p.effect?.games?.find((x) => x.id === g.id) || p.effect?.games?.[0];
    const before = e?.before?.minutes ?? g.minutes ?? 0; const after = e?.after?.minutes ?? before;
    const others = g.entries.filter((x) => !x.excluded).map((x) => `<div class="ap-line"><span>${esc(x.played_on || x.platform_label || x.account_name || x.platform)}${yearsOf(x.first_played_at, x.last_played_at) ? ` · ${yearsOf(x.first_played_at || x.last_played_at, x.last_played_at)}` : ''}</span><b>${fmtMin(x.playtime_min)}</b></div>`);
    return `<h3 class="ap-q">Your library will show</h3>
      <div class="ap-prev"><div class="ap-line new"><span>${esc(playLine())}${st.rel === 'original' ? `<br><small>the ${o.year} release · new</small>` : '<br><small>new</small>'}</span><b>${st.minutes ? `~${fmtMin(st.minutes)}` : 'no hours'}</b></div>
        ${others.join('')}
        <div class="ap-line ap-total"><span>Total</span><b>${fmtMin(after)}</b></div></div>
      <p class="small muted">${st.when==='none' ? (st.minutes ? 'Hours count toward your total. No dates will be added.' : 'No dates or hours will be added.') : st.finished==='more' ? 'Your time includes play after the ending. No finish date will be added.' : 'Only this play will be added.'} You can undo it.</p>`;
  }
  function problem(err) {
    if (err.data?.code === 'same_play_possible') {
      const of = err.data.offer;
      st.sameEntry = of.entry_id;
      return `<h3 class="ap-q">Is this the same play?</h3><p>${esc(of.account_name)} already counts ${fmtMin(of.minutes)} of ${esc(g.title)} from before ${BRAND.name} was watching. Were those hours this play?</p>
        ${option('data-same="yes"', 'Yes, it’s those hours', 'Set when they were played instead')}${option('data-same="no"', 'No, it was another time', 'Add this play as well')}`;
    }
    return `<h3 class="ap-q">That can’t be added as it is</h3><p class="fx-warn">${icon('info', 'ic-inline')}${esc(err.message)}</p>`;
  }

  return modal({
    title: 'Add past play',
    cls: 'fx-sheet ap-sheet',
    body: '<div class="ap-body"></div>',
    foot: '<button class="btn ghost" data-ap-back hidden>Back</button><span class="grow"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-save hidden>Save</button>',
    onMount(el, close) {
      const out = el.querySelector('.ap-body');
      const back = el.querySelector("[data-ap-back]");
      const save = el.querySelector('[data-save]');
      const trail = [];
      let seq = 0;
      const go = async (step, push = true) => {
        if (push && st.step !== step) trail.push(st.step);
        st.step = step;
        back.hidden = !trail.length;
        save.hidden = step !== 'check';
        if (step === 'where') out.innerHTML = where();
        if (step === 'when') out.innerHTML = when();
        if (step === 'long') out.innerHTML = long();
        if (step === 'fin') out.innerHTML = fin();
        if (step === 'check') {
          const my = ++seq;
          save.disabled = true;
          out.innerHTML = '<p class="fx-note pulse">Working it out…</p>';
          try {
            const p = await api(`/games/${g.id}/playthroughs?dry_run=true`, { method: 'POST', body: body() });
            if (my !== seq || !el.isConnected) return;
            out.innerHTML = check(p);
            save.disabled = false;
          } catch (e) { if (my === seq && el.isConnected) { out.innerHTML = problem(e); save.hidden = true; } }
        }
        out.querySelector('.ap-q')?.setAttribute('tabindex', '-1');
        out.querySelector('.ap-q')?.focus({ preventScroll: true });
      };
      back.addEventListener('click', () => { const s = trail.pop(); if (s) go(s, false); });
      const setOn = (platform, label) => { st.platform = platform; st.label = label; go('when'); };
      out.addEventListener('click', (ev) => {
        const b = ev.target.closest('button');
        if (!b) return;
        if (b.dataset.typeIt != null) { close(); onType?.(); return; }
        if (b.dataset.on) { st.rel = b.dataset.rel === 'original' ? 'original' : null; setOn(b.dataset.on, b.querySelector('.ap-l').textContent); return; }
        if (b.dataset.pickOn != null) {
          const box = out.querySelector('.ap-other'); box.hidden = false; box.querySelector('input').focus(); return;
        }
        if (b.dataset.onTyped != null) {
          const v = out.querySelector('.ap-other input').value.trim();
          if (!v) return;
          const c = consoleOf(idx, v);
          // a console that was out when the original came out: a play of the original, else of this version
          st.rel = o && (LAUNCH[c?.platform] ?? 0) <= o.year + 1 && !['pc', 'mac', 'steam'].includes(c?.platform) ? 'original' : null;
          setOn(c?.platform || v, c?.label || v); return;
        }
        if (b.dataset.when) { st.when = b.dataset.when; st.era = null; go('long'); return; }
        if (b.dataset.fin) { st.finished = b.dataset.fin; go('check'); return; }
        if (b.dataset.min === 'typed') { const box = out.querySelector('[data-hours]'); box.hidden = false; box.querySelector('input').focus(); return; }
        const next = () => go(askFin() ? 'fin' : 'check');
        if (b.dataset.min != null) { st.minutes = Number(b.dataset.min) || null; next(); return; }
        if (b.dataset.hoursGo != null) { const h = Number(out.querySelector('[data-hours] input').value); if (!(h >= 0)) return; st.minutes = Math.round(h * 60) || null; next(); return; }
        if (b.dataset.same === 'no') { st.separate = true; go('check', false); return; }
        if (b.dataset.same === 'yes') { close(); onSame?.(st.sameEntry); }
      });
      out.addEventListener('change', (ev) => {
        if (ev.target.matches('[data-year]') && ev.target.value) { st.when = 'year'; st.year = Number(ev.target.value); st.era = null; go('long'); }
        if (ev.target.matches('[data-era]') && ev.target.value) { st.when = 'era'; st.era = eras.find((e) => String(e.id) === ev.target.value); go('long'); }
      });
      out.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter') return;
        if (ev.target.closest('[data-hours]')) out.querySelector('[data-hours-go]').click();
        else if (ev.target.closest('.ap-other')) out.querySelector('[data-on-typed]')?.click();
      });
      save.addEventListener('click', async () => {
        save.disabled = true;
        try {
          const r = await api(`/games/${g.id}/playthroughs`, { method: 'POST', body: body() });
          close();
          onDone();
          changeToast(r.change, onDone, `Added your ${st.label} play${st.when !== 'none' ? ` (${st.when === 'year' ? st.year : st.when === 'era' ? st.era.name : relYear()})` : ''}${r.added_to ? ` to ${r.added_to.title}` : ''}`);
        } catch (e) { out.innerHTML = problem(e); save.hidden = true; }
      });
      go('where', false);
    },
  });
}
