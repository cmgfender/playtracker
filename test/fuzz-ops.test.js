// Random operations against the whole app, with everything that must stay true checked after each:
// reports from a platform (more time, less time, a new title, a game gone), sessions logged, edited,
// converted and deleted, games merged, entries moved, split and excluded, history dated by hand and
// reset, settings switched, the clock moving on, fixes undone (the newest and old ones), playthroughs
// typed and questions answered (Same play?, Which days?, Still playing?), statuses and their dates set. Each seed is one library's life; a failure names the
// seed and the step, so it can be replayed (FUZZ_SEED=7 FUZZ_STEPS=400 node --test test/fuzz-ops.test.js).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clock, local, startApp, guardNetwork, restoreNetwork, totalsMismatch, rollupMismatch, DAY, HOUR, MIN } from './suite/helpers/sessions-stats-harness.js';
import { violations } from './helpers/tv-contract.js';

const SEEDS = process.env.FUZZ_SEED ? [Number(process.env.FUZZ_SEED)] : process.env.FUZZ_FROM ? Array.from({ length: Number(process.env.FUZZ_N || 10) }, (_, i) => Number(process.env.FUZZ_FROM) + i) : [1, 2, 3, 4, 5, 6];
const STEPS = Number(process.env.FUZZ_STEPS || 140);
const TITLES = ['Halo 3', 'Halo: Reach', 'Hades', 'Celeste', 'Portal 2', 'Stardew Valley', 'DARK SOULS III', 'Tetris Effect', 'Outer Wilds', 'Forza Horizon 5', 'Mass Effect 2', 'The Witcher 3: Wild Hunt'];

function rng(seed) { let s = seed * 2654435761 >>> 0; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

for (const seed of SEEDS) {
  describe(`a library's life, seed ${seed}`, () => {
    let h; let dir; let dbFile;
    // (a database on disk, so the library can be closed and opened again mid-life)
    before(async () => { guardNetwork(); clock.install(local(2025, 1, 6, 12)); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-fuzz-')); dbFile = path.join(dir, 'vestigo.db'); h = await startApp({ dbFile }); });
    after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); fs.rmSync(dir, { recursive: true, force: true }); });

    test(`${STEPS} random operations keep every total, rollup and page in agreement`, async () => {
      const r = rng(seed);
      const pick = (xs) => xs[Math.floor(r() * xs.length)];
      const int = (a, b) => a + Math.floor(r() * (b - a + 1));
      const log = [];
      const dayStr = () => { const d = new Date(clock.now - Math.floor(r() * 400) * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
      const accounts = [];
      const reported = new Map(); // account id -> Map ext -> { title, minutes }
      const q = (sql, ...a) => h.db.prepare(sql).all(...a);
      // (a refusal is an answer: 4xx is fine, 5xx never)
      const call = async (method, path, body) => {
        const res = await h.call(method, path, body);
        assert.ok(res.status < 500, `${method} ${path} ${JSON.stringify(body)} -> ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
        return res;
      };
      const ops = {
        async account() {
          if (accounts.length >= 3) return 'skip';
          const a = (await call('POST', '/accounts', { platform: 'custom', name: `acct ${accounts.length + 1}`, config: {} })).body;
          accounts.push(a.id); reported.set(a.id, new Map());
          return `account ${a.id}`;
        },
        async report() {
          if (!accounts.length) return ops.account();
          const acc = pick(accounts); const known = reported.get(acc);
          const games = [];
          for (let i = 0, n = int(1, 4); i < n; i++) {
            const ext = `g${int(1, 9)}`;
            if (games.some((g) => g.id === ext)) continue;
            const was = known.get(ext);
            const roll = r();
            // more time (usually), the same, or less (a platform correcting itself)
            const minutes = !was ? int(0, 900) : roll < 0.7 ? was.minutes + int(1, 240) : roll < 0.85 ? was.minutes : Math.max(0, was.minutes - int(1, 120));
            const title = was && r() < 0.9 ? was.title : pick(TITLES);
            const g = { id: ext, title, playtime_minutes: minutes };
            if (r() < 0.6) g.last_played_at = clock.now - int(0, 6) * HOUR;
            games.push(g); known.set(ext, { title, minutes });
          }
          const res = await call('POST', `/accounts/${acc}/report`, { games });
          return `report ${acc} ${JSON.stringify(games)} -> ${res.status}`;
        },
        async add() { const res = await call('POST', '/games', { title: pick(TITLES), merge: r() < 0.5 }); return `add -> ${res.body.id}`; },
        async session() {
          const g = pick(q('SELECT id FROM games'));
          if (!g) return ops.add();
          const minutes = int(1, 300); const start = clock.now - int(0, 40) * DAY - int(0, 23) * HOUR - minutes * MIN;
          const res = await call('POST', '/sessions', { game_id: g.id, minutes, started_at: start, ...(r() < 0.3 ? { note: 'n' } : {}) });
          return `session game ${g.id} ${minutes}m -> ${res.status}`;
        },
        async editSession() {
          const s = pick(q("SELECT id, minutes, started_at FROM sessions WHERE source != 'inferred'"));
          if (!s) return 'skip';
          const body = pick([{ minutes: int(1, 400) }, { started_at: (s.started_at || clock.now) - int(1, 72) * HOUR }, { kind: pick(['play', 'baseline']) }, { note: 'edited' }, { ended_at: clock.now - int(0, 48) * HOUR }]);
          const res = await call('PATCH', `/sessions/${s.id}`, body);
          return `edit session ${s.id} ${JSON.stringify(body)} -> ${res.status}`;
        },
        async deleteSession() {
          const s = pick(q("SELECT id FROM sessions WHERE source != 'inferred'"));
          if (!s) return 'skip';
          return `delete session ${s.id} -> ${(await call('DELETE', `/sessions/${s.id}`)).status}`;
        },
        async bulk() {
          const all = q("SELECT id FROM sessions WHERE source != 'inferred' ORDER BY id").map((x) => x.id); const ids = [...new Set([pick(all), pick(all), pick(all)])].filter((x) => x != null);
          if (!ids.length) return 'skip';
          const action = pick(['baseline', 'play', 'delete']);
          return `bulk ${action} ${ids} -> ${(await call('POST', '/sessions/bulk', { ids, action })).status}`;
        },
        async merge() {
          const ga = q('SELECT id FROM games ORDER BY id'); const a1 = pick(ga); const gs = ga.length < 2 ? [] : [a1, pick(ga.filter((x) => x !== a1))];
          if (gs.length < 2) return 'skip';
          return `merge ${gs[1].id} into ${gs[0].id} -> ${(await call('POST', `/games/${gs[0].id}/merge`, { source_ids: [gs[1].id] })).status}`;
        },
        async move() {
          const e = pick(q('SELECT id FROM entries')); const g = pick(q('SELECT id FROM games'));
          if (!e || !g) return 'skip';
          return `move entry ${e.id} to game ${g.id} -> ${(await call('POST', `/entries/${e.id}/move`, { game_id: g.id })).status}`;
        },
        async split() {
          const e = pick(q('SELECT id FROM entries'));
          if (!e) return 'skip';
          return `split entry ${e.id} -> ${(await call('POST', `/entries/${e.id}/split`, {})).status}`;
        },
        async exclude() {
          const e = pick(q('SELECT id, excluded FROM entries'));
          if (!e) return 'skip';
          return `entry ${e.id} excluded=${!e.excluded} -> ${(await call('PATCH', `/entries/${e.id}`, { excluded: !e.excluded })).status}`;
        },
        async playtime() {
          const e = pick(q('SELECT id, playtime_min FROM entries'));
          if (!e) return 'skip';
          const total = Math.max(0, e.playtime_min + int(-60, 200));
          return `entry ${e.id} playtime ${total} -> ${(await call('POST', `/entries/${e.id}/playtime`, { playtime_minutes: total })).status}`;
        },
        async history() {
          const e = pick(q('SELECT id FROM entries WHERE baseline_min > 0'));
          if (!e) return 'skip';
          const end = clock.now - int(1, 400) * DAY; const start = end - int(1, 900) * DAY;
          const body = pick([{ first_played_at: start, last_played_at: end }, { first_played_at: start }, { last_played_at: end }, { first_played_at: start, last_played_at: end, coarse: true }, { mode: 'undated' }, { mode: 'auto' }, { reset: true },
            { acknowledge: true }, { minutes: int(0, 2000) }, { first_played_at: end, last_played_at: start }, { first_played_at: clock.now + 30 * DAY }]);
          return `history entry ${e.id} ${JSON.stringify(body)} -> ${(await call('PATCH', `/entries/${e.id}/history`, body)).status}`;
        },
        async game() {
          const g = pick(q('SELECT id FROM games'));
          if (!g) return 'skip';
          const body = pick([{ status: pick(['playing', 'backlog', 'completed', 'beaten', 'dropped', 'unset', 'wishlist']) }, { title: pick(TITLES) }, { hidden: r() < 0.5 }, { rating: int(1, 10) }, { merge_locked: r() < 0.5 }, { notes: 'x' }]);
          return `game ${g.id} ${JSON.stringify(body)} -> ${(await call('PATCH', `/games/${g.id}`, body)).status}`;
        },
        async deleteGame() {
          const g = pick(q('SELECT id FROM games'));
          if (!g || r() < 0.6) return 'skip';
          return `delete game ${g.id} -> ${(await call('DELETE', `/games/${g.id}`)).status}`;
        },
        async settings() {
          const body = pick([{ assumed_hours: r() < 0.5 }, { week_starts_on: int(0, 1) }, { history_max_day_minutes: pick([240, 480, 720]) }]);
          return `settings ${JSON.stringify(body)} -> ${(await call('PUT', '/settings', body)).status}`;
        },
        async reinfer() { return `reinfer -> ${(await call('POST', '/history/reinfer', {})).status}`; },
        async era() { return `era -> ${(await call('POST', '/legends/eras', { name: `Era ${int(1, 99)}`, from: `${int(2019, 2025)}-0${int(1, 9)}`, to: r() < 0.5 ? '' : '2025-12' })).status}`; },
        async wait() { clock.advance(int(1, 72) * HOUR); return 'time passes'; },
        // months pass (an account left alone), or the clock is set back an hour (a daylight-saving night, a corrected clock)
        async longWait() { const d = r() < 0.85 ? int(20, 200) * DAY : -HOUR; clock.advance(d); return `clock ${d > 0 ? `+${d / DAY} days` : '-1 hour'}`; },
        // presence: a game seen running, still running, or nothing running any more
        async presence() {
          if (!accounts.length) return 'skip';
          const acc = pick(accounts); const known = [...reported.get(acc).entries()];
          const playing = r() < 0.35 || !known.length ? [] : [pick(known)].map(([id, g]) => ({ id, title: g.title, ...(r() < 0.3 ? { device: 'Console' } : {}) }));
          const res = await call('POST', `/accounts/${acc}/presence`, { playing, interval_sec: pick([60, 120, 300]) });
          if (r() < 0.6) clock.advance(int(2, 40) * MIN);
          return `presence ${acc} ${JSON.stringify(playing)} -> ${res.status}`;
        },
        // a file from elsewhere: rows with or without a platform, an account, hours, dates, sessions
        async importRows() {
          const rows = [];
          for (let i = 0, n = int(1, 5); i < n; i++) {
            const row = { title: pick(TITLES) };
            if (r() < 0.7) row.platform = pick(['steam', 'custom', 'manual', 'switch', 'PC', 'xbox', '']);
            if (r() < 0.3) row.account = pick(['acct 1', 'acct 2', 'Someone']);
            if (r() < 0.8) row[pick(['playtime_minutes', 'playtime_hours'])] = int(0, 300);
            if (r() < 0.4) row.last_played = new Date(clock.now - int(0, 900) * DAY).toISOString();
            if (r() < 0.3) row.first_played = new Date(clock.now - int(300, 2000) * DAY).toISOString();
            if (r() < 0.3) row.status = pick(['playing', 'completed', 'backlog', 'nonsense']);
            if (r() < 0.2) row.excluded = r() < 0.5;
            if (r() < 0.2) row.copy = int(1, 3);
            if (r() < 0.35) row.sessions = Array.from({ length: int(1, 3) }, () => ({ started_at: new Date(clock.now - int(1, 600) * DAY - int(0, 23) * HOUR).toISOString(), minutes: int(1, 200) }));
            if (r() < 0.2) row.history = pick([{ mode: 'undated' }, { mode: 'auto', start: new Date(clock.now - 900 * DAY).toISOString(), end: new Date(clock.now - 400 * DAY).toISOString() }]);
            rows.push(row);
          }
          const dry = r() < 0.15;
          const res = await call('POST', `/import${dry ? '?dry_run=true' : ''}`, r() < 0.5 ? { games: rows } : rows);
          return `import${dry ? ' (dry run)' : ''} ${JSON.stringify(rows).slice(0, 400)} -> ${res.status}`;
        },
        // (the scan of Dec 2026: Undo, and the questions you answer, were never part of a life before)
        async playthrough() {
          const g = pick(q('SELECT id FROM games'));
          if (!g) return 'skip';
          const body = pick([{ platform: pick(['PS2', 'Nintendo 64', 'PC', 'Xbox 360', 'Switch']), year: int(1998, 2024), minutes: int(0, 3000), separate: r() < 0.7 },
            { platform: 'PS2', first_played_at: clock.now - int(400, 4000) * DAY, last_played_at: clock.now - int(10, 399) * DAY, minutes: int(1, 900), separate: true },
            { plays: [{ platform: 'PC', year: int(2000, 2010), minutes: int(10, 500) }, { platform: 'PC', year: int(2011, 2020) }], separate: true }]);
          const res = await call('POST', `/games/${g.id}/playthroughs`, body);
          return `playthrough game ${g.id} ${JSON.stringify(body)} -> ${res.status} ${JSON.stringify(res.body).slice(0, 120)}`;
        },
        async samePlay() {
          const items = (await call('GET', '/same-play')).body.items || [];
          const it = pick(items);
          if (!it) return 'skip';
          const body = it.playthrough_id != null ? { playthrough_id: it.playthrough_id, entry_id: it.entry_id, same: r() < 0.5 } : { entry_id: it.entry_id, answer: pick(['most', 'account', 'separate']) };
          const res = await call('POST', '/same-play', body);
          return `same-play ${JSON.stringify(body)} -> ${res.status} ${JSON.stringify(res.body).slice(0, 120)}`;
        },
        async whichDays() {
          const items = (await call('GET', '/which-days')).body.items || [];
          const it = pick(items);
          if (!it) return 'skip';
          let body = { key: it.key, answer: 'keep' };
          if (r() < 0.6 && it.days?.length) {
            const days = {}; let left = it.minutes;
            it.days.forEach((d, i) => { const k = d.day || d; const m = i === it.days.length - 1 ? left : Math.min(left, int(0, left)); days[k] = m; left -= m; });
            body = { key: it.key, days };
          }
          const res = await call('POST', '/which-days', body);
          return `which-days ${JSON.stringify(body).slice(0, 200)} -> ${res.status} ${JSON.stringify(res.body).slice(0, 120)}`;
        },
        async stillPlaying() {
          const items = (await call('GET', '/still-playing')).body.items || [];
          const it = pick(items);
          if (!it) return 'skip';
          const res = await call('POST', '/still-playing', { game_id: it.game_id ?? it.id, answer: pick(['playing', 'paused', 'beaten', 'dropped']) });
          return `still-playing -> ${res.status}`;
        },
        async undo() {
          const c = pick(q('SELECT id FROM changes WHERE undone_at IS NULL ORDER BY id DESC LIMIT 6'));
          if (!c) return 'skip';
          const res = await call('POST', `/changes/${c.id}/undo`, {});
          return `undo change ${c.id} -> ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`;
        },
        async undoOld() {
          const c = pick(q('SELECT id FROM changes WHERE undone_at IS NULL ORDER BY id'));
          if (!c) return 'skip';
          const res = await call('POST', `/changes/${c.id}/undo`, {});
          return `undo old change ${c.id} -> ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`;
        },
        // the server stopped and started again on the same database
        async restart() { await h.close(); h = await startApp({ dbFile }); return 'restart'; },
        async deleteAccount() {
          if (accounts.length < 2 || r() < 0.5) return 'skip';
          const acc = accounts.splice(Math.floor(r() * accounts.length), 1)[0];
          reported.delete(acc);
          return `delete account ${acc} -> ${(await call('DELETE', `/accounts/${acc}${r() < 0.5 ? '?keep=true' : ''}`)).status}`;
        },
        async statusOp() {
          const gs = h.db.prepare('SELECT id FROM games ORDER BY id').all(); if (!gs.length) return 'skip'; const g = pick(gs);
          const st = pick(['backlog', 'playing', 'paused', 'beaten', 'completed', 'dropped', 'wishlist', 'unset']);
          const body = { status: st };
          if (r() < 0.3) body[pick(['started_on', 'beaten_on', 'completed_on', 'dropped_on'])] = pick([null, '2019', '2024-03', '2024-03-07', dayStr()]);
          const res = await call('PATCH', `/games/${g.id}`, body);
          return `status ${g.id} ${JSON.stringify(body)} -> ${res.status}`;
        },
        async datesOp() {
          const gs = h.db.prepare('SELECT id FROM games ORDER BY id').all(); if (!gs.length) return 'skip'; const g = pick(gs);
          const body = {};
          for (const k of ['started_on', 'beaten_on', 'completed_on', 'dropped_on']) if (r() < 0.4) body[k] = pick([null, '2018', '2019-06', '2020-01-15', '2024', dayStr()]);
          if (!Object.keys(body).length) body.beaten_on = '2021';
          const res = await call('PATCH', `/games/${g.id}/dates`, body);
          return `dates ${g.id} ${JSON.stringify(body)} -> ${res.status}`;
        },
        // two things at once (a sync finishing while a session is logged)
        async parallel() {
          const names = [pick(['report', 'session', 'presence', 'editSession', 'game', 'history', 'playtime']), pick(['report', 'session', 'presence', 'exclude', 'merge', 'move'])];
          const out = await Promise.all(names.map((n) => ops[n]()));
          return `at once: ${names.join(' + ')} :: ${out.join(' || ').slice(0, 500)}`;
        },
      };
      const weighted = ['report', 'report', 'report', 'report', 'session', 'session', 'session', 'wait', 'wait', 'wait', 'add', 'editSession', 'editSession', 'deleteSession', 'bulk', 'merge', 'move', 'split', 'exclude', 'playtime',
        'history', 'history', 'game', 'game', 'deleteGame', 'settings', 'reinfer', 'era', 'account',
        'presence', 'presence', 'presence', 'importRows', 'importRows', 'restart', 'longWait', 'deleteAccount', 'parallel', 'parallel', 'undo', 'undo', 'undoOld', 'playthrough', 'samePlay', 'whichDays', 'stillPlaying', 'statusOp', 'statusOp', 'datesOp', 'datesOp', 'undo', 'undoOld'];

      if (process.env.FUZZ_FOCUS) { weighted.length = 0; weighted.push(...process.env.FUZZ_FOCUS.split(',')); }
      const check = async (step) => {
        const where = `seed ${seed}, step ${step}:\n${log.slice(-8).join('\n')}\n`;
        assert.deepEqual(totalsMismatch(h.db), [], `entry totals equal their sessions; ${where}`);
        assert.deepEqual(rollupMismatch(h.db), { bad: [], orphans: 0, stale: 0, pending: 0 }, `rollups equal sessions; ${where}`);
        const one = (sql) => h.db.prepare(sql).get();
        assert.equal(one('SELECT COUNT(*) n FROM sessions WHERE minutes < 0 OR minutes IS NULL').n, 0, `no negative session; ${where}`);
        assert.equal(one('SELECT COUNT(*) n FROM entries WHERE playtime_min < 0 OR baseline_min < 0 OR baseline_min > playtime_min').n, 0, `history within the total; ${where}`);
        assert.equal(one('SELECT COUNT(*) n FROM entries e LEFT JOIN games g ON g.id = e.game_id WHERE g.id IS NULL').n, 0, `no entry without its game; ${where}`);
        assert.equal(one('SELECT COUNT(*) n FROM sessions s LEFT JOIN entries e ON e.id = s.entry_id WHERE e.id IS NULL').n, 0, `no session without its entry; ${where}`);
        assert.equal(one('SELECT COUNT(*) n FROM games g WHERE NOT EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id)').n, 0, `no game without an entry; ${where}`);
        assert.equal(one('SELECT COUNT(*) n FROM play_days WHERE minutes < 0 OR minutes > 1440.5').n, 0, `no day of more than 24 hours for one session; ${where}`);
        const backwards = h.db.prepare("SELECT id, entry_id, source, minutes, started_at, ended_at, window_start, window_end, confidence, note FROM sessions WHERE kind = 'play' AND source != 'inferred' AND started_at IS NOT NULL AND ended_at IS NOT NULL AND ended_at < started_at").all();
        if (backwards.length && process.env.FUZZ_DEBUG) {
          const e = h.db.prepare('SELECT id, account_id, ext_id, playtime_min, last_played_at FROM entries WHERE id = ?').get(backwards[0].entry_id);
          console.log('ENTRY', JSON.stringify(e));
          console.log('PRESENCE', JSON.stringify(h.db.prepare('SELECT * FROM presence WHERE account_id = ? AND ext_id = ? ORDER BY id').all(e.account_id, e.ext_id)));
          console.log('SESSIONS', JSON.stringify(h.db.prepare("SELECT id, kind, source, minutes, started_at, ended_at, window_start, window_end, confidence, created_at FROM sessions WHERE entry_id = ? AND source != 'inferred' ORDER BY id").all(e.id)));
          console.log('LOG', log.filter((l) => /presence|report|longWait|restart|wait/.test(l)).slice(-14).join('\n'));
        }
        assert.deepEqual(backwards.map((x) => ({ ...x })), [], `no session ending before it starts (now ${clock.now}); ${where}`);
        { const cmp = (a, b) => { const n = Math.min(a.length, b.length); return a.slice(0, n) < b.slice(0, n) ? -1 : a.slice(0, n) > b.slice(0, n) ? 1 : 0; };
          for (const g of h.db.prepare('SELECT id, started_on s, beaten_on b, completed_on c, dropped_on d FROM games').all()) {
            for (const [x, y] of [['s', 'b'], ['s', 'c'], ['s', 'd'], ['b', 'c']]) if (g[x] && g[y]) assert.ok(cmp(g[y], g[x]) >= 0, `dates in order ${JSON.stringify(g)}; ${where}`);
            for (const k of ['s', 'b', 'c', 'd']) if (g[k]) assert.match(g[k], /^\d{4}(-\d{2}(-\d{2})?)?$/, `date shape; ${where}`);
          } }
        if (step % 10 && step !== STEPS) return;
        { const pl = (await call('GET', '/stats/lifetime')).body.games_played; const tc = (await call('GET', '/stats/trophy-case')).body.games; const lg = (await call('GET', '/legends')).body.career.played; const sa = (await call('GET', '/stats?range=all')).body.games_played;
          assert.deepEqual([tc, lg, sa], [pl, pl, pl], `games played agree (lifetime, trophies, legends, stats all); ${where}`); }
        // the pages agree with the database and with each other
        const sum = one('SELECT COALESCE(SUM(playtime_min), 0) m FROM entries WHERE excluded = 0').m;
        const life = (await call('GET', '/stats/lifetime')).body;
        assert.equal(life.total_minutes, sum, `lifetime is the sum of counted entries; ${where}`);
        const all = (await call('GET', '/stats?range=all&estimates=include')).body;
        const undated = one("SELECT COALESCE(SUM(s.minutes), 0) m FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.excluded = 0 AND s.kind = 'baseline'").m;
        assert.equal(all.total_minutes + undated, sum, `all-time play + undated history = lifetime (${all.total_minutes} + ${undated} vs ${sum}); ${where}`);
        assert.equal(all.series.reduce((a,x)=>a+x.minutes,0),all.total_minutes,`bars match all dated minutes; ${where}`);
        assert.equal(all.series.reduce((a,x)=>a+x.estimated,0),all.estimated_minutes,`bars match estimated minutes; ${where}`);
        all.series.forEach((s, i) => assert.equal(Object.values(all.series_by_basis).reduce((a, v) => a + v[i], 0), s.minutes, `a bucket is the sum of its kinds; ${where}`));
        const games = (await call('GET', '/games?limit=5000&hidden=all')).body;
        const rows = games.items || games;
        assert.equal(rows.length, one('SELECT COUNT(*) n FROM games').n, `the library lists every game; ${where}`);
        assert.equal(rows.reduce((a, g) => a + g.minutes, 0), sum, `the library's hours are the lifetime; ${where}`);
        const leg = (await call('GET', '/legends')).body;
        // (a game on the wish list that was played is part of the career; one never played has no minutes to count)
        assert.equal(leg.career.minutes, sum, `the career is the lifetime; ${where}`);
        // what the Apple TV decodes: one field it cannot read fails its whole showcase
        assert.deepEqual(violations((await call('GET', '/showcase')).body), [], `the TV can read /showcase; ${where}`);
        for (const path of ['/summary', '/stats/milestones', '/franchises', '/stats/library', '/stats/findings?range=all', '/duplicates', '/history/review?limit=20', '/suggest', '/stats/facts', '/stats/years', '/sessions?limit=50']) await call('GET', path);
        const g = rows[Math.floor(r() * rows.length)];
        if (g) {
          const d = (await call('GET', `/games/${g.id}`)).body;
          assert.equal(d.entries.filter((e) => !e.excluded).reduce((a, e) => a + e.playtime_min, 0), g.minutes, `a game is the sum of its counted entries; ${where}`);
          const s = d.summary;
          if (s) assert.ok(Math.abs((s.tracked_minutes || 0) + (s.estimated_minutes || 0) + (s.baseline_minutes || 0) - s.total_minutes) <= 2, `a game's parts add up (${JSON.stringify(s)}); ${where}`);
          await call('GET', `/games/${g.id}/stats`); await call('GET', `/games/${g.id}/achievements`); await call('GET', `/games/${g.id}/forecast`);
        }
      };

      for (let step = 1; step <= STEPS; step++) {
        const name = step <= 3 ? ['account', 'report', 'add'][step - 1] : pick(weighted);
        log.push(`${step} ${name}: ${await ops[name]()}`);
        await check(step);
      }
      // whatever life it had, the library leaves in an export and arrives whole in a fresh instance
      const life = (await call('GET', '/stats/lifetime')).body;
      const exported = (await call('GET', '/export')).body;
      const fresh = await startApp();
      try {
        const res = await fresh.call('POST', '/import', exported);
        assert.ok(res.status < 300, `import of the export -> ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
        const there = await fresh.get('/stats/lifetime');
        if (process.env.FUZZ_DEBUG && there.total_minutes !== life.total_minutes) {
          const rowsOf = (db) => db.prepare("SELECT g.title, e.platform, e.account_id IS NULL local, e.excluded, e.playtime_min m, e.baseline_min b FROM entries e JOIN games g ON g.id = e.game_id ORDER BY g.title, e.platform, m").all().map((x) => `${x.title}|${x.platform}|${x.local ? 'local' : 'acct'}|x${x.excluded}|${x.m}|b${x.b}`);
          console.log('BEFORE\n' + rowsOf(h.db).join('\n')); console.log('AFTER\n' + rowsOf(fresh.db).join('\n'));
          console.log('EXPORT', JSON.stringify(exported).slice(0, 1500)); console.log('IMPORT RESULT', JSON.stringify(res.body).slice(0, 600));
        }
        assert.equal(there.total_minutes, life.total_minutes, `seed ${seed}: the lifetime survives an export and import`);
        assert.deepEqual(totalsMismatch(fresh.db), [], `seed ${seed}: the imported entries add up`);
        assert.deepEqual(rollupMismatch(fresh.db), { bad: [], orphans: 0, stale: 0, pending: 0 }, `seed ${seed}: the imported rollups add up`);
      } finally { await fresh.close(); }
    });
  });
}

describe('what an export must carry for a restore to be the same library', () => {
  let h;
  before(async () => { guardNetwork(); clock.install(local(2025, 1, 6, 12)); h = await startApp(); });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('two entries that share a title, platform and account stay two; a game never played stays unplayed', async () => {
    const acc = await h.post('/accounts', { platform: 'custom', name: 'Console', config: {} });
    // the same title twice under one account (two releases the platform lists apart), and one never started
    await h.post(`/accounts/${acc.id}/report`, { games: [{ id: 'a', title: 'Halo 3', playtime_minutes: 600 }, { id: 'b', title: 'Halo 3', playtime_minutes: 240 }, { id: 'c', title: 'Celeste', playtime_minutes: 0 }] });
    const before_ = await h.get('/stats/lifetime');
    assert.deepEqual([before_.total_minutes, before_.games_played], [840, 1]);
    const exported = await h.get('/export');
    assert.deepEqual(exported.games.map((g) => [g.title, g.playtime_minutes, g.copy ?? null]), [['Celeste', 0, null], ['Halo 3', 600, null], ['Halo 3', 240, 2]]);
    const fresh = await startApp();
    try {
      await fresh.post('/import', exported);
      const there = await fresh.get('/stats/lifetime');
      assert.deepEqual([there.total_minutes, there.games_played], [840, 1], 'both copies arrive; the untouched game is not "played"');
      assert.deepEqual(fresh.db.prepare("SELECT playtime_min m, last_played_at lp FROM entries ORDER BY playtime_min").all().map((r) => [r.m, r.lp]), [[0, null], [240, null], [600, null]]);
      // imported again: nothing is added twice
      await fresh.post('/import', exported);
      assert.equal((await fresh.get('/stats/lifetime')).total_minutes, 840);
      assert.equal(fresh.db.prepare('SELECT COUNT(*) n FROM entries').get().n, 3);
    } finally { await fresh.close(); }
  });

  test('a Steam row and a PC row of one game in one file stay two copies, the uncounted one staying uncounted', async () => {
    // (found by seed 3: the PC row was taken for the Steam copy the same file had just made, so its hours
    // landed on a copy you had set not to count)
    const file = { games: [
      { title: 'Celeste', platform: 'steam', playtime_minutes: 0, excluded: true },
      { title: 'Celeste', platform: 'pc', playtime_minutes: 900 },
    ] };
    const fresh = await startApp();
    try {
      await fresh.post('/import', file);
      assert.deepEqual(fresh.db.prepare("SELECT platform p, playtime_min m, excluded x FROM entries ORDER BY platform").all().map((r) => [r.p, r.m, r.x]), [['pc', 900, 0], ['steam', 0, 1]]);
      assert.equal((await fresh.get('/stats/lifetime')).total_minutes, 900);
      await fresh.post('/import', file);
      assert.equal((await fresh.get('/stats/lifetime')).total_minutes, 900, 'imported again: the same two copies');
      assert.equal(fresh.db.prepare('SELECT COUNT(*) n FROM entries').get().n, 2);
    } finally { await fresh.close(); }
  });
});

