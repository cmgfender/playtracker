// A new name, key or password on a linked account can be another person's. Their time must never be
// counted as play of the one who was there, and the same person's new key must lose nothing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, guardNetwork, restoreNetwork } from './suite/helpers/sessions-stats-harness.js';

const DAY = 86_400_000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const people = { anna: { id: 'u-1', seconds: 36_000 }, ben: { id: 'u-2', seconds: 72_000 } };
const characters = { anna: [{ name: 'Kept', created: '2024-01-01T00:00:00Z', age: 180_000 }, { name: 'Deleted', created: '2024-02-01T00:00:00Z', age: 360_000 }], ben: [{ name: 'Other', created: '2024-03-01T00:00:00Z', age: 900_000 }] };
let h; let real;

before(async () => {
  guardNetwork(); h = await startApp(); real = globalThis.fetch;
  globalThis.fetch = async (url, o) => {
    const u = new URL(url); const key = String(o?.headers?.Authorization || '').split(' ')[1];
    if (u.host === 'drop.test') {
      const who = people[key.split('-')[0]];
      if (u.pathname.endsWith('/user')) return Response.json({ id: who.id, username: key });
      return Response.json({ entries: [{ game: { id: 'g1', mName: 'Hades', playtime: [{ seconds: who.seconds, updatedAt: ago(1) }] } }] });
    }
    if (u.host === 'ch.tetr.io') { const who = people[u.pathname.split('/').pop()]; return Response.json({ success: true, data: { _id: who.id, username: 'x', gametime: who.seconds, ts: ago(900) } }); }
    if (u.host === 'lichess.org') {
      if (u.pathname.includes('/games/')) return Response.json({ lastMoveAt: Date.now() - DAY });
      const who = people[u.pathname.split('/').pop()];
      return Response.json({ id: who.id, username: 'x', createdAt: Date.now() - 900 * DAY, playTime: { total: who.seconds } });
    }
    if (u.host === 'api.guildwars2.com') {
      const name = key.split('-')[0];
      if (u.pathname.endsWith('/account')) return Response.json({ id: people[name].id, name, created: ago(900) });
      return Response.json(characters[name].map((c) => ({ ...c, last_modified: ago(1) })));
    }
    return real(url, o);
  };
});
after(async () => { globalThis.fetch = real; await h?.close(); restoreNetwork(); });

async function link(platform, config) {
  const { id } = await h.post('/accounts', { platform, name: platform, config });
  const sync = async (next) => {
    if (next) await h.patch(`/accounts/${id}`, { config: next });
    try { await h.inst.app.sync.sync(id); return null; } catch (err) { return err.message; }
  };
  const minutes = () => Object.fromEntries(h.db.prepare('SELECT ext_id, playtime_min FROM entries WHERE account_id = ? ORDER BY id').all(id).map((r) => [r.ext_id, r.playtime_min]));
  const played = () => h.db.prepare("SELECT COALESCE(SUM(s.minutes), 0) m FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.account_id = ? AND s.kind = 'play' AND s.source = 'sync'").get(id).m;
  await sync();
  return { sync, minutes, played };
}

test('a server or profile of someone else is kept apart, and going back finds the first again', async () => {
  for (const [platform, config, ben, anna, game] of [
    ['drop', { url: 'http://drop.test', token: 'anna' }, { token: 'ben' }, { token: 'anna-new' }, 'g1'],
    ['tetrio', { username: 'anna' }, { username: 'ben' }, { username: 'anna' }, 'tetrio'],
  ]) {
    const a = await link(platform, config);
    assert.deepEqual(a.minutes(), { [game]: 600 });
    for (const next of [ben, anna, ben]) {
      assert.equal(await a.sync(next), null);
      assert.deepEqual(a.minutes(), { [game]: 600, [`1-${game}`]: 1200 }, platform);
      assert.equal(a.played(), 0, 'none of it is play');
    }
  }
});

test('where the whole site is one game, another player is refused and the old name works again', async () => {
  const a = await link('lichess', { username: 'anna' });
  assert.match(await a.sync({ username: 'ben' }), /another player’s Lichess account/);
  assert.deepEqual(a.minutes(), { lichess: 600 });
  assert.equal(await a.sync({ username: 'anna' }), null);
  assert.deepEqual([a.minutes(), a.played()], [{ lichess: 600 }, 0]);
});

test('a new Guild Wars 2 key keeps the time of characters deleted since', async () => {
  const a = await link('guildwars2', { api_key: 'anna-1' });
  const [game] = Object.keys(a.minutes());
  assert.equal(a.minutes()[game], 9000);
  characters.anna.pop();
  assert.equal(await a.sync(), null);
  characters.anna[0].age += 7200; // two hours more on the character that is left
  assert.equal(await a.sync({ api_key: 'anna-2' }), null);
  assert.equal(a.minutes()[game], 9120);
  assert.match(await a.sync({ api_key: 'ben-1' }), /another player’s Guild Wars 2 account/);
  assert.equal(a.minutes()[game], 9120);
});
