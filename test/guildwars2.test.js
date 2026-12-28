// Guild Wars 2 as a synced account: the time of every character, added up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { httpJson } from '../src/providers/http.js';
import { guildwars2 } from '../src/providers/guildwars2.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const iso = (t) => new Date(t).toISOString();

function api() {
  const s = { account: { id: 'AAA', name: 'Player.1234', created: '2013-04-25T22:09:00Z' }, characters: [], fail: null };
  s.fetch = async (url, opts) => {
    const u = new URL(url);
    assert.equal(u.origin, 'https://api.guildwars2.com');
    assert.ok(u.searchParams.get('v'));
    const f = s.fail?.(u.pathname); if (f) return new Response(JSON.stringify({ text: f[1] }), { status: f[0] });
    if (opts.headers.Authorization !== 'Bearer good') return new Response('{"text":"Invalid access token"}', { status: 401 });
    return new Response(JSON.stringify(u.pathname === '/v2/account' ? s.account : s.characters), { status: 200 });
  };
  s.make = (name, hours, last, created = '2014-01-01T00:00:00Z') => { const c = { name, age: hours * 3600, created, last_modified: iso(last) }; s.characters.push(c); return c; };
  return s;
}
async function on(s, fn) { const prev = globalThis.fetch; globalThis.fetch = s.fetch; try { return await fn(); } finally { globalThis.fetch = prev; } }
function service() {
  const db = openDb(':memory:');
  const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('guildwars2', 'GW2', ?, ?, '{}')").run(Date.now() - 2 * DAY, JSON.stringify({ api_key: 'good' })).lastInsertRowid);
  const earlier = () => { db.prepare('UPDATE entries SET last_synced_at = ?').run(Date.now() - 5 * HOUR); db.prepare('UPDATE accounts SET last_sync_at = ?').run(Date.now() - 5 * HOUR); };
  return { db, svc, id, earlier, entry: () => db.prepare('SELECT * FROM entries WHERE account_id = ?').get(id), plays: () => db.prepare("SELECT * FROM sessions WHERE kind = 'play' ORDER BY id").all() };
}

test('characters add up, and a deleted one keeps its time', async () => {
  const s = api(); const a = s.make('Tybalt', 100, Date.now() - 20 * DAY); s.make('Rytlock', 40, Date.now() - 30 * DAY);
  const { svc, id, entry, plays, earlier } = service();
  await on(s, async () => {
    await svc.sync(id);
    assert.equal(entry().title, 'Guild Wars 2');
    assert.equal(entry().playtime_min, 140 * 60);
    assert.equal(entry().baseline_min, 140 * 60);
    assert.equal(plays().length, 0);

    // one deleted, the other played
    s.characters = [a]; a.age += 3600; a.last_modified = iso(Date.now() - HOUR);
    earlier(); await svc.sync(id);
    assert.equal(entry().playtime_min, 141 * 60);
    assert.deepEqual(plays().map((p) => p.minutes), [60]);

    // the name taken again by a new character
    s.make('Rytlock', 0.5, Date.now(), iso(Date.now() - HOUR));
    earlier(); await svc.sync(id);
    assert.equal(entry().playtime_min, 141 * 60 + 30);
  });
});

test('a renamed character is still the same one', async () => {
  const s = api(); const a = s.make('Tybalt', 100, Date.now() - 20 * DAY); s.make('Rytlock', 40, Date.now() - 30 * DAY, '2015-05-05T10:00:00Z');
  const { svc, id, entry, plays, earlier } = service();
  await on(s, async () => {
    await svc.sync(id);
    a.name = 'Tybalt Leftpaw'; a.age += 3600; a.last_modified = iso(Date.now() - HOUR);
    earlier(); await svc.sync(id);
    assert.equal(entry().playtime_min, 141 * 60);
    assert.deepEqual(plays().map((p) => p.minutes), [60]);

    // two that swapped names, then one deleted under its new name
    [s.characters[0].name, s.characters[1].name] = ['Rytlock', 'Tybalt Leftpaw'];
    earlier(); await svc.sync(id);
    assert.equal(entry().playtime_min, 141 * 60);
    s.characters = [a]; earlier(); await svc.sync(id);
    assert.equal(entry().playtime_min, 141 * 60);
    assert.equal(plays().length, 1);
  });
});

test('an incomplete answer changes nothing', async () => {
  const s = api(); s.make('Tybalt', 100, Date.now() - 20 * DAY);
  const { svc, id, entry } = service();
  await on(s, async () => {
    await svc.sync(id);
    for (const bad of [null, {}, [{ name: 'Tybalt' }], [{ ...s.characters[0], created: undefined }]]) {
      const good = s.characters; s.characters = bad;
      await svc.sync(id).catch(() => {});
      assert.equal(entry().playtime_min, 6000);
      assert.match(svc.account(id).last_error, /incomplete list/);
      s.characters = good;
    }
  });
});

test('a key that does not work is said plainly', async () => {
  const s = api();
  const read = (api_key) => guildwars2.fetchLibrary({ config: { api_key }, state: {} }, { http: (u, o, h) => httpJson(u, o, { ...h, retries: 0 }), getEntry: () => null });
  await on(s, async () => {
    assert.deepEqual((await read('good')).items, [], 'no characters, no game');
    await assert.rejects(read('bad'), (e) => e.auth && e.field === 'api_key' && /turned down/.test(e.message));
    s.fail = (p) => (p === '/v2/characters' ? [403, 'requires scope characters'] : null);
    await assert.rejects(read('good'), (e) => e.auth && /“characters” ticked/.test(e.message));
  });
});

test('a character whose made time is written another way is still the same one', async () => {
  const s = api(); const a = s.make('Tybalt', 100, Date.now() - 20 * DAY, '2014-01-01T00:00:00Z'); s.make('Rytlock', 40, Date.now() - 30 * DAY, '2015-05-05T10:00:00Z');
  const { svc, id, entry, plays, earlier } = service();
  await on(s, async () => {
    await svc.sync(id);
    // the same moment with its milliseconds, and one moved by the service: their hours count once
    a.created = '2014-01-01T00:00:00.000Z'; s.characters[1].created = '2015-05-05T10:00:01Z'; a.age += 3600; a.last_modified = iso(Date.now() - HOUR);
    earlier(); await svc.sync(id);
    assert.equal(entry().playtime_min, 141 * 60);
    assert.deepEqual(plays().map((p) => p.minutes), [60]);
  });
});

test('a new character with a deleted one\'s name adds its hours to the deleted one\'s, however long it was played', async () => {
  const s = api(); s.make('Tybalt', 10, Date.now() - 20 * DAY, '2020-05-01T00:00:00Z');
  const { svc, id, entry, earlier } = service();
  await on(s, async () => {
    await svc.sync(id);
    // (deleted, made again and played for longer than the first, all between two syncs)
    s.characters = []; s.make('Tybalt', 20, Date.now() - HOUR, '2024-05-01T00:00:00Z');
    earlier(); await svc.sync(id);
    assert.equal(entry().playtime_min, 30 * 60);
  });
});
