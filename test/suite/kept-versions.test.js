// The versions a page is given for removing an account or deleting a game (removal_version, delete_version) are
// kept while nothing they stand for changes (services/holdings.js, services/stats.js sessionMemo): each thing
// that would be removed must still change them, and nothing else may.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../src/server.js';
import { launchProof } from '../../src/services/franchises/launch.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const DAY = 86_400_000;

async function library(t) {
  const { server, app, close } = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(close);
  const get = async (p) => (await fetch(`http://127.0.0.1:${server.address().port}/api/v1${p}`)).json();
  const { db } = app; const now = Date.now();
  db.exec(`INSERT INTO accounts(id, platform, name, enabled, created_at) VALUES (1, 'steam', 'One', 0, 1), (2, 'xbox', 'Two', 0, 1);
    INSERT INTO games(id, title, norm_title, created_at, updated_at) VALUES (1, 'A', 'a', 1, 1), (2, 'B', 'b', 1, 1);
    INSERT INTO entries(id, account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (1, 1, 1, 'steam', '10', 'A', 600, 1), (2, 2, 2, 'xbox', '20', 'B', 600, 1);
    INSERT INTO achievements(id, entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (1, 1, 'x', 'X', 1, ${now - 5 * DAY}, 1, 1), (2, 1, 'y', 'Y', 0, NULL, 1, 1), (3, 2, 'x', 'X', 1, ${now - 5 * DAY}, 1, 1);`);
  const add = db.prepare("INSERT INTO sessions(entry_id, minutes, started_at, ended_at, kind, source, created_at) VALUES (?, 60, ?, ?, 'play', 'sync', 1)");
  for (let i = 1; i <= 600; i++) add.run(1 + (i % 2), now - i * DAY - 3_600_000, now - i * DAY);
  return { db, get, now };
}

test("an account's removal version stands for its own copies, sessions and unlocks, and a game's delete version for its sessions", async (t) => {
  const { db, get, now } = await library(t);
  const read = async () => { const [one, two] = await get('/accounts'); return { one: one.removal_version, two: two.removal_version, a: (await get('/games/1')).delete_version, b: (await get('/games/2')).delete_version }; };
  let was = await read();
  assert.deepEqual(await read(), was, 'asked twice, the same');
  const changed = async (sql) => { db.exec(sql); const is = await read(); const out = Object.keys(is).filter((k) => is[k] !== was[k]); was = is; return out; };
  const oldest = '(SELECT id FROM sessions WHERE entry_id = 1 ORDER BY ended_at LIMIT 1)';
  assert.deepEqual(await changed("INSERT INTO settings(key, value) VALUES ('any', '1')"), []);
  assert.deepEqual(await changed(`UPDATE sessions SET note = 'with friends' WHERE id = ${oldest}`), ['one', 'a']);
  assert.deepEqual(await changed(`UPDATE sessions SET minutes = 61 WHERE id = ${oldest}`), ['one', 'a']);
  assert.deepEqual(await changed(`DELETE FROM sessions WHERE id = ${oldest}`), ['one', 'a']);
  assert.deepEqual(await changed(`INSERT INTO sessions(entry_id, minutes, started_at, ended_at, kind, source, created_at) VALUES (2, 30, ${now - 1_800_000}, ${now}, 'play', 'sync', 1)`), ['two', 'b']);
  assert.deepEqual(await changed(`UPDATE achievements SET unlocked = 1, unlocked_at = ${now} WHERE id = 2`), ['one']);
  assert.deepEqual(await changed('UPDATE entries SET excluded = 1 WHERE id = 2'), ['two', 'b']);
  assert.deepEqual(await changed("UPDATE games SET notes = 'mine' WHERE id = 1"), ['a'], "a game's note outlives unlinking, not deleting");
  assert.deepEqual(await changed("UPDATE accounts SET name = 'Renamed' WHERE id = 1"), ['one']);
});

test("an account's removal version is the same whether its copies were read in parts as they changed or all at once", async (t) => {
  const { db, get } = await library(t);
  const more = db.prepare("INSERT INTO entries(id, account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, ?, ?, 'steam', ?, 'A', 5, 1)");
  for (let i = 3; i <= 150; i++) more.run(i, 1 + (i % 2), 1 + (i % 2), String(1000 + i));
  const read = async () => (await get('/accounts')).map((a) => a.removal_version);
  let was = await read();
  const changed = async (sql) => { db.exec(sql); const is = await read(); const out = is.map((v, i) => v !== was[i]); was = is; return out; };
  const session = (entry) => `INSERT INTO sessions(entry_id, minutes, started_at, ended_at, kind, source, created_at) VALUES (${entry}, 7, 1000000, 2000000, 'play', 'sync', 1)`;
  assert.deepEqual(await changed(session(40)), [true, false], 'the 40th copy is of the first account');
  assert.deepEqual(await changed(session(41)), [false, true]);
  assert.deepEqual(await changed('UPDATE sessions SET entry_id = 140 WHERE entry_id = 41'), [true, true], 'moved from one account to the other');
  assert.deepEqual(await changed("INSERT OR IGNORE INTO achievements(entry_id, ach_id, name, unlocked, first_seen_at, updated_at) VALUES (140, 'z', 'Z', 1, 1, 1)"), [true, false]);
  assert.deepEqual(await changed("INSERT OR IGNORE INTO achievements(entry_id, ach_id, name, unlocked, first_seen_at, updated_at) VALUES (140, 'w', 'W', 1, 1, 1)"), [true, false], 'a second one in the same part');
  assert.deepEqual(await changed('DELETE FROM entries WHERE id = 150'), [true, false]);
  assert.deepEqual(await changed('UPDATE entries SET account_id = 2 WHERE id = 100'), [true, true]);
  // taken back, the library is as it was, and so is the version
  db.exec(`BEGIN; ${session(60)}`);
  assert.notDeepEqual(await read(), was);
  db.exec('ROLLBACK');
  assert.deepEqual(await read(), was);
  // a part read again is as it was read the first time
  db.exec("UPDATE sessions SET note = 'x'; UPDATE sessions SET note = NULL");
  assert.deepEqual(await read(), was);
});

test('proof of launch day: the first real unlock and tracked day of the copies that count', async (t) => {
  const { db, get, now } = await library(t);
  await get('/games/1'); // (its days are worked out)
  const proof = () => { const { store, unlock, tracked } = launchProof(db, [1, 2]).get(1); return { store, unlock, tracked }; };
  const first = db.prepare('SELECT MIN(day) d FROM play_days WHERE entry_id = 1 AND estimated = 0').get().d;
  assert.deepEqual(proof(), { store: null, unlock: now - 5 * DAY, tracked: first });
  // a placeholder time is no unlock, and does not hide the real one
  db.exec('UPDATE achievements SET unlocked = 1, unlocked_at = 86400000 WHERE id = 2');
  assert.equal(proof().unlock, now - 5 * DAY);
  db.exec(`UPDATE entries SET hist = json_object('release_at', ${now - 700 * DAY}), excluded = 1 WHERE id = 1`);
  await get('/games/1');
  assert.deepEqual(proof(), { store: now - 700 * DAY, unlock: null, tracked: null }, 'a copy left out proves no play, but knows its release');
});
