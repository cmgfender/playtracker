// The series pages against the libraries people really have: two copies of one game, yearly sports
// games, a game beside its own beta, expansions sold on their own, names that are no series.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { inferSeries } from '../src/services/series.js';
import { distinctGames } from '../src/services/franchises/match.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { franchiseIndex, matchTitle } from '../src/services/franchises.js';
import { openDb } from '../src/db.js';
import { releaseOf } from '../src/services/franchises/parts.js';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';

const NOW = local(2026, 11, 20, 15);

describe('what is one game', () => {
  const n = (...titles) => distinctGames(titles.map((t) => (Array.isArray(t) ? { title: t[0], release_year: t[1] } : { title: t, release_year: null })));
  test('a beta, a demo, an edition or a remaster is the game it is of', () => {
    for (const pair of [['Stellaris', 'Stellaris: Console Edition'], ['Disco Elysium', 'Disco Elysium - The Final Cut Edition'], ['Bleeding Edge', 'Bleeding Edge Beta'], ['Manor Lords', 'Manor Lords (Game Preview)'],
      ['Starbound', 'Starbound - Unstable'], ['Fortnite', 'Fortnite for Xbox One'], ['Slender', 'Slender (2015)']]) assert.equal(n(...pair), 1, pair.join(' / '));
  });
  test('two games are two, also under one name years apart', () => {
    assert.equal(n('Hades', 'Hades II'), 2);
    assert.equal(n(['Prey', 2006], ['Prey', 2017]), 2);
  });
});

test('half a word and a name on the box are no series', () => {
  const s = inferSeries(["Don't Starve", "Don't Escape", "Sid Meier's Pirates!", "Sid Meier's Railroads!"].map((title, id) => ({ id, title })));
  assert.equal(s.size, 0, JSON.stringify([...s]));
});

test('a beta belongs to the game it came out with', () => {
  assert.equal(matchTitle('Overwatch Beta', { played: 2016 }).entry, 'Overwatch');
  assert.equal(matchTitle('Overwatch Beta', { year: 2022 }).entry, 'Overwatch 2');
  assert.equal(matchTitle('Overwatch Beta', { played: 2016 }).how, 'test');
});

test('a James Bond game keeps the title it was given; its page still knows the 1997 game from the 2010 one', () => {
  assert.equal(releaseOf('GoldenEye 007', 1997), null);
  assert.equal(releaseOf('Doom', 1993), 1993);
  assert.deepEqual([1997, 2010].map((y) => matchTitle('GoldenEye 007', { year: y }).entry), ['GoldenEye 007', 'GoldenEye 007 (2010)']);
});

describe('in a library', () => {
  let h; let n = 1; const id = {};
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    const meta = h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, 0)");
    const tag = h.db.prepare("INSERT INTO game_tags(game_id, kind, name) VALUES (?, 'franchise', ?)");
    const add = async (key, title, year, { hours = 0, status = null, tags = [] } = {}) => {
      const g = await addGame(h, title); id[key] = g;
      meta.run(g, n++, title, Date.UTC(year, 5, 1));
      if (status) h.db.prepare('UPDATE games SET status = ? WHERE id = ?').run(status, g);
      for (const t of tags) tag.run(g, t);
      if (hours) await logSession(h, g, local(2026, 6, n, 8), hours * 60);
    };
    await add('mw3a', 'Call of Duty: Modern Warfare 3', 2011);
    await add('mw3b', 'Call of Duty: Modern Warfare 3 - Xbox 360', 2011, { status: 'beaten' });
    await add('madden20', 'Madden NFL 20', 2019, { hours: 5 });
    await add('madden07', 'Madden NFL 07', 2006, { hours: 3 });
    await add('madden16', 'Madden NFL 16', 2015);
    await add('civ4', "Sid Meier's Civilization IV", 2005, { hours: 4 });
    await add('war', "Sid Meier's Civilization IV: Warlords", 2006, { hours: 1 });
    await add('bnw', "Sid Meier's Civilization V: Brave New World", 2013);
    await add('gta4', 'Grand Theft Auto IV: The Complete Edition', 2008, { hours: 2 });
    await add('hb2', "Hellblade II: Senua's Saga", 2024, { hours: 6 });
    const heroes = ['Marvel', 'Iron Man', 'Hulk', 'Thor'];
    await add('av', "Marvel's Avengers", 2020, { hours: 2, tags: heroes });
    await add('mvl', 'Marvel Heroes Omega', 2017, { hours: 1, tags: heroes });
    await add('mr', 'Marvel Rivals', 2024, { hours: 1, tags: ['Marvel'] });
    await add('st', 'Stellaris', 2016, { hours: 1 });
    await add('stc', 'Stellaris: Console Edition', 2019, { hours: 1 });
    await add('mc', 'Minecraft', 2011, { hours: 9 });
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });
  const item = (f, t) => f.items.find((it) => it.title === t);

  test('a copy you never started does not hide the one you finished', async () => {
    const it = item(await h.get('/franchises/call-of-duty'), 'Call of Duty: Modern Warfare 3');
    assert.deepEqual([it.state, it.game.state, it.others.length], ['finished', 'finished', 1]);
  });

  test('a yearly sports series suggests the newest, never an old season', async () => {
    const f = await h.get('/franchises/madden-nfl');
    assert.deepEqual(f.picks.map((p) => [p.why, p.title]), [['newest', 'Madden NFL 27']]);
    assert.equal(f.next.title, 'Madden NFL 27');
    assert.deepEqual(f.guide.you.skipped, []);
  });

  test('an expansion is with its game; without the game it stands by itself', async () => {
    const f = await h.get('/franchises/civilization');
    assert.deepEqual(item(f, "Sid Meier's Civilization IV").addons.map((a) => [a.id, a.kind]), [[id.war, 'expansion']]);
    assert.ok(f.items.some((it) => it.kind === 'other' && it.game.id === id.bnw));
    assert.equal(f.minutes, 300);
  });

  test('a Complete Edition holds the episodes that come with it', async () => {
    const it = item(await h.get('/franchises/grand-theft-auto'), 'Grand Theft Auto: Episodes from Liberty City');
    assert.deepEqual([it.state, it.via.game_id], ['owned', id.gta4]);
  });

  test('Hellblade II by the title stores give it', async () => {
    const f = await h.get('/franchises/hellblade');
    assert.ok(!f.picks.some((p) => /II/.test(p.title)), JSON.stringify(f.picks));
  });

  test('no page for a game and its own edition, nor one for every hero of the same games; nothing to finish in Minecraft', async () => {
    const { items } = await h.get('/franchises');
    const names = items.map((x) => x.name);
    assert.ok(names.includes('Marvel'));
    for (const no of ['Iron Man', 'Hulk', 'Thor', 'Stellaris']) assert.ok(!names.includes(no), no);
    assert.ok(!(await h.get('/franchises/minecraft')).picks.some((p) => p.why === 'finish'));
  });

  test('marking a game works out its own series again, no other, and all are as a server that starts now has them', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'series-'));
    const text = (db) => JSON.stringify([...franchiseIndex(db, { now: NOW })].map(([key, r]) => [key, r.name, r.totals, r.items, r.eras, r.guide, r.picks, r.next, r.your_order, r.story, r.mainline]));
    const set = (sql, ...args) => h.db.prepare(sql).run(...args);
    const changes = [
      () => set("UPDATE games SET status = 'completed' WHERE id = ?", id.gta4),
      () => set("UPDATE games SET status = 'wishlist' WHERE id = ?", id.war),
      () => set("UPDATE games SET beaten_on = '2020-01-02' WHERE id = ?", id.madden07),
      () => set("UPDATE games SET cover_url = 'https://example.com/a.jpg' WHERE id = ?", id.mw3a),
      () => set("UPDATE games SET title = 'Madden NFL 08', norm_title = 'madden nfl 08' WHERE id = ?", id.madden07),
      () => set('UPDATE game_meta SET release_date = ? WHERE game_id = ?', Date.UTC(2007, 7, 14), id.madden07),
      () => set('UPDATE entries SET playtime_min = playtime_min + 90 WHERE game_id = ?', id.madden20),
      () => logSession(h, id.gta4, local(2026, 10, 3, 8), 45),
      () => set('UPDATE entries SET game_id = ? WHERE game_id = ?', id.gta4, id.war),
    ];
    try {
      for (const [i, change] of changes.entries()) {
        const before = franchiseIndex(h.db, { now: NOW });
        await change();
        const file = path.join(dir, `${i}.db`);
        h.db.prepare('VACUUM INTO ?').run(file);
        const copy = openDb(file);
        assert.equal(text(h.db), text(copy), `change ${i}`);
        copy.close();
        if (i === 0) {
          const after = franchiseIndex(h.db, { now: NOW });
          assert.notEqual(after.get('grand-theft-auto'), before.get('grand-theft-auto'));
          assert.equal(after.get('madden-nfl') ?? after.get('madden'), before.get('madden-nfl') ?? before.get('madden'));
          assert.ok([...after].filter(([key, r]) => before.get(key) === r).length >= after.size - 1);
        }
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
