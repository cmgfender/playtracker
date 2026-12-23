// Nintendo and the accounts that report to Vestigo themselves have no player id to put in an export.
// The same account called "Nintendo" on the server and "Switch" on the phone was taken for another
// player's: copying the hours over added every game a second time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { exportChunks, importRows, parseCsv } from '../src/services/importer.js';

let clock = Date.UTC(2026, 11, 1);

/** A library whose accounts are { name: { title id: [title, minutes] } }. */
function library(t, platform, accounts) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const settings = new Settings(db).all();
  for (const [name, games] of Object.entries(accounts)) {
    const id = db.prepare('INSERT INTO accounts(platform, name, state, created_at) VALUES (?, ?, ?, ?)').run(platform, name, '{}', clock).lastInsertRowid;
    applyItems(db, parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id)),
      Object.entries(games).map(([extId, [title, playtimeMin]]) => ({ extId, title, playtimeMin, lastPlayedAt: Date.UTC(2024, 0, 5) })), { settings, now: clock += 3_600_000, initial: true });
  }
  return {
    db,
    file: (format) => { const text = [...exportChunks(db, format)].join(''); return format === 'json' ? JSON.parse(text).games : parseCsv(text); },
    load: (rows, format) => importRows(db, rows, { settings, ownExport: format === 'json', now: clock += 1000 }),
    total: () => db.prepare('SELECT SUM(playtime_min) m FROM entries WHERE excluded = 0').get().m,
    copies: () => db.prepare('SELECT COUNT(*) n FROM entries WHERE account_id IS NULL').get().n,
  };
}
const mine = { z: ['Zelda', 5400], m: ['Mario Kart 8 Deluxe', 1260], h: ['Hades', 610], t: ['Tetris 99', 12] };

for (const platform of ['nintendo', 'custom']) for (const format of ['json', 'csv']) {
  test(`${platform} ${format} • the same account under another name is counted once`, (t) => {
    const server = library(t, platform, { Nintendo: mine });
    // played a little more since, and one game is not on the phone yet
    const phone = library(t, platform, { Switch: { z: ['Zelda', 5400], m: ['Mario Kart 8 Deluxe', 1290], h: ['Hades', 610] } });
    phone.load(server.file(format), format);
    assert.equal(phone.total(), 5400 + 1290 + 610 + 12);
    assert.equal(phone.copies(), 1, 'only the game this account does not list');
    phone.load(server.file(format), format);
    assert.equal(phone.total(), 5400 + 1290 + 610 + 12, 'again adds nothing');
  });
}

test('another player with the same games keeps their own hours', (t) => {
  const bob = library(t, 'nintendo', { Bob: { z: ['Zelda', 5400], m: ['Mario Kart 8 Deluxe', 900], h: ['Hades', 300], t: ['Tetris 99', 12] } });
  const phone = library(t, 'nintendo', { Switch: mine });
  const before = phone.total();
  phone.load(bob.file('json'), 'json');
  assert.equal(phone.total(), before + 5400 + 900 + 300 + 12, 'one equal game of three, and a few equal minutes, are chance');
});

test('two accounts in the file: each finds its own, by name first', (t) => {
  const kid = { z: ['Zelda', 700], m: ['Mario Kart 8 Deluxe', 2400], h: ['Hades', 95] };
  const server = library(t, 'nintendo', { Me: mine, Kid: kid });
  const phone = library(t, 'nintendo', { Me: mine, Switch: kid });
  const before = phone.total();
  phone.load(server.file('json'), 'json');
  assert.deepEqual([phone.total(), phone.copies()], [before, 0]);
});
