// Sign-ins kept out of the library's iCloud copy (the iPhone keeps them in the iCloud Keychain):
// the copy holds none of them, anywhere in its bytes; putting them back fills only what is empty.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as V from '../src/embedded.js';
import { takeSecrets, putSecrets } from '../src/services/secrets.js';

const SECRETS = ['STEAMKEY0123456789ABCDEF', 'npsso-SECRET-64chars', 'psn-access-SECRET', 'psn-refresh-SECRET', 'nin-session-SECRET', 'xbl-key-SECRET', 'yam-pass-SECRET', 'igdb-secret-SECRET', 'https://discord.com/api/webhooks/1/hook-SECRET'];

function library(dir) {
  const file = path.join(dir, 'vestigo.db');
  V.start({ dbFile: file, scheduler: false });
  V.stop(); // made and migrated
  const db = new DatabaseSync(file);
  const add = db.prepare("INSERT INTO accounts(platform, name, config, state, created_at) VALUES (?, ?, ?, ?, 0)");
  add.run('steam', 'Steam', JSON.stringify({ api_key: SECRETS[0], steam_id: 'gabe' }), JSON.stringify({ steamid64: '7656', persona: 'Gabe' }));
  add.run('psn', 'PSN', JSON.stringify({ npsso: SECRETS[1] }), JSON.stringify({ access_token: SECRETS[2], refresh_token: SECRETS[3], refresh_expires_at: 5, account_id: 'acc-1' }));
  add.run('nintendo', 'Switch', '{}', JSON.stringify({ session_token: SECRETS[4], persona: 'Mii' }));
  add.run('xbox', 'Xbox', JSON.stringify({ api_key: SECRETS[5] }), JSON.stringify({ xuid: '2535', beyond_cap_token: 'continuation-not-a-secret' }));
  const set = db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  set.run('yamtrack_password', JSON.stringify(SECRETS[6]));
  set.run('igdb_client_secret', JSON.stringify(SECRETS[7]));
  set.run('webhook_url', JSON.stringify(SECRETS[8]));
  set.run('yamtrack_url', JSON.stringify('http://yamtrack.local'));
  db.close();
  return file;
}

const accounts = (file) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return Object.fromEntries(db.prepare('SELECT platform, config, state FROM accounts').all().map((a) => [a.platform, { config: JSON.parse(a.config), state: JSON.parse(a.state) }])); } finally { db.close(); }
};

test('the iCloud copy holds no sign-in, in any byte; the library keeps its own', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-secrets-'));
  try {
    const file = library(dir);
    V.start({ dbFile: file, scheduler: false });
    const copy = path.join(dir, 'copy.db');
    V.snapshot(copy);
    const raw0 = fs.readFileSync(copy).toString('latin1');
    assert.ok(SECRETS.every((x) => raw0.includes(x)), 'the plain copy had them (the test sees them)');
    const taken = JSON.parse(V.takeCopySecrets(copy));
    for (const f of fs.readdirSync(dir).filter((n) => n.startsWith('copy.db'))) {
      const raw = fs.readFileSync(path.join(dir, f)).toString('latin1');
      for (const x of SECRETS) assert.ok(!raw.includes(x), `${f} still holds ${x}`);
    }
    // what is not a sign-in stays in the copy
    const c = accounts(copy);
    assert.deepEqual(c.steam.config, { steam_id: 'gabe' });
    assert.deepEqual(c.psn.state, { refresh_expires_at: 5, account_id: 'acc-1' });
    assert.deepEqual(c.nintendo.state, { persona: 'Mii' });
    assert.equal(c.xbox.state.beyond_cap_token, 'continuation-not-a-secret');
    // everything taken is handed back, and the library itself is untouched
    assert.equal(taken.v, 2);
    assert.equal(Object.keys(taken.accounts).length, 4);
    assert.deepEqual(Object.keys(taken.settings).sort(), ['igdb_client_secret', 'webhook_url', 'yamtrack_password']);
    assert.equal(accounts(file).psn.state.refresh_token, SECRETS[3]);
    V.stop();

    // the copy comes back from iCloud as the library: restoreSecrets fills it in again
    fs.copyFileSync(copy, file);
    for (const s of ['-wal', '-shm']) fs.rmSync(file + s, { force: true });
    V.start({ dbFile: file, scheduler: false });
    assert.equal(V.restoreSecrets(JSON.stringify(taken)), 6 + 3, 'six account values, three settings');
    assert.equal(V.restoreSecrets(JSON.stringify(taken)), 0, 'nothing twice');
    V.stop();
    const back = accounts(file);
    assert.equal(back.steam.config.api_key, SECRETS[0]);
    assert.equal(back.psn.config.npsso, SECRETS[1]);
    assert.equal(back.psn.state.access_token, SECRETS[2]);
    assert.equal(back.nintendo.state.session_token, SECRETS[4]);
    assert.equal(back.xbox.config.api_key, SECRETS[5]);
  } finally { V.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('putting back never replaces a newer sign-in, and only goes to the same account', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE accounts(id INTEGER PRIMARY KEY, platform TEXT, config TEXT, state TEXT, created_at INTEGER); CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT)");
  db.prepare('INSERT INTO accounts VALUES (1, ?, ?, ?, 1)').run('steam', JSON.stringify({ api_key: 'OLD' }), '{}');
  db.prepare('INSERT INTO accounts VALUES (2, ?, ?, ?, 2)').run('psn', JSON.stringify({ npsso: 'x' }), '{}');
  db.prepare('INSERT INTO settings VALUES (?, ?)').run('yamtrack_password', JSON.stringify('old'));
  db.prepare('INSERT INTO settings VALUES (?, ?)').run('webhook_url', JSON.stringify('https://h'));
  const payload = takeSecrets(db);
  payload.settings.password_hash = 'no';
  db.prepare('UPDATE accounts SET config=? WHERE id=1').run(JSON.stringify({api_key:'NEW'}));
  db.exec("UPDATE accounts SET platform='xbox' WHERE id=2");
  db.prepare('INSERT INTO settings VALUES (?, ?)').run('yamtrack_password', JSON.stringify('mine'));
  const n = putSecrets(db, payload);
  assert.equal(n, 1, 'only the empty webhook');
  assert.equal(JSON.parse(db.prepare('SELECT config FROM accounts WHERE id = 1').get().config).api_key, 'NEW');
  assert.equal(db.prepare('SELECT config FROM accounts WHERE id = 2').get().config, '{}', 'id 2 is not a PSN account');
  assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'password_hash'").get(), undefined, 'only sign-in settings');
  assert.equal(putSecrets(db, 'not json'), 0);
  assert.deepEqual(takeSecrets(db).settings, { yamtrack_password: 'mine', webhook_url: 'https://h' });
});
