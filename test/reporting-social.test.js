// Posting a finished game to Mastodon, Bluesky, Discord, Fluxer, Slack and Matrix, against stand-ins that keep to their documented APIs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { mastodon, bluesky, discord, fluxer, slack, matrix, words } from '../src/reporting/social.js';
import { finishedCard } from '../src/services/chatcards.js';
import { dayKey } from '../src/services/stats.js';
import { importRows } from '../src/services/importer.js';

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
  beat(db, b); r.fetch = async (...x) => { const res = await s.fetch(...x); return x[1].method === 'POST' ? Response.json({}, { status: 502 }) : res; };
  await assert.rejects(r.send('mastodon')); assert.equal(s.posts.size, 3); t.mock.timers.tick(3 * 3_600_000);
  let asked = 0; r.fetch = async (...x) => { if (x[1].method === 'POST') asked++; return s.fetch(...x); };
  await r.send('mastodon'); assert.equal(asked, 0); assert.equal(r.status('mastodon').pending, 0);
});

for (const id of ['mastodon', 'bluesky']) {
  test(`${id}: nothing old gets out later, and no change to a game or the library posts it again`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 5, 10, 9).getTime() }); const HOUR = 3_600_000;
    const world = () => { const s = net(); const l = start(s); return { s, ...l, on: () => l.r.configure(id, { config: CONFIG[id], on: true }), go: () => l.r.send(id).catch(() => {}) }; };
    const lose = (s) => async (...x) => { const res = await s.fetch(...x); if (/statuses|createRecord/.test(x[0])) throw new TypeError('fetch failed'); return res; };
    let w = world(); const hidden = w.add('Private', { hidden: 1, status: 'beaten', beaten_on: ago(2) }); const late = w.add('Late'); w.on();
    importRows(w.db, Array.from({ length: 10 }, (_, i) => ({ title: `Imported ${i}`, platform: 'PS2', playtime_minutes: 300, status: 'beaten', beaten_on: ago(1 + (i % 5)) })), { settings: w.settings.all() });
    w.db.prepare('UPDATE games SET hidden = 0 WHERE id = ?').run(hidden); beat(w.db, late, ago(3)); await w.go();
    assert.deepEqual(w.s.texts(), [], 'imported, shown again and dated later');
    // the oldest numbers finished last: still three, and none of the rest the next day
    const five = [1, 2, 3, 4, 5].map((n) => w.add(`Game ${n}`)); for (const g of five.reverse()) { beat(w.db, g); await w.go(); }
    assert.equal(w.s.posts.size, 3); t.mock.timers.tick(24 * HOUR); await w.go(); assert.equal(w.s.posts.size, 3);
    // the answer lost, then renamed and dated again
    w = world(); const a = w.add('Hades'); w.on(); beat(w.db, a); w.r.fetch = lose(w.s); await w.go(); w.r.fetch = w.s.fetch;
    t.mock.timers.tick(24 * HOUR); w.db.prepare("UPDATE games SET title = 'Hades: Battle', norm_title = 'hades battle', beaten_on = ? WHERE id = ?").run(ago(0), a); await w.go(); assert.equal(w.s.posts.size, 1);
    // merged into a copy with another title
    const b = w.add('Hades Switch Edition', { platform: 'nintendo' }); w.db.prepare('UPDATE entries SET game_id = ? WHERE game_id = ?').run(b, a); w.db.prepare('DELETE FROM games WHERE id = ?').run(a); beat(w.db, b); await w.go(); assert.equal(w.s.posts.size, 1);
    // its number used again by another game
    w = world(); const c = w.add('Hades'); w.on(); beat(w.db, c); await w.go(); w.db.prepare('DELETE FROM entries').run(); w.db.prepare('DELETE FROM games').run();
    const d = w.add('Celeste', { ext: 'other' }); assert.equal(d, c); w.db.prepare('UPDATE games SET created_at = 2').run(); beat(w.db, d); await w.go(); assert.equal(w.s.posts.size, 2);
    // an older copy of the library, by hand or through Vestigo
    for (const restore of [(x) => x.db.prepare('DELETE FROM reports_sent').run(), (x) => { x.db.prepare("DELETE FROM reports_sent WHERE key <> 'since'").run(); x.r.libraryRestored(); }]) {
      w = world(); const e = w.add('Hades'); w.on(); beat(w.db, e); await w.go(); restore(w); t.mock.timers.tick(2 * HOUR); await w.go(); assert.equal(w.s.posts.size, 1);
      const f = w.add('Celeste'); beat(w.db, f); await w.go(); assert.equal(w.s.posts.size, 2, 'and it goes on from there');
    }
  });
}

const LINK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_0123456789-ABCD';
function channel({ forum = false, plain = false, answer } = {}) {
  const s = { said: [], cards: [], threads: [] }; const no = (code, status = 400) => Response.json({ code, message: 'x' }, { status });
  s.fetch = async (url, o) => {
    assert.equal(o.redirect, 'manual');
    if (o.method === 'GET') return url === LINK ? Response.json({ id: '1', channel_id: '2', name: 'Games' }) : Response.json({ code: 10015 }, { status: 404 });
    const u = new URL(url); assert.equal(u.origin + u.pathname, LINK); assert.equal(u.searchParams.get('wait'), 'true');
    const b = JSON.parse(o.body); assert.deepEqual(b.allowed_mentions, { parse: [] });
    const thread = u.searchParams.get('thread_id'); const card = b.embeds?.[0];
    if (answer) return no(...answer);
    if (forum && !thread && !b.thread_name) return no(220001);
    if (card && plain) return no(50035);
    s.said.push(card ? card.title : b.content); s.cards.push(card || null); s.threads.push(thread || b.thread_name || null); return Response.json({ id: '9' });
  };
  return s;
}
const discordOf = (s) => { const l = library(); return { ...l, r: new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [discord] }) }; };

test('discord: one message per finished game, its title shown as it is', async () => {
  const s = channel(); const { db, add, r } = discordOf(s); add('Before', { status: 'beaten', beaten_on: ago(0) });
  const a = add('*Asterix* & @everyone_', { minutes: 120 });
  assert.match((await r.test('discord', { link: LINK.replace('discord.com/api', 'canary.discord.com/api/v10') })).message, /“Games”/);
  r.configure('discord', { config: { link: LINK }, on: true }); beat(db, a); await r.send('discord'); await r.send('discord');
  assert.deepEqual(s.said, ['\\*Asterix\\* & \\@everyone\\_']);
  assert.deepEqual([s.cards[0].description, s.cards[0].fields[0]], ['I finished this game.', { name: 'Played', value: '2 hours', inline: true }]);
  const st = r.status('discord'); assert.ok(!JSON.stringify(st).includes('abcdefghijkl'), 'the link is a password');
  for (const link of ['https://discord.com.evil.test/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz', 'http://discord.com/api/webhooks/1/2', 'x']) assert.throws(() => r.configure('discord', { config: { link } }), /not a Discord webhook link/);
  await assert.rejects(r.test('discord', { link: LINK.replace('abc', 'xyz') }), /no longer knows that webhook/);
});

test('discord: a forum gets a post for each game, a thread its messages, and no cards means the words', async () => {
  const one = async (opts, link = LINK) => {
    const s = channel(opts); const { db, add, r } = discordOf(s); r.configure('discord', { config: { link }, on: true });
    beat(db, add('*Hades*', { minutes: 120 })); let error = null; await r.send('discord').catch((e) => { error = e; }); await r.send('discord').catch(() => {});
    return { ...s, error };
  };
  assert.deepEqual((await one({ forum: true })).threads, ['*Hades*']);
  assert.deepEqual((await one({ forum: true }, `${LINK}?thread_id=1111111111111111111&x=1`)).threads, ['1111111111111111111']);
  assert.deepEqual((await one({ plain: true })).said, ['I finished \\*Hades\\* after 2 hours.']);
  assert.deepEqual((await one({ forum: true, plain: true })).said, ['I finished \\*Hades\\* after 2 hours.']);
  for (const [answer, says] of [[[40067], /wants a tag/], [[160005, 403], /thread is locked/], [[200000], /blocks a word/], [[10003, 404], /not in the webhook/], [[50001, 403], /error \(403\)/]]) {
    const s = await one({ answer }); assert.match(s.error?.message || '', says); assert.deepEqual(s.said, []);
  }
});

test('discord: whatever it answers, a game is never told twice', async () => {
  await damaged(async (spoil, what) => {
    const s = channel(); const { db, add, r } = discordOf(s); r.configure('discord', { config: { link: LINK }, on: true }); beat(db, add('A')); beat(db, add('B'));
    r.fetch = spoil(s.fetch); await r.send('discord').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    r.fetch = s.fetch; await r.send('discord'); await r.send('discord');
    assert.equal(new Set(s.said).size, s.said.length, what); assert.ok(s.said.length >= 1, what);
  });
});

test('a choice is one of what is offered, and the first one unless picked', async () => {
  const s = net(); const { r } = start(s); const field = () => r.status('mastodon').fields.find((f) => f.key === 'visibility');
  assert.equal(field().options[0][0], 'public'); r.configure('mastodon', { config: CONFIG.mastodon }); assert.equal(field().value, 'public');
  for (const [v] of field().options) { r.configure('mastodon', { config: { ...CONFIG.mastodon, visibility: v } }); assert.equal(field().value, v); }
  assert.throws(() => r.configure('mastodon', { config: { ...CONFIG.mastodon, visibility: 'everyone' } }));
});

// Fluxer's server as its own code answers (fluxer_api WebhookService): a repeated nonce is the same message for
// five minutes, and a forum takes no message without a title.
const TOKEN = 'Ab3'.repeat(22).slice(0, 64); const FLUX = `https://chat.example.test/api/webhooks/1234567890123456789/${TOKEN}`;
function fluxerServer({ forum = false, blocks, plain = false } = {}) {
  const s = { said: [], cards: [], nonces: new Map(), threads: [] }; const no = (code, status = 400) => Response.json({ code, message: 'x' }, { status });
  s.fetch = async (url, o) => {
    assert.equal(o.redirect, 'manual'); const u = new URL(url);
    if (u.origin + u.pathname !== FLUX) return no('UNKNOWN_WEBHOOK', 404);
    if (o.method === 'GET') return Response.json({ id: '1', guild_id: '3', channel_id: '2', name: 'Games', avatar: null, type: 1, token: TOKEN });
    assert.equal(u.searchParams.get('wait'), 'true'); const b = JSON.parse(o.body); assert.deepEqual(b.allowed_mentions, { parse: [] }); assert.match(b.nonce, /^[0-9a-f]{32}$/);
    const thread = u.searchParams.get('thread_id');
    if (forum && !thread && !b.thread_name) return no('WEBHOOK_FORUM_TARGET_REQUIRED');
    if (!forum && b.thread_name) return no('WEBHOOK_THREAD_NAME_REQUIRES_FORUM');
    const card = b.embeds?.[0]; const text = card ? card.title : b.content;
    if (card && plain) return no('INVALID_FORM_BODY');
    if (blocks && text.includes(blocks)) return no('CONTENT_BLOCKED', 403);
    const had = s.nonces.get(b.nonce); if (had > Date.now() - 300_000) return Response.json({ id: '9' });
    s.nonces.set(b.nonce, Date.now()); s.said.push(text); s.cards.push(card || null); s.threads.push(thread || b.thread_name || null); return Response.json({ id: '9' });
  };
  return s;
}
const fluxerOf = (s, link = FLUX) => { const l = library(); const r = new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [fluxer] }); r.configure('fluxer', { config: { link }, on: true }); return { ...l, r }; };

test('fluxer: one message per finished game, on any server, its title shown as it is', async () => {
  const s = fluxerServer(); const { db, add, r } = fluxerOf(s); const a = add('*Asterix* & @everyone_', { minutes: 120 });
  assert.match((await r.test('fluxer', { link: `${FLUX}/` })).message, /“Games”/);
  beat(db, a); await r.send('fluxer'); await r.send('fluxer');
  assert.deepEqual(s.said, ['\\*Asterix\\* & \\@everyone\\_']);
  assert.deepEqual([s.cards[0].description, s.cards[0].fields[0]], ['I finished this game.', { name: 'Played', value: '2 hours', inline: true }]);
  const st = r.status('fluxer'); assert.ok(!JSON.stringify(st).includes(TOKEN), 'the link is a password'); assert.match(st.where, /chat\.example\.test/);
  for (const link of ['https://fluxer.com/api/webhooks/1234567890123456789/', 'x', 'ftp://a.test/webhooks/1234567890123456789/' + TOKEN, FLUX.replace('chat.', 'me:pw@chat.')]) assert.throws(() => r.configure('fluxer', { config: { link } }), /not a Fluxer webhook link/, link);
  assert.throws(() => r.configure('fluxer', { config: { link: LINK } }), /Discord link/);
  for (const link of [`https://api.fluxer.app/v1/webhooks/1234567890123456789/${TOKEN}`, `http://192.168.1.5:8080/api/webhooks/1234567890123456789/${TOKEN}`]) r.configure('fluxer', { config: { link } });
  await assert.rejects(r.test('fluxer', { link: FLUX.replace('Ab3', 'xyz') }), /no longer knows that webhook/);
});

test('fluxer: a forum gets a post for each game, and a link with a thread posts there', async () => {
  const s = fluxerServer({ forum: true }); const { db, add, r } = fluxerOf(s); beat(db, add('Hades')); beat(db, add('y'.repeat(150))); await r.send('fluxer');
  assert.deepEqual(s.threads, ['Hades', `${'y'.repeat(99)}…`]);
  const t = fluxerServer({ forum: true }); const w = fluxerOf(t, `${FLUX}?thread_id=1111111111111111111&x=1`); beat(w.db, w.add('Hades')); await w.r.send('fluxer');
  assert.deepEqual(t.threads, ['1111111111111111111']);
});

test('fluxer: a card has the cover, hours, rating and platform, and a server that takes no cards gets the words', async () => {
  const now = new Date(2026, 5, 10, 12).getTime(); const g = { title: 'Hades', status: 'beaten', finished: '2026-06-10', hours: 23.4, rating: 9, platforms: ['Steam'], cover: 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1.jpg', igdb_url: 'https://www.igdb.com/games/hades' };
  const card = finishedCard(g, now);
  assert.deepEqual([card.title, card.url, card.description, card.thumbnail], ['Hades', g.igdb_url, 'I finished this game.', { url: g.cover }]);
  assert.deepEqual(card.fields.map((f) => `${f.name}: ${f.value}`), ['Played: 23 hours', 'My rating: 9/10', 'Platform: Steam']);
  const bare = finishedCard({ title: 'x'.repeat(400), status: 'completed', finished: '2026-06-08', hours: 0.4, rating: null, platforms: [], cover: '/api/v1/covers/1', igdb_url: null }, now);
  assert.equal(bare.description, 'I finished this game at 100% on June 8.');
  assert.ok(bare.title.length <= 256 && !bare.thumbnail && !bare.url && !bare.fields.length, 'a picture kept here is never named');
  for (const forum of [false, true]) {
    const s = fluxerServer({ plain: true, forum }); const { db, add, r } = fluxerOf(s); beat(db, add('Hades')); await r.send('fluxer'); await r.send('fluxer');
    assert.deepEqual([s.said, s.cards, s.threads], [['I finished Hades after 1.5 hours.'], [null], [forum ? 'Hades' : null]]);
  }
});

test('fluxer: one game its word filter blocks does not hold up the next', async () => {
  const s = fluxerServer({ blocks: 'Rude' }); const { db, add, r } = fluxerOf(s); beat(db, add('Rude Game')); beat(db, add('Celeste')); await r.send('fluxer').catch(() => {});
  assert.deepEqual(s.said, ['Celeste']);
});

test('fluxer: whatever it answers, a game is never told twice, and a lost answer is asked again while Fluxer knows the message', async (t) => {
  await damaged(async (spoil, what) => {
    const s = fluxerServer(); const { db, add, r } = fluxerOf(s); beat(db, add('A')); beat(db, add('B'));
    r.fetch = spoil(s.fetch); await r.send('fluxer').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    r.fetch = s.fetch; await r.send('fluxer'); await r.send('fluxer');
    assert.deepEqual([...s.said].sort(), ['A', 'B'], what);
  });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  for (const arrives of [true, false]) {
    const s = fluxerServer(); const { db, add, r } = fluxerOf(s); beat(db, add('A'));
    r.fetch = async (...x) => { if (x[1].method !== 'GET') { if (arrives) await s.fetch(...x); throw new TypeError('fetch failed'); } return s.fetch(...x); };
    await assert.rejects(r.send('fluxer')); t.mock.timers.tick(6 * 60_000); r.fetch = s.fetch; await r.send('fluxer');
    assert.equal(s.said.length, arrives ? 1 : 0, 'after five minutes it would rather miss one than post it twice'); assert.equal(r.status('fluxer').pending, 0);
  }
});

const HOOK = `https://hooks.slack.com/services/T${'0'.repeat(8)}/B${'0'.repeat(8)}/${'x'.repeat(24)}`; // (the shape of a link, and nobody's)
function slackRoom() {
  const s = { said: [], gone: null };
  const plain = (text, status = 200) => new Response(text, { status, headers: { 'content-type': 'text/html' } }); // (as Slack does)
  s.fetch = async (url, o) => {
    if (url !== HOOK) return plain('invalid_token', 403); if (s.gone) return plain(s.gone, s.gone === 'no_service' ? 404 : 410);
    const b = JSON.parse(o.body); if (!b.text) return plain('no_text', 400);
    assert.equal(b.mrkdwn, false); s.said.push(b.text); return plain('ok');
  };
  return s;
}
const SERVER = 'https://matrix.test'; const ROOM = '!abc:matrix.test';
function matrixServer() {
  const s = { said: new Map(), joined: [ROOM], locked: false };
  s.fetch = async (url, o) => {
    const u = new URL(url); const path = decodeURIComponent(u.pathname).replace('/_matrix/client/v3', '');
    if (o.headers.Authorization !== 'Bearer TOK') return Response.json({ errcode: 'M_UNKNOWN_TOKEN' }, { status: 401 });
    if (path === '/account/whoami') return Response.json({ user_id: '@me:matrix.test' });
    if (path === '/directory/room/#games:matrix.test') return Response.json({ room_id: ROOM });
    if (path === '/joined_rooms') return Response.json({ joined_rooms: s.joined });
    if (path === `/rooms/${ROOM}/state/m.room.encryption`) return s.locked ? Response.json({ algorithm: 'm.megolm.v1.aes-sha2' }) : Response.json({ errcode: 'M_NOT_FOUND' }, { status: 404 });
    const name = path.match(/^\/rooms\/!abc:matrix\.test\/send\/m\.room\.message\/([0-9a-f]{32})$/)?.[1];
    if (!name) return Response.json({ errcode: 'M_NOT_FOUND' }, { status: 404 });
    assert.equal(o.method, 'PUT'); s.said.set(name, JSON.parse(o.body).body); return Response.json({ event_id: '$1' });
  };
  return s;
}
const CHATS = {
  slack: { target: slack, make: slackRoom, config: { link: HOOK }, said: (s) => s.said },
  matrix: { target: matrix, make: matrixServer, config: { url: SERVER, room: '#games:matrix.test', token: 'TOK' }, said: (s) => [...s.said.values()] },
};
for (const [id, { target, make, config, said }] of Object.entries(CHATS)) {
  const world = () => { const s = make(); const l = library(); return { ...l, s, r: new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [target] }) }; };
  test(`${id}: one message per finished game, and nothing from before`, async () => {
    const { s, db, add, r } = world(); add('Before', { status: 'beaten', beaten_on: ago(0) }); const a = add('Tom & <Jerry>', { minutes: 120 });
    assert.match((await r.test(id, config)).message, /answered/); assert.equal(said(s).length, 0, 'the test posts nothing');
    r.configure(id, { config, on: true }); beat(db, a); await r.send(id); await r.send(id);
    assert.deepEqual(said(s), [`I finished ${id === 'slack' ? 'Tom &amp; &lt;Jerry&gt;' : 'Tom & <Jerry>'} after 2 hours.`]);
    assert.ok(!/abcdefghijklmnop|TOK/.test(JSON.stringify(r.status(id))));
  });
  test(`${id}: whatever it answers, a game is never told twice`, async () => {
    await damaged(async (spoil, what) => {
      const { s, db, add, r } = world(); r.configure(id, { config, on: true }); beat(db, add('A')); beat(db, add('B'));
      r.fetch = spoil(s.fetch); await r.send(id).catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
      r.fetch = s.fetch; await r.send(id); await r.send(id);
      assert.equal(new Set(said(s)).size, said(s).length, what); assert.ok(said(s).length >= 1, what);
    });
  });
}

test('slack and matrix say what is wrong', async () => {
  const s = slackRoom(); let l = library(); let r = new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [slack] });
  assert.throws(() => r.configure('slack', { config: { link: HOOK.replace('slack.com', 'slack.com.evil.test') } }), /not a Slack webhook link/);
  await assert.rejects(r.test('slack', { link: HOOK.replace('xxx', 'yyy') }), /no longer knows that webhook/);
  s.gone = 'channel_is_archived'; await assert.rejects(r.test('slack', { link: HOOK }), /gone or archived/);
  const m = matrixServer(); l = library(); r = new Reporting({ db: l.db, settings: l.settings, fetch: m.fetch, targets: [matrix] }); const ok = CHATS.matrix.config;
  await assert.rejects(r.test('matrix', { ...ok, token: 'no' }), /turned down the access token/);
  await assert.rejects(r.test('matrix', { ...ok, room: '#other:matrix.test' }), /knows no room called #other/);
  assert.throws(() => r.configure('matrix', { config: { ...ok, room: 'games' } }), /looks like #games/);
  await r.test('matrix', { ...ok, room: `https://matrix.to/#/${encodeURIComponent('#games:matrix.test')}?via=x` });
  m.locked = true; await assert.rejects(r.test('matrix', ok), /encrypted/); m.joined = []; await assert.rejects(r.test('matrix', ok), /@me:matrix\.test is not in that room/);
});
