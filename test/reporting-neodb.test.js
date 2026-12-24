// Reporting to NeoDB, against a stand-in written from its source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { neodb } from '../src/reporting/neodb.js';

const uuid = (n) => `${'0'.repeat(20)}${n}x`;
function site() {
  const s = { known: new Map(), marks: new Map(), asked: [], posts: [], turn: null };
  s.fetch = async (url, o) => {
    const u = new URL(url); assert.equal(u.origin, 'https://neo.test'); assert.equal(o.redirect, 'manual');
    const path = u.pathname.replace('/api', ''); s.asked.push(path);
    const reads = o.headers.Authorization === 'Bearer READ' && o.method === 'GET';
    if (o.headers.Authorization !== 'Bearer TOK' && !reads) return Response.json({}, { status: 401 });
    if (path === '/me') return Response.json({ username: 'someone', display_name: 'Someone' });
    if (path === '/catalog/fetch') {
      const id = s.known.get(u.searchParams.get('url'));
      // one new game per 15 seconds, for everybody on the server together
      if (!id && s.turn != null) { if (Date.now() < s.turn) return Response.json({ message: 'Try again later' }, { status: 429 }); s.turn = Date.now() + 15_000; }
      return id ? Response.json({ message: 'Item fetched', url: `/api/game/${id}` }, { status: 302, headers: { location: 'https://elsewhere.test/' } }) : Response.json({ message: 'Fetch in progress' }, { status: 202 });
    }
    const id = path.split('/').pop();
    if (o.method === 'GET') return s.marks.has(id) ? Response.json(s.marks.get(id)) : Response.json({}, { status: 404 });
    const b = JSON.parse(o.body); if (!b.shelf_type || b.visibility == null) return Response.json({ detail: [{ msg: 'Field required' }] }, { status: 422 });
    s.posts.push(b); s.marks.set(id, { created_time: '2026-01-01T00:00:00Z', ...b });
    return Response.json({ message: 'OK' });
  };
  return s;
}
const connect = (r) => r.configure('neodb', { config: { url: 'https://neo.test/', token: 'TOK' }, on: true });

test('marks go to the right shelf, only for you, and what you wrote there stays', async () => {
  const s = site(); const { db, add, settings } = library();
  const a = add('Hades', { status: 'beaten', rating: 9, beaten_on: '2025-05-21', igdb: 5 }); add('Portal', { status: 'wishlist', minutes: 0, ext: '400' });
  add('No page', { platform: 'xbox', ext: 'abc' }); add('No status', { status: 'unset' });
  s.known.set('https://www.igdb.com/games/hades', uuid(1)); s.known.set('https://store.steampowered.com/app/400', uuid(2));
  s.marks.set(uuid(1), { shelf_type: 'progress', visibility: 0, comment_text: 'So good', tags: ['roguelike'], rating_grade: 7, created_time: '2025-01-01T00:00:00Z' });
  const r = new Reporting({ db, settings, fetch: s.fetch, targets: [neodb] });
  const st = connect(r); assert.deepEqual([st.pending, st.unmatched], [2, 1]);
  assert.equal((await r.send('neodb')).sent, 2);
  assert.deepEqual(s.marks.get(uuid(1)), { shelf_type: 'complete', visibility: 0, comment_text: 'So good', tags: ['roguelike'], rating_grade: 9, created_time: new Date(2025, 4, 21, 12).toISOString(), post_to_fediverse: false });
  assert.deepEqual(s.marks.get(uuid(2)), { created_time: '2026-01-01T00:00:00Z', shelf_type: 'wishlist', visibility: 2, comment_text: '', tags: [], rating_grade: 0, post_to_fediverse: false });
  // a new rating on the same shelf keeps its day
  db.prepare('UPDATE games SET rating = 8, completed_on = ? WHERE id = ?').run('2025-06-01', a);
  await r.send('neodb');
  assert.equal(s.marks.get(uuid(1)).rating_grade, 8); assert.equal(s.marks.get(uuid(1)).created_time, new Date(2025, 4, 21, 12).toISOString());
  assert.ok(s.posts.every((p) => p.post_to_fediverse === false));
  assert.match((await r.test('neodb')).message, /knows you/);
});

test('a rating taken back leaves NeoDB too, and one made only there stays', async () => {
  const s = site(); const { db, add, settings } = library();
  const a = add('Hades', { status: 'playing', rating: 9, igdb: 5 }); s.known.set('https://www.igdb.com/games/hades', uuid(1));
  const r = new Reporting({ db, settings, fetch: s.fetch, targets: [neodb] }); connect(r);
  const set = async (sql) => { db.exec(`UPDATE games SET ${sql} WHERE id = ${a}`); await r.send('neodb'); return s.marks.get(uuid(1)).rating_grade; };
  assert.equal(await set('rating = 9'), 9);
  assert.equal(await set('rating = NULL'), 0);
  s.marks.get(uuid(1)).rating_grade = 6; // (rated on NeoDB since)
  assert.equal(await set("status = 'paused', completed_on = '2025-06-01'"), 6);
  assert.equal(await set("status = 'dropped'"), 6);
});

test('a game NeoDB is still looking up waits, and is not asked for again at once', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const s = site(); const { db, add, settings } = library(); add('Obscure', { igdb: 6 });
  const r = new Reporting({ db, settings, fetch: s.fetch, targets: [neodb] }); connect(r);
  assert.equal((await r.send('neodb')).sent, 0); assert.equal((await r.send('neodb')).sent, 0);
  assert.equal(s.asked.length, 1);
  s.known.set('https://www.igdb.com/games/obscure', uuid(3)); t.mock.timers.tick(61_000);
  assert.equal((await r.send('neodb')).sent, 1);
  assert.equal(s.marks.get(uuid(3)).shelf_type, 'progress');
});

test('games NeoDB has never seen take turns there, and hold up none it knows', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const s = site(); s.turn = 0; const { db, add, settings } = library();
  for (const n of [1, 2, 3]) add(`A new one ${n}`, { igdb: 10 + n });
  add('Hades', { igdb: 5 }); s.known.set('https://www.igdb.com/games/hades', uuid(9));
  const r = new Reporting({ db, settings, fetch: s.fetch, targets: [neodb] }); connect(r); t.after(() => r.stop());
  assert.equal((await r.send('neodb')).sent, 1); assert.ok(s.marks.has(uuid(9)));
  assert.equal(s.asked.filter((p) => p === '/catalog/fetch').length, 4);
  // it goes on by itself, one game at a time, and what was sent last stays on the page
  const settle = async () => { while (r.busy) await new Promise((ok) => setImmediate(ok)); };
  for (const looks of [5, 6]) { t.mock.timers.tick(20_000); await settle(); assert.equal(s.asked.filter((p) => p === '/catalog/fetch').length, looks); }
  assert.equal(r.status('neodb').last.sent, 1);
  for (const n of [1, 2, 3]) s.known.set(`https://www.igdb.com/games/a-new-one-${n}`, uuid(n));
  t.mock.timers.tick(61_000); await settle(); await r.send('neodb');
  assert.equal(s.marks.size, 4);
});

test('when others on the server take every turn, it is left to the next ordinary send', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const s = site(); s.turn = Infinity; const { db, add, settings } = library(); add('Crowded out', { igdb: 21 }); add('Crowded out too', { igdb: 22 });
  const r = new Reporting({ db, settings, fetch: s.fetch, targets: [neodb] }); connect(r); t.after(() => r.stop());
  assert.equal((await r.send('neodb')).ok, true);
  for (let i = 0; i < 20; i++) { t.mock.timers.tick(20_000); while (r.busy) await new Promise((ok) => setImmediate(ok)); }
  const asked = s.asked.length; assert.ok(asked <= 6, String(asked));
  s.turn = 0; await r.send('neodb'); assert.equal(s.asked.length, asked + 1);
  t.mock.timers.tick(20_000); while (r.busy) await new Promise((ok) => setImmediate(ok));
  assert.equal(s.asked.length, asked + 2);
});

test('a token that can only read is found out when it is tried', async () => {
  const s = site(); const { db, settings } = library(); const r = new Reporting({ db, settings, fetch: s.fetch, targets: [neodb] });
  await assert.rejects(r.test('neodb', { url: 'https://neo.test', token: 'READ' }), (err) => /can only read/.test(err.message) && err.field === 'token');
  assert.match((await r.test('neodb', { url: 'https://neo.test', token: 'TOK' })).message, /knows you/);
  assert.equal(s.posts.length + s.marks.size, 0);
});

test('whatever NeoDB answers, your comment stays and a later send puts it right', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  await damaged(async (spoil, what) => {
    const s = site(); const { db, add, settings } = library(); add('Hades', { status: 'beaten', rating: 9, igdb: 5 }); add('Celeste', { igdb: 6 });
    s.known.set('https://www.igdb.com/games/hades', uuid(1)); s.known.set('https://www.igdb.com/games/celeste', uuid(2));
    const mine = { shelf_type: 'progress', visibility: 0, comment_text: 'So good', tags: ['roguelike'], rating_grade: 7, created_time: '2025-01-01T00:00:00Z' }; s.marks.set(uuid(1), mine);
    const r = new Reporting({ db, settings, fetch: spoil(s.fetch), targets: [neodb] }); connect(r);
    await r.send('neodb').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    t.mock.timers.tick(25 * 3_600_000); r.fetch = s.fetch; await r.send('neodb');
    const { comment_text: words, tags, visibility, shelf_type: shelf } = s.marks.get(uuid(1));
    assert.deepEqual([words, tags, visibility, shelf], ['So good', ['roguelike'], 0, 'complete'], what);
    assert.equal(s.marks.get(uuid(2)).visibility, 2, what);
  });
});
