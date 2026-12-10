// A sync that finds nothing new keeps every saved answer: Home, the trophy case and the TV showcase
// are only computed again when play, a game or a total really changed (stats.js dataVersion).
import './helpers/steam-sync-tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, installFetch, restoreFetch, useExternal, FakeSteam, startApp, local, unix, MIN, DAY } from './helpers/steam-sync-harness.js';
import { dataVersion } from '../../src/services/stats.js';

const T0 = local(2026, 10, 24, 15, 0);
before(() => { clock.install(); installFetch(); });
after(() => { restoreFetch(); clock.restore(); });

function library(fake, extra = 0) {
  fake.game(1145360, { name: 'Hades', playtime_forever: 6000 + extra, rtime_last_played: unix(T0 - 20 * DAY), playtime_windows_forever: 6000 + extra });
  fake.game(1245620, { name: 'ELDEN RING', playtime_forever: 12000, playtime_2weeks: 400, rtime_last_played: unix(T0 - 2 * DAY), playtime_windows_forever: 12000 });
  fake.game(504230, { name: 'Celeste', playtime_forever: 750, rtime_last_played: unix(T0 - 400 * DAY), playtime_linux_forever: 750 });
  fake.game(620, { name: 'Portal 2', playtime_forever: 0, rtime_last_played: 0 });
}

function changedTables(db, fn) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
  const sig = () => Object.fromEntries(tables.map((t) => [t, JSON.stringify(db.prepare(`SELECT * FROM "${t}"`).all())]));
  const a = sig();
  return Promise.resolve(fn()).then(() => { const b = sig(); return tables.filter((t) => a[t] !== b[t]); });
}

test('a sync that finds nothing new keeps cached answers; one that finds play drops them', async () => {
  clock.freeze();
  clock.set(T0);
  const fake = new FakeSteam();
  library(fake);
  useExternal(fake);
  const h = await startApp();
  try {
    const acc = await h.link();
    clock.set(T0 + 30 * MIN);
    assert.equal((await h.syncNow(acc.id)).status, 200);
    clock.set(T0 + 60 * MIN);
    const v0 = dataVersion(h.db);
    let r;
    const tables = await changedTables(h.db, async () => { r = await h.syncNow(acc.id); });
    assert.equal(r.status, 200);
    assert.equal(r.body.games_changed, 0);
    assert.equal(dataVersion(h.db), v0, `a no-change sync dropped the cache (tables written: ${tables.join(', ')})`);

    // the time of that check is still kept: the next session's window starts there
    const hades = h.db.prepare("SELECT * FROM entries WHERE ext_id = '1145360'").get();
    assert.equal(hades.last_synced_at, T0 + 60 * MIN);

    fake.game(1145360, { name: 'Hades', playtime_forever: 6045, playtime_2weeks: 45, rtime_last_played: unix(T0 + 85 * MIN), playtime_windows_forever: 6045 });
    clock.set(T0 + 90 * MIN);
    r = await h.syncNow(acc.id);
    assert.equal(r.body.games_changed, 1);
    assert.notEqual(dataVersion(h.db), v0, 'new play drops the cache');
    const played = h.db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE kind = 'play' AND entry_id = ?").get(hades.id).m;
    assert.equal(played, 45);
  } finally {
    await h.close();
    useExternal(null);
  }
});
