// "Say it in your words" end to end: a sentence read by public/playtext.js, sent as the sheet sends
// it (one play, or { plays } for several), saved as playthroughs with what you typed beside them.
// One fix, one Undo, whatever the sentence made; the same rules as a play added field by field.
process.env.TZ = 'America/New_York';

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, guardNetwork, restoreNetwork, local, startApp, assertInvariants, DAY } from './helpers/sessions-stats-harness.js';
import { readPlayText, playBody, findGame } from '../../public/playtext.js';

const NOW = local(2026, 12, 8, 15, 0);
const H = 60;
before(() => { guardNetwork(); clock.install(NOW); });
after(() => { clock.uninstall(); restoreNetwork(); });

const fresh = async () => { clock.set(NOW); return startApp(); };
const byYear = (h, gameId) => Object.fromEntries(h.db.prepare('SELECT substr(day, 1, 4) y, ROUND(SUM(minutes)) m FROM play_days WHERE game_id = ? AND excluded = 0 GROUP BY y').all(gameId).map((r) => [r.y, r.m]));
const days = (h, gameId) => h.db.prepare('SELECT MIN(day) a, MAX(day) z, ROUND(SUM(minutes)) m FROM play_days WHERE game_id = ? AND excluded = 0').get(gameId);
/** Banjo-Kazooie as IGDB has it: released 29 June 1998, on N64, Xbox 360 and Xbox One. */
async function banjo(h) {
  const g = await h.post('/games', { title: 'Banjo-Kazooie', merge: false });
  h.db.prepare('INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, 1092, \'manual\', \'Banjo-Kazooie\', ?, ?)').run(g.id, Date.UTC(1998, 5, 29), NOW);
  for (const p of ['Nintendo 64', 'Xbox 360', 'Xbox One']) h.db.prepare('INSERT INTO game_tags(game_id, kind, name) VALUES (?, \'platform\', ?)').run(g.id, p);
  return g.id;
}
/** What the sheet does: read the sentence with the game's facts, then send it. */
async function say(h, gameId, text, { dry = false, answers = {} } = {}) {
  const g = await h.get(`/games/${gameId}`);
  const platforms = (await h.get('/playthroughs/platforms')).items;
  const eras = (await h.get('/legends/eras')).items;
  const r = readPlayText(text, { today: '2026-12-08', release: g.meta?.release_date, releasedOn: g.meta?.released_on, platforms, eras, answers });
  assert.deepEqual(r.asks, [], `${text}: nothing left to ask (${JSON.stringify(r.asks)})`);
  const ps = r.plays.map((p) => playBody(p, text));
  const body = ps.length === 1 ? ps[0] : { plays: ps, said: text };
  return { read: r, res: await h.call('POST', `/games/${gameId}/playthroughs${dry ? '?dry_run=true' : ''}`, body) };
}

describe('the example', () => {
  test('"played at release during the summer for 100 hours" on Banjo-Kazooie: 100 h between 29 Jun and 31 Aug 1998 on N64', async () => {
    const h = await fresh();
    try {
      const id = await banjo(h);
      const text = 'played at release during the summer for 100 hours';
      const pre = await say(h, id, text, { dry: true });
      assert.equal(pre.res.status, 200, JSON.stringify(pre.res.body));
      assert.equal(pre.res.body.effect.games[0].after.minutes - pre.res.body.effect.games[0].before.minutes, 100 * H, 'the preview shows the 100 hours');
      assert.deepEqual(byYear(h, id), {}, 'the preview changed nothing');
      const { res } = await say(h, id, text);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const g = await h.get(`/games/${id}`);
      const pt = g.entries.find((e) => e.kind === 'playthrough');
      assert.equal(pt.played_on, 'Nintendo 64');
      assert.equal(pt.platform, 'n64');
      assert.equal(pt.meta.said, text, 'what you typed is kept with the play');
      const d = days(h, id);
      assert.deepEqual([d.a, d.z, d.m], ['1998-06-29', '1998-08-31', 100 * H], 'every minute inside the summer after release');
      assertInvariants(h, 'example');
    } finally { h.close(); }
  });
});

describe('several plays from one sentence', () => {
  test('"every summer from 1999 to 2001, 150 hours": three plays, one fix, one Undo', async () => {
    const h = await fresh();
    try {
      const id = await banjo(h);
      const { read, res } = await say(h, id, 'every summer from 1999 to 2001, 150 hours');
      assert.equal(read.plays.length, 3);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.playthrough_ids.length, 3);
      assert.match(res.body.change.label, /Added 3 plays of Banjo-Kazooie/);
      assert.deepEqual(byYear(h, id), { 1999: 50 * H, 2000: 50 * H, 2001: 50 * H });
      const metas = h.db.prepare("SELECT meta FROM entries WHERE game_id = ? AND ext_id LIKE 'playthrough:%'").all(id).map((r) => JSON.parse(r.meta).said);
      assert.deepEqual(metas, Array(3).fill('every summer from 1999 to 2001, 150 hours'));
      await h.post(`/changes/${res.body.change.id}/undo`);
      assert.deepEqual(byYear(h, id), {}, 'one Undo takes back all three');
      assert.equal(h.db.prepare("SELECT COUNT(*) n FROM entries WHERE game_id = ? AND ext_id LIKE 'playthrough:%'").get(id).n, 0);
      assertInvariants(h, 'every summer');
    } finally { h.close(); }
  });
  test('"summer 1998 and again in 2008 on Xbox 360 for 20 hours": two plays on two consoles', async () => {
    const h = await fresh();
    try {
      const id = await banjo(h);
      const { res } = await say(h, id, 'summer 1998 and again in 2008 on Xbox 360 for 20 hours');
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const pts = (await h.get(`/games/${id}`)).entries.filter((e) => e.kind === 'playthrough').map((e) => [e.platform, e.playtime_min]).sort();
      assert.deepEqual(pts, [['n64', 0], ['x360', 20 * H]]);
      assert.deepEqual(byYear(h, id), { 2008: 20 * H });
    } finally { h.close(); }
  });
  test('one bad play refuses them all, saying which', async () => {
    const h = await fresh();
    try {
      const id = await banjo(h);
      const ok = { platform: 'n64', first_played_at: new Date(local(1999, 6, 1, 12)).toISOString(), last_played_at: new Date(local(1999, 8, 31, 20)).toISOString(), minutes: 60 };
      const bad = { ...ok, first_played_at: new Date(local(2030, 1, 1, 12)).toISOString(), last_played_at: new Date(local(2030, 2, 1, 12)).toISOString() };
      const r = await h.call('POST', `/games/${id}/playthroughs`, { plays: [ok, bad] });
      assert.equal(r.status, 400);
      assert.match(r.body.error, /^Play 2: /);
      assert.equal(h.db.prepare("SELECT COUNT(*) n FROM entries WHERE game_id = ? AND ext_id LIKE 'playthrough:%'").get(id).n, 0, 'nothing added');
      for (const body of [{ plays: [] }, { plays: 'x' }, { plays: Array(41).fill(ok) }]) assert.equal((await h.call('POST', `/games/${id}/playthroughs`, body)).status, 400, JSON.stringify(body).slice(0, 40));
    } finally { h.close(); }
  });
  test('an account that may hold the same play: still asked, as field by field', async () => {
    const h = await fresh();
    try {
      const acc = Number(h.db.prepare("INSERT INTO accounts(platform, name, created_at, enabled) VALUES ('steam', 'Steam', ?, 0)").run(NOW - 400 * DAY).lastInsertRowid);
      await h.post(`/accounts/${acc}/report`, { games: [{ id: '400', title: 'Portal', playtime_minutes: 12 * H }] });
      const id = h.db.prepare('SELECT id FROM games WHERE title = ?').get('Portal').id;
      h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, 72, 'manual', 'Portal', ?, ?)").run(id, Date.UTC(2007, 9, 10), NOW);
      const { res } = await say(h, id, 'on PC in 2008, 12 hours');
      assert.equal(res.status, 409);
      assert.equal(res.body.code, 'same_play_possible');
      const two = await h.call('POST', `/games/${id}/playthroughs`, { plays: [playBody(readPlayText('on PC in 2008, 12 hours', { today: '2026-12-08', platforms: (await h.get('/playthroughs/platforms')).items }).plays[0])] });
      assert.equal(two.status, 409, 'the list form asks too');
      assert.equal(two.body.code, 'same_play_possible');
    } finally { h.close(); }
  });
});

describe('what the reader needs from the server', () => {
  test('platforms carry their other names; eras list cheaply; "said" is kept short', async () => {
    const h = await fresh();
    try {
      const n64 = (await h.get('/playthroughs/platforms')).items.find((x) => x.platform === 'n64');
      assert.equal(n64.label, 'Nintendo 64');
      assert.ok(n64.aliases.includes('nintendo64'));
      assert.deepEqual((await h.get('/legends/eras')).items, []);
      await h.post('/legends/eras', { name: 'College', from: '2004-09', to: '2008-05' });
      assert.deepEqual((await h.get('/legends/eras')).items.map((e) => [e.name, e.from, e.to]), [['College', '2004-09-01', '2008-05-31']]);
      const id = await banjo(h);
      const { res } = await say(h, id, 'in college on Xbox 360, 30 hours');
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const d = days(h, id);
      assert.ok(d.a >= '2004-09-01' && d.z <= '2008-05-31' && d.m === 30 * H, JSON.stringify(d));
      const long = await h.call('POST', `/games/${id}/playthroughs`, { platform: 'n64', said: 'x'.repeat(900) });
      assert.equal(long.status, 200);
      assert.equal(JSON.parse(h.db.prepare('SELECT meta FROM entries WHERE id = ?').get(long.body.playthrough_id).meta).said.length, 300);
    } finally { h.close(); }
  });
});

describe('Add play (every +): the game named in the sentence, a day with hours logged as a session', () => {
  test('GET /games/names: every shown game, id and title, most recently played first; hidden games left out', async () => {
    const h = await fresh();
    try {
      const a = await h.post('/games', { title: 'Hades', merge: false });
      const b = await h.post('/games', { title: 'Celeste', merge: false });
      const c = await h.post('/games', { title: 'Secret Game', merge: false });
      await h.patch(`/games/${c.id}`, { hidden: true });
      await h.post('/sessions', { game_id: b.id, minutes: 30, ended_at: NOW - DAY });
      await h.post('/sessions', { game_id: a.id, minutes: 30, ended_at: NOW - 2 * DAY });
      const r = await h.get('/games/names');
      assert.deepEqual(r.items, [{ id: b.id, title: 'Celeste' }, { id: a.id, title: 'Hades' }]);
    } finally { h.close(); }
  });
  test('"2 hours of Hades last night": Hades, 2 hours ending 11 PM on 7 Dec, one Undo', async () => {
    const h = await fresh();
    try {
      const g = await h.post('/games', { title: 'Hades', merge: false });
      const text = '2 hours of Hades last night';
      const hit = findGame(text, (await h.get('/games/names')).items);
      assert.equal(hit.id, g.id);
      // the sheet blanks the name out, then reads the rest
      const r = readPlayText(text.slice(0, hit.start) + ' '.repeat(hit.end - hit.start) + text.slice(hit.end), { today: '2026-12-08', nowDefault: true, platforms: (await h.get('/playthroughs/platforms')).items, eras: [] });
      assert.deepEqual(r.asks, []);
      assert.equal(r.unused.length, 0, JSON.stringify(r.unused));
      const [p] = r.plays;
      assert.deepEqual([p.session, p.from, p.minutes, p.end_at], [true, '2026-12-07', 120, '23:00']);
      // as the sheet sends it (sessionEnd: that day at 11 PM, never after now)
      const ended = Math.min(local(2026, 12, 7, 23, 0), NOW);
      const dry = await h.post('/sessions?dry_run=true', { game_id: g.id, minutes: p.minutes, ended_at: ended });
      assert.equal(dry.effect.total.after - dry.effect.total.before, 120, JSON.stringify(dry.effect));
      assert.equal((await h.get(`/games/${g.id}`)).minutes, 0, 'a preview saves nothing');
      const s = await h.post('/sessions', { game_id: g.id, minutes: p.minutes, ended_at: ended });
      assert.equal(s.ended_at, local(2026, 12, 7, 23, 0));
      assert.equal(s.started_at, local(2026, 12, 7, 21, 0));
      assert.equal((await h.get(`/games/${g.id}`)).minutes, 120);
      await h.post(`/changes/${s.change.id}/undo`);
      assert.equal((await h.get(`/games/${g.id}`)).minutes, 0, 'Undo takes it back');
      assertInvariants(h, 'session from a sentence');
    } finally { h.close(); }
  });
  test('a day with hours and a status: the session sets it ("yesterday 90 minutes, beat it")', async () => {
    const h = await fresh();
    try {
      const g = await h.post('/games', { title: 'Celeste', merge: false });
      const [p] = readPlayText('yesterday 90 minutes, beat it', { today: '2026-12-08', nowDefault: true, platforms: (await h.get('/playthroughs/platforms')).items, eras: [] }).plays;
      assert.equal(p.session, true);
      await h.post('/sessions', { game_id: g.id, minutes: p.minutes, date: p.from, status: p.status });
      const after = await h.get(`/games/${g.id}`);
      assert.deepEqual([after.minutes, after.status], [90, 'beaten']);
      assert.deepEqual({ ...days(h, g.id) }, { a: '2026-12-07', z: '2026-12-07', m: 90 });
    } finally { h.close(); }
  });
});

describe('finding a game whose title has marks in it ("Majora’s Mask")', () => {
  test('search ignores apostrophes, colons and spaces: majoras, majoras mask, zelda majoras, nier automata', async () => {
    const h = await fresh();
    try {
      const mm = await h.post('/games', { title: 'The Legend of Zelda: Majora’s Mask', merge: false });
      const na = await h.post('/games', { title: 'NieR:Automata', merge: false });
      const ac = await h.post('/games', { title: "Assassin's Creed II", merge: false });
      const find = async (q) => (await h.get(`/games?hidden=all&q=${encodeURIComponent(q)}`)).items.map((g) => g.id);
      for (const q of ['majora', "majora's", 'majora’s', 'majoras', 'Majoras Mask', 'majorasmask', 'zelda majoras', 'legend of zelda']) assert.deepEqual(await find(q), [mm.id], q);
      for (const q of ['nier automata', 'nierautomata', 'NieR:Automata']) assert.deepEqual(await find(q), [na.id], q);
      for (const q of ['assassins creed', 'assassins creed ii']) assert.deepEqual(await find(q), [ac.id], q);
      assert.deepEqual(await find('xyzzy'), []);
    } finally { h.close(); }
  });
  test('the sentence names it too, with or without the apostrophe', async () => {
    const h = await fresh();
    try {
      const mm = await h.post('/games', { title: 'The Legend of Zelda: Majora’s Mask', merge: false });
      const names = (await h.get('/games/names')).items;
      for (const t of ["Majora's Mask on n64 in 2000, 30 hours", 'majoras mask n64 2000', 'Majora’s Mask summer 2000']) assert.equal(findGame(t, names)?.id, mm.id, t);
    } finally { h.close(); }
  });
});

describe('a game that is not in the library yet, added with its play', () => {
  const at = (h) => new Date(h).toISOString();
  const body = { title: 'Hades', sessions: [{ minutes: 120, ended_at: at(NOW - 2 * H * 60_000) }] };
  const count = (h) => h.db.prepare('SELECT (SELECT COUNT(*) FROM games) g, (SELECT COUNT(*) FROM entries) e, (SELECT COUNT(*) FROM sessions) s').get();
  test('looking adds nothing; saving adds the game and the play together; one Undo takes back both', async () => {
    const h = await fresh();
    try {
      const pre = await h.call('POST', '/add-play?dry_run=true', body);
      assert.equal(pre.status, 200, JSON.stringify(pre.body));
      assert.equal(pre.body.effect.games[0].after.minutes, 120);
      assert.deepEqual({ ...count(h) }, { g: 0, e: 0, s: 0 }, 'a preview leaves no empty game behind');
      const res = await h.call('POST', '/add-play', body);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.title, 'Hades');
      assert.equal((await h.get(`/games/${res.body.game_id}`)).summary.total_minutes, 120);
      assert.equal(res.body.change.label, 'Added Hades and 2h of play');
      await h.post(`/changes/${res.body.change.id}/undo`);
      assert.deepEqual({ ...count(h) }, { g: 0, e: 0, s: 0 }, 'the game goes with its play');
      assertInvariants(h);
    } finally { h.close(); }
  });
  test('a bad play adds no game; a game that is already there is a 409 that names it', async () => {
    const h = await fresh();
    try {
      for (const bad of [{ title: 'Hades' }, { title: ' ', sessions: body.sessions }, { title: 'Hades', sessions: [{ minutes: -5 }] }, { title: 'Hades', sessions: [null] }, { title: 'Hades', sessions: [{ minutes: 60, ended_at: at(NOW + DAY * 3) }] }]) {
        assert.equal((await h.call('POST', '/add-play', bad)).status, 400, JSON.stringify(bad));
        assert.equal(count(h).g, 0, JSON.stringify(bad));
      }
      const g = await h.post('/games', { title: 'Hades', merge: false });
      const again = await h.call('POST', '/add-play', body);
      assert.equal(again.status, 409);
      assert.equal(again.body.code, 'game_exists');
      assert.deepEqual(again.body.matches, [g.id]);
      assert.equal(count(h).s, 0);
    } finally { h.close(); }
  });
  test('the same time logged twice: the preview says what is already there, a touching one says nothing', async () => {
    const h = await fresh();
    try {
      const g = await h.post('/games', { title: 'Hades', merge: false });
      const log = (minutes, ended) => ({ game_id: g.id, minutes, ended_at: at(ended) });
      await h.post('/sessions', log(120, NOW - H * 60_000));
      const pre = await h.call('POST', '/sessions?dry_run=true', log(120, NOW - H * 60_000));
      assert.deepEqual(pre.body.already.map((s) => s.minutes), [120]);
      const sentence = await h.call('POST', `/games/${g.id}/add-play?dry_run=true`, { sessions: [{ minutes: 30, ended_at: at(NOW - 2 * H * 60_000) }] });
      assert.equal(sentence.body.already.length, 1, 'inside it counts too');
      const after = await h.call('POST', '/sessions?dry_run=true', log(60, NOW));
      assert.equal(after.body.already, undefined, 'right after it is another sitting');
      const saved = await h.call('POST', '/sessions', log(120, NOW - H * 60_000));
      assert.ok(saved.status < 300 && saved.body.already === undefined, 'only a warning: saving still works');
    } finally { h.close(); }
  });
});
