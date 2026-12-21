// Exercise the provider readers and the same accounting code used by sync.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { Settings } from '../src/services/settings.js';
import { correctHours } from '../src/api/routes/librarian.js';
import { importTrueAchievements } from '../src/services/trueachievements.js';
import { psn } from '../src/providers/psn.js';
import { steam } from '../src/providers/steam.js';
import { parsePlayHistory } from '../src/providers/nintendo.js';

const DAY = 86_400_000;
const title = 'Long Weekend';
const providers = {
  async psn(value) {
    const state = { access_token: 'fixture', access_expires_at: Date.now() + DAY };
    const titles = [{ titleId: '444', name: title, playDuration: typeof value === 'number' ? 'PT' + value + 'M' : value }];
    return (await psn.fetchLibrary({ state, config: {} }, { http: async () => ({ titles }) })).items;
  },
  async steam(value) {
    const state = { steamid64: '123', steam_id_input: '123', profile_at: Date.now() };
    const config = { steam_id: '123', api_key: 'fixture' };
    const games = [{ appid: 444, name: title, playtime_forever: value }];
    return (await steam.fetchLibrary({ state, config }, { http: async () => ({ response: { games } }) })).items;
  },
  nintendo(value) {
    return parsePlayHistory({ playHistories: [{ titleId: '444', titleName: title, totalPlayedMinutes: value }] });
  },
};

function fixture(t, platform) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const settings = new Settings(db).all();
  const id = db.prepare("INSERT INTO accounts(platform,name,created_at) VALUES (?,'Test',0)").run(platform).lastInsertRowid;
  let now = Date.now() - 30 * DAY;
  const entry = () => db.prepare('SELECT * FROM entries WHERE account_id=?').get(id);
  const sync = items => {
    const account = parseAccount(db.prepare('SELECT * FROM accounts WHERE id=?').get(id));
    applyItems(db, account, items, { settings, now, initial: !account.last_sync_at });
    db.prepare('UPDATE accounts SET last_sync_at=? WHERE id=?').run(now, id);
    now += DAY;
    const total = entry().playtime_min;
    assert.equal(db.prepare('SELECT SUM(minutes) m FROM sessions WHERE entry_id=?').get(entry().id).m ?? 0, total);
    return total;
  };
  return { db, settings, entry, sync };
}

for (const [platform, read] of Object.entries(providers)) {
  test(platform + ' missing readings followed by stale minutes do not reset the counter', async t => {
    const { sync } = fixture(t, platform);
    const totals = [];
    for (const value of [600, undefined, null, 'bad', 480, 630]) totals.push(sync(await read(value)));
    assert.deepEqual(totals, [600, 600, 600, 600, 600, 630]);
  });
}

test('an incomplete Switch and Switch 2 total cannot reset the shared counter', t => {
  const { sync } = fixture(t, 'nintendo');
  const readings = [540, null, null, null, 510, 570];
  const totals = readings.map(value => sync(parsePlayHistory({ playHistories: [
    { titleId: '444', titleName: title, platform: 'HAC', totalPlayedMinutes: 60 },
    { titleId: '444', titleName: title, platform: 'BEE', totalPlayedMinutes: value },
  ] })));
  assert.deepEqual(totals, [600, 600, 600, 600, 600, 630]);
});

for (const platform of ['xbox', 'steam', 'psn', 'nintendo', 'custom']) {
  test(platform + ' preserves play on both sides of a correction during a counter reset', t => {
    const { db, settings, entry, sync } = fixture(t, platform);
    const read = playtimeMin => sync([{ extId: '444', title, playtimeMin }]);
    read(600);
    read(10);
    correctHours(db, entry(), 720, settings);
    assert.equal(read(10), 720);
    assert.equal(read(10), 720);
    assert.equal(read(40), 750);
    assert.equal(read(630), 750);
    assert.equal(read(645), 765);
  });
}

for (const target of [480, 720]) {
  test('a TrueAchievements import after correcting to ' + target + ' reports only minutes actually added', t => {
    const { db, settings, entry, sync } = fixture(t, 'xbox');
    const game = { extId: '444', title, meta: { devices: ['XboxOne'] } };
    sync([{ ...game, playtimeMin: 600 }]);
    correctHours(db, entry(), target, settings);
    const load = minutes => importTrueAchievements(db, {
      source: 'trueachievements', games: [{ title, platform: 'Xbox One', minutes, achievements: [] }],
    }, { settings, now: Date.now() - 29 * DAY });
    assert.equal(load(600).history_minutes, 0);
    const added = load(630);
    assert.equal(added.history_minutes, 30);
    assert.deepEqual(added.raised_titles, [{ title, from: target, to: target + 30 }]);
    assert.equal(entry().playtime_min, target + 30);
    const repeated = load(630);
    assert.equal(repeated.hours_raised ?? 0, 0);
    assert.equal(repeated.history_minutes, 0);
    assert.equal(sync([{ ...game, playtimeMin: 660 }]), target + 60);
  });
}

test('a saved Xbox reset to zero from 1.0.12 cannot inflate hours when its old total returns in stages', t => {
  const { db, entry, sync } = fixture(t, 'xbox');
  const read = playtimeMin => sync([{ extId: '444', title, playtimeMin }]);
  read(600);
  const hist = { ...JSON.parse(entry().hist), platform_offset: 600, platform_raw: 0, platform_high: 600 };
  db.prepare('UPDATE entries SET hist=? WHERE id=?').run(JSON.stringify(hist), entry().id);
  assert.equal(read(480), 600);
  assert.equal(read(500), 600);
  assert.equal(read(630), 630);
  assert.equal(read(645), 645);
  assert.equal(JSON.parse(entry().hist).platform_offset, undefined);
});
