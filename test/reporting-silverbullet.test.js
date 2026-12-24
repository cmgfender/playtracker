// A page per game in SilverBullet, against a stand-in that keeps files as its /.fs does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { silverbullet } from '../src/reporting/silverbullet.js';

const tag = (t) => `"sha256:${createHash('sha256').update(t).digest('hex')}"`;
function space() {
  const s = { files: new Map(), puts: 0, typed: null };
  s.fetch = async (url, o) => {
    const path = decodeURIComponent(new URL(url).pathname); const h = o.headers;
    if (h.Authorization !== 'Bearer TOK') return new Response('', { status: 401 });
    assert.equal(h['X-Sync-Mode'], 'true');
    if (path === '/.fs') return Response.json([...s.files.keys()].map((name) => ({ name })));
    const name = path.replace('/.fs/', ''); const had = s.files.get(name);
    if (o.method === 'GET') return had === undefined ? new Response('Not found', { status: 404 }) : new Response(had, { headers: { ETag: tag(had), 'Content-Type': 'text/markdown' } });
    if (s.typed) { s.files.set(name, s.typed); s.typed = null; }
    const now = s.files.get(name); s.puts++;
    if ((h['If-None-Match'] === '*' && now !== undefined) || (h['If-Match'] && (now === undefined || h['If-Match'] !== tag(now)))) return new Response('', { status: 412 });
    assert.ok(h['If-Match'] || h['If-None-Match'], 'never written blindly');
    s.files.set(name, o.body); return new Response('OK', { headers: { ETag: tag(o.body) } });
  };
  return s;
}
const config = { url: 'http://notes.local:3000', token: 'TOK' };
function start(s, l = library()) { const r = new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [silverbullet] }); r.configure('silverbullet', { config, on: true }); return { ...l, r, set: (id, k, v) => l.db.prepare(`UPDATE games SET ${k} = ? WHERE id = ?`).run(v, id) }; }

test('a page per game, kept up in place, with your words left alone', async () => {
  const s = space(); const { add, r, set } = start(s);
  const a = add('Hades: II @home', { rating: 9, tags: [['genre', 'Action']] }); add('Wish', { status: 'wishlist' }); add('Same'); add('Same');
  await r.send('silverbullet'); assert.deepEqual([...s.files.keys()].sort(), ['Games/Hades - II home.md', 'Games/Same (2).md', 'Games/Same.md']);
  const page = s.files.get('Games/Hades - II home.md'); for (const line of ['type: "game"', 'status: "playing"', 'hours: 1.5', 'rating: 9', 'genre: ["Action"]', 'platform: "Steam"']) assert.ok(page.includes(`\n${line}\n`), line);
  assert.equal(r.status('silverbullet').pending, 0); s.puts = 0; await r.send('silverbullet', { all: true }); assert.equal(s.puts, 0);
  s.files.set('Games/Hades - II home.md', `${page}\nMy words\n`); set(a, 'status', 'beaten'); set(a, 'title', 'Renamed'); await r.send('silverbullet');
  assert.equal(s.files.get('Games/Hades - II home.md'), `${page.replace('"playing"', '"beaten"')}\nMy words\n`); assert.equal(s.files.size, 3);
});

test('words typed while a page is written stay, and it is written the next time', async () => {
  const s = space(); const { add, r, set } = start(s); const a = add('Hades'); await r.send('silverbullet');
  const name = 'Games/Hades.md'; set(a, 'rating', 8); s.typed = `${s.files.get(name)}typed just now`; await r.send('silverbullet');
  assert.ok(s.files.get(name).endsWith('typed just now')); assert.equal(r.status('silverbullet').pending, 1);
  await r.send('silverbullet'); assert.match(s.files.get(name), /rating: 8[\s\S]*typed just now$/); assert.equal(r.status('silverbullet').pending, 0);
});

test('a page you had keeps your values; one you moved is not made again', async () => {
  const s = space(); const { add, r, set } = start(s); s.files.set('Games/Hades.md', '---\nstatus: loved\nrating:\n---\nMine\n');
  const a = add('Hades', { rating: 7 }); await r.send('silverbullet');
  assert.match(s.files.get('Games/Hades.md'), /status: loved\nrating: 7\n[\s\S]*vestigo_link: [\s\S]*\nMine\n$/);
  s.files.set('Best/Hades.md', s.files.get('Games/Hades.md')); s.files.delete('Games/Hades.md'); set(a, 'rating', 9); await r.send('silverbullet');
  assert.deepEqual([[...s.files.keys()], r.status('silverbullet').pending], [['Best/Hades.md'], 0]);
});

test('two libraries on one space: the first keeps a page; a deleted game’s page goes to the next of its name', async () => {
  const s = space(); const one = start(s); const a = one.add('Hades'); await one.r.send('silverbullet'); const page = s.files.get('Games/Hades.md');
  const two = start(s); two.add('Hades', { status: 'beaten' }); await two.r.send('silverbullet'); assert.deepEqual([s.files.size, s.files.get('Games/Hades.md')], [1, page]);
  one.db.prepare('DELETE FROM entries WHERE game_id = ?').run(a); one.db.prepare('DELETE FROM games WHERE id = ?').run(a); one.add('Hades', { status: 'dropped', created_at: 99 }); await one.r.send('silverbullet');
  assert.equal(s.files.size, 1); assert.match(s.files.get('Games/Hades.md'), /"dropped"/);
});

test('whatever it answers, there is one page per game and no words are lost', async () => {
  await damaged(async (spoil, what) => {
    const s = space(); s.files.set('Games/B.md', 'My own B\n'); const { add, r, set } = start(s); const a = add('A'); add('B');
    r.fetch = spoil(s.fetch); await r.send('silverbullet').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    set(a, 'rating', 9); r.fetch = s.fetch; await r.send('silverbullet');
    assert.deepEqual([[...s.files.keys()].sort(), r.status('silverbullet').pending], [['Games/A.md', 'Games/B.md'], 0], what);
    assert.match(s.files.get('Games/A.md'), /rating: 9/, what); assert.ok(s.files.get('Games/B.md').endsWith('My own B\n'), what);
  });
});

test('what is wrong is said plainly', async () => {
  const s = space(); const { r } = start(s); const says = (re, c = config) => assert.rejects(r.test('silverbullet', c), re);
  assert.match((await r.test('silverbullet', config)).message, /answered/); await says(/turned down/, { ...config, token: 'NO' }); await says(/plain folder name/, { ...config, folder: '../x' });
  r.fetch = async () => Response.json({}); await says(/not as SilverBullet does/);
});
