// Posting a finished game to Mastodon and Bluesky, against stand-ins that keep to their documented APIs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { mastodon, bluesky, words } from '../src/reporting/social.js';
import { dayKey } from '../src/services/stats.js';

const DID = 'did:plc:me';
function net() {
  const s = { posts: new Map(), scopes: ['write:statuses'] };
  s.fetch = async (url, o) => {
    const u = new URL(url); const auth = o.headers.Authorization; const b = o.body && JSON.parse(o.body);
    if (u.host === 'masto.test') {
      if (auth !== 'Bearer TOK') return Response.json({}, { status: 401 });
      if (u.pathname === '/api/v1/apps/verify_credentials') return Response.json({ name: 'Vestigo', scopes: s.scopes });
      assert.equal(u.pathname, '/api/v1/statuses'); const k = o.headers['Idempotency-Key'];
      if (!s.posts.has(k)) s.posts.set(k, { text: b.status, visibility: b.visibility });
      return Response.json({ id: '1' });
    }
    assert.equal(u.host, 'bsky.social'); const path = u.pathname.replace('/xrpc/com.atproto.', '');
    if (path === 'server.createSession') return b.password === 'abcd-efgh-ijkl-mnop' ? Response.json({ accessJwt: 'J', did: DID }) : Response.json({}, { status: 401 });
    assert.equal(auth, 'Bearer J');
    if (path === 'repo.getRecord') { const k = u.searchParams.get('rkey'); assert.equal(u.searchParams.get('repo'), DID); return s.posts.has(k) ? Response.json({ uri: `at://${k}` }) : Response.json({ error: 'RecordNotFound' }, { status: 400 }); }
    assert.equal(path, 'repo.createRecord'); assert.match(b.rkey, /^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/); assert.ok(!s.posts.has(b.rkey), 'posted twice');
    s.posts.set(b.rkey, b.record); return Response.json({ uri: 'at://x' });
  };
  s.texts = () => [...s.posts.values()].map((p) => p.text);
  return s;
}
const CONFIG = { mastodon: { url: 'masto.test', token: 'TOK' }, bluesky: { handle: '@Me.bsky.social', password: 'abcd-efgh-ijkl-mnop' } };
const ago = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return dayKey(d.getTime()); };
function start(s) { const l = library(); return { ...l, r: new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [mastodon, bluesky] }) }; }
const beat = (db, id, day = ago(0)) => db.prepare("UPDATE games SET status = 'beaten', beaten_on = ? WHERE id = ?").run(day, id);

for (const id of ['mastodon', 'bluesky']) {
  test(`${id}: only what is finished from now on, once, and never a whole library`, async () => {
    const s = net(); const { db, add, r } = start(s);
    for (let i = 0; i < 5; i++) add(`Before ${i}`, { status: 'beaten', beaten_on: ago(1) });
    const a = add('Hades', { minutes: 1380, rating: 9 }); const old = add('Long ago'); const secret = add('Secret', { hidden: 1 });
    assert.equal(r.configure(id, { config: CONFIG[id] }).on, false);
    assert.equal(r.configure(id, { on: true, start: 'all' }).pending, 0, 'nothing from before, whatever was asked');
    db.prepare('UPDATE games SET hidden = 1 WHERE title = ?').run('Before 0'); assert.equal(r.status(id).pending, 0);
    beat(db, a); beat(db, old, ago(30)); beat(db, secret); await r.send(id);
    assert.deepEqual(s.texts(), ['I finished Hades after 23 hours. My rating: 9/10.']);
    // renamed, completed, sent again: still one post
    db.prepare("UPDATE games SET title = 'Hades (2020)', status = 'completed', completed_on = ? WHERE id = ?").run(ago(0), a);
    await r.send(id, { all: true }); assert.equal(s.posts.size, 1);
    for (let i = 0; i < 20; i++) add(`Imported ${i}`, { status: 'beaten', beaten_on: ago(0) });
    await r.send(id); await r.send(id); assert.equal(s.posts.size, 3, 'three a day at most');
    // off and on again: what was finished in between is not posted
    r.configure(id, { on: false }); add('In between', { status: 'beaten', beaten_on: ago(2) });
    assert.equal(r.configure(id, { on: true }).pending, 0);
  });

  test(`${id}: whatever it answers, a game is posted once in the end`, async () => {
    await damaged(async (spoil, what) => {
      const s = net(); const { db, add, r } = start(s); const a = add('Hades'); const b = add('Celeste'); r.configure(id, { config: CONFIG[id], on: true });
      beat(db, a); beat(db, b); r.fetch = spoil(s.fetch);
      await r.send(id).catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
      r.fetch = s.fetch; await r.send(id); assert.equal(s.posts.size, 2, what); assert.equal(r.status(id).pending, 0, what);
    });
  });
}

test('hashtags are marked in bytes, and what can’t work is refused before anything is saved', async () => {
  const s = net(); const { db, add, r } = start(s); const a = add('Pokémon #game', { minutes: 60 });
  r.configure('bluesky', { config: { ...CONFIG.bluesky, tags: '#game, #gäming #game2' }, on: true }); beat(db, a); await r.send('bluesky');
  const { text, facets } = [...s.posts.values()][0]; assert.equal(text, 'I finished Pokémon #game after 1 hour.\n\n#game #gäming #game2');
  assert.deepEqual(facets.map((f) => Buffer.from(text).subarray(f.index.byteStart, f.index.byteEnd).toString()), ['#game', '#gäming', '#game2']);
  assert.ok([...words({ title: 'x'.repeat(400), hours: 12345.6, rating: 10 }, Array(5).fill('y'.repeat(18)))].length < 300);
  const bad = (id, config, says) => assert.throws(() => r.configure(id, { config: { ...CONFIG[id], ...config } }), says);
  bad('bluesky', { password: 'my real password' }, /app password/); bad('bluesky', { handle: 'me' }, /handle/); bad('bluesky', { tags: '#a-b' }, /hashtags/);
  bad('mastodon', { visibility: 'direct' }, /public, unlisted or private/);
  r.configure('mastodon', { config: CONFIG.mastodon }); assert.match((await r.test('mastodon')).message, /next game/);
  s.scopes = ['read']; await assert.rejects(r.test('mastodon'), /can’t post/);
});

test('changed details post nothing again, and a post whose answer was lost is not made twice after Mastodon forgets its key', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const s = net(); const { db, add, r } = start(s); const a = add('Hades'); const b = add('Celeste'); const c = add('Gris');
  r.configure('mastodon', { config: CONFIG.mastodon, on: true }); beat(db, a); await r.send('mastodon'); assert.equal(s.posts.size, 1);
  assert.equal(r.configure('mastodon', { config: { ...CONFIG.mastodon, tags: '#gaming' } }).pending, 0);
  // the server is off: nothing was sent, so it goes later
  beat(db, c); r.fetch = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
  await assert.rejects(r.send('mastodon')); t.mock.timers.tick(3 * 3_600_000);
  r.fetch = s.fetch; await r.send('mastodon'); assert.equal(s.posts.size, 2);
  // the answer is lost, and later the key with it
  beat(db, b); r.fetch = async (...x) => { await s.fetch(...x); return Response.json({}, { status: 502 }); };
  await assert.rejects(r.send('mastodon')); assert.equal(s.posts.size, 3); t.mock.timers.tick(3 * 3_600_000);
  let asked = 0; r.fetch = async (...x) => { asked++; return s.fetch(...x); };
  await r.send('mastodon'); assert.equal(asked, 0); assert.equal(r.status('mastodon').pending, 0);
});
