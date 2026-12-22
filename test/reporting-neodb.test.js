// Reporting to NeoDB, against a stand-in written from its source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { neodb } from '../src/reporting/neodb.js';

const uuid = (n) => `${'0'.repeat(20)}${n}x`;
function site() {
  const s = { known: new Map(), marks: new Map(), asked: [], posts: [] };
  s.fetch = async (url, o) => {
    const u = new URL(url); assert.equal(u.origin, 'https://neo.test'); assert.equal(o.redirect, 'manual');
    const path = u.pathname.replace('/api', ''); s.asked.push(path);
    if (o.headers.Authorization !== 'Bearer TOK') return Response.json({}, { status: 401 });
    if (path === '/me') return Response.json({ username: 'someone', display_name: 'Someone' });
    if (path === '/catalog/fetch') {
      const id = s.known.get(u.searchParams.get('url'));
      return id ? Response.json({ message: 'Item fetched', url: `/api/game/${id}` }, { status: 302, headers: { location: 'https://elsewhere.test/' } }) : Response.json({ message: 'Fetch in progress' }, { status: 202 });
    }
    const id = path.split('/').pop();
    if (o.method === 'GET') return s.marks.has(id) ? Response.json(s.marks.get(id)) : Response.json({}, { status: 404 });
    const b = JSON.parse(o.body); s.posts.push(b); s.marks.set(id, { created_time: '2026-01-01T00:00:00Z', ...b });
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
  // a new rating on the same shelf keeps its day; no rating here keeps the one there
  db.prepare('UPDATE games SET rating = NULL, completed_on = ? WHERE id = ?').run('2025-06-01', a);
  await r.send('neodb');
  assert.equal(s.marks.get(uuid(1)).rating_grade, 9); assert.equal(s.marks.get(uuid(1)).created_time, new Date(2025, 4, 21, 12).toISOString());
  assert.ok(s.posts.every((p) => p.post_to_fediverse === false));
  assert.match((await r.test('neodb')).message, /knows you/);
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
