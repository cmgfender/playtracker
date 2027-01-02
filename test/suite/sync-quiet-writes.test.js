// A sync that finds a library as it left it writes almost nothing (services/sync.js, applyItems): one
// statement says when the totals were read, and a title is written only where something in it changed.
// What is stored is the same as when every title was written in turn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db.js';
import { applyItems, parseAccount } from '../../src/services/sync.js';

const HOUR = 3600e3;
const NOW = new Date(2026, 5, 10, 12).getTime();
const AT = NOW - 50 * HOUR;
const list = () => Array.from({ length: 20 }, (_, i) => ({ extId: `g${i}`, title: `Game ${i}`, iconUrl: `https://i/${i}`, coverUrl: `https://c/${i}`, playtimeMin: 100 + i, playCount: 3, firstPlayedAt: AT - 1000 * HOUR, lastPlayedAt: AT, meta: { a: i } }));

function library() {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO accounts(platform, name, state, created_at) VALUES ('steam', 'Me', '{}', ?)").run(AT);
  const writes = [];
  const prepare = db.prepare;
  db.prepare = function (sql) {
    const st = prepare.call(this, sql);
    if (!/^\s*UPDATE entries SET (title|play_count|last_synced_at)/.test(sql)) return st;
    const run = st.run.bind(st);
    st.run = (...a) => { writes.push(sql); return run(...a); };
    return st;
  };
  const sync = (items, now) => {
    writes.length = 0;
    applyItems(db, parseAccount(prepare.call(db, 'SELECT * FROM accounts').get()), items, { settings: {}, now, initial: now === AT });
    prepare.call(db, 'UPDATE accounts SET last_sync_at = ?').run(now);
    return writes.length;
  };
  const row = (ext) => ({ ...prepare.call(db, 'SELECT * FROM entries WHERE ext_id = ?').get(ext) });
  sync(list(), AT);
  return { db, sync, row };
}

test('nothing new: one write for the whole library, and every copy says when it was read', () => {
  const { db, sync, row } = library();
  assert.equal(sync(list(), NOW), 1);
  for (let i = 0; i < 20; i++) assert.equal(row(`g${i}`).last_synced_at, NOW);
  db.close();
});

test('each thing that can change in a title is still written, alone', () => {
  for (const [field, value, column, want = value] of [
    ['title', 'New name', 'title'], ['iconUrl', 'https://i/new', 'icon_url'], ['coverUrl', 'https://c/new', 'cover_url'],
    ['lastPlayedAt', NOW - 2 * HOUR, 'last_played_at'], ['playCount', 4, 'play_count'], ['playCount', 0, 'play_count'], ['meta', { a: 'b' }, 'meta', '{"a":"b"}'],
  ]) {
    const { db, sync, row } = library();
    const items = list();
    items[7][field] = value;
    const before = row('g7');
    assert.equal(sync(items, NOW), 2, field);
    assert.deepEqual(row('g7'), { ...before, last_synced_at: NOW, hist: row('g7').hist, [column]: want }, field);
    db.close();
  }
});

test('a name, a picture, a date or a count the platform leaves out keeps what was known', () => {
  const { db, sync, row } = library();
  const before = row('g7');
  const items = list();
  Object.assign(items[7], { title: null, iconUrl: null, coverUrl: null, lastPlayedAt: null, firstPlayedAt: null, playCount: null });
  assert.equal(sync(items, NOW), 1);
  assert.deepEqual(row('g7'), { ...before, last_synced_at: NOW });
  db.close();
});

test('a first played date that was missing is filled in, and a title that was gone is back', () => {
  const { db, sync, row } = library();
  db.exec("UPDATE entries SET first_played_at = NULL WHERE ext_id = 'g3'");
  db.exec("UPDATE entries SET missing_since = 5 WHERE ext_id = 'g4'");
  assert.equal(sync(list(), NOW), 3);
  assert.equal(row('g3').first_played_at, AT - 1000 * HOUR);
  assert.equal(row('g4').missing_since, null);
  db.close();
});

test('a title listed twice: the second turn counts from the read the first one made', () => {
  const { db, sync, row } = library();
  const items = list();
  sync([...items, { ...items[2], playtimeMin: items[2].playtimeMin + 30, lastPlayedAt: NOW }], NOW);
  assert.equal(row('g2').playtime_min, 132);
  const s = db.prepare("SELECT * FROM sessions WHERE entry_id = ? AND kind = 'play'").all(row('g2').id);
  assert.equal(s.length, 1);
  assert.equal(s[0].minutes, 30);
  assert.ok(s[0].window_start >= NOW - HOUR, 'the window begins at the read just made, not two days back');
  db.close();
});
