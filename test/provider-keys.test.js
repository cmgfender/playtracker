// A platform's error page can repeat the address it was asked for, and some addresses carry the key:
// what it says is shown, logged and sent in notifications, never the key itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { httpJson, keyHider } from '../src/providers/http.js';

const KEY = 'ABCDEF0123456789+/=';
const URL_ = `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=${encodeURIComponent(KEY)}&steamid=76561190000000000`;

/** The error of one request to a site that answers so. */
async function failure(t, answer, url = URL_, opts = {}) {
  t.mock.method(globalThis, 'fetch', async (u) => answer(String(u)));
  try { await httpJson(url, opts, { retries: 0 }); } catch (err) { return err.message; } finally { t.mock.restoreAll(); }
  throw new Error('it did not fail');
}

test('an error that repeats the address never repeats the key', async (t) => {
  const says = (status, body, type = 'text/plain') => (u) => new Response(body(u), { status, headers: { 'content-type': type } });
  const answers = {
    'a failing server': says(500, (u) => `Error at ${u}`),
    'the key decoded': says(502, (u) => `Error at ${decodeURIComponent(u)}`),
    'not found': says(404, (u) => `Not found: ${u}`),
    'refused, in JSON': says(403, () => JSON.stringify({ message: `bad key ${KEY}` }), 'application/json'),
    'a page instead of JSON': says(200, (u) => `<html><title>Sorry ${u}</title></html>`, 'text/html'),
    'cut off in the middle of the key': says(500, (u) => `${'x'.repeat(10)} ${u}`),
    'no connection': (u) => { throw new TypeError(`fetch failed ${u}`); },
  };
  for (const [name, answer] of Object.entries(answers)) {
    const said = await failure(t, answer);
    for (const part of [KEY, encodeURIComponent(KEY), KEY.slice(0, 8)]) assert.ok(!said.includes(part), `${name}: ${said}`);
  }
  assert.match(await failure(t, answers['a failing server']), /responded 500: Error at https:/, 'the rest is still told');
});

test('a key sent in a header is hidden too, and ordinary words stay', async (t) => {
  const echo = () => new Response('Bearer sesame-open-now was refused for games', { status: 500 });
  const said = await failure(t, echo, 'https://example.com/games?type=refused', { headers: { Authorization: 'Bearer sesame-open-now' } });
  assert.ok(!said.includes('sesame'), said);
  assert.match(said, /was refused for games/);
  assert.equal(keyHider('https://example.com/?key=a&token=')('a token a day'), 'a token a day', 'a very short value hides nothing');
});

test('a sign-in reply cut off on the way is told without the token it was bringing', async (t) => {
  const whole = JSON.stringify({ access_token: 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiI3NzY2NTU0In0.c2lnbmF0dXJlLXNlY3JldA', token_type: 'bearer', expires_in: 3600, refresh_token: 'rt-0123456789abcdef' });
  for (const cut of [whole.length - 1, 60, 140]) {
    const said = await failure(t, () => new Response(whole.slice(0, cut), { status: 200, headers: { 'content-type': 'application/json' } }), 'https://ca.account.sony.com/api/authz/v3/oauth/token', { method: 'POST' });
    for (const part of ['eyJhbGci', 'rt-0123', 'c2lnbmF0']) assert.ok(!said.includes(part), `${cut}: ${said}`);
    assert.match(said, /returned invalid JSON/);
  }
  const list = await failure(t, () => new Response('{"titles":[{"name":"Monkey Island","minutes":90', { status: 200 }), 'https://example.com/titles');
  assert.match(list, /Monkey Island/, 'a game list cut off is still quoted');
  // one long piece of text, a page and not a list, is looked through in no time
  const t0 = performance.now();
  await failure(t, () => new Response(`"${'your session key is not a password token '.repeat(12_000)}`, { status: 200 }), 'https://example.com/page');
  assert.ok(performance.now() - t0 < 2000, `${Math.round(performance.now() - t0)} ms`);
});
