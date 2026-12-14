// Real routes on a disposable database, including histories with no hours or dates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, installFetchGuard } from './helpers/ui-e2e-harness.js';

async function world(t, runtime) {
  const guard = installFetchGuard();
  t.after(() => { guard.restore(); assert.deepEqual(guard.external, []); });
  const app = await startApp({runtime});
  t.after(() => app.close());
  const post = (path, body) => app.ok(path, {method:'POST', body});
  const patch = (path, body) => app.ok(path, {method:'PATCH', body});
  return { ...app, post, patch };
}

async function check(app, names, total, minutes) {
  const [all, played, never, lifetime] = await Promise.all([
    '/games?hidden=all&limit=5000', '/games?hidden=all&played=true&limit=5000',
    '/games?hidden=all&played=false&limit=5000', '/stats/lifetime',
  ].map(path => app.ok(path)));
  assert.equal(all.total, total);
  assert.equal(played.total, lifetime.games_played);
  assert.equal(played.total + never.total, total);
  assert.equal(played.total_minutes, minutes);
  assert.equal(never.total_minutes, 0);
  assert.equal(lifetime.total_minutes, minutes);
  assert.deepEqual(new Set(played.items.map(g => g.title)), new Set(names));
  assert.deepEqual(new Set([...played.items,...never.items].map(g => g.id)), new Set(all.items.map(g => g.id)));
  const want = new Set(names);
  for (const g of all.items) assert.equal(g.is_played, want.has(g.title), g.title);
  return all.items;
}

for (const runtime of ['ios','server']) {
  test(runtime + ' • old consoles, a wishlist and hours without dates', async t => {
    const app = await world(t, runtime);
    await app.post('/playthroughs/bulk',{remember:true,rows:[
      {title:'Super Mario 64',platform:'n64',status:'beaten',year:1996,minutes:null},
      {title:'Metroid Prime',platform:'gamecube',status:null,year:null,minutes:null},
    ]});
    await app.post('/import',{games:[
      {title:'Wishlist game',status:'wishlist',platform:'steam',playtime_minutes:0},
      {title:'Undated import',platform:'steam',playtime_minutes:65},
    ]});
    const titles = ['Super Mario 64','Metroid Prime','Undated import'];
    const items = await check(app, titles, 4, 65);
    const game = items.find(g => g.title === 'Metroid Prime');
    assert.equal(game.last_played_at, null);
    assert.equal(game.minutes, 0);
    const pick = (await app.ok('/suggest?mode=new')).picks.find(p => p.game_id === game.id);
    assert.equal(pick.mode_match, false);
    assert.ok(!pick.reasons.some(r => r.id === 'fresh' || /never played/i.test(r.text)));
    const {entries} = await app.ok('/games/' + game.id);
    await app.patch('/entries/' + entries[0].id, {excluded:true});
    await check(app, [titles[0],titles[2]], 4, 65);
    await app.patch('/entries/' + entries[0].id, {excluded:false});
    await check(app, titles, 4, 65);
  });

  test(runtime + ' • only status evidence, earned versus locked trophies and a private title', async t => {
    const app = await world(t, runtime);
    const played = ['playing','beaten','completed','dropped'];
    const titles = [...played,'backlog','wishlist','Earning trophies','Locked trophies'];
    for (const title of titles) await app.post('/games',{title, status:title.includes('trophies') ? 'unset' : title});
    const insert = app.db.prepare(`INSERT INTO achievements(entry_id, ach_id, unlocked, first_seen_at, updated_at)
      SELECT e.id, 'first', ?, 1, 1 FROM entries e JOIN games g ON g.id = e.game_id WHERE g.title = ?`);
    for (const title of titles.slice(-2)) assert.equal(Number(insert.run(Number(title === 'Earning trophies'), title).changes), 1);
    played.push('Earning trophies');
    const items = await check(app, played, titles.length, 0);
    const id = items.find(g => g.title === 'playing').id;
    await app.patch('/games/' + id, {hidden:true});
    assert.equal((await app.ok('/games?played=true')).total, played.length - 1);
    assert.deepEqual((await app.ok('/games?hidden=only&played=true')).items.map(g => g.id), [id]);
    await check(app, played, titles.length, 0);
  });

  test(runtime + ' • 2,401 games, one marathon, multilingual titles, tied sort keys and a wishlist', async t => {
    const app = await world(t, runtime);
    const games = Array.from({length:2401}, (_, i) => ({
      title: ['東京の夜','L’été à Montréal','لعبة جديدة','90%_OFF','A+B & C'][i] || 'Archive ' + i,
      platform: ['steam','psn','xbox'][i % 3],
      status: i % 4 === 1 ? 'wishlist' : 'unset',
      playtime_minutes: i === 0 ? 600000 : i % 4 === 2 ? 1 : 0,
    }));
    await app.post('/import',{games});
    await check(app, games.filter(g => g.playtime_minutes).map(g => g.title), games.length, 600600);
    const ids = new Set();
    for (let offset = 0; offset < 600; offset += 120) {
      const page = await app.ok('/games?status=wishlist&played=false&sort=playtime&limit=120&offset=' + offset);
      assert.equal(page.total, 600);
      for (const game of page.items) ids.add(game.id);
    }
    assert.equal(ids.size, 600);
    for (const {title} of games.slice(0,5)) {
      const matches = await app.ok('/games?' + new URLSearchParams({q:title}));
      assert.deepEqual(matches.items.map(g => g.title), [title]);
    }
  });
}
