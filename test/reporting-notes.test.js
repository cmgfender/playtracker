// Reporting to the places that keep a page per game: Obsidian's notes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { obsidian, noteName, withProperties, property } from '../src/reporting/obsidian.js';
import { gameNames, libraryGames } from '../src/reporting/library.js';
import { damaged } from './reporting-library.mjs';

/** A vault behind the Local REST API plugin: it answers what the plugin's source answers. */
function vault() {
  const v = { notes: new Map(), puts: 0, open: true };
  const at = (o, path) => path.split('.').reduce((x, k) => x?.[k], o);
  const logic = (q, o) => {
    if (q === null || typeof q !== 'object') return q;
    const [op, args] = Object.entries(q)[0];
    if (op === 'var') return at(o, args) ?? null;
    if (op === 'or') { let r = null; for (const a of args) { r = logic(a, o); if (r) return r; } return r; }
    if (op === 'substr') return String(logic(args[0], o)).substr(args[1], args[2]);
    if (op === '==') return logic(args[0], o) === logic(args[1], o);
    throw new Error(op);
  };
  v.fetch = async (url, o) => {
    if (!v.open) throw new TypeError('refused');
    const u = new URL(url);
    assert.equal(o.redirect, 'manual');
    const good = o.headers.Authorization === 'Bearer KEY';
    if (u.pathname === '/') return Response.json({ status: 'OK', authenticated: good });
    if (!good) return Response.json({ errorCode: 40101 }, { status: 401 });
    if (u.pathname === '/search/') {
      assert.equal(o.headers['Content-Type'], 'application/vnd.olrapi.jsonlogic+json');
      const q = JSON.parse(o.body); const out = [];
      for (const [path, text] of v.notes) {
        const front = {}; for (const k of ['vestigo_id', 'vestigo_link']) { const p = property(text, k); if (p) front[k] = p; }
        const r = logic(q, { path, frontmatter: front }); if (r) out.push({ filename: path, result: r });
      }
      return Response.json(out);
    }
    const path = u.pathname.split('/').slice(2).map(decodeURIComponent).join('/');
    if (o.method === 'GET') {
      if (!v.notes.has(path)) return new Response('{}', { status: 404 });
      assert.equal(o.headers.Accept, 'application/vnd.olrapi.note+json');
      const content = v.notes.get(path); const whole = JSON.stringify({ path, content, stat: { size: Buffer.byteLength(content) } });
      const headers = { 'content-type': 'application/vnd.olrapi.note+json' };
      if (v.cut === 'line') return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(whole.slice(0, whole.length / 2))); }, pull(c) { c.error(new Error('ECONNRESET')); } }), { headers });
      if (v.cut === 'text') return new Response(whole.slice(0, whole.length / 2), { headers });
      if (v.cut === 'empty') return Response.json({ path, content: '', stat: { size: Buffer.byteLength(content) } }, { headers });
      return new Response(whole, { headers });
    }
    assert.equal(o.headers['Content-Type'], 'text/markdown');
    v.notes.set(path, o.body); v.puts++;
    return new Response(null, { status: 204 });
  };
  return v;
}
const connect = (r, more = {}) => r.configure('obsidian', { config: { url: 'pc.lan:27123/', key: 'KEY', ...more }, on: true });

test('a note per game, found again wherever it was moved, with your own text left alone', async () => {
  const { db, add, settings } = library(); const v = vault();
  const a = add('Hades: "II" / Early?', { rating: 9, started_on: '2025-04-01', igdb: 5, tags: [['genre', 'Role-playing (RPG)'], ['developer', 'Supergiant Games']] });
  add('Wished', { status: 'wishlist', minutes: 0 }); add('Never touched', { status: 'unset', minutes: 0 });
  const r = new Reporting({ db, settings, fetch: v.fetch, targets: [obsidian] });
  assert.equal(connect(r).pending, 1);
  assert.equal((await r.send('obsidian')).sent, 1);
  assert.deepEqual([...v.notes.keys()], ['Games/Hades - II - Early.md']);
  assert.equal(v.notes.get('Games/Hades - II - Early.md'), [
    '---', 'type: "game"', 'status: "playing"', 'platform: "Steam"', 'genre: ["Role-playing (RPG)"]', 'released: 2020', 'developer: ["Supergiant Games"]',
    'started: 2025-04-01', 'last_played: 2025-05-20', 'rating: 9', 'hours: 1.5', `vestigo_id: "${gameNames({ db, settings }).of(a)}"`, '---', ''].join('\n'));
  // moved by hand and written in, with a list Obsidian laid out its own way and a property of yours
  v.notes.set('Archive/Playing/My Hades.md', v.notes.get('Games/Hades - II - Early.md').replace('genre: ["Role-playing (RPG)"]', 'genre:\n  - Role-playing (RPG)\nmood: great') + 'My notes\n---\nstatus: not a property\n');
  v.notes.delete('Games/Hades - II - Early.md');
  db.prepare("UPDATE games SET status = 'beaten', beaten_on = '2025-05-21' WHERE id = ?").run(a);
  await r.send('obsidian');
  assert.equal(v.notes.size, 1);
  const text = v.notes.get('Archive/Playing/My Hades.md');
  assert.match(text, /^status: "beaten"$/m); assert.match(text, /^finished: 2025-05-21$/m); assert.match(text, /^mood: great$/m);
  assert.equal(text.match(/Role-playing/g).length, 1);
  assert.ok(text.endsWith('---\nMy notes\n---\nstatus: not a property\n'));
  const { puts } = v; await r.send('obsidian', { all: true });
  assert.equal(v.puts, puts, 'nothing to change, nothing written');
});

test('a rating or a finish taken back leaves the note Vestigo made; what you added to it stays', async () => {
  const { db, add, settings } = library(); const v = vault();
  const a = add('Hades', { status: 'beaten', rating: 9, beaten_on: '2025-05-21', tags: [['genre', 'Action'], ['genre', 'Indie']] });
  db.prepare("UPDATE games SET beaten_on = '2025-05-21' WHERE id = ?").run(a);
  const r = new Reporting({ db, settings, fetch: v.fetch, targets: [obsidian] }); connect(r);
  await r.send('obsidian');
  const [path] = v.notes.keys();
  assert.match(v.notes.get(path), /^finished: 2025-05-21$/m);
  v.notes.set(path, v.notes.get(path).replace('genre: ["Action", "Indie"]', 'genre:\n  - Action\n  - Indie\nstarted: 2025-01-01'));
  db.prepare("UPDATE games SET status = 'playing', rating = NULL, beaten_on = NULL WHERE id = ?").run(a);
  db.prepare('DELETE FROM game_tags').run();
  await r.send('obsidian');
  const text = v.notes.get(path);
  assert.doesNotMatch(text, /^(?:finished|rating|genre)|Action/m);
  assert.match(text, /^status: "playing"$/m);
  assert.match(text, /^started: 2025-01-01$/m, 'yours: Vestigo never sent one');
});

test('a note you already had is used, and keeps your values', async () => {
  const { db, add, settings } = library(); const v = vault();
  const a = add('Chrono Trigger', { status: 'completed', rating: 7, minutes: 1500 });
  v.notes.set('Games/Beaten/Chrono Trigger.md', '---\r\ntype: game\r\nstatus: beaten\r\nrating: 10\r\nhours: 28\r\nstarted:\r\n---\r\nLoved it');
  v.notes.set('Other/Chrono Trigger.md', 'not in the folder');
  const r = new Reporting({ db, settings, fetch: v.fetch, targets: [obsidian] }); connect(r);
  db.prepare("UPDATE games SET started_on = '2025-01-02' WHERE id = ?").run(a);
  await r.send('obsidian');
  assert.equal(v.notes.size, 2);
  for (let i = 0; i < 2; i++) {
    const text = v.notes.get('Games/Beaten/Chrono Trigger.md');
    assert.match(text, /^status: beaten\r$/m); assert.match(text, /^rating: 10\r$/m); assert.match(text, /^started: 2025-01-02\r$/m);
    assert.match(text, i ? /^hours: 30\r$/m : /^hours: 25\r$/m); assert.match(text, new RegExp(`^vestigo_link: "${gameNames({ db, settings }).of(a)}"\\r$`, 'm'));
    assert.ok(text.endsWith('---\r\nLoved it'));
    db.prepare('UPDATE entries SET playtime_min = 1800 WHERE game_id = ?').run(a); await r.send('obsidian');
  }
  assert.equal(v.notes.get('Other/Chrono Trigger.md'), 'not in the folder');
});

test('two games of one name get two notes; a closed Obsidian or a wrong key says so', async () => {
  const { db, add, settings } = library(); const v = vault();
  add('Doom', { igdb: 1 }); add('DOOM', { igdb: 2 });
  const r = new Reporting({ db, settings, fetch: v.fetch, targets: [obsidian] }); connect(r, { folder: ' Play / Games ' });
  await r.send('obsidian');
  assert.deepEqual([...v.notes.keys()].map((k) => k.toLowerCase()).sort(), ['play/games/doom (2020).md', 'play/games/doom.md']);
  assert.match((await r.test('obsidian')).message, /answered/);
  await assert.rejects(r.test('obsidian', { url: 'pc.lan:27123', key: 'no', folder: 'Play/Games' }), /turned down the API key/);
  v.open = false; db.prepare('UPDATE games SET rating = 5').run();
  await assert.rejects(r.send('obsidian'), /Could not reach Obsidian at pc.lan:27123/);
  assert.equal(r.status('obsidian').pending, 2);
  assert.throws(() => connect(r, { folder: '../x' }), /plain folder name/);
});

test('names and properties that would break a note', () => {
  assert.equal(noteName('Ratchet & Clank: Rift Apart'), 'Ratchet & Clank - Rift Apart');
  assert.equal(noteName('.hack//G.U.'), 'hack - G.U');
  assert.equal(noteName('???'), 'Untitled game');
  assert.equal(withProperties('Just text', { hours: 1 }), '---\nhours: 1\n---\nJust text');
  assert.equal(withProperties('---\n---\nText', { hours: 1 }), '---\nhours: 1\n---\nText');
  assert.equal(withProperties('---\nnote: |\n  hours: 3\nhours: 2\n---\n', { hours: 1 }), '---\nnote: |\n  hours: 3\nhours: 1\n---\n');
  assert.equal(withProperties('Intro\n---\nhours: 2\n---\n', { hours: 1 }), '---\nhours: 1\n---\nIntro\n---\nhours: 2\n---\n');
});

test('a note that could not be read whole is never written over', async () => {
  const { db, add, settings } = library(); const v = vault(); const id = add('Hades');
  const r = new Reporting({ db, settings, fetch: v.fetch, targets: [obsidian] });
  const mine = '# Hades\n\nEverything I wrote about it.\n'; v.notes.set('Games/Hades.md', mine); connect(r);
  for (const cut of ['line', 'text', 'empty']) {
    v.cut = cut; await assert.rejects(r.send('obsidian'), /Could not reach|did not send all/, cut);
    assert.equal(v.notes.get('Games/Hades.md'), mine, cut); assert.equal(v.puts, 0, cut); assert.equal(r.status('obsidian').pending, 1, cut);
  }
  v.cut = null; await r.send('obsidian');
  assert.ok(v.notes.get('Games/Hades.md').endsWith(mine)); assert.equal(property(v.notes.get('Games/Hades.md'), 'vestigo_link'), gameNames({ db, settings }).of(id));
  // (an empty note is just that)
  v.notes.set('Games/Celeste.md', ''); add('Celeste'); await r.send('obsidian');
  assert.match(v.notes.get('Games/Celeste.md'), /vestigo_link/);
});

test('whatever Obsidian answers, what you wrote stays and the next send puts it right', async () => {
  await damaged(async (spoil, what) => {
    const { add, settings, db } = library(); const v = vault(); add('Hades'); const b = gameNames({ db, settings }).of(add('Celeste'));
    v.notes.set('Games/Hades.md', '---\nmood: great\n---\nMy own words\n'); v.notes.set('Moved/Celeste.md', `---\nvestigo_id: ${b}\n---\nMore words\n`);
    const r = new Reporting({ db, settings, fetch: spoil(v.fetch), targets: [obsidian] }); connect(r);
    await r.send('obsidian').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    r.fetch = v.fetch; await r.send('obsidian');
    assert.match(v.notes.get('Games/Hades.md'), /mood: great[^]*hours: 1\.5[^]*My own words\n$/, what);
    assert.match(v.notes.get('Moved/Celeste.md'), /More words\n$/, what);
  });
});

test('a number used again and a second library never touch another game’s note, or change one back and forth', async () => {
  const v = vault(); const one = library(); const two = library();
  const send = async (l) => { const r = new Reporting({ ...l, fetch: v.fetch, targets: [obsidian] }); if (!r.status('obsidian').configured) connect(r); await r.send('obsidian', { all: true }); };
  const hours = () => Object.fromEntries([...v.notes].map(([k, t]) => [k.slice(6, -3), property(t, 'hours')]).sort());
  one.add('Hades', { minutes: 600 }); const c = one.add('Celeste', { minutes: 60 }); await send(one);
  one.db.prepare('DELETE FROM entries WHERE game_id = ?').run(c); one.db.prepare('DELETE FROM games WHERE id = ?').run(c);
  const doom = one.add('Doom', { minutes: 1200 }); assert.equal(doom, c); one.db.prepare('UPDATE games SET created_at = 99 WHERE id = ?').run(doom); await send(one);
  assert.deepEqual(hours(), { Celeste: '1', Doom: '20', Hades: '10' });
  // the phone's own library: its new games are added, and what the server keeps stays the server's
  two.add('Tetris', { minutes: 30 }); two.add('Hades', { minutes: 120 });
  const all = { Celeste: '1', Doom: '20', Hades: '10', Tetris: '0.5' };
  for (const l of [two, one, two]) { await send(l); assert.deepEqual(hours(), all); }
  // Celeste is added again: its old note is used
  const again = one.add('Celeste', { minutes: 90 }); await send(one);
  assert.deepEqual(hours(), { ...all, Celeste: '1.5' }); assert.equal(property(v.notes.get('Games/Celeste.md'), 'vestigo_id'), gameNames(one).of(again));
});

test('a change whose answer was lost, and then taken back, is put right', async () => {
  const { db, add, settings } = library(); const v = vault(); const id = add('Hades', { rating: 7 });
  const r = new Reporting({ db, settings, fetch: v.fetch, targets: [obsidian] }); connect(r); await r.send('obsidian');
  const rate = (n) => db.prepare('UPDATE games SET rating = ? WHERE id = ?').run(n, id); const there = () => property(v.notes.get('Games/Hades.md'), 'rating');
  rate(9); r.fetch = async (...a) => { const res = await v.fetch(...a); if (a[1].method === 'PUT') throw new TypeError('fetch failed'); return res; };
  await assert.rejects(r.send('obsidian')); assert.equal(there(), '9');
  rate(7); r.fetch = v.fetch; assert.equal(r.status('obsidian').pending, 1); await r.send('obsidian');
  assert.equal(there(), '7'); assert.equal(r.status('obsidian').pending, 0);
});

test('the platforms of a game: its accounts, the shop a file named, the console you typed', () => {
  const { db, add } = library();
  const id = add('Hades');
  const copy = (platform, ext, meta = null, excluded = 0) => db.prepare('INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, first_seen_at, meta, excluded) VALUES (?, ?, ?, ?, 60, 1, ?, ?)').run(id, platform, ext, 'Hades', JSON.stringify(meta || {}), excluded);
  const on = () => libraryGames(db)[0].platforms;
  assert.deepEqual(on(), ['Steam']);
  copy('epic', 'import:hades'); copy('ps5', 'playthrough:1', { played_on: 'PS5' }); copy('manual', 'manual:hades', { played_on: 'Switch' });
  assert.deepEqual(on(), ['Epic Games', 'PlayStation 5', 'Steam', 'Switch']);
  // no file, nothing typed, or not counted: nothing is made up
  copy('import', 'import:hades:2'); copy('manual', 'manual:2'); copy('other', 'playthrough:2', { played_on: 'Somewhere else' }); copy('wishlist', 'w1'); copy('x360', 'import:hades:3', null, 1);
  assert.deepEqual(on(), ['Epic Games', 'PlayStation 5', 'Steam', 'Switch']);
  copy('friendsoldhandheld', 'playthrough:3', { played_on: 'Friend’s old handheld' });
  assert.ok(on().includes('Friend’s old handheld'));
});

test('a play known only by its year gives no day it was last played', () => {
  const { db, add } = library();
  const end = new Date(2004, 11, 31, 20).getTime();
  const id = add('Ico', { platform: 'ps2', last: end });
  assert.equal(libraryGames(db)[0].last_played, '2004-12-31');
  db.prepare('UPDATE entries SET hist = ? WHERE game_id = ?').run(JSON.stringify({ manual: { coarse: 1, year_only: 1, end } }), id);
  assert.equal(libraryGames(db)[0].last_played, null);
  db.prepare("INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, last_played_at, first_seen_at) VALUES (?, 'steam', '1', 'Ico', 60, ?, 1)").run(id, new Date(2020, 1, 3, 20).getTime());
  assert.equal(libraryGames(db)[0].last_played, '2020-02-03');
});
