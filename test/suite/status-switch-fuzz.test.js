// Seeded fuzz: random status switches on games with hours, with play arriving by sync, presence,
// logged sessions and "Which days?" answers, dates set and cleared, fixes undone. After every step
// every page must agree (helpers/status-checks.js) and the hours must add up; a status change alone
// never moves an hour. Replay a failure: STATUS_SEED=<seed> STATUS_STEPS=<n>.
// More seeds: STATUS_SEEDS=40.
import './helpers/sync-gaps-tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN, HOUR, DAY, clock, FakeXbl, device, setup, unbalanced, badRollups, futureSessions } from './helpers/xbox-sync-harness.js';
import { statusDisagreements, minutesOf } from './helpers/status-checks.js';
import { mulberry32 } from './helpers/steam-sync-harness.js';

const STATUSES = ['unset', 'backlog', 'playing', 'paused', 'completed', 'beaten', 'dropped', 'wishlist'];
const T0 = new Date(2026, 9, 1, 9).getTime();
const seeds = process.env.STATUS_SEED ? [Number(process.env.STATUS_SEED)] : Array.from({ length: Number(process.env.STATUS_SEEDS || 6) }, (_, i) => i + 1);
const STEPS = Number(process.env.STATUS_STEPS || 45);

for (const seed of seeds) {
  test(`status fuzz, seed ${seed}`, async () => {
    const rnd = mulberry32(seed);
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const h = await setup({ now: T0 });
    const log = [];
    try {
      const x = new FakeXbl();
      const ids = ['1001', '1002', '1003'];
      ids.forEach((id, i) => x.title(id, { name: ['Halo Infinite', 'Forza Horizon 5', 'Starfield'][i], minutes: 300 * (i + 1), lastPlayed: T0 - (5 + 60 * i) * DAY }));
      const acc = await h.link(x); await h.sync(acc.id);
      let games = h.db.prepare('SELECT id FROM games').all().map((g) => g.id);
      const extOf = (gid) => h.db.prepare('SELECT ext_id FROM entries WHERE game_id = ? AND account_id IS NOT NULL').get(gid)?.ext_id;
      const playingSince = new Map();
      const fixes = [];
      for (let step = 0; step < STEPS; step++) {
        games = h.db.prepare('SELECT id FROM games').all().map((g) => g.id);
        const gid = pick(games);
        const op = pick(['status', 'status', 'status', 'sync', 'presence', 'log', 'dates', 'undo', 'which', 'toast', 'wait', 'merge', 'hide', 'exclude', 'delete', 'still']);
        const before = minutesOf(h.db);
        let pure = false;
        if (op === 'status') {
          const st = pick(STATUSES);
          const r = await h.patch(`/games/${gid}`, { status: st });
          assert.ok(r.status === 200 || (r.status === 400 && st === 'wishlist'), `${r.status} ${r.text}`);
          if (r.status === 200 && st === 'playing') playingSince.set(gid, Date.now());
          pure = true;
          log.push(`${step} ${gid} status ${st} -> ${r.status}`);
        } else if (op === 'toast') {
          // a status change and the page's Undo of it (dates sent back as they were)
          const g0 = await h.get(`/games/${gid}`);
          const d0 = Object.fromEntries(Object.entries(g0.dates).map(([k, v]) => [`${k}_on`, v.on]));
          const st = pick(STATUSES.filter((s) => s !== 'wishlist'));
          const r = await h.patch(`/games/${gid}`, { status: st });
          assert.equal(r.status, 200, r.text);
          const old = ['beaten', 'completed', 'dropped'].includes(g0.status) ? `${g0.status}_on` : null;
          const back = { status: g0.status, ...(r.body.stamped ? { [r.body.stamped]: d0[r.body.stamped] } : {}), ...(old ? { [old]: d0[old] } : {}) };
          const u = await h.patch(`/games/${gid}`, back);
          assert.equal(u.status, 200, u.text);
          const g1 = await h.get(`/games/${gid}`);
          assert.equal(g1.status, g0.status);
          assert.deepEqual(Object.fromEntries(Object.entries(g1.dates).map(([k, v]) => [`${k}_on`, v.on])), d0, `seed ${seed} step ${step}: toast undo restores the dates`);
          if (g0.status === 'playing') playingSince.set(gid, Date.now());
          pure = true;
          log.push(`${step} ${gid} toast ${st} and back`);
        } else if (op === 'sync') {
          const ext = extOf(gid);
          const days = 1 + Math.floor(rnd() * 5);
          for (let d = 0; d < days; d++) if (rnd() < 0.6) x.play(ext, { end: Date.now() + d * DAY + (18 + Math.floor(rnd() * 4)) * HOUR, minutes: 30 + Math.floor(rnd() * 150) });
          clock.set(Date.now() + days * DAY + 9 * HOUR);
          await h.sync(acc.id);
          log.push(`${step} sync after ${days} days`);
        } else if (op === 'presence') {
          const ext = extOf(gid);
          const from = Date.now() + HOUR;
          const mins = 30 + Math.floor(rnd() * 90);
          await h.presenceSpan(x, acc.id, [device('XboxSeries', { id: ext, name: 'x', placement: 'Full' })], from, from + mins * MIN);
          x.play(ext, { end: from + mins * MIN, minutes: mins });
          if (rnd() < 0.5) { const st = pick(['beaten', 'completed', 'dropped']); await h.patch(`/games/${gid}`, { status: st }); log.push(`${step} ${gid} live then ${st}`); }
          else log.push(`${step} ${gid} live`);
        } else if (op === 'log') {
          const st = rnd() < 0.4 ? pick(STATUSES.filter((s) => s !== 'wishlist')) : undefined;
          const r = await h.post('/sessions', { game_id: gid, minutes: 15 + Math.floor(rnd() * 120), ...(st ? { status: st } : {}) });
          assert.equal(r.status, 200, r.text);
          if (r.body.change) fixes.push(r.body.change.id);
          if (st === 'playing' || h.db.prepare('SELECT status FROM games WHERE id = ?').get(gid).status === 'playing') playingSince.set(gid, Date.now());
          log.push(`${step} ${gid} log ${st || ''}`);
        } else if (op === 'dates') {
          const col = pick(['started_on', 'beaten_on', 'completed_on', 'dropped_on']);
          const v = rnd() < 0.4 ? null : `2026-${String(1 + Math.floor(rnd() * 9)).padStart(2, '0')}`;
          const r = await h.patch(`/games/${gid}/dates`, { [col]: v });
          assert.ok(r.status === 200 || r.status === 400, r.text);
          if (r.status === 200 && r.body.change) fixes.push(r.body.change.id);
          log.push(`${step} ${gid} ${col}=${v} -> ${r.status}`);
        } else if (op === 'undo' && fixes.length) {
          const id = fixes.pop();
          const r = await h.post(`/changes/${id}/undo`, {});
          assert.ok(r.status === 200 || r.status === 409, r.text);
          log.push(`${step} undo ${id} -> ${r.status}`);
        } else if (op === 'which') {
          const q = (await h.get('/which-days?all=1')).items;
          if (q.length) {
            const it = q[0];
            const days = it.days.map((d) => d.day);
            const ans = { [pick(days)]: it.minutes };
            const r = await h.post('/which-days', { key: it.key, days: ans });
            // (all on one day may not fit it: refused with a reason, nothing changed)
            assert.ok(r.status === 200 || (r.status === 400 && /fit/.test(r.text)), r.text);
            if (r.status === 200) fixes.push(r.body.change.id);
            log.push(`${step} which-days ${JSON.stringify(ans)}`);
          }
        } else if (op === 'merge') {
          // a duplicate (a copy added by hand, with a status and maybe a date) merged in, either way round
          const st = pick(STATUSES);
          const d = (await h.post('/games', { title: `Dupe ${step}`, status: st, ...(st === 'completed' && rnd() < 0.5 ? { completed_on: '2025' } : {}) })).body;
          if (!d?.id) { log.push(`${step} merge: add refused`); continue; }
          const g0 = h.db.prepare('SELECT status FROM games WHERE id = ?').get(gid).status;
          const [target, source] = rnd() < 0.5 ? [gid, d.id] : [d.id, gid];
          const r = await h.post(`/games/${target}/merge`, { source_ids: [source] });
          assert.equal(r.status, 200, r.text);
          if (r.body.change) fixes.push(r.body.change.id);
          const after = h.db.prepare('SELECT status FROM games WHERE id = ?').get(target).status;
          const known = [g0, st].filter((s) => s !== 'unset' && s !== 'wishlist');
          // (the merged game says one of the two statuses, or Playing/no status for a wish met by play)
          assert.ok([g0, st, 'playing', 'unset'].includes(after), `seed ${seed} step ${step}: merge of ${g0} and ${st} gave ${after}`);
          if (known.length && ['unset', 'wishlist'].includes(after)) assert.fail(`seed ${seed} step ${step}: merge of ${g0} and ${st} lost the status (${after})`);
          playingSince.delete(source);
          if (after === 'playing') playingSince.set(target, Date.now());
          log.push(`${step} merge ${source} (${source === gid ? g0 : st}) into ${target} (${target === gid ? g0 : st}) -> ${after}`);
        } else if (op === 'hide') {
          const g0 = await h.get(`/games/${gid}`);
          await h.patch(`/games/${gid}`, { hidden: !g0.hidden });
          pure = true;
          log.push(`${step} ${gid} hidden=${!g0.hidden}`);
        } else if (op === 'exclude') {
          const e = h.db.prepare('SELECT id, excluded FROM entries WHERE game_id = ? ORDER BY id LIMIT 1').get(gid);
          if (e) { const r = await h.patch(`/entries/${e.id}`, { excluded: !e.excluded }); if (r.body?.change) fixes.push(r.body.change.id); }
          log.push(`${step} ${gid} exclude toggle`);
        } else if (op === 'delete') {
          // deleted, then Undo: the game comes back as it was
          const g0 = await h.get(`/games/${gid}`);
          const r = await h.call('DELETE', `/games/${gid}?force=true`);
          assert.equal(r.status, 200, r.text);
          const u = await h.post(`/changes/${r.body.change.id}/undo`, {});
          assert.equal(u.status, 200, u.text);
          const g1 = await h.get(`/games/${gid}`);
          assert.equal(g1.status, g0.status, `seed ${seed} step ${step}: delete+undo status`);
          assert.deepEqual(g1.dates, g0.dates, `seed ${seed} step ${step}: delete+undo dates`);
          pure = true;
          log.push(`${step} ${gid} delete and undo`);
        } else if (op === 'still') {
          const q = (await h.get('/still-playing')).items;
          if (q.length) {
            const ans = pick(['playing', 'paused', 'beaten', 'dropped', 'unset']);
            const r = await h.post('/still-playing', { game_ids: [q[0].game_id ?? q[0].id], answer: ans });
            assert.equal(r.status, 200, r.text);
            if (r.body.change) fixes.push(r.body.change.id);
            log.push(`${step} still playing? ${ans}`);
          }
        } else {
          clock.set(Date.now() + Math.floor(rnd() * 20) * DAY);
          log.push(`${step} wait`);
        }
        await h.get('/health');
        const where = `seed ${seed} step ${step}\n${log.slice(-6).join('\n')}`;
        if (pure) assert.deepEqual(minutesOf(h.db), before, `${where}: a status change moved hours`);
        assert.deepEqual(unbalanced(h.db), [], where);
        assert.deepEqual(badRollups(h.db), [], where);
        assert.deepEqual(futureSessions(h.db), [], where);
        // ("Still playing?" is checked against when you set Playing; an undo or fix may set it too)
        for (const g of h.db.prepare("SELECT id FROM games WHERE status <> 'playing'").all()) playingSince.delete(g.id);
        assert.deepEqual(await statusDisagreements(h.db, h.get, { playingSince, years: [2026] }), [], where);
        // a game with play on record is never a wish
        assert.deepEqual(h.db.prepare(`SELECT g.id FROM games g WHERE g.status = 'wishlist' AND EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND e.excluded = 0 AND e.playtime_min > 0)`).all(), [], `${where}: a played game on the wish list`);
      }
    } finally { await h.close(); }
  });
}
