// Posting a finished game to a blog through Micropub, against a stand-in that keeps to the W3C document.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { micropub } from '../src/reporting/micropub.js';
import { dayKey } from '../src/services/stats.js';

const today = dayKey(Date.now());
function blog(at = 'https://me.test/micropub') {
  const s = { posts: [], status: 201 };
  s.fetch = async (url, o) => {
    const u = new URL(url); assert.equal(o.redirect, 'manual');
    if (o.headers.Authorization !== 'Bearer TOK') return Response.json({ error: 'unauthorized' }, { status: 401 });
    if (o.method === 'GET') { assert.equal(u.searchParams.get('q'), 'config'); u.searchParams.delete('q'); assert.equal(decodeURIComponent(u.href), at); return Response.json({ 'syndicate-to': [] }); }
    assert.equal(url, at); assert.equal(o.headers['Content-Type'], 'application/x-www-form-urlencoded');
    if (s.status !== 201) return Response.json({ error: 'insufficient_scope' }, { status: s.status });
    s.posts.push([...new URLSearchParams(o.body)]); return new Response('', { status: 201, headers: { Location: 'https://me.test/1' } });
  };
  return s;
}
const start = (s, config = { url: 'me.test/micropub', token: 'TOK' }) => { const l = library(); const r = new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [micropub] }); l.add('Before', { status: 'beaten', beaten_on: today }); r.configure('micropub', { config, on: true }); return { ...l, r }; };

test('one note per finished game, from now on', async () => {
  const s = blog(); const { add, r } = start(s); add('Hades & co', { status: 'beaten', beaten_on: today, minutes: 1380, rating: 9 }); add('Secret', { status: 'beaten', beaten_on: today, hidden: 1 });
  await r.send('micropub'); await r.send('micropub', { all: true });
  assert.deepEqual(s.posts, [[['h', 'entry'], ['content', 'I finished Hades & co after 23 hours. My rating: 9/10.']]]);
});

test('tags, drafts and an address with a question mark', async () => {
  const at = 'https://me.test/?rest_route=/micropub/1.0/endpoint'; const s = blog(at); const { add, r } = start(s, { url: at, token: 'Bearer TOK', status: 'draft', tags: '#gaming, video games' });
  assert.match((await r.test('micropub')).message, /as a draft/); add('Hades', { status: 'beaten', beaten_on: today, minutes: 30 }); await r.send('micropub');
  assert.deepEqual(s.posts[0].slice(2), [['category[]', 'gaming'], ['category[]', 'video games'], ['post-status', 'draft']]); assert.equal(r.status('micropub').where, 'me.test, as drafts');
});

test('turned down it goes again, in doubt it never does', async () => {
  const s = blog(); const { add, r } = start(s); add('Hades', { status: 'beaten', beaten_on: today });
  s.status = 403; await assert.rejects(r.send('micropub'), /allow/); s.status = 201; await r.send('micropub'); assert.equal(s.posts.length, 1);
  await damaged(async (spoil, what) => {
    const b = blog(); const l = start(b); l.add('A', { status: 'beaten', beaten_on: today }); l.add('B', { status: 'beaten', beaten_on: today });
    l.r.fetch = spoil(b.fetch); await l.r.send('micropub').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    l.r.fetch = b.fetch; await l.r.send('micropub'); await l.r.send('micropub');
    assert.deepEqual([b.posts.length, new Set(b.posts.map(String)).size, l.r.status('micropub').pending], [2, 2, 0], what);
  });
});

test('what is wrong is said plainly', async () => {
  const s = blog(); const { r } = start(s); const c = { url: 'https://me.test/micropub', token: 'TOK' };
  await assert.rejects(r.test('micropub', { ...c, token: 'NO' }), /turned down/); await assert.rejects(r.test('micropub', { ...c, url: 'https://user:pw@me.test/' }), /username and password/); await assert.rejects(r.test('micropub', { ...c, status: 'secret' }), /published or draft/);
  r.fetch = async () => new Response('<p>Hi</p>', { headers: { 'content-type': 'text/html' } }); await assert.rejects(r.test('micropub', c), /web page/);
});
