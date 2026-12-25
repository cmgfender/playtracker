// Connecting an account that is connected already: it would count every hour twice, so it is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { signInKeys } from '../src/services/accountmerge.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };

test('the same account can not be linked twice, however it is typed', async (t) => {
  const inst = createApp({ dbFile: ':memory:', log: quiet, scheduler: false, password: '' });
  t.after(() => { inst.server.closeAllConnections?.(); inst.close(); });
  await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
  const call = async (method, path, body) => {
    const r = await fetch(`http://127.0.0.1:${inst.server.address().port}/api/v1${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  const link = (platform, config, name = 'Mine') => call('POST', '/accounts', { platform, name, config, sync: false });
  const G = { url: 'http://games.test:8080', username: 'Player', password: 'one' };
  for (const [platform, first, again, another] of [
    ['gamevault', G, { url: 'games.test:8080/', username: 'player', password: 'two' }, { ...G, username: 'someone' }],
    ['gaseous', G, G, { ...G, url: 'http://other.test:8080' }],
    ['lichess', { username: 'player' }, { username: 'https://lichess.org/@/Player' }, { username: 'someone' }],
    ['romm', { url: 'http://romm.test', token: 'rmm_one' }, { url: 'http://ROMM.test/', token: 'rmm_one' }, { url: 'http://romm.test', token: 'rmm_two' }],
    ['guildwars2', { api_key: 'KEY-1' }, { api_key: 'KEY-1' }, { api_key: 'KEY-2' }],
    ['xbox', { api_key: 'KEY-1' }, { api_key: 'KEY-1', hourly_limit: '100' }, { api_key: 'KEY-2' }],
  ]) {
    assert.equal((await link(platform, first)).status, 200, platform);
    const no = await link(platform, again); assert.equal(no.status, 409, platform); assert.match(no.data.error, /already connected as “Mine”/);
    const other = await link(platform, another, 'Other'); assert.equal(other.status, 200, platform);
    // nor by changing another one into it; a new name or password for the same one is fine
    assert.equal((await call('PATCH', `/accounts/${other.data.id}`, { config: first })).status, 409, platform);
    assert.equal((await call('PATCH', `/accounts/${other.data.id}`, { name: 'Renamed' })).status, 200, platform);
    assert.equal((await call('PATCH', `/accounts/${other.data.id}`, { config: another })).status, 200, platform);
  }
  assert.equal(inst.app.db.prepare('SELECT COUNT(*) n FROM accounts').get().n, 12);
});

test('what is sent in, and another list of games on one computer, are accounts of their own', () => {
  assert.deepEqual(signInKeys('custom', { platform_label: 'GOG' }), []);
  const pc = { url: 'http://pc.test:5600', programs: 'Hades.exe = Hades' };
  assert.notDeepEqual(signInKeys('activitywatch', pc), signInKeys('activitywatch', { ...pc, programs: 'Celeste.exe = Celeste' }));
  assert.deepEqual(signInKeys('activitywatch', pc), signInKeys('activitywatch', { ...pc, url: 'pc.test:5600/' }));
});
