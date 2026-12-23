// Wikidata as a second place to look for a game IGDB's search does not find: a stand-in for both.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { Igdb } from '../src/services/igdb.js';
import { Wikidata, plainName } from '../src/services/wikidata.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const GAMES = [
  { id: 1, slug: 'bully', name: 'Bully', category: 0, platforms: [{ id: 48, name: 'PlayStation 4' }] },
  { id: 2, slug: 'twin-a', name: 'Twin A', category: 0, platforms: [{ id: 48, name: 'PlayStation 4' }] },
  { id: 3, slug: 'twin-b', name: 'Twin B', category: 0, platforms: [{ id: 48, name: 'PlayStation 4' }] },
  { id: 4, slug: 'amiga-thing', name: 'Amiga Thing', category: 0, platforms: [{ id: 16, name: 'Amiga' }] },
  { id: 5, slug: 'renamed', name: 'Now Called This', category: 0, platforms: [{ id: 6, name: 'PC (Microsoft Windows)' }] },
];
const claim = (value, rank = 'normal') => ({ rank, mainsnak: { snaktype: 'value', datavalue: { type: 'string', value } } });
const item = (id, name, aliases, igdb, steam) => ({ id, labels: { en: { language: 'en', value: name } }, aliases: { de: aliases.map((value) => ({ language: 'de', value })) }, claims: { P5794: igdb, ...(steam ? { P1733: [claim(steam)] } : {}) } });
const ITEMS = [
  item('Q1', 'Bully', ['Canis Canem Edit'], [claim('old-bully', 'deprecated'), claim('bully')]),
  item('Q2', 'Twin A', ['Zwilling'], [claim('twin-a')]), item('Q3', 'Twin B', ['Zwilling'], [claim('twin-b')]),
  item('Q4', 'Amiga Thing', ['Ding'], [claim('amiga-thing')]),
  item('Q5', 'Now Called This', [], [claim('renamed')], '4242'),
];

async function stand(t) {
  const s = { wiki: [], down: false };
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
      const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/token') return send(200, { access_token: 'a', expires_in: 9e6 });
      if (u.pathname === '/wiki') {
        const p = u.searchParams; s.wiki.push(p.get('srsearch') || p.get('ids'));
        assert.match(req.headers['user-agent'], /^Vestigo \(https:/);
        if (s.down) return send(403, { error: 'no' });
        if (p.get('action') === 'wbgetentities') return send(200, { entities: Object.fromEntries(ITEMS.filter((i) => p.get('ids').split('|').includes(i.id)).map((i) => [i.id, i])) });
        const q = p.get('srsearch'); assert.match(q, /haswbstatement:P5794$/);
        const steam = /P1733=(\d+)/.exec(q)?.[1]; const name = /^"(.*)"/.exec(q)?.[1];
        const hits = ITEMS.filter((i) => (steam ? i.claims.P1733?.[0].mainsnak.datavalue.value === steam : JSON.stringify(i).toLowerCase().includes(name)));
        return send(200, { query: { search: hits.map((i) => ({ ns: 0, title: i.id })) } });
      }
      if (/where slug = /.test(body)) return send(200, GAMES.filter((g) => body.includes(`"${g.slug}"`)));
      const ids = /where id = \(([^)]*)\)/.exec(body)?.[1].split(',').map(Number);
      return send(200, u.pathname === '/v4/games' && ids ? GAMES.filter((g) => ids.includes(g.id)) : []);
    });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); }); t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const db = openDb(':memory:'); const settings = new Settings(db); settings.set({ igdb_client_id: 'c', igdb_client_secret: 's' });
  const igdb = new Igdb({ db, settings, log: quiet, api: `${base}/v4`, tokenUrl: `${base}/token`, spacing: 0, wikidata: new Wikidata({ api: `${base}/wiki`, spacing: 0 }) });
  const add = (title, platform, ext) => { const g = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)').run(title, title.toLowerCase()).lastInsertRowid); db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (NULL, ?, ?, ?, 'x', 0, 0)").run(g, platform, ext); };
  const found = () => Object.fromEntries(db.prepare('SELECT g.title t, m.igdb_id i, m.matched_by b FROM games g JOIN game_meta m ON m.game_id = g.id').all().map((r) => [r.t, r.i ? `${r.i} ${r.b}` : null]));
  return { s, igdb, settings, add, found };
}

test('a name from another country or a Steam id finds the game; an unsure or impossible one does not', async (t) => {
  const { s, igdb, settings, add, found } = await stand(t);
  add('Canis Canem Edit™', 'psn', 'A'); add('Zwilling', 'psn', 'B'); add('Ding', 'psn', 'C'); add('Its Old Name', 'steam', '4242'); add('Canis', 'psn', 'D');
  await igdb.run();
  assert.equal(s.wiki.length, 0, 'nothing goes to Wikidata until it is turned on');
  assert.ok(Object.values(found()).every((x) => x === null));
  settings.set({ igdb_wikidata: true }); igdb.forgetMisses();
  const counts = await igdb.run();
  assert.deepEqual(found(), { 'Canis Canem Edit™': '1 title', Zwilling: null, Ding: null, 'Its Old Name': '5 steam', Canis: null });
  assert.equal(counts.by_wikidata, 2);
});

test('Wikidata out of reach fails nothing, and is asked once a pass', async (t) => {
  const { s, igdb, settings, add, found } = await stand(t);
  settings.set({ igdb_wikidata: true }); s.down = true;
  add('Canis Canem Edit', 'psn', 'A'); add('Zwilling', 'psn', 'B');
  await igdb.run();
  assert.equal(s.wiki.length, 1);
  assert.deepEqual(found(), { 'Canis Canem Edit': null, Zwilling: null });
  assert.equal(igdb.state.last_error, null);
});

test('names are compared without signs, accents or case, in any script', () => {
  assert.equal(plainName('Pokémon™: Let’s Go!'), 'pokemon let s go');
  assert.equal(plainName('ペルソナ５'), plainName('ペルソナ5'));
});
