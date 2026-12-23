// A hidden game counts in the hours and is never named where other people may read it: messages to
// Discord and the like, the iPhone widgets, and the numbers a dashboard shows.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, DAY, HOUR } from './suite/helpers/sessions-stats-harness.js';
import { weeklySummary, summaryText } from '../src/services/digest.js';

const SECRET = 'Secret Tool';
let h; let acc; let id;
const report = (secret, hades) => h.post(`/accounts/${acc}/report`, { games: [
  { id: 's', title: SECRET, playtime_minutes: secret, last_played_at: clock.now - 3 * HOUR },
  { id: 'h', title: 'Hades', playtime_minutes: hades, last_played_at: clock.now - HOUR },
] });
const hide = (hidden) => h.patch(`/games/${id}`, { hidden });

before(async () => {
  guardNetwork(); clock.install(local(2026, 6, 10, 20)); h = await startApp();
  acc = (await h.post('/accounts', { platform: 'custom', name: 'PC', config: {} })).id;
  // the same week a year ago, then this week: the hidden game is the most played in both
  await report(0, 0);
  clock.advance(DAY);
  await report(300, 90);
  clock.advance(364 * DAY);
  await report(300, 90);
  clock.advance(DAY);
  await report(700, 150);
  id = h.db.prepare('SELECT id FROM games WHERE title = ?').get(SECRET).id;
});
after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

test('the weekly summary counts its hours and does not name it', async () => {
  const week = () => weeklySummary(h.db, { weeksAgo: 0, now: clock.now });
  const shown = week();
  assert.equal(shown.top_games[0].title, SECRET, '(named while it is not hidden)');
  await hide(true);
  const s = week();
  assert.equal(s.minutes, shown.minutes);
  assert.equal(s.games_played, 2);
  assert.deepEqual(s.top_games.map((g) => g.title), ['Hades']);
  assert.equal(s.longest_session.title, 'Hades');
  assert.ok(!JSON.stringify(s).includes(SECRET));
  assert.ok(!summaryText(s).includes(SECRET));
});

test('the widgets and the dashboard numbers do not name it either', async () => {
  await hide(false);
  assert.ok(JSON.stringify(await h.get('/glance')).includes(SECRET));
  assert.equal((await h.get('/widget')).top_game_week, SECRET);
  await hide(true);
  const g = await h.get('/glance');
  assert.ok(!JSON.stringify(g).includes(SECRET));
  assert.equal(g.week.minutes, 460, 'its hours still count');
  assert.equal(g.playing.title, 'Hades');
  const w = await h.get('/widget');
  assert.deepEqual([w.top_game_week, w.last_played], ['Hades', 'Hades']);
});

test('with only hidden games played, the widgets still say the hours', async () => {
  const hades = h.db.prepare("SELECT id FROM games WHERE title = 'Hades'").get().id;
  await hide(true);
  await h.patch(`/games/${hades}`, { hidden: true });
  const g = await h.get('/glance');
  assert.match(g.week.text, /^8 hours in the last 7 days.*\.$/);
  assert.equal(g.playing, null);
  assert.equal((await h.get('/widget')).last_played, null);
  await h.patch(`/games/${hades}`, { hidden: false });
});

test('the message after a sync lists the other games', async () => {
  await hide(true);
  await h.call('PUT', '/settings', { webhook_url: 'https://hooks.test/x', webhook_on: 'sessions' });
  const sent = []; const real = globalThis.fetch;
  globalThis.fetch = async (url, o) => { if (!String(url).startsWith('https://hooks.test')) return real(url, o); sent.push(JSON.parse(o.body)); return new Response('{}'); };
  try {
    h.inst.app.sync.notify({ id: acc, platform: 'custom', name: 'PC' }, { sessions_created: 2, minutes_added: 90, new_sessions: [{ id: 1, game_id: id, title: SECRET, minutes: 60 }, { id: 2, game_id: id + 1, title: 'Hades', minutes: 30 }] }, null);
    await new Promise((r) => setImmediate(r));
  } finally { globalThis.fetch = real; }
  assert.equal(sent.length, 1);
  assert.ok(!JSON.stringify(sent[0]).includes(SECRET));
  assert.match(sent[0].text, /2 sessions, 1h 30m played\n• Hades/);
});

test('the Apple TV shows neither its name, its cover nor its art, and every figure counts it', async () => {
  const day = (k) => clock.now - k * DAY;
  const put = h.db.prepare(`INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, rarity, sort, first_seen_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?, 0, 0)`);
  const copy = h.db.prepare('SELECT id FROM entries WHERE game_id = ?');
  const hades = h.db.prepare("SELECT id FROM games WHERE title = 'Hades'").get().id;
  for (const [g, name, rarity] of [[id, 'Secret feat', 0.5], [hades, 'Escaped', 5]]) {
    for (let i = 0; i < 5; i++) put.run(copy.get(g).id, `a${i}`, `${name} ${i}`, day(i + 1), rarity + i, i);
    h.db.prepare('UPDATE games SET cover_url = ? WHERE id = ?').run(`https://covers.test/${g}.jpg`, g);
  }
  await hide(false);
  const open = await h.get('/showcase');
  assert.equal(open.trophy_case.top_game.title, SECRET, '(named while it is not hidden)');
  assert.equal(open.trophy_case.rarest.title, SECRET);
  assert.equal(open.records.longest_session.title, SECRET);
  assert.ok(open.chapters.some((c) => c.title === SECRET));
  await hide(true);
  const tv = await h.get('/showcase');
  const text = JSON.stringify(tv);
  for (const s of [SECRET, 'Secret feat', `covers.test/${id}.jpg`, `"game_id":${id},`]) assert.ok(!text.includes(s), s);
  assert.equal(tv.art[id], undefined);
  assert.equal(tv.trophy_case.top_game.title, 'Hades');
  assert.equal(tv.trophy_case.rarest.name, 'Escaped 0');
  assert.deepEqual(tv.trophy_case.shelf.map((x) => x.title), ['Hades']);
  assert.equal(tv.records.longest_session.title, 'Hades');
  assert.deepEqual(tv.week.top_games.map((g) => g.title), ['Hades']);
  assert.ok(tv.unlocks.length === 5 && tv.unlocks.every((u) => u.title === 'Hades'));
  // the figures are the same
  const figures = (s) => [s.week.total_minutes, s.year_stats.total_minutes, s.year_stats.games_played, s.trophy_case.minutes, s.trophy_case.games, s.trophy_case.achievements, s.trophy_case.completed,
    s.achievements.unlocked, s.achievements.completed_count, s.records.biggest_day, s.records.best_week, s.rarity, s.clock, s.heatmap, s.chapters.map((c) => [c.from, c.to, c.total_minutes])];
  assert.deepEqual(figures(tv), figures(open));
  // a chapter it led is one of varied play
  const led = tv.chapters.find((c) => c.from === open.chapters.find((x) => x.title === SECRET).from);
  assert.deepEqual([led.kind, led.title, led.name, led.cover], ['variety', null, null, null]);
  // the pages inside Vestigo still name it
  assert.equal((await h.get('/stats/trophy-case')).top_game.title, SECRET);
});

test('Year and Month in review do not name it, and every figure counts it', async () => {
  await hide(false);
  // it is new and finished in 2026, and the most played game of both years
  await h.patch(`/games/${id}/dates`, { completed_on: '2026-06-11' });
  const asks = ['/stats/year/2026', '/stats/year/2027', '/stats/month/2026-06', '/stats/month/2027-06'];
  // what the page asks beside the year (it says so: other pages name every game)
  const beside = ['/stats/achievements?range=year:2027', '/stats/timeline?range=year:2027&group=month', '/stats/records?range=year:2027'];
  const read = async (list) => { const out = []; for (const u of list) out.push(await h.get(u)); return out; };
  const open = await read(asks);
  const openBeside = await read(beside);
  for (const x of [...open, ...openBeside]) assert.ok(JSON.stringify(x).includes(SECRET), '(named while it is not hidden)');
  await hide(true);
  const now = await read(asks);
  const nowBeside = await read(beside.map((u) => `${u}&hidden=unnamed`));
  for (const x of [...now, ...nowBeside]) for (const s of [SECRET, 'Secret feat', `"game_id":${id},`, `"g":${id},`]) assert.ok(!JSON.stringify(x).includes(s), s);
  const figures = (x) => ['total_minutes', 'tracked_minutes', 'estimated_minutes', 'sessions', 'games_played', 'days_played', 'longest_streak', 'busiest_day', 'new_games', 'finished', 'completed', 'platforms', 'months', 'days', 'best_month', 'previous']
    .map((k) => x[k]).concat(x.achievements ? [x.achievements.unlocked, x.achievements.games, x.achievements.points] : []);
  assert.deepEqual(now.map(figures), open.map(figures));
  assert.equal(now[0].finished, 1);
  assert.deepEqual(now[0].finished_list, []);
  for (const x of now) assert.equal(x.top_games[0].title, 'Hades');
  assert.equal(nowBeside[0].unlocked, openBeside[0].unlocked);
  assert.equal(nowBeside[0].rarest[0].name, 'Escaped 0');
  assert.equal(nowBeside[2].longest_session.title, 'Hades');
  const all = (t) => t.eras.reduce((a, e) => a + e.total_minutes, 0);
  assert.equal(all(nowBeside[1]), all(openBeside[1]));
  const lanes = (t) => [...t.games, t.others].reduce((a, g) => a + [...g.tracked, ...g.estimated].reduce((x, y) => x + y, 0), 0);
  assert.equal(lanes(nowBeside[1]), lanes(openBeside[1]));
  // Insights still names it
  assert.ok(JSON.stringify(await h.get(beside[2])).includes(SECRET));
});

test('the opening of the year says nothing of what a hidden game led', async () => {
  const at = (m, d) => new Date(2024, m, d, 20).getTime();
  const games = {};
  for (const t of [SECRET, 'Celeste', 'Doom']) games[t] = (await h.post('/games', { title: `${t} 24`, merge: false })).id;
  const play = (t, m, minutes) => h.post('/sessions', { game_id: games[t], minutes, started_at: at(m, 10) });
  // January and March were the hidden game's, Celeste had a good part of January; autumn was Doom's
  await play(SECRET, 0, 300); await play('Celeste', 0, 200);
  await play(SECRET, 2, 400);
  for (const m of [8, 9, 10]) await play('Doom', m, 200);
  const words = async () => (await h.get('/stats/year/2024')).story.parts.map((p) => (typeof p === 'string' ? p : p.t || p.b)).join('');
  assert.match(await words(), /^2024 opened with Secret Tool 24 and Celeste 24\. Doom 24 took the autumn\./);
  await h.patch(`/games/${games[SECRET]}`, { hidden: true });
  assert.match(await words(), /^2024 opened with Celeste 24\. Doom 24 took the autumn\. 3 new games\.$/);
  await h.patch(`/games/${games.Celeste}`, { hidden: true });
  assert.match(await words(), /^2024 began in January\. Doom 24 took the autumn\. 3 new games\.$/);
  await h.patch(`/games/${games.Doom}`, { hidden: true });
  assert.equal(await words(), '2024 began in January. 3 new games.');
});
