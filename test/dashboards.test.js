// The ready-made Homarr and Homepage widgets (docs/dashboards) name fields of our own answers. A field
// that is renamed or dropped would leave them blank on somebody's dashboard, so they are held to the API.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createApp } from '../src/server.js';

const quiet = { info() {}, warn() {}, error() {} };
const file = (name) => fs.readFileSync(new URL(`../docs/dashboards/${name}`, import.meta.url), 'utf8');
let app; let base; let token;

before(async () => {
  app = createApp({ dbFile: ':memory:', password: 'pass-word-1', log: quiet, scheduler: false });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}`;
  const login = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pass-word-1' }) });
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const post = async (path, body) => {
    const r = await fetch(`${base}/api/v1${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: base }, body: JSON.stringify(body) });
    assert.ok(r.ok, `${path} ${r.status}`);
    return r.json();
  };
  const { id } = await post('/games', { title: 'Hades' });
  await post('/sessions', { game_id: id, minutes: 90 });
  token = (await post('/tokens', { name: 'dashboard', scope: 'read' })).token;
});
after(() => app.close());

const read = async (path) => {
  const r = await fetch(base + path, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(r.status, 200, path);
  return r.json();
};
const has = (o, path) => path.split('.').every((k) => { const ok = o !== null && typeof o === 'object' && k in o; o = ok ? o[k] : undefined; return ok; });

test('the Homarr widget reads only what a read-only token gets', async () => {
  const w = JSON.parse(file('homarr.json'));
  assert.equal(w.$schema, 'homarr-custom-widget-v2');
  assert.equal(w.sources.default.auth, 'bearer');
  assert.deepEqual(Object.keys(w.requests), ['glance']);
  const glance = await read(w.requests.glance.path);
  const used = new Set([...w.template.matchAll(/data\.glance\??\.((?:\w+\??\.)*\w+)/g)].map((m) => m[1].replaceAll('?', '')));
  for (const f of used) {
    const path = f.replace(/\.(map|length|toFixed)$/, '');
    if (path.startsWith('playing.forecast.')) continue; // (no forecast for a game with no known length)
    assert.ok(has(glance, path), `glance.${path}`);
  }
  assert.ok(used.has('playing.title') && used.has('week.minutes'));
  for (const [, f] of w.template.matchAll(/\bgame\.(\w+)/g)) assert.ok(f in glance.games[0], `games[].${f}`);
});

test('the Homepage widgets read only what a read-only token gets', async () => {
  const [numbers, lately] = file('homepage.yaml').split(/^- Played lately:/m);
  const path = (part) => part.match(/^ +url: http:\/\/[^/]+(\/\S+)$/m)[1];
  const widget = await read(path(numbers));
  const fields = [...numbers.matchAll(/- field: (\w+)/g)].map((m) => m[1]);
  assert.equal(fields.length, 4); // (Homepage shows four blocks at most)
  for (const f of fields) assert.equal(typeof widget[f], 'number', f);
  const glance = await read(path(lately));
  const one = (key) => lately.match(new RegExp(`^ +${key}: (\\S+)$`, 'm'))[1];
  const game = glance[one('items')][0];
  assert.equal(game[one('name')], 'Hades');
  assert.equal(game[one('label')], 90);
  assert.match(one('target').replace('{game_id}', game.game_id), /\/game\/\d+$/);
});
