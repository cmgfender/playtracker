// Your public GameTrack profile, read by its username: finishes, ratings and what you are playing fill in
// what is empty, once, and never replace what you set. (A fake gametrack.app answers here.)
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { openDb, libraryReplaced } from '../src/db.js';
import { Settings, gameTrackName } from '../src/services/settings.js';
import { importGameTrack } from '../src/services/gametrack.js';
import { GameTrackProfile } from '../src/services/gametrackprofile.js';
import { ProviderError } from '../src/providers/http.js';
import { normalizeTitle } from '../src/services/titles.js';
import { dayOf } from '../src/services/statusdates.js';

const DAY = 86_400_000;
const NOW = Date.now();
const ago = (days) => NOW - days * DAY;
const quiet = { info() {}, warn() {}, error() {} };

/** A library, and a profile whose lists a test sets. */
function setup() {
  const db = openDb(':memory:');
  const settings = new Settings(db);
  const site = { finished: [], playing: [], asked: [], fail: null };
  const http = async (url, opts) => {
    site.asked.push([url, opts.headers]);
    if (site.fail) throw site.fail;
    await site.wait;
    const list = url.includes('/finished') ? 'finished' : 'playing';
    return { user: { username: 'joe' }, [list]: site[list] };
  };
  settings.set({ gametrack_username: 'joe' });
  const live = new GameTrackProfile({ db, settings, log: quiet, http });
  const add = (title, { status = 'unset', rating = null, igdb = null, created = ago(400), played = null, year = null, hidden = 0, account = false, ...dates } = {}) => {
    const id = Number(db.prepare('INSERT INTO games(title, norm_title, status, rating, hidden, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(title, normalizeTitle(title), status, rating, hidden, created, created).lastInsertRowid);
    for (const [k, v] of Object.entries(dates)) db.prepare(`UPDATE games SET ${k} = ? WHERE id = ?`).run(v, id);
    if (igdb || year) db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, locked, fetched_at, tries, release_date) VALUES (?, ?, 'title', 0, 1, 0, ?)").run(id, igdb, year && Date.UTC(year, 5, 1));
    if (played || account) db.prepare("INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, last_played_at, first_seen_at) VALUES (?, 'steam', ?, ?, 60, ?, ?)").run(id, `x${id}`, title, played, created);
    return id;
  };
  const game = (id) => ({ ...db.prepare('SELECT status, rating, started_on, beaten_on, completed_on, dropped_on FROM games WHERE id = ?').get(id) });
  const done = (igdb, title, at, more = {}) => ({ igdb_id: igdb, title, url: '', release_year: null, platforms: ['PS5'], finished_at: new Date(at).toISOString().replace('Z', '+00:00'), hours_played: 10, rating: null, ...more });
  return { db, settings, site, live, add, game, done };
}

describe('a GameTrack profile', () => {
  test('a finish brings Beaten, its day and the rating; hours and games are not touched', async () => {
    const { db, live, site, add, game, done } = setup();
    const id = add('Grand Theft Auto VI', { status: 'playing', igdb: 7, created: ago(40), played: ago(18) });
    site.finished = [done(7, 'GTA 6', ago(17), { rating: 9 }), done(8, 'Not Here', ago(20))];
    await live.read();
    assert.deepEqual(game(id), { status: 'beaten', rating: 9, started_on: null, beaten_on: dayOf(ago(17)), completed_on: null, dropped_on: null });
    assert.equal(db.prepare('SELECT COUNT(*) n FROM games').get().n, 1);
    assert.equal(db.prepare('SELECT SUM(playtime_min) n FROM entries').get().n, 60);
    const { last } = live.status();
    assert.deepEqual([last.ok, last.missing, last.missing_titles, last.news.games, last.news.titles], [true, 1, ['Not Here'], 1, ['Grand Theft Auto VI']]);
    assert.equal(site.asked[0][0], 'https://gametrack.app/api/v1/users/joe/finished?limit=50');
    assert.equal(site.asked[0][1]['User-Agent'], 'Vestigo');
  });

  test('what you set stays: a rating, a date, a dropped game, and a game played since', async () => {
    const { live, site, add, game, done } = setup();
    const own = add('Own', { status: 'completed', rating: 6, igdb: 1, beaten_on: '2020-01-02' });
    const dropped = add('Dropped', { status: 'dropped', igdb: 2 });
    const since = add('Since', { status: 'playing', igdb: 3, played: ago(1) });
    const before = add('Before', { status: 'playing', igdb: 4, created: ago(5) });
    site.finished = [done(1, 'Own', ago(9), { rating: 9 }), done(2, 'Dropped', ago(9)), done(3, 'Since', ago(9)), done(4, 'Before', ago(9))];
    await live.read();
    assert.deepEqual(game(own), { status: 'completed', rating: 6, started_on: null, beaten_on: '2020-01-02', completed_on: null, dropped_on: null });
    assert.deepEqual([game(dropped).status, game(dropped).beaten_on], ['dropped', null]);
    assert.equal(game(since).status, 'playing');
    assert.equal(game(before).status, 'playing', 'finished before it was in this library: a later go');
  });

  test('each finish and rating is taken once: what you clear afterwards stays cleared', async () => {
    const { db, live, site, add, game, done } = setup();
    const id = add('Hades', { igdb: 1 });
    site.finished = [done(1, 'Hades', ago(30), { rating: 8 })];
    await live.read();
    assert.deepEqual([game(id).status, game(id).rating], ['beaten', 8]);
    db.prepare("UPDATE games SET status = 'unset', rating = NULL, beaten_on = NULL WHERE id = ?").run(id);
    await live.read();
    site.finished = [done(1, 'Hades', ago(30), { rating: 9 })];
    await live.read();
    assert.deepEqual([game(id).status, game(id).rating, game(id).beaten_on], ['unset', null, null]);
  });

  test('the export says which of its finishes were 100%: those become Completed, one you called Beaten stays', async () => {
    const { live, site, add, game, done } = setup();
    const ids = [add('All Of It', { igdb: 1 }), add('Story', { igdb: 2 }), add('Yours', { igdb: 3, status: 'beaten' })];
    site.finished = [done(1, 'All Of It', ago(9)), done(2, 'Story', ago(9)), done(3, 'Yours', ago(9))];
    await live.read();
    const rows = [['All Of It', 3], ['Story', 1], ['Yours', 3]].map(([title, all], i) => ({ uuid: `u${i}`, title, igdb_id: String(i + 1), game_state: '4', completion_state: String(all), finish_date: new Date(ago(9)).toISOString() }));
    importGameTrack(live.db, { games: rows });
    assert.deepEqual(ids.map((id) => game(id).status), ['completed', 'beaten', 'beaten']);
    assert.equal(game(ids[0]).completed_on, dayOf(ago(9)));
  });

  test('a rating changed in GameTrack comes along while the one here is GameTrack’s', async () => {
    const { db, live, site, add, game, done } = setup();
    const id = add('Hades', { igdb: 1 });
    for (const rating of [8, 9.5]) { site.finished = [done(1, 'Hades', ago(30), { rating })]; await live.read(); assert.equal(game(id).rating, rating); }
    db.prepare('UPDATE games SET rating = 4 WHERE id = ?').run(id);
    site.finished = [done(1, 'Hades', ago(30), { rating: 10 })];
    await live.read();
    assert.equal(game(id).rating, 4);
  });

  test('a replay finished there moves on too, and keeps the first finish’s date', async () => {
    const { db, live, site, add, game, done } = setup();
    const id = add('Hades', { igdb: 1, played: ago(200) });
    site.finished = [done(1, 'Hades', ago(200))];
    await live.read();
    db.prepare("UPDATE games SET status = 'playing' WHERE id = ?").run(id);
    db.prepare('UPDATE entries SET last_played_at = ? WHERE game_id = ?').run(ago(3), id);
    await live.read();
    assert.equal(game(id).status, 'playing', 'the old finish says nothing about this go');
    site.finished = [done(1, 'Hades', ago(3)), done(1, 'Hades', ago(200))];
    await live.read();
    assert.deepEqual([game(id).status, game(id).beaten_on], ['beaten', dayOf(ago(200))]);
  });

  test('a game being played becomes Playing only where nothing is set, and never by a date that may be the day it was added', async () => {
    const { live, site, add, game } = setup();
    const ids = [add('A', { igdb: 1, played: ago(2) }), add('B', { igdb: 2, status: 'backlog' }), add('C', { igdb: 3, status: 'wishlist' }), add('D', { igdb: 4, played: ago(300) }), add('E', { igdb: 5 })];
    // (a real profile went on listing games their owner had given up a year before)
    site.playing = ['A', 'B', 'C', 'D', 'E'].map((title, i) => ({ igdb_id: i + 1, title, started_at: new Date(ago(i === 4 ? 5 : 390)).toISOString(), hours_played: 0, completion: 5 }));
    await live.read();
    assert.deepEqual(ids.map((id) => game(id).status), ['playing', 'backlog', 'wishlist', 'unset', 'playing']);
    live.db.prepare('UPDATE entries SET last_played_at = ? WHERE game_id = ?').run(ago(1), ids[3]);
    live.db.prepare("UPDATE games SET status = 'unset' WHERE id = ?").run(ids[0]);
    await live.read();
    assert.deepEqual([game(ids[3]).status, game(ids[0]).status], ['playing', 'unset'], 'played again; and one you cleared stays cleared');
    assert.ok(ids.every((id) => !game(id).started_on));
  });

  test('a title alone finds its game, never another release or one of several', async () => {
    const { live, site, add, game, done } = setup();
    const plain = add('Plain Game');
    const old = add('Remade', { igdb: 90, year: 2005 });
    const two = [add('Twice'), add('Twice')];
    const hidden = add('Quiet', { igdb: 5, hidden: 1 });
    site.finished = [done(1, 'Plain Game', ago(9)), done(2, 'Remade', ago(9), { release_year: 2023 }), done(3, 'Twice', ago(9)), done(5, 'Quiet', ago(9))];
    await live.read();
    assert.equal(game(plain).status, 'beaten');
    assert.deepEqual([old, ...two].map((id) => game(id).status), ['unset', 'unset', 'unset']);
    assert.equal(game(hidden).status, 'beaten');
    assert.deepEqual(live.status().last.news.titles, ['Plain Game'], 'a hidden game is not named');
  });

  test('finishes stamped together in bulk bring no dates', async () => {
    const { live, site, add, game, done } = setup();
    const at = Math.floor(ago(50) / 60_000) * 60_000;
    const ids = Array.from({ length: 7 }, (_, i) => add(`Game ${i}`, { igdb: i + 1 }));
    site.finished = ids.map((_, i) => done(i + 1, `Game ${i}`, at + i));
    await live.read();
    assert.ok(ids.every((id) => game(id).status === 'beaten' && !game(id).beaten_on));
  });

  test('a look first says what it would do and changes nothing', async () => {
    const { live, site, add, game, done, settings } = setup();
    settings.set({ gametrack_username: '' });
    const id = add('Hades', { igdb: 1 });
    site.finished = [done(1, 'Hades', ago(30), { rating: 8 })];
    const r = await live.check('https://gametrack.app/user/joe');
    assert.deepEqual([r.username, r.games, r.statuses, r.dates, r.ratings, r.titles], ['joe', 1, 1, 1, 1, ['Hades']]);
    assert.equal(game(id).status, 'unset');
    assert.equal(live.status().configured, false);
  });

  test('a private or unknown profile, an outage and an odd answer are said plainly, and waited out', async () => {
    const { live, site, add, game, done } = setup();
    const id = add('Hades', { igdb: 1 });
    site.fail = new ProviderError('x', { status: 404 });
    await assert.rejects(live.read(), (e) => e.status === 404 && /private/.test(e.message));
    assert.match(live.status().last.error, /no public profile named joe/);
    const n = site.asked.length;
    await live.tick(0);
    assert.equal(site.asked.length, n, 'not asked again at once');
    site.fail = new ProviderError('x', {});
    await assert.rejects(live.read(), /Could not reach gametrack\.app/);
    site.fail = null;
    site.finished = { error: 'x' };
    await assert.rejects(live.read(), /doesn’t know/);
    site.finished = [null, 5, {}, { title: 3 }, done(1, 'Hades', ago(2), { finished_at: 'soon', rating: 'x' })];
    await live.read();
    assert.deepEqual([live.status().last.ok, game(id).status], [true, 'unset']);
  });

  test('it asks about once an hour, sooner after a sync, and a name changed meanwhile takes nothing', async () => {
    const { live, site, add, game, done, settings } = setup();
    const id = add('Hades', { igdb: 1 });
    await live.tick();
    await live.tick();
    await live.kick();
    assert.equal(site.asked.length, 2, 'one look, two lists');
    live.lookedAt = NOW - 20 * 60_000;
    settings.set({ gametrack_state: null });
    site.finished = [done(1, 'Hades', ago(30))];
    let go;
    site.wait = new Promise((r) => { go = r; });
    const look = live.kick();
    settings.set({ gametrack_username: 'ann' });
    go();
    await look;
    assert.equal(game(id).status, 'unset');
    assert.equal(live.status().last, null);
  });

  test('usernames as people type them', () => {
    for (const typed of ['https://gametrack.app/users/joe/', 'joe', ' @joe ', 'gametrack.app/user/joe', 'https://gametrack.app/user/joe/', 'https://www.gametrack.app/user/joe?x=1']) assert.equal(gameTrackName(typed), 'joe');
    for (const typed of ['', '@', '..', 'joe smith', null, 'a'.repeat(61)]) assert.equal(gameTrackName(typed), null);
  });
});

test('over the API: the name is checked and saved, bookkeeping stays inside, another name starts afresh', async () => {
  const { server, app, close } = createApp({ dbFile: ':memory:', scheduler: false, logLevel: 'error' });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const call = async (method, path, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  try {
    app.gametrack.http = async (url) => (url.includes('/finished') ? { finished: [] } : { playing: [] });
    assert.equal((await call('GET', '/gametrack/status')).body.configured, false);
    assert.equal((await call('POST', '/gametrack/read')).status, 400);
    assert.equal((await call('POST', '/gametrack/check', { username: 'joe smith' })).status, 400);
    assert.equal((await call('PUT', '/settings', { gametrack_username: 'joe smith' })).status, 400);
    assert.equal((await call('POST', '/gametrack/check', { username: '@joe' })).body.username, 'joe');
    const saved = await call('PUT', '/settings', { gametrack_username: '@joe' });
    assert.equal(saved.body.gametrack_username, 'joe');
    const read = await call('POST', '/gametrack/read');
    assert.equal(read.body.last.ok, true);
    assert.ok(!('gametrack_state' in (await call('GET', '/settings')).body));
    await call('PUT', '/settings', { gametrack_username: 'ann' });
    assert.equal((await call('GET', '/gametrack/status')).body.last, null);
  } finally { close(); }
});

// The provider can take several seconds. Hold replies so these races are
// deterministic, including a return to the same spelling of a username.
const hold = () => {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return { wait, release };
};
const change = (live, settings, name) => {
  settings.set({ gametrack_username:name, gametrack_state:null });
  live.changed();
};
for (const action of ['disconnect and reconnect', 'change profile', 'restore library']) {
  for (const staleError of [false,true]) test('GameTrack • '+action+' during a read • late '+(staleError?'error':'success'), async t => {
    const { live, settings, add, game, done, db } = setup();
    t.after(()=>db.close());
    const id = add('Portal', { igdb:7 });
    const old = hold(), fresh = hold();
    const requests = [];
    live.http = async url => {
      requests.push(url);
      if (!url.includes('/finished')) return { playing:[] };
      const first = requests.length === 1;
      await (first ? old : fresh).wait;
      if (first && staleError) throw new ProviderError('offline',{});
      return { finished:[done(7,'Portal',ago(10),{rating:first ? 3 : 9})] };
    };
    const a = live.read();
    assert.equal(live.read(),a,'one read per profile');
    if (action==='restore library') libraryReplaced(db);
    else if (action==='change profile') change(live,settings,'ann');
    else { change(live,settings,''); change(live,settings,'joe'); }
    const b = live.read();
    old.release();
    await a;
    assert.equal(game(id).rating,null,'discard the first response');
    assert.equal(live.status().last,null,'old response does not set news or errors');
    assert.equal(live.status().busy,true,'the new read is still running');
    assert.equal(live.read(),b);
    assert.equal(requests.length,2,'skip the old playing request');
    assert.match(requests[1],new RegExp('/'+live.username()+'/finished'));
    fresh.release();
    await b;
    assert.equal(game(id).rating,9);
    assert.equal(live.status().busy,false);
    assert.equal(live.status().last.ok,true);
    assert.equal(live.failures,0);
  });
}
test('GameTrack • an abandoned read cannot overwrite the newly connected profile', async t=>{
  const { live, settings, site, db } = setup();
  t.after(()=>db.close());
  const pending=hold();
  site.wait=pending.wait;
  const old=live.read();
  change(live,settings,'ann');
  site.wait=null;
  const fresh=live.read();
  assert.notEqual(fresh,old);
  await fresh;
  const status=live.status();
  assert.equal(status.last.ok,true);
  pending.release();
  await old;
  assert.deepEqual(live.status(),status);
});
test('GameTrack • reject a preview if the library changed while loading it', async t=>{
  const { live, site, db }=setup();
  t.after(()=>db.close());
  const pending=hold();
  site.wait=pending.wait;
  const check=live.check('ann');
  libraryReplaced(db);
  pending.release();
  await assert.rejects(check,e=>e.status===409);
  assert.equal(live.status().last,null);
});
