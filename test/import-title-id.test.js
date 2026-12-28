// Copying hours between two Vestigo libraries (a server's export into the phone) matched games by
// title and account name: a second build of a game was added again, and so was every game when the
// account had another name. The export now carries the platform's title id and a fingerprint of the player.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { exportChunks, importRows, parseCsv } from '../src/services/importer.js';

const played = Date.UTC(2024, 0, 5);
let clock = Date.UTC(2026, 11, 1);

/** A library with one account; `games` is { title id: [title, minutes] }. */
function library(t, { name = 'Xbox', xuid = '123', platform = 'xbox', games } = {}) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const settings = new Settings(db).all();
  let account = null;
  const sync = (list, initial = false) => applyItems(db, account, Object.entries(list).map(([extId, [title, playtimeMin]]) => ({ extId, title, playtimeMin, lastPlayedAt: played })),
    { settings, now: clock += 3_600_000, initial });
  const link = (list) => {
    const state = JSON.stringify(xuid ? { xuid } : {});
    const id = db.prepare('INSERT INTO accounts(platform, name, state, created_at) VALUES (?, ?, ?, ?)').run(platform, name, state, clock).lastInsertRowid;
    account = parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
    sync(list, true);
  };
  if (games) link(games);
  return {
    db, sync, link,
    file: (format) => { const text = [...exportChunks(db, format)].join(''); return format === 'json' ? JSON.parse(text).games : parseCsv(text); },
    load: (rows, format) => importRows(db, rows, { settings, ownExport: format === 'json', now: clock += 1000 }),
    /** minutes by title id, copies no account holds last */
    held: () => db.prepare(`SELECT ext_id, account_id, playtime_min FROM entries
      ORDER BY account_id IS NULL, CASE WHEN account_id IS NULL THEN title ELSE ext_id END`).all().map((e) => [e.account_id ? e.ext_id : 'copy', e.playtime_min]),
    questions: () => db.prepare("SELECT COUNT(*) n FROM entries WHERE json_extract(hist, '$.same_play') IS NOT NULL").get().n,
  };
}
const server = { a: ['Minecraft', 500], b: ['Minecraft', 200], c: ['Rare Replay', 44], d: ['Halo: Reach', 600] };
const phone = { b: ['Minecraft', 0], a: ['Minecraft', 500], c: ['Rare Replay', 0], d: ['Halo: Reach', 630] };
// (an account that takes over a copy lets gaps of an hour or less go, as before)
const longer = { ...server, c: ['Rare Replay', 144] };
const longerBoth = [['a', 500], ['b', 200], ['c', 144], ['d', 630]];
const both = [['a', 500], ['b', 200], ['c', 44], ['d', 630]];

for (const format of ['json', 'csv']) {
  test(`${format} • two builds with one title each keep their own hours, once`, (t) => {
    const from = library(t, { games: server });
    const to = library(t, { games: phone });
    const file = from.file(format);
    to.load(file, format);
    assert.deepEqual(to.held(), both);
    assert.equal(to.questions(), 0, 'the same copy is not a second play to ask about');
    to.load(file.reverse(), format);
    assert.deepEqual(to.held(), both, 'again, in another order');
    // Xbox gives the minutes again, then more of them
    to.sync({ ...server, d: ['Halo: Reach', 630] });
    assert.deepEqual(to.held(), both);
    to.sync({ ...server, b: ['Minecraft', 230], d: ['Halo: Reach', 630] });
    assert.deepEqual(to.held(), [['a', 500], ['b', 230], ['c', 44], ['d', 630]]);
  });

  test(`${format} • an account named differently here is still the same account`, (t) => {
    const from = library(t, { name: 'Living room', games: server });
    const to = library(t, { games: phone });
    to.load(from.file(format), format);
    assert.deepEqual(to.held(), both);
    assert.equal(to.questions(), 0);
  });

  test(`${format} • a library that reads its own export does not change`, (t) => {
    const own = library(t, { games: server });
    const before = own.held();
    own.load(own.file(format), format);
    assert.deepEqual(own.held(), before);
  });

  test(`${format} • an account linked after the import takes each build's copy`, (t) => {
    const from = library(t, { games: longer });
    const to = library(t);
    to.load(from.file(format), format);
    assert.deepEqual(to.held().map((r) => r[1]).sort(), [200, 144, 500, 600].sort());
    to.link(phone);
    assert.deepEqual(to.held(), longerBoth);
  });

  test(`${format} • a build Xbox lists here later takes its own copy, never the other build's`, (t) => {
    const from = library(t, { name: 'Living room', games: longer });
    const to = library(t, { games: { a: ['Minecraft', 500] } });
    const file = from.file(format);
    to.load(file, format);
    to.load(file, format);
    assert.deepEqual(to.held(), [['a', 500], ['copy', 600], ['copy', 200], ['copy', 144]]);
    to.sync(phone);
    assert.deepEqual(to.held(), longerBoth);
  });

  test(`${format} • another player's hours stay apart`, (t) => {
    const from = library(t, { name: 'Bob', xuid: '999', games: { d: ['Halo: Reach', 900] } });
    const to = library(t, { games: phone });
    to.load(from.file(format), format);
    assert.equal(to.held().find(([id]) => id === 'd')[1], 630);
    assert.deepEqual(to.held().at(-1), ['copy', 900]);
  });
}

test('an export made before title ids were in it still joins a single copy by title', (t) => {
  const from = library(t, { games: server });
  const to = library(t, { games: phone });
  const rows = from.file('json').filter((r) => r.title !== 'Minecraft').map(({ vestigo_title_id, vestigo_account, ...r }) => (assert.ok(vestigo_title_id && vestigo_account), r));
  to.load(rows, 'json');
  // (Rare Replay has no time on this account yet, so the file's 44 minutes stand)
  assert.deepEqual(to.held(), [['a', 500], ['b', 0], ['c', 44], ['d', 630]]);
});

test('the export never shows the player id itself', (t) => {
  const from = library(t, { xuid: '2535400000000001', games: server });
  for (const format of ['json', 'csv']) assert.ok(![...exportChunks(from.db, format)].join('').includes('2535400000000001'));
});

test('a build the file lists twice, here only by its own title id, is one copy: the import does not fail', (t) => {
  const to = library(t, { games: { z: ['Rare Replay', 44] } });
  const row = (id, minutes) => ({ title: 'Minecraft', platform: 'xbox', account: 'Xbox', vestigo_title_id: id, playtime_minutes: minutes });
  to.load([row('a', 500), row('b', 200), row('b', 230), row('a', 510)], 'csv');
  const copies = () => to.held().filter(([id]) => id === 'copy').map(([, m]) => m).sort((x, y) => x - y);
  assert.deepEqual(copies(), [230, 510]);
  to.load([row('b', 230), row('a', 510), row('c', 40), row('c', 40)], 'csv');
  assert.deepEqual(copies(), [40, 230, 510], 'again, with one more build');
});
