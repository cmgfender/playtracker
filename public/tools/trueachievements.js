// Vestigo: copy your TrueAchievements game collection, for Settings -> Import.
//
// Run it on your TrueAchievements game collection page (trueachievements.com/gamer/<you>/gamecollection),
// e.g. as a bookmarklet, signed in to TrueAchievements as yourself (a game's achievement page
// shows the signed-in gamer's unlocks). It reads the collection page by page, then each game's achievement list
// (yours: what you won, when, its Gamerscore), and copies the result to the clipboard as JSON -
// paste it into Vestigo's import box. It only reads pages you can see; nothing is sent anywhere.
//
// window.vestigoTA(options) does the work and returns the document; options:
//   platforms: ['Xbox 360', ...] only games on these TrueAchievements platforms (default: all)
//   titles:    [names] only these games
//   achievements: false = the collection only (no per-game lists)
//   pause:     ms between game pages (default 700: be kind to TrueAchievements)
//   onProgress(text)
(function () {
  const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  const num = (s) => { const n = Number(String(s ?? '').replace(/[^\d.]/g, '')); return Number.isFinite(n) && String(s ?? '').match(/\d/) ? n : null; };
  const pair = (s) => { const m = /([\d,]+)\s*\/\s*([\d,]+)/.exec(String(s ?? '')); return m ? [num(m[1]), num(m[2])] : [null, null]; };
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  // "18 Nov 26", "01 Oct 09 at 00:48", "Today", "Yesterday" -> "YYYY-MM-DD[THH:MM]" (as TrueAchievements shows it), or null
  const day = (s, now = new Date()) => {
    s = clean(s);
    const iso = (d, hm) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}${hm ? `T${hm}` : ''}`;
    let m = /^(today|yesterday)(?:\s+at\s+(\d{1,2}:\d{2}))?/i.exec(s);
    if (m) { const d = new Date(now); if (/yesterday/i.test(m[1])) d.setDate(d.getDate() - 1); return iso(d, m[2]?.padStart(5, '0')); }
    m = /(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{2,4})(?:\s+at\s+(\d{1,2}:\d{2}))?/.exec(s);
    if (!m || !(m[2].toLowerCase() in MONTHS)) return null;
    let y = Number(m[3]);
    if (y < 100) y += y > (now.getFullYear() % 100) + 1 ? 1900 : 2000;
    return iso(new Date(y, MONTHS[m[2].toLowerCase()], Number(m[1])), m[4]?.padStart(5, '0'));
  };
  const minutes = (s) => {
    s = clean(s);
    if (!s) return null;
    s = s.replace(/(\d),(\d)/g, '$1$2'); // "1,234 hrs"
    const h = /(\d+)\s*(?:hrs?|hours?)\b/i.exec(s); const mi = /(\d+)\s*(?:mins?|minutes?)\b/i.exec(s);
    return h || mi ? (h ? Number(h[1]) * 60 : 0) + (mi ? Number(mi[1]) : 0) : null;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** The rows of the collection table now shown. */
  function rows() {
    const table = [...document.querySelectorAll('table')].find((t) => /TITLE/.test(t.rows[0]?.innerText || '') && /ACHIEVEMENTS/.test(t.rows[0]?.innerText || ''));
    if (!table) return [];
    const head = [...table.rows[0].cells].map((c) => clean(c.innerText).toUpperCase());
    const col = (name) => head.indexOf(name);
    const out = [];
    for (const r of [...table.rows].slice(1)) {
      const link = r.querySelector('a[href*="/game/"]');
      if (!link) continue;
      const cell = (name) => (col(name) >= 0 ? r.cells[col(name)] : null);
      const imgs = [...(cell('PLATFORM')?.querySelectorAll('img') || [])].map((i) => i.alt || i.title).filter(Boolean);
      const [won, total] = pair(cell('ACHIEVEMENTS')?.innerText);
      const [gs, gsTotal] = pair(cell('GS')?.innerText);
      out.push({
        title: clean(cell('TITLE')?.innerText) || clean(link.innerText),
        platform: imgs[0] || null,
        url: link.getAttribute('href'),
        achievements_won: won, achievements_total: total, gamerscore_won: gs, gamerscore_total: gsTotal,
        minutes: minutes(cell('TIME PLAYED')?.innerText),
        started: day(cell('STARTED')?.innerText), completed: day(cell('COMPLETED')?.innerText), last_win: day(cell('LAST WIN')?.innerText),
        status: clean(cell('PLAY STATUS')?.innerText) || null,
      });
    }
    return out;
  }

  /** Every page of the collection (TrueAchievements pages it with AJAXList). */
  async function collection(onProgress) {
    const all = new Map();
    const missed = [];
    const sig = () => rows().map((r) => r.url).join('|');
    // the highest page number the pager shows now (it may show only the next few: read again each page)
    const lastShown = () => Math.max(1, ...[...document.querySelectorAll('.pagination a, .pager a, .pagination li, .pager li')].map((a) => Number(clean(a.innerText))).filter(Number.isFinite));
    let last = lastShown();
    for (let p = 1; p <= last; p++) {
      if (last > 1 && window.AJAXList?.Buttons) {
        const before = sig();
        window.AJAXList.Buttons('oGameCollectionP', String(p));
        // (page 1 may be the one shown already: then nothing changes, and a short wait is enough)
        let changed = false;
        for (let i = 0; i < (p === 1 ? 8 : 80); i++) { await sleep(250); if (sig() !== before) { changed = true; break; } }
        if (!changed && p > 1) { missed.push(p); onProgress?.(`Collection page ${p} did not load: skipped`); continue; }
        await sleep(400);
      }
      for (const r of rows()) all.set(r.url, r);
      last = Math.max(last, lastShown());
      onProgress?.(`Collection page ${p} of ${last}: ${all.size} games`);
    }
    const games = [...all.values()];
    if (missed.length) games.missed_pages = missed;
    return games;
  }

  /** One game's achievements for the gamer whose collection this is. */
  async function achievements(url) {
    let res;
    for (let tries = 0; ; tries++) {
      res = await fetch(url, { credentials: 'include' });
      // too many requests: wait and try again (at most 3 times), never keep asking
      if (res.status === 429 && tries < 3) { await sleep(30_000 * (tries + 1)); continue; }
      break;
    }
    if (!res.ok) throw new Error(`TrueAchievements answered ${res.status}`);
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return [...doc.querySelectorAll('li.w, li.nw')].map((li, i) => {
      const a = li.querySelector('a.title');
      const p = li.querySelector('p');
      const lock = clean(li.querySelector('.lock')?.textContent);
      const guide = li.querySelector('.lock a, a[href*="-achievement"]')?.getAttribute('href') || a?.getAttribute('href') || '';
      const id = /\/a(\d+)\//.exec(guide)?.[1] || null;
      const bar = li.querySelector('.progress-bar')?.getAttribute('data-af') || '';
      const won = li.classList.contains('w');
      return {
        ta_id: id, name: clean(a?.textContent) || null, description: clean(p?.textContent) || null,
        points: num(p?.getAttribute('data-bf')), rarity: num(/\(([\d.]+)%/.exec(bar)?.[1]),
        unlocked: won, unlocked_at: won ? day(lock.split(' - ')[0]) : null, sort: i,
      };
    }).filter((x) => x.name);
  }

  window.vestigoTA = async function vestigoTA({ platforms = null, titles = null, achievements: withAch = true, pause = 700, onProgress = (t) => console.log(t) } = {}) {
    const gamer = /\/gamer\/([^/]+)\//.exec(location.pathname)?.[1] || null;
    let games = await collection(onProgress);
    if (platforms) games = games.filter((g) => platforms.includes(g.platform));
    if (titles) { const want = new Set(titles.map((t) => t.toLowerCase())); games = games.filter((g) => want.has(g.title.toLowerCase())); }
    if (withAch) {
      let n = 0;
      for (const g of games) {
        n++;
        if (!g.achievements_won) continue; // nothing won: the counts say it all
        try {
          g.achievements = await achievements(g.url);
          // (the list shows the signed-in gamer's unlocks: on someone else's collection it would not be theirs)
          const won = g.achievements.filter((a) => a.unlocked).length;
          if (!g.achievements.length) g.error = 'No achievement list on the game page';
          else if (g.achievements_won != null && won !== g.achievements_won) g.mismatch = { listed: won, collection: g.achievements_won };
        } catch (e) { g.error = String(e.message || e); }
        onProgress(`Achievements ${n} of ${games.length}: ${g.title}`);
        await sleep(pause);
      }
    }
    const out = { source: 'trueachievements', version: 1, gamer, read_at: new Date().toISOString(), games };
    if (games.missed_pages) out.missed_pages = games.missed_pages;
    return out;
  };

  // run as a bookmarklet: read everything, copy it
  if (!window.vestigoTAQuiet) {
    window.vestigoTA({ onProgress: (t) => { document.title = t; } }).then(async (doc) => {
      const text = JSON.stringify(doc);
      try { await navigator.clipboard.writeText(text); alert(`Copied ${doc.games.length} games from TrueAchievements. Paste them into Vestigo: Settings -> Import.`); } catch {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        a.download = 'trueachievements.json';
        a.click();
      }
    });
  }
})();
