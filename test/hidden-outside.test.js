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
