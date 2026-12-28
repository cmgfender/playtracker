// The Checkup (Tidy up): bulk fills of dates Vestigo knows for sure, findings worth a look, and one
// game's checkup. A fill only fills an empty date, never stores a guess as sure, never breaks the
// order of a game's dates, previews without changing anything, and one Undo takes a batch back.
process.env.TZ = 'America/New_York';

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, guardNetwork, restoreNetwork, local, startApp, assertInvariants, report, DAY } from './helpers/sessions-stats-harness.js';

const NOW = local(2026, 12, 12, 20, 0);
before(() => { guardNetwork(); clock.install(NOW); });
after(() => { clock.uninstall(); restoreNetwork(); });

const fresh = async () => { clock.set(NOW); return startApp(); };
/** A store account reporting these games; returns { account, ids: { title: game id } }. */
async function store(h, games, name = 'Store') {
  const acc = await h.post('/accounts', { platform: 'custom', name, config: {} });
  await report(h, acc.id, games.map((g, i) => ({ id: g.id || `g${i}`, title: g.title, playtime_minutes: g.minutes ?? 0, ...(g.last ? { last_played_at: g.last } : {}), ...(g.first ? { first_played_at: g.first } : {}) })));
  const ids = {};
  for (const g of games) ids[g.title] = h.db.prepare('SELECT game_id FROM entries WHERE title = ? AND account_id = ?').get(g.title, acc.id).game_id;
  return { account: acc.id, ids };
}
const startOf = (h, id) => h.db.prepare('SELECT started_on FROM games WHERE id = ?').get(id).started_on;
const item = (list, id) => list.items.find((x) => x.game_id === id);

describe('Start dates you already have', () => {
  test('the platform reports the first play: sure, that day; preview changes nothing; apply fills; one Undo', async () => {
    const h = await fresh();
    try {
      const first = local(2024, 6, 20, 21, 0);
      const { ids } = await store(h, [{ title: 'Spider-Man 2', minutes: 1900, first, last: NOW - 30 * DAY }]);
      const id = ids['Spider-Man 2'];
      const list = await h.get('/librarian/checks/start-dates');
      assert.deepEqual({ ...item(list, id), at: undefined, cover_url: undefined }, { game_id: id, title: 'Spider-Man 2', value: '2024-06-20', sure: true, from: 'platform', at: undefined, cover_url: undefined, platform: 'custom', systems: ['Custom tracker'] });
      const body = { items: [{ game_id: id, value: '2024-06-20' }] };
      const pre = await h.call('POST', '/librarian/checks/start-dates/apply?dry_run=true', body);
      assert.equal(pre.status, 200, JSON.stringify(pre.body));
      assert.equal(pre.body.dry_run, true);
      assert.equal(startOf(h, id), null, 'a preview fills nothing');
      const r = await h.post('/librarian/checks/start-dates/apply', body);
      assert.equal(r.count, 1);
      assert.equal(startOf(h, id), '2024-06-20');
      assert.equal(item(await h.get('/librarian/checks/start-dates'), id), undefined, 'not offered once filled');
      await h.post(`/changes/${r.change.id}/undo`, {});
      assert.equal(startOf(h, id), null, 'Undo takes it back');
      assertInvariants(h);
    } finally { await h.close(); }
  });

  test('hours from before Vestigo with no first-play date: never offered as sure', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [{ title: 'Stardew Valley', minutes: 12000, last: NOW - 60 * DAY }]);
      const x = item(await h.get('/librarian/checks/start-dates'), ids['Stardew Valley']);
      assert.ok(!x || x.sure === false, 'only ever a likely month');
      if (x) assert.match(x.value, /^\d{4}-\d{2}$/);
    } finally { await h.close(); }
  });

  test('watched from its first minute: the first session is the start, sure', async () => {
    const h = await fresh();
    try {
      const acc = await h.post('/accounts', { platform: 'custom', name: 'Store', config: {} });
      clock.set(NOW - 20 * DAY);
      await report(h, acc.id, [{ id: 'a', title: 'Balatro', playtime_minutes: 0 }]);
      clock.set(NOW - 10 * DAY);
      await report(h, acc.id, [{ id: 'a', title: 'Balatro', playtime_minutes: 90 }]);
      clock.set(NOW);
      const id = h.db.prepare("SELECT game_id FROM entries WHERE title = 'Balatro'").get().game_id;
      const x = item(await h.get('/librarian/checks/start-dates'), id);
      assert.ok(x, 'offered');
      assert.equal(x.sure, true);
      assert.equal(x.from, 'tracked');
      const sess = h.db.prepare("SELECT MIN(COALESCE(s.started_at, s.window_start, s.window_end)) t FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.game_id = ? AND s.kind = 'play'").get(id).t;
      const d = new Date(sess);
      assert.equal(x.value, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    } finally { await h.close(); }
  });

  test('a start you set is never touched, and a value that changed since is not written', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [{ title: 'God of War', minutes: 1500, first: local(2025, 5, 10, 12), last: NOW - 9 * DAY }]);
      const id = ids['God of War'];
      await h.call('PATCH', `/games/${id}/dates`, { started_on: '2025-06' });
      assert.equal(item(await h.get('/librarian/checks/start-dates'), id), undefined, 'a game with a start date is not offered');
      const r = await h.post('/librarian/checks/start-dates/apply', { items: [{ game_id: id, value: '2025-05-10' }] });
      assert.equal(r.count, 0);
      assert.equal(r.stale, 1);
      assert.equal(startOf(h, id), '2025-06', 'yours is kept');
    } finally { await h.close(); }
  });

  test('a start that would come after the game\'s beaten date is left out', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [{ title: 'Astro Bot', minutes: 700, first: local(2025, 9, 24, 12), last: NOW - 40 * DAY }]);
      const id = ids['Astro Bot'];
      await h.call('PATCH', `/games/${id}/dates`, { beaten_on: '2025-08' });
      assert.equal(item(await h.get('/librarian/checks/start-dates'), id), undefined);
    } finally { await h.close(); }
  });

  test('skipped games stay out of the check until the skip is undone', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [{ title: 'Bloodborne', minutes: 2400, first: local(2025, 11, 8, 12), last: NOW - 9 * DAY }]);
      const id = ids.Bloodborne;
      const r = await h.post('/librarian/checks/start-dates/apply', { items: [], skip: [{ game_id: id }] });
      assert.equal(r.skipped, 1);
      assert.equal(item(await h.get('/librarian/checks/start-dates'), id), undefined);
      await h.post(`/changes/${r.change.id}/undo`, {});
      assert.ok(item(await h.get('/librarian/checks/start-dates'), id), 'back after Undo');
    } finally { await h.close(); }
  });

  test('a play you typed for just a year starts it in that year, as you said it', async () => {
    const h = await fresh();
    try {
      const id = (await h.post('/games', { title: 'Super Mario Bros. 3', merge: false })).id;
      const p = await h.call('POST', `/games/${id}/playthroughs`, { platform: 'NES', year: 1990, minutes: 600 });
      assert.equal(p.status, 200, JSON.stringify(p.body));
      const x = item(await h.get('/librarian/checks/start-dates'), id);
      assert.equal(x?.value, '1990');
      assert.equal(x.sure, true);
      assert.equal(x.from, 'yours');
    } finally { await h.close(); }
  });
});

describe('Findings', () => {
  test('finished with no play at all', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [{ title: 'Outer Wilds', minutes: 0 }]);
      const id = ids['Outer Wilds'];
      await h.call('PATCH', `/games/${id}`, { status: 'beaten' });
      const f = await h.get('/librarian/checks/finished-no-play');
      assert.equal(f.kind, 'finding');
      assert.ok(item(f, id));
      const d = await h.post('/librarian/checks/finished-no-play/dismiss', { game_ids: [id] });
      assert.equal(item(await h.get('/librarian/checks/finished-no-play'), id), undefined, '"This is right" keeps it out');
      await h.post(`/changes/${d.change.id}/undo`, {});
      assert.ok(item(await h.get('/librarian/checks/finished-no-play'), id));
    } finally { await h.close(); }
  });

  test('played before it came out, and a start date after the first play', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [{ title: 'Wrong Match', minutes: 600, first: local(2019, 3, 2, 12), last: NOW - 50 * DAY }]);
      const id = ids['Wrong Match'];
      h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, 1, 'title', 'Wrong Match', ?, ?)").run(id, local(2023, 8, 3, 12), NOW);
      const f = await h.get('/librarian/checks/before-release');
      assert.deepEqual(item(f, id)?.why, { first_play: '2019-03-02', from: 'platform', released: '2023-08-03' });
      await h.call('PATCH', `/games/${id}/dates`, { started_on: '2020' });
      const s = item(await h.get('/librarian/checks/start-after-play'), id);
      assert.equal(s?.why.value, '2019-03-02');
    } finally { await h.close(); }
  });

  const matched = (h, id, { name, released = null, main = null, extra = null, tags = [] }) => {
    h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, ttb_main, ttb_extra, fetched_at) VALUES (?, ?, 'title', ?, ?, ?, ?, ?)").run(id, id + 1000, name, released, main, extra, NOW);
    for (const [kind, tag] of tags) h.db.prepare('INSERT INTO game_tags(game_id, kind, name) VALUES (?, ?, ?)').run(id, kind, tag);
  };

  test('play before the release (early access) is no finding; years before it, or typed well before it, still is', async () => {
    const h = await fresh();
    try {
      const day = (d) => local(2021, 11, d, 20);
      const { ids } = await store(h, [
        { title: 'Five Days Early', minutes: 600, first: day(4), last: NOW - 50 * DAY },
        { title: 'Eleven Days Early', minutes: 600, first: local(2021, 10, 29, 20), last: NOW - 50 * DAY },
        { title: 'Three Years Early', minutes: 600, first: local(2018, 11, 19, 20), last: NOW - 50 * DAY },
        { title: 'Another Game', minutes: 600, first: local(2009, 4, 23, 20), last: NOW - 50 * DAY },
      ]);
      for (const [name, id] of Object.entries(ids)) matched(h, id, { name, released: Date.UTC(2021, 10, 9) });
      const typed = async (title, first_played_at) => {
        const { id } = await h.post('/games', { title, merge: false, played_on: 'PC', history: { minutes: 600, first_played_at, last_played_at: local(2021, 12, 20) } });
        matched(h, id, { name: title, released: Date.UTC(2021, 10, 9) });
        return id;
      };
      const near = await typed('Typed Five Days Early', day(4));
      const far = await typed('Typed Eleven Days Early', local(2021, 10, 29, 20));
      const f = await h.get('/librarian/checks/before-release');
      assert.deepEqual(f.items.map((x) => x.game_id).sort((a, b) => a - b), [ids['Another Game'], far].sort((a, b) => a - b));
      const review = (await h.get('/librarian')).issues.filter((x) => x.group === 'Dates' && /predates this release/.test(x.why)).map((x) => x.game);
      assert.ok(review.includes(ids['Another Game']), 'the review list says the same');
      assert.ok(!review.includes(ids['Five Days Early']) && !review.includes(ids['Three Years Early']));
      const own = async (id) => (await h.get(`/games/${id}/checkup`)).suggestions.findings.map((x) => x.id);
      assert.deepEqual(await own(ids['Five Days Early']), []);
      assert.deepEqual(await own(near), []);
    } finally { await h.close(); }
  });

  test('far longer than the game takes: only for a game with an end to reach', async () => {
    const h = await fresh();
    try {
      const games = [
        ['A Story', [['genre', 'Adventure'], ['mode', 'Single player']]],
        ['A Co-op Story', [['genre', 'Shooter'], ['mode', 'Single player'], ['mode', 'Co-operative']]],
        ['No Tags', []],
        ['A Racer', [['genre', 'Racing'], ['mode', 'Single player']]],
        ['A Sports Game', [['genre', 'Sport']]],
        ['An Online Shooter', [['genre', 'Shooter'], ['mode', 'Multiplayer']]],
        ['An MMO', [['genre', 'Role-playing (RPG)'], ['mode', 'Massively Multiplayer Online (MMO)']]],
        ['A Sandbox', [['genre', 'Adventure'], ['theme', 'Sandbox']]],
      ];
      const { ids } = await store(h, games.map(([title]) => ({ title, minutes: 6000, last: NOW - 50 * DAY })));
      for (const [title, tags] of games) matched(h, ids[title], { name: title, main: 600, tags });
      const f = await h.get('/librarian/checks/too-long');
      assert.deepEqual(f.items.map((x) => x.title).sort(), ['A Co-op Story', 'A Story', 'No Tags']);
      assert.deepEqual(item(f, ids['A Story']).why, { minutes: 6000, typical: 600, times: 10 });
    } finally { await h.close(); }
  });

  test('the Checkup answer counts every check, and one game\'s checkup lists its own', async () => {
    const h = await fresh();
    try {
      const { ids } = await store(h, [{ title: 'Spider-Man 2', minutes: 1900, first: local(2024, 6, 20, 21), last: NOW - 30 * DAY }, { title: 'Stardew Valley', minutes: 12000, last: NOW - 60 * DAY }]);
      const c = await h.get('/librarian/checkup');
      const fill = c.fills.find((x) => x.id === 'start-dates');
      assert.equal(fill.sure, 1);
      assert.equal(c.meters.start_dates.can_fill, 1);
      assert.ok(c.waiting >= 1);
      const g = await h.get(`/games/${ids['Spider-Man 2']}/checkup`);
      assert.equal(g.first_play.sure.on, '2024-06-20');
      assert.equal(g.suggestions.fills[0].id, 'start-dates');
      assert.ok(g.marks.some((m) => m.key === 'first_platform'));
    } finally { await h.close(); }
  });

  test('bad requests', async () => {
    const h = await fresh();
    try {
      assert.equal((await h.call('GET', '/librarian/checks/nope')).status, 404);
      assert.equal((await h.call('POST', '/librarian/checks/gone/apply', { items: [] })).status, 400);
      assert.equal((await h.call('POST', '/librarian/checks/start-dates/apply', { items: [{ game_id: 'x', value: '2020' }] })).status, 400);
      assert.equal((await h.call('POST', '/librarian/checks/start-dates/apply', { items: [{ game_id: 1, value: 'soon' }] })).status, 400);
      assert.equal((await h.call('POST', '/librarian/checks/start-dates/apply', {})).status, 400);
      assert.equal((await h.call('GET', '/games/999/checkup')).status, 404);
    } finally { await h.close(); }
  });
});
